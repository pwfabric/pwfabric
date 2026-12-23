/**
 * `pwf check`: the links a page names in all their forms, the flags it
 * refuses, and --hydration end to end through a stand-in Chromium.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from '../../index.js'
import { brokenLinks, documentLinks, documentWeights, mediaLinks, runCheck } from '../../commands/check.js'
import { readBuiltOutput } from '../../commands/lib/built-output.js'
import { parseArgs } from '../../args.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

async function built(router = 'path', base?: string): Promise<{ cwd: string; root: string; out: string }> {
  const cwd = await tempDir()
  expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  const root = join(cwd, 'demo')
  expect(await main(['page', 'add', 'pricing', '--title', 'Pricing'], capture(root).io)).toBe(0)
  const c = capture(root)
  expect(await main(['build', '--router', router, ...(base ? ['--base', base] : [])], c.io), c.text()).toBe(0)
  return { cwd, root, out: join(root, '.pwf', 'out') }
}

async function withBody(out: string, html: string): Promise<void> {
  const index = join(out, 'index.html')
  await writeFile(index, (await readFile(index, 'utf8')).replace('</body>', `${html}</body>`))
}

describe('documentLinks and mediaLinks', () => {
  it('read single-quoted attributes, entities and empty srcset parts', () => {
    expect(documentLinks(`<a href='a/?x=1&amp;y=2'>a</a><img srcset="b.png 1x, , c.png 2x">`)).toEqual(['a/?x=1&y=2', 'b.png', 'c.png'])
  })

  it('read only the attributes of real elements: an address inside a code sample is text, not a link', () => {
    const html = [
      '<p>Link the logo:</p>',
      // A code block as a highlighter writes it: the tag is text, its quotes need no escaping.
      '<pre data-lang="html"><code>&lt;<span data-tok="tag">img</span> src="./assets/logo.png"&gt;\n&lt;a href="/missing/"&gt;x&lt;/a&gt;</code></pre>',
      '<p>Or inline: <code>&lt;link href="theme.css"&gt;</code> and <code>srcset="a.png 1x, b.png 2x"</code>.</p>',
      // A real link inside a code span is still a link.
      '<p><a href="/cli/"><code>pwf build</code></a></p>',
      // Script, style, title and comment text are not markup either.
      `<script>document.write('<img src="from-script.png">')</script><style>a[href="x"]::after{content:'<a href="y">'}</style>`,
      '<title>An <a href="t"> in a title</title><!-- <img src="commented.png"> --><textarea><a href="typed"></textarea>',
      '<script type="module" src="./assets/runner.js"></script>',
      `<img alt="a > b" src="real.png" srcset='r1.png 1x, r2.png 2x'>`,
    ].join('')
    expect(documentLinks(html)).toEqual(['/cli/', './assets/runner.js', 'real.png', 'r1.png', 'r2.png'])
  })

  it('say why a video or audio file loads up front, from its own src or its sources', () => {
    expect(mediaLinks(`<video preload><source src='a.mp4'></video><audio preload=auto src="b.mp3"></audio><video autoplay src="c.webm"></video><video preload="none" src="d.mp4"></video>`)).toEqual([
      { url: 'a.mp4', kind: 'video', upfront: 'preload' },
      { url: 'b.mp3', kind: 'audio', upfront: 'preload' },
      { url: 'c.webm', kind: 'video', upfront: 'autoplay' },
      { url: 'd.mp4', kind: 'video' },
    ])
  })
})

describe('brokenLinks', () => {
  it('skips templates, anchors and other sites; takes the origin’s links as its own; names what is outside the base or no address', async () => {
    const { out } = await built('path', '/shop/')
    await withBody(
      out,
      [
        '<a href="{{state.next}}">t</a>',
        '<a href="#top">anchor</a>',
        '<a href="">empty</a>',
        '<a href="https://example.com/">other site</a>',
        '<a href="https://shop.example/shop/pricing/">own origin</a>',
        '<a href="https://shop.example">own origin root</a>',
        '<a href="/elsewhere/">outside</a>',
        '<a href="%E0%A4%A">bad</a>',
        '<a href="./#/pricing">hash route in path build</a>',
      ].join('')
    )
    const r = brokenLinks(await readBuiltOutput(out), 'https://shop.example')
    expect(r.broken.map((b) => `${b.link} — ${b.why}`)).toEqual(["https://shop.example — is outside the app's base /shop/", "/elsewhere/ — is outside the app's base /shop/", '%E0%A4%A — is not a valid address'])
  })

  it('reports no address written inside a code sample, and still reports a real broken link beside it', async () => {
    const { out } = await built()
    await withBody(out, '<pre><code>&lt;script src="./assets/boot.js"&gt;&lt;/script&gt;\n&lt;link href="./assets/theme.css"&gt;</code></pre><a href="nowhere/">real</a>')
    const r = brokenLinks(await readBuiltOutput(out))
    expect(r.broken.map((b) => b.link)).toEqual(['nowhere/'])
  })

  it('a file the app server answers is no broken page link (5.3)', async () => {
    const { out } = await built('path', '/shop/')
    await withBody(out, '<a href="/shop/feed.xml">feed</a><a href="/shop/nowhere/">real</a><a href="/shop/robots.txt">in the build</a>')
    const r = brokenLinks(await readBuiltOutput(out))
    expect(r.broken.map((b) => b.link)).toEqual(['/shop/nowhere/'])
    // not in the build: listed apart, no failure; a file the build holds passes
    expect(r.fromServer.map((b) => b.link)).toEqual(['/shop/feed.xml'])
  })

  it('accepts a redirect off-site', async () => {
    const { root, out } = await built()
    const plan = JSON.parse(await readFile(join(root, 'app', 'plan.json'), 'utf8'))
    plan.redirects = [{ from: '/docs/', to: 'https://docs.example.com/' }]
    await writeFile(join(root, 'app', 'plan.json'), JSON.stringify(plan))
    expect(await main(['build'], capture(root).io)).toBe(0)
    await withBody(out, '<a href="docs/">docs</a>')
    expect(brokenLinks(await readBuiltOutput(out)).broken).toEqual([])
  })
})

describe('pwf check --weight', () => {
  it('counts an eager picture and lists a lazy one apart, alone or in a <picture>', async () => {
    const { root, out } = await built()
    await mkdir(join(out, 'media'), { recursive: true })
    await writeFile(join(out, 'media', 'eager.jpg'), new Uint8Array(60 * 1024).map((_, i) => (i * 7919) % 251))
    await writeFile(join(out, 'media', 'lazy.jpg'), new Uint8Array(200 * 1024).map((_, i) => (i * 104729) % 241))
    await writeFile(join(out, 'media', 'lazy-wide.webp'), new Uint8Array(100 * 1024).map((_, i) => (i * 31) % 239))
    const index = (await readBuiltOutput(out)).files.get('index.html') as Uint8Array
    const page = async (html: string) => {
      await writeFile(join(out, 'index.html'), new TextDecoder().decode(index).replace('</body>', `${html}</body>`))
      return documentWeights(await readBuiltOutput(out), 500).find((d) => d.document === 'index.html')!
    }
    const bare = await page('')
    const eager = await page('<img src="media/eager.jpg" alt="">')
    const both = await page(
      '<img src="media/eager.jpg" alt=""><img loading="lazy" src="media/lazy.jpg" alt=""><picture><source srcset="media/lazy-wide.webp 2x"><img src="media/lazy.jpg" loading=\'lazy\' alt=""></picture>'
    )
    expect(eager.files).toBe(bare.files + 1)
    expect(eager.raw - bare.raw).toBeGreaterThan(60 * 1024)
    expect(both.files).toBe(eager.files)
    expect(both.raw - eager.raw).toBeLessThan(1024)
    expect(both.deferred.map((d) => d.file).sort()).toEqual(['media/lazy-wide.webp', 'media/lazy.jpg'])
    expect(both.deferred[0]?.why).toMatch(/loading="lazy"/)
    const c = capture(root)
    await runCheck(parseArgs(['check', out, '--weight']).args, c.io)
    expect(c.text()).toMatch(/media\/lazy\.jpg\s+[\d.]+ KB raw, not counted: a lazy picture/)
  })
})

describe('runCheck flags', () => {
  it('refuses a second folder, a budget that is no size and widths that are no window', async () => {
    const { out } = await built()
    const run = (argv: string[]) => runCheck(parseArgs(['check', ...argv]).args, capture(out).io)
    await expect(run([out, 'extra'])).rejects.toThrow(/unexpected argument "extra"/)
    await expect(run([out, '--budget', '0'])).rejects.toThrow(/--budget takes kilobytes/)
    await expect(run([out, '--widths', '390,abc'])).rejects.toThrow(/--widths takes window widths/)
    await expect(run([out, '--widths', '100'])).rejects.toThrow(/--widths takes window widths/)
  })
})

/** A Chromium whose pages all keep and hydrate their frame, and that names each address it opens. */
function chromium(opened: string[], seen: Record<string, unknown> = {}) {
  return {
    launch: async () => ({
      newContext: async () => ({
        route: async () => {},
        close: async () => {},
        newPage: async () => ({
          on: () => {},
          route: async () => {},
          addInitScript: async () => {},
          goto: async (url: string) => void opened.push(url.replace(/^http:\/\/127\.0\.0\.1:\d+/, '')),
          waitForTimeout: async () => {},
          evaluate: async () => ({ shown: null, layoutLeft: false, painted: 5, kept: true, hydrated: true, gone: [], goneBlocks: [], ...seen }),
          close: async () => {},
        }),
      }),
      close: async () => {},
    }),
  }
}

