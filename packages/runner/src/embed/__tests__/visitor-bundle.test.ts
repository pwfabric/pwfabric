/**
 * @vitest-environment node
 *
 * What `embed.js` ships to every visitor of every app. It exposes whole module
 * namespaces to blocks, so it cannot be tree-shaken: a namespace that reaches
 * zod or `next/image` ships them to everyone. zod was 193 KB of the 734 KB
 * file until 3.0. Built here with the very plugins the package build uses.
 *
 * What is not on a visitor's page is not in those namespaces either: the
 * build-, install-, server- and tooling-only modules live on subpaths of their
 * packages, and the build's metafile proves none of them is bundled.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'tsup'
import { visitorBundlePlugins } from '../../../visitor-bundle'

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
let out: string
let code: string
let seeded: Record<string, unknown>
/** Every module bundled into embed.js, as `<package>/<path in the package>` (no extension). */
let bundled: string[]
/** Every third-party package bundled into embed.js, by name. */
let thirdParty: string[]

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'pw-embed-'))
  await build({
    entry: { embed: join(ROOT, 'src/embed/embed-global.ts') },
    format: ['iife'],
    globalName: 'PWFabric',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    noExternal: [/.*/],
    esbuildPlugins: visitorBundlePlugins,
    define: { 'process.env.NODE_ENV': '"production"' },
    esbuildOptions(options) {
      options.jsx = 'automatic'
    },
    outDir: out,
    outExtension: () => ({ js: '.js' }),
    metafile: true,
    silent: true,
    dts: false,
    config: false,
  })
  code = await readFile(join(out, 'embed.js'), 'utf8')
  const meta = JSON.parse(await readFile(join(out, 'metafile-iife.json'), 'utf8')) as { inputs: Record<string, unknown> }
  bundled = Object.keys(meta.inputs).flatMap((p) => {
    const path = p.replace(/\\/g, '/')
    // This package's own renderer sources are `embed/<file>`, as they were when they were `@pwfabric/embed`.
    const own = path.match(/(?:^|\/)runner\/src\/embed\/(.+)\.[cm]?[jt]sx?$/)
    if (own) return [`embed/${own[1]}`]
    const m = path.match(/(?:^|\/)(runtime|core|contracts|authoring)\/(?:dist|src)\/(.+)\.[cm]?[jt]sx?$/)
    return m ? [`${m[1]}/${m[2]}`] : []
  })
  thirdParty = [
    ...new Set(
      Object.keys(meta.inputs).flatMap((p) => {
        const name = p.replace(/\\/g, '/').match(/.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]
        return name && !name.startsWith('@pwfabric/') ? [name] : []
      })
    ),
  ].sort()
  const sandbox: Record<string, unknown> = { console, setTimeout, clearTimeout, queueMicrotask }
  sandbox['globalThis'] = sandbox
  sandbox['self'] = sandbox
  try {
    vm.runInContext(code, vm.createContext(sandbox), { timeout: 10_000 })
  } catch {
    // Past its globals the bundle may want a document; they are seeded first.
  }
  seeded = sandbox
}, 120_000)

afterAll(async () => {
  if (out) await rm(out, { recursive: true, force: true })
})

