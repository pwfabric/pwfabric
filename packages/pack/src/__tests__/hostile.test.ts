import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import {
  blockPropsCatalog,
  checkBlockProps,
  checkReceiptBlockProps,
  findCaseConflicts,
  packFromRecord,
  PackError,
  publicScriptReason,
  readPwpack,
  sanitizeIconSvg,
  svgUnsafeReason,
  unsafePathReason,
  validatePack,
  zodImportLine,
  type PackFolder,
  type PackIssue,
  type PackValidation,
} from '../index.js'
import { PATTERN_LIMITS } from '../block-props.js'
import { rawEntry, rawTgz } from '../__fixtures__/producers.js'

/**
 * Packs written to hang or crash whoever opens them, and markup written to
 * pass a screen. Each timed input took many seconds, or did not end, before
 * the code it goes through was made linear or bounded.
 */
const enc = (s: string): Uint8Array => new TextEncoder().encode(s)
const PACK = { 'pwpack.json': '{"id":"x","version":"1","runtime":"5","formatVersion":"1.3"}' }
const validate = (files: Record<string, string | Uint8Array>): PackValidation => validatePack(packFromRecord({ ...PACK, ...files }))
const errors = (v: PackValidation): string[] => v.issues.filter((i) => i.severity === 'error').map((i) => i.code)

/** Runs `work` and expects it to take less than `ms`: far more than it needs, far less than it took. */
function within<T>(ms: number, work: () => T): T {
  const start = performance.now()
  const result = work()
  expect(performance.now() - start).toBeLessThan(ms)
  return result
}

describe('member names and paths', () => {
  const dirTgz = (name: string): Uint8Array => rawTgz([rawEntry('././@LongLink', Buffer.from(`${name}\0`), 'L'), rawEntry('x', Buffer.alloc(0), '5')])
  const codeOf = async (bytes: Uint8Array): Promise<string> => readPwpack(bytes).then(() => 'opened', (e: PackError) => e.code)

  it('refuses a long name in linear time, before it is worked on', async () => {
    const start = performance.now()
    expect(await codeOf(dirTgz(`a${'/'.repeat(100_000)}a`))).toBe('UNSAFE_PATH')
    const path = `${'A/'.repeat(100_000)}a`
    const record = (n: number): string => `${n} path=${path}\n`
    const pax = record(record(record(0).length).length)
    expect(await codeOf(rawTgz([rawEntry('PaxHeader', Buffer.from(pax), 'x'), rawEntry('x', Buffer.from('1'))]))).toBe('UNSAFE_PATH')
    expect(performance.now() - start).toBeLessThan(3000)
  })

  it('still opens a directory member written with several slashes at its end', async () => {
    const pack = await readPwpack(rawTgz([rawEntry('atoms//', Buffer.alloc(0), '5'), rawEntry('pwpack.json', Buffer.from('{}'))]))
    expect([...pack.files.keys()]).toEqual(['pwpack.json'])
  })

  it('takes a path of 1024 bytes and 64 segments, and no longer or deeper', () => {
    expect(unsafePathReason('é'.repeat(512))).toBeNull()
    expect(unsafePathReason(`${'é'.repeat(512)}a`)).toBe('longer than 1024 bytes')
    expect(unsafePathReason('a/'.repeat(63) + 'a')).toBeNull()
    expect(unsafePathReason('a/'.repeat(64) + 'a')).toBe('more than 64 segments')
  })

  it('reports a long path of a pack held in memory without looking for its collisions', () => {
    const files = new Map([...packFromRecord(PACK).files, [`${'A/'.repeat(20_000)}a`, new Uint8Array(1)]])
    expect(errors(within(3000, () => validatePack({ files })))).toEqual(['UNSAFE_PATH'])
    expect(findCaseConflicts(['A/x', 'a'])).toEqual([['A/', 'a']])
  })
})

