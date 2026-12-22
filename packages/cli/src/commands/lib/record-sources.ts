/**
 * Findings about sources that read ONE record by id (`recordId`,
 * data-protocol §2.2):
 *
 *  - SOURCE_RECORD_ID_INVALID (error): a `recordId` source that also states a
 *    list member — `query` (filter, sort, pagination, search), `aggregate` or
 *    `serverQuery` — which it never applies, or a `recordId` on a source kind
 *    that reads no records (`static`, `state`).
 *  - ACCESS_VIEW_MISSING (error): a `recordId` source of the app's own records
 *    whose type the access rules name, but grant no subject `view` (`view`,
 *    `read`, with or without `own`). The record host answers a single record
 *    by the `view` grant, so such a page reads nothing for anyone. A type no
 *    rule names is ACCESS_RULE_MISSING's; an app with no rule at all is open
 *    in `pwf dev` and reported there.
 *  - SOURCE_RECORD_ID_SUGGESTED (info): an own-records list source that asks
 *    for one row by `id eq …` (with `notFoundWhenEmpty` or a `limit` of 1).
 *    It needs a `list` grant, so a visitor who may see one record must be let
 *    list all of them; `recordId` reads it with `view` alone.
 *
 * @module @pwfabric/cli/commands/lib/record-sources
 */
import type { PackIssue } from '@pwfabric/pack'
import { readAuth, readEntities, readReceipt, surfaceKeys, type AuthDeclaration } from '../../host/definitions.js'
import { parseRule } from '../../host/records.js'

type Rec = Record<string, unknown>
type ReceiptReader = (key: string) => Rec | undefined

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)
const normName = (s: string): string => s.toLowerCase().replace(/[\s_-]/g, '')

/** The list members a one-record source never applies. */
const LIST_MEMBERS = ['query', 'aggregate', 'serverQuery'] as const

function sourcesOf(receipt: unknown): Rec[] {
  const caps = isRec(receipt) && Array.isArray(receipt['capabilities']) ? receipt['capabilities'] : []
  return caps.flatMap((c: unknown) => (isRec(c) && isRec(c['config']) && Array.isArray(c['config']['dataSources']) ? c['config']['dataSources'] : [])).filter(isRec)
}

/** A filter that asks for exactly one id: `{ field: "id", operator: "eq", value }` and nothing else. */
function asksForOneId(query: unknown): boolean {
  if (!isRec(query) || !isRec(query['filter'])) return false
  const f = query['filter']
  return f['field'] === 'id' && f['operator'] === 'eq' && f['value'] !== undefined && f['and'] === undefined && f['or'] === undefined
}

/** Whether any rule for `type` grants `view` to anyone. */
function someoneMayView(type: string, auth: AuthDeclaration | undefined): { named: boolean; view: boolean } {
  const rules = (auth?.access.rules ?? []).filter((r) => normName(r.model) === normName(type))
  return { named: rules.length > 0, view: rules.some((r) => parseRule(r.rule).verbs.includes('view')) }
}

export function checkRecordSources(root: string, receiptOf: ReceiptReader = (key) => readReceipt(root, key)): PackIssue[] {
  let declared: Set<string>
  let auth: AuthDeclaration | undefined
  try {
    declared = new Set(readEntities(root).map((e) => e.typeId))
    auth = readAuth(root)
  } catch {
    return [] // not valid JSON: reported by the pack validation
  }
  const anyRule = (auth?.access.rules ?? []).length > 0
  const issues: PackIssue[] = []
  for (const key of surfaceKeys(root)) {
    let receipt: Rec | undefined
    try {
      receipt = receiptOf(key)
    } catch {
      continue
    }
    const path = `app/surfaces/${key}.receipt.json`
    for (const source of sourcesOf(receipt)) {
      const id = String(source['id'])
      const kind = source['kind']
      const type = typeof source['entityType'] === 'string' ? source['entityType'] : undefined
      const ownRecords = kind === 'entity' && type !== undefined && declared.has(type) && !(typeof source['connector'] === 'string' && source['connector'])
      if (source['recordId'] === undefined) {
        if (ownRecords && source['aggregate'] === undefined && asksForOneId(source['query'])) {
          const query = source['query'] as Rec
          const limit = isRec(query['pagination']) ? query['pagination']['limit'] : undefined
          if (source['notFoundWhenEmpty'] === true || limit === 1 || limit === '1') {
            issues.push({
              severity: 'info',
              code: 'SOURCE_RECORD_ID_SUGGESTED',
              path,
              message:
                `data source "${id}" lists ${type} records to find one by id, so it needs a "list" grant: whoever may see this record may list all of them. ` +
                `Read it by id instead — "recordId": ${JSON.stringify((query['filter'] as Rec)['value'])} in place of "query" — which needs only "view" and binds the record itself ({{${id}.<field>}})`,
            })
          }
        }
        continue
      }
      if (kind !== 'entity' && kind !== 'rest') {
        issues.push({
          severity: 'error',
          code: 'SOURCE_RECORD_ID_INVALID',
          path,
          message: `data source "${id}" is a "${String(kind)}" source and reads no records, so its "recordId" does nothing. Only an "entity" or a "rest" source reads one record by id`,
        })
        continue
      }
      const list = LIST_MEMBERS.filter((m) => source[m] !== undefined)
      if (list.length > 0) {
        issues.push({
          severity: 'error',
          code: 'SOURCE_RECORD_ID_INVALID',
          path,
          message:
            `data source "${id}" reads one record by "recordId" and also states ${list.map((m) => `"${m}"`).join(', ')}, which only a list reads: it is never applied. ` +
            `Remove ${list.length === 1 ? 'it' : 'them'}, or read a list with "query" and no "recordId"`,
        })
      }
      if (ownRecords && anyRule) {
        const { named, view } = someoneMayView(type as string, auth)
        if (named && !view) {
          issues.push({
            severity: 'error',
            code: 'ACCESS_VIEW_MISSING',
            path,
            message:
              `data source "${id}" reads one ${type} record by id, but no rule in app/definitions/auth.json lets anyone view ${type} records ("view" or "read"), ` +
              `so the host refuses it for every visitor. Add one, e.g. { "subject": "public", "model": "${type}", "rule": "view" } for a record anyone with its id may see, ` +
              `or { "subject": "member", "model": "${type}", "rule": "view own" } for each visitor's own`,
          })
        }
      }
    }
  }
  return issues
}
