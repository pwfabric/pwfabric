/**
 * `fatOptionsOf` is the one translation from the public embed options to the
 * fat render options (what `render` hands `renderFat`, and what the build's
 * static first paint renders with). Every option is carried when it is given
 * and omitted when it is not: an `undefined` is never written, so a default of
 * the renderer is never overridden by a key that holds nothing.
 */
import { describe, expect, it } from 'vitest'
import type { RenderableSurface } from '@pwfabric/contracts'
import { fatOptionsOf, type EmbedOptions } from '../index.js'

const surface = { id: 's', blocks: [] } as unknown as RenderableSurface

const noop = (): void => {}
const given = {
  // fat
  blocks: [],
  appearance: { tokens: {} },
  hydrate: true,
  capabilities: [],
  entityFacade: {},
  connections: {},
  dataServiceConfig: {},
  // shared passthrough
  theme: 'dark',
  viewport: 'mobile',
  basePath: '/app',
  imageAdapter: {},
  interactionMode: 'inert',
  onEvent: noop,
  gap: 8,
  padding: 4,
  components: {},
  loadingStrategy: 'immediate',
  dataCache: {},
  holdData: true,
  linkHref: noop,
  onNavigateAction: () => true,
  onTitle: noop,
  onDescription: noop,
  locale: 'tr',
  locales: ['tr', 'en'],
  icons: { star: ['M0 0'] },
  alternates: { en: '/en' },
  consent: {},
  colorScheme: {},
  pageKey: 'home',
  capabilityScope: {},
  messages: {},
  address: {},
  session: {},
  identity: {},
  onHydrated: noop,
  placeholderMissingBlocks: true,
} as unknown as EmbedOptions

describe('fatOptionsOf', () => {
  it('carries every option that is given, as it is', () => {
    const out = fatOptionsOf(surface, given) as unknown as Record<string, unknown>
    expect(out['surface']).toBe(surface)
    const { hydrate, ...rest } = given as unknown as Record<string, unknown>
    for (const [key, value] of Object.entries(rest)) {
      expect(out[key], key).toBe(value)
    }
    expect(hydrate).toBe(true)
    expect(out['hydrate']).toBe(true)
    expect(Object.keys(out).sort()).toEqual(['surface', ...Object.keys(given)].sort())
  })

  it('writes no key for an option that is not given, not even an undefined one', () => {
    expect(Object.keys(fatOptionsOf(surface))).toEqual(['surface'])
    expect(Object.keys(fatOptionsOf(surface, {}))).toEqual(['surface'])
    const undefineds = Object.fromEntries(Object.keys(given).map((k) => [k, undefined])) as EmbedOptions
    expect(Object.keys(fatOptionsOf(surface, undefineds))).toEqual(['surface'])
  })
})