describe('source text', () => {
  it('reads a file of comment openers, or of import words, in linear time', () => {
    for (const text of ['/* '.repeat(60_000), 'import a '.repeat(40_000), `import${' '.repeat(40_000)}`]) {
      expect(errors(within(3000, () => validate({ 'atoms/lib/a.ts': text })))).toEqual([])
    }
  })

  it('finds a value import of zod wherever it stands', () => {
    const line = (...lines: string[]): number | undefined => zodImportLine(lines.join('\n'))
    expect(line("import { z } from 'zod'")).toBe(1)
    expect(line("import a from 'a'", 'import {', '  z,', "} from 'zod/v4'")).toBe(2)
    expect(line('import "zod"')).toBe(1)
    expect(line('', "export * from 'zod'")).toBe(2)
    expect(line("const z = await import( 'zod' )")).toBe(1)
    expect(line("import type from 'zod'")).toBe(1)
    expect(line("import type, { z } from 'zod'")).toBe(1)
    expect(line("import /* the validator */ { z } from 'zod'")).toBe(1)
    // With no semicolon before it, the words of an earlier statement are not its own.
    expect(line('export type A = number', "import { z } from 'zod'")).toBe(2)
    for (const none of ["import type { Z } from 'zod'", "export type { Z } from 'zod'", "// import 'zod'", "/* import 'zod' */", "const from = 'zod'", "import { z } from 'zodiac'", "say('import', 'zod')"]) {
      expect(line(none), none).toBeUndefined()
    }
  })
})

describe('definitions', () => {
  it('checks many aggregate fields against many rules in linear time', () => {
    const n = 4000
    const rules = [
      ...Array.from({ length: n }, () => ({ subject: 'member', model: 'Vote', rule: 'list', match: { field: 'voter', equals: '$caller.id' } })),
      { subject: 'member', model: 'Vote', rule: 'aggregate', aggregate: { fields: [...Array.from({ length: n }, () => 'choice'), 'voter'] } },
    ]
    const files = {
      'app/definitions/entities.json': JSON.stringify({ entities: [{ typeId: 'vote', fields: [{ name: 'choice', type: 'text' }, { name: 'voter', type: 'text' }] }] }),
      'app/definitions/auth.json': JSON.stringify({ access: { rules } }),
    }
    expect(errors(within(2000, () => validate(files)))).toEqual(['APP_ACCESS_AGGREGATE'])
  })
})

