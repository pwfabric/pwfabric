/**
 * The first paint checked in a browser (pwapp-format §2.5): the logic of the
 * engine's `scripts/hydration-check.mjs`, for `pwf check --hydration`.
 *
 * Every painted page (`#pw-first-paint`) is opened in Chromium through
 * Playwright, served as `pwf run` serves it, and FAILS when React reports
 * the HTML did not match its first render, when a painted node is gone after
 * hydration (drawn again, not adopted), when the painted root was not
 * hydrated at all (the positive control: the root carries React's fiber), or
 * when the frame's stylesheet (`#pw-static-layout`) outlives the update
 * that brings the page to the window's width. A record page is opened with a
 * real id from its fallback rows or the app's content, and must load it.
 *
 * Playwright is an optional peer: {@link loadPlaywright} finds it beside the
 * app or beside pwf, and answers null when neither has it.
 */
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The part of Playwright this check drives. */
export interface Chromium {
  launch(options?: { args?: string[] }): Promise<Browser>
}
interface Browser {
  newContext(options: { viewport: { width: number; height: number }; serviceWorkers: 'block' }): Promise<Context>
  close(): Promise<void>
}
interface Context {
  route(url: RegExp, handler: (route: { abort(): Promise<void> }) => Promise<void>): Promise<void>
  /** Playwright 1.48 and later. */
  routeWebSocket?(url: RegExp, handler: (ws: { close(): Promise<void> | void }) => void): Promise<void>
  newPage(): Promise<Page>
  close(): Promise<void>
}
interface PageRoute {
  fallback(): Promise<void>
  request(): { url(): string; resourceType(): string }
}
interface Page {
  on(event: string, handler: (x: never) => void): void
  route(url: RegExp, handler: (route: PageRoute) => Promise<void>): Promise<void>
  addInitScript(script: string): Promise<void>
  goto(url: string): Promise<unknown>
  waitForTimeout(ms: number): Promise<void>
  evaluate<T>(expression: string): Promise<T>
  screenshot(options: { path: string; fullPage: boolean }): Promise<unknown>
  emulateMedia(options: { colorScheme: 'light' | 'dark' }): Promise<void>
  close(): Promise<void>
}

export type PlaywrightLoader = (cwd: string) => Promise<Chromium | null>

