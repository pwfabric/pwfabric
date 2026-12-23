// End-to-end: the round-trip apps of the spec, through the built `pwf`
// binary, rendered in a real headless Chrome driven over CDP.
//
//   node test/e2e/run-e2e.mjs [--only l1,l1-path,l2,l3,l3-dev,l3-loop,csp-probe,sdk-block,mount-block,lit-block,capability,host-hook,foundation] [--foundation <dir>]
//
// For each round-trip app (spec/roundtrip/<app>/input, copied to a temp dir):
//   pwf add <the fixture foundation>  (the pin must equal the spec's)
//   pwf validate                      exit 0
//   pwf build                         exit 0
//   pwf run .pwf/out --port 0         and the page renders what the receipts say
//
// l1-path builds L1 with `--router path` and a public origin: one document per
// page with its first frame as visible markup and its own head, 404.html served
// with status 404, and the runner adopting the painted page at a desktop width.
// l3-loop drives sign-in and data through the local host under `pwf dev`, on a
// copy of L3 extended with what the loop needs (see L3_LOOP below).
// `foundation` runs `pwf create --foundation <dir>` + `pwf dev` against a real
// foundation pack (--foundation or PWF_E2E_FOUNDATION).
//
// Prints progress lines, then ONE JSON line: { chrome, results: [...] } — or
// { skipped: "<reason>" } when there is no Chrome or no built CLI. Exit 1 when
// any scenario failed.
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findChrome, launchChrome } from './cdp.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = join(HERE, '..', '..')
const BIN = join(CLI, 'dist', 'bin.js')
const ROUNDTRIP = join(CLI, '..', '..', 'spec', 'roundtrip')

const argv = process.argv.slice(2)
const flag = (name) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}
const foundationDir = flag('foundation') ?? process.env.PWF_E2E_FOUNDATION
const only = new Set((flag('only') ?? `l1,l1-path,l2,l3,l3-dev,l3-loop,csp-probe,sdk-block,mount-block,lit-block,capability,host-hook${foundationDir ? ',foundation' : ''}`).split(','))
const log = (line) => process.stdout.write(`${line}\n`)
const finish = (summary, code = 0) => {
  process.stdout.write(`${JSON.stringify(summary)}\n`)
  process.exit(code)
}

const chromePath = findChrome()
if (!chromePath) finish({ skipped: 'no Chrome found (set CHROME_PATH to run the browser end-to-end tests)' })
if (!existsSync(BIN)) finish({ skipped: `the CLI is not built (${BIN} is missing; run pnpm build)` })
if (!existsSync(ROUNDTRIP)) finish({ skipped: `the spec is not beside the engine (${ROUNDTRIP} is missing; it is a separate repository upstream)` })

// ── the CLI ──────────────────────────────────────────────────────────

/** Runs `pwf <args>` to completion. */
function pwf(args, cwd) {
  return new Promise((resolve) => {
    execFile(process.execPath, [BIN, ...args], { cwd, timeout: 180_000 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, out: stdout, err: stderr })
    })
  })
}

/** Starts a serving command (`run`, `dev`) and resolves once it prints its address. */
function pwfServe(args, cwd, pattern) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`pwf ${args.join(' ')} printed no address in 120 s:\n${out}\n${err}`))
    }, 120_000)
    child.stderr.on('data', (d) => (err += d))
    child.stdout.on('data', (d) => {
      out += d
      const m = pattern.exec(out)
      if (m) {
        clearTimeout(timer)
        resolve({
          url: m[1],
          output: () => out,
          stop: () =>
            new Promise((done) => {
              if (child.exitCode !== null) return done()
              child.once('exit', () => done())
              child.kill('SIGINT')
            }),
        })
      }
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`pwf ${args.join(' ')} exited (${code}) before serving:\n${out}\n${err}`))
    })
  })
}

// ── checks ───────────────────────────────────────────────────────────

