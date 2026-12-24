/**
 * Two apps in one page may each have a connector engine of the same atom id
 * with other code. The loader kept factories by id alone, so the second app's
 * connection was served by the FIRST app's code, which was handed the second
 * app's access token, and its own module was never checked against its
 * integrity.
 */
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createConnectorEngineRegistry } from '../engine-registry.js'
import { createConnectorModuleLoader, type ConnectorModuleLoaderImpl } from '../module-loader.js'
import type { ConnectorEngineDescriptor } from '../types.js'

const code = (app: string): string => `engine of ${app}`
const descriptor = (app: string, over: Partial<ConnectorEngineDescriptor> = {}): ConnectorEngineDescriptor => ({
  id: 'connector.acme',
  kind: 'connector',
  bundleUrl: `https://${app}.example/engines/acme.mjs`,
  integrity: createHash('sha256').update(code(app)).digest('hex'),
  ...over,
})

let loader: ConnectorModuleLoaderImpl
let fetched: string[]
let seen: string[]
beforeEach(() => {
  fetched = []
  seen = []
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url)
    if (url.includes('down')) return new Response('', { status: 503 })
    return new Response(code(new URL(url).hostname.split('.')[0] as string))
  })
  loader = createConnectorModuleLoader({
    evaluate: async (bytes) => {
      const ran = new TextDecoder().decode(bytes)
      return {
        createConnector: (getAccessToken) => ({
          name: ran,
          query: async () => {
            seen.push(`${ran} got ${await getAccessToken()}`)
            return { success: true, result: { items: [] } }
          },
        }),
      }
    },
  })
})
afterEach(() => vi.unstubAllGlobals())

const connect = (app: string) => {
  const registry = createConnectorEngineRegistry({ loader, getAccessToken: async () => `token of ${app}` })
  registry.configure([{ connection: 'main', descriptor: descriptor(app) }])
  return registry
}

describe('two apps with a connector engine of the same id', () => {
  it("each connection runs its own app's code, which alone gets that app's token", async () => {
    for (const app of ['a', 'b']) await (await connect(app).resolve('main'))?.query('Item' as never, {})
    expect(seen).toEqual(['engine of a got token of a', 'engine of b got token of b'])
  })

  it('at the same time too', async () => {
    const engines = await Promise.all(['a', 'b'].map((app) => connect(app).resolve('main')))
    expect(engines.map((e) => e?.name)).toEqual(['engine of a', 'engine of b'])
  })

  it('a loaded engine does not stand in for one whose bytes fail their integrity', async () => {
    await loader.load(descriptor('a'))
    const bad = descriptor('b', { integrity: 'f'.repeat(64) })
    await expect(loader.load(bad)).rejects.toThrow()
    expect(loader.isLoaded(bad)).toBe(false)
    expect(loader.getFailure(bad)).toContain('Integrity')
    expect(loader.getFailure(descriptor('a'))).toBeNull()
  })

  it('the same bytes are fetched once, from whichever app asked first; a failing address is its own', async () => {
    const [down, up] = await Promise.allSettled([loader.load(descriptor('a', { bundleUrl: 'https://down.example/acme.mjs' })), loader.load(descriptor('a'))])
    expect([down.status, up.status]).toEqual(['rejected', 'fulfilled'])
    await loader.load(descriptor('a', { bundleUrl: 'https://b.example/engines/acme.mjs' }))
    expect(fetched).toEqual(['https://down.example/acme.mjs', 'https://a.example/engines/acme.mjs'])
  })

  it('invalidates one engine by its descriptor, or every one of an id', async () => {
    await Promise.all([loader.load(descriptor('a')), loader.load(descriptor('b'))])
    loader.invalidate(descriptor('a'))
    expect([loader.isLoaded(descriptor('a')), loader.isLoaded(descriptor('b')), loader.isLoaded('connector.acme')]).toEqual([false, true, true])
    loader.invalidate('connector.acme')
    expect(loader.isLoaded('connector.acme')).toBe(false)
  })
})
