/**
 * A page opened at `#section`, scrolled by the visitor while the runner is
 * still on its way, in a real browser: only one lays out and scrolls.
 *
 * Chromium is Playwright's own when it is installed, else the machine's
 * Chrome. With neither, the tests are skipped, except in CI, where they fail.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { contentTypeOf } from '../../commands/lib/static-server.js'
import { assembleRepinned, makeValidApp, PACK_REL } from './helpers.js'

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 })

const browser: Browser | null = await chromium
  .launch()
  .catch(() => chromium.launch({ channel: 'chrome' }))
  .catch((e: unknown) => {
    if (process.env['CI']) throw e
    return null
  })
afterAll(() => browser?.close())

const APP = 'https://app.example.com'
const files: Record<string, ReadonlyMap<string, Uint8Array>> = {}

/** Where the page stands once the app runs, opened at `address`, with or without a turn of the wheel before the runner arrives. */
async function standsAt(router: 'hash' | 'path', address: string, wheel: boolean): Promise<{ before: number; after: number; section: number }> {
  const context = await (browser as Browser).newContext({ viewport: { width: 800, height: 600 } })
  try {
    let release: () => void = () => undefined
    const held = new Promise<void>((ok) => (release = ok))
    await context.route('**/*', async (route) => {
      let path = new URL(route.request().url()).pathname.slice(1)
      if (path === '' || path.endsWith('/')) path += 'index.html'
      const body = files[router]?.get(path)
      if (!body) return route.fulfill({ status: 404, body: '' })
      if (path.endsWith('.js') || path.endsWith('.mjs')) await held
      return route.fulfill({ contentType: contentTypeOf(path), body: Buffer.from(body) })
    })
    const page = await context.newPage()
    await page.goto(`${APP}${address}`, { waitUntil: 'commit' })
    await page.locator('#far').waitFor({ state: 'attached' })
    if (wheel) {
      await page.mouse.move(400, 300)
      await page.mouse.wheel(0, 700)
      await page.waitForFunction(() => window.scrollY > 0 && document.documentElement.getAttribute('data-pw-scrolled') !== '')
      await page.waitForTimeout(300)
    }
    const before = await page.evaluate(() => window.scrollY)
    release()
    // The runner takes the mark at its first draw.
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-pw-scrolled'))
    await page.waitForTimeout(500)
    return await page.evaluate((y) => ({ before: y, after: window.scrollY, section: Math.round((document.getElementById('far') as HTMLElement).getBoundingClientRect().top) }), before)
  } finally {
    await context.close()
  }
}

describe.skipIf(!browser)('a page opened at a section, on a slow connection', () => {
  beforeAll(async () => {
    const app = await makeValidApp()
    try {
      // The fixture's title, with its text as the element's id: a section to link to.
      const title = join(app.root, ...PACK_REL, 'atoms/blocks/text/title/component.tsx')
      await writeFile(title, (await readFile(title, 'utf8')).replace('<h1 ', '<h1 id={text} '))
      const section = (id: string) => ({ id, type: 'title', props: { text: id }, style: { minHeight: '3000px' } })
      await writeFile(join(app.root, 'app/surfaces/home.receipt.json'), JSON.stringify({ title: 'Home', blocks: [section('near'), section('far')] }))
      for (const router of ['hash', 'path'] as const) {
        const r = await assembleRepinned(app.root, { cacheDir: null, router })
        expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
        files[router] = r.files
      }
    } finally {
      await app.cleanup()
    }
  })

  it.each([
    ['hash', '/#/home#far'],
    ['path', '/#far'],
  ] as const)('%s routing: a visitor who scrolled stays, one who did not lands on the section', async (router, address) => {
    const still = await standsAt(router, address, false)
    expect(Math.abs(still.section)).toBeLessThan(5)
    const moved = await standsAt(router, address, true)
    expect(moved.before).toBeGreaterThan(0)
    expect(moved.after).toBe(moved.before)
    expect(Math.abs(moved.section)).toBeGreaterThan(300)
  })
})
