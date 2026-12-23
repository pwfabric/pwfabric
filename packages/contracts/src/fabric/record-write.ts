/**
 * RECORD WRITE CONTRACT — what a session server does with a create or an
 * update of one of the app's own records (definitions, `entities.json`;
 * data-protocol §5).
 *
 * One pure function, so every server that hosts an app's records — the
 * reference development host (`pwf dev`) and a platform's session server —
 * answers a write the same way:
 *
 *  1. **Envelope members** (`id`, `entityType`, `createdAt`, `updatedAt`) are
 *     the server's and are DROPPED from the body, as they always were.
 *  2. **A field the entity does not declare is refused.**
 *  3. **Server-owned fields** (a field declared with `server`) are the
 *     server's to set:
 *       - `"owner"` — the caller's id on create; never changes after;
 *       - `"createdAt"` — the time of the create; never changes after;
 *       - `"updatedAt"` — the time of every create and update;
 *       - `{ "default": v }` — `v` on create; an update MAY change it (who
 *         may is the access rules), so a status starts as "placed" and staff
 *         move it on.
 *     A body that carries a value for one of them where the server sets it
 *     is REFUSED (not silently dropped): a client that sends `owner` is
 *     either wrong or forging, and both deserve the 400.
 *  4. **Declared types are checked STRICTLY** (definitions, "Field types"):
 *     `text` a string; `email` a string shaped like an address; `number` a
 *     finite JSON number — never a numeral in a string, which the writer
 *     converts before it sends; `boolean` `true` or `false`; `date` an ISO
 *     8601 date or date-time; `relation` a record id as a string; `enum` one
 *     of the field's `values`. A field of another type is carried
 *     unchecked. On a field that is not `text`, a blank string is no value.
 *     `null` is no value.
 *  5. **Bounds**: a `number` field's `min`, `max` and `integer`; a `text`
 *     or `email` field's `minLength`, `maxLength` (characters) and `pattern`
 *     (the whole value). A `date` names a day the calendar has.
 *  6. **`mustBe`**: a field that declares it holds exactly that value when it
 *     has one — a consent box is `{ "type": "boolean", "required": true,
 *     "mustBe": true }`, so `false` is refused.
 *  7. **`required`** fields must have a value on create — not absent, not
 *     `null`, not a blank string (of any type) — and an update may not
 *     clear one.
 *  8. **Relations point at a record the caller can read**, when the server
 *     says which those are (`relationReadable`): the target exists and the
 *     caller's `view` reach covers it, so a member cannot attach a note to
 *     another account's order.
 *
 * Every refusal is one `VALIDATION_FAILED` whose message lists each problem as
 * `<field>: <reason>`, separated by `; ` — the form highlights those fields.
 * Computed fields (`total = price × qty`) are out of scope.
 *
 * @module @pwfabric/contracts/record-write
 */

/** The server-owned roles a field may declare. */
/**
 * `owner` is the writer's id — what `own` rules match and what a page
 * compares with `{{me.id}}`. `ownerName` is the writer's display name (or
 * e-mail) at the time of the write, so a page can say WHO wrote a record
 * without resolving an id it cannot read.
 */
export const RECORD_SERVER_ROLES = ['owner', 'ownerName', 'createdAt', 'updatedAt'] as const
export type RecordServerRole = (typeof RECORD_SERVER_ROLES)[number]

/**
 * Field names that say who a record is about or by — an owner, an author, a
 * voter, an e-mail — however the app spells them (case, `_`, `-` and spaces
 * ignored).
 */
const IDENTITY_NAMES: ReadonlySet<string> = new Set([
  'owner', 'ownerid', 'ownername', 'owneremail',
  'createdby', 'createdbyid', 'createdbyname', 'createdbyemail',
  'updatedby', 'modifiedby', 'editor', 'editorid',
  'author', 'authorid', 'authorname', 'authoremail',
  'user', 'userid', 'username', 'useremail',
  'person', 'personid', 'voter', 'voterid', 'voteremail',
  'email', 'mail', 'emailaddress', 'upn', 'userprincipalname',
])

/**
 * Whether an entity field names a person: the server-set `owner` or
 * `ownerName`, an `email` field, or a field whose name says it (`createdBy`,
 * `voter`, `authorEmail`). An `aggregate` grant never counts by one, so a
 * number cannot say who voted for what (definitions, `access`).
 */
export function isIdentityField(field: { readonly name: string; readonly type?: string; readonly server?: unknown }): boolean {
  if (field.server === 'owner' || field.server === 'ownerName') return true
  if (field.type === 'email') return true
  const name = field.name.toLowerCase().replace(/[\s_-]/g, '')
  return IDENTITY_NAMES.has(name) || name.endsWith('email')
}

/** `server` on an entity field: a role, or a default set on create. */
export type RecordServerField = RecordServerRole | { readonly default: unknown }

