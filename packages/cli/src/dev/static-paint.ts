/**
 * The static first paint (pwapp-format §2.5): every page's first frame,
 * rendered at build time, so a visitor sees the page before any script runs
 * and the renderer hydrates it instead of drawing it again.
 *
 * HOW. `@pwfabric/runner/static.js` — the renderer of `embed.js` plus React's
 * string renderer, built from the same sources — is evaluated in an isolated
 * JavaScript sandbox (isolated-vm, paint-sandbox.ts), one per build (the block
 * loader is a singleton: one app's blocks must not reach another's render, nor
 * a rebuild's stale ones). The code in it gets no Node APIs, a time limit on
 * every call and a memory limit; plain data goes in and an HTML string comes
 * out. Each placed block's compiled module is evaluated there as a CommonJS
 * body whose host imports resolve to the instances that bundle seeded, as the
 * import map resolves them in the browser. Each page is then rendered from the
 * runner's own first-frame functions (`@pwfabric/runner` first-frame.ts), from
 * the envelope files as the build serves them.
 *
 * Where isolated-vm cannot be loaded (no prebuilt binary for the platform) the
 * first paint is skipped, with one warning per build: pages are drawn in the
 * browser, as when a page cannot be painted. `PWF_REQUIRE_SANDBOX=1` makes
 * that an error.
 *
 * WHAT A FIRST FRAME IS: the receipt's own content and its static sources;
 * every fetched source loading (nothing is fetched here — build-time data
 * never reaches a visitor's HTML), and every source settled without a
 * request settled (idle; `requiresSession` refused); the session UNKNOWN (what
 * depends on who is signed in — the account control — is drawn as nothing,
 * never as signed out; the client fills it once the session is known); nothing
 * read from the address; the phone layout — and, beside it, what a wider window
 * changes, as CSS (static-layout.ts). An app that requires sign-in has no first
 * frame the build can know (who is signed in decides what is drawn): it is not
 * painted. A record page (`notFoundWhenEmpty`) is: its first frame is the
 * shell and its loading frame, whichever record the address names; a record
 * that is not there replaces it with the not-found page, in the browser.
 *
 * A block whose render throws here (it reads `window` while rendering) is
 * left to the browser and reported: the rule for blocks is "render is pure;
 * browser APIs only in effects".
 */
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { BLOCK_HOST_IMPORTS } from '@pwfabric/core/host-imports'
import { toCommonJs } from '@pwfabric/compiler'
import { walkReceiptBlocks } from '@pwfabric/pack'
import {
  FIRST_FRAME_SESSION_UNKNOWN,
  FIRST_FRAME_USER,
  STATIC_PAGE_ATTR,
  FIRST_FRAME_CLOCK,
  STATIC_VIEWPORT,
  STATIC_LAYOUT_ID,
  SHARED_STYLE_ATTR,
  scopeSharedStyle,
  sharedStyleMarker,
  addressStateKeys,
  firstFrameAuthState,
  firstFrameDoorOf,
  firstFrameLocale,
  firstFrameOptions,
  ownApiBaseOf,
  ownRecordsReceipt,
  pageSurfaceOf,
  projectAppearanceRef,
  runnerMessages,
} from '@pwfabric/runner'
import type { AssembleDiagnostic } from './diagnostics.js'
import { openPaintSandbox, type OpenPaintSandboxOptions, type PaintImport, type PaintRender, type PaintSandbox, type PaintSandboxOpening } from './paint-sandbox.js'
import { escapeHtml, hintHref } from './shell.js'
import { WIDE_BREAKPOINTS, staticLayoutOf } from './static-layout.js'
import type { ModuleShim } from './module-shims.js'

const require = createRequire(import.meta.url)

let cachedStatic: Promise<string> | null = null

/** The static renderer bundle from the installed engine (once per process). */
export function loadStaticRenderer(): Promise<string> {
  cachedStatic ??= readFile(require.resolve('@pwfabric/runner/static.js'), 'utf8')
  cachedStatic.catch(() => {
    cachedStatic = null
  })
  return cachedStatic
}

/** A value no app's address carries: what a query key is seeded with to learn whether it changes a page's first frame. */
const ADDRESS_PROBE = 'pw-address-probe'

