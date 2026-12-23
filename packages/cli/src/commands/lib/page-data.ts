/**
 * Findings about a page's data and forms, judged on the page as the visitor
 * gets it (drawn in the layout, so a source or a form the layout gives every
 * page is seen with the page that reads it):
 *
 *  - ENDPOINT_NAMES_SOURCE (warning): a `rest` source's `endpoint` holds an
 *    expression that names another data source. An endpoint's expressions see
 *    the page's state (`state.*`) only, so the name reads nothing and the
 *    address resolves to nothing, silently.
 *  - FORM_FIELD_DUPLICATE (warning): two fields of one name inside one form.
 *    Both stay mounted and both are sent (a field hidden by `visibleWhen`
 *    too), and a hidden `required` one stops the form out of sight.
 *  - SOURCE_CYCLE (error): sources whose queries read each other in a circle.
 *    Each waits for the other's rows, so none can be asked.
 *  - WRITE_VALUES_MISSING (error): a `create` or `update` write with no
 *    `values` outside a form's `onSubmitAction` (where it takes the submitted
 *    fields): it would write an empty record, or change nothing and say saved.
 *  - WHEN_TRUE_ACTION_REFUSED (error): a `when:true` behaviour names an
 *    action it may not run (a write, a capability, a download, an `auth:*`
 *    action, a navigate off the app): the runtime drops it.
 *  - ON_SUCCESS_NOT_RUN (warning): an `onSuccess` names an action that is
 *    never run there: a `write` or an `auth:*` action, and a `capability`
 *    action in a capability's own (data-protocol §1.2, §1.3, §4).
 *
 * A finding the layout gives every page is reported once.
 */
import type { PackIssue } from '@pwfabric/pack'
import { isWhenTrueEvent, whenTrueActionAllowed } from '@pwfabric/contracts'

export const ENDPOINT_NAMES_SOURCE = 'ENDPOINT_NAMES_SOURCE'
export const FORM_FIELD_DUPLICATE = 'FORM_FIELD_DUPLICATE'
export const SOURCE_CYCLE = 'SOURCE_CYCLE'
export const ON_SUCCESS_NOT_RUN = 'ON_SUCCESS_NOT_RUN'
export const WRITE_VALUES_MISSING = 'WRITE_VALUES_MISSING'
export const WHEN_TRUE_ACTION_REFUSED = 'WHEN_TRUE_ACTION_REFUSED'

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The page, as far as these checks read it. */
export interface PageForData {
  readonly path: string
  readonly drawn: unknown
}

const EXPRESSION = /\{\{([\s\S]*?)\}\}/g

/** Capability entries of one name (`persistence`, `entities`): `platform/persistence`, or a hosted record's `{ id }`. */
function configsOf(receipt: Rec, short: string): Rec[] {
  const caps = Array.isArray(receipt['capabilities']) ? receipt['capabilities'] : []
  const out: Rec[] = []
  for (const c of caps) {
    if (!isRec(c)) continue
    const name = typeof c['capability'] === 'string' ? c['capability'] : typeof c['id'] === 'string' ? c['id'] : ''
    if ((name === short || name.endsWith(`/${short}`)) && isRec(c['config'])) out.push(c['config'])
  }
  return out
}

/** The identifiers an expression reads at the top: not a member (`a.b`), not a call (`f(`), not inside a string. */
function rootNamesOf(expression: string): string[] {
  const bare = expression.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""')
  const names: string[] = []
  for (const m of bare.matchAll(/(^|[^A-Za-z0-9_$.])([A-Za-z_$][A-Za-z0-9_$]*)(?!\s*\()(?![A-Za-z0-9_$])/g)) {
    const before = bare.slice(0, (m.index ?? 0) + (m[1]?.length ?? 0)).replace(/\s+$/, '')
    if (before.endsWith('.')) continue
    names.push(m[2] as string)
  }
  return names
}

/** ENDPOINT_NAMES_SOURCE for one drawn page. */
export function checkEndpointExpressions(page: PageForData): PackIssue[] {
  const receipt = page.drawn
  if (!isRec(receipt)) return []
  const sources: Rec[] = []
  for (const config of configsOf(receipt, 'persistence')) {
    if (Array.isArray(config['dataSources'])) for (const s of config['dataSources']) if (isRec(s)) sources.push(s)
  }
  const ids = new Set(sources.map((s) => s['id']).filter((id): id is string => typeof id === 'string'))
  const issues: PackIssue[] = []
  for (const source of sources) {
    const endpoint = source['endpoint']
    if (source['kind'] !== 'rest' || typeof endpoint !== 'string' || !endpoint.includes('{{')) continue
    const named = new Set<string>()
    for (const m of endpoint.matchAll(EXPRESSION)) {
      for (const name of rootNamesOf(m[1] ?? '')) if (ids.has(name)) named.add(name)
    }
    for (const name of named) {
      issues.push({
        severity: 'warning',
        code: ENDPOINT_NAMES_SOURCE,
        path: page.path,
        message: `data source "${String(source['id'])}": its endpoint reads the data source "${name}", but an endpoint's expressions see page state (state.*) only, so the address resolves to nothing. Put the value in page state (a setState, or a urlState key) and read state.<key> there`,
      })
    }
  }
  return issues
}

/** Every string inside a value. */
function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  return isRec(value) ? Object.values(value).flatMap(stringsIn) : []
}