/** An http(s) or ws(s) address on any host but this machine's loopback. */
export const OFF_MACHINE = /^(?:https?|wss?):\/\/(?!(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?#]|$))/i

/** Chromium resolves no name but this machine's: defence in depth beside the routes below. */
export const LOOPBACK_ONLY_ARGS = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']

/** Chromium for pwf check and pwf shoot: it resolves no host but this machine. */
export function launchLocal(chromium: Chromium): Promise<Browser> {
  return chromium.launch({ args: LOOPBACK_ONLY_ARGS })
}

/**
 * A page that reaches this machine only: in a context of its own with
 * service workers blocked, every request (popups included) and every
 * WebSocket to another host refused. `done` closes page and context.
 */
export async function localPage(browser: Browser, viewport: { width: number; height: number }): Promise<{ page: Page; done: () => Promise<void> }> {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' })
  await context.route(OFF_MACHINE, (route) => route.abort())
  if (context.routeWebSocket) await context.routeWebSocket(OFF_MACHINE, (ws) => void ws.close())
  const page = await context.newPage()
  return { page, done: () => context.close() }
}

/** The line printed when Playwright is not installed. */
export const PLAYWRIGHT_MISSING =
  'Playwright is not installed. It is an optional peer of pwf: install it beside the app (npm i -D playwright, or pnpm add -D playwright), then its browser (npx playwright install chromium).'

/** Finds `playwright` beside the app (resolved from `cwd`), else beside pwf; null when neither has it. */
export const loadPlaywright: PlaywrightLoader = async (cwd) => {
  const tries: (() => Promise<unknown>)[] = [
    async () => {
      const from = existsSync(join(cwd, 'package.json')) ? join(cwd, 'package.json') : join(cwd, 'noop.js')
      return import(pathToFileURL(createRequire(from).resolve('playwright')).href)
    },
    // A specifier held in a variable: a bundler or the type checker does not require it.
    async () => {
      const name = 'playwright'
      return import(name)
    },
  ]
  for (const attempt of tries) {
    try {
      const mod = (await attempt()) as { chromium?: Chromium; default?: { chromium?: Chromium } }
      const chromium = mod.chromium ?? mod.default?.chromium
      if (chromium) return chromium
    } catch {
      // not there
    }
  }
  return null
}

interface PageInfo {
  readonly query: string
  readonly isRecord: boolean
  readonly hasFallbackId?: boolean
  readonly sessionBlocks?: Set<string>
  /** Blocks redrawn once a derived seed is set, by design ({@link derivedSeedBlocks}). */
  readonly seedBlocks?: Set<string>
  /** The app's not-found page: drawn where another page was expected, the check fails. */
  readonly notFoundKey?: string
  /** The locale the page is opened in: its receipt there may be `<key>.<lang>.receipt.json`. */
  readonly lang?: string
}

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v)
const sourcesOf = (receipt: Json): Json[] =>
  (Array.isArray(receipt['capabilities']) ? receipt['capabilities'] : [])
    .filter(isObj)
    .flatMap((c) => (isObj(c['config']) && Array.isArray(c['config']['dataSources']) ? c['config']['dataSources'] : []))
    .filter(isObj)

/** The blocks whose own definition reads the loading or error state of a `requiresSession` source. */
function sessionStateBlocks(receipt: Json): Set<string> {
  const ids = sourcesOf(receipt).filter((s) => s['requiresSession'] === true && typeof s['id'] === 'string').map((s) => String(s['id']))
  const out = new Set<string>()
  if (ids.length === 0) return out
  const names = ids.map((i) => i.replace(/[^A-Za-z0-9_]/g, '')).join('|')
  const reads = new RegExp(String.raw`__(?:loading|errors|errorCodes)\.(?:${names})\b`)
  const walk = (blocks: unknown, inside: boolean): void => {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (!isObj(block)) continue
      const { children, ...own } = block
      const marked = inside || reads.test(JSON.stringify(own))
      if (marked && typeof block['id'] === 'string') out.add(block['id'])
      walk(children, marked)
    }
  }
  walk(receipt['blocks'], false)
  return out
}

/**
 * The blocks whose own definition reads a DERIVED seed: an `initialState` key
 * whose value carries an expression (`"cartRead": "{{true}}"`). The runtime
 * evaluates such a seed once, when the page's first data pass has settled —
 * after hydration — so the first frame has the key unset, and a block that
 * waits on it (a repeater's `loadingWhen` loading frame, the shop basket's
 * pattern) is painted in that state and redrawn when the seed lands. That is
 * an update after hydration, like a record arriving, not a mismatch. The
 * block and everything inside it.
 */
function derivedSeedBlocks(receipt: Json): Set<string> {
  const keys = new Set<string>()
  for (const cap of Array.isArray(receipt['capabilities']) ? receipt['capabilities'] : []) {
    const seeds = isObj(cap) && isObj(cap['config']) && isObj(cap['config']['initialState']) ? cap['config']['initialState'] : {}
    for (const [key, value] of Object.entries(seeds)) if (typeof value === 'string' && /\{\{.+?\}\}/.test(value)) keys.add(key)
  }
  const out = new Set<string>()
  if (keys.size === 0) return out
  const names = [...keys].map((k) => k.replace(/[^A-Za-z0-9_]/g, '')).join('|')
  const reads = new RegExp(String.raw`\bstate\.(?:${names})\b`)
  const walk = (blocks: unknown, inside: boolean): void => {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (!isObj(block)) continue
      const { children, ...own } = block
      const marked = inside || reads.test(JSON.stringify(own))
      if (marked && typeof block['id'] === 'string') out.add(block['id'])
      walk(children, marked)
    }
  }
  walk(receipt['blocks'], false)
  return out
}