/** One page the static paint renders. */
export interface StaticPage {
  readonly key: string
  /** The receipt as the build serves it (media filled, record fields declared). */
  readonly receipt: Record<string, unknown>
  /** More render options, as the runner hands them for this page (an app's locales and the page in each). */
  readonly extra?: Readonly<Record<string, unknown>>
}

export interface StaticPaintInput {
  /** `@pwfabric/runner/static.js`'s source. */
  readonly staticJs: string
  /** Every placed block's descriptor (`blocks/manifest.json`). */
  readonly blockManifest: readonly { readonly blockType: string; readonly moduleUrl: string }[]
  /** The capability modules the app uses (`capabilities/manifest.json`). */
  readonly capabilityManifest?: readonly { readonly namespace: string; readonly moduleUrl: string; readonly execution?: { readonly mode: string; readonly profile: string } }[]
  /** The served files: each block's module is read from here. */
  readonly files: ReadonlyMap<string, Uint8Array>
  /** The envelope files as served. */
  readonly project: Record<string, unknown>
  readonly navigation: unknown
  readonly appearance: unknown
  readonly auth: unknown
  /** Every route, then the app's not-found page when it has one. */
  readonly pages: readonly StaticPage[]
  /** How the built app writes a page's address: the runner's router's `toHref` for the build's router and base. */
  readonly toHref: (key: string) => string
  /**
   * The shared modules (lit-html, …) as CommonJS, by shim file: what
   * `paintModules()` returns. Given, the paint runs no build of its own, so a
   * host that paints in a process that may not start programs builds them
   * first, outside it. Absent, the paint builds them here.
   */
  readonly sharedModules?: ReadonlyMap<string, string>
}

/**
 * The shared modules a first paint loads, built and turned to CommonJS:
 * hand the result to `paintPages` as `sharedModules`. Runs esbuild (once per
 * process).
 */
export async function paintModules(): Promise<Map<string, string>> {
  const { moduleShims } = await import('./module-shims.js')
  const out = new Map<string, string>()
  for (const [shim, built] of await moduleShims()) out.set(shim, await toCommonJs((built as ModuleShim).node))
  return out
}

/** What a page's first frame came out as. */
export interface PaintedPage {
  readonly key: string
  /** The frame at the phone breakpoint: the inner HTML of `#pw-root`. */
  readonly html: string
  /** The stylesheet that lays the frame out at every wider breakpoint (static-layout.ts); empty when nothing differs. */
  readonly layoutCss: string
  /** The query keys that change the page's first frame: an address carrying one is not painted from the build. */
  readonly addressKeys: readonly string[]
}

export interface StaticPaintResult {
  readonly pages: readonly PaintedPage[]
  readonly diagnostics: readonly AssembleDiagnostic[]
}

/** Whether the environment asks for the first paint or an error (`PWF_REQUIRE_SANDBOX=1`), for a CI that must ship first frames. */
export function sandboxRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env['PWF_REQUIRE_SANDBOX']
  return v === '1' || v === 'true'
}

/** What one build's sandbox came out as, once. */
interface LoadedSandbox {
  readonly sandbox: PaintSandbox | null
  /** Said once per build: the diagnostics of starting up. */
  readonly diagnostics: readonly AssembleDiagnostic[]
}

/**
 * ONE SANDBOX PER BUILD. The renderer and the blocks are loaded into it on the
 * first page asked for and stay warm for every page and locale after;
 * `dispose` ends the build's isolate. A build that cannot have one (isolated-vm
 * missing) says so once and paints nothing.
 */
export class PaintSession {
  private loaded: Promise<LoadedSandbox> | undefined
  private first = true
  constructor(private readonly options: OpenPaintSandboxOptions & { readonly required?: boolean; readonly open?: () => PaintSandboxOpening } = {}) {}

  /** The loaded sandbox for a build's runtime and blocks (the first call loads it); `diagnostics` only on that first call. */
  async acquire(input: Pick<StaticPaintInput, 'staticJs' | 'blockManifest' | 'capabilityManifest' | 'files' | 'sharedModules'>): Promise<LoadedSandbox> {
    this.loaded ??= this.load(input)
    const loaded = await this.loaded
    if (!this.first) return { sandbox: loaded.sandbox, diagnostics: [] }
    this.first = false
    return loaded
  }

