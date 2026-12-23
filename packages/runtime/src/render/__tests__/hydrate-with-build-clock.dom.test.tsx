// @vitest-environment jsdom
/**
 * A frame drawn at build time is hydrated with the BUILD's clock, then the
 * update without it brings the visitor's day. React never rewrites an
 * attribute that differed at hydration: `max: "{{today()}}"` stayed the build
 * day, and the form refused today from the day after the build.
 */
import '../../__tests__/dom-test-setup.js'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { act } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry } from '../types.js'

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})
const L = DEFAULT_BLOCK_LAYOUT
const DateField = ({ props }: { props: Record<string, unknown> }) => <input type="date" name="d" max={String(props['max'] ?? '')} data-testid="d" />
const components: Partial<BlockComponentRegistry> = { field: DateField as never }
const surface = { id: 'p', blocks: [{ id: 'd', type: 'field', layout: L, props: { max: '{{today()}}' } }] } as never
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

describe('a frame from the build, hydrated a day later', () => {
  it('draws today in an attribute after hydration, never the build day', async () => {
    const built = new Date(Date.now() - 3 * 864e5)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(built)
    const html = renderToString(<DataBoundSurfaceRenderer surface={surface} components={components} loadingStrategy="immediate" clock={built.getTime()} />)
    vi.useRealTimers()
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.appendChild(host)
    expect(host.querySelector('input')!.getAttribute('max')).toBe(iso(built))
    const errors: unknown[] = []
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => {
      root = hydrateRoot(host, <DataBoundSurfaceRenderer surface={surface} components={components} loadingStrategy="immediate" clock={built.getTime()} />, { onRecoverableError: (e) => errors.push(e) })
    })
    // the update after hydration: the visitor's clock
    await act(async () => {
      root.render(<DataBoundSurfaceRenderer surface={surface} components={components} loadingStrategy="immediate" />)
    })
    expect(host.querySelector('input')!.getAttribute('max')).toBe(iso(new Date()))
    expect(errors).toEqual([])
    act(() => root.unmount())
  })
  it("the build frame has no clock (0): empty there and at hydration, the visitor's day after", async () => {
    const html = renderToString(<DataBoundSurfaceRenderer surface={surface} components={components} loadingStrategy="immediate" clock={0} />)
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.appendChild(host)
    expect(host.querySelector('input')!.getAttribute('max')).toBe('')
    const errors: unknown[] = []
    let root!: ReturnType<typeof hydrateRoot>
    await act(async () => {
      root = hydrateRoot(host, <DataBoundSurfaceRenderer surface={surface} components={components} loadingStrategy="immediate" clock={0} />, { onRecoverableError: (e) => errors.push(e) })
    })
    await act(async () => {
      root.render(<DataBoundSurfaceRenderer surface={surface} components={components} loadingStrategy="immediate" />)
    })
    expect(host.querySelector('input')!.getAttribute('max')).toBe(iso(new Date()))
    expect(errors).toEqual([])
    act(() => root.unmount())
  })
})