/** SOURCE_CYCLE for one drawn page: each circle once. */
export function checkSourceCycles(page: PageForData): PackIssue[] {
  const receipt = page.drawn
  if (!isRec(receipt)) return []
  const reads = new Map<string, string[]>()
  for (const config of configsOf(receipt, 'persistence')) {
    for (const s of Array.isArray(config['dataSources']) ? config['dataSources'] : []) {
      if (!isRec(s) || typeof s['id'] !== 'string' || s['kind'] === 'state') continue
      const texts = stringsIn([s['query'], isRec(s['aggregate']) ? s['aggregate']['filter'] : undefined])
      reads.set(s['id'], texts.flatMap((t) => [...t.matchAll(EXPRESSION)].flatMap((m) => rootNamesOf(m[1] ?? ''))))
    }
  }
  const issues: PackIssue[] = []
  const told = new Set<string>()
  for (const id of reads.keys()) {
    const seen = new Set<string>()
    const paths = [[id]]
    for (let path = paths.shift(); path; path = paths.shift()) {
      for (const next of reads.get(path[path.length - 1] as string) ?? []) {
        if (next === id) {
          const key = [...path].sort().join('\n')
          if (told.has(key)) continue
          told.add(key)
          issues.push({
            severity: 'error',
            code: SOURCE_CYCLE,
            path: page.path,
            message: `data sources read each other in a circle (${[...path, id].join(' → ')}): each waits for the rows of the other, so none is ever asked. Take one of the reads out`,
          })
        } else if (next !== 'state' && next !== 'me' && reads.has(next) && !seen.has(next)) {
          seen.add(next)
          paths.push([...path, next])
        }
      }
    }
  }
  return issues
}

/** WHEN_TRUE_ACTION_REFUSED for one drawn page (data-protocol §1, behaviours). */
export function checkWhenTrue(page: PageForData): PackIssue[] {
  const receipt = page.drawn
  if (!isRec(receipt)) return []
  const issues: PackIssue[] = []
  for (const config of configsOf(receipt, 'persistence')) {
    for (const b of Array.isArray(config['behaviors']) ? config['behaviors'] : []) {
      if (!isRec(b) || !isWhenTrueEvent(b['event'])) continue
      for (const a of Array.isArray(b['actions']) ? b['actions'] : []) {
        if (whenTrueActionAllowed(a)) continue
        const type = isRec(a) && typeof a['type'] === 'string' ? a['type'] : String(a)
        issues.push({
          severity: 'error',
          code: WHEN_TRUE_ACTION_REFUSED,
          path: page.path,
          message:
            `the when:true behaviour "${String(b['id'] ?? '')}" names a "${type}" action, which it may not run: a condition turning true is no visitor's act, so it may only change the page (state, sources, blocks, an in-app navigate, print, copy, share), never write, call a capability, download, sign in or out, or leave the app. ` +
            'Let the visitor fire it: a button the condition shows (visibleWhen)',
        })
      }
    }
  }
  return issues
}

