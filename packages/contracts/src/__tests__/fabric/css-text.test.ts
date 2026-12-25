import { describe, expect, it } from 'vitest'
import { cssBlockText, cssDeclaration, cssSelectors, cssStringText, cssTokenEnd, cssValueText, isCssPropertyName } from '../../fabric/secure-url.js'

describe('cssValueText', () => {
  it('writes a value of its own as it was given', () => {
    for (const ok of [
      'red', '', '#14532D', 'var(--pw-color-text, #1e293b)', 'calc((100% - 2 * var(--gap)) / 3)', '-40%', 'red !important',
      'linear-gradient(135deg, rgb(1 2 3 / 50%), var(--a) 40%), url(/a.png) no-repeat', 'repeat(auto-fill, minmax(min(240px, 100%), 1fr))',
      '[full-start] 1fr [full-end]', '"a b" "c d"', '"Plus Jakarta Sans", \'Segoe UI\', sans-serif', 'url("data:image/png;base64,iVBOR/+w0==")',
      'url(data:image/png;base64,iVBOR/+w0==)', "url('data:image/svg+xml;utf8,%3Csvg%3E{a:b}')", 'url( /a.png )', 'url(/a\\)b.png)', 'URL(/a.png)',
      '"say \\"hi\\"; {x}"', '"\\201C"', '"it\'s"', '"a\\\nb"', 'U+0000-00FF, U+0131', 'opacity .2s ease /* why; */, color 1s', 'grüße', 'env(safe-area-inset-top)',
      'src(url)', 'my-url(1px)', '#url', '1px\n solid', 'image-set("a.png" 1x, "b.png" 2x)', 'a\\;b',
    ]) expect(cssValueText(ok), ok).toBe(ok)
    expect(cssValueText(3)).toBe('3')
  })

  it('refuses what could end the declaration, the rule or the element', () => {
    for (const bad of [
      'red;color:blue', 'red}body{display:none', 'red}', '{', 'a{b:c}', ')', 'calc(1px', '[a', '(]', '(;', '"open', "'open", '"a\nb"', '"a\\', 'a\\', 'a\\\nb', '/* open', '*/}/*',
      '</style><script>', 'a<b', '<!--', 'a\u0000b', 'url(a"b', 'url(/a.png', 'url(a b)}', 'url(a(b)', 'u\\72l("){}body{color:red}x{")', '\\75 rl(a"){}b{}"', '×url(a"){}b{}")', '#url({)', '@url({)',
    ]) expect(cssValueText(bad), bad).toBeUndefined()
    for (const bad of [undefined, null, {}, [], true, NaN, Infinity]) expect(cssValueText(bad)).toBeUndefined()
  })

  it('writes "<" in a string or an address as its escape, once', () => {
    const out = 'url("data:image/svg+xml,\\3c svg>\\3c /svg>")'
    expect(cssValueText('url("data:image/svg+xml,<svg></svg>")')).toBe(out)
    expect(cssValueText(out)).toBe(out)
    expect(cssValueText('url(a<b)')).toBe('url(a\\3c b)')
    expect(cssValueText('"\\<" "\\\\<"')).toBe('"\\3c " "\\\\\\3c "')
  })

  it('reads a long value in linear time', () => {
    const start = performance.now()
    expect(cssValueText(`url(data:x;base64,${'\\abcdef'.repeat(60_000)}`)).toBeUndefined()
    expect(cssValueText('('.repeat(300_000))).toBeUndefined()
    expect(cssValueText(`${'a\\62 '.repeat(100_000)}"`)).toBeUndefined()
    expect(performance.now() - start).toBeLessThan(3000)
  })
})

describe('the other parts of a stylesheet', () => {
  it('takes property names and custom properties only', () => {
    for (const ok of ['color', 'margin-top', '-webkit-line-clamp', '--brand', '--pw-space-2', '--größe', '--_a']) expect(isCssPropertyName(ok), ok).toBe(true)
    for (const bad of ['', 'a:b', 'color;x', 'x{', 'a b', '--', '--a}', '1a', '@media', 'a\\b', 'a\n']) expect(isCssPropertyName(bad), bad).toBe(false)
    expect(cssDeclaration('color', 'red', ' !important')).toBe('color:red !important')
    expect(cssDeclaration('color}x{y', 'red')).toBeUndefined()
    expect(cssDeclaration('color', 'red}')).toBeUndefined()
  })

  it('cuts a selector list at its own commas', () => {
    expect(cssSelectors(':is(a, b), [x="1,2"]')).toEqual([':is(a, b)', ' [x="1,2"]'])
    for (const bad of [':hover{}body', ':hover}', '[x="a', ':is(a', 'a</style>', ':hover/*', 'a\\']) expect(cssSelectors(bad), bad).toBeUndefined()
  })

  it('keeps a body of rules inside its braces', () => {
    const body = '0%{opacity:0;content:"}"}\n to{opacity:1}'
    expect(cssBlockText(body)).toBe(body)
    for (const bad of ['from{opacity:0}}header{display:none}@keyframes b{to{opacity:1}', 'to{opacity:1', 'to{a:"}', '}{', 'to{}</style>']) expect(cssBlockText(bad), bad).toBeUndefined()
  })

  it('writes any text as the inside of a quoted string', () => {
    expect(cssStringText('hero-1')).toBe('hero-1')
    expect(cssStringText('a"b\\c')).toBe('a\\"b\\\\c')
    for (const id of ['x\n]{} header{display:none}', '\r', '\f', '\u0000', '</style>', '\\', '"', '\u001f1']) {
      const quoted = `"${cssStringText(id)}"`
      expect(quoted).not.toMatch(/[<\n\r\f]/)
      expect(cssTokenEnd(quoted, 0), JSON.stringify(id)).toBe(quoted.length)
    }
  })
})
