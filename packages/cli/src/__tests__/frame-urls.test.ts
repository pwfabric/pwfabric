import { describe, it, expect } from 'vitest'
import { sharedStyleTexts } from '@pwfabric/runner'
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

describe('the shared stylesheet reaches every page', () => {
  const hide = '@media (min-width:1024px){[data-pw-surface] [data-block-id="top"]{display:none !important}}'
  const page = (key: string, styles = ''): never => ({ key, html: `<div data-pw-surface="">${styles}<b data-block-id="top"></b></div>` }) as never
  const visibility = `<style data-pw-visibility-css="true">${hide}</style>`

  it('scopes a rule by block id to the pages that write it, and the runner reads it back as written', () => {
    const { pages, css } = shareFrameStyles([page('a', visibility), page('b', visibility), page('c')])
    // As written it hid `top` on page c too.
    expect(css).not.toContain(hide)
    expect(css).toContain('[data-pw-surface]:where(:has(>style[data-pw-shared="0"])) [data-block-id="top"]{display:none !important}')
    expect((pages[0] as { html: string }).html).toContain('<style data-pw-visibility-css="true" data-pw-shared="0"></style>')
    expect(sharedStyleTexts(css).get(0)).toBe(hide)
  })

  it('scopes a theme\'s dark palette the same way, unless every page wears it', () => {
    const dark = '[data-pw-theme="dark"] [data-pw-surface],[data-pw-surface][data-pw-theme="dark"]{--pw-color-text:#fff !important}'
    const style = `<style data-pw-dark-theme-css="true">${dark}</style>`
    const some = shareFrameStyles([page('a', style), page('b', style), page('c')])
    expect(some.css).not.toContain(dark)
    expect(sharedStyleTexts(some.css).get(0)).toBe(dark)
    expect(shareFrameStyles([page('a', style), page('b', style)]).css).toContain(dark)
    // A third page the build could not paint does not wear it either.
    expect(shareFrameStyles([page('a', style), page('b', style)], 3).css).not.toContain(dark)
  })

  it('scopes the dark palette of a surface drawn without an id ([data-pw-surface=""]) too: a light-only page does not wear the others\' (5.3.0 regression)', () => {
    const dark = '[data-pw-theme="dark"] [data-pw-surface=""],[data-pw-surface=""][data-pw-theme="dark"]{--pw-color-background:#0b0f19 !important}@media (prefers-color-scheme:dark){[data-pw-surface=""]:not([data-pw-theme="light"]):not([data-pw-theme="light"] *){--pw-color-background:#0b0f19 !important}}'
    const style = `<style data-pw-dark-theme-css="true">${dark}</style>`
    const out = shareFrameStyles([page('a', style), page('b', style), page('light')])
    // every surface selector of the text carries its page's scope: none matches a surface as written
    expect(out.css).not.toMatch(/\[data-pw-surface=""\](?!:where)/)
    expect(sharedStyleTexts(out.css).get(0)).toBe(dark)
    const scopedWithId = shareFrameStyles([page('a', style.replace(/=""/g, '="s1"')), page('b', style.replace(/=""/g, '="s1"')), page('c')]).css
    expect(scopedWithId).not.toMatch(/\[data-pw-surface="s1"\](?!:where)/)
  })

  it('leaves a block\'s own rules by block id in their frames, unless every page has them', () => {
    const grid = '<style>[data-block-id="g"][data-block-type="grid"]{gap:1px}</style>'
    const some = shareFrameStyles([page('a', grid), page('b', grid), page('c')])
    expect(some.css).toBe('')
    expect((some.pages[0] as { html: string }).html).toContain(grid)
    expect(shareFrameStyles([page('a', grid), page('b', grid)]).css).toContain('{gap:1px}')
  })
})