describe('pwf check --hydration', () => {
  it('opens every painted page at each width, by path, and passes them', async () => {
    const { root, out } = await built('path')
    const opened: string[] = []
    const c = capture(root)
    expect(await runCheck(parseArgs(['check', out, '--hydration', '--widths', '390,1280']).args, c.io, { loadPlaywright: async () => chromium(opened) as never }), c.text()).toBe(0)
    expect(opened).toEqual(expect.arrayContaining(['/', '/pricing/']))
    expect(opened.filter((o) => o === '/')).toHaveLength(2)
    expect(c.out.join('\n')).toMatch(/ok {3}\/pricing\/ @1280/)
  })

  it('runs pages at once, reports them in visit order, and a page that fails is found wherever it sits', async () => {
    const { root, out } = await built('path')
    let open = 0
    let most = 0
    // Each page answers after a different delay, so the order they finish in is not the order they started in.
    const delays = [40, 5, 25, 1, 30, 10, 15, 2]
    let started = 0
    const scripted = {
      launch: async () => ({
        newContext: async () => {
          open++
          most = Math.max(most, open)
          return {
          route: async () => {},
          close: async () => {
            open--
          },
          newPage: async () => {
            const mine = started++
            let url = ''
            return {
              on: () => {},
              route: async () => {},
              addInitScript: async () => {},
              goto: async (u: string) => {
                url = u.replace(/^http:\/\/127\.0\.0\.1:\d+/, '')
                await new Promise((r) => setTimeout(r, delays[mine % delays.length]))
              },
              waitForTimeout: async () => {},
              // /pricing/ loses a node that was painted (a redraw after hydration) at every width; / does not
              evaluate: async () => ({
                shown: null,
                layoutLeft: false,
                painted: 5,
                kept: true,
                hydrated: true,
                gone: url === '/pricing/' && bad.has(mine) ? ['div in text#t1'] : [],
                goneBlocks: url === '/pricing/' && bad.has(mine) ? ['t1'] : [],
              }),
              close: async () => {},
            }
          },
          }
        },
        close: async () => {},
      }),
    }
    const bad = new Set<number>()
    const args = parseArgs(['check', out, '--hydration', '--widths', '390,768,1024,1280']).args
    for (let i = 0; i < 16; i++) bad.add(i)
    const c = capture(root)
    expect(await runCheck(args, c.io, { loadPlaywright: async () => scripted as never })).toBe(1)
    const lines = c.out.join('\n').split('\n').filter((l) => /^(ok|FAIL|skip)/.test(l))
    // visit order: every width of one page, then the next page; the failing page's four widths are all reported
    expect(lines.map((l) => l.replace(/\s.*@/, ' @'))).toEqual([
      'ok @390', 'ok @768', 'ok @1024', 'ok @1280',
      'FAIL @390', 'FAIL @768', 'FAIL @1024', 'FAIL @1280',
    ])
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThanOrEqual(4)
  })

  it('opens every page at its own address in every locale, and the not-found page under each locale', async () => {
    const cwd = await tempDir()
    expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
    const root = join(cwd, 'demo')
    expect(await main(['locale', 'add', 'de'], capture(root).io)).toBe(0)
    expect(await main(['page', 'add', 'about', '--title', 'About', '--path', 'de=ueber-uns'], capture(root).io)).toBe(0)
    const b = capture(root)
    expect(await main(['build', '--router', 'path'], b.io), b.text()).toBe(0)
    const out = join(root, '.pwf', 'out')
    const opened: string[] = []
    const c = capture(root)
    expect(await runCheck(parseArgs(['check', out, '--hydration']).args, c.io, { loadPlaywright: async () => chromium(opened) as never }), c.text()).toBe(0)
    expect(opened).toEqual(expect.arrayContaining(['/', '/about/', '/de/', '/de/ueber-uns/']))
    expect(opened).not.toContain('/de/about/')
    expect(opened).not.toContain('/ueber-uns/')
    expect(c.out.join('\n')).toMatch(/ok {3}\/de\/ueber-uns\/ \[de\] @390/)
  })

  it('opens pages by hash route, fails a page that was not hydrated, and reports it in --json', async () => {
    const { root, out } = await built('hash')
    const opened: string[] = []
    const c = capture(root)
    expect(await runCheck(parseArgs(['check', out, '--hydration', '--json']).args, c.io, { loadPlaywright: async () => chromium(opened, { hydrated: false }) as never })).toBe(1)
    expect(opened).toContain('/#/pricing')
    const report = JSON.parse(c.out.join('\n'))
    expect(report.hydration.ok).toBe(false)
    expect(report.hydration.lines.join('\n')).toMatch(/FAIL \/#\/pricing @390\n {7}the painted root was not hydrated/)
  })

  it('a build with no first paint is "skipped", not a pass, in the text and in --json; a hydrated build is "passed", a failed one "failed"', async () => {
    const { root, out } = await built('path')
    const index = join(out, 'index.html')
    await writeFile(index, (await readFile(index, 'utf8')).replace(/<script type="application\/json" id="pw-first-paint">[\s\S]*?<\/script>/, ''))
    const c = capture(root)
    expect(await runCheck(parseArgs(['check', out, '--hydration']).args, c.io, { loadPlaywright: async () => chromium([]) as never })).toBe(0)
    expect(c.out.join('\n')).toMatch(/hydration: SKIPPED, not checked: the app requires sign-in/)
    expect(c.out.join('\n')).not.toMatch(/\bok {3}/)
    const j = capture(root)
    expect(await runCheck(parseArgs(['check', out, '--hydration', '--json']).args, j.io, { loadPlaywright: async () => chromium([]) as never })).toBe(0)
    const skipped = JSON.parse(j.out.join('\n')).hydration
    expect(skipped).toMatchObject({ ok: true, status: 'skipped' })
    expect(skipped.reason).toMatch(/requires sign-in/)
    // Skipped from the build alone: no browser is looked for (finding one could hang).
    const never = capture(root)
    let looked = false
    expect(await runCheck(parseArgs(['check', out, '--hydration']).args, never.io, { loadPlaywright: async () => ((looked = true), chromium([])) as never })).toBe(0)
    expect(looked).toBe(false)
    // Positive controls: a page that hydrates passes, one that does not fails, with a status each.
    const withPaint = await built('path')
    const p = capture(withPaint.root)
    await runCheck(parseArgs(['check', withPaint.out, '--hydration', '--json']).args, p.io, { loadPlaywright: async () => chromium([]) as never })
    expect(JSON.parse(p.out.join('\n')).hydration.status).toBe('passed')
    const f = capture(withPaint.root)
    await runCheck(parseArgs(['check', withPaint.out, '--hydration', '--json']).args, f.io, { loadPlaywright: async () => chromium([], { hydrated: false }) as never })
    expect(JSON.parse(f.out.join('\n')).hydration.status).toBe('failed')
  })
})
