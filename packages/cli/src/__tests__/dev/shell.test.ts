import { describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
import { BLOCK_HOST_IMPORTS, blockGlobalShimFiles, isExportableName, shimSource } from '@pwfabric/core/host-imports'
import {
  BOOT_FILES,
  bootScript,
  buildShellHtml,
  hashedName,
  hintHref,
  importMapText,
  buildShims,
  escapeHtml,
  htmlLangOf,
  importMap,
  loadRuntimeAssets,
  scriptJson,
  seededGlobals,
  shimGlobal,
  shimsFor,
} from '../../dev/shell.js'

/** `export const { a, b } = m` → ['a', 'b'] */
function exportsOf(source: string): string[] {
  const m = /export const \{([^}]*)\} = m/.exec(source)
  return m ? (m[1] as string).split(',').map((s) => s.trim()).filter(Boolean) : []
}

describe('import map', () => {
  it('maps every host import the engine lists to a shim under ./shims/', () => {
    const map = importMap().imports
    for (const entry of BLOCK_HOST_IMPORTS) expect(map[entry.specifier]).toBe(`./shims/${entry.shim}`)
    expect(Object.keys(map)).toHaveLength(BLOCK_HOST_IMPORTS.length)
  })
})

describe('shims', () => {
  it('writes one file per global shim the import map names, reading the seeded globals', async () => {
    const { embedJs } = await loadRuntimeAssets()
    const shims = await buildShims(embedJs)
    // A shared module file (kind 'module', lit-html) is built by module-shims.ts, and only for an app that imports it.
    expect([...shims.keys()].sort()).toEqual([...blockGlobalShimFiles()].sort())
    expect(shims.has('lit-html.mjs')).toBe(false)
    for (const [file, source] of shims) {
      expect(source).toContain(`globalThis.${shimGlobal(file)}`)
      expect(source).toContain('export default m')
    }
    // Names that blocks and the runner import by name.
    expect(exportsOf(shims.get('react.mjs') as string)).toEqual(expect.arrayContaining(['useState', 'useEffect', 'createElement', 'Fragment']))
    expect(exportsOf(shims.get('react-jsx-runtime.mjs') as string)).toEqual(expect.arrayContaining(['jsx', 'jsxs', 'Fragment']))
    // No zod shim (3.0): block props are declared in the manifest.
    expect(shims.has('zod.mjs')).toBe(false)
    expect(exportsOf(shims.get('runtime.mjs') as string)).toEqual(
      expect.arrayContaining(['createConnectorEngineRegistry', 'useSurfaceEvents', 'applyEntityQuery'])
    )
    expect(exportsOf(shims.get('contracts.mjs') as string)).toContain('SURFACE_EVENTS')
    // react-dom: the renderer seeds it itself.
    expect(exportsOf(shims.get('react-dom.mjs') as string)).toEqual(expect.arrayContaining(['createPortal', 'flushSync']))
    // Unseeded globals still export the package's names, so blocks link.
    expect(exportsOf(shims.get('core.mjs') as string)).toEqual(expect.arrayContaining(['defineCapability', 'BREAKPOINTS']))
    expect(shims.has('sdk@v1.mjs')).toBe(false)
    expect(await shimsFor(embedJs)).toBe(await shimsFor(embedJs))
  })

  it('the runner imports no host specifier at load, and the shims carry what it imports later', async () => {
    const { runnerJs, embedJs } = await loadRuntimeAssets()
    const shims = await shimsFor(embedJs)
    const map = importMap().imports
    // It runs before the renderer that seeds them (pwapp-format §2).
    const statics = [...runnerJs.matchAll(/(?:^|[;}\s])import\s*\{?[^;()]*?\}?\s*from\s*["']([^"']+)["']/g)].map((m) => m[1])
    expect(statics.filter((spec) => spec !== undefined && spec in map)).toEqual([])
    // Once the renderer is in it imports these by name (run-app.ts, entity-facade.ts).
    const dynamic = [...runnerJs.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1])
    expect(dynamic.sort()).toEqual(['@pwfabric/runtime'])
    expect(exportsOf(shims.get('runtime.mjs') as string)).toContain('createConnectorEngineRegistry')
    // The bundle's own map is not shipped, so it does not point at one.
    expect(runnerJs).not.toMatch(/sourceMappingURL/)
  })

  it('reads core names off the vendor table and ignores retired SDK globals', async () => {
    const shims = await buildShims(
      "globalThis.__PW_VENDOR__ = { '@pwfabric/core': { BREAKPOINTS: 1 } }; globalThis.__pwfabric_sdk = { defineBlock() {}, defineFactory() {} }"
    )
    expect(exportsOf(shims.get('core.mjs') as string)).toEqual(['BREAKPOINTS'])
    expect(shims.has('sdk@v1.mjs')).toBe(false)
  })

  it('degrades when the renderer seeds nothing', async () => {
    const shims = await buildShims('/* empty bundle */ throw new Error("needs a document")')
    expect(exportsOf(shims.get('react.mjs') as string)).toEqual([])
    expect(shims.has('sdk@v1.mjs')).toBe(false)
    expect(seededGlobals('globalThis.__pwfabric_x = { a: 1 }; globalThis.other = 1')).toEqual({ __pwfabric_x: { a: 1 } })
  })

  it('writes only names that can be bindings', () => {
    expect(isExportableName('useState')).toBe(true)
    expect(isExportableName('$x_1')).toBe(true)
    expect(isExportableName('default')).toBe(false)
    expect(isExportableName('delete')).toBe(false)
    expect(isExportableName('a-b')).toBe(false)
    expect(isExportableName('1a')).toBe(false)
    const src = shimSource('zod.mjs', '__pwfabric_zod', ['z', 'z', 'default', 'ZodString'])
    expect(exportsOf(src)).toEqual(['ZodString', 'z'])
    expect(shimSource('zod.mjs', '__pwfabric_zod', [])).not.toContain('export const')
    // zod exports `undefined`; a binding of it (or of NaN / Infinity) breaks lint and some parsers.
    expect(exportsOf(shimSource('zod.mjs', '__pwfabric_zod', ['z', 'undefined', 'NaN', 'Infinity']))).toEqual(['z'])
    expect(shimGlobal('unknown file.mjs')).toBe('__pwfabric_unknown_file_mjs')
  })
})

