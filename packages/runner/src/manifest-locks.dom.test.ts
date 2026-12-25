/**
 * @vitest-environment jsdom
 *
 * The locked manifests of runApp. Their names stay the same across builds, so
 * after a publish the browser's HTTP cache may answer with the previous
 * build's. The runner asks once more past the cache, and never uses a manifest
 * that does not match its lock.
 */
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runApp } from './run-app.js'
import { resetRendererLoad } from './renderer.js'
import type { PWFabricGlobal } from './types.js'

const win = window as unknown as { PWFabric?: PWFabricGlobal }

const KEYS = ['blocks', 'engines', 'capabilities'] as const
type Key = (typeof KEYS)[number]

const envelope: Record<string, unknown> = {
  'pwpack/project.json': {
    schemaVersion: '1.0.0',
    id: 'locked-app',
    title: 'Locked',
    entrySurfaceId: 'home',
    surfaceOrder: ['home'],
    surfaceReceiptFiles: { home: 'surfaces/home.receipt.json' },
  },
  'pwpack/surfaces/home.receipt.json': { id: 'home', blocks: [{ id: 'h', type: 'text', props: { text: 'Home' } }] },
}

const CURRENT: unknown[] = []
const STALE = [{ previous: 'build' }]
const lock = createHash('sha256').update(JSON.stringify(CURRENT)).digest('hex')
const manifestLocks = { blocks: lock, engines: lock, capabilities: lock }

/** What each manifest address answers, in order; the last answer repeats. */
let answers: Record<Key, unknown[]>
/** The cache mode of every request for a manifest, in order. */
let requests: Record<Key, (RequestCache | undefined)[]>
let rendered: number

beforeEach(() => {
  answers = { blocks: [CURRENT], engines: [CURRENT], capabilities: [CURRENT] }
  requests = { blocks: [], engines: [], capabilities: [] }
  rendered = 0
  document.body.innerHTML = '<div id="root"></div>'
  window.location.hash = ''
  vi.stubGlobal('scrollTo', () => undefined)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const path = new URL(String(input), document.baseURI).pathname.replace(/^\/+/, '')
      const key = KEYS.find((k) => path === `${k}/manifest.json`)
      let body = envelope[path]
      if (key) {
        body = answers[key][Math.min(requests[key].length, answers[key].length - 1)]
        requests[key].push(init?.cache)
      }
      return body === undefined
        ? { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}), text: async () => '' }
        : { ok: true, status: 200, statusText: 'OK', json: async () => structuredClone(body), text: async () => JSON.stringify(body) }
    })
  )
  win.PWFabric = {
    render: () => {
      rendered++
      return { update: () => undefined, unmount: () => undefined }
    },
    loadBlocks: async () => undefined,
  }
})

afterEach(() => {
  delete win.PWFabric
  resetRendererLoad()
  vi.unstubAllGlobals()
})

describe('runApp with manifestLocks', () => {
  it('asks for each manifest once when the first answer matches', async () => {
    await runApp({ manifestLocks })
    await vi.waitFor(() => expect(rendered).toBeGreaterThan(0))
    expect(requests).toEqual({ blocks: [undefined], engines: [undefined], capabilities: [undefined] })
  })

  it.each(KEYS)('mounts when the cache held the previous %s manifest: the second request goes past it', async (key) => {
    answers[key] = [STALE, CURRENT]
    await runApp({ manifestLocks })
    await vi.waitFor(() => expect(rendered).toBeGreaterThan(0))
    expect(requests).toEqual({ blocks: [undefined], engines: [undefined], capabilities: [undefined], [key]: [undefined, 'reload'] })
  })

  it.each(KEYS)('stops after exactly two requests when the %s manifest still does not match', async (key) => {
    answers[key] = [STALE]
    await expect(runApp({ manifestLocks })).rejects.toThrow(`[pwapp] unapproved ${key} manifest`)
    expect(requests[key]).toEqual([undefined, 'reload'])
    expect(rendered).toBe(0)
  })

  it('does not ask again without locks', async () => {
    await runApp({})
    await vi.waitFor(() => expect(rendered).toBeGreaterThan(0))
    expect(requests).toEqual({ blocks: [undefined], engines: [undefined], capabilities: [] })
  })
})
