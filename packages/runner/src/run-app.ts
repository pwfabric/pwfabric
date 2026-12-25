/**
 * runApp — the pwapp runner boot of a standalone page.
 *
 * `mountApp` does the work; this is `mountApp` with what a page that owns itself gives it: `document.body`'s
 * `#root`, the browser's address (hash or path router), the document (title, description, canonical, language,
 * colour scheme), the app's own sign-in (PKCE redirect), and the blocks fetched from the page's folder at run time.
 *
 * @module @pwfabric/runner/run-app
 */
import type { RunAppOptions } from './types.js'
import type { RouterFactory } from './host-types.js'
import { mountApp } from './mount-app.js'
import { dynamicBlocks } from './block-registry.js'
import { fetchJson, withVersion } from './helpers.js'
import { withAbsoluteModuleUrls } from './load-envelope.js'
import { createRouter, resolveRouterMode } from './router.js'
import type { PwappEngineManifest } from './types.js'
import type { CapabilityModuleDescriptor } from '@pwfabric/contracts'

export { projectAppearanceRef } from './appearance-ref.js'

/** The lower-case hex SHA-256 of a parsed manifest, as the build writes it into `manifestLocks`. */
async function sha256Of(value: unknown): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function runApp(opts: RunAppOptions = {}): Promise<void> {
  const source = String(opts.source ?? './pwpack').replace(/\/+$/, '')
  const blocksBase = String(opts.blocks ?? './blocks/').replace(/\/+$/, '')
  const enginesBase = String(opts.engines ?? './engines').replace(/\/+$/, '')
  const rendererUrl = String(opts.renderer ?? './assets/embed.js')
  const mountSelector = opts.mount ?? '#root'
  const found = document.querySelector<HTMLElement>(mountSelector)
  if (!found) throw new Error(`[pwapp] mount container not found: ${mountSelector}`)

  // The shell declares its own base with `<base href>` — that is what the publish path injects when it serves the app
  // at `/` on a subdomain or under a host's sub-path. Read the ELEMENT, not `document.baseURI`: baseURI reports the
  // document URL when no `<base>` is present, which on a deep link to an unknown page is exactly the wrong answer.
  const declaredBase = document.querySelector('base')?.getAttribute('href') ?? undefined
  const address: RouterFactory = ({ pages, entry, locales }) =>
    createRouter(resolveRouterMode(opts.router ?? 'hash'), pages, entry, { basePath: declaredBase, ...(locales ? { locales } : {}) })

  const engineManifestAt = `${enginesBase}/manifest.json`
  const locks = opts.manifestLocks && { ...opts.manifestLocks }
  async function checked<T>(url: string, key: 'blocks' | 'engines' | 'capabilities'): Promise<T> {
    const value = await fetchJson<T>(url)
    if (!locks || (await sha256Of(value)) === locks[key]) return value
    // The manifest keeps its name across builds, so the browser may have answered with the previous build's.
    // Ask once more past the HTTP cache ('reload' also replaces the entry kept there), and verify that answer too.
    const fresh = await fetchJson<T>(url, undefined, 'reload')
    if ((await sha256Of(fresh)) !== locks[key]) throw Error('[pwapp] unapproved ' + key + ' manifest')
    return fresh
  }
  // An optional missing manifest may degrade. A locked manifest must verify before mount.
  const verifiedEngines = locks ? await checked<PwappEngineManifest>(engineManifestAt, 'engines') : null
  // Capability modules (5.0): their manifest is written only when the app uses one, and locked then.
  const capabilitiesAt = new URL('./capabilities/manifest.json', document.baseURI).href
  const capabilities = async (): Promise<readonly CapabilityModuleDescriptor[] | null> => {
    if (!locks?.capabilities) return null
    const list = await checked<CapabilityModuleDescriptor[]>(capabilitiesAt, 'capabilities')
    return list.map((d) => ({ ...d, moduleUrl: new URL(d.moduleUrl, document.baseURI).href }))
  }
  const instance = await mountApp({
    target: found,
    ...(opts.interaction ? { interaction: opts.interaction } : {}),
    source: { read: <T,>(file: string, headers?: Record<string, string>) => fetchJson<T>(withVersion(`${source}/${file}`, opts.version), headers) },
    blocks: dynamicBlocks(blocksBase, document.baseURI, url => checked(url, 'blocks')),
    ...(opts.authorizeBlock ? { authorizeBlock: opts.authorizeBlock } : {}),
    capabilities,
    engines: () => verifiedEngines
      ? Promise.resolve(withAbsoluteModuleUrls(verifiedEngines, new URL(engineManifestAt, document.baseURI).href))
      : checked<PwappEngineManifest>(engineManifestAt, 'engines').then(
        (m) => withAbsoluteModuleUrls(m, new URL(engineManifestAt, document.baseURI).href),
        (error) => { if (locks) throw error; return null }
      ),
    address,
    renderer: rendererUrl,
    ...(opts.version !== undefined ? { version: opts.version } : {}),
    page: { document, ...(opts.previewBridge ? { previewBridge: opts.previewBridge } : {}) },
  })
  try { opts.onInstance?.(instance) } catch (error) { instance.unmount(); throw error }
}
