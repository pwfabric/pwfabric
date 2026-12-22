// @vitest-environment jsdom
/**
 * A page with no capability resolves its expressions: it went to the
 * passthrough renderer, which resolves none, and drew `Today {{today()}}`.
 */
import '../../__tests__/dom-test-setup.js'
import { it, expect } from 'vitest'
import * as React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_BLOCK_LAYOUT } from '@pwfabric/core'
import type { Block } from '@pwfabric/core'
import { DataBoundSurfaceRenderer, surfaceNeedsDataBinding } from '../DataBoundSurfaceRenderer.js'
import type { BlockComponent } from '../types.js'

const Text = (({ block, props }: { block: Block; props: Record<string, unknown> }) => <p data-testid={block.id}>{String(props.text ?? '')}</p>) as unknown as BlockComponent

it('a page with no capabilities resolves {{today()}}', async () => {
  const surface = { blocks: [{ id: 't', type: 'text', layout: DEFAULT_BLOCK_LAYOUT, props: { text: 'Today {{today()}} / {{number(3)}}' } }] } as never
  expect(surfaceNeedsDataBinding(surface)).toBe(true)
  render(<DataBoundSurfaceRenderer surface={surface} components={{ text: Text } as never} interactionMode="live" />)
  await waitFor(() => expect(screen.queryByTestId('t')).not.toBeNull())
  expect(screen.getByTestId('t').textContent).not.toContain('{{')
})
