// @vitest-environment jsdom
/**
 * A block that is all hidden takes no room (the base stylesheet): its wrapper
 * is out of the layout, so a container's gap is not paid for it — and it is
 * still in the document, comes back with the attribute, and leaves every other
 * wrapper as it was.
 */
import '../../__tests__/dom-test-setup.js'
import { afterEach, describe, expect, it } from 'vitest'
import * as React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => cleanup())

const L = DEFAULT_BLOCK_LAYOUT
type P = { block: Block; props: Record<string, unknown>; children?: React.ReactNode }
let toggle: (hidden: boolean) => void = () => undefined
function Blink(): React.ReactElement {
  const [hidden, setHidden] = React.useState(true)
  toggle = setHidden
  return <p hidden={hidden}>here again</p>
}
const components = {
  form: ({ children }: P) => <form data-testid="form">{children}</form>,
  carry: ({ props }: P) => (
    <div hidden style={{ display: 'none' }}>
      <input type="hidden" name={String(props.name)} value={String(props.value)} readOnly />
    </div>
  ),
  field: ({ props }: P) => <input name={String(props.name)} defaultValue="typed" />,
  // What a mount block draws: its element, and its own root inside it.
  mounted: () => <div data-pw-mount="" dangerouslySetInnerHTML={{ __html: '<!--lit--><div hidden="" style="display:none"><input type="hidden" name="m" value="2"></div>' }} />,
  blink: Blink,
  found: () => <div ref={(el) => el?.setAttribute('hidden', 'until-found')}>found by the browser</div>,
  partly: () => (
    <>
      <p hidden>one</p>
      <p>two</p>
    </>
  ),
} as unknown as Partial<BlockComponentRegistry>

const block = (id: string, type: string, props: Record<string, unknown> = {}, more: Record<string, unknown> = {}): unknown => ({ id, type, layout: L, props, ...more })
function draw(children: unknown[], state: Record<string, unknown> = {}): (id: string) => string {
  const surface = { blocks: [block('f', 'form', {}, { children })], capabilities: [{ capability: 'platform/persistence', config: { initialState: state } }] } as never
  const { container } = render(<DataBoundSurfaceRenderer surface={surface} components={components} loadingStrategy="immediate" />)
  return (id) => getComputedStyle(container.querySelector(`[data-block-wrapper="${id}"]`) as Element).display
}

describe('a wrapper whose block is hidden', () => {
  it('is out of the layout, drawn by React or by a mount block, and its value is sent with the form', () => {
    const display = draw([block('c', 'carry', { name: 'plan', value: 'pro' }), block('m', 'mounted'), block('v', 'field', { name: 'email' })])
    expect([display('c'), display('m')]).toEqual(['none', 'none'])
    expect(display('v')).not.toBe('none')
    const sent = new FormData(document.querySelector('form') as HTMLFormElement)
    expect(Object.fromEntries(sent)).toEqual({ plan: 'pro', m: '2', email: 'typed' })
  })

  it('is back when the block is, and stays for a block that is hidden in part or until found', async () => {
    const display = draw([block('b', 'blink'), block('p', 'partly'), block('u', 'found')])
    expect(display('b')).toBe('none')
    await act(async () => toggle(false))
    expect(display('b')).not.toBe('none')
    expect([display('p'), display('u')]).not.toContain('none')
  })

  it('leaves `visibleWhen` as it was: a hidden step keeps its place in the form, its transition on the wrapper', () => {
    const display = draw([block('s', 'field', { name: 'step' }, { visibleWhen: '{{state.on}}', transition: { type: 'fade' } })], { on: true })
    expect(display('s')).not.toBe('none')
  })
})
