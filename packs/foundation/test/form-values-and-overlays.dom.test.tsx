/**
 * Interactive form controls and overlays. One
 * describe per behaviour.
 *
 * The form family's contract is the one `form.form` reads: `new FormData(form)`
 * at submit. A control whose value never reaches a NAMED form element is not
 * submitted, whatever it shows (otp-input, tag-input, combobox,
 * rich-text-editor, file-dropzone, toggle).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as React from 'react'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { FileDropzoneBlock } from '../atoms/blocks/form/file-dropzone/component.js'
import { SliderBlock } from '../atoms/blocks/form/slider/component.js'
import { applied } from '../../test-support/applied-props.js'

const here = dirname(fileURLToPath(import.meta.url))

/**
 * jsdom has no DataTransfer, and its file input accepts only a GENUINE FileList.
 * The stub below is what a browser provides: `new DataTransfer()`, `items.add`,
 * and `.files` as a real FileList (built through jsdom's own FileList impl).
 */
const req = createRequire(import.meta.url)
const idl = req('jsdom/lib/jsdom/living/generated/utils.js')
function realFileList(files: File[]): FileList {
  const probe = document.createElement('input')
  probe.type = 'file'
  const wrapper = probe.files as FileList
  const impl = idl.implForWrapper(wrapper)
  for (const f of files) impl.push(idl.implForWrapper(f))
  return wrapper
}
class BrowserDataTransfer {
  private list: File[] = []
  items = { add: (f: File) => void this.list.push(f) }
  get files(): FileList {
    return realFileList(this.list)
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.style.overflow = ''
})

type Ev = { type: string; blockId?: string; payload?: Record<string, unknown> }
type AnyBlock = React.FC<Record<string, unknown>>

function el(
  C: unknown,
  id: string,
  type: string,
  props: Record<string, unknown>,
  children?: React.ReactNode,
  context: Record<string, unknown> = {},
) {
  const Comp = C as AnyBlock
  return (
    <Comp key={id} props={applied(type, props)} block={{ id, type, props, layout: {} }} context={context}>
      {children}
    </Comp>
  )
}

function mount(tree: React.ReactNode): { events: Ev[]; rerender: (t: React.ReactNode) => void } {
  const events: Ev[] = []
  const wrapIn = (t: React.ReactNode) => (
    <BehaviorSurfaceProvider surfaceId="t" onEvent={(e) => events.push(e as Ev)}>
      {t}
    </BehaviorSurfaceProvider>
  )
  const r = render(wrapIn(tree))
  return { events, rerender: (t) => r.rerender(wrapIn(t)) }
}

/** What `form.form` would submit: FormData of the nearest (only) form. */
function formValues(): Record<string, FormDataEntryValue[]> {
  const form = document.querySelector('form') as HTMLFormElement
  const out: Record<string, FormDataEntryValue[]> = {}
  for (const [k, v] of new FormData(form).entries()) (out[k] ??= []).push(v)
  return out
}

const inForm = (...children: React.ReactNode[]) => <form>{children}</form>

// ── otp-input ────────────────────────────────────────────────────────────

// ── tag-input ────────────────────────────────────────────────────────

// ── combobox ─────────────────────────────────────────────────────────

// ── rich-text-editor ─────────────────────────────────────────────────

// ── file-dropzone ────────────────────────────────────────────────────────