  private async load(input: Pick<StaticPaintInput, 'staticJs' | 'blockManifest' | 'capabilityManifest' | 'files' | 'sharedModules'>): Promise<LoadedSandbox> {
    const diagnostics: AssembleDiagnostic[] = []
    const opened = this.options.open ? this.options.open() : openPaintSandbox(this.options)
    if ('unavailable' in opened) {
      const required = this.options.required ?? sandboxRequired()
      diagnostics.push(
        required
          ? {
              severity: 'error',
              code: 'STATIC_PAINT_SANDBOX_REQUIRED',
              message: `first paint needs isolated-vm and it is not available on this platform (${opened.unavailable}); PWF_REQUIRE_SANDBOX is set`,
            }
          : {
              severity: 'warning',
              code: 'STATIC_PAINT_SANDBOX_UNAVAILABLE',
              message: `first paint skipped: isolated-vm is not available on this platform; pages render in the browser (${opened.unavailable})`,
            }
      )
      return { sandbox: null, diagnostics }
    }
    const { sandbox } = opened
    try {
      sandbox.evaluate(input.staticJs, 'static.js')
    } catch (err) {
      sandbox.dispose()
      diagnostics.push({
        severity: 'warning',
        code: 'STATIC_PAINT_UNAVAILABLE',
        message: `the static first paint could not start (${err instanceof Error ? err.message : String(err)}); pages are drawn in the browser only`,
      })
      return { sandbox: null, diagnostics }
    }
    // A block's host imports: a global, answered with what static.js seeded
    // (the namespace, and itself as the default export); a shared module
    // (kind 'module', e.g. lit-html), answered by its server build, run once
    // in the sandbox for every specifier aliased to it.
    sandbox.setImports(
      BLOCK_HOST_IMPORTS.flatMap((i): PaintImport[] =>
        i.kind === 'module' ? [{ specifier: i.specifier, module: i.shim }] : i.global ? [{ specifier: i.specifier, global: i.global }] : []
      )
    )
    let sharedModules: ReadonlyMap<string, string> = new Map()
    if (BLOCK_HOST_IMPORTS.some((i) => i.kind === 'module')) {
      try {
        sharedModules = input.sharedModules ?? (await paintModules())
      } catch {
        // Not built here: a block importing one is drawn by the browser (STATIC_PAINT_BLOCK).
      }
    }
    for (const [shim, body] of sharedModules) {
      try {
        sandbox.loadModule(shim, body)
      } catch {
        // A block importing it then fails to load here and the browser draws it (STATIC_PAINT_BLOCK).
        if (sandbox.disposed) break
      }
    }
    const decoder = new TextDecoder()
    for (const entry of input.blockManifest) {
      const bytes = input.files.get(entry.moduleUrl)
      if (!bytes) continue
      try {
        sandbox.loadBlock(entry.blockType, await toCommonJs(decoder.decode(bytes)))
      } catch (err) {
        diagnostics.push({
          severity: 'warning',
          code: 'STATIC_PAINT_BLOCK',
          message: `block "${entry.blockType}" could not be loaded outside a browser (${err instanceof Error ? err.message : String(err)}); the browser draws it. A block's module must not touch window or document when it loads.`,
          path: entry.moduleUrl,
        })
        if (sandbox.disposed) break
      }
    }
    // Capability modules (5.0): their helpers draw in the first frame too.
    // Only modules the build decided are trusted native code are evaluated (fail closed).
    for (const entry of (input.capabilityManifest ?? []).filter((e) => e.execution?.mode === 'trusted' && e.execution.profile === 'native')) {
      if (sandbox.disposed) break
      const bytes = input.files.get(entry.moduleUrl)
      if (!bytes) continue
      try {
        sandbox.loadCapability(entry.namespace, await toCommonJs(decoder.decode(bytes)))
      } catch (err) {
        diagnostics.push({ severity: 'warning', code: 'STATIC_PAINT_CAPABILITY', message: `capability "${entry.namespace}" could not be loaded outside a browser (${err instanceof Error ? err.message : String(err)}); the browser calls it`, path: entry.moduleUrl })
      }
    }
    try {
      sandbox.register(input.blockManifest)
    } catch (err) {
      sandbox.dispose()
      diagnostics.push({
        severity: 'warning',
        code: 'STATIC_PAINT_UNAVAILABLE',
        message: `the static first paint could not start (${err instanceof Error ? err.message : String(err)}); pages are drawn in the browser only`,
      })
      return { sandbox: null, diagnostics }
    }
    return { sandbox, diagnostics }
  }

