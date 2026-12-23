/**
 * A page's FIRST FRAME — what the renderer draws before anything has
 * arrived — computed the same way by the runner and by the build.
 *
 * WHY ONE FUNCTION. `pwf build` renders each page's first frame to HTML and
 * writes it into the shell (pwapp-format §2.5, the static first paint), and
 * the runner HYDRATES that HTML instead of drawing the page again. Hydration
 * only holds when the browser's first render is the build's, node for node:
 * the same blocks (hrefs rewritten, navbar and footer assembled, the account
 * control), the same capabilities, the same render options that change the
 * markup. Both sides build them here.
 *
 * THE FIRST FRAME IS THE SAME FOR EVERY VISITOR:
 * - nobody signed in (`__auth` signed out, no error), with the ways in the
 *   app declares ({@link firstFrameDoorOf});
 * - nothing read from the address (the page's `initialState` as written);
 * - every fetched source loading, a static source's rows in place, and a
 *   source the runtime settles without a request settled: idle (an empty
 *   record key) — the runtime's first render decides it (data-protocol
 *   §1.1). A `requiresSession` source is loading too: who is signed in is
 *   not known to the build (`pending`, {@link firstFrameAuthState}, §2.6);
 * - the phone layout, `xs` ({@link STATIC_VIEWPORT}): mobile first — the
 *   build writes what a wider window changes as CSS beside it
 *   ({@link STATIC_LAYOUT_ID}), so the frame is the page at every width;
 * - the app's locale, `en` when it names none ({@link firstFrameLocale}).
 *
 * Whatever the real visit differs in — a visitor who is signed in, a wider
 * window, cached rows — the runner applies right after hydration, as an
 * update of the same tree. A visit whose address carries a query key that
 * changes the page's first frame is not painted from the build at all (the
 * shell's first-paint script empties the root): that frame is not the build's.
 *
 * @module @pwfabric/runner/first-frame
 */

import { accountUserFrom, applyAccountControl, type AccountUser } from './apply-auth.js'
import { projectAppearanceRef } from './appearance-ref.js'
import { authStateOf } from './auth-state.js'
import { assembleFooter, assembleNav, linkHrefFor, rewriteHrefs, seedStateFromQuery, seedStateFromSession, type ToHref } from './helpers.js'
import type { RunnerMessages } from './messages.js'
import type { PwappNavigation, PwappProject, SurfaceReceipt } from './types.js'

/** The breakpoint the static first paint is drawn at: the phone's (mobile first). */
export const STATIC_VIEWPORT = 'xs'

/** Below this window width the breakpoint is {@link STATIC_VIEWPORT} (contracts BREAKPOINTS: `sm` starts at 640). */
export const STATIC_VIEWPORT_MAX_WIDTH = 639

/**
 * The id of the `<style>` that lays the first frame out at every wider
 * breakpoint (pwapp-format §2.5): the frame is drawn at {@link STATIC_VIEWPORT}
 * and this stylesheet gives each node the inline style a wider window would.
 * The runner removes it once the page is its own at the visitor's width —
 * after the update that follows hydration — or when it draws the page anew.
 */
export const STATIC_LAYOUT_ID = 'pw-static-layout'

/** The attribute on `#pw-root` naming the page whose first frame it holds. */
export const STATIC_PAGE_ATTR = 'data-pw-static'

/**
 * The clock a first frame is drawn and hydrated with: none (`0`), so
 * `today()` and `now()` are empty in it. A frame drawn with the build's day
 * kept it: React never rewrites an attribute that differed at hydration, so
 * a date field's `max: "{{today()}}"` stayed the build day.
 */
export const FIRST_FRAME_CLOCK = 0

/**
 * The attribute on `<html>` naming the page the document shows (pwapp-format
 * §2): the theme stylesheet grounds a page that wears its own theme under
 * `:root[data-pw-page="<key>"]`. The shell's page-hints script sets it before
 * the first paint, the runner on every page it draws.
 */
export const PAGE_ATTR = 'data-pw-page'

