/**
 * `backgroundGradient` takes the same shapes on `section` and `container`: a
 * CSS gradient string, or a themeable object { from, to, … } whose stops may
 * be theme roles. It was a string on container and an object on section, so
 * the section's shape written on a container was refused (BLOCK_PROP_TYPE).
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { checkPropValue } from '@pwfabric/contracts'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ContainerBlock } from '../atoms/blocks/layout/container/component.js'
import { SectionBlock } from '../atoms/blocks/layout/section/component.js'
import { gradientOf } from '../atoms/lib/_shared-utils.js'
import { applied } from '../../test-support/applied-props.js'

afterEach(() => cleanup())

const HERE = dirname(fileURLToPath(import.meta.url))
const schemaOf = (path: string): unknown =>
  (JSON.parse(readFileSync(join(HERE, '..', 'atoms', 'blocks', ...path.split('/'), 'manifest.json'), 'utf8')) as {
    definition: { props: { name: string; jsonSchema: unknown }[] }
  }).definition.props.find((p) => p.name === 'backgroundGradient')!.jsonSchema

const OBJECT = { from: 'primary', to: 'accent', direction: '90deg' }
const STRING = 'linear-gradient(135deg, var(--pw-color-primary), var(--pw-color-accent))'
const FROM_OBJECT = 'linear-gradient(90deg, var(--pw-color-primary), var(--pw-color-accent))'

const BLOCKS = [
  ['container', 'layout/container', ContainerBlock],
  ['section', 'layout/section', SectionBlock],
] as const

describe.each(BLOCKS)('%s backgroundGradient', (type, path, C) => {
  const painted = (value: unknown): HTMLElement => {
    const Comp = C as unknown as React.FC<Record<string, unknown>>
    const p = { backgroundGradient: value }
    const { container } = render(<Comp props={applied(type, p)} block={{ id: 'b', type, props: p, layout: {} }} context={{}} />)
    return container.querySelector(`[data-block-type="${type}"]`) ?? (container.firstElementChild as HTMLElement)
  }

  it('the manifest accepts both shapes', () => {
    const schema = schemaOf(path) as never
    expect(checkPropValue(STRING, schema, 'backgroundGradient')).toEqual([])
    expect(checkPropValue(OBJECT, schema, 'backgroundGradient')).toEqual([])
    expect(checkPropValue({ from: 'primary' }, schema, 'backgroundGradient')).not.toEqual([])
  })

  it('a string is painted as it is', () => {
    expect(painted(STRING).style.backgroundImage).toBe(STRING)
  })

  it('an object is painted with its roles as theme colours', () => {
    expect(painted(OBJECT).style.backgroundImage).toBe(FROM_OBJECT)
  })
})

describe('gradientOf', () => {
  it('reads the two shapes and nothing else', () => {
    expect(gradientOf(STRING)).toBe(STRING)
    expect(gradientOf(OBJECT)).toBe(FROM_OBJECT)
    expect(gradientOf({ from: 'primary', to: 'card', type: 'radial', at: '50% 40%' })).toBe('radial-gradient(circle at 50% 40%, var(--pw-color-primary), var(--pw-color-card))')
    for (const v of ['', '  ', null, undefined, 42, { from: 'primary' }]) expect(gradientOf(v)).toBeUndefined()
  })
})
