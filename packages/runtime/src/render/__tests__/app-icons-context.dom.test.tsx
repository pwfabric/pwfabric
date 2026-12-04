// @vitest-environment jsdom
/**
 * The app's own icons (`project.json` `icons`, from app/icons): the host
 * hands them to the renderer, and every block's context carries them as
 * `context.icons`, through the data-bound renderer as through a plain one.
 */
import '../../__tests__/dom-test-setup.js'
import { afterEach, describe, expect, it } from 'vitest'
import * as React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { DataBoundSurfaceRenderer } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponentRegistry, BlockContext } from '../types.js'

afterEach(cleanup)

const Glyph = ({ block, context }: { block: Block; context: BlockContext }) => <p data-testid={block.id}>{JSON.stringify(context.icons ?? null)}</p>
const components = { glyph: Glyph } as unknown as BlockComponentRegistry
const surface = { id: 's', blocks: [{ id: 'g', type: 'glyph', layout: DEFAULT_BLOCK_LAYOUT, props: {} }] }

describe('context.icons', () => {
  it("hands every block the app's own icons", () => {
    const icons = { qr: ['<rect width="5" height="5" x="3" y="3"/>'] }
    render(<DataBoundSurfaceRenderer surface={surface as never} components={components} loadingStrategy="immediate" icons={icons} />)
    expect(screen.getByTestId('g').textContent).toBe(JSON.stringify(icons))
  })

  it('is absent when the app draws none', () => {
    render(<DataBoundSurfaceRenderer surface={surface as never} components={components} loadingStrategy="immediate" />)
    expect(screen.getByTestId('g').textContent).toBe('null')
  })
})