/** WRITE_VALUES_MISSING for one drawn page (data-protocol §1.3). */
export function checkWriteValues(page: PageForData, performs?: (blockType: string) => boolean): PackIssue[] {
  const receipt = page.drawn
  if (!isRec(receipt)) return []
  const issues: PackIssue[] = []
  const visit = (value: unknown, inForm: boolean): void => {
    if (Array.isArray(value)) return value.forEach((v) => visit(v, inForm))
    if (!isRec(value)) return
    // ONLY WHERE THE ENGINE PERFORMS THE WRITE: an action handed as a prop to
    // a block of the app's own (or a pack outside the kit) is that block's to
    // send, and it may add the values itself (`ctx.perform({ ...send, values })`).
    if (performs && typeof value['type'] === 'string' && typeof value['id'] === 'string' && isRec(value['props']) && !performs(value['type'])) {
      visit(value['children'], inForm)
      return
    }
    if (value['type'] === 'write' && (value['op'] === 'create' || value['op'] === 'update') && value['values'] === undefined && !inForm) {
      issues.push({
        severity: 'error',
        code: WRITE_VALUES_MISSING,
        path: page.path,
        message: `the ${String(value['op'])} write to "${String(value['sourceId'] ?? '')}" has no values and is not a form's onSubmitAction, so it would ${value['op'] === 'create' ? 'post an empty record' : 'change nothing and report success'}. Write its values, or make it the onSubmitAction of the form that holds them`,
      })
    }
    for (const [k, v] of Object.entries(value)) {
      // A write named in an onSuccess / onError is not run (ON_SUCCESS_NOT_RUN says so).
      if (value['type'] === 'write' && (k === 'onSuccess' || k === 'onError')) continue
      visit(v, inForm || (k === 'onSubmitAction' && value['type'] !== 'write'))
    }
  }
  visit(receipt['blocks'], false)
  for (const config of configsOf(receipt, 'persistence')) visit(config['behaviors'], false)
  return issues
}

/** ON_SUCCESS_NOT_RUN for one drawn page: in every `write` and `capability` action, and every form binding. */
export function checkOnSuccess(page: PageForData): PackIssue[] {
  const receipt = page.drawn
  if (!isRec(receipt)) return []
  const issues: PackIssue[] = []
  const judge = (actions: unknown, owner: string, capability: boolean, hook: 'onSuccess' | 'onError' = 'onSuccess'): void => {
    for (const action of Array.isArray(actions) ? actions : []) {
      const type = isRec(action) && typeof action['type'] === 'string' ? action['type'] : ''
      if (type !== 'write' && !type.startsWith('auth:') && !(capability && type === 'capability')) continue
      issues.push({
        severity: 'warning',
        code: ON_SUCCESS_NOT_RUN,
        path: page.path,
        message:
          `the ${hook} of ${owner} names a "${type}" action, which is not run there, so nothing happens. ` +
          (type === 'write' ? 'Write one record: put what belongs together in it, or let the visitor fire the second write' : 'Let the visitor fire it, from a block of its own'),
      })
    }
  }
  for (const config of configsOf(receipt, 'entities')) {
    for (const b of Array.isArray(config['formBindings']) ? config['formBindings'] : []) {
      if (!isRec(b)) continue
      judge(b['onSuccess'], `the form binding of "${String(b['formId'] ?? '')}"`, false)
      judge(b['onError'], `the form binding of "${String(b['formId'] ?? '')}"`, false, 'onError')
    }
  }
  const visit = (value: unknown, at: string): void => {
    if (Array.isArray(value)) return value.forEach((v) => visit(v, at))
    if (!isRec(value)) return
    const here = typeof value['id'] === 'string' && typeof value['type'] === 'string' && isRec(value['props']) ? `block "${value['id']}"` : at
    if (value['type'] === 'write') judge(value['onSuccess'], `the write to "${String(value['sourceId'] ?? '')}" (${here})`, false)
    if (value['type'] === 'write') judge(value['onError'], `the write to "${String(value['sourceId'] ?? '')}" (${here})`, false, 'onError')
    if (value['type'] === 'capability' && typeof value['action'] === 'string') judge(value['onSuccess'], `the action "${String(value['capability'] ?? '')}.${value['action']}" (${here})`, true)
    for (const v of Object.values(value)) visit(v, here)
  }
  visit(receipt['blocks'], 'the page')
  for (const config of configsOf(receipt, 'persistence')) visit(config['behaviors'], 'a behavior')
  return issues
}