describe('file-dropzone includes dropped files', () => {
  beforeEach(() => vi.stubGlobal('DataTransfer', BrowserDataTransfer))
  it('a dropped file lands in the named file input and is announced', () => {
    const { events } = mount(inForm(el(FileDropzoneBlock, 'fd', 'file-dropzone', { name: 'avatar', label: 'Avatar' })))
    const file = new File(['x'], 'me.png', { type: 'image/png' })
    const zone = screen.getByRole('button', { name: 'Avatar' })
    fireEvent.drop(zone, { dataTransfer: { files: [file], types: ['Files'] } })
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    expect(input.files?.[0]?.name).toBe('me.png')
    expect(events.some((e) => e.type === 'input:change' && (e.payload?.names as string[])?.includes('me.png'))).toBe(true)
  })

  it('a file over maxSizeMb or of the wrong type is refused with a visible message', () => {
    mount(inForm(el(FileDropzoneBlock, 'fd', 'file-dropzone', { name: 'avatar', label: 'Avatar', accept: 'image/png', maxSizeMb: 1 })))
    const big = new File([new Uint8Array(2 * 1024 * 1024)], 'big.png', { type: 'image/png' })
    fireEvent.drop(screen.getByRole('button', { name: 'Avatar' }), { dataTransfer: { files: [big] } })
    expect(screen.getByRole('alert').textContent).toMatch(/big\.png/)
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    expect(input.files?.length ?? 0).toBe(0)
    expect(formValues().avatar ?? []).not.toContainEqual(expect.objectContaining({ name: 'big.png' }))
    const pdf = new File(['x'], 'cv.pdf', { type: 'application/pdf' })
    fireEvent.drop(screen.getByRole('button', { name: 'Avatar' }), { dataTransfer: { files: [pdf] } })
    expect(screen.getByRole('alert').textContent).toMatch(/cv\.pdf/)
  })
  it('a form reset clears the names and the refusals it shows, and says so', () => {
    const { events } = mount(inForm(el(FileDropzoneBlock, 'fd', 'file-dropzone', { name: 'avatar', label: 'Avatar', accept: 'image/png', multiple: true })))
    const zone = screen.getByRole('button', { name: 'Avatar' })
    const files = [new File(['x'], 'me.png', { type: 'image/png' }), new File(['x'], 'cv.pdf', { type: 'application/pdf' })]
    fireEvent.drop(zone, { dataTransfer: { files } })
    expect(zone.textContent).toContain('me.png')
    expect(screen.getByRole('alert').textContent).toContain('cv.pdf')
    act(() => (document.querySelector('form') as HTMLFormElement).reset())
    expect(zone.textContent).not.toContain('me.png')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(events.filter((e) => e.type === 'input:change').at(-1)?.payload?.names).toEqual([])
  })
  it('names the accepted types in plain words, never the raw accept string', () => {
    mount(inForm(el(FileDropzoneBlock, 'fd', 'file-dropzone', { name: 'avatar', label: 'Avatar', accept: 'image/png,image/jpeg', maxSizeMb: 5 })))
    const zone = screen.getByRole('button', { name: 'Avatar' })
    expect(zone.textContent).toContain('PNG or JPEG')
    expect(zone.textContent).not.toContain('image/')
  })
})

// ── toggle ───────────────────────────────────────────────────────────

// ── slider ───────────────────────────────────────────────────────────────

describe('slider', () => {
  it('stateKey, no "Value" fallback, number-typed, bound value re-selects', () => {
    const { events, rerender } = mount(inForm(el(SliderBlock, 'sl', 'slider', { name: 'vol', stateKey: 'vol', value: 10 })))
    expect(screen.queryByText('Value')).toBeNull()
    const range = document.querySelector('input[type=range]') as HTMLInputElement
    expect(range.getAttribute('data-pw-value-type')).toBe('number')
    fireEvent.change(range, { target: { value: '40' } })
    const last = events.filter((e) => e.type === 'input:change').pop()
    expect(last?.payload?.action).toEqual({ type: 'setState', key: 'vol', value: 40 })
    rerender(inForm(el(SliderBlock, 'sl', 'slider', { name: 'vol', value: 70 })))
    expect(formValues().vol).toEqual(['70'])
  })
})

// ── like-button ─────────────────────────────────────────────────────────

// ── drawer ─────────────────────────────────────────────────────────

// ── modal ──────────────────────────────────────────────────────────

// ── command-palette ────────────────────────────────────────────────

// ── fallback text ────────────────────────────────────────────────

// ── Focus rings ──────────────────────────────────────────────────────────────

// An "add" dialog must open from a button elsewhere on the page and close after
// the save, so its open state is bindable rather than private.

// ── combobox search folds Turkish I ──────────────────────────────────

