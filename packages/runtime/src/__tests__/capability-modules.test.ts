import { afterEach, describe, expect, it } from 'vitest'
import { evaluateExpression } from '../binding/expression.js'
import { capabilityAction, clearCapabilities, registerCapability } from '../capability-modules.js'

afterEach(() => clearCapabilities())

const evalIn = (expr: string, state: Record<string, unknown> = {}) =>
  evaluateExpression(expr, { data: {}, state, params: {}, helpers: {} } as never)

describe('capability helpers in expressions', () => {
  it('calls <namespace>.<helper>(…)', () => {
    registerCapability('iban', { helpers: { format: (v: unknown) => String(v).replace(/(.{4})/g, '$1 ').trim() } })
    expect(evalIn("iban.format('TR330006100519786457841326')")).toEqual({ success: true, value: 'TR33 0006 1005 1978 6457 8413 26' })
  })

  it("lets the page's own names win over a namespace", () => {
    registerCapability('iban', { helpers: { format: () => 'capability' } })
    // A state key named `iban` is the value; its method is the value's.
    const r = evalIn('iban.toUpperCase()', { iban: 'tr33' })
    expect(r).toEqual({ success: true, value: 'TR33' })
  })

  it('refuses an unknown helper of a known namespace, and leaves unknown namespaces alone', () => {
    registerCapability('iban', { helpers: { format: () => '' } })
    expect(evalIn('iban.nope(1)').success).toBe(false)
    // A name that is neither the page's nor a capability's reads as before: undefined.
    expect(evalIn('nothing.here(1)').value ?? undefined).toBeUndefined()
  })

  it('takes only functions with a valid name, and refuses a bad namespace', () => {
    registerCapability('tools', { helpers: { ok: () => 1, 'Bad-Name': () => 2, notFn: 3 as never }, actions: { run: async () => ({}) } })
    expect(evalIn('tools.ok()')).toEqual({ success: true, value: 1 })
    expect(capabilityAction('tools', 'run')).toBeTypeOf('function')
    expect(() => registerCapability('Bad', {})).toThrow(/namespace/)
  })
})