class Scenario {
  constructor(name) {
    this.name = name
    this.passed = []
    this.failed = []
    this.findings = []
    this.timings = {}
    this.csp = { checked: 0, violations: 0 }
  }
  check(what, ok, detail) {
    if (ok) this.passed.push(what)
    else this.failed.push(detail === undefined ? what : `${what}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
    return ok
  }
  rename(name) {
    this.name = name
  }
  note(finding) {
    this.findings.push(finding)
  }
  result() {
    return {
      name: this.name,
      ok: this.failed.length === 0,
      assertions: { passed: this.passed.length, failed: this.failed.length },
      timings: this.timings,
      csp: this.csp,
      failures: this.failed,
      findings: this.findings,
    }
  }
}

/** Times `fn` into `s.timings[key]` (ms). */
async function timed(s, key, fn) {
  const t0 = performance.now()
  const value = await fn()
  s.timings[key] = Math.round(performance.now() - t0)
  return value
}

// Row text blocks: `name` itself, or its per-item clones `name--<i>`.
const ROWS = '[...document.querySelectorAll(\'[data-block-type="text"][data-block-id^="name"]\')].map((e) => e.textContent)'
const GATE = 'Boolean(document.getElementById("pwapp-sign-in-gate"))'
const textOf = (selector) => `document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`

/**
 * A page left clean: no exception, no console error, no failed request
 * (except the ones `allowed` matches) and no Content Security Policy
 * violation — the built app carries its policy, so everything it does must
 * fit it.
 */
async function checkClean(s, page, label, allowed = () => false) {
  const csp = await page.takeCsp()
  const violations = csp.log.length + csp.page.length
  s.csp.checked++
  s.csp.violations += violations
  s.check(`${label}: zero CSP violations`, violations === 0 && csp.blockedRequests === 0, csp)
  const p = page.takeProblems()
  // An app without an identity carries no pwpack/auth.json; the runner must not ask for it.
  // The gateway's signed-out answer is a 200 (session-protocol §4.2), so no exemption for it.
  const failed = p.failedResponses.filter((r) => !allowed(r))
  s.check(`${label}: no uncaught exception`, p.exceptions.length === 0, p.exceptions)
  s.check(`${label}: no console error`, p.consoleErrors.length === 0, p.consoleErrors)
  s.check(`${label}: no failed request`, failed.length === 0, failed)
  return p
}

// ── fixtures ─────────────────────────────────────────────────────────

/** Removes a temp folder, retrying while Windows still holds it (a server that just exited). */
async function removeDir(dir) {
  for (let i = 0; ; i++) {
    try {
      await rm(dir, { recursive: true, force: true })
      return
    } catch (e) {
      if (i >= 20) throw e
      await new Promise((r) => setTimeout(r, 250))
    }
  }
}

/** A temp copy of a round-trip app with the fixture foundation added through `pwf add`. */
async function prepare(s, app) {
  const dir = await mkdtemp(join(tmpdir(), `pwf-e2e-${app}-`))
  const root = join(dir, 'app')
  await cp(join(ROUNDTRIP, app, 'input'), root, { recursive: true })
  await cp(join(ROUNDTRIP, '_foundation', 'input'), join(dir, 'foundation'), { recursive: true })
  const expected = JSON.parse(await readFile(join(ROUNDTRIP, app, 'expected.json'), 'utf8'))
  const added = await pwf(['add', join(dir, 'foundation')], root)
  s.check('pwf add exits 0', added.code === 0, added.err)
  const pin = JSON.parse(await readFile(join(root, 'pwpack.json'), 'utf8')).packs?.[0]?.hash
  s.check('the pin pwf add writes equals the spec pin', pin === expected.pins?.[0]?.hash, { pin, expected: expected.pins?.[0]?.hash })
  return { dir, root, cleanup: () => removeDir(dir) }
}

async function validateAndBuild(s, root) {
  const v = await timed(s, 'validateMs', () => pwf(['validate'], root))
  s.check('pwf validate exits 0', v.code === 0, v.out + v.err)
  const b = await timed(s, 'buildMs', () => pwf(['build'], root))
  s.check('pwf build exits 0', b.code === 0, b.out + b.err)
  return b.code === 0
}

/** The policy a built app carries: `_headers` (served by `pwf run` as a header), the shell's meta, publish.json. */
async function checkPolicy(s, root, url) {
  const publish = JSON.parse(await readFile(join(root, '.pwf', 'out', 'publish.json'), 'utf8'))
  const policy = publish.csp?.policy
  s.check('publish.json carries the policy', typeof policy === 'string' && policy.startsWith("default-src 'none'"), publish.csp)
  const res = await fetch(url)
  s.check('pwf run serves the policy as a header', res.headers.get('content-security-policy') === policy, res.headers.get('content-security-policy'))
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(await res.text())?.[1]
  s.check('the shell carries the policy as a meta (without frame-ancestors)', meta === policy?.replace("; frame-ancestors 'none'", ''), meta)
  s.policy = policy
  return policy
}

/** Serves the built folder with `pwf run --port 0`, opens it and waits for `ready`. */
async function openBuilt(s, browser, root, ready, timing = 'renderMs') {
  const server = await pwfServe(['run', join('.pwf', 'out'), '--port', '0'], root, /Serving \S+ at (http\S+)/)
  try {
    await checkPolicy(s, root, server.url)
    const page = await browser.newPage()
    s.page = page
    await timed(s, timing, async () => {
      await page.goto(server.url)
      await page.waitFor(ready)
    })
    return { server, page }
  } catch (e) {
    await server.stop()
    throw e
  }
}

// ── scenarios ────────────────────────────────────────────────────────

async function l1(browser, s) {
  s.rename('l1-static (pwf run)')
  const app = await prepare(s, 'l1-static')
  try {
    if (!(await validateAndBuild(s, app.root))) return
    const { server, page } = await openBuilt(s, browser, app.root, textOf('[data-block-id="headline"]'))
    try {
      s.check('home: headline', (await page.evaluate(textOf('[data-block-id="headline"]'))) === 'A small studio that makes small things.')
      s.check('home: lede', (await page.evaluate(textOf('[data-block-id="lede"]'))) === 'Furniture, lamps and the odd clock.')
      s.check('home: the section wraps both', (await page.evaluate('document.querySelectorAll(\'[data-block-id="hero"] [data-block-type="text"]\').length')) === 2)
      const title = await page.evaluate('document.title')
      s.check('title carries the plan title', typeof title === 'string' && title.includes('Static two-page site'), title)
      const token = await page.evaluate(
        'getComputedStyle(document.querySelector(\'[data-block-id="headline"]\')).getPropertyValue("--pw-color-text").trim()'
      )
      s.check('theme tokens reach the blocks (--pw-color-text)', Boolean(token), token)
      await checkClean(s, page, 'home')
      await timed(s, 'routeMs', async () => {
        await page.evaluate('location.hash = "#/about"')
        await page.waitFor(textOf('[data-block-id="body"]'))
      })
      s.check('about: body', (await page.evaluate(textOf('[data-block-id="body"]'))) === 'Two people, one workbench, since 2019.')
      s.check('about: home content gone', (await page.evaluate(textOf('[data-block-id="headline"]'))) === null)
      await checkClean(s, page, 'about')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  return
}

/** The words of an HTML document a reader without scripts sees: its body, minus scripts, styles and templates. */
const wordsOf = (html) =>
  (/<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '')
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

async function l1Path(browser, s) {
  s.rename('l1-static, path routing (pwf build --router path, pwf run)')
  const app = await prepare(s, 'l1-static')
  try {
    const planPath = join(app.root, 'app', 'plan.json')
    const plan = JSON.parse(await readFile(planPath, 'utf8'))
    await writeFile(planPath, JSON.stringify({ ...plan, origin: 'https://studio.example.com' }, null, 2))
    const v = await pwf(['validate'], app.root)
    s.check('pwf validate exits 0', v.code === 0, v.out + v.err)
    const b = await timed(s, 'buildMs', () => pwf(['build', '--router', 'path'], app.root))
    s.check('pwf build --router path exits 0', b.code === 0, b.out + b.err)
    if (b.code !== 0) return
    const out = join(app.root, '.pwf', 'out')
    // ONE DOCUMENT PER PAGE, its first frame as visible markup.
    for (const [file, words] of [
      ['index.html', 'A small studio that makes small things.'],
      [join('about', 'index.html'), 'Two people, one workbench, since 2019.'],
    ]) {
      const html = await readFile(join(out, file), 'utf8')
      s.check(`${file}: the page's words are visible without scripts`, wordsOf(html).includes(words), wordsOf(html).slice(0, 200))
      s.check(`${file}: no template`, !html.includes('<template'))
    }
    const aboutHtml = await readFile(join(out, 'about', 'index.html'), 'utf8')
    s.check('about: its own title', aboutHtml.includes('<title>Static two-page site — About</title>'))
    s.check('about: its canonical address', aboutHtml.includes('<link rel="canonical" href="https://studio.example.com/about/" />'))
    s.check('about: og:url', aboutHtml.includes('<meta property="og:url" content="https://studio.example.com/about/" />'))
    s.check('about: not the home page’s words', !wordsOf(aboutHtml).includes('A small studio'))
    const sitemap = await readFile(join(out, 'sitemap.xml'), 'utf8')
    s.check('sitemap.xml lists both pages', sitemap.includes('<loc>https://studio.example.com/</loc>') && sitemap.includes('<loc>https://studio.example.com/about/</loc>'), sitemap)
    s.check('robots.txt names the sitemap', (await readFile(join(out, 'robots.txt'), 'utf8')).includes('Sitemap: https://studio.example.com/sitemap.xml'))

    const server = await pwfServe(['run', join('.pwf', 'out'), '--port', '0'], app.root, /Serving \S+ at (http\S+)/)
    try {
      // AS A STATIC HOST SERVES IT.
      for (const path of ['about/', 'about']) {
        const res = await fetch(new URL(path, server.url))
        s.check(`pwf run: /${path} is the about document`, res.status === 200 && (await res.text()).includes('data-pw-static="about"'))
      }
      const missing = await fetch(new URL('no/such/page', server.url))
      const missingHtml = await missing.text()
      s.check('pwf run: an unknown path is 404.html, status 404', missing.status === 404 && missingHtml.includes('<meta name="robots" content="noindex" />'), missing.status)

      // HYDRATION AT A DESKTOP WIDTH: the painted nodes are adopted, not drawn again.
      const page = await browser.newPage()
      s.page = page
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
      await page.send('Page.addScriptToEvaluateOnNewDocument', {
        source:
          "document.addEventListener('DOMContentLoaded', () => { const r = document.getElementById('pw-root'); window.__painted = r ? [...r.querySelectorAll('*')] : []; window.__layoutAtLoad = Boolean(document.getElementById('pw-static-layout')) })",
      })
      await timed(s, 'renderMs', async () => {
        await page.goto(new URL('about/', server.url).href)
        await page.waitFor("window.__painted && window.__painted.some((e) => Object.keys(e).some((k) => k.startsWith('__reactFiber')))")
        await page.waitFor("!document.getElementById('pw-static-layout')", { what: 'the frame’s stylesheet to be removed after the update' })
      })
      const seen = await page.evaluate(
        "({ painted: window.__painted.length, gone: window.__painted.filter((e) => !e.isConnected).length, layoutAtLoad: window.__layoutAtLoad, viewport: document.querySelector('[data-pw-surface]')?.getAttribute('data-viewport') })"
      )
      s.check('desktop: the frame was painted with its stylesheet', seen.painted > 0 && seen.layoutAtLoad === true, seen)
      s.check('desktop: no painted node drawn again', seen.gone === 0, seen)
      s.check('desktop: the page is at the window’s breakpoint after the update', seen.viewport === 'xl', seen)
      await checkClean(s, page, 'about (desktop)')
      // IN-APP NAVIGATION keeps the head the page's own.
      await page.evaluate("(() => { const a = document.createElement('a'); a.href = '/'; document.body.appendChild(a); a.click() })()")
      await page.waitFor(textOf('[data-block-id="headline"]'))
      s.check('home: the address is the base', (await page.evaluate('location.pathname')) === '/')
      s.check(
        'home: title and canonical follow the page',
        (await page.evaluate("document.title + ' ' + document.querySelector('link[rel=canonical]')?.getAttribute('href')")) ===
          'Static two-page site — Home https://studio.example.com/'
      )
      await checkClean(s, page, 'home (navigated)')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
}

async function l2(browser, s) {
  s.rename('l2-custom-block (pwf run)')
  const app = await prepare(s, 'l2-custom-block')
  try {
    if (!(await validateAndBuild(s, app.root))) return
    const manifest = JSON.parse(await readFile(join(app.root, '.pwf', 'out', 'blocks', 'manifest.json'), 'utf8'))
    s.check('the app block is in blocks/manifest.json', manifest.some((b) => b.blockType === 'greeting'), manifest.map((b) => b.blockType))
    // Blocks load by type, lazily: wait for every block this scenario reads, not
    // only the first — on a slow runner the foundation's note arrived after
    // the app's own greeting and the check read null.
    const { server, page } = await openBuilt(s, browser, app.root, `(${textOf('[data-block-id="greeting"]')}) && (${textOf('[data-block-id="note"]')})`)
    try {
      s.check('greeting renders from the app block', (await page.evaluate(textOf('[data-block-id="greeting"]'))) === 'Hello, visitor!')
      const greeting = await page.evaluate(
        '(() => { const e = document.querySelector(\'[data-block-type="greeting"]\'); return { weight: getComputedStyle(e).fontWeight, html: e.outerHTML } })()'
      )
      s.check('greeting honours emphasis', greeting.weight === '600', greeting)
      s.check('note renders from the foundation', (await page.evaluate(textOf('[data-block-id="note"]'))) === 'The greeting above is this app’s own block.')
      await checkClean(s, page, 'home')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  return
}

const SEEDED = '["Medlar","Pear","Quince"]'
const sortedRows = async (page) => JSON.stringify((await page.evaluate(ROWS)).slice().sort())

async function l3(browser, s) {
  s.rename('l3-data (pwf run)')
  const app = await prepare(s, 'l3-data')
  try {
    if (!(await validateAndBuild(s, app.root))) return
    const { server, page } = await openBuilt(s, browser, app.root, 'document.querySelector(\'[data-block-id="list"]\')')
    try {
      s.check('products page renders its section', await page.evaluate('Boolean(document.querySelector(\'[data-block-id="list"]\'))'))
      // No host behind a static folder: the sign-in door has no addresses, so no wall.
      s.check('no sign-in wall without a host', !(await page.evaluate('Boolean(document.getElementById("pwapp-sign-in-gate"))')))
      await page.idle()
      // L3 declares an identity, so the runner asks for auth.json; a static
      // build has no host to write the door, so the file is absent.
      await checkClean(s, page, 'products', (r) => /^404 \S+\/pwpack\/auth\.json$/.test(r))
      // The products source is an `entity` source. `pwf run` on the app's own
      // build output mounts its local host READ-ONLY, so the rows are the app's
      // records, in file order, through the same query path as `pwf dev`.
      s.check('static: records are read from the read-only host', page.requests.some((r) => /\/_host\/records\/Product/.test(r.url)))
      const rows = await page.evaluate(ROWS)
      s.check('static: the repeater draws the seeded rows', (await sortedRows(page)) === SEEDED, rows)
      s.note(`static: ${rows.length} product rows (read-only records under pwf run)`)
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  return
}

async function l3Dev(browser, s) {
  s.rename('l3-data as written (pwf dev, local host)')
  const app = await prepare(s, 'l3-data')
  try {
    const v = await pwf(['validate'], app.root)
    s.check('pwf validate exits 0', v.code === 0, v.out + v.err)
    const server = await pwfServe(['dev', '--port', '0'], app.root, /pwf dev: serving .* at (http\S+)/)
    try {
      s.check('the local host is mounted', /local host mounted at /.test(server.output()), server.output())
      const auth = await (await fetch(`${server.url}pwpack/auth.json`)).json()
      s.check('envelope auth.json points at the host (relative, on the page origin)', auth.loginUrl === '/_host/login', auth)
      const project = await (await fetch(`${server.url}pwpack/project.json`)).json()
      s.check('project.json carries the declared identity', JSON.stringify(project.identity) === '{"required":false,"topology":"app","methods":["password"],"registration":"open"}', project.identity)
      const seeded = await (await fetch(`${server.url}_host/records/Product`)).json()
      s.check('the host seeds Product from app/data', seeded.data?.length === 3, seeded)
      const page = await browser.newPage()
      s.page = page
      await timed(s, 'renderMs', async () => {
        await page.goto(server.url)
        await page.waitFor('document.querySelector(\'[data-block-id="list"]\')')
      })
      await page.waitFor(`${ROWS}.length === 3`, { what: 'the three seeded rows' })
      s.check('dev: the repeater draws the seeded rows', (await sortedRows(page)) === SEEDED, await page.evaluate(ROWS))
      s.check('dev: rows are per-item clones of the template (name--<i>)', (await page.evaluate(`document.querySelectorAll('[data-block-type="text"][data-block-id^="name--"]').length`)) === 3)
      s.check('dev: the entity source was read from the host', page.requests.some((r) => r.method === 'GET' && r.url.startsWith(`${server.url}_host/records/Product`)))
      await page.idle()
      await checkClean(s, page, 'products')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  return
}

// L3 extended with what a browser loop needs and the spec app does not carry:
// sign-in REQUIRED (so there is gated content), the products source as an
// an app block with a form bound to the products source through
// `platform/entities`. The source and the repeater are the spec app's own.
const L3_LOOP = {
  'app/definitions/auth.json': {
    required: true,
    topology: 'app',
    methods: ['password'],
    access: {
      rules: [
        { subject: 'public', model: 'Product', rule: 'read' },
        { subject: 'member', model: 'Product', rule: 'create' },
      ],
    },
  },
  'app/surfaces/products.receipt.json': {
    title: 'Products',
    blocks: [
      {
        id: 'list',
        type: 'section',
        props: { gap: 16 },
        children: [
          { id: 'add', type: 'product-form', props: {} },
          {
            id: 'rows',
            type: 'repeater',
            repeat: '{{Product}}',
            props: {},
            children: [{ id: 'name', type: 'text', props: { content: '{{item.name}}' } }],
          },
        ],
      },
    ],
    capabilities: [
      { capability: 'platform/persistence', config: { dataSources: [{ id: 'Product', kind: 'entity', entityType: 'Product' }], initialState: {} } },
      { capability: 'platform/entities', config: { formBindings: [{ formId: 'add', sourceId: 'Product' }] } },
    ],
  },
  'atoms/blocks/custom/product-form/manifest.json': {
    id: 'custom.product-form',
    kind: 'block',
    version: '1.0.0',
    category: 'custom',
    name: 'product-form',
    state: 'stable',
    knowledge: { purpose: 'Adds a product', useCases: [], composesWith: [], antiPatterns: [] },
    definition: { props: [], defaultProps: {}, canHaveChildren: false, traits: [] },
  },
  'atoms/blocks/custom/product-form/component.tsx': `import * as React from 'react'
import { useSurfaceEvents, useSurfaceId } from '@pwfabric/runtime'

/** A two-field form that submits through the surface bus, as the foundation's form block does. */
export const ProductFormBlock = ({ block }: { block: { id: string } }) => {
  const { emit } = useSurfaceEvents()
  const surfaceId = useSurfaceId()
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const values = { name: String(data.get('name') ?? ''), price: Number(data.get('price') ?? 0) }
    emit({ type: 'form:submit', surfaceId, blockId: block.id, payload: { values, formId: block.id, timestamp: Date.now() } })
    e.currentTarget.reset()
  }
  return (
    <form data-block-id={block.id} data-block-type="product-form" onSubmit={onSubmit}>
      <input name="name" aria-label="Name" required />
      <input name="price" type="number" step="any" aria-label="Price" />
      <button type="submit">Add product</button>
    </form>
  )
}
`,
}


async function l3Loop(browser, s) {
  s.rename('l3-data sign-in and data loop (pwf dev, local host)')
  const app = await prepare(s, 'l3-data')
  try {
    for (const [path, value] of Object.entries(L3_LOOP)) {
      const abs = join(app.root, ...path.split('/'))
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`)
    }
    const v = await pwf(['validate'], app.root)
    s.check('pwf validate exits 0', v.code === 0, v.out + v.err)
    const server = await pwfServe(['dev', '--port', '0'], app.root, /pwf dev: serving .* at (http\S+)/)
    const page = await browser.newPage()
    s.page = page
    try {
      // 1. Gated: the wall, and none of the page behind it.
      await timed(s, 'renderMs', async () => {
        await page.goto(server.url)
        await page.waitFor(GATE)
      })
      s.check('signed out: the sign-in wall shows', await page.evaluate(GATE))
      s.check('signed out: no product row in the page', (await page.evaluate(ROWS)).length === 0)
      const receipt = await fetch(`${server.url}_host/surfaces/products.receipt.json`)
      s.check('signed out: the host refuses the receipt (401)', receipt.status === 401, receipt.status)

      // 2. Sign in as the development user through the password form.
      await timed(s, 'signInMs', async () => {
        await page.evaluate(`(() => {
          const gate = document.getElementById('pwapp-sign-in-gate')
          gate.querySelector('input[name="email"]').value = 'dev@example.test'
          gate.querySelector('input[name="password"]').value = 'anything'
          gate.querySelector('form').requestSubmit()
        })()`)
        await page.waitFor(`!${GATE} && ${ROWS}.includes('Pear')`, { what: 'the wall to lift and the seeded rows' })
      })
      s.check('signed in: the seeded rows are listed', (await sortedRows(page)) === SEEDED, await page.evaluate(ROWS))
      const stored = await page.evaluate('Object.keys(sessionStorage).filter((k) => k.startsWith("pwapp_session:"))')
      s.check('signed in: the session is kept for the tab', stored.length === 1, stored)
      const label = await page.evaluate('document.querySelector("[data-session-label]")?.textContent ?? null')
      s.check('signed in: the account pill names the user', typeof label === 'string' && /Developer|dev@example.test/.test(label), label)

      // 3. Create a record through the page's form.
      await timed(s, 'createMs', async () => {
        await page.evaluate(`(() => {
          const form = document.querySelector('form[data-block-id="add"]')
          form.querySelector('input[name="name"]').value = 'Fig'
          form.querySelector('input[name="price"]').value = '3'
          form.requestSubmit()
        })()`)
        await page.waitFor(`${ROWS}.includes('Fig')`, { what: 'the new row' })
      })
      s.check('created: the new record is listed', (await page.evaluate(ROWS)).includes('Fig'))
      const post = page.requests.find((r) => r.method === 'POST' && r.url === `${server.url}_host/records/Product`)
      s.check('created: POST <base>/records/Product was sent', Boolean(post))
      s.check(
        'created: the write carries the session',
        Boolean(post && Object.entries(post.headers).some(([k, v]) => (k.toLowerCase() === 'authorization' && /^Bearer /.test(v)) || k.toLowerCase() === 'x-app-session'))
      )
      const stored2 = await (await fetch(`${server.url}_host/records/Product`, { headers: { authorization: `Bearer ${await page.evaluate('JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find((k) => k.startsWith("pwapp_session:")))).token')}` } })).json()
      s.check('created: the host holds it', stored2.data?.some((r) => r.name === 'Fig' && r.price === 3), stored2.data)
      await checkClean(s, page, 'signed in')

      // 4. Reload: still signed in, still listed.
      await timed(s, 'reloadMs', async () => {
        await page.reload()
        await page.waitFor(`${ROWS}.includes('Fig')`, { what: 'the row after reload' })
      })
      s.check('reloaded: no wall', !(await page.evaluate(GATE)))
      s.check('reloaded: the new record is still listed', (await page.evaluate(ROWS)).includes('Fig'))
      s.check('reloaded: no new sign-in was needed', !page.requests.slice(-50).some((r) => r.url.endsWith('/_host/login') && r.method === 'POST' && page.requests.indexOf(r) > page.requests.indexOf(post)))
      await checkClean(s, page, 'reloaded')

      // 5. Sign out: the wall comes back and the content goes.
      await timed(s, 'signOutMs', async () => {
        await page.evaluate('document.querySelector("[data-session-signout]").click()')
        await page.waitFor(`${GATE} && ${ROWS}.length === 0`, { what: 'the wall back and the rows gone' })
      })
      s.check('signed out: the wall is back', await page.evaluate(GATE))
      s.check('signed out: gated content is gone from the DOM', (await page.evaluate(ROWS)).length === 0)
      s.check('signed out: the session is forgotten', (await page.evaluate('Object.keys(sessionStorage).filter((k) => k.startsWith("pwapp_session:")).length')) === 0)
      s.check('signed out: POST <base>/logout was sent', page.requests.some((r) => r.method === 'POST' && r.url === `${server.url}_host/logout`))
      await checkClean(s, page, 'signed out')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  return
}

// L2 with one more app block that tries to reach an origin the app never
// declared. The policy must stop it, and stopping it must be the only
// violation on the page.
const PROBE_BLOCK = `import * as React from 'react'

/** Tries an undeclared origin and says what happened. */
export const ProbeBlock = ({ block }: { block: { id: string } }) => {
  const [result, setResult] = React.useState('pending')
  React.useEffect(() => {
    fetch('https://not-declared.example/probe')
      .then(() => setResult('reached'))
      .catch((e: unknown) => setResult(\`blocked: \${e instanceof Error ? e.name : String(e)}\`))
  }, [])
  return <p data-block-id={block.id} data-block-type="probe">{result}</p>
}
`

async function cspProbe(browser, s) {
  s.rename('csp probe: an undeclared origin is blocked (pwf run)')
  const app = await prepare(s, 'l2-custom-block')
  try {
    const receiptPath = join(app.root, 'app', 'surfaces', 'home.receipt.json')
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
    receipt.blocks[0].children.push({ id: 'probe', type: 'probe', props: {} })
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
    const dir = join(app.root, 'atoms', 'blocks', 'custom', 'probe')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'component.tsx'), PROBE_BLOCK)
    await writeFile(
      join(dir, 'manifest.json'),
      `${JSON.stringify({ id: 'custom.probe', kind: 'block', version: '1.0.0', category: 'custom', name: 'probe', state: 'stable', knowledge: { purpose: 'CSP probe', useCases: [], composesWith: [], antiPatterns: [] }, definition: { props: [], defaultProps: {}, canHaveChildren: false, traits: [] } }, null, 2)}\n`
    )
    if (!(await validateAndBuild(s, app.root))) return
    const { server, page } = await openBuilt(s, browser, app.root, `/^(blocked|reached)/.test((${textOf('[data-block-id="probe"]')}) ?? '')`)
    try {
      s.check('the policy lists no not-declared.example', !s.policy.includes('not-declared.example'), s.policy)
      const result = await page.evaluate(textOf('[data-block-id="probe"]'))
      s.check('the fetch to the undeclared origin failed', typeof result === 'string' && result.startsWith('blocked'), result)
      s.check('the greeting still renders', (await page.evaluate(textOf('[data-block-id="greeting"]'))) === 'Hello, visitor!')
      const csp = await page.takeCsp()
      const events = csp.page
      // One report per enforced policy: `pwf run` serves the header and the
      // shell carries the meta, and the browser enforces (and reports) both.
      s.check(
        'every violation is the probe: connect-src, not-declared.example',
        events.length >= 1 && events.every((e) => e.directive === 'connect-src' && /not-declared\.example/.test(e.blocked)),
        events
      )
      s.check('the browser log names the blocked request', csp.log.some((l) => /not-declared\.example/.test(l) && /connect-src/.test(l)), csp.log)
      s.csp.checked++
      s.csp.violations += events.length
      s.note(`probe: ${result}; ${events.length} violation report(s), e.g. ${JSON.stringify(events[0] ?? null)}`)
      const p = page.takeProblems()
      const other = p.consoleErrors.filter((e) => !/not-declared\.example|Content Security Policy/.test(e))
      s.check('no other console error', other.length === 0 && p.exceptions.length === 0, { other, exceptions: p.exceptions })
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  return
}

// L2 with one more app block written the 5.0 way: its props are declared in
// manifest.json, the component is a default export, and the page runs only
// the renderer and the runner, with no authoring kit — as every published app does.
const SDK_BLOCK = `export default function QuoteCard({ props, block }) {
  return <blockquote data-block-id={block?.id ?? 'quote'} data-block-type="quote-card">{props.quote}</blockquote>
}
`

async function sdkBlock(browser, s) {
  s.rename('manifest block: a default-export block renders under the renderer and the runner alone (pwf run)')
  const app = await prepare(s, 'l2-custom-block')
  try {
    const receiptPath = join(app.root, 'app', 'surfaces', 'home.receipt.json')
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
    receipt.blocks[0].children.push({ id: 'quote', type: 'quote-card', props: { quote: 'It just rendered.' } })
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
    const dir = join(app.root, 'atoms', 'blocks', 'custom', 'quote-card')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'component.tsx'), SDK_BLOCK)
    await writeFile(
      join(dir, 'manifest.json'),
      `${JSON.stringify({ id: 'custom.quote-card', kind: 'block', version: '1.0.0', category: 'custom', name: 'quote-card', state: 'stable', knowledge: { purpose: 'Quotes a customer', useCases: [], composesWith: [], antiPatterns: [] }, definition: { props: [{ name: 'quote', type: 'string', required: false, default: 'A great product to work with.', bindable: true }], defaultProps: { quote: 'A great product to work with.' }, canHaveChildren: false, traits: [] } }, null, 2)}\n`
    )
    if (!(await validateAndBuild(s, app.root))) return
    const { server, page } = await openBuilt(s, browser, app.root, textOf('[data-block-type="quote-card"]'))
    try {
      s.check('the manifest block renders', (await page.evaluate(textOf('[data-block-type="quote-card"]'))) === 'It just rendered.')
      s.check('no authoring kit is seeded (removed in 5.0)', (await page.evaluate('typeof globalThis.__pwfabric_sdk')) === 'undefined')
      s.check('the greeting still renders', (await page.evaluate(textOf('[data-block-id="greeting"]'))) === 'Hello, visitor!')
      await checkClean(s, page, 'home')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  return
}

// L2 with an app block that uses no React at all: `mount(el, props, ctx)`
// draws with the DOM, `html()` gives its first frame, and a click sends a
// namespaced event through ctx.emit.
const MOUNT_BLOCK = `export const sizing = 'intrinsic'
export function html(props) {
  return '<span data-mount-first>' + String(props.label ?? '') + '</span>'
}
export function mount(el, props, ctx) {
  const button = document.createElement('button')
  button.type = 'button'
  button.setAttribute('data-mount-button', '')
  let n = 0
  const draw = () => { button.textContent = String(props.label ?? '') + ' ' + n }
  draw()
  button.addEventListener('click', () => { n += 1; draw(); ctx.emit('block:click', { n }) }, { signal: ctx.signal })
  el.replaceChildren(button)
  return { update(next) { props = next; draw() } }
}
`

async function mountBlock(browser, s) {
  s.rename('mount block: a block with no React draws, keeps its state and clicks (pwf run)')
  const app = await prepare(s, 'l2-custom-block')
  try {
    const receiptPath = join(app.root, 'app', 'surfaces', 'home.receipt.json')
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
    receipt.blocks[0].children.push({ id: 'counter', type: 'counter', props: { label: 'Clicked' } })
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
    const dir = join(app.root, 'atoms', 'blocks', 'custom', 'counter')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'component.tsx'), MOUNT_BLOCK)
    await writeFile(
      join(dir, 'manifest.json'),
      `${JSON.stringify({ id: 'custom.counter', kind: 'block', version: '1.0.0', category: 'custom', name: 'counter', state: 'stable', knowledge: { purpose: 'Counts clicks', useCases: [], composesWith: [], antiPatterns: [] }, definition: { props: [{ name: 'label', type: 'string', required: false, default: 'Clicked', bindable: true }], defaultProps: { label: 'Clicked' }, canHaveChildren: false, traits: [], events: [{ name: 'block:click', description: 'The counter was pressed.' }] } }, null, 2)}\n`
    )
    if (!(await validateAndBuild(s, app.root))) return
    const index = await readFile(join(app.root, '.pwf', 'out', 'index.html'), 'utf8').catch(() => '')
    s.check('the first frame carries the html() of the block', index.includes('data-mount-first'))
    const { server, page } = await openBuilt(s, browser, app.root, textOf('[data-mount-button]'))
    try {
      s.check('the mount block drew its button', (await page.evaluate(textOf('[data-mount-button]'))) === 'Clicked 0')
      await page.evaluate(`document.querySelector('[data-mount-button]').click()`)
      await page.evaluate(`document.querySelector('[data-mount-button]').click()`)
      s.check('it keeps its own state across clicks', (await page.evaluate(textOf('[data-mount-button]'))) === 'Clicked 2')
      s.check('it sits in a host element with its block id', (await page.evaluate(`document.querySelector('[data-pw-mount][data-block-id="counter"]') !== null`)) === true)
      s.check('the greeting still renders', (await page.evaluate(textOf('[data-block-id="greeting"]'))) === 'Hello, visitor!')
      await checkClean(s, page, 'home')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  return
}

// L2 with a block drawn by Lit's templates through mount(): lit-html comes
// from the app's one shared module (shims/lit-html.mjs), which only an app
// whose blocks import it carries.
const LIT_BLOCK = `import { html, render } from 'lit-html'
import { classMap } from 'lit-html/directives/class-map.js'
export function mount(el, props, ctx) {
  let n = 0
  const draw = () => render(html\`<button type="button" data-lit-button class=\${classMap({ on: n > 0 })} @click=\${() => { n += 1; draw(); ctx.emit('block:click', { n }) }}>\${String(props.label ?? '')} \${n}</button>\`, el)
  draw()
  return { update(next) { props = next; draw() } }
}
`

async function litBlock(browser, s) {
  s.rename('lit block: a mount block drawn with lit-html from the shared module (pwf run)')
  const app = await prepare(s, 'l2-custom-block')
  try {
    const receiptPath = join(app.root, 'app', 'surfaces', 'home.receipt.json')
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
    receipt.blocks[0].children.push({ id: 'litc', type: 'lit-counter', props: { label: 'Lit' } })
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
    const dir = join(app.root, 'atoms', 'blocks', 'custom', 'lit-counter')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'component.tsx'), LIT_BLOCK)
    await writeFile(
      join(dir, 'manifest.json'),
      `${JSON.stringify({ id: 'custom.lit-counter', kind: 'block', version: '1.0.0', category: 'custom', name: 'lit-counter', state: 'stable', knowledge: { purpose: 'Counts clicks with Lit', useCases: [], composesWith: [], antiPatterns: [] }, definition: { props: [{ name: 'label', type: 'string', required: false, default: 'Lit', bindable: true }], defaultProps: { label: 'Lit' }, canHaveChildren: false, traits: [], events: [{ name: 'block:click', description: 'The counter was pressed.' }] } }, null, 2)}\n`
    )
    if (!(await validateAndBuild(s, app.root))) return
    const out = join(app.root, '.pwf', 'out')
    s.check('the app carries the shared Lit module', existsSync(join(out, 'shims', 'lit-html.mjs')))
    s.check('and its licence', existsSync(join(out, 'LICENSES', 'lit-html-BSD-3-Clause.txt')))
    const { server, page } = await openBuilt(s, browser, app.root, textOf('[data-lit-button]'))
    try {
      s.check('the Lit block drew its button', (await page.evaluate(textOf('[data-lit-button]'))) === 'Lit 0')
      await page.evaluate(`document.querySelector('[data-lit-button]').click()`)
      await page.evaluate(`document.querySelector('[data-lit-button]').click()`)
      s.check('Lit updates it in place on each click', (await page.evaluate(textOf('[data-lit-button]'))) === 'Lit 2')
      s.check('a directive (classMap) took effect', (await page.evaluate(`document.querySelector('[data-lit-button]').classList.contains('on')`)) === true)
      s.check('the greeting still renders', (await page.evaluate(textOf('[data-block-id="greeting"]'))) === 'Hello, visitor!')
      await checkClean(s, page, 'home')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  // An app with no Lit block carries no Lit.
  const plain = await prepare(s, 'l2-custom-block')
  try {
    if (await validateAndBuild(s, plain.root)) {
      s.check('an app with no Lit block carries no Lit module', !existsSync(join(plain.root, '.pwf', 'out', 'shims', 'lit-html.mjs')))
    }
  } finally {
    await plain.cleanup()
  }
  return
}

// L2 with a capability of the app's own (5.0): a helper in an expression,
// drawn in the first frame, and an action a click runs.
const IBAN_HANDLER = `export const helpers = {
  format: (v) => String(v ?? '').replace(/\\s+/g, '').replace(/(.{4})/g, '$1 ').trim(),
}
export const actions = {
  validate: async (input) => ({ ok: /^TR[0-9]{24}$/.test(String(input.iban ?? '').replace(/\\s+/g, '')) }),
}
`
const IBAN_MANIFEST = { id: 'capability.iban', kind: 'capability', version: '1.0.0', name: 'iban', state: 'stable',
  knowledge: { purpose: 'Formats and checks a Turkish IBAN', useCases: [], composesWith: [], antiPatterns: [] },
  namespace: 'iban', helpers: [{ name: 'format', description: 'Groups an IBAN by four.' }], actions: [{ name: 'validate', description: 'Checks an IBAN.' }] }

async function capabilityScenario(browser, s) {
  s.rename('capability: a helper in the first frame and an action on click (pwf run)')
  const app = await prepare(s, 'l2-custom-block')
  try {
    const receiptPath = join(app.root, 'app', 'surfaces', 'home.receipt.json')
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
    receipt.blocks[0].children.push(
      { id: 'formatted', type: 'text', props: { content: 'IBAN {{iban.format(state.iban)}}' } },
      { id: 'counter', type: 'counter', props: { label: 'Check' } },
      { id: 'verdict', type: 'text', props: { content: 'valid={{state.check.ok}}' } },
    )
    receipt.capabilities = [{ capability: 'platform/persistence', config: {
      initialState: { iban: 'TR330006100519786457841326' },
      behaviors: [{ id: 'check', event: 'block:click', targetBlockId: 'counter', actions: [{ type: 'capability', capability: 'iban', action: 'validate', input: { iban: '{{state.iban}}' }, resultKey: 'check' }] }],
    } }]
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
    const blockDir = join(app.root, 'atoms', 'blocks', 'custom', 'counter')
    await mkdir(blockDir, { recursive: true })
    await writeFile(join(blockDir, 'component.tsx'), MOUNT_BLOCK)
    await writeFile(join(blockDir, 'manifest.json'), `${JSON.stringify({ id: 'custom.counter', kind: 'block', version: '1.0.0', category: 'custom', name: 'counter', state: 'stable', knowledge: { purpose: 'Counts clicks', useCases: [], composesWith: [], antiPatterns: [] }, definition: { props: [{ name: 'label', type: 'string', required: false, default: 'Clicked', bindable: true }], defaultProps: { label: 'Clicked' }, canHaveChildren: false, traits: [], events: [{ name: 'block:click', description: 'The counter was pressed.' }] } }, null, 2)}\n`)
    const capDir = join(app.root, 'atoms', 'capabilities', 'iban')
    await mkdir(capDir, { recursive: true })
    await writeFile(join(capDir, 'handler.ts'), IBAN_HANDLER)
    await writeFile(join(capDir, 'manifest.json'), `${JSON.stringify(IBAN_MANIFEST, null, 2)}\n`)
    if (!(await validateAndBuild(s, app.root))) return
    const out = join(app.root, '.pwf', 'out')
    s.check('the app ships the capability it uses', existsSync(join(out, 'capabilities', 'manifest.json')))
    const index = await readFile(join(out, 'index.html'), 'utf8').catch(() => '')
    s.check('the first frame carries the helper\'s result', index.includes('IBAN TR33 0006 1005 1978 6457 8413 26'))
    const { server, page } = await openBuilt(s, browser, app.root, textOf('[data-mount-button]'))
    try {
      s.check('the helper draws in the browser too', (await page.evaluate(textOf('[data-block-id="formatted"]'))).includes('TR33 0006 1005'))
      await page.evaluate(`document.querySelector('[data-mount-button]').click()`)
      await page.evaluate('new Promise((r) => setTimeout(r, 300))')
      s.check('the action ran and wrote its result', (await page.evaluate(textOf('[data-block-id="verdict"]'))).includes('valid=true'))
      await checkClean(s, page, 'home')
    } finally {
      await server.stop()
    }
  } finally {
    await app.cleanup()
  }
  const plain = await prepare(s, 'l2-custom-block')
  try {
    if (await validateAndBuild(s, plain.root)) s.check('an app that uses no capability ships none', !existsSync(join(plain.root, '.pwf', 'out', 'capabilities')))
  } finally {
    await plain.cleanup()
  }
  return
}

// L2 with a host hook (app/host.mjs, 5.0.1): the generated boot mounts the
// app with Interaction on and hands the instance to the hook. A mount block
// publishes an action with an array input; navigate_page takes a query.
const HOST_HOOK = `export const interaction = {
  pages: ['home'],
  allowBlock: (id) => id === 'picker',
  discover: () => true,
  authorize: () => true,
}
export function onInstance(instance, engine) {
  const tools = engine.createMcpToolAdapter(instance.interaction)
  window.__pwHost = { observe: () => instance.interaction.observe(), tools }
}
`
const PICKER_BLOCK = `export function mount(el, props, ctx) {
  const out = document.createElement('output')
  out.setAttribute('data-picked', '')
  el.replaceChildren(out)
  const descriptor = { id: 'pick', description: 'Pick solutions', effect: 'ui',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string', enum: ['bpm', 'crm', 'erp'] }, minItems: 1, maxItems: 2 } }, required: ['ids'], additionalProperties: false } }
  const detail = { content: { picked: [] }, actions: [{ descriptor, handler: (input, signal, commit) => { commit(() => { out.textContent = input.ids.join(',') }); return { picked: input.ids } } }] }
  if (ctx.interactive) el.dispatchEvent(new CustomEvent('pw:publish', { bubbles: true, detail }))
  return { unmount() { detail.release && detail.release() } }
}
`

async function hostHook(browser, s) {
  s.rename('host hook: app/host.mjs mounts the app with Interaction (pwf run and pwf dev)')
  const app = await prepare(s, 'l2-custom-block')
  try {
    const receiptPath = join(app.root, 'app', 'surfaces', 'home.receipt.json')
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
    receipt.blocks[0].children.push({ id: 'picker', type: 'picker', props: {} })
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
    const dir = join(app.root, 'atoms', 'blocks', 'custom', 'picker')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'component.tsx'), PICKER_BLOCK)
    await writeFile(join(dir, 'manifest.json'), `${JSON.stringify({ id: 'custom.picker', kind: 'block', version: '1.0.0', category: 'custom', name: 'picker', state: 'stable', knowledge: { purpose: 'Shows what an assistant picked', useCases: [], composesWith: [], antiPatterns: [] }, definition: { props: [], defaultProps: {}, canHaveChildren: false, traits: [], events: [] } }, null, 2)}\n`)
    await writeFile(join(app.root, 'app', 'host.mjs'), HOST_HOOK)
    if (!(await validateAndBuild(s, app.root))) return
    const boot = await readFile(join(app.root, '.pwf', 'out', 'index.html'), 'utf8').then((html) => /assets\/(boot\.[a-f0-9]+\.js)/.exec(html)?.[1])
    const bootJs = boot ? await readFile(join(app.root, '.pwf', 'out', 'assets', boot), 'utf8') : ''
    s.check('the generated boot imports the compiled hook', /import \* as host from "\.\/host\.[a-f0-9]+\.js"/.test(bootJs), bootJs)
    const drive = async (page, where) => {
      await page.waitFor(`window.__pwHost && window.__pwHost.observe().actions.length === 2`, { timeoutMs: 30_000 })
      const listed = await page.evaluate(`JSON.stringify(window.__pwHost.tools.listTools())`).then(JSON.parse)
      const names = listed.tools.map((t) => t.name).sort()
      s.check(`${where}: the tools are navigate_page and the block's pick`, JSON.stringify(names) === '["navigate_page","pick"]', names)
      const pick = listed.tools.find((t) => t.name === 'pick')
      s.check(`${where}: an array input is listed as JSON Schema`, pick?.inputSchema.properties.ids.type === 'array' && pick.inputSchema.properties.ids.maxItems === 2, pick)
      const call = (name, args) => page.evaluate(`window.__pwHost.tools.callTool(${JSON.stringify(name)}, ${JSON.stringify(args)}, window.__pwHost.observe().revision).then((r) => r.content[0].text)`).then(JSON.parse)
      s.check(`${where}: too many items is invalid_input`, (await call('pick', { ids: ['bpm', 'crm', 'erp'] })).code === 'invalid_input')
      const picked = await call('pick', { ids: ['bpm', 'erp'] })
      s.check(`${where}: an array input runs the action`, JSON.stringify(picked) === '{"ok":true,"value":{"picked":["bpm","erp"]}}', picked)
      s.check(`${where}: and its commit drew it`, (await page.evaluate(textOf('[data-picked]'))) === 'bpm,erp')
      s.check(`${where}: a query with a / is invalid_input`, (await call('navigate_page', { page: 'home', query: 'a=/x' })).code === 'invalid_input')
      const nav = await call('navigate_page', { page: 'home', query: 'id=bpm' })
      s.check(`${where}: navigate_page with a query is done`, JSON.stringify(nav) === '{"ok":true,"value":{"page":"home","query":"id=bpm"}}', nav)
      await page.waitFor(`location.href.includes('home?id=bpm')`, { timeoutMs: 10_000 })
      s.check(`${where}: and the address carries the query`, (await page.evaluate('location.href')).includes('home?id=bpm'))
      await checkClean(s, page, where)
    }
    const { server, page } = await openBuilt(s, browser, app.root, `window.__pwHost !== undefined`)
    try {
      await drive(page, 'pwf run')
    } finally {
      await server.stop()
    }
    const dev = await pwfServe(['dev', '--port', '0'], app.root, /pwf dev: serving .* at (http\S+)/)
    try {
      const page = await browser.newPage()
      s.page = page
      await page.goto(dev.url)
      await page.waitFor(`window.__pwHost !== undefined`, { timeoutMs: 60_000 })
      await drive(page, 'pwf dev')
    } finally {
      await dev.stop()
    }
  } finally {
    await app.cleanup()
  }
  // An app without the file gets the boot it always had.
  const plain = await prepare(s, 'l2-custom-block')
  try {
    if (await validateAndBuild(s, plain.root)) {
      const out = join(plain.root, '.pwf', 'out', 'assets')
      const names = await readdir(out)
      s.check('an app without app/host.mjs ships no host module', !names.some((n) => n.startsWith('host.')), names)
    }
  } finally {
    await plain.cleanup()
  }
  return
}

async function realFoundation(browser, s) {
  s.rename(`real foundation (pwf create + pwf dev): ${foundationDir}`)
  const dir = await mkdtemp(join(tmpdir(), 'pwf-e2e-foundation-'))
  try {
    const c = await timed(s, 'createMs', () => pwf(['create', 'demo', '--foundation', foundationDir], dir))
    s.check('pwf create exits 0', c.code === 0, c.out + c.err)
    const root = join(dir, 'demo')
    if (c.code !== 0) return
    const v = await timed(s, 'validateMs', () => pwf(['validate'], root))
    s.check('pwf validate exits 0', v.code === 0, v.out + v.err)
    const receipt = JSON.parse(await readFile(join(root, 'app', 'surfaces', 'home.receipt.json'), 'utf8'))
    const blocks = receipt.blocks
    const server = await pwfServe(['dev', '--port', '0'], root, /pwf dev: serving .* at (http\S+)/)
    try {
      const built = /built in (\d+) ms[^\n]*/.exec(server.output())
      if (built) s.note(`dev: ${built[0]}`)
      const page = await browser.newPage()
      s.page = page
      const texts = blocks.map((b) => Object.values(b.props).find((v) => typeof v === 'string' && v !== '/' && v !== 'h1'))
      await timed(s, 'devRenderMs', async () => {
        await page.goto(server.url)
        await page.waitFor(`document.body.innerText.includes(${JSON.stringify(texts[0])})`, { timeoutMs: 60_000 })
      })
      const body = await page.evaluate('document.body.innerText')
      for (const [i, b] of blocks.entries()) {
        s.check(`home: ${b.type} "${texts[i]}" renders`, typeof texts[i] === 'string' && body.includes(texts[i]), body.slice(0, 300))
      }
      const typed = await page.evaluate('[...new Set([...document.querySelectorAll("[data-block-type]")].map((e) => e.getAttribute("data-block-type")))]')
      s.note(`rendered block types: ${typed.join(', ') || '(none marked with data-block-type)'}`)
      await checkClean(s, page, 'home')
    } finally {
      await server.stop()
    }
    const b = await timed(s, 'buildMs', () => pwf(['build'], root))
    s.check('pwf build exits 0', b.code === 0, b.out + b.err)
    if (b.code === 0) {
      const first = (receipt.blocks[0]?.props?.text ?? receipt.blocks[0]?.props?.content ?? '').toString()
      const browserStatic = await openBuilt(s, browser, root, `document.body.innerText.includes(${JSON.stringify(first)})`, 'staticRenderMs')
      try {
        await checkClean(s, browserStatic.page, 'home (pwf run)')
      } finally {
        await browserStatic.server.stop()
      }
    }
  } finally {
    await removeDir(dir).catch(() => undefined)
  }
  return
}

/** What a page shows and what went wrong on it, for a failure report. */
async function describePage(page) {
  return {
    url: await page.evaluate('location.href'),
    text: (await page.evaluate('document.body.innerText')).slice(0, 400),
    lastRequests: page.requests.slice(-8).map((r) => `${r.method} ${r.url}`),
    ...page.takeProblems(),
  }
}

// ── main ─────────────────────────────────────────────────────────────

const SCENARIOS = { l1, 'l1-path': l1Path, l2, l3, 'l3-dev': l3Dev, 'l3-loop': l3Loop, 'csp-probe': cspProbe, 'sdk-block': sdkBlock, 'mount-block': mountBlock, 'lit-block': litBlock, capability: capabilityScenario, 'host-hook': hostHook, foundation: realFoundation }
const browser = await launchChrome({ chrome: chromePath })
log(`chrome: ${browser.version} (${chromePath})`)
const results = []
try {
  for (const [name, run] of Object.entries(SCENARIOS)) {
    if (!only.has(name)) continue
    if (name === 'foundation' && !foundationDir) continue
    const t0 = performance.now()
    const s = new Scenario(name)
    try {
      await run(browser, s)
    } catch (e) {
      s.check('the scenario ran to the end', false, e instanceof Error ? e.message : String(e))
      if (s.page) s.note(`page when it stopped: ${JSON.stringify(await describePage(s.page).catch((x) => String(x)))}`)
    }
    const result = s.result()
    result.timings.totalMs = Math.round(performance.now() - t0)
    results.push(result)
    log(
      `${result.ok ? 'PASS' : 'FAIL'} ${result.name}: ${result.assertions.passed} passed, ${result.assertions.failed} failed; ${Object.entries(result.timings)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')}`
    )
    log(`  csp: ${result.csp.violations} violations over ${result.csp.checked} checks`)
    for (const f of result.failures) log(`  ✗ ${f}`)
    for (const f of result.findings) log(`  • ${f}`)
  }
} finally {
  await browser.close()
}
finish({ chrome: browser.version, results }, results.every((r) => r.ok) ? 0 : 1)
