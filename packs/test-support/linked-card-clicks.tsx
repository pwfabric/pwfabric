/**
 * A linked card in a real browser: which element a click reaches is decided by
 * painting order and pointer-events, and jsdom has neither.
 *
 * The card's markup is clicked in Chromium: Playwright's own when it is
 * installed, else the machine's Chrome. With neither, the tests are skipped,
 * except in CI, where they fail.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as React from 'react'
import { chromium, type Browser, type Page } from 'playwright'

const browser: Browser | null = await chromium
  .launch()
  .catch(() => chromium.launch({ channel: 'chrome' }))
  .catch((e: unknown) => {
    if (process.env['CI']) throw e
    return null
  })
let page: Page
beforeAll(async () => {
  if (browser) page = await browser.newPage({ viewport: { width: 900, height: 700 } })
}, 60_000)
afterAll(() => browser?.close(), 60_000)

const row: React.CSSProperties = { height: 40 }
/** What the card under test holds. */
export const LinkedCardContent = (): React.ReactElement => (
  <>
    <p id="plain" style={{ ...row, margin: 0 }}>Plain text</p>
    <div id="positioned" style={{ ...row, position: 'relative' }}>
      <img id="picture" alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
    </div>
    <div id="raised" style={{ ...row, position: 'relative', zIndex: 5 }}>On a layer of its own</div>
    <div id="moved" style={{ ...row, transform: 'translateY(0)' }}>
      <button id="moved-button" type="button">Save</button>
    </div>
    <div id="mixed" style={{ ...row, position: 'relative' }}>
      <button id="button" type="button">Save</button>
      <a id="link" href="#own">Own link</a>
      <label id="label" style={{ position: 'relative' }}><input id="box" type="checkbox" /> Keep</label>
    </div>
    <div style={{ position: 'relative', height: 90 }}>
      <div id="menu" role="menu" style={{ position: 'absolute', zIndex: 300, padding: 20 }}>
        <button id="item" type="button" role="menuitem">Item</button>
      </div>
    </div>
    <div id="backdrop" style={{ position: 'fixed', left: 500, top: 0, width: 300, height: 300, zIndex: 500 }} />
    <div id="dialog" role="dialog" style={{ position: 'fixed', left: 550, top: 50, width: 200, height: 200, zIndex: 500 }}>
      <p id="dialog-text">Dialog text</p>
    </div>
  </>
)

/** Clicks a point inside the element and says what the click reached and where the page went. */
async function click(id: string, at: { x: number; y: number }): Promise<{ hit: string; hash: string }> {
  await page.evaluate(() => {
    history.replaceState(null, '', '#')
    document.addEventListener(
      'click',
      (e) => {
        const t = e.target as Element
        document.title = t.hasAttribute('data-pw-card-cover') ? 'cover' : t.id
      },
      { capture: true, once: true },
    )
  })
  const box = await page.locator(`#${id}`).boundingBox()
  if (!box) throw new Error(`#${id} is not on the page`)
  await page.mouse.click(box.x + at.x, box.y + at.y)
  return page.evaluate(() => ({ hit: document.title, hash: location.hash }))
}

/** `frame` writes the markup of a card (`href: '#card'`) around {@link LinkedCardContent}. */
export function linkedCardClicks(name: string, frame: () => string): void {
  describe.skipIf(!browser)(`${name}: a click on a linked card`, () => {
    beforeAll(async () => {
      await page.setContent(`<!doctype html><body style="margin:0"><div style="width:400px">${frame()}</div>`)
    })

    it.each(['plain', 'positioned', 'raised', 'moved', 'mixed'])('opens the card on #%s', async (id) => {
      expect(await click(id, { x: 300, y: 20 })).toEqual({ hit: 'cover', hash: '#card' })
    })

    it.each(['button', 'moved-button', 'item'])('leaves the button #%s its own click', async (id) => {
      expect(await click(id, { x: 5, y: 5 })).toEqual({ hit: id, hash: '' })
    })

    it('leaves a link and a label inside the card their own click', async () => {
      expect(await click('link', { x: 5, y: 5 })).toEqual({ hit: 'link', hash: '#own' })
      const label = await page.locator('#label').boundingBox()
      expect((await click('label', { x: (label?.width ?? 0) - 4, y: 8 })).hash).toBe('')
      expect(await page.locator('#box').isChecked()).toBe(true)
    })

    it('leaves an open menu, a dialog and its backdrop the pointer', async () => {
      expect(await click('menu', { x: 4, y: 4 })).toEqual({ hit: 'menu', hash: '' })
      expect(await click('backdrop', { x: 10, y: 10 })).toEqual({ hit: 'backdrop', hash: '' })
      expect(await click('dialog-text', { x: 5, y: 5 })).toEqual({ hit: 'dialog-text', hash: '' })
    })

    it('leaves the text of an open dialog selectable', async () => {
      await page.locator('#dialog-text').dblclick({ position: { x: 10, y: 8 } })
      expect((await page.evaluate(() => getSelection()?.toString() ?? '')).trim()).toBe('Dialog')
    })
  })
}
