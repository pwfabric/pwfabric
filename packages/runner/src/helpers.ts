/**
 * Pure helpers — router-independent envelope logic, faithfully ported from
 * the proven demo runner (runner.js) and generalized to any `toHref`
 * (hash OR path router).
 *
 * All exported functions are pure (no DOM, no fetch) so they unit-test in a
 * node environment.
 *
 * @module @pwfabric/runner/helpers
 */

// The runtime's own link rule, BUNDLED into runner.js (the subpath is not an
// import-map specifier): the runner must load before the renderer does, so it
// imports nothing the renderer seeds (see run-app.ts, loadRenderer).
import { isExpressionLink, isHrefKey, isLinkMember, isMediaLink, linkPageIsExpression, linkPathEnd, mediaLinkOf } from '@pwfabric/runtime/render/links'
import type { PwappFooterLink, PwappNavigation, PwappProject, SurfaceBlockNode, SurfaceReceipt } from './types.js'

/** Builds a page href for the active router ('#/x' in hash mode, '<base>/x' in path mode). */
export type ToHref = ((key: string) => string) & {
  /** A link to a page of ANOTHER app (`app:<appId>/<page>`): the host's address for it. Absent: such a link stays as written. */
  readonly app?: (appId: string, address: string) => string
  /** Whether `key` is one of the app's pages (fileLinkOf). Absent: every root-relative link is a page. */
  readonly isPage?: (key: string) => boolean
  /** A file the app's server answers (`/feed.xml`), with the app's base in front. */
  readonly file?: (path: string) => string
}

/**
 * `'/a/b/'` → `'/a/b'` ; `'/'` and `''` → `''`. The base may be read off the
 * visitor's address, and links are written after it: `//host` in front would
 * make each a link to another site, so leading slashes are one.
 */
export function trimBase(path: string): string {
  return path.replace(/\/+$/, '').replace(/^\/+/, '/')
}

/**
 * A ToHref that tells the app's pages from FILES its server answers (5.3):
 * a root-relative path that names no page and whose last segment has a file
 * extension (`/feed.xml`, `/calendar.ics`) is written as given — no route, no
 * trailing slash, the base in front — and opens with a document load. A path
 * that names a page stays a page, dot and all.
 */
export function withFileLinks(toHref: ToHref, pages: readonly string[], base: string): ToHref {
  const known = new Set(pages)
  const root = trimBase(base)
  return Object.assign((key: string) => toHref(key), toHref, { isPage: (key: string) => known.has(key), file: (path: string) => `${root}${path}` })
}

