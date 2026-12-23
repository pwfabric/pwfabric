/**
 * `pwf validate` look findings (report mode: warnings only): theme contrast,
 * picture alts, icon names, skip link and main landmark, heading structure.
 */
import { describe, expect, it } from 'vitest'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { main } from '../../index.js'
import {
  checkHeadings,
  checkIcons,
  checkFrameOrigins,
  checkImageAlts,
  checkLandmarks,
  checkPatterns,
  mediaPathOf,
  themeContrastIssues,
  type LookContext,
} from '../../commands/lib/look.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

const codes = (issues: { code: string }[]): string[] => issues.map((i) => i.code)

const manifest = (name: string, props: Record<string, unknown>[]): Record<string, unknown> => ({ id: `x.${name}`, kind: 'block', name, definition: { props } })
const MANIFESTS: Record<string, Record<string, unknown>> = {
  icon: manifest('icon', [{ name: 'name', jsonSchema: { type: 'string' } }]),
  button: manifest('button', [{ name: 'label' }, { name: 'icon' }]),
  'bottom-bar': manifest('bottom-bar', [{ name: 'items' }]),
  'app-rail': manifest('app-rail', [{ name: 'items' }]),
  // foundation 3.5.0: the rail draws its own skip link.
  'app-rail-350': manifest('app-rail', [{ name: 'items' }, { name: 'skipTo', bindable: false }]),
  navbar: manifest('navbar', [{ name: 'links' }, { name: 'skipTo', bindable: false }]),
  repeater: manifest('repeater', [{ name: 'iconMap' }, { name: 'iconDefault' }]),
  dropdown: manifest('dropdown', [{ name: 'icon' }]),
  image: manifest('image', [{ name: 'src' }, { name: 'alt' }]),
  avatar: manifest('avatar', [{ name: 'src' }, { name: 'alt' }, { name: 'name' }]),
  heading: manifest('heading', [{ name: 'text' }, { name: 'level', jsonSchema: { anyOf: [{ type: 'string', enum: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] }, { type: 'integer' }] }, default: 'h2' }]),
  container: manifest('container', [{ name: 'landmark' }]),
  input: manifest('input', [{ name: 'pattern' }, { name: 'patternMessage' }]),
  embed: manifest('embed', [{ name: 'src' }, { name: 'title' }]),
}

function ctx(over: Partial<LookContext> = {}): LookContext {
  return {
    manifestOf: (type) => MANIFESTS[type],
    icons: new Set(['circle', 'home', 'calendar', 'arrow-right']),
    decorative: () => false,
    slotFilled: () => false,
    ...over,
  }
}

const page = (...blocks: unknown[]): { blocks: unknown[] } => ({ blocks })
const P = 'app/surfaces/home.receipt.json'

