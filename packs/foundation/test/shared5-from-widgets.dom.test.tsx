/**
 * Shared pass 5 (widgets) — a fixed day's clocks, the like button's touch
 * target, and a nameless dropzone in a form.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FileDropzoneBlock, FILE_IN_FORM_WARNING } from '../atoms/blocks/form/file-dropzone/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type AnyBlock = React.FC<Record<string, unknown>>
function el(C: unknown, id: string, type: string, props: Record<string, unknown>, context: Record<string, unknown> = {}) {
  const Comp = C as AnyBlock
  return (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={() => {}}>
      <Comp props={applied(type, props)} block={{ id, type, props, layout: {} }} context={{ interactionMode: 'live', ...context }} />
    </BehaviorSurfaceProvider>
  )
}

describe('file-dropzone', () => {
  it('a dropzone with no name sends nothing, so it does not warn inside a form', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <form>
        {el(FileDropzoneBlock, 'dz', 'file-dropzone', { name: '', label: '' })}
      </form>
    )
    expect(warn.mock.calls.filter((c) => c[0] === FILE_IN_FORM_WARNING).length).toBe(0)
  })
})
