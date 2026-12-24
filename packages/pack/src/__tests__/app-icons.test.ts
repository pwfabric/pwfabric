import { describe, expect, it } from 'vitest'
import { appIconsOf, sanitizeIconSvg } from '../index.js'

const NS = 'xmlns="http://www.w3.org/2000/svg"'
const ROOT = `<svg ${NS} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`
const enc = (s: string): Uint8Array => new TextEncoder().encode(s)

describe('sanitizeIconSvg', () => {
  it('keeps a set-style icon as the bundled set carries it', () => {
    const icon = sanitizeIconSvg(`${ROOT}><rect width="5" height="5" x="3" y="3" rx="1"/><path d="M21 21v.01"/><circle cx="12" cy="12" r="1"/></svg>`)
    expect(icon.paths).toEqual(['<rect width="5" height="5" x="3" y="3" rx="1"/>', '<path d="M21 21v.01"/>', '<circle cx="12" cy="12" r="1"/>'])
    expect(icon.removed).toEqual([])
    expect(icon.style).toEqual([])
  })

  it('removes script, with everything inside it', () => {
    const icon = sanitizeIconSvg(`${ROOT}><script>alert(1)</script><path d="M3 3h18"/></svg>`)
    expect(icon.paths).toEqual(['<path d="M3 3h18"/>'])
    expect(icon.removed).toEqual(['<script> and everything inside it'])
    expect(icon.paths.join('')).not.toMatch(/script|alert/)
  })

  it('removes event attributes, on the root and on a drawing element', () => {
    const icon = sanitizeIconSvg(`${ROOT} onload="alert(1)"><path d="M3 3h18" onclick="alert(2)" OnMouseOver="x()"/></svg>`)
    expect(icon.paths).toEqual(['<path d="M3 3h18"/>'])
    expect(icon.removed).toEqual(['the event attribute onload on <svg>', 'the event attribute onclick on <path>', 'the event attribute OnMouseOver on <path>'])
  })

  it('removes href and xlink:href, and the elements that use them', () => {
    const icon = sanitizeIconSvg(`${ROOT} xmlns:xlink="http://www.w3.org/1999/xlink"><a href="javascript:alert(1)"><path d="M1 1"/></a><use xlink:href="https://x.test/s.svg#i"/><path d="M3 3h18" href="#x"/></svg>`)
    expect(icon.paths).toEqual(['<path d="M3 3h18"/>'])
    expect(icon.removed).toEqual(['<a> and everything inside it', '<use>', 'the link href on <path>'])
  })

  it('removes style elements and style attributes', () => {
    const icon = sanitizeIconSvg(`${ROOT}><style>path{fill:url(https://x.test/a)}</style><path d="M3 3h18" style="stroke:red"/></svg>`)
    expect(icon.paths).toEqual(['<path d="M3 3h18"/>'])
    expect(icon.removed).toEqual(['<style> and everything inside it', 'the style attribute on <path>'])
  })

  it('removes foreignObject, image and external references', () => {
    const icon = sanitizeIconSvg(`${ROOT}><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><iframe src="https://x.test"/></div></foreignObject><image href="https://x.test/a.png"/><path d="M3 3h18" fill="url(https://x.test/#g)"/></svg>`)
    expect(icon.paths).toEqual(['<path d="M3 3h18"/>'])
    expect(icon.removed).toEqual(['<foreignObject> and everything inside it', '<image>', 'the reference fill="url(https://x.test/#g)" on <path>'])
  })

  it('drops a value that is not one its attribute takes, and a DOCTYPE with its entities', () => {
    const icon = sanitizeIconSvg(`<!DOCTYPE svg [<!ENTITY x "y">]>${ROOT}><path d="M3 3 javascript:1" transform="translate(1 1) evil()"/><circle cx="12" cy="12" r="2" transform="rotate(45 12 12)"/></svg>`)
    expect(icon.paths).toEqual(['<circle cx="12" cy="12" r="2" transform="rotate(45 12 12)"/>'])
    expect(icon.removed[0]).toBe('a DOCTYPE')
    expect(icon.removed).toHaveLength(3)
  })

  it('keeps groups with their paint, drops quiet parts without a word', () => {
    const icon = sanitizeIconSvg(`${ROOT} class="lucide" data-x="1"><title>QR</title><g id="a" stroke-width="1.5"><path d="M3 3h18"/></g></svg>`)
    expect(icon.paths).toEqual(['<g stroke-width="1.5"><path d="M3 3h18"/></g>'])
    expect(icon.removed).toEqual([])
  })

  it('reads a file that does not parse as nothing', () => {
    expect(sanitizeIconSvg(`${ROOT}><path d="M3 3"></svg>`).unreadable).toMatch(/closes <path>/)
    expect(sanitizeIconSvg(`<div/>`).unreadable).toMatch(/no <svg>/)
    expect(sanitizeIconSvg(`${ROOT}><path d="&x;"/></svg>`).unreadable).toMatch(/entity/)
  })

  it('says where the drawing leaves the set style', () => {
    expect(sanitizeIconSvg(`<svg ${NS} viewBox="0 0 48 48"><path d="M3 3h18"/></svg>`).style).toEqual(['its viewBox is "0 0 48 48", not "0 0 24 24"'])
    expect(sanitizeIconSvg(`<svg ${NS}><path d="M3 3h18"/></svg>`).style).toEqual(['it has no viewBox (the set is drawn in 0 0 24 24)'])
    const filled = sanitizeIconSvg(`<svg ${NS} viewBox="0 0 24 24" fill="currentColor"><path d="M3 3h18v18z"/></svg>`)
    expect(filled.style).toEqual(['it is painted with fills where the set is drawn with strokes'])
    // The root's fill carries over, so the drawing is still drawn as it was.
    expect(filled.paths).toEqual(['<g fill="currentColor"><path d="M3 3h18v18z"/></g>'])
    const coloured = sanitizeIconSvg(`${ROOT}><path d="M3 3h18" stroke="#e11d48"/></svg>`)
    expect(coloured.style).toEqual(['it paints with "#e11d48" where the set takes currentColor (it would not follow the theme or dark mode)'])
    // A filled dot in a stroked drawing is still a stroked icon.
    expect(sanitizeIconSvg(`${ROOT}><path d="M3 3h18"/><path d="M3 9h18"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>`).style).toEqual([])
  })
})

