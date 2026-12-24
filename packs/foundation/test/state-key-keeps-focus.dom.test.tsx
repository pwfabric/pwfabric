/**
 * A text box written with only `stateKey` keeps its element while the visitor
 * types. The runtime seeded its `defaultValue` from state, the field is keyed
 * by `defaultValue`, and so each letter replaced the field and lost the focus.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import * as React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { resolveBlockExpressions, stateSeedsOf } from '@pwfabric/runtime/render/resolve-expressions'
import { InputBlock } from '../atoms/blocks/form/input/component.js'
import { TextareaBlock } from '../atoms/blocks/form/textarea/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

const TYPES = { input: InputBlock, textarea: TextareaBlock } as unknown as Record<string, React.FC<Record<string, unknown>>>
const manifest = (type: string) => JSON.parse(readFileSync(join(__dirname, '..', 'atoms/blocks/form', type, 'manifest.json'), 'utf8')) as { props?: unknown; definition?: { props?: unknown } }
const seeds = stateSeedsOf(Object.keys(TYPES).map((type) => ({ blockType: type, definition: { name: type, props: manifest(type).props ?? manifest(type).definition?.props } })) as never)

/** One control on a page whose state its own events write, resolved as the renderer resolves it. */
function Page({ type, initial }: { type: string; initial: Record<string, unknown> }) {
  const [state, setState] = React.useState(initial)
  const written = { id: 'f', type, props: { name: 'reason', label: 'Reason', stateKey: 'reason' }, layout: {} }
  const block = resolveBlockExpressions([written] as never, { state }, undefined, { stateSeeds: seeds })[0]! as unknown as { props: Record<string, unknown> }
  const C = TYPES[type]!
  return (
    <BehaviorSurfaceProvider
      surfaceId="t"
      onEvent={(e) => {
        const a = (e as { payload?: { action?: { key: string; value: unknown } } }).payload?.action
        if (a) setState((s) => ({ ...s, [a.key]: a.value }))
      }}
    >
      <C props={applied(type, block.props)} block={block} context={{}} />
      <button onClick={() => setState({ reason: '' })}>Clear</button>
    </BehaviorSurfaceProvider>
  )
}

describe.each(['input', 'textarea'])('%s with only stateKey', (type) => {
  it.each([['state holds the key', { reason: '' }], ['state has no such key yet', {}]])('keeps its field and its focus letter by letter: %s', (_name, initial) => {
    render(<Page type={type} initial={initial} />)
    const field = screen.getByLabelText('Reason') as HTMLInputElement
    field.focus()
    for (const text of ['r', 're', 'ref', 'refu', 'refund']) {
      fireEvent.change(field, { target: { value: text } })
      expect(screen.getByLabelText('Reason')).toBe(field)
      expect(document.activeElement).toBe(field)
      expect(field.value).toBe(text)
    }
  })
  it('shows what state already holds, and follows a change from outside', () => {
    render(<Page type={type} initial={{ reason: 'from the address' }} />)
    const field = screen.getByLabelText('Reason') as HTMLInputElement
    expect(field.value).toBe('from the address')
    fireEvent.click(screen.getByText('Clear'))
    expect(field.value).toBe('')
  })
})
