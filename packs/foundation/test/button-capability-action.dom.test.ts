/**
 * A button's `action` may run a capability's action (data-protocol §1.2,
 * contracts surfaceActionSchema): the manifest's shape follows the contract,
 * so `pwf validate` accepts what the runtime runs and names what it would
 * not: a namespace or an action name the contract refuses, and an
 * `onSuccess` step that is not a page action (a write, a capability or an
 * identity action there is dropped by the runtime).
 */
import { describe, it, expect } from 'vitest'
import { checkPropValue } from '@pwfabric/contracts'
import { surfaceActionSchema } from '@pwfabric/contracts/schemas'
import button from '../atoms/blocks/control/button/manifest.json'

type Manifest = { definition: { props: { name: string; jsonSchema?: Record<string, unknown> }[] } }
const schema = (button as Manifest).definition.props.find((p) => p.name === 'action')!.jsonSchema
const fits = (value: unknown): boolean => checkPropValue(value, schema, 'action').length === 0
const contractFits = (value: Record<string, unknown>): boolean => surfaceActionSchema.safeParse(value).success

const cap = { type: 'capability', capability: 'guide', action: 'here' }

describe('button action: capability', () => {
  it.each([
    ['the bare action', cap],
    ['with input, keys and page steps after it', { ...cap, input: { q: 'x' }, loadingKey: 'l', errorKey: 'e', resultKey: 'r', onSuccess: [{ type: 'setState', key: 'done', value: '{{result.id}}' }, { type: 'navigate', url: '/next' }] }],
    ['a camelCase action and an underscored namespace', { ...cap, capability: 'my_guide', action: 'openHere' }],
  ])('accepts %s, as the contract does', (_name, value) => {
    expect(contractFits(value)).toBe(true)
    expect(fits(value)).toBe(true)
    expect(fits([value, { type: 'refreshAll' }])).toBe(true)
  })

  it.each([
    ['a namespace the contract refuses', { ...cap, capability: 'Guide-X' }],
    ['an action name the contract refuses', { ...cap, action: 'go here' }],
    ['an unknown step after it', { ...cap, onSuccess: [{ type: 'nope' }] }],
    ['a write after it', { ...cap, onSuccess: [{ type: 'write', sourceId: 's', op: 'create' }] }],
    ['a capability after it', { ...cap, onSuccess: [cap] }],
    ['a sign-out after it', { ...cap, onSuccess: [{ type: 'auth:signOut' }] }],
  ])('refuses %s, as the contract does', (_name, value) => {
    expect(contractFits(value)).toBe(false)
    expect(fits(value)).toBe(false)
    expect(fits([value])).toBe(false)
  })

  it('a write\'s onSuccess and onError take the same page steps', () => {
    const write = { type: 'write', sourceId: 's', op: 'create' }
    expect(fits({ ...write, onSuccess: [{ type: 'refresh', sourceId: 's' }], onError: [{ type: 'showBlock', blockId: 'help' }] })).toBe(true)
    expect(contractFits({ ...write, onSuccess: [cap] })).toBe(false)
    expect(fits({ ...write, onSuccess: [cap] })).toBe(false)
    expect(fits({ ...write, onError: [{ type: 'nope' }] })).toBe(false)
  })
})
