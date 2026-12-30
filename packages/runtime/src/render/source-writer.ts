/**
 * SOURCE WRITER — the one place that knows how a record is written to a source.
 *
 * Two callers write records: a form binding (`platform/entities`
 * `formBindings`, data-protocol §4) and the `write` action (§1.2). Both name
 * a SOURCE, never a backend, and this decides what the source means:
 *
 *  - an `entity` source with an entity facade writes through the facade's
 *    store (create, update, delete);
 *  - any other source writes over HTTP through the data layer — `POST
 *    <endpoint>` to create, `PATCH <endpoint>/<id>` (or the form's `PUT`) to
 *    update, `DELETE <endpoint>/<id>` to delete — with the source's own
 *    headers and credential.
 *
 * Who may write is the server's to decide: the access rules are enforced by
 * whoever serves the records (the record host answers 401/403), and a refusal
 * comes back as a failed result like any other.
 *
 * @module @pwfabric/runtime/render/source-writer
 */

import type { DataServiceInterface } from '../data/types.js'
import type { EntityConnector } from '../entity/connector.js'
import type { EntityFacade } from '../entity/facade.js'
import type { EntityMutationResult } from '../entity/types.js'
import type { UploadOptions } from '../connectors/upload-options.js'
import { entityKeyFor } from '../entity/entity-key.js'
import { uploadDirect } from './direct-upload.js'
import { toFormWriteError } from '../forms/form-write-target.js'
import type { SurfaceDataSourceDefinition } from './data-binding-types.js'

/** What a write does to the record. */
export type RecordWriteOp = 'create' | 'update' | 'delete'

export interface RecordWrite {
  readonly op: RecordWriteOp
  /** The record an update or a delete names. */
  readonly id?: string
  /** The fields a create or an update sends. */
  readonly values?: Readonly<Record<string, unknown>>
  /** The HTTP verb of an update (`PATCH` unless a form binding says `PUT`). */
  readonly updateMethod?: 'PUT' | 'PATCH'
  /** The verb a `write` action names; it replaces the one the operation implies. Over HTTP only. */
  readonly method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** An address under the source's endpoint (and the record), a `write` action's `path`. Over HTTP only. */
  readonly path?: string
  /** Told how much of an upload has been sent (0 to 1), when the values carry a file and the source takes one. */
  readonly onProgress?: (fraction: number) => void
  /** Aborted to stop the write while its files are being sent, before the record is written (`cancelWrite`). */
  readonly signal?: AbortSignal
}

/** The reserved key of a write's values that carries `File`s to upload (a connector's `write.upload`). */
export const FILES_KEY = '$files'
/** Reserved keys for PICTURE COLUMNS: `$images` (the `File`s) and `$imageFields` (the column each one fills, same order). */
export const IMAGES_KEY = '$images'
export const IMAGE_FIELDS_KEY = '$imageFields'
/** Optional alt texts of `$images`, same order; stored as `altText` in the picture value. */
export const IMAGE_ALTS_KEY = '$imageAlts'

/** A connector's write that also takes {@link UploadOptions}; an engine that knows none ignores them. */
type WithUpload<F extends (...args: never[]) => unknown> = (...args: [...Parameters<F>, UploadOptions]) => ReturnType<F>

export type SourceWriter = (sourceId: string, write: RecordWrite) => Promise<EntityMutationResult>

const refused = (
  type: 'not_found' | 'connector' | 'validation',
  detail: string,
  fields?: readonly string[]
): EntityMutationResult => ({
  success: false,
  // The reason code is decided by the caller (writeFailureReason);
  // the detail is for the author; `fields` are what `statusKeys.fields` binds.
  error: { type, message: detail, details: { detail, ...(fields ? { fields: [...fields] } : {}) } },
})

/**
 * ONLY THE RECORD'S FIELDS ARE SENT, EACH AS ITS TYPE (data-protocol §4.1).
 *
 * A form gathers every named control, and some are the page's own: a one-time
 * code, a "confirm e-mail" box, a step counter. Sent, the server refused the
 * whole write ("code: is not a field of this record", 400), so an app had to
 * declare a helper as a field of its model. And a form gathers strings, as an
 * HTML form does: a slider's `"10"` for a number field, a checkbox's `"on"`.
 * A source that knows its fields (`fields`, name → declared type, written by
 * the host from the app's entity declaration) sends those, converted; the
 * rest stay on the page. A source that does not know them sends what the form
 * named, as gathered.
 */