describe('shell', () => {
  it('writes its preload hints resolved against the base under path routing, as a Link header resolves them against the page address', () => {
    const hintsOf = (html: string): string[] =>
      [...html.matchAll(/<link rel="(?:preload|modulepreload)"[^>]*\shref="([^"]*)"/g)].map((m) => m[1] as string)
    const font = { fontPreload: 'assets/fonts/inter.1a2b3c4d.woff2' }
    for (const [base, prefix] of [[undefined, '/'], ['/', '/'], ['/myapp/', '/myapp/'], ['/myapp', '/myapp/']] as const) {
      const html = buildShellHtml({ title: 'x', router: 'path', ...(base !== undefined ? { base } : {}), ...font })
      const hints = hintsOf(html)
      // The runner, every global shim, every boot file and the font: all of them, all on the base.
      expect(hints).toHaveLength(1 + blockGlobalShimFiles().length + BOOT_FILES.length + 1)
      expect(hints).not.toContain(`${prefix}shims/lit-html.mjs`)
      for (const h of hints) expect(h.startsWith(prefix) && !h.startsWith(`${prefix}.`), h).toBe(true)
      expect(hints).toContain(`${prefix}assets/runner.js`)
      expect(hints).toContain(`${prefix}shims/react.mjs`)
      expect(hints).toContain(`${prefix}pwpack/project.json`)
      expect(hints).toContain(`${prefix}assets/fonts/inter.1a2b3c4d.woff2`)
      // What the document loads stays relative to <base href>: the import map, the scripts, the stylesheet.
      expect(html).toContain(`<script type="importmap">${importMapText()}</script>`)
      expect(html).toContain('<script type="module" src="./assets/boot.js">')
      expect(html).toContain('<link rel="stylesheet" href="./assets/theme.css" />')
    }
    expect(hintsOf(buildShellHtml({ title: 'x', router: 'auto', base: '/shop/' })).every((h) => h.startsWith('/shop/'))).toBe(true)
    // Hash routing: the one document is at the app's root, where ./ is that root.
    const hash = hintsOf(buildShellHtml({ title: 'x', ...font }))
    expect(hash.length).toBeGreaterThan(0)
    for (const h of hash) expect(h.startsWith('./'), h).toBe(true)
  })

  it('resolves a hint against the base, an address of another origin as written', () => {
    expect(hintHref('assets/runner.js', '/')).toBe('/assets/runner.js')
    expect(hintHref('./shims/react.mjs', '/myapp/')).toBe('/myapp/shims/react.mjs')
    expect(hintHref('/pwpack/x.json', '/myapp')).toBe('/myapp/pwpack/x.json')
    expect(hintHref('assets/runner.js', undefined)).toBe('./assets/runner.js')
    expect(hintHref('https://cdn.example.com/a.js', '/')).toBe('https://cdn.example.com/a.js')
  })

  it('declares the import map, starts what the first page needs at once, and boots; nothing holds the first paint', () => {
    const html = buildShellHtml({ title: 'A <b>', description: 'A "café".', bodyExtra: '<!--dev-->', fontPreload: 'assets/fonts/inter.1a2b3c4d.woff2' })
    const map = html.indexOf('type="importmap"')
    const runner = html.indexOf('<link rel="modulepreload" href="./assets/runner.js" />')
    const renderer = html.indexOf('<script async src="./assets/embed.js"></script>')
    const root = html.indexOf('<div id="root">')
    const boot = html.indexOf('<script type="module" src="./assets/boot.js">')
    expect(map).toBeGreaterThan(0)
    expect(map).toBeLessThan(runner)
    expect(runner).toBeLessThan(root)
    expect(renderer).toBeGreaterThan(map)
    expect(root).toBeLessThan(boot)
    // Nothing that holds the parser: the import map, the renderer (async), the boot module.
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script type="importmap">', '<script async src="./assets/embed.js">', '<script type="module" src="./assets/boot.js">'])
    expect(html).toContain(`<script type="importmap">${importMapText()}</script>`)
    for (const shim of blockGlobalShimFiles()) expect(html).toContain(`<link rel="modulepreload" href="./shims/${shim}" />`)
    // A shared module is in the import map but never preloaded: only a page that draws a block importing it fetches it.
    expect(html).toContain('"lit-html":"./shims/lit-html.mjs"')
    expect(html).not.toContain('<link rel="modulepreload" href="./shims/lit-html.mjs" />')
    for (const f of BOOT_FILES) expect(html).toContain(`<link rel="preload" as="fetch" href="./${f}" crossorigin />`)
    expect(html).toContain('<title>A &lt;b&gt;</title>')
    expect(html).toContain('<meta name="description" content="A &quot;café&quot;." />')
    // The body text's own font file is preloaded; no font service is named.
    expect(html).toContain('<link rel="preload" as="font" type="font/woff2" href="./assets/fonts/inter.1a2b3c4d.woff2" crossorigin />')
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|preconnect/)
    expect(html).toContain('<!--dev-->')
    // No locale stated: no language guessed.
    expect(html).toContain('<html>')
    expect(html).not.toContain('Content-Security-Policy')
    const plain = buildShellHtml({ title: 'x', lang: 'tr-TR', csp: "default-src 'none'", preloadRenderer: false, bootFiles: ['pwpack/project.json'] })
    expect(plain).not.toContain('as="font"')
    expect(plain).not.toContain('name="description"')
    expect(plain).toContain('<html lang="tr-TR">')
    // A language written right to left runs the document that way from its first paint.
    for (const lang of ['ar', 'he-IL', 'fa']) {
      expect(buildShellHtml({ title: 'x', lang, preloadRenderer: false, bootFiles: [] })).toContain(`<html lang="${lang}" dir="rtl">`)
    }
    // A gated app's visitor may never need the renderer: not named.
    expect(plain).not.toContain('embed')
    expect(plain.match(/as="fetch"/g)).toHaveLength(1)
    // The policy comes before anything it governs.
    const meta = plain.indexOf(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'" />`)
    expect(meta).toBeGreaterThan(0)
    expect(meta).toBeLessThan(plain.indexOf('<link'))
    expect(meta).toBeLessThan(plain.indexOf('<script'))
  })
  it('names the hashed runtime files, and boots the runner with the renderer’s address (its words come from project.json)', () => {
    expect(hashedName('assets/embed.js', 'abc')).toMatch(/^assets\/embed\.[0-9a-f]{8}\.js$/)
    expect(hashedName('assets/embed.js', 'abc')).toBe(hashedName('assets/embed.js', 'abc'))
    expect(hashedName('assets/embed.js', 'abd')).not.toBe(hashedName('assets/embed.js', 'abc'))
    const assets = { embed: 'assets/embed.1.js', runner: 'assets/runner.2.js', boot: 'assets/boot.3.js', theme: 'assets/theme.4.css' }
    const boot = bootScript({ assets })
    expect(boot).toContain('import { runApp } from "./runner.2.js"')
    expect(boot).toContain('renderer: "./assets/embed.1.js"')
    expect(boot).not.toContain('locale')
    // The boot module links no stylesheet: there is no font service.
    expect(boot).not.toContain('stylesheet')
    expect(boot).not.toContain('host')
  })
  it('with a host hook, imports it and hands runApp only its interaction and onInstance, before the engine options (5.0.1)', () => {
    const assets = { embed: 'assets/embed.1.js', runner: 'assets/runner.2.js', boot: 'assets/boot.3.js', theme: 'assets/theme.4.css' }
    const boot = bootScript({ assets, host: 'assets/host.5.js', router: 'path' })
    expect(boot).toContain('import { runApp, createMcpToolAdapter } from "./runner.2.js"')
    expect(boot).toContain('import * as host from "./host.5.js"')
    expect(boot).toContain("hooks.interaction = host.interaction")
    expect(boot).toContain('host.onInstance(instance, { createMcpToolAdapter })')
    expect(boot).toMatch(/runApp\(\{ \.\.\.hooks, source: '\.\/pwpack'.*router: "path" \}\)/)
  })
  it('escapes and normalises', () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;')
    expect(scriptJson({ a: '</script>' })).toBe('{"a":"\\u003c/script>"}')
    expect(htmlLangOf('en-GB')).toBe('en-GB')
    expect(htmlLangOf('<x>')).toBe('')
    expect(htmlLangOf(undefined)).toBe('')
  })
})

