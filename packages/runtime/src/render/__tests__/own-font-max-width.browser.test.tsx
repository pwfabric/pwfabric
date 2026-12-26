/**
 * A `maxWidth` in `ch` in a real browser: how wide a character is depends on
 * the font the block is drawn in, and jsdom lays nothing out.
 *
 * Chromium is Playwright's own when it is installed, else the machine's
 * Chrome. With neither, the tests are skipped, except in CI, where they fail.
 */
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SurfaceRenderer } from '../renderer.js'

const browser: Browser | null = await chromium
  .launch()
  .catch(() => chromium.launch({ channel: 'chrome' }))
  .catch((e: unknown) => {
    if (process.env['CI']) throw e
    return null
  })
let page: Page
beforeAll(async () => {
  if (browser) page = await browser.newPage()
}, 60_000)
afterAll(() => browser?.close(), 60_000)

type Of = { block: { id: string; style?: React.CSSProperties }; props: { text?: string; direction?: string; align?: string }; children?: React.ReactNode }
const LONG = 'A heading long enough to need more than one line at any width tried here'
const components = {
  // The theme's size and face, on the block's root only.
  heading: ({ block, props }: Of) => (
    <h1 id={block.id} style={{ margin: 0, width: '100%', fontFamily: 'monospace', fontSize: 'var(--big)', ...block.style }}>{props.text ?? LONG}</h1>
  ),
  container: ({ props, children }: Of) => <div style={{ display: 'flex', flexDirection: props.direction as 'row', alignItems: props.align }}>{children}</div>,
}

/** Left edge and width of the heading and its wrapper, and the width of one `0` in the heading's font. */
async function measure(blocks: unknown[], width = 1200): Promise<{ left: number; width: number; wrapper: number; ch: number; page: number }> {
  await page.setViewportSize({ width, height: 800 })
  const html = renderToStaticMarkup(<SurfaceRenderer surface={{ blocks } as never} components={components as never} viewport="lg" />)
  await page.setContent(`<!doctype html><body style="margin:0;--big:48px;font:16px sans-serif">${html}`)
  return page.evaluate(() => {
    const h = document.getElementById('h') as HTMLElement
    const zero = document.createElement('span')
    zero.style.cssText = 'position:absolute;white-space:pre'
    zero.textContent = '0'.repeat(100)
    h.append(zero)
    const ch = zero.getBoundingClientRect().width / 100
    zero.remove()
    const box = h.getBoundingClientRect()
    const wrapper = document.querySelector('[data-block-wrapper="h"]') as HTMLElement
    return { left: box.left, width: box.width, wrapper: wrapper.getBoundingClientRect().width, ch, page: document.documentElement.scrollWidth }
  })
}
const heading = (style: object, props: object = {}): object => ({ id: 'h', type: 'heading', props, style })
const inside = (props: object, ...children: object[]): object => ({ id: 'c', type: 'container', props, children })

describe.skipIf(!browser)('maxWidth in ch, on a block whose font is the theme’s', () => {
  it.each([
    ['at the top of the page', [heading({ maxWidth: '20ch' })]],
    ['in a column', [inside({ direction: 'column' }, heading({ maxWidth: '20ch' }))]],
    ['in a row', [inside({ direction: 'row' }, heading({ maxWidth: '20ch' }))]],
    ['with a fontSize of its own', [heading({ maxWidth: '20ch', fontSize: '30px' })]],
    ['with a fontSize in em, counted once', [heading({ maxWidth: '20ch', fontSize: '2em' })]],
    ['per breakpoint', [heading({ maxWidth: { xs: '10ch', md: '20ch' } })]],
    ['short text: fills up to it', [heading({ maxWidth: '20ch' }, { text: 'Hi' })]],
    ['of a wrapper that fills', [inside({ direction: 'column' }, heading({ maxWidth: '20ch', flex: '1 1 auto' }))]],
  ])('%s: 20 characters of the block’s own font', async (_name, blocks) => {
    const m = await measure(blocks)
    expect(m.width).toBeCloseTo(20 * m.ch, 0)
    expect(m.wrapper).toBeCloseTo(m.width, 0)
    expect(m.left).toBe(0)
  })

  it.each([
    ['its own auto margins', [heading({ maxWidth: '20ch', margin: '0 auto' })]],
    ['a centred column', [inside({ direction: 'column', align: 'center' }, heading({ maxWidth: '20ch' }))]],
  ])('is centred by %s', async (_name, blocks) => {
    const m = await measure(blocks)
    expect(m.width).toBeCloseTo(20 * m.ch, 0)
    expect(m.left).toBeCloseTo((1200 - m.width) / 2, 0)
  })

  it.each([
    ['at the top of the page', [heading({ maxWidth: '20ch' })]],
    ['in a row', [inside({ direction: 'row' }, heading({ maxWidth: '20ch' }))]],
  ])('narrows with a small screen, %s', async (_name, blocks) => {
    const m = await measure(blocks, 320)
    expect(m.width).toBe(320)
    expect(m.page).toBe(320)
  })

  it('a breakpoint in other units keeps them', async () => {
    const blocks = [heading({ maxWidth: { xs: '10ch', md: '500px' } })]
    expect((await measure(blocks)).width).toBe(500)
    const phone = await measure(blocks, 600)
    expect(phone.width).toBeCloseTo(10 * phone.ch, 0)
  })

  it('a hidden block stays hidden', async () => {
    expect((await measure([{ ...heading({ maxWidth: '20ch' }), layout: { hideOn: ['xl', 'lg'] } }])).wrapper).toBe(0)
  })
})