function recordFieldsOf(
  values: Readonly<Record<string, unknown>>,
  fields: Readonly<Record<string, string>> | undefined
): Record<string, unknown> {
  if (!fields) return { ...values }
  const out: Record<string, unknown> = {}
  // The files a write carries for a connector that declares `write.upload`: not a field, kept as they are.
  for (const key of [FILES_KEY, IMAGES_KEY, IMAGE_FIELDS_KEY, IMAGE_ALTS_KEY]) if (key in values) out[key] = values[key]
  for (const [k, v] of Object.entries(values)) {
    if (!Object.prototype.hasOwnProperty.call(fields, k)) continue
    out[k] = asFieldType(fields[k] as string, v)
  }
  return out
}

/** A gathered value as the field's declared type; a value it cannot be is sent as it is, for the server to refuse. */
function asFieldType(type: string, value: unknown): unknown {
  if (typeof value !== 'string') return value
  const text = value.trim()
  switch (type) {
    case 'number': {
      if (text === '') return null
      const n = Number(text)
      return Number.isFinite(n) ? n : value
    }
    case 'boolean': {
      const t = text.toLowerCase()
      if (t === 'true' || t === 'on' || t === '1') return true
      if (t === 'false' || t === 'off' || t === '0' || t === '') return false
      return value
    }
    default:
      return value
  }
}

/**
 * A FILE IS NOT A FIELD VALUE OF A RECORD. A file control inside a bound form
 * handed the write a `File`, which JSON writes as `{}`: every save failed
 * while a file was chosen, and nothing said why. Refused here with the field
 * named; a file goes through an upload (media), and the record stores what it
 * answered. A plain `rest` source is the exception: it is the author's own
 * server, and the write sends the file to it as `multipart/form-data`
 * ({@link multipartOf}), or straight to storage when the source declares
 * `upload` ({@link uploadDirect}).
 */
function fileFieldOf(values: Readonly<Record<string, unknown>>): string | undefined {
  const isFile = (v: unknown): boolean =>
    (typeof Blob !== 'undefined' && v instanceof Blob) ||
    (typeof FileList !== 'undefined' && v instanceof FileList) ||
    (Array.isArray(v) && v.some(isFile))
  return Object.keys(values).find((k) => k !== FILES_KEY && k !== IMAGES_KEY && isFile(values[k]))
}

/** Is `v` a file, a list of files, or a `FileList`? */
function isFileValue(v: unknown): boolean {
  return (
    (typeof Blob !== 'undefined' && v instanceof Blob) ||
    (typeof FileList !== 'undefined' && v instanceof FileList) ||
    (Array.isArray(v) && v.length > 0 && v.every((x) => typeof Blob !== 'undefined' && x instanceof Blob))
  )
}

/**
 * The values of a write that carries a file, as a `multipart/form-data` body:
 * a file under its field's name (a list or a `FileList` repeats the name), any
 * other value as text — an object or a list as JSON, `null` and `undefined`
 * left out. The server reads it as it reads an HTML form.
 */
export function multipartOf(values: Readonly<Record<string, unknown>>): FormData {
  const form = new FormData()
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue
    if (typeof FileList !== 'undefined' && value instanceof FileList) for (const f of Array.from(value)) form.append(name, f)
    else if (isFileValue(value)) for (const f of Array.isArray(value) ? value : [value]) form.append(name, f as Blob)
    else if (typeof value === 'object') form.append(name, JSON.stringify(value))
    else form.append(name, String(value))
  }
  return form
}

