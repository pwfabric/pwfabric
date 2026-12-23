/** The when:true rule (5.3): one helper for the validator and the runtime. */
import { describe, it, expect } from 'vitest'
import { isWhenTrueEvent, normalizeEventName, whenTrueActionAllowed } from '../when-trigger.js'

describe('when:true', () => {
  it('is read the same however it is written', () => {
    expect(isWhenTrueEvent(' When:True ')).toBe(true)
    expect(normalizeEventName(' Block:Click')).toBe('block:click')
    expect(isWhenTrueEvent('block:click')).toBe(false)
  })
  it('may run only actions that change nothing outside the page', () => {
    for (const a of [{ type: 'setState', key: 'k', value: 1 }, { type: 'refresh', sourceId: 's' }, { type: 'print' }, { type: 'copy', text: 'x' }, { type: 'share', url: '/a' }, { type: 'navigate', url: '/thanks' }, { type: 'navigate', url: '#top' }]) {
      expect(whenTrueActionAllowed(a)).toBe(true)
    }
    for (const a of [{ type: 'write', sourceId: 's', op: 'create' }, { type: 'capability', capability: 'pay', action: 'x' }, { type: 'download', connection: 'c', path: '/f' }, { type: 'auth:signOut' }, { type: 'navigate', url: 'https://evil.example' }, { type: 'navigate', url: '//evil.example' }, null, 'x']) {
      expect(whenTrueActionAllowed(a)).toBe(false)
    }
  })
})
