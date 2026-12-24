/**
 * THE TEST PAGE'S WIDTH.
 *
 * jsdom applies `@media` rules and answers `matchMedia`, both against a
 * virtual screen of 1024 × 768. It has no public way to change that size, so
 * this replaces the one function it reads the size from. A test of a phone
 * layout calls `phoneViewport()` before it renders; the desktop size is back
 * after each test.
 */
import { createRequire } from 'node:module'
import { afterEach } from 'vitest'

interface Size {
  readonly width: number
  readonly height: number
}

const screen = createRequire(import.meta.url)('jsdom/lib/jsdom/living/window/environment.js') as {
  getScreenSize(window: unknown): Size
}
const desktop = screen.getScreenSize

afterEach(() => {
  screen.getScreenSize = desktop
})

/** A 390 × 844 screen until the end of the test. */
export function phoneViewport(): void {
  screen.getScreenSize = () => ({ width: 390, height: 844 })
  if (window.innerWidth !== 390) throw new Error('jsdom no longer reads its viewport from window/environment.js: update test-support/viewport.ts')
}
