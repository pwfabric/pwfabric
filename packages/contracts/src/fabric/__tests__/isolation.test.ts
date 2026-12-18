import { describe, expect, it } from 'vitest'
import { decideExecution, type ExecutionIdentity, type ExecutionPin, type ExecutionRequest } from '../isolation.js'

const identity: ExecutionIdentity = {
  appId: 'catalog', packId: '@example/quantity', packVersion: '1.2.0', atomId: 'quantity_card',
  kind: 'block', sourceDigest: `sha256:${'a'.repeat(64)}`, closureDigest: `sha256:${'b'.repeat(64)}`,
  artifactDigest: `sha256:${'c'.repeat(64)}`, placementId: 'item_42',
}
const request: ExecutionRequest = {
  atomId: 'quantity_card', kind: 'block', profile: 'compute-js/1',
  requiredGrants: ['quantity_read', 'quantity_set'], optionalGrants: ['quantity_hint'],
}
const pin: ExecutionPin = { ...identity, mode: 'isolated', profile: 'compute-js/1', grants: [...request.requiredGrants, ...request.optionalGrants!], policyEpoch: 8 }
const profiles = new Set(['compute-js/1', 'view/1', 'broker/1'] as const)
const decide = (i = identity, r = request, p: readonly ExecutionPin[] = [pin], s = profiles, epoch = 8) => decideExecution(i, r, p, s, epoch)

describe('host-owned execution admission', () => {
  it('admits a host-pinned exact isolated artifact when its adapter is available', () => {
    expect(decide()).toEqual({ mode: 'isolated', pin })
  })
  it('does not trust a package request or an unknown digest', () => {
    expect(decide(identity, request, [])).toEqual({ mode: 'blocked', reason: 'unknown' })
    expect(decide({ ...identity, artifactDigest: `sha256:${'d'.repeat(64)}` })).toEqual({ mode: 'blocked', reason: 'unknown' })
  })
  it('binds placement and exact host-policy epoch', () => {
    expect(decide({ ...identity, placementId: 'item_99' })).toEqual({ mode: 'blocked', reason: 'unknown' })
    expect(decide(identity, request, [pin], profiles, 9)).toEqual({ mode: 'blocked', reason: 'policy' })
  })
  it('blocks unsupported profiles and missing required permissions', () => {
    expect(decide(identity, request, [pin], new Set(['view/1']))).toEqual({ mode: 'blocked', reason: 'profile' })
    expect(decide(identity, request, [{ ...pin, grants: ['quantity_read'] }])).toEqual({ mode: 'blocked', reason: 'grant' })
  })
  it('rejects wildcards, duplicate grants and mismatched atom identities', () => {
    expect(decide(identity, { ...request, requiredGrants: ['*'] })).toEqual({ mode: 'blocked', reason: 'request' })
    expect(decide(identity, { ...request, requiredGrants: ['quantity_read', 'quantity_read'] })).toEqual({ mode: 'blocked', reason: 'request' })
    expect(decide(identity, { ...request, atomId: 'other' })).toEqual({ mode: 'blocked', reason: 'request' })
  })
  it('allows direct execution only for an exact host pin', () => {
    const trusted = { ...pin, mode: 'trusted' as const }
    expect(decide(identity, request, [trusted]).mode).toBe('trusted')
    expect(decide(identity, request, [{ ...trusted, artifactDigest: `sha256:${'d'.repeat(64)}` }])).toEqual({ mode: 'blocked', reason: 'unknown' })
  })
})

describe('native execution and real pack names', () => {
  const real: ExecutionIdentity = { ...identity, appId: '@pwpack/k/demo', packId: '@pwpack/foundation', packVersion: '4.1.0-next.1', atomId: 'form.file-dropzone' }
  const nativeRequest: ExecutionRequest = { atomId: real.atomId, kind: 'block', profile: 'native', requiredGrants: [] }
  const nativePin: ExecutionPin = { ...real, mode: 'trusted', profile: 'native', grants: [], policyEpoch: 1 }
  it('trusts an exact native pin for the names packs really use', () => {
    expect(decideExecution(real, nativeRequest, [nativePin], new Set(), 1)).toEqual({ mode: 'trusted', pin: nativePin })
  })
  it('never runs native code under an isolated decision', () => {
    expect(decideExecution(real, nativeRequest, [{ ...nativePin, mode: 'isolated' }], new Set(['native' as const]), 1)).toEqual({ mode: 'blocked', reason: 'policy' })
  })
  it('still refuses a malformed id', () => {
    expect(decideExecution({ ...real, atomId: 'Bad Id' }, { ...nativeRequest, atomId: 'Bad Id' }, [nativePin], new Set(), 1)).toEqual({ mode: 'blocked', reason: 'identity' })
  })
})