/** A block type that is one form of a page: `form`, `form.form`, `<pack>.form`. */
const isFormType = (type: unknown): boolean => typeof type === 'string' && (type === 'form' || /(^|[./:])form$/.test(type))
/**
 * A block type that is a field of a form: its `name` is what the form sends it
 * under (an icon's `name` is its picture, not a field). A pack may name its
 * fields otherwise; the finding is advice, so it reads the usual words.
 */
const FIELD_TYPE = /input|textarea|text-area|select|dropdown|combobox|picker|slider|switch|upload|file|field|date|time|number|password|rating|stepper/i
/** A type whose blocks share a name on purpose: the options of one group. */
const SHARES_NAME = /radio|checkbox|toggle-group|segment|option/i

function formIdsOf(receipt: Rec): Set<string> {
  const ids = new Set<string>()
  for (const config of configsOf(receipt, 'entities')) {
    if (Array.isArray(config['formBindings'])) for (const b of config['formBindings']) if (isRec(b) && typeof b['formId'] === 'string') ids.add(b['formId'])
  }
  return ids
}

interface Field {
  readonly name: string
  readonly at: string
  readonly required: boolean
  /** Hidden by the field's own `visibleWhen` / `if` or one of its ancestors' inside the form. */
  readonly conditional: boolean
}

function fieldsOf(form: Rec, formAt: string): Field[] {
  const out: Field[] = []
  const walk = (node: unknown, at: string, conditional: boolean): void => {
    if (!isRec(node)) return
    const props = isRec(node['props']) ? node['props'] : {}
    const here = conditional || node['visibleWhen'] !== undefined || node['if'] !== undefined
    if (typeof props['name'] === 'string' && props['name'] !== '' && FIELD_TYPE.test(String(node['type'])) && !SHARES_NAME.test(String(node['type'])) && node['disabled'] !== true) {
      out.push({ name: props['name'], at, required: props['required'] === true, conditional: here })
    }
    if (Array.isArray(node['children'])) node['children'].forEach((c, i) => walk(c, `${at}.children[${i}]`, here))
  }
  if (Array.isArray(form['children'])) form['children'].forEach((c, i) => walk(c, `${formAt}.children[${i}]`, false))
  return out
}

/** FORM_FIELD_DUPLICATE for one drawn page. */
export function checkFormFields(page: PageForData): PackIssue[] {
  const receipt = page.drawn
  if (!isRec(receipt) || !Array.isArray(receipt['blocks'])) return []
  const bound = formIdsOf(receipt)
  const issues: PackIssue[] = []
  const visit = (node: unknown, at: string): void => {
    if (!isRec(node)) return
    const id = typeof node['id'] === 'string' ? node['id'] : ''
    if (isFormType(node['type']) || (id !== '' && bound.has(id))) {
      const byName = new Map<string, Field[]>()
      for (const f of fieldsOf(node, at)) byName.set(f.name, [...(byName.get(f.name) ?? []), f])
      for (const [name, fields] of byName) {
        if (fields.length < 2) continue
        const hiddenRequired = fields.some((f) => f.conditional && f.required)
        issues.push({
          severity: 'warning',
          code: FORM_FIELD_DUPLICATE,
          path: page.path,
          message:
            `${at}${id ? ` ("${id}")` : ''} has ${fields.length} fields named "${name}" (${fields.map((f) => f.at).join(', ')}): the form sends all of them` +
            (hiddenRequired ? ', and a required one that is hidden by visibleWhen still blocks the form out of sight' : '') +
            '. Give each field its own name, or draw one field whose label changes',
        })
      }
    }
    if (Array.isArray(node['children'])) node['children'].forEach((c, i) => visit(c, `${at}.children[${i}]`))
  }
  receipt['blocks'].forEach((b, i) => visit(b, `blocks[${i}]`))
  return issues
}

/** These checks over every page, a finding the layout gives every page reported once. */
export function checkPageData(pages: readonly PageForData[], performs?: (blockType: string) => boolean): PackIssue[] {
  const seen = new Set<string>()
  const out: PackIssue[] = []
  for (const page of pages) {
    for (const issue of [...checkEndpointExpressions(page), ...checkSourceCycles(page), ...checkFormFields(page), ...checkOnSuccess(page), ...checkWriteValues(page, performs), ...checkWhenTrue(page)]) {
      const key = `${issue.code}\n${issue.message}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(issue)
    }
  }
  return out
}
