/**
 * The first frame: what the engine's static first paint draws for a page
 * (React's server render of the renderer, where a mount block contributes its
 * `html()` only). Parsed back into a detached element to be read like a page.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { page, type DrawOptions, type Placed } from './draw.js'

export function firstFrameHtml(blocks: readonly Placed[], o: DrawOptions = {}): string {
  return renderToStaticMarkup(page(blocks, o))
}

export function firstFrame(blocks: readonly Placed[], o: DrawOptions = {}): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = firstFrameHtml(blocks, o)
  document.body.appendChild(host)
  return host
}