/** The file a root-relative link names (see withFileLinks), else undefined: its path has an extension and names no page. */
export function fileLinkOf(href: string, toHref: ToHref): string | undefined {
  if (!toHref.isPage || !toHref.file || !href.startsWith('/') || href.startsWith('//') || href.includes('{{')) return undefined
  const cut = href.search(/[?#]/)
  const path = cut === -1 ? href : href.slice(0, cut)
  const last = path.split('/').pop() ?? ''
  if (!/\.[A-Za-z0-9]{1,8}$/.test(last)) return undefined
  const key = pageKeyOf(path)
  if (key !== null && toHref.isPage(key)) return undefined
  return toHref.file(href)
}

/** `app:<appId>/<page>?query#fragment`: a link to a page of a sibling app. The address part starts with `/` (or is empty = that app's entry). */
export const APP_LINK = /^app:([a-z0-9][a-z0-9-]*)(\/.*)?$/

// ============================================================
// PAGE KEYS
// ============================================================

/** `'/x/' | '/x' | 'x/'` → `'x'` ; `'/' | ''` → `null` (entry). */
export function pageKeyOf(href: string): string | null {
  const trimmed = String(href).replace(/^\/+|\/+$/g, '')
  return trimmed === '' ? null : trimmed
}

// ============================================================
// HREF REWRITING
// ============================================================

/**
 * Rewrites every internal `href` string prop in the tree to the active
 * router's href form. A href is internal when it is not absolute-scheme
 * (`https:`, `mailto:` …) and not a fragment (`#`, `#section` — those are the
 * document's anchors, left alone in both router modes).
 *
 * EVERY internal href is rewritten, including one naming a page the app does
 * not have. The router is the single authority on what resolves; a href it
 * cannot resolve lands on the not-found page INSIDE the app. Passing unknown
 * hrefs through untouched — the old behaviour — meant a wrong link left the
 * app entirely: in path mode it triggered a full document load that the SPA
 * fallback answered with the shell (rendering the entry page, the defect this
 * arc exists for), and in hash mode it walked off the app's origin root.
 *
 * The envelope's contract makes this safe: `href` addresses an app page, or
 * — `pwpack/media/<file>` — one of the app's own media files, which stays a
 * file link (receipt §2.1).
 *
 * Returns a NEW tree (non-mutating) — safe to run on the raw fetched receipt.
 */
/**
 * Which prop keys carry a link — the runtime's rule (render/links.ts), so the
 * renderer rewriting a link at render time and this rewriter agree. A role-named
 * link (a navbar's `ctaHref`) is rewritten too, or a navbar "Contact" button
 * would walk off the app to `<origin>/contact`.
 */
export { isHrefKey }

/**
 * A root-relative href that names one of this app's pages — `/session/`,
 * `/people` — arriving at click time from somewhere the rewriter never saw:
 * a data row's `href` rendered by a repeater, a value composed at runtime.
 * Returns the page key when the href is such a link, null for anything else
 * (absolute, fragment-only, nested paths, unknown pages), so the browser keeps
 * those. Query string and fragment are ignored: the page is the address.
 */
export function strayPageKeyOf(href: string, pages: readonly string[]): string | null {
  if (!href.startsWith('/') || href.startsWith('//')) return null
  const key = pageKeyOf(href.replace(/[?#].*$/, ''))
  return key !== null && pages.includes(key) ? key : null
}

/**
 * Links that are not `…Href` props go to a page all the same: a form
 * binding's `successRedirect` and a `navigate` action's `url` (in a block's
 * `action` or a behavior) — `isLinkMember`. The runtime follows them with
 * `location.assign`, so left as written `/thanks` walked off a hash-routed app
 * to `<origin>/thanks`.
 *
 * A link whose PAGE is an expression (`{{item.url}}`) is left as written: which
 * page it names is known only when the data is, and keyed as written it became
 * `#/{{item.url}}` — `#//session?id=4` once resolved, a page nobody has. The
 * renderer rewrites it when its value is known, through the `linkHref` render
 * option (`linkHrefFor`). A literal page with expressions after it
 * (`/session?id={{item.id}}`) is rewritten here.
 */
export function rewriteHrefs<T>(node: T, entry: string, toHref: ToHref, pageKey?: string): T {
  if (Array.isArray(node)) {
    return node.map((n) => rewriteHrefs(n, entry, toHref, pageKey)) as unknown as T
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      // `//host/x` is a PROTOCOL-RELATIVE EXTERNAL address, not an in-app route.
      // `strayPageKeyOf` excludes it too (`href.startsWith('//')`); otherwise
      // `//cdn.example.com/x` would be reduced to a page key, turned into an
      // in-app route, and the external link would land on not-found.
      if (isLinkMember(k, node as Record<string, unknown>) && typeof v === 'string' && isMediaLink(v)) {
        // A link to the app's own media (`pwpack/media/report.pdf`) is a FILE.
        // Rewritten like a page it became `#/pwpack/media/report.pdf`, a page
        // nobody has; it stays a path relative to the shell's base, where the
        // media is served in both router modes.
        out[k] = mediaLinkOf(v)
      } else if (isLinkMember(k, node as Record<string, unknown>) && typeof v === 'string' && APP_LINK.test(v)) {
        // A LINK TO A SIBLING APP: the host says where that app lives (the hub: /<appId>/<page>; a standalone page: navigation.apps).
        const m = APP_LINK.exec(v) as RegExpExecArray
        out[k] = toHref.app ? toHref.app(m[1] as string, m[2] || '/') : v
      } else if (isLinkMember(k, node as Record<string, unknown>) && typeof v === 'string' && fileLinkOf(v, toHref) !== undefined) {
        // A FILE THE APP'S SERVER ANSWERS (`/feed.xml`): written as given, the base in front (withFileLinks).
        out[k] = fileLinkOf(v, toHref)
      } else if (v === '' && (k === 'activeHref' || isLinkMember(k, node as Record<string, unknown>))) {
        // AN EMPTY LINK GOES NOWHERE (envelope §3). `href: ""` is a button
        // with no link; read as "the entry page" (`pageKeyOf('')`), every
        // empty link became a link home. The entry is written `/`. An empty
        // `activeHref` likewise marks no nav item: a not-found page's
        // `activeHref: ""` marked the entry's item as the page shown.
        out[k] = ''
      } else if (pageKey !== undefined && k !== 'activeHref' && isLinkMember(k, node as Record<string, unknown>) && typeof v === 'string' && v.startsWith('#') && !v.startsWith('#/')) {
        // A FRAGMENT-ONLY LINK names a place in the page it is on (envelope
        // §3): written as that page's address with the fragment, so the link
        // the DOM holds works opened in a new tab or copied, not only clicked.
        out[k] = toHref(pageKey) + v
      } else if (isLinkMember(k, node as Record<string, unknown>) && typeof v === 'string' && !/^[a-z][a-z0-9+.-]*:/i.test(v) && !v.startsWith('#') && !v.startsWith('//') && !isExpressionLink(v) && !linkPageIsExpression(v)) {
        // THE PAGE IS THE ADDRESS; the query and fragment ride along. Keying
        // the whole href would make `/api-reference#authentication` into the
        // page key `api-reference#authentication`, which names no page — so in
        // hash mode every in-page link would render the not-found page.
        // `strayPageKeyOf` below splits them the same way.
        //
        // The query rides along in BOTH modes: `/product?id={{item.id}}`
        // becomes `<base>/product?id=…` in path mode and `#/product?id=…` in
        // hash mode, where the router reads it back.
        // The query starts at a `?` outside `{{…}}` (linkPathEnd): a `?` in an expression is the expression's.
        const end = linkPathEnd(v)
        out[k] = toHref(pageKeyOf(v.slice(0, end)) ?? entry) + v.slice(end)
      } else {
        out[k] = rewriteHrefs(v, entry, toHref, pageKey)
      }
    }
    return out as T
  }
  return node
}

/**
 * The `linkHref` render option: a link resolved at render time, written for
 * the active router by the same rule as every other link.
 */
export function linkHrefFor(entry: string, toHref: ToHref, pageKey?: string): (href: string) => string {
  return (href) => rewriteHrefs({ href }, entry, toHref, pageKey).href
}

// ============================================================
// MONTAJ (navbar assembly)
// ============================================================

/**
 * The generated envelope leaves navbar `props.links` EMPTY — the
 * runner fills them from `navigation.json` (`navigation.navbar.links`,
 * rewritten for the active router). Navbars that already carry links are
 * left exactly as authored. Mutates and returns `blocks` (call it on the
 * already-cloned output of `rewriteHrefs`).
 */
export function assembleNav(
  blocks: SurfaceBlockNode[],
  navigation: PwappNavigation | null | undefined,
  entry: string,
  toHref: ToHref
): SurfaceBlockNode[] {
  const navLinks = rewriteHrefs(navigation?.navbar?.links ?? [], entry, toHref)
  const walk = (node: SurfaceBlockNode | SurfaceBlockNode[] | undefined): void => {
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    if (node && typeof node === 'object') {
      // A navbar WITHOUT `props` is filled too. A node may carry no `props` key
      // at all (`{id, type}` is valid), and a truthiness gate would skip it
      // silently: the navigation stays empty, nothing crashes, nobody notices.
      // Generators do write nodes without props.
      if (node.type === 'navbar') {
        node.props ??= {}
        if (!((node.props.links as unknown[] | undefined) ?? []).length) node.props.links = navLinks
        // THE WORDMARK IS THE WAY HOME. The navbar block has carried `logoHref`
        // and renders the brand as a link whenever it is set — without this the
        // site name would be inert on every page. It belongs here and not in
        // the receipt for the same reason the links do: which page is entry, and
        // what an href looks like in the active router, are facts the surface
        // cannot know. An authored value wins; this only fills a hole.
        if (!node.props.logoHref) node.props.logoHref = toHref(entry)
      }
      if (node.children) walk(node.children)
    }
  }
  walk(blocks)
  return blocks
}

// ============================================================
// MONTAJ (footer band)
// ============================================================

/** Id of the band the runner draws — also what makes the assembly idempotent. */
export const FOOTER_BAND_ID = 'pwapp-footer'

function findBlock(node: SurfaceBlockNode | SurfaceBlockNode[] | undefined, test: (n: SurfaceBlockNode) => boolean): SurfaceBlockNode | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findBlock(n, test)
      if (hit) return hit
    }
    return null
  }
  if (!node || typeof node !== 'object') return null
  if (test(node)) return node
  return findBlock(node.children, test)
}

/** The words a block id uses to say it is a footer (the packs' and generators'). */
const FOOTER_ID_WORDS = new Set(['footer', 'foot'])

function idWords(id: unknown): string[] {
  if (typeof id !== 'string') return []
  return id
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function holdsLink(node: SurfaceBlockNode): boolean {
  return findBlock(node, (n) => typeof n.props?.href === 'string') !== null
}

/**
 * Does the page already draw a footer of its own?
 *
 * By IDENTITY, not by content. No pack block carries a landmark role and the
 * contracts expose none, so a footer's identity is what the packs and
 * generators name it: a `footer` block, or a block whose id says footer
 * (`footer`, `site-footer`, `menu-foot` …). ONE exception: a
 * shell's own copyright strip — a `*-foot` child of the top-level shell, the
 * `{{FOOTER}}` slot of shell-topbar-flow — is not a footer band while it holds
 * no link. That strip is exactly where an undrawn declaration left a page with
 * nothing.
 */
function pageHasOwnFooter(blocks: SurfaceBlockNode[], shell: SurfaceBlockNode | undefined): boolean {
  const isFooter = (n: SurfaceBlockNode): boolean =>
    n.type === 'footer' || idWords(n.id).some((w) => FOOTER_ID_WORDS.has(w))
  const isCopyrightStrip = (n: SurfaceBlockNode): boolean => {
    const words = idWords(n.id)
    return (
      shell !== undefined &&
      (shell.children ?? []).includes(n) &&
      n.type !== 'footer' &&
      words.includes('foot') &&
      !words.includes('footer') &&
      !holdsLink(n)
    )
  }
  const walk = (nodes: readonly SurfaceBlockNode[] | undefined): boolean => {
    for (const n of nodes ?? []) {
      if (!n || typeof n !== 'object') continue
      // The strip and what it holds (`*-foot-div`, `*-foot-c`) are the shell's slot.
      if (isCopyrightStrip(n)) continue
      if (isFooter(n) || walk(n.children)) return true
    }
    return false
  }
  return walk(blocks)
}

/**
 * A footer link to another site opens in a new tab, like the `link` block's own
 * `external` rule.
 * An explicit `target` wins.
 */
function opensInNewTab(link: PwappFooterLink): boolean {
  if (link.target) return link.target === '_blank'
  return /^https?:\/\//i.test(link.href) || link.href.startsWith('//')
}

/**
 * `navigation.footer` is drawn as the page's FOOTER BAND.
 *
 * The declaration was accepted, stored and exported, and no runner drew it
 * (an address column and a social column declared, the page
 * ended on an empty copyright strip). The band is the first-party `footer`
 * pattern's composition, built from core blocks only — `section` > `grid` >
 * one `container` column per declared column, each a `heading` and its `link`s
 * (hrefs rewritten for the active router, like the navbar's).
 *
 * Where it goes: inside the top-level block whose children hold the page's
 * navbar (the shell), as its last child — or right before a trailing `section` (the shell's
 * copyright strip), so the columns sit above the copyright line. A page with
 * no navbar gets it as its last top-level block.
 *
 * Not drawn: on a page named in `excludeSurfaces`, when no column has a link,
 * or when the page already draws ANY footer of its own (see
 * `pageHasOwnFooter`) — its links may differ from the declaration, and two
 * footers is worse than the declared one missing. Mutates and returns `blocks`.
 */
export function assembleFooter(
  blocks: SurfaceBlockNode[],
  navigation: PwappNavigation | null | undefined,
  pageKey: string,
  entry: string,
  toHref: ToHref
): SurfaceBlockNode[] {
  const footer = navigation?.footer
  if (!footer || footer.excludeSurfaces?.includes(pageKey)) return blocks
  const columns = (footer.columns ?? [])
    .map((c) => ({
      heading: typeof c.heading === 'string' ? c.heading.trim() : '',
      links: rewriteHrefs(
        (c.links ?? []).filter((l) => typeof l?.label === 'string' && l.label !== '' && typeof l.href === 'string' && l.href !== ''),
        entry,
        toHref
      ),
    }))
    .filter((c) => c.links.length > 0)
  if (columns.length === 0) return blocks
  // The shell: a TOP-LEVEL block whose own children hold the navbar. A navbar
  // nested deeper sits in a header, and the band does not belong in a header.
  const shell = blocks.find((n) => Array.isArray(n?.children) && n.children.some((c) => c?.type === 'navbar'))
  // Our own band is `pwapp-footer` — a footer by the same rule, so this is
  // also what makes the assembly idempotent.
  if (pageHasOwnFooter(blocks, shell)) return blocks

  const band: SurfaceBlockNode = {
    id: FOOTER_BAND_ID,
    type: 'section',
    props: { paddingY: 40, gap: 18 },
    children: [
      {
        id: `${FOOTER_BAND_ID}-cols`,
        type: 'grid',
        props: { columns: Math.min(columns.length, 4), gap: 24 },
        children: columns.map((c, i) => ({
          id: `${FOOTER_BAND_ID}-c${i + 1}`,
          type: 'container',
          props: { direction: 'column', gap: 6, padding: 0 },
          children: [
            ...(c.heading
              ? [{ id: `${FOOTER_BAND_ID}-c${i + 1}t`, type: 'heading', props: { text: c.heading, level: 'h5' } }]
              : []),
            ...c.links.map((l, j) => ({
              id: `${FOOTER_BAND_ID}-c${i + 1}l${j + 1}`,
              type: 'link',
              props: {
                text: l.label,
                href: l.href,
                color: 'var(--pw-color-text-muted)',
                ...(opensInNewTab(l) ? { external: true } : {}),
              },
            })),
          ],
        })),
      },
    ],
  }

  const host = shell?.children ?? blocks
  const last = host[host.length - 1]
  const beforeStrip = host !== blocks && host.length > 1 && last?.type === 'section'
  host.splice(beforeStrip ? host.length - 1 : host.length, 0, band)
  return blocks
}

// ============================================================
// Explicit receipt map required by the 5.0 runner.
export function receiptFilesOf(project: PwappProject): Readonly<Record<string, string>> {
  const map = project.surfaceReceiptFiles
  if (!map || typeof map !== 'object' || Array.isArray(map)) throw Error('Missing surfaceReceiptFiles')
  for (const key of Object.keys(map)) {
    if (!Object.hasOwn(map,key) || typeof map[key] !== 'string' || !map[key]?.trim()) {
      throw Error('Missing surfaceReceiptFiles entry for ' + key)
    }
  }
  return map
}

// DOCUMENT TITLE
// ============================================================

/**
 * THE DOCUMENT TITLE (receipt §1.1), from the page's title (resolved to text)
 * and the app's `title` and `titleTemplate`:
 *  - a page without a title: the app's title (the template is never written
 *    with its `%s` empty);
 *  - a page that says `titleTemplate: false` (`own`): its title as it is;
 *  - the app's template: its `%s` replaced by the page title, `%%` by `%`;
 *  - else `<app title> — <page title>`, or the page title alone when it
 *    already starts with the app title.
 */
export function composeTitle(
  projectTitle: string | undefined,
  receiptTitle: string | undefined,
  options: { readonly template?: string | undefined; readonly own?: boolean } = {}
): string | undefined {
  if (!receiptTitle) return projectTitle
  if (options.own) return receiptTitle
  if (options.template !== undefined) return applyTitleTemplate(options.template, receiptTitle)
  if (!projectTitle) return receiptTitle
  return receiptTitle.startsWith(projectTitle) ? receiptTitle : `${projectTitle} — ${receiptTitle}`
}

/** `template` with its `%s` replaced by `title` and each `%%` by `%`. */
export function applyTitleTemplate(template: string, title: string): string {
  return template.replace(/%%|%s/g, (m) => (m === '%%' ? '%' : title))
}

/**
 * Whether `template` is a title template (receipt §1.1): exactly one `%s`,
 * and no `%` that is not part of `%s` or `%%`.
 */
export function isTitleTemplate(template: unknown): template is string {
  if (typeof template !== 'string') return false
  const rest = template.replace(/%%/g, '')
  return (rest.match(/%s/g) ?? []).length === 1 && !rest.replace('%s', '').includes('%')
}

// ============================================================
// FETCH
// ============================================================

/**
 * Fetch + parse JSON; throws with the URL and status on any non-OK response.
 *
 * `token` carries the app session to the session server, which refuses a
 * receipt without one when the app declares sign-in. A header, not a cookie:
 * the runner fetches receipts with `fetch()` so it can send one, while the
 * browser fetching `<script src>` cannot — which is exactly why the server
 * gates the receipts and leaves the shell and runtime open.
 */
/**
 * The credential a receipt request carries — ONE, in the header its door
 * reads it from.
 *
 * A platform session travels as `x-app-session`; an issuer's door token is an
 * OAuth access token and travels as a bearer, which is what the gateway and
 * the API both accept. When both exist the platform session wins: it is the
 * door this deployment issued and can revoke.
 */
export function doorHeaders(credential: {
  readonly appSession: string | undefined
  readonly doorToken: string | undefined
}): Record<string, string> {
  if (credential.appSession) return { 'x-app-session': credential.appSession }
  if (credential.doorToken) return { authorization: `Bearer ${credential.doorToken}` }
  return {}
}

/**
 * `url` with `v=<version>` appended to its query (`?` or `&`), or `url`
 * unchanged when there is no version. A fragment stays last.
 *
 * WHY. A host that republishes an app serves the new envelope under the same
 * names; with a short cache on them a browser can read the old `project.json`
 * beside the new `auth.json` and draw nothing. A version the host puts on
 * every envelope address makes each publish a distinct set of URLs, so one
 * page load reads one publish.
 */
export function withVersion(url: string, version: string | number | undefined): string {
  if (version === undefined || version === '') return url
  const hashAt = url.indexOf('#')
  const base = hashAt === -1 ? url : url.slice(0, hashAt)
  const hash = hashAt === -1 ? '' : url.slice(hashAt)
  return `${base}${base.includes('?') ? '&' : '?'}v=${encodeURIComponent(String(version))}${hash}`
}

export async function fetchJson<T>(url: string, headers?: Record<string, string> | undefined, cache?: RequestCache): Promise<T> {
  const init: RequestInit = { ...(headers && Object.keys(headers).length > 0 ? { headers } : {}), ...(cache ? { cache } : {}) }
  const res = await fetch(url, Object.keys(init).length > 0 ? init : undefined)
  if (!res.ok) throw new Error(`${url} → ${res.status}`)
  return (await res.json()) as T
}

// ============================================================
// URL STATE — the address seeds page state
// ============================================================

/**
 * Query keys that are never page state, whatever the page reads: the OAuth /
 * IdP redirect vocabulary (a sign-in callback lands on the app with `code`,
 * `state`, `error`, `iss`, `session_state` …) and the runner's own
 * `returnTo` / `auth_error`. Seeding them would let an IdP redirect — or
 * anyone crafting a link — write into state a page trusts.
 */
export const RESERVED_QUERY_KEYS: ReadonlySet<string> = new Set([
  'auth_error',
  'code',
  'state',
  'error',
  'error_description',
  'error_uri',
  'session_state',
  'iss',
  'returnTo',
])

/** A seeded value is cut here — an address is not a place to carry a document. */
export const MAX_SEED_LENGTH = 512

const STATE_READ = /state\.([A-Za-z_][\w-]*)/g
const WHOLE_EXPRESSION = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/
const EXPRESSION = /\{\{([\s\S]+?)\}\}/g

/**
 * In an expression: a quoted text (2), or a read of `state` with its key,
 * after a dot (3) or quoted in brackets (5). Neither: the whole of `state`,
 * or an index (6) that is computed or written with an escape.
 */
const STATE_IN_EXPRESSION =
  /(['"])((?:\\[\s\S]|(?!\1)[^\\])*)\1|(?<![\w$.-])state(?![\w$-])\s*(?:\.\s*([\w$]+(?:-[\w$]+)*)|\[\s*(['"])((?:(?!\4)[^\\])*)\4\s*\]|(\[))?/g

const isCapabilityNamed = (entry: { capability?: string } | undefined, short: string): boolean => {
  const c = typeof entry?.capability === 'string' ? entry.capability.trim() : ''
  return c === short || c === `platform/${short}`
}

function persistenceConfigOf(receipt: SurfaceReceipt): Record<string, unknown> | undefined {
  return receipt.capabilities?.find((c) => isCapabilityNamed(c, 'persistence'))?.config
}

/**
 * Every `state.<key>` the page reads — anywhere in the receipt text. The same
 * scan the authoring data-binding gate uses (`unwrittenStateReads`), so what
 * the gate calls "read" and what the runner lets the address seed agree.
 */
export function stateKeysRead(receipt: SurfaceReceipt): Set<string> {
  const text = JSON.stringify(receipt ?? {})
  return new Set([...text.matchAll(STATE_READ)].map((m) => m[1] as string))
}

/**
 * The scheme/host part of an endpoint: `https://{{…}}` in `https://{{…}}/x`,
 * `{{…}}` in `{{…}}/x`. A `/`, `?` or `#` inside `{{…}}` is the expression's
 * and ends nothing.
 */
function authorityPart(endpoint: string): string {
  const flat = endpoint.replace(EXPRESSION, (m) => 'x'.repeat(m.length))
  return endpoint.slice(0, (/^\s*(?:[a-z][a-z0-9+.-]*:[/\\]*|[/\\]{2,})?[^/\\?#]*/i.exec(flat) as RegExpExecArray)[0].length)
}

/**
 * Adds the state keys `expression` reads to `into`; false when it reads state
 * by a key that is not written in it. A quoted text may be an expression too
 * (`map(rows, 'state.x')`); the bare word `state` in one is only a word.
 */
function addStateReads(expression: string, into: Set<string>, quoted = false): boolean {
  let named = true
  for (const m of expression.matchAll(STATE_IN_EXPRESSION)) {
    const key = m[3] ?? m[5]
    if (m[2] !== undefined) named = addStateReads(m[2], into, true) && named
    else if (key !== undefined) into.add(key)
    else if (!quoted || m[6]) named = false
  }
  return named
}

/** Calls `see` with `node` and everything inside it. */
function eachIn(node: unknown, see: (node: unknown) => void): void {
  see(node)
  if (node && typeof node === 'object') for (const v of Object.values(node)) eachIn(v, see)
}

/** The actions that report how they ended in page state (data-protocol §1.2). */
const REPORTING_ACTIONS: readonly unknown[] = ['write', 'capability', 'download', 'copy', 'share']

/**
 * Keys the page reads that the address must NOT seed (plan decision 3):
 *  - the keys an operation reports its outcome under — a form binding's
 *    statusKeys, an action's statusKeys, loadingKey, errorKey and resultKey:
 *    a success/error banner must not be faked by a link. An action's key the
 *    page itself lists in `urlState` is one it does take from the address;
 *  - keys read in a single-expression REST endpoint (`"{{state.url}}"`, placed
 *    unencoded) or in an endpoint's scheme/host part — encoding does not
 *    protect a host;
 *  - keys such a key is made from, by an `initialState` template, a state
 *    action or the control that writes it. When one is read by a computed
 *    name (`state[state.which]`) any key may be, so none is seeded.
 */
export function unseedableStateKeys(receipt: SurfaceReceipt): Set<string> {
  const out = new Set<string>()
  // A split view's selection key IS seeded: the selection lives in the
  // route's query and is page state (`state.<selectionKey>`), so the address
  // that names it is the one source of it (runtime render/shell-selection).
  const config = persistenceConfigOf(receipt)
  let named = true
  const addReads = (value: unknown): void =>
    eachIn(value, (text) => {
      if (typeof text === 'string') for (const m of text.matchAll(EXPRESSION)) named = addStateReads(m[1] as string, out) && named
    })
  for (const s of (config?.dataSources as { kind?: string; endpoint?: unknown }[] | undefined) ?? []) {
    if (s?.kind !== 'rest' || typeof s.endpoint !== 'string') continue
    addReads(WHOLE_EXPRESSION.test(s.endpoint) ? s.endpoint : authorityPart(s.endpoint))
  }

  // What each state key is written from, and the keys that report an outcome.
  const writes: [unknown, unknown][] = Object.entries(config?.initialState ?? {})
  const reports: unknown[] = []
  const inAddress = urlStateKeys(receipt)
  eachIn(receipt, (node) => {
    if (!node || typeof node !== 'object') return
    const n = node as Record<string, unknown>
    if (n['stateKey']) writes.push([n['stateKey'], n])
    if (n['type'] === 'setState' || n['type'] === 'addToState') writes.push([n['key'], n])
    if (REPORTING_ACTIONS.includes(n['type'])) {
      reports.push(...[...Object.values(n['statusKeys'] ?? {}), n['loadingKey'], n['errorKey'], n['resultKey']].filter((k) => !inAddress.includes(k as string)))
    }
  })
  // A Set is walked with what is added on the way.
  for (const key of out) for (const [k, from] of writes) if (k === key || (typeof k === 'string' && k.includes('{{'))) addReads(from)
  if (!named) for (const key of [...stateKeysRead(receipt), ...inAddress, ...sessionStateKeys(receipt)]) out.add(key)

  const entities = receipt.capabilities?.find((c) => isCapabilityNamed(c, 'entities'))?.config
  for (const fb of (entities?.formBindings as { statusKeys?: Record<string, unknown> }[] | undefined) ?? []) reports.push(...Object.values(fb?.statusKeys ?? {}))
  for (const v of reports) if (typeof v === 'string' && v) out.add(v)
  return out
}

/**
 * The query keys that seed this page's state (see {@link queryStateSeed}):
 * every key the page reads or declares in `urlState`, minus reserved,
 * `__`-prefixed, prototype and unseedable keys. An address that carries none
 * of them seeds nothing — which is also when the build's first frame of the
 * page is this visit's (pwapp-format §2.5).
 */
export function addressStateKeys(receipt: SurfaceReceipt): string[] {
  const blocked = unseedableStateKeys(receipt)
  const out: string[] = []
  for (const key of new Set([...stateKeysRead(receipt), ...urlStateKeys(receipt)])) {
    if (RESERVED_QUERY_KEYS.has(key) || blocked.has(key)) continue
    if (key.startsWith('__') || key === 'constructor' || key === 'prototype') continue
    out.push(key)
  }
  return out
}

/**
 * What the address seeds on this page: `{ key: rawString }` for every key the
 * page READS or declares as living in its address (`urlState`, an allow-list
 * either way), minus reserved, `__`-prefixed, prototype and
 * unseedable keys. Values stay strings (`"12"`), the first of a repeated key
 * wins, cut at MAX_SEED_LENGTH, and a value that is exactly `.` or `..` becomes
 * `''`. An unread parameter (`utm_source`) seeds nothing.
 */
export function queryStateSeed(receipt: SurfaceReceipt, params: URLSearchParams): Record<string, string> {
  const seed: Record<string, string> = {}
  for (const key of addressStateKeys(receipt)) {
    const raw = params.get(key)
    if (raw === null) continue
    const value = raw.slice(0, MAX_SEED_LENGTH)
    seed[key] = value === '.' || value === '..' ? '' : value
  }
  return seed
}

/** The state keys the page declares as living in its address (persistence `urlState`). */
export function urlStateKeys(receipt: SurfaceReceipt): string[] {
  const keys = persistenceConfigOf(receipt)?.urlState
  return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string' && k !== '') : []
}

/** The state keys the page declares as living in the visitor's session (persistence `sessionState`). */
export function sessionStateKeys(receipt: SurfaceReceipt): string[] {
  const keys = persistenceConfigOf(receipt)?.sessionState
  return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string' && k !== '') : []
}

/**
 * The receipt with the session's values for its declared `sessionState` keys
 * merged into its persistence `initialState`, the same seed path as the
 * address. Only declared keys: another page's session key is not this
 * page's state. A value a link put there through another page (the renderer
 * notes it in `__address`, runtime render/session-state) does not seed a key
 * this page's own address may not. Non-mutating; the receipt itself when
 * nothing is stored.
 */
export function seedStateFromSession<T extends SurfaceReceipt>(receipt: T, stored: Readonly<Record<string, unknown>>): T {
  const seed: Record<string, unknown> = {}
  const linked = stored['__address'] as Record<string, unknown> | undefined
  const blocked = linked && unseedableStateKeys(receipt)
  for (const key of sessionStateKeys(receipt)) {
    const value = stored[key]
    if (value !== undefined && value !== null && !(linked?.[key] === value && blocked?.has(key))) seed[key] = value
  }
  return withSeed(receipt, seed)
}

/**
 * The keys of `initialState` whose value came from the visitor (the address,
 * the session): the renderer never reads their text as an expression
 * (`?q={{me.email}}` is the text, not the person's e-mail).
 */
function visitorKeys(cfg: Record<string, unknown>, seed: Readonly<Record<string, unknown>>): string[] {
  const before = Array.isArray(cfg['visitorState']) ? (cfg['visitorState'] as unknown[]).filter((k): k is string => typeof k === 'string') : []
  return [...new Set([...before, ...Object.keys(seed)])]
}

/**
 * The receipt with the address's seed merged into its `platform/persistence`
 * `initialState` — the one seed path the renderer has (plan decision 2). The
 * receipt's own `initialState` is the base; the address writes over it. A
 * receipt without the capability gets one. Non-mutating; returns the receipt
 * itself when there is nothing to seed.
 */
export function seedStateFromQuery<T extends SurfaceReceipt>(receipt: T, params: URLSearchParams): T {
  return withSeed(receipt, queryStateSeed(receipt, params))
}

/** The receipt with `seed` over its persistence `initialState`, its keys named as the visitor's. */
function withSeed<T extends SurfaceReceipt>(receipt: T, seed: Readonly<Record<string, unknown>>): T {
  if (Object.keys(seed).length === 0) return receipt
  const caps = [...(receipt.capabilities ?? [])]
  const at = caps.findIndex((c) => isCapabilityNamed(c, 'persistence'))
  const cap = caps[at] ?? { capability: 'platform/persistence' }
  const cfg = cap.config ?? {}
  const base = (cfg.initialState as Record<string, unknown> | undefined) ?? {}
  caps[at < 0 ? caps.length : at] = { ...cap, config: { ...cfg, initialState: { ...base, ...seed }, visitorState: visitorKeys(cfg, seed) } }
  return { ...receipt, capabilities: caps }
}

/**
 * The JSON of one base64url part of a JWT, read as UTF-8. `atob` gives one
 * character per byte, so a claim outside ASCII ("Gökçe") arrived as Latin-1
 * mojibake when its result was parsed directly. Throws on a part that is not
 * base64url JSON.
 */
export function jwtPartJson(part: string): unknown {
  const binary = atob(part.replace(/-/g, '+').replace(/_/g, '/'))
  return JSON.parse(new TextDecoder('utf-8').decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))))
}

/**
 * The query keys a record page's canonical address keeps (5.3): the state
 * keys its sources read one record by (`recordId: "{{state.s}}"`) and those
 * its title reads (`{{state.s}}` in `title`), sorted. Every `/story/?s=a`
 * named `/story/` before; another key (`utm_source`) still does not count.
 */
export function canonicalQueryKeys(receipt: SurfaceReceipt): string[] {
  const keys = new Set<string>()
  const read = (text: unknown): void => {
    if (typeof text !== 'string') return
    for (const m of text.matchAll(/\{\{[^}]*?\bstate\.([A-Za-z_$][\w$]*)/g)) keys.add(m[1] as string)
  }
  for (const source of (persistenceConfigOf(receipt)?.dataSources as unknown[] | undefined) ?? []) {
    if (source !== null && typeof source === 'object') read((source as { recordId?: unknown }).recordId)
  }
  read((receipt as { title?: unknown }).title)
  return [...keys].sort()
}