  /** Ends the build's isolate. */
  dispose(): void {
    const loaded = this.loaded
    this.loaded = undefined
    void loaded?.then((l) => l.sandbox?.dispose())
  }
}

/**
 * Renders every page's first frame. Never throws for a page: a page that
 * cannot be rendered is reported and left unpainted (the browser draws it as
 * before). `session` is the build's sandbox, kept warm across calls (one per
 * locale); without one the call has its own.
 */
export async function paintPages(input: StaticPaintInput, session?: PaintSession): Promise<StaticPaintResult> {
  const own = session === undefined
  const used = session ?? new PaintSession()
  try {
    return await paintWith(input, used)
  } finally {
    if (own) used.dispose()
  }
}

/** The type of the block a receipt places under `id`, when it does. */
function typeOfBlock(receipt: unknown, id: string): string | undefined {
  let found: string | undefined
  walkReceiptBlocks(receipt, (node) => {
    if (found === undefined && node['id'] === id && typeof node['type'] === 'string') found = node['type']
  })
  return found
}

async function paintWith(input: StaticPaintInput, session: PaintSession): Promise<StaticPaintResult> {
  const diagnostics: AssembleDiagnostic[] = []
  const acquired = await session.acquire(input)
  diagnostics.push(...acquired.diagnostics)
  const sandbox = acquired.sandbox
  if (!sandbox) return { pages: [], diagnostics }

  const project = input.project
  const auth = (input.auth ?? null) as Parameters<typeof ownApiBaseOf>[0]
  const runnerProject = project as unknown as Parameters<typeof firstFrameDoorOf>[0]
  const entry = String(project['entrySurfaceId'] ?? '')
  // The ways in the app DECLARES (project.json identity), not this build's
  // auth.json — which `pwf build` does not write and a host replaces.
  const firstDoor = firstFrameDoorOf(runnerProject)
  const door = firstDoor.door
  const ownApiBase = ownApiBaseOf(auth)
  const appearanceRef = projectAppearanceRef(input.appearance)
  const ctx = {
    entry,
    toHref: input.toHref,
    navigation: (input.navigation ?? null) as Parameters<typeof pageSurfaceOf>[3]['navigation'],
    door,
    user: FIRST_FRAME_USER,
    // Who is signed in is not known to the build: what depends on it is drawn as nothing.
    accountUnknown: FIRST_FRAME_SESSION_UNKNOWN,
    messages: runnerMessages(project['messages'] as Parameters<typeof runnerMessages>[0], typeof project['locale'] === 'string' ? project['locale'] : undefined),
    // The app's own sign-in screen gets no account control in the first frame either (session-protocol §6).
    ...(typeof project['signInSurfaceId'] === 'string' ? { signInSurfaceId: project['signInSurfaceId'] } : {}),
    // ...and its not-found page, which has no address of its own (anchorPageOf).
    ...(typeof project['notFoundSurfaceId'] === 'string' ? { notFoundSurfaceId: project['notFoundSurfaceId'] } : {}),
  }
  const failedBlocks = new Map<string, { message: string; pages: string[] }>()
  const reshapedBlocks = new Map<string, string[]>()
  const painted: PaintedPage[] = []
  for (const page of input.pages) {
    const served = page.receipt as unknown as Parameters<typeof pageSurfaceOf>[0]
    // As the runner fetches it: the app's own records read from its API base.
    const receipt = ownApiBase ? ownRecordsReceipt(served, ownApiBase) : served
    // The page opens in the sandbox once (its surface and options are copied in as text);
    // each variant after it — an address probe, a wider window — renders from that copy.
    const open = (): void => {
      const surface = pageSurfaceOf(receipt, page.key, new URLSearchParams(), ctx)
      const { linkHref, ...options } = {
        mode: 'fat',
        ...firstFrameOptions({ project: runnerProject, appearanceRef, receipt, entry, toHref: input.toHref, pageKey: page.key }),
        identity: { state: firstFrameAuthState(firstDoor) },
        viewport: STATIC_VIEWPORT,
        locale: firstFrameLocale(runnerProject),
        // NO CLOCK in the build's frame: `today()` and `now()` are empty there
        // (the frame is the same bytes on every build), and its hydration reads
        // them so too; the update after it brings the visitor's day.
        clock: FIRST_FRAME_CLOCK,
        ...(page.extra ?? {}),
      } as Record<string, unknown>
      sandbox.openPage(JSON.stringify(surface), JSON.stringify(options), linkHref as (href: string) => string)
    }
    /** A page seeded from the address: only its capabilities differ from the page's own surface. */
    const probe = (key: string): PaintRender =>
      sandbox.render({ capabilities: pageSurfaceOf(receipt, page.key, new URLSearchParams({ [key]: ADDRESS_PROBE }), ctx).capabilities })
    const render = (viewport?: string): PaintRender => sandbox.render(viewport === undefined ? {} : { viewport })
    try {
      open()
      const result = render()
      for (const f of result.failed) {
        const seen = failedBlocks.get(f.blockType) ?? { message: f.message, pages: [] }
        seen.pages.push(page.key)
        failedBlocks.set(f.blockType, seen)
      }
      // THE KEYS THAT CHANGE THIS FRAME. A query key the page reads makes a
      // visit's first frame not the build's only when its value changes what
      // the frame draws: a record page's `?id=` seeds the source that is still
      // loading, so its frame — the shell and the loading frame — stands
      // (E16); a `?tab=` its tabs read does not.
      const keys = addressStateKeys(receipt).filter((k) => probe(k).html !== result.html)
      // THE FRAME AT EVERY WIDTH: the same page drawn at each wider
      // breakpoint, and what differs from the phone's written as CSS.
      const wide: Record<string, string> = {}
      for (const bp of WIDE_BREAKPOINTS) wide[bp.name] = render(bp.name).html
      const layout = staticLayoutOf(result.html, wide)
      for (const r of layout.reshaped) {
        const type = r.type ?? (r.id === undefined ? undefined : typeOfBlock(page.receipt, r.id))
        const name = type !== undefined ? `block "${type}"` : r.id !== undefined ? `the block with the id "${r.id}"` : 'the page'
        reshapedBlocks.set(name, [...new Set([...(reshapedBlocks.get(name) ?? []), page.key])])
      }
      painted.push({ key: page.key, html: result.html, layoutCss: layout.css, addressKeys: keys })
    } catch (err) {
      diagnostics.push({
        severity: 'warning',
        code: 'STATIC_PAINT_PAGE',
        message: `page "${page.key}" could not be painted at build (${err instanceof Error ? err.message : String(err)}); the browser draws it`,
        path: `app/surfaces/${page.key}.receipt.json`,
      })
      // An isolate over its memory limit is gone: the pages after it are the browser's too.
      if (sandbox.disposed) {
        diagnostics.push({
          severity: 'warning',
          code: 'STATIC_PAINT_UNAVAILABLE',
          message: 'the static first paint stopped: its sandbox ran out of memory or time; the remaining pages are drawn in the browser',
        })
        break
      }
    }
  }
  for (const [blockType, { message, pages }] of failedBlocks) {
    diagnostics.push({
      severity: 'warning',
      code: 'STATIC_PAINT_BLOCK',
      message: `block "${blockType}" threw while rendering outside a browser (${message}), on ${pages.map((p) => `"${p}"`).join(', ')}: the static first paint leaves it empty and the browser draws it, so the page moves when it appears. A block's render must be pure; browser APIs belong in effects.`,
    })
  }
  for (const [name, pages] of reshapedBlocks) {
    const where = pages.map((p) => `"${p}"`).join(', ')
    diagnostics.push({
      severity: 'info',
      code: 'STATIC_PAINT_WIDTH',
      message:
        name === 'the page'
          ? `the page draws different markup on a wider window, on ${where}, in markup no block marks as its own (data-block-type): before the renderer runs it shows its phone form at every width. A block that lays itself out for the width in CSS is painted right at every width.`
          : `${name} draws different markup on a wider window, on ${where}: before the renderer runs it shows its phone form at every width. A block that lays itself out for the width in CSS is painted right at every width.`,
    })
  }
  return { pages: painted, diagnostics }
}
/**
 * A painted page's fragment-only links (`href="#a"`, `href="#"`) written onto
 * the page's own address (`/docs/guide/#a`), for a document under path routing.
 *
 * The runner keeps such a link on the page shown, but only once it runs.
 * Before that the browser resolves it against the shell's `<base href>` — the
 * app's root, the ENTRY page's address — so a click in the first frame of any
 * other page loaded the entry page. Under hash routing the one document is
 * every page, and the link stays as written. So does it on the not-found
 * page (`404.html`): it has no address of its own — the host serves it at
 * whatever address named nothing — so the build does not call this for it.
 */