describe('a pattern a block declares', () => {
  const SLOW = '^(a+)+$'
  const value = `${'a'.repeat(31)}!`
  const block = (name: string, jsonSchema: unknown, fallback?: string): Record<string, string> => ({
    [`atoms/blocks/x/${name}/component.tsx`]: 'export default () => null',
    [`atoms/blocks/x/${name}/manifest.json`]: JSON.stringify({ id: `x.${name}`, definition: { type: `x.${name}`, props: [{ name: 'code', type: 'string', jsonSchema, ...(fallback === undefined ? {} : { default: fallback }) }] } }),
  })

  it('is an error when matching the default does not end', () => {
    const v = within(4500, () => validate(block('slow', { type: 'string', pattern: SLOW }, value)))
    expect(v.issues.map((i) => `${i.severity}:${i.code}`)).toEqual(['error:BLOCK_PROP_DECLARATION'])
    expect(v.issues[0]?.message).toContain('did not finish')
    expect(v.issues[0]?.path).toBe('atoms/blocks/x/slow/manifest.json')
  })

  it('is still matched: a default that fits is accepted, one that does not is a warning', () => {
    const shape = { type: 'string', pattern: '^[a-z]+(?:-[a-z]+)*$' }
    expect(validate(block('ok', shape, 'a-b')).issues).toEqual([])
    expect(validate(block('no', shape, 'A')).issues.map((i) => `${i.severity}:${i.code}`)).toEqual(['warning:BLOCK_PROP_DECLARATION'])
  })

  it('shares one budget with every other pattern of a run: many slow ones end, said once', () => {
    const n = 40
    const props = Object.fromEntries(Array.from({ length: n }, (_, i) => [`code${i}`, value]))
    const manifest = { id: 'x.slow', definition: { type: 'x.slow', props: Object.keys(props).map((name) => ({ name, jsonSchema: { type: 'string', pattern: SLOW, maxLength: 5 } })) } }
    const pack = packFromRecord({ ...PACK, ...block('slow', {}), 'atoms/blocks/x/slow/manifest.json': JSON.stringify(manifest) })
    const catalog = blockPropsCatalog([{ folder: pack, atoms: validatePack(pack).atoms }])
    const receipt = { blocks: [{ id: 'a', type: 'x.slow', props }, { id: 'b', type: 'x.slow', props }] }
    const run = (): string[] => ['a', 'b'].flatMap((page) => checkReceiptBlockProps(receipt, catalog, page)).map((i) => i.message)
    const messages = within(4500, run)
    const slow = messages.filter((m) => m.includes('were not all matched'))
    expect(slow).toHaveLength(1)
    expect(slow[0]).toContain('code0 of x.slow')
    // What needs no pattern is still checked, on every value of both pages.
    expect(messages.filter((m) => m.includes('longer than 5'))).toHaveLength(4 * n)
  })

  it('is not matched outside the deadline in a shape of the wrong JSON type, which is reported', () => {
    // Short enough to end where it is matched: about 2^27 steps for each match.
    const text = `${'a'.repeat(27)}!`
    const shape = { type: 'object', properties: [{ type: 'string', pattern: SLOW }] }
    const files = { ...PACK, ...block('odd', shape), ...block('union', { anyOf: { length: 1 } }) }
    const manifest = 'atoms/blocks/x/odd/manifest.json'
    const doc = JSON.parse(files[manifest] as string) as { definition: { props: Record<string, unknown>[] } }
    ;(doc.definition.props[0] as Record<string, unknown>)['default'] = { 0: text }
    const pack = packFromRecord({ ...files, [manifest]: JSON.stringify(doc) })
    const checked = within(500, () => validatePack(pack))
    expect(checked.issues.map((i) => i.message).sort()).toEqual([
      'atoms/blocks/x/odd/manifest.json definition.props — code: properties is not an object',
      'atoms/blocks/x/union/manifest.json definition.props — code: anyOf is not a list',
    ])
    const receipt = { blocks: [{ id: 'a', type: 'x.odd', props: { code: { 0: text } } }, { id: 'b', type: 'x.union', props: { code: 'a' } }] }
    expect(within(500, () => checkReceiptBlockProps(receipt, blockPropsCatalog([{ folder: pack, atoms: checked.atoms }]), 'home'))).toEqual([])
  })

  it('has a ceiling for all patterns of a run, those that are not slow too', () => {
    const limits = { ...PATTERN_LIMITS }
    try {
      // No match counts as slow, and all of them together may take 200 ms.
      Object.assign(PATTERN_LIMITS, { free: 1000, all: 200 })
      const pack = packFromRecord({ ...PACK, ...block('ok', { type: 'string', pattern: SLOW }) })
      const catalog = blockPropsCatalog([{ folder: pack, atoms: validatePack(pack).atoms }])
      const receipt = { blocks: [{ id: 'a', type: 'x.ok', props: { code: `${'a'.repeat(18)}!` } }] }
      const check = (i: number): PackIssue[] => checkReceiptBlockProps(receipt, catalog, `page${i}`)
      const ceiling = (i: PackIssue): boolean => i.message.includes('were not all matched')
      // How many pages the 200 ms are enough for depends on the machine, so check pages until they are used up.
      const found: PackIssue[] = []
      let pages = 0
      while (pages < 5_000 && !found.some(ceiling)) found.push(...check(pages++))
      const said = found.filter(ceiling)
      expect(said).toHaveLength(1)
      expect(said[0]?.message).toContain('code of x.ok')
      // Said once the pages before it used the time up, not at the first.
      expect(said[0]?.path).not.toBe('page0')
      // The pages after it are not matched, and it is not said again.
      expect(Array.from({ length: 20 }, (_, i) => check(pages + i)).flat()).toEqual([])
    } finally {
      Object.assign(PATTERN_LIMITS, limits)
    }
  })

  it('has a new budget in the next run', () => {
    const app = (code: string): PackFolder => packFromRecord({ ...PACK, 'app/surfaces/home.receipt.json': JSON.stringify({ blocks: [{ id: 'a', type: 'x.slow', props: { code } }] }) })
    const pack = packFromRecord({ ...PACK, ...block('slow', { type: 'string', pattern: SLOW }) })
    const catalog = blockPropsCatalog([{ folder: pack, atoms: validatePack(pack).atoms }])
    expect(within(4500, () => checkBlockProps(app(value), catalog)).at(-1)?.message).toContain('were not all matched')
    expect(checkBlockProps(app('b'), catalog)[0]?.message).toContain('does not match')
  })

  it('costs an ordinary pattern nothing: thousands of values are all matched', () => {
    const pack = packFromRecord({ ...PACK, ...block('ok', { type: 'object', properties: { id: { type: 'string', pattern: '^[a-z]+(?:-[a-z]+)*$' } } }) })
    const catalog = blockPropsCatalog([{ folder: pack, atoms: validatePack(pack).atoms }])
    const blocks = Array.from({ length: 3000 }, (_, i) => ({ id: `b${i}`, type: 'x.ok', props: { code: { id: i % 2 ? 'a-b' : 'A' } } }))
    const messages = checkReceiptBlockProps({ blocks }, catalog, 'home').map((i) => i.message)
    expect(messages.filter((m) => m.includes('does not match'))).toHaveLength(1500)
    expect(messages).toHaveLength(1500)
  })
})

