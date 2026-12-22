import { describe, expect, it } from 'vitest'
import { expressionRoots, rootsOutside } from '../../fabric/block-prop.js'

describe('expressionRoots', () => {
  it('names the roots an expression reads, not members, helpers, keys or string text', () => {
    expect(expressionRoots('{{state.toasts}}')).toEqual(['state'])
    expect(expressionRoots("{{t('table.edit')}}")).toEqual([])
    expect(expressionRoots('{{first(rows).name}}')).toEqual(['rows'])
    expect(expressionRoots("Hi {{ user.name }}, {{ \"state\" }} {{ x ? y : 'z' }}")).toEqual(['user', 'x', 'y'])
    expect(expressionRoots('{{ { a: state.b, c: posts } }}')).toEqual(['state', 'posts'])
    expect(expressionRoots('{{ [...rows, ...state.x] }}')).toEqual(['rows', 'state'])
    expect(expressionRoots('{{ state?.a || true }}')).toEqual(['state'])
    expect(expressionRoots('no expression')).toEqual([])
  })
  it('rootsOutside reads every string at any depth', () => {
    expect(rootsOutside('{{state.toasts}}', ['state'])).toEqual([])
    expect(rootsOutside('{{inbox}}', ['state'])).toEqual(['inbox'])
    expect(rootsOutside([{ label: "{{t('x')}}", action: { value: '{{row.id}}' } }], [])).toEqual(['row'])
    expect(rootsOutside({ a: 1, b: null }, [])).toEqual([])
  })
})