export function onPageFragmentLinks(html: string, pageAddress: string): string {
  const own = escapeHtml(pageAddress.replace(/#.*$/, ''))
  return html.replace(/(<a\b[^>]*?\shref=")#/g, `$1${own}#`)
}

/**
 * A painted frame's preload hints resolved against the app's base, for a
 * document under path routing. React writes one for a picture the frame
 * shows first (`<link rel="preload" as="image" href="pwpack/media/logo.svg">`),
 * with the address as the block wrote it, relative; a host that copies hints
 * into a `Link` header resolves that against the page's address, not
 * `<base href>` (see hintHref). The picture itself keeps its address.
 */
export function framePreloadsAgainstBase(html: string, base: string): string {
  const at = escapeHtml(hintHref('', base))
  return html.replace(/<link\b[^>]*>/g, (tag) =>
    /\srel="(?:preload|modulepreload)"/.test(tag)
      ? tag.replace(/(\shref=")([^"]*)"/, (all, attr: string, href: string) =>
          // An address of its own (a scheme, root-relative, a fragment) is kept.
          href === '' || /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(href) ? all : `${attr}${at}${href.replace(/^\.\//, '')}"`
        )
      : tag
  )
}

/** A page's first frame as a document's body holds it: `#pw-root` naming the page, the frame inside. */
export function staticRootHtml(page: PaintedPage): string {
  return `<div id="pw-root" ${STATIC_PAGE_ATTR}="${escapeHtml(page.key)}">${page.html}</div>`
}

/** The served file holding a page's first frame, for a document that holds another page's. */
export function staticPageFile(key: string, locale?: string): string {
  return locale === undefined ? `pwpack/surfaces/${key}.html` : `pwpack/surfaces/${key}.${locale}.html`
}

/** That file's content: the frame's stylesheet (`#pw-static-layout`), then its `#pw-root`. */
export function staticPageFragment(page: PaintedPage): string {
  const layout = page.layoutCss ? `<style id="${STATIC_LAYOUT_ID}">${page.layoutCss.replace(/<\//g, '<\\/')}</style>` : ''
  return `${layout}${staticRootHtml(page)}`
}

/**
 * What the shell's first-paint script reads (`<script type="application/json"
 * id="pw-first-paint">`): which page each address names, which query keys
 * change a page's first frame, and the file each painted page's frame is
 * served in. The same on every document of the app.
 */
export function firstPaintData(input: {
  /** How the app routes, when not by hash: the script then reads the page off the path. */
  readonly router?: 'path' | 'auto'
  readonly entry: string
  readonly routes: readonly string[]
  readonly notFound?: string
  readonly pages: readonly PaintedPage[]
  /**
   * An app with locales: every address to the page it names in the locale the
   * frames are drawn in (envelope §2.3), and, for a locale other than the
   * default, that locale — its frames are `<key>.<lang>.html`; the default
   * locale's are `<key>.html`, as the frame files are written.
   */
  readonly locale?: { readonly lang?: string; readonly addresses: Readonly<Record<string, string>> }
}): Record<string, unknown> {
  const pages: Record<string, { keys: readonly string[]; file: string }> = {}
  for (const p of input.pages) pages[p.key] = { keys: p.addressKeys, file: staticPageFile(p.key, input.locale?.lang) }
  return {
    ...(input.router ? { router: input.router } : {}),
    entry: input.entry,
    routes: input.routes,
    ...(input.notFound ? { notFound: input.notFound } : {}),
    ...(input.locale ? { addresses: input.locale.addresses } : {}),
    pages,
  }
}

/** The renderer's `<style>` elements whose rules are one page's: its blocks by id, its theme's dark palette. Direct children of the surface. */
const PAGE_RULES = /\bdata-pw-(?:visibility|states|conditional-states|responsive-style|group-states|dark-theme)-css\b/

/**
 * THE RULES EVERY PAGE WRITES THE SAME, SENT ONCE (pwapp-format §2.5). The
 * renderer draws its base rules, a theme's dark rules and a block's own
 * `<style>` into every page's frame; on a site of many pages each document
 * carried them again. A `<style>` text found in two or more painted pages
 * moves to one stylesheet, `css`, which every document links; each frame
 * keeps an empty `<style data-pw-shared="<n>">` in its place, and the runner
 * puts the text back before it hydrates (`@pwfabric/runner`
 * `fillSharedStyles`), so React adopts the markup it renders. Without
 * scripts the linked stylesheet is the rules.
 *
 * THE STYLESHEET REACHES EVERY PAGE, so a text that says something of its page
 * — rules keyed by block id, a theme's dark palette — is written as it is only
 * when every page of the app (`pageCount`, the unpainted ones too) carries it.
 * Otherwise the renderer's own is scoped to the surfaces that hold its marker
 * (`scopeSharedStyle`), and a block's own stays in its frames.
 *
 * Texts keep their order of first appearance; `css` is empty when no text is
 * shared.
 */
/**
 * True when a style text means the same in assets/frame.css as inline in the
 * document: no `@import`, and every `url(...)` a `data:` URL or an address
 * that does not depend on the document's (`/x`, `https://…`, `#id` is not:
 * it names the document). A relative URL would change its base when moved.
 */
export function relocatableCss(text: string): boolean {
  if (/@import\b/i.test(text)) return false
  const re = /\burl\s*\(\s*/gi
  while (re.exec(text) !== null) {
    let i = re.lastIndex
    const quote = text[i] === '"' || text[i] === "'" ? text[i] : ''
    if (quote) i++
    const end = quote ? text.indexOf(quote, i) : text.indexOf(')', i)
    if (end < 0) return false
    const target = text.slice(i, end).trim()
    if (!/^(?:data:|https?:\/\/|\/(?!\/))/i.test(target)) return false
    re.lastIndex = end + 1
  }
  return true
}

export function shareFrameStyles(pages: readonly PaintedPage[], pageCount = pages.length): { pages: PaintedPage[]; css: string } {
  const STYLE = /<style([^>]*)>([\s\S]*?)<\/style>/g
  const seen = new Map<string, { count: number; on: Set<PaintedPage>; of: 'any page' | 'its surface' | 'its blocks' }>()
  for (const page of pages) {
    // Every occurrence counts: a block placed ten times on one page writes its
    // rules ten times, and they are sent once like a rule two pages share.
    for (const m of page.html.matchAll(STYLE)) {
      const text = m[2] as string
      if (text === '' || !relocatableCss(text)) continue
      const entry = seen.get(text) ?? { count: 0, on: new Set(), of: PAGE_RULES.test(m[1] as string) ? 'its surface' : text.includes('[data-block-id=') ? 'its blocks' : 'any page' }
      entry.count++
      entry.on.add(page)
      seen.set(text, entry)
    }
  }
  const shared = new Map<string, number>()
  const scoped = new Set<string>()
  for (const [text, { count, on, of }] of seen) {
    if (count < 2) continue
    const everywhere = on.size === pageCount
    // A block's own rule by block id has no surface to be scoped by: it stays in its frames.
    if (of === 'its blocks' && !everywhere) continue
    if (of === 'its surface' && !everywhere) scoped.add(text)
    shared.set(text, shared.size)
  }
  if (shared.size === 0) return { pages: [...pages], css: '' }
  const css = [...shared].map(([text, n]) => `${sharedStyleMarker(n)}${scoped.has(text) ? scopeSharedStyle(n, text) : text}`).join('')
  const out = pages.map((page) => ({
    ...page,
    html: page.html.replace(STYLE, (all, attrs: string, text: string) => {
      const n = shared.get(text)
      return n === undefined ? all : `<style${attrs} ${SHARED_STYLE_ATTR}="${n}"></style>`
    }),
  }))
  return { pages: out, css }
}