/** Whether a page is a record page, and the query that opens it with a real record id. */
export function recordPageInfo(out: string, key: string, app: string | null): PageInfo {
  let receipt: Json
  try {
    receipt = JSON.parse(readFileSync(join(out, 'pwpack', 'surfaces', `${key}.receipt.json`), 'utf8')) as Json
  } catch {
    return { query: '', isRecord: false }
  }
  const sessionBlocks = sessionStateBlocks(receipt)
  const seedBlocks = derivedSeedBlocks(receipt)
  const recordSources = sourcesOf(receipt).filter((s) => s['notFoundWhenEmpty'] === true)
  if (recordSources.length === 0) return { query: '', isRecord: false, sessionBlocks, seedBlocks }
  const realId = (source: Json): unknown => {
    const row = (Array.isArray(source['fallback']) ? source['fallback'] : []).find((r) => isObj(r) && 'id' in r) as Json | undefined
    if (row) return row['id']
    if (app && typeof source['entityType'] === 'string') {
      try {
        const content = JSON.parse(readFileSync(join(app, 'app', 'content', `${source['entityType']}.json`), 'utf8')) as unknown
        const rows = Array.isArray(content) ? content : isObj(content) && Array.isArray(content['data']) ? content['data'] : []
        const r = rows.find((x: unknown) => isObj(x) && 'id' in x) as Json | undefined
        if (r) return r['id']
      } catch {
        // no content for this type
      }
    }
    return null
  }
  const params = new URLSearchParams()
  let hasFallbackId = false
  for (const source of recordSources) {
    const keys = new Set([...JSON.stringify(source).matchAll(/state\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1] as string))
    const id = realId(source)
    for (const k of keys) {
      if (params.has(k)) continue
      if (id !== null && id !== undefined) {
        params.set(k, String(id))
        hasFallbackId = true
      } else params.set(k, 'pw-check-seed')
    }
  }
  const query = params.toString() ? `?${params.toString()}` : ''
  return { query, isRecord: true, hasFallbackId, sessionBlocks, seedBlocks }
}

interface Seen {
  /** The page the document shows (`<html data-pw-page>`). */
  shown?: string | null
  layoutLeft: boolean
  painted: number
  kept: boolean
  hydrated: boolean
  gone: string[]
  goneBlocks: (string | null)[]
}

