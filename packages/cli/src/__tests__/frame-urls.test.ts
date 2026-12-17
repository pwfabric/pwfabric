import { it, expect } from 'vitest'
import { shareFrameStyles } from '../dev/static-paint.js'

it('keeps a local font URL relative to the document when sharing styles', () => {
  const html = '<style>@font-face{src:url(./pwpack/media/font.woff2)}</style><style>p{color:red}</style>'
  const pages = ['one', 'two'].map(key => ({ key, html, layoutCss: '', addressKeys: [] }))
  const result = shareFrameStyles(pages)
  expect(result.css).toContain('p{color:red}')
  expect(result.css).not.toContain('url(')
  for (const page of result.pages) expect(page.html).toContain('url(./pwpack/media/font.woff2)')
})

it('shares rules whose URLs do not depend on the document, and a block\'s rules repeated on one page', () => {
  const band = '<style>.band{background:url("data:image/svg+xml,%3Csvg (a)%3E");mask:url(/pwpack/media/m.svg)}</style>'
  const relative = '<style>.x{background:url(img/a.png)}</style>'
  const html = `${band}<div></div>${band}${relative}${relative}`
  const result = shareFrameStyles([{ key: 'home', html } as never])
  expect(result.css).toContain('data:image/svg+xml')
  expect(result.css).toContain('url(/pwpack/media/m.svg)')
  expect(result.css).not.toContain('img/a.png')
  const page = (result.pages[0] as { html: string }).html
  expect(page.match(/data:image/g) ?? []).toHaveLength(0)
  expect(page.match(/img\/a\.png/g) ?? []).toHaveLength(2)
})

it('does not move an @import or an unterminated url', () => {
  for (const text of ['@import "x.css";', '.a{background:url("data:x)'] ) {
    const html = `<style>${text}</style><style>${text}</style>`
    expect(shareFrameStyles([{ key: 'a', html } as never]).css).toBe('')
  }
})