describe('an SVG read in another encoding', () => {
  const ESC = '\x1b'
  const body = `<svg xmlns="http://www.w3.org/2000/svg"><!--${ESC}$B--><![CDATA[${ESC}(B--><script>alert(1)</script><![CDATA[]]></svg>`
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'

  it('is refused: a multi-byte encoding in its declaration, or a control character', () => {
    expect(svgUnsafeReason(enc(`<?xml version="1.0" encoding="ISO-2022-JP"?>${body}`))).toMatch(/encoding/)
    expect(svgUnsafeReason(enc(`<?xml version="1.0"?>${body}`))).toMatch(/control character/)
    for (const encoding of ['GBK', 'Shift_JIS', 'UTF-16', 'x']) expect(svgUnsafeReason(enc(`<?xml version="1.0" encoding='${encoding}'?>${svg}`)), encoding).toMatch(/encoding/)
  })

  it('is accepted in UTF-8, ASCII and the single-byte encodings editors write', () => {
    for (const encoding of ['UTF-8', 'utf-8', 'us-ascii', 'iso-8859-1', 'windows-1252']) expect(svgUnsafeReason(enc(`<?xml version="1.0" encoding="${encoding}" standalone="no"?>\r\n\t${svg}`)), encoding).toBeUndefined()
  })
})