/** One painted page at one width: its problems, or why it was skipped. */
export async function checkPage(browser: Browser, origin: string, key: string, info: PageInfo, width: number, address: string): Promise<{ problems: string[]; skipped?: string }> {
  // The check reaches the build on this machine only (localPage).
  const { page, done } = await localPage(browser, { width, height: 844 })
  const problems: string[] = []
  page.on('console', ((m: { text(): string }) => {
    const t = m.text()
    if (/#418|#419|#423|#425|did not match|hydrat/i.test(t)) problems.push(`hydration: ${t.slice(0, 200)}`)
  }) as (x: never) => void)
  page.on('pageerror', ((e: Error) => problems.push(`page error: ${e.message.slice(0, 200)}`)) as (x: never) => void)
  let notFound = false
  // The page's own receipt: the shared one, or its own for the locale drawn (project.json localeReceiptFiles).
  const own = [`${key}.receipt.json`, ...(info.lang ? [`${key}.${info.lang}.receipt.json`] : [])]
  page.on('request', ((r: { url(): string }) => {
    const url = r.url()
    if (info.notFoundKey !== undefined) {
      if (key !== info.notFoundKey && url.includes(`/surfaces/${info.notFoundKey}.receipt.json`)) notFound = true
    } else {
      const asked = /\/surfaces\/([^?#]+\.receipt\.json)/.exec(url)?.[1]
      if (asked !== undefined && !own.includes(asked)) notFound = true
    }
  }) as (x: never) => void)
  let requested = false
  let answered = false
  if (info.isRecord) {
    page.on('request', ((r: { url(): string }) => {
      if (/\/_host\/records\//.test(r.url())) requested = true
    }) as (x: never) => void)
    page.on('response', ((r: { url(): string }) => {
      if (/\/_host\/records\//.test(r.url())) answered = true
    }) as (x: never) => void)
  } else {
    // The page's data never arrives, so its frame stays the one the build painted: a block that shows or hides once
    // its rows are in (or their request failed) is the page working, not a node drawn again.
    await page.route(/\/_host\/records\//, () => new Promise<void>(() => {}))
    await page.route(/^https?:/i, (route) => {
      const asked = route.request()
      const data = /^(?:fetch|xhr)$/.test(asked.resourceType()) && !asked.url().startsWith(`${origin}/`)
      return data ? new Promise<void>(() => {}) : route.fallback()
    })
  }
  // Browser code, as text: it runs in the page, not here.
  await page.addInitScript(`document.addEventListener('DOMContentLoaded', () => {
    const root = document.getElementById('pw-root')
    window.__pwPainted = root ? [...root.querySelectorAll('*')] : []
    window.__pwPaintedRoot = root
    // Read now: a node drawn again may be detached alone, with no block around it then.
    window.__pwPaintedType = window.__pwPainted.map((e) => {
      const block = e.closest('[data-block-type]')
      return block ? ' in ' + block.getAttribute('data-block-type') + '#' + block.id : ''
    })
    window.__pwPaintedBlock = window.__pwPainted.map((e) => e.closest('[data-block-id]')?.getAttribute('data-block-id') ?? null)
  })`)
  await page.goto(`${origin}${address}${info.query}`)
  // A fixed window, not "until the network is quiet": a block may redraw on a timer well after the last request, and the
  // check must see it (the pages run in parallel instead, see runHydration).
  await page.waitForTimeout(info.isRecord ? 5000 : 3000)
  // The frame's stylesheet goes when the page hydrates. On a loaded machine
  // that can take longer than the window: give it up to 12 s more before
  // judging, so a slow hydration is not reported as none (a page that never
  // hydrates keeps it and is still reported).
  for (let waited = 0; waited < 12000; waited += 250) {
    if (!(await page.evaluate<boolean>(`Boolean(document.getElementById('pw-static-layout'))`))) break
    await page.waitForTimeout(250)
  }
  const seen = await page.evaluate<Seen>(`(() => {
    const root = window.__pwPaintedRoot
    const painted = window.__pwPainted ?? []
    const types = window.__pwPaintedType ?? []
    const blocks = window.__pwPaintedBlock ?? []
    const goneAt = painted.map((e, i) => i).filter((i) => !painted[i].isConnected)
    const adopted = (e) => Object.keys(e).some((k) => k.startsWith('__reactFiber'))
    return {
      shown: document.documentElement.getAttribute('data-pw-page'),
      layoutLeft: Boolean(document.getElementById('pw-static-layout')),
      painted: painted.length,
      kept: root?.isConnected === true,
      hydrated: painted.some((e) => e.isConnected && adopted(e)),
      gone: goneAt.map((i) => painted[i].tagName.toLowerCase() + (types[i] ?? '')),
      goneBlocks: goneAt.map((i) => blocks[i] ?? null),
    }
  })()`)
  await done()
  // The page finally drawn decides: a stray request for the not-found receipt on the way to the right page is not not-found.
  if (info.notFoundKey !== undefined && typeof seen.shown === 'string' && seen.shown !== '') notFound = key !== info.notFoundKey && seen.shown === info.notFoundKey
  if (seen.painted === 0) return { skipped: 'the runner drew before the frame arrived', problems }
  if (info.isRecord) {
    if (!seen.kept && notFound) {
      if (info.hasFallbackId) return { problems: [...problems, 'record page showed not-found with a real id: the address did not reach the page state'] }
      if (!requested) return { problems: [...problems, 'record page: the source was never requested'] }
      return { skipped: 'no record id to open it with: not-found expected', problems }
    }
    if (problems.length > 0) return { problems }
    if (!requested) problems.push('record page: the record was never requested')
    else if (!answered) problems.push('record page: the record did not arrive within the check window')
    return { problems }
  }
  if (notFound) return { problems: [...problems, `the page drew the not-found page where ${key} was expected`] }
  if (seen.layoutLeft) problems.push('the frame’s stylesheet (#pw-static-layout) is still in the document after the update')
  if (!seen.kept && !notFound) problems.push('the painted root was replaced')
  else if (seen.kept && !seen.hydrated) problems.push('the painted root was not hydrated')
  // A repeated block's clones carry its id with `--<index>` suffixes.
  const byDesign = (id: string | null): boolean => {
    const own = id?.replace(/(?:--\d+)+$/, '')
    return own !== undefined && (info.sessionBlocks?.has(own) === true || info.seedBlocks?.has(own) === true)
  }
  const gone = seen.gone.filter((_, i) => !byDesign(seen.goneBlocks[i] ?? null))
  if (gone.length > 0) {
    const counts = new Map<string, number>()
    for (const g of gone) counts.set(g, (counts.get(g) ?? 0) + 1)
    problems.push(`${gone.length} painted node(s) drawn again: ${[...counts].slice(0, 6).map(([g, n]) => `${g} ×${n}`).join(', ')}`)
  }
  return { problems }
}

export type { Browser, Context, Page }
