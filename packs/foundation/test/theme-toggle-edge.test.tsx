/**
 * The theme toggle's edge is a control's edge (WCAG 1.4.11, 3:1).
 *
 * It was drawn in the divider colour, `--pw-color-border`: in theme-ember's
 * own dark mode that is #3a302a on the ground #14110f, 1.46:1, so the control
 * had no visible boundary. The edge is measured here on the page ground and on
 * the card, in every theme: light, its own dark mode, and the dark the cascade
 * derives (a host may draw either).
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import { deriveDarkTheme, surfaceThemeToCSS } from '@pwfabric/contracts'
import { BehaviorSurfaceProvider } from '@pwfabric/runtime'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-expect-error a plain .mjs tool with no types
import { resolvedThemes, mergeThemeGroups } from '../../test-support/theme-bases.mjs'
import { ThemeToggleBlock, TOGGLE_EDGE } from '../atoms/blocks/control/theme-toggle/component.js'
import { applied } from '../../test-support/applied-props.js'
import { contrast, evalColor, paint, resolveVars } from './_contrast.js'

afterEach(() => cleanup())

const APPEARANCE = join(dirname(fileURLToPath(import.meta.url)), '..', 'atoms', 'appearance')
type Theme = Record<string, unknown>
const themes = resolvedThemes(APPEARANCE) as Array<{ dir: string; theme: Theme; darkTheme?: Theme }>

const cells: Array<{ cell: string; vars: Record<string, string> }> = themes.flatMap(({ dir, theme, darkTheme }) => {
  const name = dir.replace(/^theme-/, '')
  return [
    { cell: `${name}/light`, vars: surfaceThemeToCSS(theme as never) },
    ...(darkTheme ? [{ cell: `${name}/dark`, vars: surfaceThemeToCSS(mergeThemeGroups(theme, darkTheme) as never) }] : []),
    { cell: `${name}/derived dark`, vars: surfaceThemeToCSS(deriveDarkTheme(theme as never)) },
  ]
})

describe('theme-toggle edge', () => {
  it('measures every theme, light and dark (positive control)', () => {
    expect(themes.map((t) => t.dir).sort()).toEqual(['theme-base'])
    expect(cells.filter((c) => c.cell.endsWith('/dark'))).toHaveLength(1)
    // (The failing old edge, the positive control, is measured on ember in the themes pack.)
  })

  it.each(cells)('$cell: the edge clears 3:1 on the ground and on the card', ({ vars }) => {
    for (const token of ['var(--pw-color-background)', 'var(--pw-color-card)']) {
      const ground = evalColor(resolveVars(token, vars))
      expect(contrast(paint(TOGGLE_EDGE, vars, ground), ground)).toBeGreaterThanOrEqual(3)
    }
  })

  it('the toggle draws that edge', () => {
    const Comp = ThemeToggleBlock as unknown as React.FC<Record<string, unknown>>
    const { container } = render(
      <BehaviorSurfaceProvider surfaceId="t">
        <Comp props={applied('theme-toggle', {})} block={{ id: 'tt', type: 'theme-toggle', props: {}, layout: {} }} context={{ interactionMode: 'live', colorScheme: 'system' }} />
      </BehaviorSurfaceProvider>,
    )
    const box = container.querySelector('[data-block-type="theme-toggle"]') as HTMLElement
    expect(box.style.borderColor).toBe(TOGGLE_EDGE)
    expect(TOGGLE_EDGE).toContain('--pw-color-control-border')
  })
})
