/**
 * The documented search binding: `?q=` seeds `state.q`, and a source reads it
 * as `query.search` (or a `contains` filter); own records send it as `search`.
 */
import { describe, expect, it } from 'vitest'
import { queryStateSeed } from './helpers.js'
import { ownRecordsSource } from './own-records.js'

const receipt = {
  capabilities: [
    {
      capability: 'platform/persistence',
      config: {
        urlState: ['q'],
        dataSources: [{ id: 'results', kind: 'entity', entityType: 'News', query: { search: '{{state.q}}' } }],
      },
    },
  ],
} as never

describe('search binding', () => {
  it('seeds state.q from ?q= when a source reads it', () => {
    expect(queryStateSeed(receipt, new URLSearchParams('q=ofis&utm_source=x'))).toEqual({ q: 'ofis' })
  })

  it('an own-records grouped aggregate goes to /aggregate with groupBy', () => {
    const out = ownRecordsSource(
      { id: 'likes', kind: 'entity', entityType: 'Like', aggregate: { fn: 'count', groupBy: 'postId' } },
      '/_host'
    ) as { endpoint: string }
    expect(out.endpoint).toBe('/_host/records/Like/aggregate?fn=count&groupBy=postId')
  })
})