describe('appIconsOf', () => {
  it('reads app/icons/<name>.svg, sanitised, in name order', () => {
    const files = new Map<string, Uint8Array>([
      ['app/icons/wallet.svg', enc(`${ROOT}><path d="M19 7V4"/></svg>`)],
      ['app/icons/qr.svg', enc(`${ROOT} onload="x()"><rect width="5" height="5" x="3" y="3"/></svg>`)],
      ['app/icons/Bad_Name.svg', enc(`${ROOT}><path d="M1 1"/></svg>`)],
      ['app/icons/empty.svg', enc(`${ROOT}><script>x()</script></svg>`)],
      ['app/icons/broken.svg', enc(`${ROOT}><path></svg>`)],
      ['app/icons/sub/nested.svg', enc(`${ROOT}><path d="M1 1"/></svg>`)],
      ['app/plan.json', enc('{}')],
    ])
    const out = appIconsOf(files)
    expect(Object.keys(out.icons)).toEqual(['qr', 'wallet'])
    expect(out.icons['qr']).toEqual(['<rect width="5" height="5" x="3" y="3"/>'])
    const byName = Object.fromEntries(out.files.map((f) => [f.name, f]))
    expect(byName['qr']?.removed).toEqual(['the event attribute onload on <svg>'])
    expect(byName['Bad_Name']?.skipped).toMatch(/not an icon name/)
    expect(byName['empty']?.skipped).toMatch(/nothing drawable/)
    expect(byName['broken']?.skipped).toMatch(/does not parse/)
    expect(byName['nested']).toBeUndefined()
  })
})

describe('a transform is judged in linear time', () => {
  const icon = (transform: string) => sanitizeIconSvg(`${ROOT}><path d="M1 1" transform="${transform}"/></svg>`).paths.join('')
  it('drops a long list that does not match at once, and keeps the lists it kept before', () => {
    const t = performance.now()
    expect(icon('scale(1) '.repeat(28) + '!')).not.toMatch(/transform/)
    expect(performance.now() - t).toBeLessThan(1000)
    for (const ok of ['scale(1)', ' scale(1) , rotate(2 3) ', 'scale(1)rotate(2),']) expect(icon(ok), ok).toMatch(/transform/)
    for (const bad of ['', ',scale(1)', 'scale(1),,rotate(2)', 'scale(1) x']) expect(icon(bad), bad).not.toMatch(/transform=".+"/)
  })
})