describe('public markup', () => {
  const html = (s: string | Uint8Array, name = 'a.html'): string | undefined => publicScriptReason(name, typeof s === 'string' ? enc(s) : s)

  it('is read in linear time', () => {
    for (const text of ['<'.repeat(120_000), '<a'.repeat(60_000), '<a b="'.repeat(30_000), `<a b="${'<b '.repeat(40_000)}">`, '<a b=\'"\' '.repeat(20_000)]) within(3000, () => html(text))
  })

  it('is refused when it holds script, however it is written', () => {
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...'<script>alert(1)</script>'].flatMap((c) => [c.charCodeAt(0), 0])])
    const bad: [string | Uint8Array, RegExp][] = [
      ['<svg/onload=alert(1)>', /event attribute/],
      ['<img src="x"onerror=alert(1)>', /event attribute/],
      ['<img alt=">" onerror=alert(1)>', /event attribute/],
      ["<img alt='a\">' OnError\n=\nalert(1)>", /event attribute/],
      ['<title><a title="</title><img src=x onerror=alert(1)>">', /event attribute/],
      ['<a href="jav&#x61;script&colon;alert(1)">x</a>', /javascript: URL/],
      ['<a href="&#106avascript:alert(1)">x</a>', /javascript: URL/],
      ['<a href=" java&Tab;scr\nipt:alert(1)">x</a>', /javascript: URL/],
      ['<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>', /srcdoc/],
      ['<svg><set attributeName=onclick to=alert(1)>', /animates/],
      [utf16, /UTF-16/],
      [utf16.subarray(2), /control character/],
      ['<meta charset=iso-2022-jp>\x1b$B', /control character/],
    ]
    for (const [text, reason] of bad) expect(html(text), String(text)).toMatch(reason)
  })

  it('is refused in XML also for a prefixed script element, a declaration and a style sheet', () => {
    expect(html('<x:script xmlns:x="http://www.w3.org/1999/xhtml">alert(1)</x:script>', 'a.xml')).toMatch(/<script>/)
    expect(html('<é:script xmlns:é="http://www.w3.org/1999/xhtml">alert(1)</é:script>', 'a.xml')).toMatch(/<script>/)
    expect(html('<!DOCTYPE a [<!ENTITY s "&#60;b/>">]><a>&s;</a>', 'a.xhtml')).toMatch(/declares an entity/)
    expect(html('<!DOCTYPE a [<!ATTLIST a b CDATA "x">]><a/>', 'a.xhtml')).toMatch(/attribute default/)
    expect(html('<?xml-stylesheet type="text/xsl" href="a.xsl"?><a/>', 'a.xml')).toMatch(/style sheet/)
  })

  it('is accepted when it is a plain page', () => {
    const page = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">\n<html lang="tr"><head><meta charset="utf-8"/><title>Çay &amp; kahve</title><style>a > b { color: red }</style></head>' +
      '<body><!-- 1 < 2 --><p title="turn on = go, a > b" data-on="1">once on a time: 3 < 4 <input disabled value=on /> it\'s</p><a href="https://example.com/?a=1&b=2">x</a><img src="a.png" alt="<b>"></body></html>'
    expect(html(page)).toBeUndefined()
    // A page in a single-byte encoding is not UTF-8, and holds no more script for it.
    expect(html(Uint8Array.from('<meta charset="iso-8859-1"><p>caf\xe9</p>', (c) => c.charCodeAt(0)))).toBeUndefined()
    expect(html('<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>x</title></channel></rss>', 'feed.xml')).toBeUndefined()
  })
})

describe('container queries', () => {
  const css = (text: string): string[] => within(3000, () => validate({ 'atoms/lib/a.css': text })).issues.map((i) => i.message.split(' an @container')[0] as string)

  it('reads long selector lists, open brackets, comments and interpolations in linear time', () => {
    const list = (name: string, n: number): string => Array.from({ length: n }, (_, i) => `.${name}${i}`).join(',')
    expect(css(`${list('a', 20_000)}{container-type:inline-size}@container (x){${list('b', 20_000)}{}}`)).toEqual([])
    expect(css(`.a{container-type:inline-size}@container (x){.a:${'('.repeat(150_000)}{}}`)).toEqual([])
    expect(css(`@container ${'/* '.repeat(60_000)}`)).toEqual([])
    expect(css(`@container ${'${'.repeat(100_000)}`)).toEqual([])
    expect(css(`@container (x)${'{'.repeat(50_000)}.a{container-type:inline-size}`)).toEqual(['atoms/lib/a.css:1'])
  })

  it('still finds a rule on the container itself, with a pseudo-class or an attribute', () => {
    const rule = (selector: string): string[] => css(`.a, .b[x]{container-type:inline-size}\n@container (x){\n${selector}{color:red}}`)
    for (const same of ['.a', '.c, .a:hover', '.a[data-x="1 2"]', '.b[x]:hover', '.a:not(.x :is(.y .z))']) expect(rule(same), same).toEqual(['atoms/lib/a.css:3'])
    for (const other of ['.a .c', '.a:hover > .c', '.a::before', '.ab', '.a:is(.x', '.b']) expect(rule(other), other).toEqual([])
  })
})

