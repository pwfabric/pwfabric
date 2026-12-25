/**
 * EXPRESSION_NAME_UNKNOWN (warning): a block's prop or a page's title reads a
 * name nothing on the page provides, so it is empty there: a placeholder meant as
 * text (`Write {{Product}} here.`), or a source's id misspelled.
 *
 * What an expression reads is asked of the evaluator that draws it
 * (`evaluate` with `onRead`), never guessed from its words. The names a page
 * has are those of expressions.md §2. Silent wherever the read may be meant
 * or may not be one:
 *  - the expression chooses or tests (`x ?? 'y'`, `!x`, `x ? a : b`, a
 *    comparison, `isEmpty(x)`): it handles a value that is not there;
 *  - an expression of the string does not evaluate here: the renderer then
 *    leaves the whole string as written, so its braces show, or it calls
 *    something only the page has;
 *  - the name is called on (`shop.price(…)`): it may be a capability;
 *  - the block or the prop is not one a manifest here declares, or the prop
 *    takes no binding (BLOCK_PROP_NOT_BINDABLE) or only some
 *    (BLOCK_PROP_BINDING_SOURCE).
 */
import type { BlockPropsCatalog, PackIssue } from '@pwfabric/pack'
import { createExpressionContext, evaluate } from '@pwfabric/runtime/headless'
import type { ServedPages } from './look.js'

export const EXPRESSION_NAME_UNKNOWN = 'EXPRESSION_NAME_UNKNOWN'

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The page scope's own names; `item` and `index` belong to a `repeat`, `result` to a write's `onSuccess`. */
const PAGE_NAMES: readonly string[] = ['state', 'me', 'item', 'index', 'result']

/** The renderer's reading of a string: one whole expression, or the expressions in a text. */
const WHOLE = /^\{\{((?:(?!\}\}).)+)\}\}$/s
const PARTS = /\{\{(.+?)\}\}/g
const QUOTED = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g
/** An operator that chooses or tests, or a helper that tests. */
const TESTS = /[!?<>|&]|==|(?:^|[^\w$.])(?:is[A-Z]\w*|typeof)\s*\(/

/** The app's words are not read here: `t(…)` answers with nothing. */
const SCOPE = createExpressionContext({}, { t: () => '' })

interface Read {
  readonly name: string
  /** The expression as written, braces included. */
  readonly text: string
}

/** The names a string needs for what it draws; none when the check cannot be sure of one. */
function neededNames(text: string): Read[] {
  const whole = WHOLE.exec(text)
  const found = whole ? [whole] : [...text.matchAll(PARTS)]
  const out: Read[] = []
  for (const m of found) {
    const expression = (m[1] ?? '').trim()
    const reads = new Set<string>()
    if (!evaluate(expression, { ...SCOPE, onRead: (name) => reads.add(name) }).success) return []
    const bare = expression.replace(QUOTED, '""')
    if (TESTS.test(bare)) continue
    const calledOn = new Set([...bare.matchAll(/([\w$-]+)\s*\.\s*[\w$]+\s*\(/g)].map((c) => c[1]))
    for (const name of reads) if (!calledOn.has(name)) out.push({ name, text: m[0] })
  }
  return out
}

/** The ids of the data sources a drawn page declares, in any of its capabilities. */
function sourceIdsOf(receipt: unknown): string[] {
  const capabilities = isRec(receipt) && Array.isArray(receipt['capabilities']) ? receipt['capabilities'] : []
  return capabilities.flatMap((c) => {
    const sources = isRec(c) && isRec(c['config']) ? c['config']['dataSources'] : undefined
    return Array.isArray(sources) ? sources.flatMap((s) => (isRec(s) && typeof s['id'] === 'string' ? [s['id']] : [])) : []
  })
}

function checkReceipt(receipt: unknown, path: string, known: ReadonlySet<string>, catalog: BlockPropsCatalog): PackIssue[] {
  if (!isRec(receipt)) return []
  const issues: PackIssue[] = []
  const judge = (value: unknown, at: string, where: string): void => {
    if (Array.isArray(value)) return value.forEach((v, i) => judge(v, `${at}[${i}]`, where))
    if (isRec(value)) return Object.entries(value).forEach(([k, v]) => judge(v, `${at}.${k}`, where))
    if (typeof value !== 'string' || !value.includes('{{')) return
    const told = new Set<string>()
    for (const { name, text } of neededNames(value)) {
      if (known.has(name) || name.startsWith('__') || told.has(name)) continue
      told.add(name)
      issues.push({
        severity: 'warning',
        code: EXPRESSION_NAME_UNKNOWN,
        path,
        message:
          `${where}${at} reads "${name}" in ${text}, but nothing on the page provides that name, so it is empty there. ` +
          `To show the braces as text, write {{'{{'}}${text.slice(2)}; to show data, read state.<key>, the id of one of the page's data sources, or item.<field> inside a repeat`,
      })
    }
  }
  const visit = (node: unknown, at: string): void => {
    if (!isRec(node)) return
    const type = node['type']
    const declared = typeof type === 'string' ? catalog.get(type)?.props : undefined
    if (declared && isRec(node['props'])) {
      const id = typeof node['id'] === 'string' && node['id'] ? ` "${node['id']}"` : ''
      for (const prop of declared) {
        if (prop.bindable === false || prop.bindableFrom !== undefined) continue
        judge(node['props'][prop.name], prop.name, `${at} (${type as string}${id}): `)
      }
    }
    const list = (blocks: unknown, name: string): void => {
      if (Array.isArray(blocks)) blocks.forEach((b, i) => visit(b, `${at}.${name}[${i}]`))
    }
    list(node['children'], 'children')
    list(node['repeatEmpty'], 'repeatEmpty')
    if (isRec(node['repeatLoading'])) list(node['repeatLoading']['blocks'], 'repeatLoading.blocks')
  }
  judge(receipt['title'], 'title', '')
  if (Array.isArray(receipt['blocks'])) receipt['blocks'].forEach((b, i) => visit(b, `blocks[${i}]`))
  return issues
}

/**
 * Every served page, and the layout once: a page sees its own sources and the
 * layout's; the layout is told only of a name that no page gives it.
 */
export function checkExpressionNames(served: Pick<ServedPages, 'pages' | 'layout' | 'layoutPath'>, catalog: BlockPropsCatalog): PackIssue[] {
  const scopes = served.pages.map((page) => sourceIdsOf(page.drawn))
  const issues = served.pages.flatMap((page, i) => checkReceipt(page.receipt, page.path, new Set([...PAGE_NAMES, ...(scopes[i] ?? [])]), catalog))
  if (served.layout) issues.push(...checkReceipt(served.layout, served.layoutPath, new Set([...PAGE_NAMES, ...sourceIdsOf(served.layout), ...scopes.flat()]), catalog))
  return issues
}
