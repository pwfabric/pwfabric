/**
 * Parity: the same receipts drawn with foundation's React form blocks and
 * with the Lit ones give the same accessible tree (roles, names, states,
 * values) and read the same look tokens. Plus foundation's wrong-type sweep
 * for these blocks: no block fails on a prop of another JSON type (for a
 * mount block a failure is the engine's "mount() failed" / "update() failed"
 * report, the error boundary of a React block).
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import type { BlockPropDescriptor, PropShape } from '@pwfabric/contracts'
import { expectParity } from './support/parity.js'
import { draw, type Placed } from './support/draw.js'
import { propsOf } from '../../test-support/applied-props.js'

afterEach(() => vi.restoreAllMocks())

const form = (props: Record<string, unknown>, children: Placed[]): Placed => ({ id: 'f', type: 'form', props, children })

describe('parity: form blocks', () => {
  it('a form with every field kind', () => {
    expectParity([
      form({ submitLabel: 'Send', secondaryLabel: 'Back', showReset: true, resetLabel: 'Clear' }, [
        { id: 'n', type: 'input', props: { name: 'n', label: 'Name', required: true, placeholder: 'Ada' } },
        { id: 'e', type: 'input', props: { name: 'e', type: 'email', placeholder: 'E-mail' } },
        { id: 'h', type: 'input', props: { name: 'h', label: 'Hidden label', hideLabel: true, defaultValue: 'x' } },
        { id: 't', type: 'input', props: { name: 't', type: 'textarea', label: 'Note', rows: 3 } },
        { id: 'q', type: 'input', props: { name: 'q', label: 'Search', leadingIcon: 'search', value: 'abc', stateKey: 'q' } },
        { id: 's', type: 'select', props: { name: 's', label: 'Topic', placeholder: 'Pick', options: ['A', 'B'], required: true } },
        { id: 'm', type: 'select', props: { name: 'm', multiple: true, options: ['a', 'b', 'c'], defaultValue: 'a,c' } },
        { id: 'c', type: 'checkbox', props: { name: 'c', label: 'I agree', required: true, checked: true } },
        { id: 'g', type: 'checkbox', props: { name: 'g', label: 'Group', value: 'x', disabled: true } },
      ]),
    ])
  })

  it('a submitting form, and one whose submit is the browser’s own', () => {
    expectParity([form({ submitLabel: 'Saving', submittingWhen: true }, [])])
    expectParity([form({ showSubmit: true }, [{ id: 's', type: 'select', props: { label: 'Kit', options: [{ label: 'Home', value: 'home' }], defaultValue: 'home' } }])])
  })

  it('a secondary link and a disabled field', () => {
    expectParity([form({ submitLabel: 'Save', secondaryLabel: 'Cancel', secondaryHref: '/back' }, [{ id: 'd', type: 'input', props: { name: 'd', label: 'Locked', disabled: true, defaultValue: 'v' } }])])
  })
})

// ── wrong types (foundation's test-support/wrong-type-sweep.tsx, through the engine renderer) ──
const typesOf = (s: PropShape | undefined): string[] => {
  if (!s) return []
  if (s.type !== undefined) return typeof s.type === 'string' ? [s.type] : [...s.type]
  const br = s.anyOf ?? s.oneOf
  return br ? br.flatMap(typesOf) : s.enum ? [...new Set(s.enum.map((e) => (Array.isArray(e) ? 'array' : e === null ? 'null' : typeof e)))] : []
}
function wrongValues(d: BlockPropDescriptor): unknown[] {
  const t = new Set(typesOf(d.jsonSchema).map((x) => (x === 'integer' ? 'number' : x)))
  const out: unknown[] = []
  if (!t.has('string')) out.push('{{source}}')
  if (!t.has('number')) out.push(42)
  if (!t.has('boolean')) out.push(true)
  if (!t.has('array')) out.push(['x'])
  if (!t.has('object')) out.push({ x: 1 })
  return out
}

describe('form blocks and props of the wrong type', () => {
  it('no block fails when a prop arrives as another JSON type', () => {
    const crashes: string[] = []
    for (const type of ['form', 'input', 'checkbox', 'select', 'modal']) {
      for (const d of propsOf(type)) {
        for (const wrong of wrongValues(d)) {
          const error = vi.spyOn(console, 'error').mockImplementation(() => {})
          try {
            draw({ id: 'b', type, props: { [d.name]: wrong } })
          } catch (e) {
            crashes.push(`${type}.${d.name} = ${JSON.stringify(wrong)}: ${String(e)}`)
          }
          for (const c of error.mock.calls) if (/failed/.test(String(c[0]))) crashes.push(`${type}.${d.name} = ${JSON.stringify(wrong)}: ${String(c[1] ?? c[0]).split('\n')[0]}`)
          error.mockRestore()
          cleanup()
        }
      }
    }
    expect(crashes).toEqual([])
  }, 60_000)
})