/** What a page's blocks are assembled from, beside its receipt. */
export interface PageContext {
  readonly entry: string
  readonly toHref: ToHref
  readonly navigation: PwappNavigation | null | undefined
  /** Whether the app has a way in at all (`hasDoor`). */
  readonly door: boolean
  /** Who is signed in; `null` in the first frame. */
  readonly user: AccountUser | null
  /**
   * The session is not known ({@link FIRST_FRAME_SESSION_UNKNOWN}): the account
   * control is drawn as `unknown`, neither signed in nor signed out.
   */
  readonly accountUnknown?: boolean
  readonly messages: RunnerMessages
  /**
   * Key of the app's own sign-in screen (`project.json` `signInSurfaceId`), when
   * it ships one. Drawn for a visitor who is not signed in, that page gets no
   * account control: it is the way in, and its form's submit is its one "Sign in".
   */
  readonly signInSurfaceId?: string
  /**
   * Key of the app's own not-found page (`project.json` `notFoundSurfaceId`).
   * It is no route and has no address: a fragment-only link on it stays as
   * written (see {@link anchorPageOf}).
   */
  readonly notFoundSurfaceId?: string
  /**
   * The visitor's session values for the page's `sessionState` keys (the live
   * runner reads them from the tab). Absent in the first frame, which is the
   * same for every visitor.
   */
  readonly session?: Readonly<Record<string, unknown>>
}

/**
 * The page a fragment-only link (`#main`) drawn on page `pageKey` is written
 * onto: the page itself (`<base>pricing/#main`), or none for a page that is no
 * route. The not-found page and the sign-in screen have no address of their
 * own (envelope §2.3): they are drawn at whatever address asked for them, so
 * the link stays `#main` and names a place in the document shown. Written onto
 * the page's key it became `<base>not-found/#main`, an address the app does
 * not serve.
 */
export function anchorPageOf(
  pageKey: string | undefined,
  pages: { readonly notFoundSurfaceId?: string | undefined; readonly signInSurfaceId?: string | undefined }
): string | undefined {
  if (pageKey === undefined) return undefined
  return pageKey === pages.notFoundSurfaceId || pageKey === pages.signInSurfaceId ? undefined : pageKey
}

/**
 * A page's blocks as the visitor sees them: internal hrefs in the active
 * router's form, the navbar's links, the footer band, the account control.
 */
export function pageBlocksOf(
  raw: SurfaceReceipt['blocks'],
  pageKey: string,
  ctx: PageContext
): SurfaceReceipt['blocks'] {
  let blocks = rewriteHrefs(raw, ctx.entry, ctx.toHref, anchorPageOf(pageKey, ctx))
  blocks = assembleNav(blocks, ctx.navigation, ctx.entry, ctx.toHref)
  blocks = assembleFooter(blocks, ctx.navigation, pageKey, ctx.entry, ctx.toHref)
  // The declared slot is drawn only when the app has a door; an app without
  // one gets the greeting fallback, never a dead "Sign in". The app's own
  // sign-in screen, with nobody signed in, gets none (session-protocol §6).
  if (ctx.signInSurfaceId !== undefined && pageKey === ctx.signInSurfaceId && !ctx.user) return blocks
  return applyAccountControl(blocks, {
    declaration: ctx.navigation?.account,
    door: ctx.door,
    user: ctx.user,
    unknown: ctx.accountUnknown === true,
    entry: ctx.entry,
    toHref: ctx.toHref,
    messages: ctx.messages,
  })
}

/** The surface the renderer is handed for a page. */
export interface PageSurface {
  readonly blocks: SurfaceReceipt['blocks']
  readonly appearance: SurfaceReceipt['appearance']
  readonly capabilities: NonNullable<SurfaceReceipt['capabilities']>
  readonly title?: string
  readonly description?: string
}

/**
 * The surface of page `pageKey`: its blocks (see {@link pageBlocksOf}), its
 * state seeded from `params`, and the links in its capabilities' config (a
 * form's successRedirect, a behavior's navigate url) rewritten like the
 * blocks' hrefs. capabilities MUST travel: the data-bound renderer derives
 * its sources from them.
 */
export function pageSurfaceOf(
  receipt: SurfaceReceipt,
  pageKey: string,
  params: URLSearchParams,
  ctx: PageContext
): PageSurface {
  // The session first, then the address over it: a shared link wins.
  const seeded = seedStateFromQuery(ctx.session ? seedStateFromSession(receipt, ctx.session) : receipt, params)
  return {
    blocks: pageBlocksOf(receipt.blocks, pageKey, ctx),
    appearance: receipt.appearance,
    capabilities: rewriteHrefs(seeded.capabilities, ctx.entry, ctx.toHref, anchorPageOf(pageKey, ctx)) ?? [],
    ...(typeof receipt.title === 'string' ? { title: receipt.title } : {}),
    ...(typeof receipt.description === 'string' ? { description: receipt.description } : {}),
  }
}

/** The ways in the first frame shows: the app's declaration, never the deployment's door. */
export interface FirstFrameDoor {
  /** Whether the app has a way in at all (the account control's slot is drawn). */
  readonly door: boolean
  /** `__auth.methods`, in the order the runner lists them. */
  readonly methods: readonly string[]
  /** `__auth.registration`. */
  readonly registration: 'open' | 'invite' | 'closed'
}

