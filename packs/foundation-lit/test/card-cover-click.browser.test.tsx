import { cleanup } from '@testing-library/react'
import { draw } from './support/draw.js'
import { LinkedCardContent, linkedCardClicks } from '../../test-support/linked-card-clicks.js'

// The mounted card, with its children where the engine puts them and the card's
// stylesheet from the head.
linkedCardClicks('foundation-lit', () => {
  const { container } = draw(
    { id: 'c', type: 'card', props: { href: '#card', hrefLabel: 'Open' }, children: [{ id: 'content', type: 'content' }] },
    { extra: { content: LinkedCardContent } },
  )
  const css = [...document.head.querySelectorAll('style')].map((s) => s.outerHTML).join('')
  const html = css + container.innerHTML
  cleanup()
  return html
})
