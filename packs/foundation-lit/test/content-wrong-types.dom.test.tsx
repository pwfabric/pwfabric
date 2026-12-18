/**
 * Ported from foundation's wrong-type-props for the content blocks: no block
 * fails when a prop arrives as another JSON type (an unresolved binding, a
 * wrong field).
 *
 * Changed: foundation catches a throw with an error boundary. A mount block's
 * throw is caught by the engine's adapter and reported as
 * `[pwfabric] block "<type>" mount() failed` (or html()/update()), so the sweep
 * draws each case through the engine — first frame and mounted — and collects
 * those reports instead.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { draw } from './support/draw.js'
import { firstFrameHtml } from './support/first-frame.js'
import { propsOf } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const TYPES = ['heading', 'text', 'alert', 'link', 'badge', 'image', 'list', 'progress']

function wrongValues(schema: { type?: string | string[] } | undefined): unknown[] {
  const t = new Set((schema?.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type]).map((x) => (x === 'integer' ? 'number' : x)))
  const out: unknown[] = []
  if (!t.has('string')) out.push('{{source}}')
  if (!t.has('number')) out.push(42)
  if (!t.has('boolean')) out.push(true)
  if (!t.has('array')) out.push(['x'])
  if (!t.has('object')) out.push({ x: 1 })
  return out
}

describe('wrong-type props', () => {
  it('no content block fails on a prop of another JSON type (first frame and mount)', () => {
    const failures: string[] = []
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      const msg = String(args[0])
      if (msg.includes('[pwfabric] block')) failures.push(`${msg} ${String((args[1] as Error)?.message ?? '')}`)
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const type of TYPES) {
      for (const d of propsOf(type)) {
        for (const wrong of wrongValues(d.jsonSchema as never)) {
          const blocks = [{ id: 'b', type, props: { text: 'x', message: 'x', content: 'x', [d.name]: wrong } }]
          const before = failures.length
          try {
            firstFrameHtml(blocks)
            draw(blocks)
          } catch (e) {
            failures.push(`${type}.${d.name} threw: ${String((e as Error).message)}`)
          }
          cleanup()
          if (failures.length > before) failures.push(`  ↳ ${type}.${d.name} = ${JSON.stringify(wrong)}`)
        }
      }
    }
    expect(failures.join('\n')).toBe('')
  }, 120_000)
})
