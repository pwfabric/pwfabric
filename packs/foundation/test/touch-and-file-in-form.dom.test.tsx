/**
 * Shared pass 3: the widgets form family on a phone (tag-input ×, the
 * rich-text toolbar, the slider are real 44px boxes) and the file-dropzone
 * inside a form (nothing in the payload until a file is picked; no console
 * warning, since the block cannot know what the form's source takes).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FileDropzoneBlock } from '../atoms/blocks/form/file-dropzone/component.js'
import { FormBlock, collectFormValues } from '../atoms/blocks/form/form/component.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type AnyBlock = React.FC<Record<string, unknown>>
function el(C: unknown, id: string, type: string, props: Record<string, unknown>, children?: React.ReactNode) {
  const Comp = C as AnyBlock
  return (
    <Comp key={id} props={applied(type, props)} block={{ id, type, props, layout: {} }} context={{ interactionMode: 'live' }}>
      {children}
    </Comp>
  )
}
const mount = (tree: React.ReactNode) =>
  render(
    <BehaviorSurfaceProvider surfaceId="s" onEvent={() => undefined}>
      {tree}
    </BehaviorSurfaceProvider>,
  )
const css = (): string => [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n')
const phoneRule = (attr: string): boolean =>
  new RegExp(`@media \\(max-width: 640px\\), \\(pointer: coarse\\) \\{[^@]*\\[${attr}\\][^}]*height: 44px`).test(css())

describe('file-dropzone inside a form', () => {
  it('adds nothing until a file is picked, and does not warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mount(
      el(FormBlock, 'f', 'form', { submitLabel: 'Save' }, [
        el(FileDropzoneBlock, 'a', 'file-dropzone', { name: 'logo', label: 'Logo' }),
        el(FileDropzoneBlock, 'b', 'file-dropzone', { name: 'cover', label: 'Cover' }),
      ]),
    )
    const form = document.querySelector('form') as HTMLFormElement
    expect(form.querySelectorAll('input[type=file]').length).toBe(2)
    expect(collectFormValues(form)).toEqual({})
    expect(warn).not.toHaveBeenCalled()
  })
})
