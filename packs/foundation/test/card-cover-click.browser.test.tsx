/** @vitest-environment node */
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CardBlock } from '../atoms/blocks/container/card/component.js'
import { applied } from '../../test-support/applied-props.js'
import { LinkedCardContent, linkedCardClicks } from '../../test-support/linked-card-clicks.js'

const Card = CardBlock as unknown as React.FC<Record<string, unknown>>
const props = { href: '#card', hrefLabel: 'Open' }

linkedCardClicks('foundation', () =>
  renderToStaticMarkup(
    <Card props={applied('card', props)} block={{ id: 'c', type: 'card', props, layout: {} }} context={{ interactionMode: 'live' }}>
      <LinkedCardContent />
    </Card>,
  ),
)
