/**
 * The Lit button takes the same actions as Foundation's: a `capability`
 * action and a `download` were refused by its manifest (5.3).
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { checkPropValue, type PropShape } from '@pwfabric/contracts'

const actionShape = (file: string): PropShape => {
  const m = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as { definition: { props: { name: string; jsonSchema: PropShape }[] } }
  return m.definition.props.find((p) => p.name === 'action')!.jsonSchema
}
const lit = actionShape('../atoms/blocks/control/button/manifest.json')
const foundation = actionShape('../../foundation/atoms/blocks/control/button/manifest.json')

describe('Lit button actions', () => {
  it('a capability action and a download are accepted, as Foundation accepts them', () => {
    for (const action of [
      { type: 'capability', capability: 'kept', action: 'all' },
      { type: 'download', connection: 'files', path: '/report.pdf' },
    ]) {
      expect(checkPropValue(action, foundation, 'action')).toEqual([])
      expect(checkPropValue(action, lit, 'action')).toEqual([])
    }
  })
})