describe('lists a schema reads', () => {
  const list = (item: string, n: number): string => `[${Array.from({ length: n }, () => item).join(',')}]`

  it('refuses a list far over what a pack holds before parsing its items', () => {
    const v = within(3000, () =>
      validatePack({
        files: new Map(
          Object.entries({
            'pwpack.json': `{"id":"x","version":"1","requires":${list('1', 300_000)}}`,
            'app/media/a.json': `{"kind":"image","slots":${list('{}', 400_000)}}`,
            'media/provenance.json': `{"items":${list('{}', 400_000)}}`,
            'atoms/blocks/x/y/component.tsx': '',
            'atoms/blocks/x/y/manifest.json': `{"definition":{"origins":{"connect":${list('1', 400_000)}}}}`,
          }).map(([path, text]) => [path, enc(text)])
        ),
      })
    )
    expect(errors(v).sort()).toEqual(['BLOCK_ORIGIN_INVALID', 'IDENTITY_INVALID', 'MEDIA_DECLARATION_INVALID', 'MEDIA_PROVENANCE_INVALID'])
  })

  it('reports the first problems of a file, and how many more there are', () => {
    const found = validate({ 'app/media/a.json': `{"kind":"image","slots":${list('{}', 1000)}}` }).issues
    expect(found).toHaveLength(21)
    expect(found[20]?.message).toContain('2980 more')
    const many = validate(Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`app/media/m${i}.json`, '{}']))).issues
    expect(many).toHaveLength(101)
    expect(many[100]?.message).toContain('were not read')
  })

  it('keeps a thousand findings of one kind about one file, and counts the rest', () => {
    const found = validate({ 'app/definitions/entities.json': '{"entities":[{"typeId":"t"}]}', 'app/content/t.json': `{"data":${list('1', 1500)}}` }).issues
    expect(found).toHaveLength(1001)
    expect(found[1000]).toEqual({ severity: 'error', code: 'APP_CONTENT_ID', path: 'app/content/t.json', message: 'app/content/t.json has 500 more findings like the 1000 above' })
  })

  it('accepts a declaration with 1000 slots', () => {
    expect(validate({ 'app/media/a.json': `{"kind":"image","slots":${list('{"surfaceKey":"home","blockId":"b","prop":"src"}', 1000)}}` }).issues).toEqual([])
  })
})

describe('icon drawings', () => {
  const icon = (inner: string) => sanitizeIconSvg(`<svg viewBox="0 0 24 24">${inner}</svg>`)

  it('are not read over the size an icon file may have, whoever supplies them', () => {
    const attributes = Array.from({ length: 30_000 }, (_, i) => `a${i}=""`).join(' ')
    for (const inner of [`<path d="M0 0" ${attributes}/>`, `<circle r="${'1'.repeat(80_000)}x"/>`, '<!>'.repeat(500_000)]) {
      expect(within(1000, () => icon(inner)).unreadable).toMatch(/over the 32768/)
    }
  })

  it('are read in linear time up to that size', () => {
    const drawn = within(500, () => icon(`<circle r="${'1'.repeat(32_000)}x"/><path d="M0 0"/>`))
    expect(drawn.paths).toEqual(['<path d="M0 0"/>'])
    expect(icon('<circle r="1." cx=".5" cy="1.5e1px"/>').paths).toEqual(['<circle r="1." cx=".5" cy="1.5e1px"/>'])
  })

  it('take no attribute or reference by the name of an inherited member', () => {
    const drawn = icon('<path d="M0 0" constructor="1" toString="2" __proto__="3"/>')
    expect(drawn.paths).toEqual(['<path d="M0 0"/>'])
    expect(drawn.removed).toHaveLength(3)
    expect(icon('<path d="M0 0" fill="&constructor;"/>').unreadable).toMatch(/&constructor;/)
    expect(svgUnsafeReason(enc('<svg>&constructor;</svg>'))).toMatch(/&constructor;/)
  })
})