/**
 * THE DOOR THE FIRST FRAME SHOWS — read from `project.json` `identity`, what
 * the app DECLARES (envelope §2), not from `auth.json`.
 *
 * `auth.json` holds the deployment's addresses: `pwf build` writes none, and
 * the publisher, `pwf run` or `pwf dev` puts its own in. Read from there, the
 * build painted an app with a password door as an app with no door (the
 * navbar's plain "Ticket" item) while the browser, which has the host's
 * `auth.json`, drew the signed-out "Sign in" — and the hydration failed
 * (conference-companion, React #418). Read from the declaration, the build
 * and the hydrating render draw the same control; a deployment that ships
 * no door after all (`identity.door: false`) loses it in the update after
 * hydration, like any other way the visit differs.
 */
export function firstFrameDoorOf(project: PwappProject): FirstFrameDoor {
  const identity = project.identity
  const registration = identity?.registration ?? (identity?.required === true ? 'closed' : 'open')
  if (!identity) return { door: false, methods: [], registration }
  if (identity.topology === 'external') return { door: true, methods: ['issuer'], registration }
  const declared = (identity.methods ?? []).filter((m): m is string => typeof m === 'string' && m !== '')
  // The runner's order (auth-state.ts authMethodsOf): the password door first.
  const methods = [...(declared.includes('password') ? ['password'] : []), ...declared.filter((m) => m !== 'password')]
  return { door: methods.length > 0, methods: [...new Set(methods)], registration }
}

/**
 * `__auth` in the first frame: nobody signed in, nothing to report, the
 * declared ways in — and, for an app with a way in, `pending`: the build
 * cannot know who the visitor is, so a source only a session can answer
 * (`requiresSession`) is drawn loading, not "sign in" (E-6). A signed-in
 * visitor saw the signed-out state first and then their own data; now the
 * frame waits, and the session the runner knows settles it right after
 * hydration — refused without a request signed out, asked signed in.
 */
export function firstFrameAuthState(door: FirstFrameDoor): ReturnType<typeof authStateOf> {
  const state = authStateOf({ appSession: null, bridgeSession: null, methods: door.methods, registration: door.registration, error: null })
  return door.door ? { ...state, pending: true } : state
}

/**
 * The locale the first frame is written in: the app's (`plan.locale`), or
 * `en` for an app that names none. Without one, the browser formats numbers
 * and dates in the VISITOR's language — which a build cannot know, and a
 * build must not write in its own machine's — so the first frame is written
 * in English and the visitor's formats follow right after hydration.
 */
export function firstFrameLocale(project: PwappProject): string {
  return typeof project.locale === 'string' && project.locale ? project.locale : 'en'
}

/**
 * THE FIRST FRAME DRAWS NO SESSION. Who is signed in is not known to the
 * build, so the account control is drawn as `unknown` (apply-auth.ts): no
 * "Sign in" for a visitor who is signed in, no visitor for one who is not.
 * The client fills it once the session is known, in the update after
 * hydration. The build and the hydrating render both set it on the page
 * context.
 */
export const FIRST_FRAME_SESSION_UNKNOWN = true

/** The first frame's account user: nobody. Named so both sides read it from one place. */
export const FIRST_FRAME_USER: AccountUser | null = accountUserFrom({ appSession: null, bridgeSession: null })

/**
 * The render options that change the first frame's markup, beside the
 * surface. The runner adds the rest (the data path, the address, the
 * callbacks); none of those draws anything before a fetch settles.
 */
export function firstFrameOptions(input: {
  readonly project: PwappProject
  readonly appearanceRef: unknown
  readonly receipt: SurfaceReceipt
  readonly entry: string
  readonly toHref: ToHref
  /** The page drawn: a fragment-only link is written as its address with the fragment (none on a page without one, {@link anchorPageOf}). */
  readonly pageKey?: string
}): Record<string, unknown> {
  const { project } = input
  return {
    // A page that names its own appearance wears it (the build resolved it to
    // its whole configuration: the page's theme, over the app's other
    // members); any other page wears the app's.
    appearance: projectAppearanceRef(input.receipt.appearance) ?? input.appearanceRef ?? {},
    // PAINT FIRST, FILL IN AFTER: the chrome, headings and static cards are
    // in the receipt already; only the lists wait.
    loadingStrategy: 'immediate',
    // A link whose page is an expression is written for the router once its
    // value is known (rewriteHrefs left it as written).
    linkHref: linkHrefFor(input.entry, input.toHref, anchorPageOf(input.pageKey, project)),
    ...(typeof project.locale === 'string' && project.locale ? { locale: project.locale } : {}),
    // ...and its words, for the words a block draws itself (`ui.*`).
    ...(project.messages ? { messages: project.messages } : {}),
    // ...and its own icons, which blocks draw before their pack's set.
    ...(project.icons ? { icons: project.icons } : {}),
  }
}