/** An entity field as a record writer reads it (definitions, `entities.json`). */
export interface RecordFieldDeclaration {
  readonly name: string
  readonly type: string
  readonly required?: boolean
  /** `enum` only: the values the field may hold. */
  readonly values?: readonly string[]
  readonly server?: RecordServerField
  /** `number` only: the least value allowed. */
  readonly min?: number
  /** `number` only: the greatest value allowed. */
  readonly max?: number
  /** `number` only: a whole number. */
  readonly integer?: boolean
  /** `text` and `email`: the fewest characters a value may have. */
  readonly minLength?: number
  /** `text` and `email`: the most characters a value may have. */
  readonly maxLength?: number
  /** `text` and `email`: a regular expression the whole value must match. */
  readonly pattern?: string
  /** The one value the field may hold (a consent box: `true`). */
  readonly mustBe?: unknown
  /** `relation` only: the entity the field points at. */
  readonly targetTypeId?: string
}

export interface RecordWriteInput {
  readonly fields: readonly RecordFieldDeclaration[]
  /** The request body: the record itself, or a lone `{ data: { … } }` wrapper. */
  readonly body: Readonly<Record<string, unknown>>
  readonly op: 'create' | 'update'
  /** Who writes: the caller's id, or undefined for a visitor who has not signed in. */
  readonly callerId?: string
  /** The caller's display name (or e-mail), for an `ownerName` field. */
  readonly callerName?: string
  /** The time of the write, ISO 8601. */
  readonly now: string
  /**
   * Whether the caller may point a relation at record `id` of `targetTypeId`:
   * it exists and the caller's `view` reach covers it. Absent: relations are
   * checked by shape only.
   */
  readonly relationReadable?: (targetTypeId: string, id: string) => boolean
}

export type RecordWriteResult =
  | {
      readonly ok: true
      /** The fields to store: on create the whole record, on update the change. */
      readonly fields: Record<string, unknown>
    }
  | {
      readonly ok: false
      readonly code: 'VALIDATION_FAILED'
      /** `<field>: <reason>; <field>: <reason>` */
      readonly message: string
      /** The fields the message names, in order. */
      readonly fieldNames: readonly string[]
    }

/** The members of a record the server owns whatever the entity declares. */
export const RECORD_ENVELOPE_MEMBERS: ReadonlySet<string> = new Set(['id', 'entityType', 'createdAt', 'updatedAt'])
const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

/** An address: something, `@`, a domain with a dot — the shape, not deliverability. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * An ISO 8601 date or date-time that names a real day and time: the month
 * has that day (`2026-02-30` is no date; `Date.parse` rolled it on to
 * 2 March), the hour is under 24 and the minute and second under 60.
 */
export function isCalendarDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-](\d{2}):?(\d{2}))?)?$/.exec(text)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (mo < 1 || mo > 12 || d < 1) return false
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1]!
  if (d > days) return false
  if (m[4] !== undefined && (Number(m[4]) > 23 || Number(m[5]) > 59 || (m[6] !== undefined && Number(m[6]) > 59))) return false
  if (m[8] !== undefined && (Number(m[8]) > 23 || Number(m[9]) > 59)) return false
  return true
}

/** The characters of a text, as a person counts them (code points, not UTF-16 units). */
function lengthOf(text: string): number {
  return [...text].length
}

/** A pattern as the whole value must match it; `null` when it is not a regular expression (validate reports it). */
export function recordPatternOf(pattern: string): RegExp | null {
  try {
    return new RegExp(`^(?:${pattern})$`, 'u')
  } catch {
    return null
  }
}

/** Why a text breaks its field's `minLength`, `maxLength` or `pattern`; `undefined` when it keeps them. An empty text is not checked. */
function textRuleError(field: Pick<RecordFieldDeclaration, 'minLength' | 'maxLength' | 'pattern'>, text: string): string | undefined {
  if (text === '') return undefined
  const n = lengthOf(text)
  if (typeof field.maxLength === 'number' && n > field.maxLength) return `must be at most ${field.maxLength} characters`
  if (typeof field.minLength === 'number' && n < field.minLength) return `must be at least ${field.minLength} characters`
  if (typeof field.pattern === 'string' && field.pattern !== '') {
    const re = recordPatternOf(field.pattern)
    if (re && !re.test(text)) return 'does not have the expected form'
  }
  return undefined
}

/** Is `server` a role (or a default) this contract knows? */
export function isRecordServerField(server: unknown): server is RecordServerField {
  if (typeof server === 'string') return (RECORD_SERVER_ROLES as readonly string[]).includes(server)
  return Boolean(server) && typeof server === 'object' && !Array.isArray(server) && 'default' in (server as object)
}

/**
 * A value read as its declared type. `{ value }` when it is one (`undefined`
 * for no value), `{ error }` when it is not.
 */
