// @vitest-environment jsdom
/** now() and today() are kept current: resolved again at every minute, only on a page that reads them (5.3). */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup, screen, act } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const Text = ({ props }: { props: Record<string, unknown> }) => <p data-testid="t">{String(props['text'] ?? '')}</p>
const components: Partial<BlockComponentRegistry> = { text: Text as never }
const page = { id: 'p', blocks: [{ id: 't', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { text: '{{now()}}' } }] } as never

describe('the clock on the page', () => {
  it('moves on at the next minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] })
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 30))
    render(<DataBoundSurfaceRenderer surface={page} components={components} interactionMode="live" loadingStrategy="immediate" />)
    expect(screen.getByTestId('t').textContent).toBe('2026-12-31T23:59')
    await act(async () => { vi.advanceTimersByTime(31_000) })
    expect(screen.getByTestId('t').textContent).toBe('2027-01-01T00:00')
    await act(async () => { vi.advanceTimersByTime(60_000) })
    expect(screen.getByTestId('t').textContent).toBe('2027-01-01T00:01')
  })
})
