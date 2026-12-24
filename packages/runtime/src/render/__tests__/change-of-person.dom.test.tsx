// @vitest-environment jsdom
/**
 * ANOTHER PERSON ON AN OPEN PAGE. When the host's `identity` changes from one
 * person to another, or to nobody, nothing read as the person who left is
 * drawn again: not their rows (polled or not), not an answer still on its way,
 * not what they left in page state. The page starts anew for whoever is here.
 *
 * @module @pwfabric/runtime/render/__tests__/change-of-person.dom
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as React from 'react'
import { act, render, cleanup, screen, waitFor } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

type P = { block: Block; props: Record<string, unknown> }

/** Every text the page committed, in order. */
let drawn: string[]
const Text = ({ block, props }: P) => {
  const text = String(props.text ?? '')
  React.useLayoutEffect(() => {
    drawn.push(text)
  })
  return (
    <div data-testid={block.id}>
      {text}
      <input data-testid="typed" />
    </div>
  )
}
const components: Partial<BlockComponentRegistry> = { text: Text as never }

/** Each request made, answered by the test. */
let asked: Array<{ answer: (rows: unknown[]) => Promise<void> }>

beforeEach(() => {
  drawn = []
  asked = []
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise((resolve) => {
          asked.push({
            answer: async (rows) => {
              await act(async () => {
                resolve({ ok: true, status: 200, statusText: '', json: async () => ({ data: rows }) })
                await new Promise((r) => setTimeout(r, 0))
              })
            },
          })
        })
    ) as never
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const page = (source: Record<string, unknown> = {}) =>
  ({
    id: 'orders',
    blocks: [
      {
        id: 'probe',
        type: 'text',
        layout: DEFAULT_BLOCK_LAYOUT,
        props: { text: '{{me.id}}|{{orders[0].owner}}|{{state.first}}' },
      },
    ],
    capabilities: [
      {
        capability: 'platform/persistence',
        config: {
          initialState: { first: '{{orders[0].owner}}' },
          dataSources: [{ id: 'orders', kind: 'rest', endpoint: 'http://h/api/orders', returns: 'data', ...source }],
        },
      },
    ],
  }) as never

const host = (user: Record<string, unknown> | null, pending = false) =>
  ({ state: { signedIn: user !== null, user, methods: [], registration: 'open', error: null, ...(pending ? { pending } : {}) } }) as never
const person = (id: string, more: Record<string, unknown> = {}) => host({ id, roles: [], ...more })

/** The page's text; `loading` while its loading frame is up. */
const text = (): string => screen.queryByTestId('probe')?.textContent ?? 'loading'

function open(identity: unknown, surface = page()) {
  const el = (who: unknown) => (
    <DataBoundSurfaceRenderer surface={surface} components={components} interactionMode="live" identity={who as never} />
  )
  const view = render(el(identity))
  return { become: (who: unknown) => view.rerender(el(who)) }
}

describe('another person on an open page', () => {
  // An interval that never comes round here: what is seen is the change itself.
  for (const [name, source] of [
    ['a polled source', { refreshInterval: 600_000 }],
    ['a source asked once', {}],
  ] as const) {
    it(`${name}: the rows of the person before are in no frame of the next, who is asked for at once`, async () => {
      const { become } = open(person('ada'), page(source))
      await asked[0]!.answer([{ owner: 'ada' }])
      expect(text()).toBe('ada|ada|ada')

      drawn = []
      become(person('bora'))
      expect(text()).toBe('loading')
      await waitFor(() => expect(asked).toHaveLength(2))
      await asked[1]!.answer([{ owner: 'bora' }])
      expect(text()).toBe('bora|bora|bora')
      expect(drawn.filter((t) => t.includes('ada'))).toEqual([])
    })
  }

  for (const [name, nobody] of [
    ['a sign-out', host(null)],
    ['a host that stops giving an identity', undefined],
  ] as const) {
    it(`nobody: ${name} draws none of the rows either`, async () => {
      const { become } = open(person('ada'))
      await asked[0]!.answer([{ owner: 'ada' }])
      drawn = []
      become(nobody)
      expect(text()).toBe('loading')
      await waitFor(() => expect(asked).toHaveLength(2))
      expect(drawn.filter((t) => t.includes('ada'))).toEqual([])
    })
  }

  it('an answer still on its way for the person before is not drawn for the next', async () => {
    const { become } = open(person('ada'))
    become(person('bora'))
    await waitFor(() => expect(asked).toHaveLength(2))
    await asked[0]!.answer([{ owner: 'ada' }])
    expect(text()).toBe('loading')
    await asked[1]!.answer([{ owner: 'bora' }])
    expect(text()).toBe('bora|bora|bora')
  })

  it('what the person before typed goes with them', async () => {
    const { become } = open(person('ada'))
    await asked[0]!.answer([])
    ;(screen.getByTestId('typed') as HTMLInputElement).value = 'a secret of ada'
    become(person('bora'))
    await waitFor(() => expect(asked).toHaveLength(2))
    await asked[1]!.answer([])
    expect((screen.getByTestId('typed') as HTMLInputElement).value).toBe('')
  })

  it('two people the host gives no id for are told apart by their address', async () => {
    const { become } = open(person('', { email: 'ada@h' }))
    await asked[0]!.answer([{ owner: 'ada' }])
    become(person('', { email: 'bora@h' }))
    expect(text()).toBe('loading')
  })

  it('is seen across a moment in which the host does not know', async () => {
    const { become } = open(person('ada'))
    await asked[0]!.answer([{ owner: 'ada' }])
    become(host(null, true))
    become(person('bora'))
    expect(text()).toBe('loading')
  })
})

describe('the same page, kept', () => {
  const kept = async (from: unknown, to: unknown): Promise<void> => {
    const { become } = open(from)
    await asked[0]!.answer([{ owner: 'x' }])
    const input = screen.getByTestId('typed') as HTMLInputElement
    input.value = 'typed'
    become(to)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5))
    })
    expect(screen.getByTestId('typed')).toBe(input)
    expect(text()).toContain('|x|x')
    expect(asked).toHaveLength(1)
  }
  it('for the same person with a new name or a renewed session', () => kept(person('ada'), person('ada', { name: 'Ada' })))
  it('when a visitor signs in: what nobody had read or typed is no one else\'s', () => kept(host(null), person('ada')))
  it('when the host learns who was here all along', () => kept(host(null, true), person('ada')))
})
