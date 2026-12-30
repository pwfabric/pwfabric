/**
 * mountApp — the pwapp runner, mounted into an element it is given (`runApp` is the page-owning wrapper). Originally the runner boot. Productized port of the proven demo
 * runner (runner.js): reads a
 * pwpack source envelope at RUNTIME (folder path or absolute URL), sets up a
 * hash/path router, per route fetches the receipt, rewrites internal hrefs,
 * does navigation assembly (navbar links from navigation.json), and hands the render to
 * embed.js's `PWFabric.render` fat mode — the same proven engine as the
 * static export. Plus the real-runner slice the demo deferred: the PKCE
 * auth bridge (auth.json) with token-backed entity facades.
 *
 * Base-independence law: every path is relative — the package works at a
 * host root or any sub-path; platform publish paths (`/p/…`) never leak in.
 *
 * @module @pwfabric/runner/run-app
 */

// TYPES ONLY from the runtime at load: runner.js loads before the renderer
// that seeds the runtime for the page (renderer.ts), so a value it needs is
// imported once the renderer is in (see `engineConnections`).
import type {
  CapabilityScope,
  SurfaceAddress,
  EntityConnector,
  ConnectorConnectionBinding,
  SurfaceConnection,
  SurfaceConnectionsValue,
} from '@pwfabric/runtime'
import type { SurfaceReceipt } from './types.js'
import type { AppInstance, AppLinks, MountAppOptions } from './host-types.js'
import { createInteractionController, type InteractionController } from './interaction/controller.js'
import { bindSurface } from './interaction/surface.js'
import { ResourceScope } from './interaction/resource-scope.js'
import { authorizedBlocks, defaultBlockDecision } from './block-registry.js'
import { APP_ATTR, nextInstanceId, registerHost } from './host-registry.js'
import { createHostedRouter } from './hosted-router.js'
import type { AddressAdapter } from './address-adapters.js'
import { appSessionOwner, browserSessionState, sessionStateKey } from './session-state.js'
import { loadRenderer } from './renderer.js'
import { applyCanonical, applyDescription, applyNoindex, canonicalOf } from './description.js'
import { type ToHref, canonicalQueryKeys, withFileLinks, composeTitle, doorHeaders, queryStateSeed, receiptFilesOf, rewriteHrefs, seedStateFromQuery } from './helpers.js'
import {
  FIRST_FRAME_SESSION_UNKNOWN,
  FIRST_FRAME_USER,
  PAGE_ATTR,
  STATIC_LAYOUT_ID,
  STATIC_PAGE_ATTR,
  FIRST_FRAME_CLOCK,
  STATIC_VIEWPORT,
  fetchSharedStyles,
  fillSharedStyles,
  firstFrameAuthState,
  firstFrameDoorOf,
  firstFrameLocale,
  firstFrameOptions,
  pageBlocksOf,
  pageSurfaceOf,
} from './first-frame.js'
import type { RouteChange, RouterHandle } from './router.js'
import { authDeclarationNote, createAuthBridge, type AuthBridge } from './auth.js'
import { accountUserFrom } from './apply-auth.js'
import { createAccountController, hasDoor, type SignInMode } from './account-controller.js'
import { authErrorCode, authMethodsOf, authStateOf, authUserOf } from './auth-state.js'
import { applyShellDarkMode, shellDarkThemeVars, shellModePolicy, shellThemeVars } from './shell-theme.js'
import { projectAppearanceRef } from './appearance-ref.js'
import {
  buildDeclaredEngines,
  buildEntityFacade,
  extractEntityTypes,
  mirrorDeclaredEngines,
  needsNoIdentity,
  withDeclaredEngines,
} from './entity-facade.js'
import { mountSessionPill } from './session-pill.js'
import { sessionDataCache } from './data-cache.js'
import { mountSignInGate, isGated } from './sign-in-gate.js'
import {
  clearAppSession,
  startSocialSignIn,
  withProfile,
  writeAppSession,
  type AppSession,
} from './app-session.js'
import { bootSession } from './boot-session.js'
import { createAppFiles } from './app-files.js'
import { editPolicyProblems } from '@pwfabric/contracts/edit-policy'
import type { EditPolicy } from '@pwfabric/contracts/edit-policy'
import { loadEnvelopeFrom } from './load-envelope.js'
import { authErrorMessage, runnerMessages } from './messages.js'
import { renderNotFound } from './not-found.js'
import { connectionAddress, declaredBaseOf, declaredBasesOf, isConnectionOnOwnApi, isOwnApiRef, ownApiBaseOf, refBaseOf } from './api-base.js'
import { ownRecordsReceipt } from './own-records.js'
import { receiptSurfaceId, startPreviewSession, type PreviewPage, type PreviewSession } from './preview-session.js'
import type { PreviewSurface } from './preview-bridge.js'
import { createConsent } from './consent.js'
import { createColorScheme, followColorScheme } from './color-scheme.js'
import { assemblePage } from './layout.js'
import { localesOf, mergeCatalogues } from '@pwfabric/contracts/app-locales'
import { mountLocaleSuggestion } from './locale-suggestion.js'
import { arrive } from './page-arrival.js'
import { documentNavigation } from './document-navigation.js'
import { applyDocumentLanguage } from './document-language.js'
import { isPageQuery } from './interaction/page-query.js'
import type { RunnerMessages } from './messages.js'

export { projectAppearanceRef } from './appearance-ref.js'

const NAVIGATING_ATTR = 'data-pw-navigating'