export function readRecordFieldValue(
  field: Pick<RecordFieldDeclaration, 'type' | 'values' | 'min' | 'max' | 'integer' | 'minLength' | 'maxLength' | 'pattern'>,
  raw: unknown
): { readonly value: unknown } | { readonly error: string } {
  if (raw === null || raw === undefined) return { value: undefined }
  const blank = typeof raw === 'string' && raw.trim() === ''
  switch (field.type) {
    case 'text': {
      if (typeof raw !== 'string') return { error: 'must be text' }
      const wrong = textRuleError(field, raw)
      return wrong ? { error: wrong } : { value: raw }
    }
    case 'email': {
      if (blank) return { value: undefined }
      if (typeof raw !== 'string' || !EMAIL.test(raw.trim())) return { error: 'must be an e-mail address' }
      const wrong = textRuleError(field, raw.trim())
      return wrong ? { error: wrong } : { value: raw.trim() }
    }
    case 'number': {
      if (blank) return { value: undefined }
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return { error: 'must be a number' }
      if (field.integer === true && !Number.isInteger(raw)) return { error: 'must be a whole number' }
      if (typeof field.min === 'number' && raw < field.min) return { error: `must be at least ${field.min}` }
      if (typeof field.max === 'number' && raw > field.max) return { error: `must be at most ${field.max}` }
      return { value: raw }
    }
    case 'boolean': {
      if (blank) return { value: undefined }
      return typeof raw === 'boolean' ? { value: raw } : { error: 'must be true or false' }
    }
    case 'date': {
      if (blank) return { value: undefined }
      if (typeof raw === 'string' && isCalendarDate(raw.trim())) {
        return { value: raw.trim() }
      }
      return { error: 'must be an ISO 8601 date' }
    }
    case 'relation': {
      if (blank) return { value: undefined }
      if (typeof raw === 'string') return { value: raw.trim() }
      return { error: 'must be the id of a record' }
    }
    case 'enum': {
      if (blank) return { value: undefined }
      const values = field.values ?? []
      return typeof raw === 'string' && values.includes(raw)
        ? { value: raw }
        : { error: `must be one of ${values.map((v) => JSON.stringify(v)).join(', ')}` }
    }
    default:
      // A type this contract does not define is carried as written.
      return { value: raw }
  }
}

/** The body itself, or what a lone `{ data: { … } }` wrapper holds. */
function unwrap(body: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const keys = Object.keys(body)
  const inner = body['data']
  return keys.length === 1 && keys[0] === 'data' && inner && typeof inner === 'object' && !Array.isArray(inner)
    ? (inner as Record<string, unknown>)
    : body
}

/** Is a server-owned field the server's to set on this write? */
function serverSets(server: RecordServerField, op: 'create' | 'update'): boolean {
  if (typeof server === 'object') return op === 'create'
  return true
}

/** What the server writes into a server-owned field on this write; `undefined` to leave it. */
function serverValue(server: RecordServerField, input: RecordWriteInput): unknown {
  if (typeof server === 'object') return input.op === 'create' ? server.default : undefined
  if (server === 'owner') return input.op === 'create' ? input.callerId : undefined
  if (server === 'ownerName') return input.op === 'create' ? input.callerName : undefined
  if (server === 'createdAt') return input.op === 'create' ? input.now : undefined
  return input.now // updatedAt
}

/** Check a create or an update of one record against its entity's fields (see the module header). */
export function prepareRecordWrite(input: RecordWriteInput): RecordWriteResult {
  const byName = new Map(input.fields.map((f) => [f.name, f]))
  const problems: [string, string][] = []
  const out: Record<string, unknown> = {}

  for (const [name, raw] of Object.entries(unwrap(input.body))) {
    if (RECORD_ENVELOPE_MEMBERS.has(name) || UNSAFE_KEYS.has(name)) continue
    const field = byName.get(name)
    if (!field) {
      problems.push([name, 'is not a field of this record'])
      continue
    }
    if (field.server !== undefined && isRecordServerField(field.server) && serverSets(field.server, input.op)) {
      problems.push([name, 'is set by the server'])
      continue
    }
    const read = readRecordFieldValue(field, raw)
    if ('error' in read) {
      problems.push([name, read.error])
      continue
    }
    if (read.value !== undefined && 'mustBe' in field && field.mustBe !== undefined && read.value !== field.mustBe) {
      problems.push([name, `must be ${JSON.stringify(field.mustBe)}`])
      continue
    }
    if (
      read.value !== undefined &&
      field.type === 'relation' &&
      typeof field.targetTypeId === 'string' &&
      input.relationReadable &&
      !input.relationReadable(field.targetTypeId, read.value as string)
    ) {
      problems.push([name, `does not name a readable ${field.targetTypeId} record`])
      continue
    }
    if (read.value !== undefined) out[name] = read.value
    else if (input.op === 'update') out[name] = null
  }

  for (const field of input.fields) {
    if (field.server !== undefined && isRecordServerField(field.server)) {
      const value = serverValue(field.server, input)
      if (value !== undefined) out[field.name] = value
      continue
    }
    if (!field.required) continue
    const v = out[field.name]
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '')
    const missing = input.op === 'create' ? empty : field.name in out && empty
    if (missing && !problems.some(([n]) => n === field.name)) {
      problems.push([field.name, input.op === 'create' ? 'is required' : 'cannot be emptied'])
    }
  }

  if (problems.length > 0) {
    return {
      ok: false,
      code: 'VALIDATION_FAILED',
      message: problems.map(([n, why]) => `${n}: ${why}`).join('; '),
      fieldNames: problems.map(([n]) => n),
    }
  }
  return { ok: true, fields: out }
}
