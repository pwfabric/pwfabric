/**
 * The first frame: what the engine's static first paint draws for a page
 * (React's server render of the renderer, where a mount block contributes its
 * `html()`, and a container's children are moved into the `<pw-children>`
 * place its html() names: `inlineMountChildrenOf`, as the runner's static
 * render does). Parsed back into an element to be read like a page.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { inlineMountChildrenOf } from '@pwfabric/runtime'
import { page, type DrawOptions, type Placed } from './draw.js'

export function firstFrameHtml(blocks: readonly Placed[], o: DrawOptions = {}): string {
  return inlineMountChildrenOf(() => renderToStaticMarkup(page(blocks, o)))
}

export function firstFrame(blocks: readonly Placed[], o: DrawOptions = {}): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = firstFrameHtml(blocks, o)
  document.body.appendChild(host)
  return host
}