describe('THEME_CONTRAST_TEXT / THEME_CONTRAST_CONTROL', () => {
  it('a readable theme is no finding, light and dark', () => {
    expect(themeContrastIssues({ theme: { colors: { text: '#111111', textMuted: '#555555' } }, mode: { policy: 'system' } }, 'a', 'the app')).toEqual([])
  })

  it('a faint textMuted is a text warning naming the pair, the ratio, the line and that it is measured as written', () => {
    const issues = themeContrastIssues({ theme: { colors: { textMuted: '#bbbbbb' } }, mode: { policy: 'light' } }, 'app/definitions/appearance.json', 'the app')
    expect(codes(issues)).toEqual(['THEME_CONTRAST_TEXT', 'THEME_CONTRAST_TEXT'])
    expect(issues.every((i) => i.severity === 'warning')).toBe(true)
    expect(issues[0]?.message).toMatch(/light: textMuted on background is 1\.92:1 \(#bbbbbb on #ffffff\), text needs 4\.5:1; textMuted is measured as written/)
  })

  it('a selected fill that does not stand out of the card is a control warning (extended pairs)', () => {
    const issues = themeContrastIssues({ theme: { colors: { primary: '#eeeeee' } }, mode: { policy: 'light' } }, 'a', 'the app')
    expect(codes(issues)).toContain('THEME_CONTRAST_CONTROL')
    expect(issues.find((i) => i.code === 'THEME_CONTRAST_CONTROL')?.message).toMatch(/primary on (card|background) is [\d.]+:1 .*a selected item needs 3:1/)
  })

  it('judges only the modes the policy draws', () => {
    const dark = { theme: {}, darkTheme: { colors: { background: '#000000', card: '#000000', text: '#111111' } } }
    expect(themeContrastIssues({ ...dark, mode: { policy: 'light' } }, 'a', 'x')).toEqual([])
    const both = themeContrastIssues({ ...dark, mode: { policy: 'system' } }, 'a', 'x')
    expect(both.length).toBeGreaterThan(0)
    expect(both.every((i) => i.message.includes(', dark:'))).toBe(true)
  })

  it('a runner preset named by use is worn (theme-zinc reads)', () => {
    expect(themeContrastIssues({ use: 'theme-zinc', mode: { policy: 'system' } }, 'a', 'x')).toEqual([])
    expect(codes(themeContrastIssues({ use: 'zinc', theme: { colors: { textMuted: '#cccccc' } } }, 'a', 'x'))).toContain('THEME_CONTRAST_TEXT')
  })
})

describe('ICON_UNKNOWN', () => {
  it('flags an icon name the set does not carry, in the icon block, a prop and a list item', () => {
    const issues = checkIcons(
      page(
        { id: 'i', type: 'icon', props: { name: 'wrench' } },
        { id: 'b', type: 'button', props: { label: 'Go', icon: 'arrow-rigth' } },
        { id: 'bar', type: 'bottom-bar', props: { items: [{ label: 'Home', href: '/', icon: 'home' }, { label: 'Book', href: '/b', icon: 'calender' }] } },
        { id: 'r', type: 'repeater', props: { iconMap: { a: 'home', b: 'nope' }, iconDefault: 'circle' } },
      ),
      P,
      ctx(),
    )
    expect(codes(issues)).toEqual(['ICON_UNKNOWN', 'ICON_UNKNOWN', 'ICON_UNKNOWN', 'ICON_UNKNOWN'])
    expect(issues[0]?.message).toContain('"wrench"')
    expect(issues[1]?.message).toContain('"arrow-rigth"')
    expect(issues[1]?.message).toContain('"arrow-right"')
    expect(issues[2]?.message).toContain('items[1].icon')
    expect(issues[3]?.message).toContain('iconMap.b')
  })

  it('leaves known names, glyphs, undeclared props and unknown blocks alone (a binding is an info); judges nothing without an icon set', () => {
    const receipt = page(
      { id: 'i', type: 'icon', props: { name: '{{row.icon}}' } },
      { id: 'b', type: 'button', props: { icon: 'calendar' } },
      { id: 'd', type: 'dropdown', props: { icon: '▼' } },
      { id: 'u', type: 'button', props: { extra: { icon: 'nope' } } },
      { id: 'z', type: 'mystery', props: { icon: 'nope' } },
    )
    expect(codes(checkIcons(receipt, P, ctx()))).toEqual(['ICON_UNCHECKED'])
    const { icons: _icons, ...noSet } = ctx()
    expect(checkIcons(page({ type: 'icon', props: { name: 'nope' } }), P, noSet)).toEqual([])
  })
})

describe('PATTERN_INVALID', () => {
  it('is an error for a pattern the browser drops under the v flag, and quiet for a valid or bound one', () => {
    const field = (pattern: string) => page({ id: 'mail', type: 'input', props: { pattern, patternMessage: 'x' } })
    const bad = checkPatterns(field('[A-Za-z0-9._%+-]+@x'), P, ctx())
    expect(codes(bad)).toEqual(['PATTERN_INVALID'])
    expect(bad[0]).toMatchObject({ severity: 'error' })
    expect(bad[0]?.message).toContain('block "mail" (input) pattern "[A-Za-z0-9._%+-]+@x"')
    expect(bad[0]?.message).toContain(String.raw`[\w.+\-]`)
    expect(checkPatterns(field(String.raw`[A-Za-z0-9._%+\-]+@x`), P, ctx())).toEqual([])
    expect(checkPatterns(field('^[+]?[0-9 ]{10,16}$'), P, ctx())).toEqual([])
    expect(checkPatterns(field('{{state.re}}'), P, ctx())).toEqual([])
    expect(checkPatterns(page({ id: 'u', type: 'mystery', props: { pattern: '[a-z-]' } }), P, ctx())).toEqual([])
  })
})

describe('icon names bound to rows', () => {
  const repeat = (source: Record<string, unknown>, name = '{{item.icon}}') => ({
    blocks: [{ id: 'list', type: 'container', repeat: '{{habits}}', children: [{ id: 'ico', type: 'icon', props: { name } }] }],
    capabilities: [{ capability: 'platform/persistence', config: { dataSources: [{ id: 'habits', ...source }] } }],
  })
  const content = ctx({ rowsOf: (s) => (s['kind'] === 'static' ? (s['staticData'] as unknown[]) : s['entityType'] === 'Habit' ? [{ icon: 'home' }, { icon: 'droplet' }, { icon: 'droplet' }] : undefined) })

  it('judges each value of a static or shipped-records field (a bound {{item.icon}} drew empty circles)', () => {
    const fromContent = checkIcons(repeat({ kind: 'entity', entityType: 'Habit' }), P, content)
    expect(codes(fromContent)).toEqual(['ICON_UNKNOWN'])
    expect(fromContent[0]?.message).toContain('field "icon" of source "habits" holds "droplet"')
    const fromStatic = checkIcons(repeat({ kind: 'static', staticData: [{ icon: 'calendar' }, { icon: 'wrench' }] }), P, content)
    expect(fromStatic.map((i) => i.message.match(/holds "([a-z-]+)"/)?.[1])).toEqual(['wrench'])
    expect(checkIcons(repeat({ kind: 'static', staticData: [{ icon: 'home' }] }), P, content)).toEqual([])
  })

  it('names the field in an info when the rows are not known here', () => {
    const unknown = checkIcons(repeat({ kind: 'entity', entityType: 'Other' }), P, content)
    expect(codes(unknown)).toEqual(['ICON_UNCHECKED'])
    expect(unknown[0]).toMatchObject({ severity: 'info' })
    expect(unknown[0]?.message).toContain('field "icon" of source "habits"')
    const expr = checkIcons(repeat({ kind: 'static', staticData: [] }, "{{item.done ? 'check' : 'circle'}}"), P, content)
    expect(expr[0]?.message).toContain("{{item.done ? 'check' : 'circle'}}")
  })
})

describe('ICON_UNKNOWN with app icons', () => {
  it('knows the names the app draws in app/icons, and points an unknown name there', () => {
    const appCtx = ctx({ icons: new Set(['circle', 'home', 'qr']) })
    expect(checkIcons(page({ id: 'b', type: 'button', props: { icon: 'qr' } }), P, appCtx)).toEqual([])
    const unknown = checkIcons(page({ id: 'b', type: 'button', props: { icon: 'wallet' } }), P, appCtx)
    expect(codes(unknown)).toEqual(['ICON_UNKNOWN'])
    expect(unknown[0]?.message).toContain('app/icons/wallet.svg')
  })
})

describe('FRAME_ORIGIN_UNKNOWN', () => {
  it('an embed whose address gives no host for frame-src is a warning that says how to give one', () => {
    const issues = checkFrameOrigins(
      page(
        { id: 'a', type: 'embed', props: { src: '{{ state.url }}' } },
        { id: 'b', type: 'embed', props: { src: '{{state.url}}' } },
        { id: 'c', type: 'embed', props: { src: 'https://{{ state.tenant }}.example.net/x' } },
      ),
      P,
      ctx()
    )
    expect(codes(issues)).toEqual(['FRAME_ORIGIN_UNKNOWN', 'FRAME_ORIGIN_UNKNOWN', 'FRAME_ORIGIN_UNKNOWN'])
    expect(issues.every((i) => i.severity === 'warning')).toBe(true)
    expect(issues[0]?.message).toMatch(/block "a".*frame-src.*https:\/\/www\.example\.com\/embed\/\{\{state\.id\}\}/)
  })

  it('an embed with its host written, with or without spaces in its expression, its own document, an empty one, and another block are no finding', () => {
    const receipt = page(
      { id: 'a', type: 'embed', props: { src: 'https://www.example.com/embed/{{ state.id }}' } },
      { id: 'b', type: 'embed', props: { src: 'https://www.example.com/embed/x' } },
      { id: 'c', type: 'embed', props: { src: 'pwpack/media/terms.pdf' } },
      { id: 'd', type: 'embed', props: { src: '' } },
      { id: 'e', type: 'embed', props: {} },
      { id: 'f', type: 'image', props: { src: '{{row.photo}}', alt: 'x' } },
    )
    expect(checkFrameOrigins(receipt, P, ctx())).toEqual([])
  })
})

describe('IMAGE_ALT_MISSING', () => {
  it('flags a picture with no alt or an empty one', () => {
    const issues = checkImageAlts(page({ id: 'a', type: 'image', props: { src: 'pwpack/media/a.webp' } }, { id: 'b', type: 'image', props: { src: 'https://x.test/b.jpg', alt: '  ' } }), P, 'home', ctx())
    expect(codes(issues)).toEqual(['IMAGE_ALT_MISSING', 'IMAGE_ALT_MISSING'])
    expect(issues[0]?.severity).toBe('warning')
    expect(issues[0]?.message).toContain('--decorative')
  })

  it('an explicit alt "" marks the picture decorative; no alt prop at all is still reported', () => {
    expect(checkImageAlts(page({ id: 'a', type: 'image', props: { src: 'https://x.test/a.jpg', alt: '' } }), P, 'home', ctx())).toEqual([])
    expect(codes(checkImageAlts(page({ id: 'a', type: 'image', props: { src: 'https://x.test/a.jpg' } }), P, 'home', ctx()))).toEqual(['IMAGE_ALT_MISSING'])
  })

  it('a picture declared decorative (by its file or by the slot it fills) is no finding', () => {
    const byFile = ctx({ decorative: (src) => src !== undefined && mediaPathOf(src) === 'media/a.webp' })
    expect(checkImageAlts(page({ id: 'a', type: 'image', props: { src: '/pwpack/media/a.webp' } }), P, 'home', byFile)).toEqual([])
    const bySlot = ctx({ slotFilled: () => true, decorative: (_src, slot) => slot.blockId === 'hero' })
    expect(checkImageAlts(page({ id: 'hero', type: 'image', props: {} }), P, 'home', bySlot)).toEqual([])
    // ...and a declared slot that is not decorative is judged.
    expect(codes(checkImageAlts(page({ id: 'other', type: 'image', props: {} }), P, 'home', bySlot))).toEqual(['IMAGE_ALT_MISSING'])
  })

  it('leaves a bound alt or src, an empty slot, the placeholder and a block named another way alone', () => {
    const receipt = page(
      { id: 'a', type: 'image', props: { src: 'https://x.test/a.jpg', alt: '{{row.title}}' } },
      { id: 'b', type: 'image', props: { src: '{{row.photo}}' } },
      { id: 'c', type: 'image', props: { src: '' } },
      { id: 'd', type: 'image', props: { src: 'data:image/svg+xml;utf8,pw-placeholder:hero' } },
      { id: 'e', type: 'avatar', props: { src: 'https://x.test/e.jpg', name: 'Ada' } },
      { id: 'f', type: 'image', props: { src: 'https://x.test/f.jpg', alt: 'A red bicycle' } },
    )
    expect(checkImageAlts(receipt, P, 'home', ctx())).toEqual([])
  })

  it('mediaPathOf reads the address a receipt names', () => {
    expect(['pwpack/media/a.webp', '/pwpack/media/a.webp', './pwpack/media/a.webp', 'media/a.webp'].map(mediaPathOf)).toEqual(Array(4).fill('media/a.webp'))
  })
})

describe('HEADING_STRUCTURE', () => {
  const h = (id: string, level: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'heading', props: { text: id, ...(level === undefined ? {} : { level }) }, ...extra })

  it('one h1 and no skipped level is no finding (levels as h<n>, numbers, or the default h2)', () => {
    expect(checkHeadings(page(h('t', 'h1'), h('a', undefined), h('b', 3), h('c', 'h2'), { type: 'container', children: [h('d', 'h3'), h('e', 'h4')] }), P, ctx())).toEqual([])
  })

  it('flags a second h1 and a skipped level', () => {
    const issues = checkHeadings(page(h('t', 'h1'), h('a', 'h2'), h('b', 'h4'), h('again', 1)), P, ctx())
    expect(codes(issues)).toEqual(['HEADING_STRUCTURE', 'HEADING_STRUCTURE'])
    expect(issues[0]?.message).toContain('2 level-1 headings (block "t", block "again")')
    expect(issues[1]?.message).toContain('block "b" is a level-4 heading after block "a" (level 2): level 3 is skipped')
  })

  it('a heading whose level is bound, or drawn on a condition, is not counted and breaks the chain', () => {
    const receipt = page(
      h('t', 'h1'),
      h('bound', '{{state.level}}'),
      h('after-bound', 'h4'),
      h('cond', 'h1', { visibleWhen: '{{state.step == 2}}' }),
      { type: 'container', repeat: 'rows', children: [h('rep', 'h1')] },
      h('wide', 'h1', { layout: { showOn: ['md', 'lg'] } }),
    )
    expect(checkHeadings(receipt, P, ctx())).toEqual([])
  })
})

describe('SKIP_LINK_MISSING / MAIN_LANDMARK_MISSING', () => {
  const shell = (nav: Record<string, unknown>[], main: Record<string, unknown> = { id: 'content', type: 'container', props: { landmark: 'main' } }) =>
    page({ id: 'app', type: 'container', children: [...nav, main] })

  it('a navbar whose skipTo names the main landmark is no finding', () => {
    expect(checkLandmarks(shell([{ id: 'nav', type: 'navbar', props: { skipTo: 'content' } }]), P, ctx())).toEqual([])
  })

  it('a page with no navigation bar (no shell) is not judged', () => {
    expect(checkLandmarks(page({ type: 'heading', props: { level: 'h1' } }), P, ctx())).toEqual([])
  })

  it('flags a navbar without skipTo, and a skipTo that is no id or names no block', () => {
    const none = checkLandmarks(shell([{ id: 'nav', type: 'navbar', props: {} }]), P, ctx())
    expect(codes(none)).toEqual(['SKIP_LINK_MISSING'])
    expect(none[0]?.message).toContain('set skipTo on block "nav"')
    const missing = checkLandmarks(shell([{ id: 'nav', type: 'navbar', props: { skipTo: 'main-content' } }]), P, ctx())
    expect(missing[0]?.message).toContain('"main-content", which no block of the page has')
    const bad = checkLandmarks(shell([{ id: 'nav', type: 'navbar', props: { skipTo: '#content' } }]), P, ctx())
    expect(bad[0]?.message).toContain('is not an id')
  })

  it('a bottom bar or an app rail alone draws no skip link; a navbar hidden on phones leaves the bottom bar alone there', () => {
    expect(codes(checkLandmarks(shell([{ id: 'rail', type: 'app-rail', props: {} }]), P, ctx()))).toEqual(['SKIP_LINK_MISSING'])
    const split = checkLandmarks(
      shell([
        { id: 'nav', type: 'navbar', props: { skipTo: 'content' }, layout: { showOn: ['md', 'lg', 'xl'] } },
        { id: 'bar', type: 'bottom-bar', props: {}, layout: { hideOn: ['md', 'lg', 'xl'] } },
      ]),
      P,
      ctx(),
    )
    expect(codes(split)).toEqual(['SKIP_LINK_MISSING'])
    expect(split[0]?.message).toContain('narrowest screen')
    // A navbar drawn at every width carries the skip link beside a rail.
    expect(checkLandmarks(shell([{ id: 'nav', type: 'navbar', props: { skipTo: 'content' } }, { id: 'rail', type: 'app-rail', props: {} }]), P, ctx())).toEqual([])
  })

  it('a bottom bar AFTER the main landmark needs no skip link (keyboard order: the page first)', () => {
    const after = (nav: Record<string, unknown>[]) =>
      page({ id: 'app', type: 'container', children: [...nav, { id: 'content', type: 'container', props: { landmark: 'main' } }, { id: 'bar', type: 'bottom-bar', props: {}, layout: { hideOn: ['md', 'lg', 'xl'] } }] })
    expect(checkLandmarks(after([]), P, ctx())).toEqual([])
    expect(checkLandmarks(after([{ id: 'nav', type: 'navbar', props: { skipTo: 'content' }, layout: { showOn: ['md', 'lg', 'xl'] } }]), P, ctx())).toEqual([])
    // Before the page it is in the way: said so, with the fix.
    const before = checkLandmarks(shell([{ id: 'bar', type: 'bottom-bar', props: {} }]), P, ctx())
    expect(codes(before)).toEqual(['SKIP_LINK_MISSING'])
    expect(before[0]?.message).toContain('after the main landmark')
  })

  it('a link to "#<main id>" before the bars is the page’s own skip link (no link-less navbar needed)', () => {
    const own = (href: string) => shell([{ id: 'skip', type: 'link', props: { text: 'Skip', href } }, { id: 'rail', type: 'app-rail', props: {} }])
    expect(checkLandmarks(own('#content'), P, ctx())).toEqual([])
    const nowhere = checkLandmarks(own('#main'), P, ctx())
    expect(codes(nowhere)).toEqual(['SKIP_LINK_MISSING'])
    expect(nowhere[0]?.message).toContain('block "skip" links to "#main", which no block of the page has')
    // A fragment link AFTER the bar is not a skip link.
    const late = checkLandmarks(shell([{ id: 'rail', type: 'app-rail', props: {} }, { id: 'skip', type: 'link', props: { href: '#content' } }]), P, ctx())
    expect(codes(late)).toEqual(['SKIP_LINK_MISSING'])
    expect(late[0]?.message).toContain('put a link to "#<main id>" before it')
  })

  it('an app rail that draws its own skip link (foundation 3.5.0) is judged like a navbar; an older one is told to update', () => {
    const rail = ctx({ manifestOf: (type) => MANIFESTS[type === 'app-rail' ? 'app-rail-350' : type] })
    expect(checkLandmarks(shell([{ id: 'rail', type: 'app-rail', props: { skipTo: 'content' } }]), P, rail)).toEqual([])
    const unset = checkLandmarks(shell([{ id: 'rail', type: 'app-rail', props: {} }]), P, rail)
    expect(codes(unset)).toEqual(['SKIP_LINK_MISSING'])
    expect(unset[0]?.message).toContain('set skipTo on block "rail"')
    expect(unset[0]?.message).not.toContain('wait for')
    const wrong = checkLandmarks(shell([{ id: 'rail', type: 'app-rail', props: { skipTo: 'main-content' } }]), P, rail)
    expect(wrong[0]?.message).toContain('block "rail" skipTo names "main-content"')
    const old = checkLandmarks(shell([{ id: 'rail', type: 'app-rail', props: {} }]), P, ctx())
    expect(old[0]?.message).toContain('foundation 3.5.0')
  })

  it('flags a page with no main landmark', () => {
    const issues = checkLandmarks(shell([{ id: 'nav', type: 'navbar', props: { skipTo: 'content' } }], { id: 'content', type: 'container', props: {} }), P, ctx())
    expect(codes(issues)).toEqual(['MAIN_LANDMARK_MISSING'])
    expect(issues[0]?.severity).toBe('warning')
  })
})

describe('pwf validate: look findings are warnings (report mode)', () => {
  async function app(): Promise<{ cwd: string; root: string }> {
    const cwd = await tempDir()
    expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
    return { cwd, root: join(cwd, 'demo') }
  }
  const write = (root: string, rel: string, doc: unknown): Promise<void> => writeFile(join(root, ...rel.split('/')), JSON.stringify(doc))
  async function validate(cwd: string): Promise<{ code: number; issues: { code: string; severity: string; path?: string }[] }> {
    const c = capture(cwd)
    const code = await main(['validate', 'demo', '--json'], c.io)
    return { code, issues: (JSON.parse(c.out.join('\n')) as { issues: { code: string; severity: string; path?: string }[] }).issues }
  }

  it('reports the theme and the headings as warnings, and still passes', async () => {
    const { cwd, root } = await app()
    await write(root, 'app/definitions/appearance.json', { use: 'theme-plain', theme: { colors: { textMuted: '#cccccc' } } })
    const home = JSON.parse(await readFile(join(root, 'app', 'surfaces', 'home.receipt.json'), 'utf8')) as { blocks: unknown[] }
    await write(root, 'app/surfaces/home.receipt.json', { ...home, blocks: [...home.blocks, { id: 'h-a', type: 'heading', props: { text: 'A', level: 'h1' } }, { id: 'h-b', type: 'heading', props: { text: 'B', level: 'h1' } }] })
    const r = await validate(cwd)
    expect(r.code).toBe(0)
    const look = r.issues.filter((i) => /THEME_CONTRAST|HEADING_STRUCTURE|MAIN_LANDMARK|SKIP_LINK|ICON_UNKNOWN|IMAGE_ALT/.test(i.code))
    expect(look.every((i) => i.severity === 'warning')).toBe(true)
    expect(codes(look)).toEqual(expect.arrayContaining(['THEME_CONTRAST_TEXT', 'HEADING_STRUCTURE']))
    expect(look.find((i) => i.code === 'HEADING_STRUCTURE')?.path).toBe('app/surfaces/home.receipt.json')
  })

  it('app icons: a used one is known, an unsafe or off-style one is APP_ICON_INVALID, an unplaced one APP_ICON_UNUSED (info)', async () => {
    const { cwd, root } = await app()
    const svg = (body: string, root = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'): string => `<svg xmlns="http://www.w3.org/2000/svg" ${root}>${body}</svg>`
    await mkdir(join(root, 'app', 'icons'), { recursive: true })
    await writeFile(join(root, 'app', 'icons', 'qr.svg'), svg('<rect width="5" height="5" x="3" y="3" rx="1"/><path d="M21 21v.01"/>'))
    await writeFile(join(root, 'app', 'icons', 'evil.svg'), svg('<script>alert(1)</script><path d="M3 3h18" onclick="x()"/>'))
    await writeFile(join(root, 'app', 'icons', 'blob.svg'), svg('<path d="M3 3h18v18z"/>', 'viewBox="0 0 48 48" fill="currentColor"'))
    const home = JSON.parse(await readFile(join(root, 'app', 'surfaces', 'home.receipt.json'), 'utf8')) as { blocks: unknown[] }
    await write(root, 'app/surfaces/home.receipt.json', { ...home, blocks: [...home.blocks, { id: 'scan', type: 'button', props: { label: 'Scan', icon: 'qr' } }, { id: 'glyph', type: 'button', props: { label: 'Glyph', icon: 'evil' } }, { id: 'nope', type: 'button', props: { label: 'Pay', icon: 'wallet' } }] })
    const r = await validate(cwd)
    expect(r.code).toBe(0)
    const icon = r.issues.filter((i) => /ICON/.test(i.code))
    expect(icon.filter((i) => i.code === 'ICON_UNKNOWN').map((i) => i.path)).toEqual([P])
    expect(icon.filter((i) => i.code === 'APP_ICON_INVALID').map((i) => i.path)).toEqual(['app/icons/blob.svg', 'app/icons/evil.svg'])
    expect(icon.find((i) => i.code === 'APP_ICON_UNUSED')).toMatchObject({ severity: 'info', path: 'app/icons/blob.svg' })
    expect(icon.filter((i) => i.code === 'APP_ICON_UNUSED')).toHaveLength(1)
  })

  it('a new app on a stock theme has no look finding (positive control)', async () => {
    const { cwd, root } = await app()
    await write(root, 'app/definitions/appearance.json', { use: 'theme-plain', mode: { policy: 'system' } })
    const r = await validate(cwd)
    expect(r.issues.filter((i) => /THEME_CONTRAST|HEADING_STRUCTURE|MAIN_LANDMARK|SKIP_LINK|ICON_UNKNOWN|IMAGE_ALT/.test(i.code))).toEqual([])
  })
})
