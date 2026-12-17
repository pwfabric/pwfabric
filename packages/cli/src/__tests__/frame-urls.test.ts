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
