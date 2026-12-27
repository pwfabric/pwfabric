/**
 * Which sites may show a built app in a frame, asked of a real browser: the
 * browser, not the build, enforces `frame-ancestors`.
 *
 * The built folder is served at https://app.example.com with the headers its
 * `_headers` file declares, and framed from other origins, all answered by the
 * test (nothing leaves the computer). Chromium is Playwright's own when it is
 * installed, else the machine's Chrome. With neither, the tests are skipped,
 * except in CI, where they fail.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type Browser } from 'playwright'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { headerPatternMatches, parseHeadersFile } from '../../commands/lib/static-server.js'
import { assemblePwapp } from '../../dev/assemble.js'
import { makeValidApp } from './helpers.js'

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
const LISTED = 'https://hub.example.com'
const OTHER = 'https://other.example.com'

/** The build's files and headers with this `frameAncestors` in the plan. */
async function built(frameAncestors: readonly string[] | undefined): Promise<ReadonlyMap<string, Uint8Array>> {
  const app = await makeValidApp()
  try {
    const plan = join(app.root, 'app/plan.json')
    const doc = JSON.parse(await readFile(plan, 'utf8')) as Record<string, unknown>
    await writeFile(plan, JSON.stringify({ ...doc, ...(frameAncestors ? { frameAncestors } : {}) }))
    const r = await assemblePwapp(app.root, { cacheDir: null })
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    return r.files
  } finally {
    await app.cleanup()
  }
}

/** Whether the app's page `path` is shown in a frame of a page of `site`. */
async function framed(files: ReadonlyMap<string, Uint8Array>, site: string, path = '/'): Promise<boolean> {
  const rules = parseHeadersFile(new TextDecoder().decode(files.get('_headers')))
  const context = await (browser as Browser).newContext()
  try {
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== APP) return route.fulfill({ contentType: 'text/html', body: `<iframe src="${APP}${path}"></iframe>` })
      let policy = ''
      for (const rule of rules) {
        if (!headerPatternMatches(rule.pattern, url.pathname)) continue
        for (const [name, value] of rule.headers) if (name.toLowerCase() === 'content-security-policy') policy = value
      }
      return route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': policy }, body: '<p id="app">the app</p>' })
    })
    const page = await context.newPage()
    await page.goto(site)
    const frame = page.frames().find((f) => f !== page.mainFrame())
    return (await frame?.locator('#app').count()) === 1
  } finally {
    await context.close()
  }
}

describe.skipIf(!browser)('a built app in a frame', () => {
  it('opens on the sites the plan lists and on no other', async () => {
    const files = await built([LISTED])
    expect(await framed(files, LISTED)).toBe(true)
    expect(await framed(files, OTHER)).toBe(false)
    expect(await framed(files, 'http://hub.example.com')).toBe(false)
    expect(await framed(files, 'https://sub.hub.example.com')).toBe(false)
    expect(await framed(files, LISTED, '/pwpack/media/guide.pdf')).toBe(true)
    expect(await framed(files, OTHER, '/pwpack/media/guide.pdf')).toBe(false)
  })

  it('opens on none without a list', async () => {
    const files = await built(undefined)
    expect(await framed(files, LISTED)).toBe(false)
    expect(await framed(files, LISTED, '/pwpack/media/guide.pdf')).toBe(false)
  })
})
