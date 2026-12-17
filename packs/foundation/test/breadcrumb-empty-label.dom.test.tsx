/**
 * A crumb whose label resolves empty (data still loading, the first frame)
 * is not drawn, and is not reported: it logged `items[1].label: is required`
 * in the console until the data arrived. It is drawn once it has a label.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyBlockProps, checkPropValue, type BlockPropDescriptor } from '@pwfabric/contracts'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { BreadcrumbBlock } from '../atoms/blocks/control/breadcrumb/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

const descriptors = (JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms', 'blocks', 'control', 'breadcrumb', 'manifest.json'), 'utf8')) as {
  definition: { props: BlockPropDescriptor[] }
}).definition.props

const LOADING = [{ label: 'Shop', href: '/' }, { href: '/product/1' }, { label: '', href: '/x' }]

function crumbs(items: unknown[]): string[] {
  const Comp = BreadcrumbBlock as unknown as React.FC<Record<string, unknown>>
  const p = { items }
  const { container } = render(
    <BehaviorSurfaceProvider surfaceId="t">
      <Comp props={applied('breadcrumb', p)} block={{ id: 'bc', type: 'breadcrumb', props: p, layout: {} }} context={{ interactionMode: 'live' }} />
    </BehaviorSurfaceProvider>,
  )
  const out = [...container.querySelectorAll('li')].map((li) => li.textContent ?? '')
  cleanup()
  return out
}

describe('breadcrumb: an item with no label yet', () => {
  it('is not reported by the prop check', () => {
    const issues: unknown[] = []
    applyBlockProps({ items: LOADING }, descriptors, (i) => issues.push(i))
    expect(issues).toEqual([])
    const items = descriptors.find((d) => d.name === 'items')!
    expect(checkPropValue(LOADING, items.jsonSchema as never, 'items')).toEqual([])
  })

  it('is not drawn; nothing warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(crumbs(LOADING).map((t) => t.trim())).toEqual(['Shop'])
    expect(warn).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it('is drawn once it has a label', () => {
    expect(crumbs([{ label: 'Shop', href: '/' }, { label: 'Linen shirt', href: '/product/1' }]).length).toBe(2)
  })

  it('no labelled item: no breadcrumb at all', () => {
    expect(crumbs([{ href: '/' }, { label: '' }])).toEqual([])
  })
})
