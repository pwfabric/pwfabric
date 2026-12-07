/**
 * A fragment-only link (`#main`, a skip link) in a path-routed build: on a
 * page it is written onto that page's own address (`/pricing/#main`, envelope
 * §3), so the first frame does not follow `<base href>` to the entry page; on
 * the not-found page, which has no address of its own (it is served wherever
 * nothing is), it stays `#main`. Written onto the not-found page's key it was
 * `/not-found/#main`, an address the build does not serve, and `pwf check
 * --links` failed every 404 document.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assemblePwapp } from '../../dev/assemble.js'
import { brokenLinks } from '../../commands/check.js'
import { readBuiltOutput } from '../../commands/lib/built-output.js'
import { PACK_REL, makeApp, text } from './helpers.js'

vi.setConfig({ testTimeout: 90_000 })

let cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.map((c) => c()))
  cleanups = []
})

async function put(root: string, rel: string, doc: unknown): Promise<void> {
  const path = join(root, ...rel.split('/'))
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, typeof doc === 'string' ? doc : JSON.stringify(doc))
}

/**
 * The k-app with a block drawing a skip link of its own (`<a href="#main">`,
 * as a navbar's `skipTo` does) and a link from its `href` prop (`#top`), on
 * two pages and the not-found page; in English and German when `locales`.
 */
async function skipApp(locales: boolean): Promise<string> {
  const a = await makeApp()
  cleanups.push(a.cleanup)
  const root = a.root
  await put(
    root,
    'atoms/blocks/nav/skip/component.tsx',
    `import * as React from 'react'
export default function Skip(p: { props?: { href?: string } }): React.ReactElement {
  return <nav><a href="#main" data-k="skip">skip</a><a href={p.props?.href} data-k="top">top</a></nav>
}
`
  )
  const manifest = JSON.parse(await readFile(join(root, ...PACK_REL, 'atoms', 'blocks', 'text', 'title', 'manifest.json'), 'utf8')) as Record<string, unknown>
  const prop = { name: 'href', type: 'string', required: false, default: '', jsonSchema: { type: 'string' } }
  await put(root, 'atoms/blocks/nav/skip/manifest.json', { ...manifest, id: 'nav.skip', category: 'nav', name: 'skip', definition: { props: [prop], defaultProps: {}, canHaveChildren: false } })
  const page = (title: string, extra: Record<string, unknown> = {}) => ({
    title,
    blocks: [{ id: 'main', type: 'stack', props: {}, children: [{ id: 's', type: 'skip', props: { href: '#top' } }, { id: 't', type: 'title', props: { text: title } }] }],
    ...extra,
  })
  const identityPath = join(root, 'pwpack.json')
  const identity = JSON.parse(await readFile(identityPath, 'utf8')) as { app: Record<string, unknown> }
  identity.app = { ...identity.app, surfaceOrder: ['home', 'pricing'], notFound: 'not-found' }
  await writeFile(identityPath, JSON.stringify(identity))
  await put(root, 'app/surfaces/home.receipt.json', page('Home'))
  await put(root, 'app/surfaces/pricing.receipt.json', page('Pricing', locales ? { path: { de: 'preise' } } : {}))
  await put(root, 'app/surfaces/not-found.receipt.json', page('Not here'))
  if (locales) {
    await put(root, 'app/messages/en.json', { 'notFound.title': 'Not found' })
    await put(root, 'app/messages/de.json', { 'notFound.title': 'Nicht gefunden' })
    const planPath = join(root, 'app', 'plan.json')
    const plan = JSON.parse(await readFile(planPath, 'utf8')) as Record<string, unknown>
    await writeFile(planPath, JSON.stringify({ ...plan, locales: ['en', 'de'], defaultLocale: 'en' }))
  }
  return root
}

/** The `href` of each `<a data-k="…">` in a document's first frame. */
function links(html: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of html.matchAll(/<a href="([^"]*)" data-k="(\w+)"|<a data-k="(\w+)" href="([^"]*)"/g)) out[(m[2] ?? m[3]) as string] = (m[1] ?? m[4]) as string
  return out
}

async function built(files: ReadonlyMap<string, Uint8Array>): Promise<string> {
  const out = await mkdtemp(join(tmpdir(), 'pwf-frag-'))
  cleanups.push(() => rm(out, { recursive: true, force: true }))
  for (const [rel, bytes] of files) {
    await mkdir(join(out, rel, '..'), { recursive: true })
    await writeFile(join(out, rel), bytes)
  }
  return out
}

describe('a fragment-only link under path routing', () => {
  it('one locale: a page writes it onto its own address, the not-found page keeps it a fragment', async () => {
    const r = await assemblePwapp(await skipApp(false), { cacheDir: null, router: 'path' })
    expect(r.ok, r.diagnostics.map((d) => d.code).join()).toBe(true)
    expect(links(text(r.files.get('pricing/index.html')))).toEqual({ skip: '/pricing/#main', top: '/pricing/#top' })
    expect(links(text(r.files.get('index.html')))).toEqual({ skip: '/#main', top: '/#top' })
    const notFound = text(r.files.get('404.html'))
    expect(links(notFound)).toEqual({ skip: '#main', top: '#top' })
    expect(notFound).not.toContain('not-found/#')
    // The frame's own file says the same.
    expect(links(text(r.files.get('pwpack/surfaces/not-found.html')))).toEqual({ skip: '#main', top: '#top' })
    // And `pwf check --links` finds nothing broken.
    expect(brokenLinks(await readBuiltOutput(await built(r.files))).broken).toEqual([])
  })

  it('two locales: the prefixed page names its own address, each locale’s not-found page keeps the fragment', async () => {
    const r = await assemblePwapp(await skipApp(true), { cacheDir: null, router: 'path' })
    expect(r.ok, r.diagnostics.map((d) => d.code).join()).toBe(true)
    expect(links(text(r.files.get('pricing/index.html')))).toEqual({ skip: '/pricing/#main', top: '/pricing/#top' })
    expect(links(text(r.files.get('de/preise/index.html')))).toEqual({ skip: '/de/preise/#main', top: '/de/preise/#top' })
    for (const doc of ['404.html', 'de/404.html']) {
      expect(links(text(r.files.get(doc))), doc).toEqual({ skip: '#main', top: '#top' })
    }
    expect(brokenLinks(await readBuiltOutput(await built(r.files))).broken).toEqual([])
  })
})