describe('embed.js, the visitor bundle', () => {
  it('carries no zod (3.0): no zod module in the bundle, and no zod global for blocks', async () => {
    expect(seeded['__pwfabric_zod']).toBeUndefined()
    // zod 4 names its core error class and its JIT probe; neither may appear.
    expect(code.includes('$ZodError')).toBe(false)
    expect(code.includes('ZodObject')).toBe(false)
    // Positive control: the plugin refuses a zod import outright.
    const { noZod } = await import('../../../visitor-bundle')
    let resolve: ((args: { path: string; importer: string }) => { errors?: { text: string }[] }) | undefined
    let filter: RegExp | undefined
    void noZod.setup({ onResolve: (o: { filter: RegExp }, cb: typeof resolve) => ((filter = o.filter), (resolve = cb)) } as never)
    expect(filter?.test('zod')).toBe(true)
    expect(filter?.test('zod/mini')).toBe(true)
    expect(filter?.test('zodiac')).toBe(false)
    const refused = resolve?.({ path: 'zod', importer: 'x.ts' }).errors?.[0]?.text
    expect(refused).toContain('zod is not in embed.js')
  })

  it('names every third-party package it carries in THIRD-PARTY-NOTICES.txt, which a built app passes on', async () => {
    // Positive control: the bundle does carry React.
    expect(thirdParty).toContain('react')
    const notices = await readFile(join(ROOT, 'THIRD-PARTY-NOTICES.txt'), 'utf8')
    const named = /^-{10,}\n(.+)\n-{10,}$/m.exec(notices)?.[1]?.split(', ').sort()
    expect(named).toEqual(thirdParty)
  })

  it('carries no Next.js code, not even a stand-in (5.0)', () => {
    expect(code.includes('data-nimg')).toBe(false)
    expect(code.includes('NextImage')).toBe(false)
  })

  it('seeds every global a block imports, so the shell needs no seed script', () => {
    for (const g of ['__pwfabric_react', '__pwfabric_jsx_runtime', '__pwfabric_react_dom', '__pwfabric_core', '__pwfabric_runtime', '__pwfabric_contracts']) {
      expect(seeded[g], g).toBeTruthy()
    }
  })

  // Module → why a visitor's page has no use for it, and where it lives now.
  const NOT_ON_A_PAGE: Record<string, string> = {
    'runtime/blocks/rule-engine': 'composition checks for an editor (@pwfabric/runtime/blocks)',
    'runtime/blocks/composition-rules': 'composition checks for an editor (@pwfabric/runtime/blocks)',
    'core/config-schema-builder': 'builds declarations for tooling (@pwfabric/core/config-schema)',
    'core/blocks/host-imports': "the compiler's and a host's list (@pwfabric/core/host-imports)",
    'contracts/fabric/pack-requires': 'install-time (@pwfabric/contracts/pack)',
    'contracts/fabric/atom': 'reads pack files: compiler, pack tools, install (@pwfabric/contracts/pack)',
    'contracts/fabric/record-write': "a session server's (@pwfabric/contracts/record-write)",
  }

  it('carries no build-, install-, server- or tooling-only module', () => {
    // Positive control: the path parsing sees the modules that ARE there.
    expect(bundled).toContain('runtime/render/renderer')
    expect(bundled).not.toContain('authoring/define-block')
    expect(bundled).toContain('contracts/fabric/appearance-cascade')
    const present = Object.keys(NOT_ON_A_PAGE).filter((m) => bundled.includes(m))
    expect(present.map((m) => `${m}: ${NOT_ON_A_PAGE[m]}`)).toEqual([])
  })

  it('exposes none of them to blocks, and still everything a block calls', () => {
    const runtime = seeded['__pwfabric_runtime'] as Record<string, unknown>
    const core = seeded['__pwfabric_core'] as Record<string, unknown>
    expect(seeded['__pwfabric_sdk']).toBeUndefined()
    for (const name of ['satisfiesSemverRange', 'resolveSiblingEntry', 'prepareRecordWrite']) {
      expect(runtime[name], name).toBeUndefined()
    }
    for (const name of ['defineConfigSchema', 'BLOCK_HOST_IMPORTS']) {
      expect(core[name], name).toBeUndefined()
    }
    for (const name of ['defineFactory', 'createCustomBlockRegistry', 'validateProps']) {
      expect(runtime[name], name).toBeUndefined()
    }
    expect(runtime['defineBlock']).toBeUndefined()
    expect(typeof runtime['BehaviorSurfaceProvider']).toBe('function')
    expect(typeof runtime['DataBoundSurfaceRenderer']).toBe('function')
    expect(typeof runtime['createDataService']).toBe('function')
    expect(typeof core['defineCapability']).toBe('function')
    expect(typeof core['passthroughContract']).toBe('object')
    expect(runtime['SURFACE_EVENTS']).toBeTruthy()
  })

  it('stays within its budget (gzip)', () => {
    // 2.1.0: 995,807 bytes, 256 KB gzipped; 2.2.0: 734 KB, 217 KB gzipped
    // (193 KB of it zod). 3.0 carries no zod (160 KB), nor the build-, install-
    // and tooling-only modules above (137 KB). Raise this only on purpose.
    // 3.9.0: 145,028 bytes — the renderer applies the default mode policy
    // (hasDarkPalette), so an app with no dark palette is light only.
    // 3.11.0: 146,307 bytes — a write's onSuccess resolved after the write
    // (form bindings and the write action) and the Turkish search fold.
    // 3.12.0: 148,797 bytes — server-applied queries (__total / __hasMore), the
    // date and list helpers, the app's own icons and focus after an in-page link.
    // Unreleased: 152,011 bytes — declared engines map the query, follow next
    // links, update, expand lookups and fetch token-protected media; search
    // and grouped aggregates; the selected colour.
    // Unreleased: 157,447 bytes — the whole query goes to the API (select, in-list
    // cap, numeric booleans, non-indexed switch, development warnings) and a
    // source may read the rows of another.
    // Unreleased: 160,291 bytes — no token over plain http (the data source and connector checks).
    // 4.3.1: 162,020 bytes — the security checks (address and credential-ref checks, CSS sink, edit policy depth).
    // 4.4.0 (react and react-dom 19.3.1): 170,681 bytes — React 19.3 itself is
    // +8.7 KB gzip (ViewTransition and the other 19.3 features, react-dom's
    // client build is 89 KB larger before minification); no engine code changed.
    // 5.0.0: 172,675 bytes — capabilities (helpers in expressions, the
    // capability action, the verified loader), mount blocks and their first-frame
    // children, one execution decision, repeat's empty and loading states, the
    // sortBy and search helpers, a first paint that survives a block that throws.
    // 5.0.0 with the 4.5 fixes: 174,986 bytes — an unanswered source is unknown
    // (pending blocks, unknown props), a write's verb, path and multipart upload
    // with progress, write-only sources named by a write action, navigate _top.
    // 5.0.1: about 176,100 bytes — object literals in expressions, ctx.perform,
    // array interaction inputs, and files sent straight to storage.
    // 5.3.0: 177,886 bytes — props that bind only the roots their manifest names
    // (bindableFrom: the expression-root reader), now(), an embedded app's own
    // surface id, id-token claims read as UTF-8, block colours derived for dark.
    // 5.3.0 with the data fixes: 179,167 bytes — an action list that waits for
    // its writes and onError, polls that keep rows, a source that reads one
    // record by id (recordId).
    // 5.3.0 with the write-path checks: 180,011 bytes — one record-id and one
    // write-path condition shared by the page and the request (decoded,
    // allowlisted segments), the held-record and retry guards.
    // 5.3.0 final: 181,219 bytes — map's written-expression rule, own-data
    // reads, visitor state kept as text, seeds and behaviours after the
    // event's own writes, expression pages on the data-bound path.
    // 5.3.0, last batch: 183,475 bytes — the first frame's clock, Back's
    // scroll, page-keyed blocks, template links, value-equal refreshes.
    // After 5.3.0: 185,274 bytes — each app's own capabilities, read wherever
    // its page resolves an expression, and engines told apart by content.
    // After 5.3.1: 187,491 bytes — every generated style kept inside its own rule
    // (a CSS token reader), base paths read as a server that decodes them would,
    // a prop shape read only in its own JSON types.
    expect(gzipSync(code, { level: 9 }).length).toBeLessThan(188_500)
  })
})