export function createSourceWriter(deps: {
  readonly dataSources: readonly SurfaceDataSourceDefinition[] | undefined
  readonly entityFacade: EntityFacade | null | undefined
  readonly dataService: DataServiceInterface | null | undefined
  /** The page's connector engines: a source that names a `connector` writes through it. */
  readonly engines?: { resolve(name: string): Promise<unknown> } | null | undefined
}): SourceWriter {
  const byId = new Map((deps.dataSources ?? []).map((s) => [s.id, s]))
  return async (sourceId, write) => {
    const source = byId.get(sourceId)
    const file = fileFieldOf(write.values ?? {})
    // Only a source that is the author's own server takes a file; a record store
    // (an entity, the own-records endpoints) takes values.
    const takesFiles = source?.kind === 'rest' && source.entityType === undefined && source.serverQuery !== true
    if (file !== undefined && !takesFiles) {
      return refused(
        'validation',
        `"${file}" holds a file. A record stores values, not files: upload the file first and write what the upload answered.`,
        [file]
      )
    }
    // A file a rest source takes is never dropped as "not a field": it was chosen on purpose.
    const sent = recordFieldsOf(write.values ?? {}, source?.fields)
    const files = file !== undefined ? Object.fromEntries(Object.entries(write.values ?? {}).filter(([k, v]) => k !== FILES_KEY && k !== IMAGES_KEY && isFileValue(v))) : {}
    let values: Record<string, unknown> = { ...sent, ...files }
    if ((write.op === 'update' || write.op === 'delete') && !write.id) {
      return refused('validation', `A ${write.op} of "${sourceId}" names no record id.`)
    }
    const { entityFacade, dataService, engines } = deps
    // A source that names a connector writes where it reads: through that connector's engine.
    if (source?.kind === 'entity' && source.entityType && source.connector && engines) {
      const engine = (await engines.resolve(source.connector)) as Partial<EntityConnector> | null | undefined
      if (!engine) return refused('connector', `Connector '${source.connector}' is not connected.`)
      const entityType = source.entityType as never
      const sending: UploadOptions = { ...(write.onProgress ? { onProgress: write.onProgress } : {}), ...(write.signal ? { signal: write.signal } : {}) }
      const done =
        write.op === 'create' && engine.create
          ? await (engine.create as WithUpload<EntityConnector['create']>)(entityType, values, sending)
          : write.op === 'update' && engine.update
            ? await (engine.update as WithUpload<EntityConnector['update']>)(entityType, write.id as never, values, sending)
            : write.op === 'delete' && engine.delete
              ? await engine.delete(entityType, write.id as never)
              : undefined
      if (!done) return refused('connector', `Connector '${source.connector}' cannot ${write.op}.`)
      if (!done.success) return refused('connector', done.error)
      const rec = done.data ?? {}
      const rid = rec['id']
      return {
        success: true,
        data: rec as never,
        id: (typeof rid === 'string' || typeof rid === 'number' ? String(rid) : (write.id ?? sourceId)) as never,
      }
    }
    if (source?.kind === 'entity' && source.entityType && entityFacade) {
      const entityType = (entityFacade.registry ? entityKeyFor(entityFacade.registry, source.entityType, source.connector) : source.entityType) as never
      if (write.op === 'create') return entityFacade.store.create(entityType, values)
      if (write.op === 'update') return entityFacade.store.update(entityType, write.id as never, values)
      return entityFacade.store.delete(entityType, write.id as never)
    }
    if (!source) {
      return refused('not_found', `This page writes to "${sourceId}", which it does not declare.`)
    }
    if (!dataService) {
      return refused('connector', `This page writes to "${sourceId}", but has no data layer to write through.`)
    }
    // The bytes go to storage first; the record is then written as JSON, naming what was stored.
    const direct = file !== undefined ? source.upload : undefined
    if (direct) {
      const stored = await uploadDirect(dataService, sourceId, direct, files, write.onProgress, write.signal)
      if (!stored.ok) return stored.failure
      values = { ...Object.fromEntries(Object.entries(sent).filter(([k]) => !(k in files))), ...stored.values }
    }
    const multipart = file !== undefined && !direct
    const method = write.method ?? (write.op === 'create' ? 'POST' : write.op === 'delete' ? 'DELETE' : (write.updateMethod ?? 'PATCH'))
    const payload = method === 'DELETE' || (write.op === 'delete' && write.method === undefined) ? undefined : multipart ? multipartOf(values) : values
    const res = await dataService.fetchData(sourceId, {
      method,
      ...(payload !== undefined ? { body: payload } : {}),
      ...(multipart && write.onProgress ? { onProgress: write.onProgress } : {}),
      ...(write.id !== undefined && write.op !== 'create' ? { recordId: write.id } : {}),
      ...(write.path !== undefined ? { path: write.path } : {}),
    })
    if (!res.success) return { success: false, error: toFormWriteError(res.error) }
    // A record answer is `{ data: Record }` (data-protocol §5.3): a source
    // with `returns` has had it plucked already; without one a lone `data`
    // wrapper is unwrapped here, and a bare record is accepted too.
    const body = res.data as Record<string, unknown> | null
    const wrapped = source.returns === undefined && body && typeof body === 'object' && !Array.isArray(body)
    const inner = wrapped && body['data'] && typeof body['data'] === 'object' ? body['data'] : body
    const written = (inner ?? {}) as Record<string, unknown>
    const id = written['id']
    return {
      success: true,
      data: written as never,
      id: (typeof id === 'string' || typeof id === 'number' ? String(id) : (write.id ?? sourceId)) as never,
    }
  }
}
