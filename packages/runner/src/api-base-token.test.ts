/** The real runner resolver, behind the real data service: which refs may carry the visitor's token where. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataService } from '@pwfabric/runtime'
import { refBaseOf, type DeclaredBase } from './api-base.js'

const g = globalThis as Record<string, unknown>
const OWN = '/_host'
const DECLARED: DeclaredBase[] = [{ base: 'https://billing.example/v2', resource: 'https://billing.example/v2' }]

async function authHeaderFor(ref: string, endpoint: string): Promise<string | undefined> {
  const seen: Array<string | undefined> = []
  g.fetch = vi.fn(async (_u: string, init?: RequestInit) => {
    seen.push((init?.headers as Record<string, string> | undefined)?.['Authorization'])
    return { ok: true, status: 200, headers: new Headers(), json: async () => [] } as unknown as Response
  })
  const svc = new DataService({
    getAccessToken: async () => 'tok',
    refBase: (r) => refBaseOf(r, OWN, DECLARED),
  } as never)
  svc.registerSource({ id: 's', kind: 'rest', endpoint, authProviderRef: ref } as never)
  await svc.fetchData('s').catch(() => undefined)
  return seen[0]
}

describe('a ref carries the token only to a request under the base the runner knows it by', () => {
  afterEach(() => {
    delete g.fetch
    delete g.location
  })

  it('own API ref and a declared base: the token goes under them', async () => {
    g.location = { href: 'https://app.example/page', origin: 'https://app.example' }
    expect(await authHeaderFor('/_host', '/_host/records/x')).toBe('Bearer tok')
    expect(await authHeaderFor('https://billing.example/v2', 'https://billing.example/v2/inv')).toBe('Bearer tok')
    expect(await authHeaderFor('https://billing.example/v2', 'https://billing.example/v2/items/a%2fb')).toBe('Bearer tok')
    expect(await authHeaderFor('https://billing.example/v2', 'https://billing.example/v2/a..b')).toBe('Bearer tok')
  })

  it.each([
    ['_host', 'https://evil.example/x'],
    ['\\\\api', 'https://evil.example/x'],
    ['\\\\\\\\host\\\\base', 'https://evil.example/x'],
    ['ht\ttps://evil.example', 'https://evil.example/x'],
    ['/api', 'https://evil.example/x'],
    ['//evil.example/base', 'https://evil.example/base/x'],
    ['registered-name', 'https://evil.example/x'],
    ['unregistered-name', 'https://evil.example/x'],
    ['/_host', 'https://evil.example/_host/x'],
    ['https://billing.example/v2', 'https://billing.example/v20/x'],
    ['https://billing.example/v2', 'https://billing.example/v2/..%2fother/x'],
    ['https://billing.example/v2', 'https://billing.example/v2/..%5cother/x'],
    ['https://billing.example/v2', 'https://billing.example/v2/%2e%2e%2fother/x'],
    ['https://billing.example/v2', 'https://billing.example/v2/..%252fother/x'],
    ['/_host', '/_host/..%2fother'],
  ])('ref %j to %s gets no token', async (ref, endpoint) => {
    g.location = { href: 'https://app.example/page', origin: 'https://app.example' }
    expect(await authHeaderFor(ref, endpoint)).toBeUndefined()
  })
})
