/**
 * The first frames of the form family and the modal (html()): the same
 * accessible tree the mounted blocks show, every value escaped. The fields'
 * values are written by mount (uncontrolled), so the compared receipts set none.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { draw } from './support/draw.js'
import { firstFrame, firstFrameHtml } from './support/first-frame.js'
import { accessibleTree } from './support/parity.js'
import type { Placed } from './support/draw.js'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

const cases: Record<string, Placed> = {
  input: { id: 'i', type: 'input', props: { name: 'email', type: 'email', label: 'Email', required: true, placeholder: 'you@example.com' } },
  textarea: { id: 'i', type: 'input', props: { name: 'note', type: 'textarea', label: 'Note' } },
  select: { id: 's', type: 'select', props: { name: 'plan', label: 'Plan', placeholder: 'Pick one', options: [{ label: 'Basic', value: 'basic' }, { label: 'Pro', value: 'pro' }] } },
  checkbox: { id: 'c', type: 'checkbox', props: { name: 'terms', label: 'I agree', required: true } },
  form: { id: 'f', type: 'form', props: { submitLabel: 'Send', showReset: true, resetLabel: 'Clear', secondaryLabel: 'Back' } },
  modal: { id: 'm', type: 'modal', props: { title: 'Hello', triggerLabel: 'Open', showCloseButton: true } },
}

describe('first frame of the form family and the modal', () => {
  for (const [name, block] of Object.entries(cases)) {
    it(`${name}: the first frame shows the tree the mounted block shows`, () => {
      const still = accessibleTree(firstFrame([block]))
      document.body.innerHTML = ''
      const live = accessibleTree(draw([block]).container)
      expect(still).toEqual(live)
      expect(still.length).toBeGreaterThan(0)
    })
  }

  it('hostile strings are escaped', () => {
    const evil = `<script>alert(1)</script>"&'`
    const html = firstFrameHtml([
      { id: 'f', type: 'form', props: { submitLabel: evil } },
      { id: 'i', type: 'input', props: { name: 'x', label: evil, placeholder: evil } },
      { id: 's', type: 'select', props: { name: 'y', label: evil, options: [{ label: evil, value: evil }] } },
      { id: 'm', type: 'modal', props: { title: evil, triggerLabel: evil } },
    ])
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })
})
