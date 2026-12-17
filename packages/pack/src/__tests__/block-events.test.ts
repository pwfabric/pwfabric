import { describe, expect, it } from 'vitest'
import { blockEventProblems } from '../validate.js'

describe('definition.events (5.0)', () => {
  it('takes named, described events', () => {
    expect(blockEventProblems([
      { name: 'block:click', description: 'The row button was pressed.', payload: { type: 'object' } },
      { name: 'form:submit', description: 'The form was sent.' },
    ])).toEqual([])
  })
  it('refuses a 4.x name, a duplicate, a missing description and unknown members', () => {
    const problems = blockEventProblems([
      { name: 'click', description: 'x' },
      { name: 'block:click', description: 'x' },
      { name: 'block:click', description: 'x' },
      { name: 'block:hover' },
      { name: 'block:focus', description: 'x', when: 'always' },
    ])
    expect(problems).toHaveLength(4)
    expect(problems.join('\n')).toMatch(/"click" is not <namespace>:<name>/)
    expect(problems.join('\n')).toMatch(/declared twice/)
    expect(problems.join('\n')).toMatch(/description is missing/)
    expect(problems.join('\n')).toMatch(/unknown member when/)
  })
  it('refuses a value that is not a list', () => {
    expect(blockEventProblems({})).toEqual(['is not a list'])
  })
})
