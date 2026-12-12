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

export { projectAppearanceRef } from './appearance-ref.js'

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
  await mountApp({
    target: found,
    source: { read: <T,>(file: string, headers?: Record<string, string>) => fetchJson<T>(withVersion(`${source}/${file}`, opts.version), headers) },
    blocks: dynamicBlocks(blocksBase, document.baseURI, fetchJson),
    engines: () =>
      fetchJson<PwappEngineManifest>(engineManifestAt).then(
        (m) => withAbsoluteModuleUrls(m, new URL(engineManifestAt, document.baseURI).href),
        () => null
      ),
    address,
    renderer: rendererUrl,
    ...(opts.version !== undefined ? { version: opts.version } : {}),
    page: { document, ...(opts.previewBridge ? { previewBridge: opts.previewBridge } : {}) },
  })
}