describe('what a page needs first', () => {
  it('the first image: a priority block wins, else the first eager image block, only a literal address', async () => {
    const { firstImageOf } = await import('../../dev/shell.js')
    const img = (src: unknown, extra: Record<string, unknown> = {}) => ({ type: 'image', props: { src, ...extra } })
    const eager = { loading: 'eager' }
    expect(
      firstImageOf({ blocks: [{ type: 'section', children: [img('pwpack/media/a.jpg', eager)] }, img('pwpack/media/b.jpg', eager)] })
    ).toEqual({ src: 'pwpack/media/a.jpg', priority: false })
    expect(
      firstImageOf({ blocks: [img('pwpack/media/a.jpg', eager), { type: 'hero', props: { image: 'pwpack/media/hero.webp', priority: true } }] })
    ).toEqual({ src: 'pwpack/media/hero.webp', priority: true })
    // A priority image is fetched eagerly whatever its `loading` says.
    expect(firstImageOf({ blocks: [img('pwpack/media/p.jpg', { priority: true, loading: 'lazy' })] })).toEqual({ src: 'pwpack/media/p.jpg', priority: true })
    expect(firstImageOf({ blocks: [img('{{dish.photo}}', eager), img('data:image/png;base64,AA', eager)] })).toBeUndefined()
  })

  it('never names a lazy image: lazy, or no `loading` (the image block defaults to lazy)', async () => {
    const { firstImageOf } = await import('../../dev/shell.js')
    const img = (src: unknown, extra: Record<string, unknown> = {}) => ({ type: 'image', props: { src, ...extra } })
    // A below-the-fold plate in an essay: not preloaded, not even on a record page that finds no record.
    expect(firstImageOf({ blocks: [{ type: 'section', children: [img('pwpack/media/plate-stairwell.svg', { loading: 'lazy' })] }] })).toBeUndefined()
    expect(firstImageOf({ blocks: [img('pwpack/media/a.jpg')] })).toBeUndefined()
    // A lazy image before an eager one does not hide the eager one.
    expect(firstImageOf({ blocks: [img('pwpack/media/a.jpg', { loading: 'lazy' }), img('pwpack/media/b.jpg', { loading: 'eager' })] })).toEqual({
      src: 'pwpack/media/b.jpg',
      priority: false,
    })
  })

  it('the shell names every page’s needs once, and asks for none of them itself (E2)', async () => {
    const { buildShellHtml, bootScript, PAGE_HINTS_SCRIPT } = await import('../../dev/shell.js')
    const hints = { receipt: 'pwpack/surfaces/menu.receipt.json', modules: ['blocks/text.1.mjs'], image: './pwpack/media/hero.jpg', imagePriority: true }
    const pageHints = { entry: 'menu', routes: ['menu'], pages: { menu: hints } }
    const html = buildShellHtml({ title: 'x', pageHints, themeCss: ':root{--a:1}' })
    const head = html.slice(0, html.indexOf('</head>'))
    // Decided where the address is known: no static hint for any one page.
    expect(head).not.toContain('menu.receipt.json" crossorigin')
    expect(head).not.toContain('blocks/text.1.mjs" />')
    expect(head).toContain(`<script type="application/json" id="pw-page-hints">${JSON.stringify(pageHints)}</script>`)
    expect(head).toContain(`<script>${PAGE_HINTS_SCRIPT}</script>`)
    expect(html).toContain('<style>:root{--a:1}</style>')
    expect(bootScript({})).not.toContain('preload')
  })

})