/**
 * The attribute on a first frame's `<style>` whose text the build moved to the
 * app's shared frame stylesheet (pwapp-format §2.5): a rule every page of the
 * app writes the same is sent once, in `assets/frame.<hash>.css`, which every
 * document links ({@link FRAME_CSS_ATTR}); the frame keeps an empty
 * `<style data-pw-shared="<n>">` in its place. The runner puts the text back
 * before it hydrates ({@link fillSharedStyles}), so React adopts the same
 * markup it would render.
 */
export const SHARED_STYLE_ATTR = 'data-pw-shared'

/** The attribute on the `<link>` to the shared frame stylesheet. */
export const FRAME_CSS_ATTR = 'data-pw-frame-css'

/** The comment before the `<n>`th text in the shared frame stylesheet. */
export const sharedStyleMarker = (n: number): string => `/*pw-shared:${n}*/`

/** The surface root's selector, as every rule of the renderer begins with it: `[data-pw-surface]`, `[data-pw-surface=""]` or `[data-pw-surface="<id>"]`. */
const SURFACE_SELECTOR = /\[data-pw-surface(?:="(?:[^"\\]|\\.)*")?\]/g

/** What keeps text `<n>` to the frames that hold its marker: no specificity of its own. */
const sharedStyleScope = (n: number): string => `:where(:has(>style[${SHARED_STYLE_ATTR}="${n}"]))`

/**
 * Text `<n>` of the shared frame stylesheet, for a text that says something of
 * its page: the rules of its blocks by their id (`hideOn`, `states` …) or its
 * theme's dark palette. The stylesheet is linked by every document, so as
 * written such a text reached every page: a block hidden on two pages was
 * hidden on a third that has the same id. Scoped, it applies only inside a
 * surface that holds `<style data-pw-shared="<n>">`, and to nothing once the
 * runner has put the texts back. {@link sharedStyleTexts} reads it as written.
 */
export const scopeSharedStyle = (n: number, text: string): string =>
  // Every surface selector, with its id or the empty one (`[data-pw-surface=""]`,
  // a surface drawn without an id): matched only as `[data-pw-surface]`, the
  // id-less form a 5.3 renderer writes was shared as written, and a light-only
  // page wore the dark palette of the others.
  text.replace(SURFACE_SELECTOR, (sel) => sel + sharedStyleScope(n))

/** The texts of a shared frame stylesheet, by number, as the frames wrote them (a page's scope removed). */
export function sharedStyleTexts(css: string): Map<number, string> {
  const out = new Map<number, string>()
  const parts = css.split(/\/\*pw-shared:(\d+)\*\//)
  for (let i = 1; i + 1 < parts.length; i += 2) {
    const n = Number(parts[i])
    out.set(n, (parts[i + 1] as string).split(sharedStyleScope(n)).join(''))
  }
  return out
}

/**
 * The shared frame stylesheet's text, read as the browser already has it.
 *
 * The document links the stylesheet (render-blocking, so it is in before the
 * runner runs); the runner reads its text again for the markers the CSSOM
 * drops. Its name carries its content's hash, so the copy in the HTTP cache
 * is the file: `force-cache` takes it without asking the host again, where a
 * host that answers `no-cache` or `max-age=0` would have been asked a second
 * time for the same file on every page load.
 */
export function fetchSharedStyles(href: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  return fetchImpl(href, { cache: 'force-cache' }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
}

/**
 * Puts each shared text back into the frame under `root`, from the stylesheet
 * the document links. True when the frame is whole (nothing to fill, or all
 * filled); false when a text could not be had — the frame is then not the
 * build's markup and must be drawn anew, not hydrated.
 */
export async function fillSharedStyles(
  root: ParentNode,
  doc: Pick<Document, 'querySelector'>,
  fetchText: (href: string) => Promise<string>
): Promise<boolean> {
  const empty = [...root.querySelectorAll(`style[${SHARED_STYLE_ATTR}]`)]
  if (empty.length === 0) return true
  const link = doc.querySelector(`link[${FRAME_CSS_ATTR}]`) as HTMLLinkElement | null
  if (!link?.href) return false
  let texts: Map<number, string>
  try {
    texts = sharedStyleTexts(await fetchText(link.href))
  } catch {
    return false
  }
  for (const el of empty) {
    const text = texts.get(Number(el.getAttribute(SHARED_STYLE_ATTR)))
    if (text === undefined) return false
    el.textContent = text
    el.removeAttribute(SHARED_STYLE_ATTR)
  }
  return true
}
