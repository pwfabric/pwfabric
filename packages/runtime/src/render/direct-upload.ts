/**
 * DIRECT UPLOAD — a written file goes straight to storage (data-protocol §4.5).
 *
 * The app's API signs a short-lived address per file; the browser PUTs the
 * bytes there. The engine knows no storage service: what a service wants
 * beside the bytes, the API answers as `headers`. The request to storage
 * carries neither the visitor's token nor a cookie to another origin.
 *
 * @module @pwfabric/runtime/render/direct-upload
 */

import type { DataServiceInterface } from '../data/types.js'
import type { EntityMutationResult } from '../entity/types.js'
import { WRITE_CANCELLED } from '../connectors/upload-options.js'
import { uploadWithProgress } from '../data/manager.js'
import { toFormWriteError } from '../forms/form-write-target.js'

type Failure = Extract<EntityMutationResult, { success: false }>

const failed = (field: string, detail: string): { ok: false; failure: Failure } => ({
  ok: false,
  failure: { success: false, error: { type: 'connector', message: detail, details: { detail, fields: [field] } } } as Failure,
})

/** The address to PUT to: the page's own origin, or one the source declares. */
function storageUrl(url: unknown, origins: readonly string[]): string | undefined {
  if (typeof url !== 'string' || url === '') return undefined
  const page = (globalThis as { location?: { href?: string; origin?: string } }).location
  let target: URL
  try {
    target = new URL(url, page?.href)
  } catch {
    return undefined
  }
  const allowed =
    target.origin === page?.origin ||
    origins.some((o) => {
      const [scheme, host = ''] = o.split('://')
      return host.startsWith('*.') ? target.protocol === `${scheme}:` && target.host.endsWith(host.slice(1)) : o === target.origin
    })
  return allowed ? target.href : undefined
}

/**
 * Stores every file of a write and answers the values to write in their
 * place: one for a file, a list for a list. A control left empty (a browser
 * gathers a nameless, empty `File`) is left out.
 */
export async function uploadDirect(
  dataService: DataServiceInterface,
  sourceId: string,
  upload: { readonly path: string; readonly origins?: readonly string[] },
  files: Readonly<Record<string, unknown>>,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal
): Promise<{ ok: true; values: Record<string, unknown> } | { ok: false; failure: Failure }> {
  const fields = Object.entries(files).map(([name, v]) => {
    const many = !(v instanceof Blob)
    const list = (many ? Array.from(v as ArrayLike<Blob>) : [v]) as (Blob & { name?: string })[]
    return { name, many, list: list.filter((f) => f.size > 0 || f.name) }
  })
  const total = fields.reduce((sum, f) => sum + f.list.reduce((n, file) => n + file.size, 0), 0)
  const values: Record<string, unknown> = {}
  let sentBytes = 0
  for (const { name, many, list } of fields) {
    const stored: unknown[] = []
    for (const file of list) {
      if (signal?.aborted) return failed(name, WRITE_CANCELLED)
      const asked = await dataService.fetchData(sourceId, {
        method: 'POST',
        path: upload.path,
        body: { name: file.name ?? name, size: file.size, type: file.type },
      })
      if (!asked.success) return { ok: false, failure: { success: false, error: toFormWriteError(asked.error) } as Failure }
      const body = asked.data as Record<string, unknown> | null
      const grant = (body && typeof body['data'] === 'object' && body['data'] ? body['data'] : body) as Record<string, unknown> | null
      const url = storageUrl(grant?.['url'], upload.origins ?? [])
      if (!url) return failed(name, `The upload address for "${name}" is missing, or its origin is not in the source's upload.origins.`)
      if (grant?.['value'] === undefined) return failed(name, `The upload answer for "${name}" has no "value" to write in the file's place.`)
      const init: RequestInit = {
        method: 'PUT',
        headers: (grant['headers'] ?? {}) as Record<string, string>,
        credentials: 'omit',
        body: file,
        ...(signal ? { signal } : {}),
      }
      const before = sentBytes
      const report = onProgress && total > 0 ? (part: number) => onProgress((before + part * file.size) / total) : undefined
      try {
        const res = report && typeof XMLHttpRequest !== 'undefined' ? await uploadWithProgress(url, init, report) : await fetch(url, init)
        if (!res.ok) return failed(name, `Storage refused "${name}" (HTTP ${res.status}).`)
      } catch {
        if (signal?.aborted) return failed(name, WRITE_CANCELLED)
        return failed(name, `"${name}" did not reach storage: the connection failed, or the storage's CORS rules do not allow this site.`)
      }
      sentBytes += file.size
      stored.push(grant['value'])
    }
    if (many) values[name] = stored
    else if (stored.length > 0) values[name] = stored[0]
  }
  // Stopped after the last byte, before the record: nothing is written.
  if (signal?.aborted) return failed(Object.keys(files)[0] ?? '', WRITE_CANCELLED)
  return { ok: true, values }
}
