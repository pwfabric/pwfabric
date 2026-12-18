/**
 * Engine 5 drops a block event whose type has no colon. Every event a
 * foundation block sends is colon-delimited: the table's button cell sent
 * `click` to `context.onEvent` (lost on 5.0); it sends `block:click`.
 * The source scan is the positive control for every other block.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { TableBlock } from '../atoms/blocks/data/table/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

describe('event names are colon-delimited', () => {
  it('a table button cell sends block:click with its column and row', () => {
    const events: Array<{ type: string; payload?: Record<string, unknown> }> = []
    const props = { columns: [{ key: 'name', label: 'Name' }, { key: 'act', label: 'Action', type: 'button', buttonLabel: 'Open' }], data: [{ name: 'A' }, { name: 'B' }] }
    const Comp = TableBlock as unknown as React.FC<Record<string, unknown>>
    const { getAllByRole } = render(
      <Comp props={applied('table', props)} block={{ id: 't', type: 'table', props, layout: {} }} context={{ interactionMode: 'live', onEvent: (e: { type: string }) => events.push(e) }} />,
    )
    fireEvent.click(getAllByRole('button', { name: 'Open' })[1]!)
    expect(events).toHaveLength(1)
    expect(events[0]!.type).toBe('block:click')
    expect(events[0]!.payload).toEqual({ column: 'act', rowIndex: 1 })
  })

  it('no block source sends a literal event type without a colon', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms')
    const offenders: string[] = []
    const walk = (d: string): void => {
      for (const name of readdirSync(d)) {
        const p = join(d, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.tsx?$/.test(name)) {
          const src = readFileSync(p, 'utf8')
          // emit({ type: '<x>' … }) / onEvent?.({ type: '<x>' … }) with a literal and no colon
          for (const m of src.matchAll(/(?:emit|onEvent\??\.?)\(\{\s*type:\s*'([^']*)'/g)) if (!m[1]!.includes(':')) offenders.push(`${p}: ${m[1]}`)
        }
      }
    }
    walk(root)
    expect(offenders).toEqual([])
  })
})