export async function mountApp(opts: MountAppOptions): Promise<AppInstance> {
  const src = opts.source
  // A static registry is the host's own code; a fetched module is trusted
  // when the renderer will verify it against its integrity (block-registry.ts).
  const registry = authorizedBlocks(opts.blocks, opts.authorizeBlock ??
    ((descriptor) => opts.blocks.kind === 'static' ? 'trusted' : defaultBlockDecision(descriptor)))
  /** Present only when this app owns the page (`runApp`): the document it may write. */
  const page = opts.page
  const doc = page?.document
  // WHAT THE OWNER'S SERVER WROTE INTO THE DOCUMENT (a canonical per story, a
  // description) stays on the first page of a load; only an in-app page
  // change sets them (5.3). Without an origin the first page removed the
  // server's canonical and replaced its description.
  const serverHead = {
    canonical: doc?.head.querySelector('link[rel="canonical"]') != null,
    description: doc?.head.querySelector('meta[name="description"]') != null,
  }
  let firstDraw = true
  const rendererUrl = opts.renderer
  const instanceId = nextInstanceId()
  const cleanups = new ResourceScope()
  let interaction: InteractionController | undefined
  let publications: ReturnType<typeof bindSurface> | undefined
  let interactionPending = true
  let interactionGeneration = 0
  /** Set by `unmount`: nothing the app is still working on reaches the host after it. */
  let unmounted = false
  const container: HTMLElement = opts.target

  // Capability modules (5.0) load beside the envelope; the first page waits for both.
  // Through the renderer bundle (its PWFabric global), as blocks are: runner.js imports no runtime.
  // They stay this app's own: another app in the page may have the same namespace with other code.
  let capabilityScope: CapabilityScope | undefined
  const capabilitiesLoaded = (opts.capabilities ? opts.capabilities() : Promise.resolve(null)).then(async (list) => {
    if (!list || list.length === 0) return
    const fabric = await loadRenderer(rendererUrl)
    capabilityScope = (await fabric.loadCapabilities?.(list)) ?? undefined
  })
  const { project, navigation, appearance, auth, connections, blockManifest, engineManifest, editPolicy } = await loadEnvelopeFrom(
    <T,>(file: string) => src.read<T>(file),
    registry.descriptors(),
    // An engine module runs only with an integrity, and only when the host
    // (default: yes) lets it; one left out is said, never dropped silently.
    opts.engines().then(entries => entries?.filter(e => {
      if (!e.moduleUrl) return true
      const ok = Boolean(e.integrity) && (opts.authorizeEngine ? opts.authorizeEngine(e) === true : true)
      if (!ok) console.warn(`[pwapp] engine module of connection "${e.connection}" is not loaded: ${e.integrity ? 'the host did not trust it' : 'it has no integrity'}`)
      return ok
    }) ?? null)
  )
  container.setAttribute(APP_ATTR, instanceId)
  // AN EMBEDDED APP'S PAGE IS A SURFACE OF ITS OWN ID. The runtime writes a
  // surface's dark palette under its id (`[data-pw-surface="<id>"]`, with
  // `!important`); drawn without one, an app opened inside a host page wrote
  // its dark rules for every surface in the document, and the host's own
  // header took the app's dark colours. A page-owning app is the only app in
  // its document and keeps the id-less surface its build drew.
  const surfaceId = page ? undefined : `pwapp-${instanceId}`
  const ownSurface = <T extends object>(surface: T): T => (surfaceId ? { ...surface, id: surfaceId } : surface)

  // THE APP'S OWN SESSION, read before the first receipt is fetched.
  //
  // The session server refuses a receipt without it when the app declares
  // sign-in, so this is not decoration: without the token the very first page
  // load 401s. Kept in a mutable binding because signing in must re-render the
  // route that was refused, not ask the visitor to reload.
  //
  // The order — the error a failed round trip left in the address bar, then
  // this tab's stored session, then the gateway's cookie — lives in
  // `boot-session.ts`. It runs before the router exists, so `?auth_error=` is
  // gone before anything reads the query string.
  // The name of the app's browser storage: the host's for an app it opens, since two folders may say the same id.
  const appId = opts.storageScope ?? project.id ?? project.title ?? 'app'
  // The visitor's session for the pages' `sessionState` keys: this tab, this app.
  // Owned by the person who wrote it (session-state.ts): `personNow` is
  // defined below and read only when a page writes.
  const visitorSession = browserSessionState(sessionStateKey(appId), globalThis.sessionStorage, () => ownerNow())
  /**
   * WHO IS HERE, from the raw parts (never a joined string an id with ":"
   * could collide in); `''` for nobody: the app session's person, else the
   * issuer's. A person whose id is not known (yet) is known by their session,
   * so two such people never share an owner: at the app's own door by a digest
   * of its token, which lasts as long as the session (once the id is known the
   * state moves to it: rebind); at an issuer by the session's id, never by the
   * token: a renewal brings a new one to the same person.
   */
  const sessionOwnerOf = appSessionOwner
  const ownerNow = (): string => (appSession ? sessionOwnerOf(appSession) : issuerOwner())
  function issuerOwner(): string {
    const session = bridge?.session
    const user = authUserOf({ bridgeSession: session })
    if (!user) return ''
    return user.id ? JSON.stringify(['issuer', user.id]) : JSON.stringify(['issuer-session', session?.id || noSession])
  }
  /** Stands for the session a host gives without an id: nothing kept as it is read back by another page. */
  const noSession = `${Date.now()}-${Math.random()}`
  // The app's words (envelope §2): every word the runner draws is read
  // here, and one the app does not set is drawn as nothing.
  // THE APP'S LANGUAGES (envelope §2.3): with `locales`, the words are one
  // catalogue per locale, `messages/<lang>.json`, fetched for the locale
  // drawn (over the default locale's), and every word below reads them.
  const localeDeclaration = localesOf(project)
  const routerLocales = localeDeclaration && project.addresses ? { declaration: localeDeclaration, addresses: project.addresses } : undefined
  const catalogues = new Map<string, Promise<Readonly<Record<string, string>>>>()
  const catalogue = (lang: string): Promise<Readonly<Record<string, string>>> => {
    let load = catalogues.get(lang)
    if (!load) {
      load = appFiles.resolve(`messages/${lang}.json`, () => src.read<Record<string, string>>(`messages/${lang}.json`)).then(
        (words) => (words && typeof words === 'object' ? words : {}),
        (err: unknown) => {
          console.warn(`[pwapp] the words of "${lang}" could not be fetched`, err)
          return {}
        }
      )
      catalogues.set(lang, load)
    }
    return load
  }
  /** The locale drawn and its words (the project's own in a single-language app). */
  let drawnLocale = project.locale
  let words: Readonly<Record<string, string>> | undefined = project.messages
  let sayNow = runnerMessages(project.messages, project.locale)
  const say: RunnerMessages = (id, vars) => sayNow(id, vars)
  /** Draws in `lang` from now on: its words over the default's, `<html lang>` and `dir`. */
  /** A page's own words file (`pageMessages`), fetched once. */
  const pageWordFiles = new Map<string, Promise<Readonly<Record<string, string>>>>()
  const pageWordFile = (path: string): Promise<Readonly<Record<string, string>>> => {
    let load = pageWordFiles.get(path)
    if (!load) {
      load = src.read<Record<string, string>>(path).then(
        (w) => (w && typeof w === 'object' ? w : {}),
        () => ({})
      )
      pageWordFiles.set(path, load)
    }
    return load
  }
  /**
   * The words page `key` reads in `lang`: its own file when the build wrote
   * one — the ids it, its layout and the runner read, already over the
   * default's — and the catalogues only for a page that computes an id (or
   * a build that wrote no page files).
   */
  async function wordsOf(lang: string, key: string | undefined): Promise<Readonly<Record<string, string>>> {
    const declaration = localeDeclaration as NonNullable<typeof localeDeclaration>
    // A message file the library may replace is read whole: the page's own derived file would not carry the edit.
    const file = key !== undefined && !appFiles.covers(`messages/${lang}.json`) ? project.pageMessages?.[lang]?.[key] : undefined
    const full = async (): Promise<Record<string, string>> => mergeCatalogues(await catalogue(declaration.defaultLocale), await catalogue(lang))
    if (!file) return full()
    const own = await pageWordFile(file)
    return key !== undefined && project.pageMessagesDynamic?.includes(key) ? { ...(await full()), ...own } : own
  }
  async function useLocale(lang: string | undefined, key: string | undefined, seq: number): Promise<void> {
    if (!localeDeclaration || lang === undefined) return
    const next = await wordsOf(lang, key)
    // Another route is on its way, maybe for another person: its words count.
    if (seq !== routeSeq) return
    drawnLocale = lang
    words = next
    sayNow = runnerMessages(words, lang)
    if (doc) applyDocumentLanguage(doc, lang)
  }
  // AN APP OF ONE LANGUAGE has no locale to switch to, but its document still
  // speaks it: `lang`, and `dir="rtl"` for one written right to left (`"locale": "ar"`).
  // Before, only an app declaring `locales` got its direction.
  if (doc && !localeDeclaration && typeof project.locale === 'string' && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(project.locale.trim())) {
    applyDocumentLanguage(doc, project.locale.trim())
  }
  /** The project as a page in the locale drawn reads it: its locale and its words. */
  const projectNow = (): typeof project => (localeDeclaration ? { ...project, ...(drawnLocale ? { locale: drawnLocale } : {}), ...(words ? { messages: words } : {}) } : project)
  /** A page's receipt file in the locale drawn: its own for that locale, else the shared one. */
  const receiptFileOf = (key: string): string | undefined =>
    (drawnLocale !== undefined ? project.localeReceiptFiles?.[drawnLocale]?.[key] : undefined) ?? receiptFiles[key]
  const dataCache = sessionDataCache(sessionStorage, appId)
  // THE VISITOR'S CONSENT and the scripts that wait for it (envelope §2.2):
  // handed to every block as `context.consent` / `setConsent`; nothing is
  // loaded before the first page is drawn (`consent.start()` below).
  const consent = createConsent({
    appId,
    // Third-party scripts load into the document: only a page-owning app may have them.
    scripts: page ? project.scripts : undefined,
    storage: (() => {
      try {
        return window.localStorage
      } catch {
        return undefined
      }
    })(),
    win: window,
    doc: doc ?? document,
  })
  // THE VISITOR'S COLOUR SCHEME (appearance §4.1): handed to every block as
  // `context.colorScheme` / `setColorScheme`, kept in storage by the runner
  // alone and set as `data-pw-theme` on the document element.
  const colorScheme = opts.appearance ? followColorScheme(opts.appearance, container) : createColorScheme({
    appId,
    storage: (() => {
      try {
        return window.localStorage
      } catch {
        return undefined
      }
    })(),
    root: doc ? doc.documentElement : container,
  })
  // A hosted app reads and cleans nothing in the host's address.
  const boot = await bootSession({
    project,
    auth,
    storage: sessionStorage,
    appId,
    ...(page ? {} : { location: { pathname: '', search: '', hash: '' }, history: { replaceState: () => undefined } }),
  })
  let appSession: AppSession | null = boot.session
  // A visitor who will see a page gets the renderer started now, so it is
  // evaluated while the page's receipt is on its way rather than after it. A
  // visitor the gate holds does not (renderer.ts).
  // THE APP'S OWN SIGN-IN SCREEN (`app.signIn`), when it ships one: drawn
  // like a page wherever the visitor has to, or asks to, sign in, and the
  // runner's dialog is never drawn. Without it the runner's dialog stands in.
  const ownSignIn =
    project.signInSurfaceId && receiptFilesOf(project)[project.signInSurfaceId] ? project.signInSurfaceId : undefined
  // The gate holds a visitor out of the pages, but an app with its own
  // sign-in screen draws that screen with the renderer.
  if (ownSignIn || !isGated(project, null, Boolean(appSession))) void loadRenderer(rendererUrl).catch(() => undefined)
  const initialError = boot.authError ? authErrorMessage(say, boot.authError) : undefined
  /**
   * WHY THE LAST SIGN-IN DID NOT SUCCEED, as the page reads it
   * (`__auth.error`): the code a provider round trip came back with, or the
   * password door's (`refused`, `exists`, …). Cleared by a sign-in or a
   * sign-out. The runner's own dialog shows its sentence beside it.
   */
  let authError: string | null = authErrorCode(boot.authError)

  /**
   * This app's own API base, read back out of the door it was published with
   * (see api-base.ts) — the same way for a password door and a provider door,
   * so a session from either reaches the app's records.
   */
  const ownApiBase = ownApiBaseOf(auth)

  /**
   * AN `entity` SOURCE WITH NO `connector` IS THE APP'S OWN RECORDS of its
   * `entityType` (data-protocol §2.2). With a base in hand it is served from
   * `<base>/records/<T>` as a `rest` source carrying `authProviderRef: <base>`
   * — the same rewrite `pwf dev` applies (see own-records.ts). Without one it
   * is left alone: no facade is built for it and it draws its `fallback`.
   * A connection serves a source only when the source names it.
   */
  const withOwnRecords = <R extends { capabilities?: unknown }>(receipt: R): R =>
    ownApiBase ? ownRecordsReceipt(receipt, ownApiBase) : receipt

  const pages = project.surfaceOrder
  const entry = project.entrySurfaceId
  const receiptFiles = receiptFilesOf(project)
  /** The page's title: the document's for a page-owning app, the host's callback otherwise. */
  const setTitle = (title: string): void => {
    if (unmounted) return
    if (doc) doc.title = title
    opts.onTitle?.(title)
  }
  if (project.title) setTitle(project.title)

  // Links to sibling apps (`app:<appId>/<page>`): the host's own, else the base addresses `navigation.json` names (a standalone page).
  const appLinks: AppLinks | undefined = opts.appLinks ?? standaloneAppLinks(navigation?.apps)
  const router: RouterHandle =
    typeof opts.address === 'function'
      ? opts.address({ pages, entry, locales: routerLocales, root: container })
      : createHostedRouter(opts.address as AddressAdapter, pages, entry, container, routerLocales, (href) => {
          const to = opts.appLinks?.resolve(href)
          if (!to) return false
          opts.appLinks?.go(to.appId, to.address)
          return true
        })
  // Files the app's server answers (`/feed.xml`) are told from its pages (withFileLinks).
  const toHref: ToHref = withFileLinks(
    Object.assign((key: string) => router.toHref(key), appLinks ? { app: (id: string, address: string) => appLinks.href(id, address) } : {}),
    pages,
    router.base ?? '/'
  )
  /** What the address says beside its page — a record's `?id=`, a filter, the section read: the same in every locale. */
  const addressTail = (): string => {
    const [query, fragment] = [router.query(), router.fragment()]
    return `${query ? `?${query}` : ''}${fragment ? `#${fragment}` : ''}`
  }
  /**
   * The current page in every locale (`context.alternates`), with the query
   * and the fragment of the address (`tail`): switching the language shows the
   * same record. Each locale's entry, alone, for the not-found page.
   */
  const alternatesOf = (key: string, notFoundPage: boolean, tail = addressTail()): Record<string, string> | undefined => {
    if (!localeDeclaration) return undefined
    return Object.fromEntries(localeDeclaration.locales.map((l) => [l, router.hrefIn(l, notFoundPage ? entry : key) + (notFoundPage ? '' : tail)]))
  }

  // Auth bridge — only when the envelope declares PKCE auth. Any other (or
  // malformed) provider degrades to anon rendering, like the demo did.
  let bridge: AuthBridge | null = null
  // THE APP'S FILES IN A LIBRARY (edit policy): the files an administrator may keep next to the app's data, each judged
  // against the bundled copy; a refused one is ignored. See app-files.ts.
  const policyDoc = editPolicy && editPolicyProblems(editPolicy).length === 0 ? (editPolicy as EditPolicy) : null
  if (editPolicy && !policyDoc) console.warn('[pwapp] edit-policy.json is not valid; every app file is the bundled one', editPolicyProblems(editPolicy))
  /** Whether the session's token may go to an address the app's files name; a relative one is the page's. */
  const tokenMayGoTo = (address: string | undefined, resource?: string): boolean => {
    if (!opts.authorizeTokenAddress) return true
    try {
      return address !== undefined && opts.authorizeTokenAddress(new URL(address, globalThis.location?.href).href, resource) === true
    } catch {
      return false
    }
  }
  const appFiles = createAppFiles({
    policy: policyDoc,
    config: connections?.connections?.find((c) => c.name === policyDoc?.source.connection)?.config as Record<string, unknown> | undefined,
    getToken: async () => (bridge ? ((await bridge.getAccessToken()) ?? null) : null),
    authorizeAddress: (url) => tokenMayGoTo(url),
    manifest: blockManifest as unknown as import('@pwfabric/contracts/edit-policy').EditManifestEntry[],
    fonts: () => {
      const fonts = ((appearance as { theme?: { fonts?: { family?: unknown }[] } } | null)?.theme?.fonts ?? []).map((f) => f.family)
      return fonts.filter((f): f is string => typeof f === 'string')
    },
    // The shipped copy of a declared file, for the surface blocks reach the files through (the door credential stays here).
    loadBundled: async (file) =>
      file === 'appearance.json' && appearance
        ? appearance
        : src.read<unknown>(file, doorHeaders({ appSession: appSession?.token, doorToken: await bridge?.getDoorToken() })),
  })
  // A block never fetches: an administration block reads and saves the declared app files through this host surface
  // (only when the app declares files in a library). See app-files.ts.
  const appFilesIo = appFiles.io()
  // Per instance, found with `hostOf(el)`. Only a page-owning app also publishes the page-wide global the admin blocks read today.
  if (appFilesIo && page) (globalThis as { __pwfabric_appfiles_io?: unknown }).__pwfabric_appfiles_io = appFilesIo
  let appearanceFromLibrary = false
  /** The theme the library gave, while the app wears it. */
  let libraryAppearanceRef: typeof appearanceRef
  /** Changes with the person: an answer read for the one before is not taken up. */
  let reader = {}

  // WHO THE PLATFORM SESSION BELONGS TO, asked once.
  //
  // The account control shows a name. Login, register and the provider
  // exchange answer with the principal, so this is normally a no-op; a session
  // stored without one is completed from `sessionUrl` and written back — the
  // stored session is the cache.
  const hydrateProfile = async (session: AppSession): Promise<AppSession> => {
    const full = await withProfile(session, auth?.sessionUrl)
    if (full !== session && appSession?.token === session.token) {
      // The session the tab knew by its token is now known by its person:
      // the state written under that token moves to them (the same token
      // only), and one another person wrote is cleared.
      const before = sessionOwnerOf(session)
      appSession = full
      writeAppSession(sessionStorage, appId, full)
      visitorSession.rebind(before, ownerNow())
      visitorSession.claim(ownerNow())
    }
    return full
  }
  if (appSession) await hydrateProfile(appSession)

  // The shell chrome (gate, fallback pill) lives outside the surface root
  // that carries the theme, so it is handed the same resolved variables.
  // `let`: the preview bridge may swap the project theme in place (it goes
  // through `projectAppearanceRef` again, like this first read).
  let appearanceRef = projectAppearanceRef(appearance)
  const themeVars = shellThemeVars(appearanceRef)
  // ...and its dark mode, so a dark OS does not get a white gate on a dark app.
  if (doc) applyShellDarkMode(shellDarkThemeVars(appearanceRef), doc, shellModePolicy(appearanceRef))

  if (opts.session) {
    // The host's session: no sign-in of this app's own, no redirect.
    bridge = opts.session
    await bridge.init()
  } else if (auth) {
    if (!page) {
      console.warn('[pwapp] a hosted app that declares sign-in needs the host to give it a session; it runs signed out')
    } else if (auth.provider === 'oauth2-pkce' && auth.issuer && auth.clientId) {
      // Redirect URI = the app base: ONE registered SPA redirect URI per app
      // (the path router gives every page its own pathname — per-page URIs
      // would each need their own registration at the issuer). returnTo in the
      // pending record brings the user back to the page they logged in from.
      bridge = createAuthBridge(auth, { redirectUri: location.origin + router.base, messages: say, locale: () => router.locale() ?? drawnLocale })
      await bridge.init() // redirect callback / silent restore BEFORE first route
    } else {
      const note = authDeclarationNote(auth)
      if (note) console.warn(note)
    }
  }

  // The shell refuses to render an app whose visitor has not signed in.
  //
  // Mounted right after the bridge settles its redirect callback and silent
  // restore, so a visitor returning from the issuer is already authenticated
  // and never sees the wall. The gate removes itself on the session it is
  // subscribed to; the API enforces the same rule again on every read, which
  // is what makes this honesty rather than security theatre.
  //
  // Mounted through a function because a sign-out has to put the wall back:
  // the gate keeps its own "signed in" flag, so after the platform session is
  // cleared the old gate is unsubscribed and a fresh one is drawn.
  // Signing in has to re-fetch the route that was refused. Without this the
  // wall comes down onto an empty page and the visitor reloads to fix it.
  const onSignedIn = (session: AppSession): void => {
    const before = personNow()
    appSession = session
    // Somebody else was here, and the page still shows it.
    if (before !== '' && before !== personNow()) personLeft()
    else if (before === '') readAnew()
    // Another person's basket does not carry into this sign-in.
    visitorSession.claim(ownerNow())
    authError = null
    signInMode = null
    writeAppSession(sessionStorage, appId, session)
    pill?.refresh()
    redraw()
    void hydrateProfile(session).then((full) => {
      if (full !== session) redraw()
    })
  }
  // Leaving the page is the runner's business, not the gate's — the gate
  // draws the button and reports the click. The gateway brings the visitor
  // back to the page they left from — hash included, since under the hash
  // router the hash IS the page.
  const startProvider = (method: string): void =>
    startSocialSignIn(auth, method, location.pathname + location.search + location.hash)
  const mountGate = (): (() => void) =>
    mountSignInGate(container, project, bridge, {
      auth,
      messages: say,
      onSignedIn,
      onProviderSignIn: startProvider,
      themeVars,
      // A refused arrival is shown, not swallowed.
      ...(initialError ? { initialError } : {}),
    })
  // The runner's wall only for an app that draws no sign-in screen of its own.
  let unmountGate = ownSignIn ? (): void => {} : mountGate()
  // The same dialog, opened by the app's own account control. Mounted on the
  // body so a route re-render (which replaces the container) cannot drop it.
  let closeOnDemandGate: (() => void) | null = null
  const showDialog = (message?: string, mode: SignInMode = 'login'): void => {
    closeOnDemandGate?.()
    closeOnDemandGate = mountSignInGate(doc ? doc.body : container, project, bridge, {
      auth,
      messages: say,
      onSignedIn,
      onProviderSignIn: startProvider,
      themeVars,
      onDemand: true,
      initialMode: mode,
      ...(message ? { initialError: message } : {}),
      onDismiss: () => {
        closeOnDemandGate = null
      },
    })
  }
  /**
   * The sign-in screen the page asked for, while it is up — `null` when the
   * route's own page is drawn. Only for an app with its own screen; a route
   * change takes it down (the visitor went elsewhere), a sign-in too.
   */
  let signInMode: SignInMode | null = null
  const openSignIn = (mode: SignInMode): void => {
    if (!ownSignIn) {
      showDialog(undefined, mode)
      return
    }
    signInMode = mode
    redraw()
  }
  // An app that does not require sign-in has no wall to carry a refused
  // arrival (Cancel on the platform screen, a provider error). Show where to
  // sign in instead — the app's screen, reading `__auth.error`, or the dialog
  // with the sentence — so the visitor learns why they are still signed out
  // and can try again or leave.
  if (initialError && !appSession && !isGated(project, bridge, false)) {
    if (ownSignIn) signInMode = 'login'
    else showDialog(initialError)
  }
  let pill: ReturnType<typeof mountSessionPill> | null = null

  // A connection's connector instance survives route changes per login session
  // (an engine's own caches — e.g. a site-id lookup — are the point); cleared
  // on logout/login.
  const connectorCache = new Map<string, EntityConnector>()

  // The surface CONNECTIONS CONTEXT for connector/provider
  // engine panels (chat-panel etc. — the engine-bridge path). One registry per
  // app session; its token resolver reads the LIVE token from the auth bridge
  // on every request, so login/rotation is transparent and the registry never
  // needs rebuilding. Built only with a PKCE bridge AND shipped engines —
  // otherwise null → those panels degrade honestly (the block's own sample /
  // the dataSource EntityFacade path). Coexists with `entityFacade`.
  let connectionsValue: SurfaceConnectionsValue | null = null
  // Kept outside the block: a token change reconfigures the registry from these
  // bindings, which also drops the declared engines mirrored into it below.
  let engineBindings: ConnectorConnectionBinding[] = []
  // Built when the first page is drawn, not at boot: the registry is the
  // runtime's, and the runtime arrives with the renderer.
  let enginesReady: Promise<void> | null = null
  const engineConnections = (): Promise<void> => (enginesReady ??= buildEngineConnections())
  /**
   * THE VISITOR'S TOKEN FOR ONE CONNECTION. Through an issuer: the token of
   * the connection's resource (none named: the app's own). Through the app's
   * own door: its session, and only for a connection declared on the app's own
   * API — the door's session is good nowhere else, and must not be handed to
   * another host. Read at each request, so a sign-in or sign-out is followed.
   */
  const connectionToken = async (resource?: string, connection?: { readonly engine?: unknown; readonly config?: Record<string, unknown> }): Promise<string | null> => {
    if (bridge) {
      // Thrown, not answered without a token: the request would leave for an address the host does not know.
      const address = connectionAddress(connection?.engine as { host?: unknown } | undefined, connection?.config)
      if (!tokenMayGoTo(address, resource)) throw new Error(`[pwapp] request refused: the host does not send its token to ${address ?? 'a connection without an address'}`)
      return (await bridge.getAccessToken(resource)) ?? null
    }
    const token = appSession?.token
    if (!token || resource !== undefined || !connection) return null
    return isConnectionOnOwnApi(connection.engine as { host?: unknown } | undefined, connection.config, ownApiBase) ? token : null
  }
  async function buildEngineConnections(): Promise<void> {
    if (!engineManifest || engineManifest.length === 0) return
    // Without an issuer there is no token for a bundled module (it states
    // nothing about the host it calls): the registry holds the declared
    // engines alone, which the route mirrors into it. Before, an app with its
    // own sign-in had no registry at all, and a `download` was "not connected".
    if (!bridge && !engineManifest.some((e) => e.engine !== undefined)) return
    const { createConnectorEngineRegistry } = await import('@pwfabric/runtime')
    const authBridge = bridge
    const registry = createConnectorEngineRegistry({
      // The token of THIS connection's resource (none named: the app's own).
      getAccessToken: async (binding) => (authBridge ? ((await authBridge.getAccessToken(binding.resource)) ?? null) : null),
    })
    const connByName = new Map((connections?.connections ?? []).map((c) => [c.name, c]))
    const bindings: ConnectorConnectionBinding[] = engineManifest
      // A DECLARED engine has no module and no hash. Mapping it here produced
      // a request for a file named "undefined".
      // Declarations are served by the facade, from the connection they were
      // just carried onto; the registry only ever owned the bundled form.
      .filter((e) => Boolean(bridge) && typeof e.moduleUrl === 'string' && e.moduleUrl.length > 0)
      .map((e) => {
      const cfg = connByName.get(e.connection)?.config
      return {
        connection: e.connection,
        descriptor: {
          id: e.atomId,
          kind: e.kind,
          // Already absolute: made so against the app's folder when the
          // manifest was read (load-envelope.ts).
          bundleUrl: e.moduleUrl!,
          integrity: e.integrity ?? '',
          // A provider facet's factory in its vendor's shared module.
          ...(e.export !== undefined ? { export: e.export } : {}),
        },
        ...(cfg ? { config: cfg } : {}),
        ...(connByName.get(e.connection)?.resource ? { resource: connByName.get(e.connection)?.resource as string } : {}),
      }
    })
    engineBindings = bindings
    registry.configure(bindings)
    const surfaceConnections: SurfaceConnection[] = (connections?.connections ?? []).map((c) => ({
      name: c.name,
      ...(c.connector ? { connector: c.connector } : {}),
      ...(c.config ? { config: c.config } : {}),
    }))
    connectionsValue = { connections: surfaceConnections, engines: registry }
  }

  // Whether the app has any way in, decided once: `auth.json` and the bridge
  // do not change after boot. Without one the declared account slot stays
  // empty (see applyAccountControl) and sign-in actions are ignored.
  const door = hasDoor({ project, auth, bridge })

  // ONE sign-out for every control that offers it (the shell's account slot,
  // the fallback pill): both doors, every cache, the wall back, a fresh render.
  const account = createAccountController({
    project,
    auth,
    bridge,
    getAppSession: () => appSession,
    clearAppSession: () => {
      appSession = null
      authError = null
      clearAppSession(sessionStorage, appId)
    },
    clearCaches: personLeft,
    regate: () => {
      closeOnDemandGate?.()
      closeOnDemandGate = null
      unmountGate()
      unmountGate = ownSignIn ? (): void => {} : mountGate()
      pill?.refresh()
    },
    rerender: () => redraw(),
    openSignIn,
    startProvider,
    onSignedIn,
    onFailed: (code) => {
      authError = code
      void refreshAuth()
    },
    messages: say,
  })

  /**
   * THE PERSON HERE HAS LEFT, by either door: what was read as them goes, and
   * what is drawn of it, now and not when the next page is ready. Its receipt
   * is asked for over the network; until it came (or for good, when it could
   * not be had) an app open to everyone kept their rows on screen.
   */
  function personLeft(): void {
    dataCache.clear()
    // What the visitor carried from page to page (`sessionState`) is theirs: the next person in this tab starts empty.
    visitorSession.clear()
    readAnew()
    releaseSurface()
    if (!unmounted) container.replaceChildren()
  }
  /**
   * SOMEBODY ELSE IS HERE FROM NOW ON, also after nobody: what the app read of
   * its own files with the credential of before (pages, the layout, the words,
   * the theme) is asked for again. A host or a library may answer each person
   * differently. An answer still on its way is for the route of before.
   */
  function readAnew(): void {
    reader = {}
    appFiles.forget()
    dropConnections()
    receiptReads.clear()
    warmedReads.clear()
    warmed.clear()
    catalogues.clear()
    layoutLoad = undefined
    layoutNow = null
    appearanceFromLibrary = false
    if (libraryAppearanceRef && appearanceRef === libraryAppearanceRef) wear(projectAppearanceRef(appearance))
    libraryAppearanceRef = undefined
  }
  /** The app's theme from now on, and the shell's dark mode with it. */
  function wear(ref: typeof appearanceRef): void {
    appearanceRef = ref
    if (doc) applyShellDarkMode(shellDarkThemeVars(ref), doc, shellModePolicy(ref))
  }
  function dropConnections(): void {
    connectorCache.clear()
    // The mirrored declared engines closed over the old token; rebuild the
    // registry from the bundled bindings and let the next route mirror anew.
    if (connectionsValue?.engines) connectionsValue.engines.configure(engineBindings)
  }

  /** Who is signed in, for what must not pass from one person to the next; `''` for nobody. */
  const personNow = (): string => (appSession ? ownerNow() : issuersPerson())
  /** With the roles: a right given or taken is another page and other rows. */
  const issuersPerson = (): string => {
    const owner = issuerOwner()
    return owner && JSON.stringify([owner, ...[...(authUserOf({ bridgeSession: bridge?.session })?.roles ?? [])].sort()])
  }
  // Who is here now owns the tab's session and the rows kept in it: what
  // another person left (a session that expired, a tab closed without signing
  // out) is cleared, also when it is nobody and the wall draws no page.
  visitorSession.claim(ownerNow())
  dataCache.as(personNow())

  /** The ways in, for `__auth.methods` — decided once, like `door`. */
  const methods = authMethodsOf({ project, auth, bridge })
  /** What the page reads as `__auth` right now, and where its `auth:*` actions go. */
  const authHost = (): {
    state: ReturnType<typeof authStateOf>
    onAction: (action: Parameters<typeof account.perform>[0], input: { values?: Readonly<Record<string, unknown>> }) => void
  } => ({
    state: authStateOf({ appSession, bridgeSession: bridge?.session, methods, registration: auth?.registration, error: authError }),
    onAction: (action, input) => account.perform(action, input.values),
  })

  /** The page on screen, kept so an identity change that is not a sign-in can reach it in place. */
  function releaseSurface(): void {
    const handle = current?.handle as { unmount?: () => void } | Promise<{ unmount?: () => void } | undefined> | undefined
    current = null
    void Promise.resolve(handle).then(h => h?.unmount?.()).catch(() => {
      console.warn('[pwapp] surface cleanup failed')
    })
  }
  let current: { seq: number; surface: unknown; options: Record<string, unknown>; handle: unknown; layout?: boolean; /** Who was signed in when it was drawn. */ person?: string; /** False until the first frame is hydrated: an update before makes React drop it. */ live?: boolean } | null = null
  /**
   * THE PAGE READS A NEW `__auth` WITHOUT BEING DRAWN AGAIN. A refused
   * password leaves the visitor on the same form with what they typed; a
   * fresh render would empty it. A sign-in or sign-out still re-routes —
   * other records, other receipts.
   */
  async function refreshAuth(): Promise<void> {
    const page = current
    if (!page || !onScreen(page.seq)) return
    const handle = (await page.handle) as { update?: (o: Record<string, unknown>) => void } | null | undefined
    if (page !== current || typeof handle?.update !== 'function') return
    page.options = { ...page.options, identity: authHost() }
    // Before its first frame is hydrated the page takes them up by itself.
    if (page.live === false) return
    handle.update({ ...page.options, surface: page.surface })
  }

  /**
   * The page's own address in every locale, after the address moved on the page
   * shown (a filter written into it, a section jumped to): an update in place,
   * as `refreshAuth`. Nothing when a page is on its way: it brings its own.
   */
  async function refreshAlternates(): Promise<void> {
    const page = current
    if (!localeDeclaration || !page || !onScreen(page.seq) || shown === null) return
    const next = alternatesOf(shown.key, false)
    if (JSON.stringify(next) === JSON.stringify(page.options['alternates'])) return
    page.options = { ...page.options, alternates: next }
    const handle = (await page.handle) as { update?: (o: Record<string, unknown>) => void } | null | undefined
    if (page === current && onScreen(page.seq) && page.live !== false) handle?.update?.({ ...page.options, surface: page.surface })
  }

  // THE PREVIEW BRIDGE — off unless the host asked for it (see
  // preview-bridge.ts). A published app's shell never passes the option, so
  // for every published app this is null and no listener exists.
  let preview: PreviewSession | null = null

  // Stale-route guard: a slow receipt fetch must not clobber a newer route.
  let routeSeq = 0
  /**
   * A route that drew nothing (a query the page does not read): the page on
   * screen is still the one drawn as `seq`. Without it every later say of that
   * page — an address it writes, a record it does not find — was a stale one's.
   */
  let held: { seq: number; at: number } | null = null
  const onScreen = (seq: number): boolean => seq === routeSeq || (held !== null && held.seq === seq && held.at === routeSeq)
  /** The page and address seed now on screen — a query-only change that seeds the same state is not a re-render. */
  let shown: { key: string; seed: string } | null = null

  /**
   * A page's blocks as the visitor sees them: internal hrefs in the active
   * router's form, the navbar's links, the footer band, the account control.
   * One pipeline for a fetched receipt and for a surface the preview bridge pushed.
   */
  function pageBlocks(raw: SurfaceReceipt['blocks'], pageKey: string): SurfaceReceipt['blocks'] {
    return pageBlocksOf(raw, pageKey, pageContext())
  }

  /**
   * What a page is assembled from beside its receipt (first-frame.ts). EITHER
   * DOOR — not the bridge session only, so a visitor who came in through the
   * host's password door reaches the navbar too.
   */
  function pageContext(user = accountUserFrom({ appSession, bridgeSession: bridge?.session })): Parameters<typeof pageBlocksOf>[2] {
    return {
      entry,
      toHref,
      navigation,
      door,
      user,
      messages: say,
      ...(ownSignIn ? { signInSurfaceId: ownSignIn } : {}),
      ...(project.notFoundSurfaceId ? { notFoundSurfaceId: project.notFoundSurfaceId } : {}),
      session: visitorSession.read(),
    }
  }

  /**
   * THE BUILD'S FIRST FRAME OF THIS PAGE, when the shell holds one
   * (pwapp-format §2.5): `#pw-root` naming the page. Taken once — by the
   * first page drawn — at whatever width the window is: the frame is drawn at
   * the phone breakpoint and its stylesheet (`#pw-static-layout`) lays it out
   * for a wider one until the update after hydration does. Whether the
   * address lets the build's frame stand is the shell's first-paint script's
   * to decide — it knows which query keys change a page's first frame, and
   * leaves no frame in the root otherwise. The hydrating render reads no
   * address either way; the address's seed arrives in the update after it.
   */
  let staticTaken = false
  function staticRootFor(key: string): HTMLElement | null {
    if (staticTaken) return null
    staticTaken = true
    const root = container.firstElementChild
    if (!(root instanceof HTMLElement) || root.id !== 'pw-root' || root.getAttribute(STATIC_PAGE_ATTR) !== key) return null
    if (container.childElementCount !== 1) return null
    return root
  }

  /** The first frame's stylesheet, once the page no longer needs it (see {@link STATIC_LAYOUT_ID}). */
  function dropStaticLayout(): void {
    document.getElementById(STATIC_LAYOUT_ID)?.remove()
  }

  /**
   * The reads of a receipt in flight, by file: a page warmed before its
   * render (an app with locale addresses warms the current page) and the
   * render itself share one request, so the boot script's preload is used
   * and the file is not downloaded twice. Forgotten once settled, as before.
   */
  const receiptReads = new Map<string, Promise<SurfaceReceipt>>()
  // A warmed page's read, handed once to the next read of the same file: the
  // warm-up starts it early, the render that follows takes it rather than
  // asking the network again (the preload a document carries is single-use).
  const warmedReads = new Map<string, Promise<SurfaceReceipt>>()
  function fetchReceipt(file: string): Promise<SurfaceReceipt> {
    const warmedRead = warmedReads.get(file)
    if (warmedRead) {
      warmedReads.delete(file)
      return warmedRead
    }
    const inFlight = receiptReads.get(file)
    if (inFlight) return inFlight
    const read = readReceipt(file)
    receiptReads.set(file, read)
    const forget = (): void => {
      if (receiptReads.get(file) === read) receiptReads.delete(file)
    }
    read.then(forget, forget)
    return read
  }

  /** The receipt a page was fetched from, for the not-found page and every route. */
  async function readReceipt(file: string): Promise<SurfaceReceipt> {
    // EITHER DOOR'S CREDENTIAL, because the gateway gates receipts behind
    // whichever door the app declared. A platform session is presented as
    // itself; an issuer's visitor presents the token minted for THIS app
    // (see AuthBridge.getDoorToken) — never the data token, whose audience
    // is the data provider and which the door rightly refuses.
    return withOwnRecords(
      await appFiles.resolve(file, async () =>
        src.read<SurfaceReceipt>(file, doorHeaders({ appSession: appSession?.token, doorToken: await bridge?.getDoorToken() }))
      )
    )
  }

  /**
   * THE APP'S LAYOUT (receipt §4), fetched once per load like a receipt —
   * with the visitor's credential — when `project.json` names one. One that
   * cannot be had is asked for again by the next page; until then pages are
   * drawn without it.
   */
  let layoutLoad: Promise<SurfaceReceipt | null> | undefined
  let layoutNow: SurfaceReceipt | null = null
  function appLayout(): Promise<SurfaceReceipt | null> {
    const file = project.layoutReceiptFile
    if (!file) return Promise.resolve(null)
    if (layoutLoad) return layoutLoad
    const asked = reader
    layoutLoad = fetchReceipt(file).then(
      (layout) => {
        if (asked === reader) layoutNow = layout
        return layout
      },
      (err: unknown) => {
        console.warn('[pwapp] the app layout could not be fetched; this page is drawn without it', err)
        if (asked === reader) layoutLoad = undefined
        return null
      }
    )
    return layoutLoad
  }

  /** The pages drawn inside the layout: on to another one, the layout's blocks stay mounted. */
  const inLayout = new WeakSet<SurfaceReceipt>()

  /** Page `key`'s receipt, assembled into the layout (envelope §4 step 2): what every later step reads. */
  async function fetchPage(file: string, key: string, notFoundPage: boolean): Promise<SurfaceReceipt> {
    const [receipt, layout] = await Promise.all([fetchReceipt(file), appLayout()])
    return assembledPage(layout, receipt, key, notFoundPage)
  }

  function assembledPage(layout: SurfaceReceipt | null, receipt: SurfaceReceipt, key: string, notFoundPage: boolean): SurfaceReceipt {
    const { receipt: assembled, problems } = assemblePage(layout, receipt, { key, entry, notFoundPage, blocks: blockManifest })
    for (const p of problems) console.warn(`[pwapp] page "${key}": ${p.message}`)
    if (layout && receipt.layout !== false) inLayout.add(assembled)
    return assembled
  }

  /**
   * The mount of the page on screen, when the next page can be drawn into it
   * — both drawn inside the layout, and the mount still the one in the
   * document — so only what the page puts in the slot changes (receipt §4).
   */
  async function keptLayoutMount(): Promise<{ update(o: Record<string, unknown>): void } | null> {
    const page = current
    if (!page?.layout) return null
    const handle = (await page.handle) as { update?: (o: Record<string, unknown>) => void; container?: unknown } | null | undefined
    if (page !== current || typeof handle?.update !== 'function') return null
    const root = container.firstElementChild
    if (container.childElementCount !== 1 || !(root instanceof HTMLElement) || root.id !== 'pw-root') return null
    if (handle.container !== undefined && handle.container !== root) return null
    return handle as { update(o: Record<string, unknown>): void }
  }

  /** The element this instance's page is drawn into. */
  const rootElement = (): HTMLElement => container.querySelector<HTMLElement>('#pw-root') ?? container

  const declaredBases = declaredBasesOf(auth, connections?.connections)
  // ONE config object for the life of the mount: the data service is made from it, and a new object on every page would make a new service (every source asked again).
  const dataServiceConfig = {
    /**
     * MATCHED ON THE ADDRESS, NOT ON A SHARED NAME.
     *
     * The ref a source carries IS this app's own API base — the same
     * string the endpoint was built from. Both ends therefore derive the
     * name from something the package already ships, instead of agreeing
     * on a constant that would have to travel through a runtime shim.
     * (Contracts values do not reach a pwapp: the vendored shim is a
     * passthrough for a host global that a published app has no host to
     * set.)
     *
     * MATCHING MATTERS. Answering every ref with the visitor's token
     * would hand it to a connector's third-party endpoint — a credential
     * leak, not a convenience. A ref that is not our door gets nothing.
     *
     * EITHER TOPOLOGY, because both are "the visitor's credential for
     * this app": our own door yields an app session, an external issuer
     * yields a bridge token, and the API accepts a bearer of either.
     */
    getAccessToken: async (ref?: string): Promise<string | null> => {
      if (!isOwnApiRef(ref, ownApiBase)) {
        // A base the app DECLARED (a connection's resource address): the token
        // of that resource, for a source that names it as its ref.
        const declared = ref ? declaredBases.find((b) => b.base === ref.replace(/\/+$/, '')) : undefined
        return declared && tokenMayGoTo(declared.base, declared.resource) ? ((await bridge?.getAccessToken(declared.resource)) ?? null) : null
      }
      if (appSession?.token) return appSession.token
      return tokenMayGoTo(ownApiBase ?? undefined) ? ((await bridge?.getAccessToken()) ?? null) : null
    },
    // A source that names no ref but whose address is under a declared base.
    refForUrl: (url: string): string | undefined => declaredBaseOf(declaredBases, url)?.base,
    // The base a ref belongs to: this app's own API, or a base it declared. Any other ref is unknown, and gets no token.
    refBase: (ref: string): string | undefined => refBaseOf(ref, ownApiBase, declaredBases),
  }

  async function route(change?: RouteChange): Promise<void> {
    if (!opts.interaction) return routeInternal(change)
    const generation = ++interactionGeneration
    interactionPending = true
    interaction?.invalidate()
    try { await routeInternal(change) }
    finally {
      if (generation === interactionGeneration) {
        interactionPending = false
        interaction?.invalidate()
      }
    }
  }

  /** Draws the route outside of a caller that waits for it; a failure is the host's to hear of, and never an empty page. */
  let redraws = 0
  function redraw(change?: RouteChange, navigation = false): void {
    const turn = ++redraws
    route(change).catch((err: unknown) => {
      container.removeAttribute(NAVIGATING_ATTR)
      opts.onError?.(err)
      // A PAGE THAT COULD NOT BE HAD AFTER A LINK (no connection: its receipt
      // or a module did not load): the address had moved and the old page
      // stayed, with no word, and the same link did nothing once back online.
      // The browser goes to the address itself — its offline page now, the
      // real page when the connection is back. Only where the runner owns the
      // window's address, and never for the first page (no loop).
      if (navigation && turn === redraws && !unmounted && typeof opts.address === 'function' && typeof window !== 'undefined') {
        documentNavigation.go(window.location.href)
        return
      }
      if (turn === redraws && !unmounted && container.childElementCount === 0) showRunnerNotFound()
    })
  }

  async function routeInternal(change?: RouteChange): Promise<void> {
    if (unmounted) return
    // The route's turn, taken before anything is waited for: a page still on its
    // way is dropped now, also when this route draws none (the wall is up), and
    // this one is when the visitor goes on, somebody else comes, or the app is
    // unmounted, while its words load.
    const seq = ++routeSeq
    // The locale the address names (envelope §3), and its words, before any
    // word is drawn — the gate's and the sign-in screen's included.
    if (localeDeclaration) {
      const shownKey = router.current()
      // The page's receipt (and its block modules) start now, beside its words: the two used to be asked one after the other.
      if (shownKey !== null) warmPage(shownKey)
      await useLocale(router.locale(), shownKey ?? project.notFoundSurfaceId ?? entry, seq)
      if (seq !== routeSeq) return
      // The session bar was drawn at boot, before these words: draw it again.
      pill?.refresh()
      // The runner's wall went up at boot, before any locale's words had
      // arrived: in an app with locales it drew an empty title and button.
      // Drawn again now, in the words of the locale shown.
      if (!ownSignIn && isGated(project, bridge, Boolean(appSession))) {
        unmountGate()
        unmountGate = mountGate()
      }
    }
    const gated = isGated(project, bridge, Boolean(appSession))
    // THE APP'S SIGN-IN SCREEN, at the address the visitor is on: in front of
    // every page while an app that requires sign-in has no visitor, and while
    // the page's own ask (`auth:signIn` with nothing to send) is up.
    if (ownSignIn && (gated || (signInMode !== null && !appSession && !bridge?.session))) {
      await showSignIn(seq)
      return
    }
    // Nothing to fetch behind the wall. The session server would refuse
    // the receipt anyway; asking for it would print a 401 under a gate the
    // visitor can already see, and teach nobody anything.
    if (gated) {
      container.removeAttribute(NAVIGATING_ATTR)
      return
    }
    const key = router.current()
    // The visitor set off for another page: say so at once (the old page stays, a pack may dim it), until the new one is drawn.
    if (setOff && !change?.queryOnly) container.setAttribute(NAVIGATING_ATTR, '')

    // The location names no page this app has. Say so — do NOT substitute the
    // entry surface, which is what made every broken link look like a working
    // home page.
    if (key === null) {
      await showNotFound(seq)
      return
    }

    const file = receiptFileOf(key)
    if (!file) throw new Error(`[pwapp] no receipt file for page "${key}"`)
    const receipt = await fetchPage(file, key, false)
    if (seq !== routeSeq) return

    /**
     * THE ADDRESS SEEDS PAGE STATE. `/product?id=12`
     * → `state.id = "12"`, merged into the receipt's persistence
     * `initialState` before render — the one seed path the renderer has.
     * Only keys the page reads are seeded; see queryStateSeed for what never is.
     *
     * A change that only touched the query re-renders ONLY if it changed
     * that seed. `?utm_source=x` on the same page is not a new page.
     */
    const params = new URLSearchParams(router.query())
    const seedSig = JSON.stringify(queryStateSeed(receipt, params))
    if (change?.queryOnly && shown !== null && shown.key === key && shown.seed === seedSig) {
      container.removeAttribute(NAVIGATING_ATTR)
      router.applyScroll()
      if (current) held = { seq: current.seq, at: seq }
      void refreshAlternates()
      return
    }
    if (shown?.key !== key) publications?.clear()
    // A NEW QUERY THAT CHANGES THE SEED draws the page anew (another record,
    // another step: its blocks start from the seeds). That is an arrival like
    // a page's: the link pressed is gone, and focus fell to <body>. Back to
    // the same address already arrived so.
    if (change?.queryOnly && shown !== null && shown.key === key) setOff = true
    shown = { key, seed: seedSig }
    await renderPage(seq, key, receipt, params, false)
  }

  /**
   * THE NOT-FOUND PAGE, AT THE ADDRESS THAT NAMED NOTHING. The app's own
   * (`project.notFoundSurfaceId`) is drawn like any page — inside its shell,
   * with its navigation — so a reader who followed a wrong link is still in
   * the app. Only without one, or when it cannot be fetched, the runner's own
   * page is drawn.
   */
  async function showNotFound(seq: number): Promise<void> {
    publications?.clear()
    shown = null
    const own = project.notFoundSurfaceId
    const file = own ? receiptFileOf(own) : undefined
    if (own && file) {
      try {
        const receipt = await fetchPage(file, own, true)
        if (seq !== routeSeq) return
        await renderPage(seq, own, receipt, new URLSearchParams(router.query()), true)
        return
      } catch (err) {
        console.warn(`[pwapp] the not-found page "${own}" could not be drawn; showing the runner's own`, err)
        if (seq !== routeSeq) return
      }
    }
    showRunnerNotFound()
  }

  /**
   * The app's sign-in screen, drawn like the not-found page: inside the
   * shell, at the address that asked. If it cannot be drawn, the runner's
   * own dialog stands in — a visitor must always have a way in.
   */
  async function showSignIn(seq: number): Promise<void> {
    publications?.clear()
    shown = null
    const key = ownSignIn as string
    try {
      const receipt = await fetchPage(receiptFileOf(key) as string, key, false)
      if (seq !== routeSeq) return
      await renderPage(seq, key, receipt, new URLSearchParams(router.query()), true)
    } catch (err) {
      console.warn(`[pwapp] the sign-in screen "${key}" could not be drawn; showing the runner's own`, err)
      if (seq !== routeSeq) return
      if (isGated(project, bridge, Boolean(appSession))) {
        unmountGate()
        unmountGate = mountGate()
      } else showDialog(initialError)
    }
  }

  function showRunnerNotFound(): void {
    publications?.clear()
    shown = null
    container.removeAttribute(NAVIGATING_ATTR)
    preview?.cleared()
    // The runner's own page wears the app's theme.
    ;(doc ? doc.documentElement : container).removeAttribute(PAGE_ATTR)
    renderNotFound({
      container,
      appTitle: project.title,
      entry,
      toHref,
      messages: say,
    })
    if (project.title) setTitle(project.title)
    if (doc) {
      applyDescription(doc, undefined, project.description)
      if (router.mode === 'path') applyCanonical(doc, undefined)
    }
    arrived(routeSeq)
  }

  /**
   * Whether the visitor set off for another page (router.start below): not
   * on the first page, nor after a change of the query alone. The page drawn
   * next takes focus and says its title (page-arrival.ts).
   */
  let setOff = false
  function arrived(seq: number): void {
    if (!setOff) return
    setOff = false
    // A hosted app's title is not the document's: the host moves focus and says it.
    if (doc) arrive({ doc, root: container as HTMLElement, anchored: () => router.anchored(), current: () => seq === routeSeq })
  }

  /**
   * The page's address seam (runtime render/address.ts), bound to the render
   * it was made for: a page that has been replaced writes nothing.
   */
  function pageAddress(seq: number, key: string, receipt: SurfaceReceipt, notFoundPage: boolean): SurfaceAddress {
    return {
      query: () => router.query(),
      writeQuery(values, how) {
        if (!onScreen(seq)) return
        const query = new URLSearchParams(router.query())
        for (const [k, v] of Object.entries(values)) {
          if (v === null) query.delete(k)
          else query.set(k, v)
        }
        router.writeQuery(query.toString(), how)
        void refreshAlternates()
        // What the page shows now IS this address: a later move away from it
        // is a change, and a move to it is not.
        if (shown !== null && shown.key === key) shown = { key, seed: JSON.stringify(queryStateSeed(receipt, query)) }
      },
      notFound() {
        if (!onScreen(seq)) return
        // The not-found page's own record missing has nowhere further to go.
        if (notFoundPage) {
          ++routeSeq
          showRunnerNotFound()
          return
        }
        void showNotFound(++routeSeq)
      },
    }
  }

  /** Whether the visitor's language was offered yet (once per load). */
  let suggested = false

  /** Draws a fetched receipt as the page `key`. */
  async function renderPage(
    seq: number,
    key: string,
    receipt: SurfaceReceipt,
    params: URLSearchParams,
    notFoundPage: boolean
  ): Promise<void> {
    // The page's block modules start downloading now, beside the renderer.
    registry.warm(receipt.blocks)
    // The app's appearance from the library when the policy lets it (before the first frame: no flash of the bundled theme).
    // (Read beside everything below, not before it: only the first frame waits for it.)
    let appearanceStep: Promise<void> | undefined
    if (!appearanceFromLibrary && appFiles.covers('appearance.json')) {
      appearanceFromLibrary = true
      const asked = reader
      appearanceStep = (async () => {
        const edited = await appFiles.resolve('appearance.json', async () => appearance)
        const ref = projectAppearanceRef(edited)
        if (ref && edited !== appearance && asked === reader) {
          libraryAppearanceRef = ref
          wear(ref)
        }
      })()
    }
    // The words of this page in the locale drawn (fetched once; the route asked first).
    // The words and the renderer are fetched together: neither waits for the other.
    // The renderer, the first time a page is drawn (renderer.ts) — never for
    // a visitor the gate holds — and the engine registry, which is its.
    const [, fabric] = await Promise.all([localeDeclaration ? useLocale(router.locale(), key, seq) : undefined, loadRenderer(rendererUrl)])
    await engineConnections()
    if (seq !== routeSeq) return
    const address = pageAddress(seq, key, receipt, notFoundPage)
    const session = bridge?.session

    // This draw is the load's first page (serverHead); every later one is an in-app change.
    const firstOfLoad = firstDraw
    // A PER-RECORD TITLE (`{{dish.0.name}}`) is known only once its record
    // has loaded: until then the tab shows the app's title, and the renderer
    // reports the resolved page title through `onTitle` (receipt §1).
    const titleTemplate = typeof receipt.title === 'string' ? receipt.title : undefined
    const titleIsExpression = titleTemplate?.includes('{{') === true
    // The app's template and the page's say-so (receipt §1.1).
    const titleOptions = { template: project.titleTemplate, own: receipt.titleTemplate === false }
    const title = composeTitle(project.title, titleIsExpression ? undefined : titleTemplate, titleOptions)
    if (title) setTitle(title)
    // The description the same way: a template is never shown, the app's
    // stands in until the renderer reports it resolved (`onDescription`).
    const descriptionTemplate = typeof receipt.description === 'string' ? receipt.description : undefined
    if (doc && !(firstOfLoad && serverHead.description)) applyDescription(doc, descriptionTemplate, project.description)
    // The page's own address on the app's public origin, under path routing:
    // the not-found page has none. Under hash routing every page is the one
    // document the build wrote, and keeps its canonical address.
    // The record's own query keys ride along (5.3; canonicalQueryKeys), and on
    // the FIRST page of a load a canonical the owner's server wrote stays: only
    // an in-app page change sets it.
    if (doc && router.mode === 'path' && !(firstOfLoad && serverHead.canonical)) {
      const params = new URLSearchParams(router.query())
      const kept = new URLSearchParams()
      for (const k of canonicalQueryKeys(receipt)) {
        const v = params.get(k)
        if (v !== null && v !== '') kept.set(k, v)
      }
      const query = kept.toString()
      applyCanonical(doc, notFoundPage ? undefined : canonicalOf(project.origin, router.toHref(key) + (query ? `?${query}` : '')))
    }
    // Out of the index as its built document is: a receipt's `noindex: true`, and the not-found page.
    if (doc) applyNoindex(doc, notFoundPage || receipt.noindex === true)

    // Token-backed entity facade (only with a live session and declared
    // entity bindings) — otherwise omitted so embed's offline stubs apply.
    /**
     * A CONNECTION THAT NEEDS NO IDENTITY MUST NOT WAIT FOR ONE.
     *
     * Not only `bridge && session` — a PKCE bridge AND a live sign-in. That is
     * right for an API that cannot answer without a delegated token,
     * but wrong for a public API, and a public API is what a plain REST
     * connection usually is: that app has no door, so it has no bridge, and
     * would have no data path at all.
     *
     * `auth.type === 'none'` is the engine's own declaration, not an inference.
     */
    const openData = needsNoIdentity(engineManifest)
    // A visitor signed in through the app's own door is a live session too.
    const signedIn = Boolean((bridge && session) || appSession)
    const declaredConnections = withDeclaredEngines(connections, engineManifest)
    const entityFacade =
      signedIn || openData
        ? await buildEntityFacade(
            extractEntityTypes(receipt),
            // The declaration the assembler put in the engine manifest, carried
            // onto the connection the facade actually reads. Both documents are
            // in hand exactly here and nowhere else.
            declaredConnections,
            connectionToken,
            connectorCache,
            // The registry, so a BUNDLED engine is served by the thing that
            // loaded it. Without this the facade can only serve declarations.
            connectionsValue?.engines ?? null
          )
        : undefined
    // The connections no source reads (a `download` acts through one) get their engines too.
    if (signedIn || openData) buildDeclaredEngines(declaredConnections, connectorCache, connectionToken)
    // What was just built for the DECLARED engines, the registry must
    // know too — the renderer asks the registry, not the facade, and answers
    // a source's fallback for any connection the registry calls unregistered.
    if (signedIn || openData) mirrorDeclaredEngines(connectionsValue?.engines, connectorCache)

    // EVERY BLOCK MODULE THE PAGE NAMES, AT ONCE, while the previous page is
    // still on screen. Drawn before they are in, a page arrived in one wave
    // per nesting level and shifted under the visitor at each (embed
    // load-blocks.ts); drawn after, it is one commit.
    // The page as this visitor sees it (first-frame.ts): its blocks, the
    // address's seed, the links in its capabilities' config. capabilities
    // MUST travel: DataBound derives its dataSources from them.
    const surface = ownSurface(pageSurfaceOf(receipt, key, params, pageContext()))
    // The first frame's shared rules, put back while the modules load (only
    // the first page drawn can have a frame to hydrate).
    const sharedFilled = staticTaken
      ? Promise.resolve(true)
      : fillSharedStyles(container, doc ?? document, (href) => fetchSharedStyles(href))
    await Promise.all([registry.prepare(surface.blocks, fabric), appearanceStep])
    const filledBefore = await sharedFilled
    if (seq !== routeSeq) return
    // The page the document shows: a page with a theme of its own has its
    // ground under `:root[data-pw-page]` in the theme stylesheet (the shell's
    // page-hints script set it before the first paint).
    ;(doc ? doc.documentElement : container).setAttribute(PAGE_ATTR, key)

    // The build's first frame of this page, when the shell holds it: hydrated,
    // not drawn again.
    // A frame whose shared rules could not be had is not the build's markup:
    // drawn anew rather than hydrated.
    const taken = staticRootFor(key)
    // A frame the first-paint script fetched may have come after the rules were
    // put back above: its own are put back now (nothing to do when it was there).
    const frameWhole = filledBefore && (!taken || (await fillSharedStyles(taken, doc ?? document, (href) => fetchSharedStyles(href))))
    if (seq !== routeSeq) return
    const staticRoot = frameWhole ? taken : null
    // Which page this is, with its address seed (see `pageKey` below).
    const pageKey = `${key}?${JSON.stringify(queryStateSeed(receipt, params))}`
    // From one page in the layout to another: the same mount, so the layout's
    // blocks stay mounted and only the slot's content changes. Not from one
    // record of a page to another (`/product?id=a` → `?id=b`): the page's
    // blocks have the same ids, so a kept mount would keep each one's own
    // state too — a stepper still showing the last product's quantity, a field
    // still holding what was typed. Drawn anew, every block starts from the seeds.
    const anotherRecord = typeof current?.options['pageKey'] === 'string' && current.options['pageKey'] !== pageKey && (current.options['pageKey'] as string).startsWith(`${key}?`)
    // Nor for another person: the rows on screen, and the answers on their way, are the last one's.
    const person = personNow()
    const kept = !staticRoot && !anotherRecord && current?.person === person && inLayout.has(receipt) ? await keptLayoutMount() : null
    if (seq !== routeSeq) return
    if (!staticRoot && !kept) {
      // The page being left is taken down, not just wiped from the document: its blocks' effects and listeners end with it.
      releaseSurface()
      dropStaticLayout()
      container.replaceChildren()
      const mount = document.createElement('div')
      mount.id = 'pw-root'
      container.appendChild(mount)
    }
    const renderOptions: Record<string, unknown> = {
      mode: 'fat',
      blocks: blockManifest,
      // Which page this is: another page in a kept mount starts its own state afresh.
      // The address seed is part of it: `/product?id=b` after `/product?id=a` is
      // another record, so the state the visitor left on the first (a chosen size,
      // a quantity) does not carry to the second. A query key the page does not
      // read never reaches here (the route handler stops it), and a query the page
      // writes itself (`writeQuery`) is not a move.
      pageKey,
      // The appearance, the loading strategy (paint first, fill in after),
      // the link writer, the app's locale and words: the options the first
      // frame is drawn with, the same in the build (first-frame.ts).
      ...firstFrameOptions({ project: projectNow(), appearanceRef, receipt, entry, toHref, pageKey: key }),
      // The app's languages and this page in each (envelope §2.3).
      ...(localeDeclaration ? { locales: localeDeclaration.locales, alternates: alternatesOf(key, notFoundPage) } : {}),
      // And a page the visitor has already seen shows yesterday's rows
      // while today's load, so going back and forth costs nothing visible.
      dataCache: dataCache.as(person),
      consent,
      colorScheme,
      // A `navigate` action is followed as a link to its address would be
      // (router.follow): `location.assign('#rsvp')` replaced the hash route.
      onNavigateAction: (url: string) => router.follow(url),
      onTitle: (resolved: string | undefined) => {
        if (!onScreen(seq)) return
        const next = composeTitle(project.title, resolved, titleOptions)
        if (next) setTitle(next)
      },
      onDescription: (resolved: string | undefined) => {
        if (!onScreen(seq)) return
        if (doc && !(firstOfLoad && serverHead.description)) applyDescription(doc, resolved ?? descriptionTemplate, project.description)
      },
      // The page's address: its `urlState` and a split shell's selection live
      // in the route's query, and a record source that finds nothing reports
      // here (runtime render/address.ts).
      address,
      // The pages' `sessionState` keys are kept in this tab (runtime
      // render/session-state.ts). Named apart: `session` here is the sign-in.
      session: visitorSession,
      ...(entityFacade ? { entityFacade } : {}),
      // WHO IS SIGNED IN (`{{__auth.*}}`, `{{me.*}}`) and where every
      // `auth:*` action a block fires goes — the shell's account control, a
      // chip, a button, a form (see account-controller.ts).
      identity: authHost(),
      /**
       * WHO THE DATA REQUEST IS FROM.
       *
       * The gate lifting is only half of signing in. Every source that reads
       * the app's own records is a plain `fetch` to the host's record API
       * — and that door refuses an anonymous caller the moment the app
       * declares sign-in: login returns 200, the wall comes down, and the
       * very next request would come back `401 SIGN_IN_REQUIRED`.
       *
       * The runtime resolves a source's `authProviderRef` into an
       * `Authorization: Bearer` header, and the host API accepts a bearer
       * token; this answers that ref.
       *
       * READ AT REQUEST TIME, not captured. `appSession` is reassigned when
       * the visitor signs in or out, so a closure over the CURRENT value
       * would freeze whichever state the app happened to render in — the
       * first fetch after a sign-in would still be anonymous.
       */
      dataServiceConfig,
      // Connector/provider engine registry + connections for
      // the engine-bridge panels. embed's fat render threads it to
      // DataBoundSurfaceRenderer, which exposes it via SurfaceConnectionsContext.
      ...(connectionsValue ? { connections: connectionsValue } : {}),
      ...(capabilityScope ? { capabilityScope } : {}),
    }
    let rendered: unknown
    if (staticRoot) rendered = hydrateFirstFrame(staticRoot, receipt, key, surface, renderOptions)
    else if (kept) {
      // The first frame's stylesheet laid out the page drawn before.
      dropStaticLayout()
      kept.update({ ...renderOptions, surface })
      rendered = kept
    } else rendered = fabric.render(rootElement(), { surface }, renderOptions)
    current = { seq, surface, options: renderOptions, handle: rendered, layout: inLayout.has(receipt), person, live: !staticRoot }
    container.removeAttribute(NAVIGATING_ATTR)
    if (preview && !notFoundPage) {
      // Kept, not discarded: the bridge re-renders through this handle.
      const surfaceId = receiptSurfaceId(receipt)
      preview.rendered({
        seq,
        key,
        ...(surfaceId ? { surfaceId } : {}),
        surface,
        options: renderOptions,
        handle: rendered,
      })
    } else {
      if (notFoundPage) preview?.cleared()
      void rendered
    }
    // THE VISITOR'S LANGUAGE, offered once, after the first page is drawn
    // (and hydrated): never in the first frame (envelope §2.3).
    // Only for an app that writes the suggestion, and only once the browser is
    // idle: no other locale's words are fetched before.
    if (doc && localeDeclaration && !suggested && drawnLocale !== undefined && typeof words?.['locale.suggestion'] === 'string' && words['locale.suggestion'] !== '') {
      suggested = true
      const drawn = drawnLocale
      const shownKey = key
      const whenIdle = (run: () => void): void => {
        const idle = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback
        if (typeof idle === 'function') idle(run, { timeout: 5000 })
        else setTimeout(run, 2000)
      }
      whenIdle(() => {
        void mountLocaleSuggestion({
          appId,
          drawn,
          locales: localeDeclaration.locales,
          languages: typeof navigator !== 'undefined' ? navigator.languages ?? [] : [],
          storage: (() => {
            try {
              return window.localStorage
            } catch {
              return undefined
            }
          })(),
          doc: doc ?? document,
          hrefOf: (lang) => router.hrefIn(lang, router.current() ?? entry) + (router.current() === null ? '' : addressTail()),
          wordsOf: (lang) => wordsOf(lang, shownKey),
        })
      })
    }
    // Where the address says — the top for a plain page, the anchored element
    // when it names one. An unconditional scrollTo(0,0) here is what undid an
    // in-page link even once the router resolved it.
    router.applyScroll()
    // Arrived by navigation: focus to the new page, its title said.
    firstDraw = false
    arrived(seq)
  }

  /**
   * HYDRATES the build's first frame of the page, then brings it to this
   * visit. The hydrating render gets exactly the build's inputs — nobody
   * signed in, nothing read from the address, no cached rows, the phone
   * breakpoint, the first frame's locale — so React adopts the HTML node for
   * node; the visit's own (the signed-in visitor, the data cache, the
   * visitor's formats) arrive right after, as an update of the same tree,
   * the way a sign-in would.
   *
   * ADDRESS NOT PASSED TO THE HYDRATING RENDER. The first frame was built
   * without any address seed (`?id=` or other query keys), so the hydrating
   * render must start with the same state the build used: nothing read from
   * the address. If the live `address` were passed here, the runtime's
   * `useNotFoundReport` would see the record source as idle (empty key,
   * state not yet seeded) and immediately call `address.notFound()` —
   * replacing the page before the address seed has a chance to arrive. The
   * address (and the URL-seeded `initialState`) arrive in the update that
   * fires inside `onHydrated`, after React has adopted the painted tree.
   */
  function hydrateFirstFrame(
    root: HTMLElement,
    receipt: SurfaceReceipt,
    key: string,
    surface: ReturnType<typeof pageSurfaceOf>,
    options: Record<string, unknown>
  ): Promise<unknown> {
    const fabric = window.PWFabric as NonNullable<Window['PWFabric']>
    const firstDoor = firstFrameDoorOf(project)
    // The first frame is the same for every visitor: no address, no session —
    // the session's seed arrives in the update after it, like the address's.
    const { session: _session, ...firstContext } = pageContext(FIRST_FRAME_USER)
    const first = ownSurface(pageSurfaceOf(receipt, key, new URLSearchParams(), { ...firstContext, door: firstDoor.door, accountUnknown: FIRST_FRAME_SESSION_UNKNOWN }))
    const identity = authHost()
    // Strip `address` and `dataCache` from the hydrating render: the former would
    // trigger a premature not-found report (see block comment above); the latter
    // is the session cache, which carries yesterday's rows — the hydrating render
    // must match the HTML the build wrote.
    const { dataCache: _cache, address: _addr, ...rest } = options
    // THE FRAME'S CLOCK (none: FIRST_FRAME_CLOCK) while it is hydrated, so
    // what reads `today()` matches its HTML; the update after hydration,
    // without it, brings the visitor's day.
    ;(rest as Record<string, unknown>)['clock'] = FIRST_FRAME_CLOCK
    // The build wrote each locale's address alone; the query and the fragment come with the update.
    if (rest['alternates'] !== undefined) rest['alternates'] = alternatesOf(key, key === project.notFoundSurfaceId, '')
    const handle: Promise<unknown> = Promise.resolve(
      fabric.render(root, { surface: first }, {
        ...rest,
        identity: { ...identity, state: firstFrameAuthState(firstDoor) },
        viewport: STATIC_VIEWPORT,
        locale: firstFrameLocale(projectNow()),
        hydrate: true,
        // THE ADDRESS FIRST, THEN THE DATA (data-protocol §1.1). This render
        // knows no address and no session, so it asks for nothing: the update
        // below seeds both and the page's one data pass reads them. Asked here,
        // a list filtered by `?id=` was fetched for an empty id and then again,
        // and a record source got its 404 first.
        holdData: true,
        // After the hydrating commit (an update before it would make React
        // drop the HTML and draw the page again).
        onHydrated: () => {
          void handle.then((h) => {
            const update = (h as { update?: (o: Record<string, unknown>) => void } | null)?.update
            if (current?.handle !== handle || typeof update !== 'function') return
            if (current?.handle === handle) current.live = true
            // What the page's options are by now (an address moved meanwhile).
            update({ ...options, ...current?.options, surface })
            // The update draws the page at the window's own breakpoint; once
            // it is on screen the first frame's stylesheet says nothing the
            // inline styles do not (two frames: the commit, then its paint).
            requestAnimationFrame(() => requestAnimationFrame(dropStaticLayout))
          })
        },
      })
    )
    return handle
  }

  if (page?.previewBridge) {
    preview = startPreviewSession(page.previewBridge, {
      win: window as unknown as Parameters<typeof startPreviewSession>[1]['win'],
      crypto: globalThis.crypto,
      isCurrent: (page: PreviewPage) => onScreen(page.seq) && router.current() === page.key,
      // The same pipeline a fetched receipt goes through, and the same query
      // seeding — the pushed page behaves like the built one would.
      prepare: (pushed: PreviewSurface) => {
        const key = router.current() ?? entry
        const receipt = assembledPage(layoutNow, withOwnRecords(pushed as unknown as SurfaceReceipt), key, false)
        const seeded = seedStateFromQuery(receipt, new URLSearchParams(router.query()))
        return {
          blocks: pageBlocks(receipt.blocks, key),
          ...(pushed.appearance !== undefined ? { appearance: pushed.appearance } : {}),
          capabilities: rewriteHrefs(seeded.capabilities ?? [], entry, toHref, key),
        }
      },
      // THE TOKEN PATH. The pushed theme is resolved exactly as
      // `pwpack/appearance.json` is on load, and handed to the renderer as the
      // appearance ref — never written into the page as CSS.
      applyTheme: (theme: Record<string, unknown>) => {
        const ref = projectAppearanceRef(theme)
        if (!ref) return undefined
        wear(ref)
        return ref
      },
      remount: (surface, renderOptions) => {
        const fabric = window.PWFabric
        if (!fabric) return undefined
        return fabric.render(rootElement(), { surface }, renderOptions)
      },
    })
  }

  // WARM A PAGE BEFORE IT IS ASKED FOR: its receipt, its words and its block modules (never its data). Once per page and language.
  const warmed = new Set<string>()
  function warmPage(key: string): void {
    const lang = router.locale()
    const id = `${lang ?? ''}\u0000${key}`
    if (warmed.has(id)) return
    const file = (lang !== undefined ? project.localeReceiptFiles?.[lang]?.[key] : undefined) ?? receiptFiles[key]
    if (!file) return
    warmed.add(id)
    void (async () => {
      try {
        const read = fetchReceipt(file)
        warmedReads.set(file, read)
        read.catch(() => {
          if (warmedReads.get(file) === read) warmedReads.delete(file)
        })
        const [receipt] = await Promise.all([read, appLayout(), localeDeclaration && lang !== undefined ? wordsOf(lang, key) : undefined])
        registry.warm(receipt.blocks)
      } catch {
        warmed.delete(id)
      }
    })()
  }
  // On intent (pointer over, keyboard focus, touch) an in-app link warms its page.
  if (router.keyOf) {
    const intent = (ev: Event): void => {
      const a = (ev.target as Element | null)?.closest?.('a[href]')
      if (!a || !container.contains(a)) return
      const key = router.keyOf?.(a.getAttribute('href') as string)
      if (key && key !== router.current()) warmPage(key)
    }
    container.addEventListener('pointerover', intent, { passive: true })
    container.addEventListener('focusin', intent)
    container.addEventListener('touchstart', intent, { passive: true })
    cleanups.add(() => {
      container.removeEventListener('pointerover', intent)
      container.removeEventListener('focusin', intent)
      container.removeEventListener('touchstart', intent)
    })
  }

  router.start((change) => {
    // The visitor went elsewhere: the sign-in screen they asked for is not
    // where they are going.
    if (!change?.queryOnly) {
      signInMode = null
      setOff = true
    }
    redraw(change, true)
    if (typeof opts.address !== 'function') opts.onNavigate?.(opts.address.read())
  })

  if (bridge) {
    let person = issuersPerson()
    const unsubscribe = bridge.subscribe(() => {
      const now = issuersPerson()
      // Still the same person, or nobody: a renewal, or a word about the issuer. The page reads it in place and keeps what is typed.
      if (now === person) {
        refreshAuth().catch(() => undefined) // a page that cannot be drawn is the route's to report
        return
      }
      // The session is over, from this page or from outside it (another tab, the issuer): the rows read as that person
      // go, and what is drawn of them, now and not when the next page is ready.
      if (person !== '') {
        personLeft()
        // The wall went up in this same change, before the page was cleared, and went with it: put it back.
        if (!ownSignIn && isGated(project, bridge, Boolean(appSession))) {
          unmountGate()
          unmountGate = mountGate()
        }
      } else readAnew() // what was read as nobody
      person = now
      redraw() // re-run the current route under the new login state
    })
    cleanups.add(unsubscribe)
  }

  // The pill is the FALLBACK for apps whose shell declares no account slot.
  // It serves both doors, so it is mounted whether or not a bridge exists;
  // without a bridge and without a session it hides itself. An app with no
  // way in at all gets no pill (and asks for none of its words). Sign-out goes
  // through the one controller every account control shares.
  // Only a page-owning app mounts it (on the body); a hosted app's identity is the host's to show.
  if (page) pill = mountSessionPill({
    bridge,
    door,
    auth,
    getAppSession: () => appSession,
    onSignedOut: () => void account.signOut(),
    onSignOut: () => account.signOut(),
    // The pill is the fallback for an app that draws no way in of its own: no
    // account control in its shell and no sign-in screen.
    accountSlot: Boolean(navigation?.account) || Boolean(ownSignIn),
    themeVars,
    messages: say,
  })

  const unregister = registerHost({ id: instanceId, services: opts.services ?? {}, appFiles: appFilesIo, session: bridge ?? undefined })
  if (opts.interaction) {
    interaction = createInteractionController(instanceId, opts.interaction, () => ({
      page: shown?.key ?? null,
      available: !unmounted && !interactionPending && current !== null && onScreen(current.seq) &&
        shown !== null && (router.isCurrent?.(shown.key) ?? (shown.key === router.current())) &&
        !isGated(project, bridge, Boolean(appSession)) && signInMode === null,
    }))
    if (opts.interaction.allowBlock) {
      publications = bindSurface(container, interaction, opts.interaction.allowBlock)
      cleanups.add(publications.close)
    }
    const allowed = [...new Set(opts.interaction.pages ?? [])].filter(key => pages.includes(key))
    if (allowed.length) interaction.register({
      id: 'navigate_page', description: 'Navigate to an allowed page of this app', effect: 'ui',
      inputSchema: {
        type: 'object',
        properties: {
          page: { type: 'string', enum: allowed },
          query: { type: 'string', description: 'Optional query for the page: key=value pairs joined by & (percent-encoded, at most 256 characters), e.g. id=12' },
        },
        required: ['page'], additionalProperties: false,
      },
    }, (input, _signal, commit) => {
      // The navigation itself changes the page, which ends the call's scope:
      // run it on commit, after the result is taken, so a navigation that
      // happened is reported as done and not as an unknown outcome.
      const page = String(input['page'])
      const query = typeof input['query'] === 'string' && input['query'] !== '' ? input['query'] : undefined
      const go = (): void => {
        router.follow(router.toHref(page) + (query !== undefined ? `?${query}` : ''))
      }
      if (commit) commit(go)
      else go()
      return query !== undefined ? { page, query } : { page }
    }, { accept: (input) => input['query'] === undefined || isPageQuery(input['query']) })
  }
  const instance: AppInstance = {
    id: instanceId,
    ...(interaction ? { interaction: { subscribe: interaction.subscribe, observe: interaction.observe, invoke: interaction.invoke }, registerInteraction: interaction.register } : {}),
    unmount() {
      if (unmounted) return
      unmounted = true
      routeSeq += 1_000_000 // a page still on its way is dropped
      interaction?.dispose()
      const cleanupFailures = cleanups.close()
      if (cleanupFailures.length) console.warn('[pwapp] one or more registered cleanups failed')
      router.stop?.()
      unmountGate()
      closeOnDemandGate?.()
      releaseSurface()
      if (typeof opts.address !== 'function') opts.address.dispose?.()
      container.replaceChildren()
      container.removeAttribute(APP_ATTR)
      unregister()
    },
  }
  try {
    await capabilitiesLoaded
    await route()
    consent.start()
    return instance
  } catch (err) {
    instance.unmount()
    opts.onError?.(err)
    throw err
  }
}

/** The links of a page that runs on its own: sibling apps are at the base addresses `navigation.json` `apps` lists; an unknown app stays inert. */
function standaloneAppLinks(apps: Readonly<Record<string, string>> | undefined): AppLinks | undefined {
  if (!apps || Object.keys(apps).length === 0) return undefined
  return {
    href: (id, address) => {
      const base = apps[id]
      return base === undefined ? `app:${id}${address === '/' ? '' : address}` : base.replace(/\/+$/, '') + (address === '/' ? '/' : address)
    },
    resolve: () => null,
    go: () => undefined,
  }
}
