/**
 * Small helpers the text-family Lit blocks share (heading, text, alert).
 */
import type { Style } from './_shared-utils.js'

/** Visually hidden, still read (the clip pattern), as foundation's heading and text write it. */
export const SR_ONLY: Style = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
}

/**
 * Runs `fn` once the current draw is on the page (after Lit's render returns),
 * the moment a React effect would run. Used for focus moves.
 */
export function afterDraw(fn: () => void): void {
  if (typeof queueMicrotask === 'function') queueMicrotask(fn)
  else void Promise.resolve().then(fn)
}
