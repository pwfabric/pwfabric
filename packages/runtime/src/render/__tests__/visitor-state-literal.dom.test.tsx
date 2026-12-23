// @vitest-environment jsdom
/**
 * A value the visitor brought into page state (the address, the session) is
 * text, never an expression. The runner merges it into `initialState`, where
 * a value carrying `{{…}}` is a derived seed and is evaluated: an address
 * `?q={{dishes[0].secret}}` read the page's data into the field. The runner
 * names such keys (`visitorState`) and the renderer reads them as written.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, waitFor } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => cleanup())
const Text = ({ props }: { props: Record<string, unknown> }) => <div data-testid="t">{String(props.content ?? '')}</div>
const components: Partial<BlockComponentRegistry> = { text: Text as never }
const facade = { resolveBinding: async () => ({ items: [{ id: 'a', secret: 'hidden' }], total: 1, offset: 0, limit: 50, hasMore: false }) }
const page = (config: Record<string, unknown>) =>
  ({
    id: 'p',
    blocks: [{ id: 'x', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { content: 'q=[{{state.q}}]|n={{dishes.length}}' } }],
    capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'dishes', kind: 'entity', entityType: 'Dish' }], ...config } }],
  }) as never

describe('state the visitor brought is never an expression', () => {
  it('a visitor key holding an expression shows it as text', async () => {
    render(<DataBoundSurfaceRenderer surface={page({ initialState: { q: '{{dishes[0].secret}}' }, visitorState: ['q'] })} components={components} entityFacade={facade as never} />)
    await waitFor(() => expect(screen.getByTestId('t').textContent).toContain('n=1'))
    expect(screen.getByTestId('t').textContent).toBe('q=[{{dishes[0].secret}}]|n=1')
  })
  it('the author’s own derived seed is still evaluated (positive control)', async () => {
    render(<DataBoundSurfaceRenderer surface={page({ initialState: { q: '{{dishes[0].secret}}' } })} components={components} entityFacade={facade as never} />)
    await waitFor(() => expect(screen.getByTestId('t').textContent).toBe('q=[hidden]|n=1'))
  })
})
