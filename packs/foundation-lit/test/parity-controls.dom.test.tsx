/**
 * Parity: the same receipt drawn with foundation's React button and with the
 * Lit one gives the same accessible tree (roles, names, states) and reads the
 * same look tokens (CSS variables).
 */
import { describe, it, expect } from 'vitest'
import { expectParity } from './support/parity.js'

describe('parity: button', () => {
  const cases: Record<string, Record<string, unknown>> = {
    primary: { label: 'Save' },
    variants: { label: 'Delete', variant: 'destructive', size: 'large' },
    outline: { label: 'More', variant: 'outline', size: 'small', fullWidth: true },
    link: { label: 'Pricing', href: '/pricing', current: true },
    disabled: { label: 'Off', disabled: true },
    loading: { label: 'Save', loading: true, loadingLabel: 'Saving…' },
    iconOnly: { label: '', icon: 'search', ariaLabel: 'Search' },
    iconRight: { label: 'Next', icon: 'arrow-right', iconPosition: 'right' },
  }
  for (const [name, props] of Object.entries(cases)) {
    it(name, () => {
      const snap = expectParity([{ id: 'b', type: 'button', props }])
      expect(snap.tree.length).toBeGreaterThan(0)
    })
  }
})
