/**
 * Dark theme variant CSS generation (the "both strategies" dark mode).
 *
 * Light theme tokens stay INLINE on the surface root (`[data-pw-surface]`); this
 * module emits the scoped rules that override them under TWO conditions:
 *
 *   1. Manual force-dark — `[data-pw-surface="<sid>"][data-pw-theme="dark"]{…}`
 *      (host toggles `data-pw-theme="dark"` on the root regardless of OS), or
 *      the same attribute on an element around it: the document element,
 *      where the visitor's choice is set (appearance §4.1).
 *   2. Auto (OS preference) — `@media (prefers-color-scheme:dark){
 *      [data-pw-surface="<sid>"]:not([data-pw-theme="light"]):not([data-pw-theme="light"] *){…}}`
 *      (applies unless light is force-toggled on the root or around it).
 *
 * The selector carries the surface ID by VALUE. It used to match on the mere
 * PRESENCE of `[data-pw-surface]`, which was a real bug: the embed autoloader
 * hydrates every `[data-pw-surface]` element in a document, so a host page can
 * hold several surfaces with different palettes. Each emitted its own `<style>`
 * with the same value-less selector and `!important`, so equal specificity made
 * DOCUMENT ORDER decide — the last surface's dark palette repainted all of them.
 * Reproduced in Chromium: a blue-themed surface rendered the amber surface's
 * dark background. The light theme was never affected because its values are
 * inline per element and custom properties inherit.
 *
 * @module @pwfabric/runtime/render/dark-theme-css
 */

import type { AppearanceModePolicy } from '@pwfabric/contracts'
import { cssDeclaration, isSafeCssValue, isSafeCssVarName } from '@pwfabric/contracts/secure-url'
import { surfaceScope } from './scoped-css.js'

/**
 * Serialize a `--pw-*` CSS-var map to `--pw-…:val !important;…`.
 * `!important`: the LIGHT theme vars are applied INLINE on the surface root
 * (`rootStyle`), and an inline declaration beats any stylesheet/@media rule — so
 * without `!important` the dark overrides would never take effect. `!important`
 * on a custom-property declaration is honoured by the cascade and lets the
 * stylesheet dark vars override the inline light vars.
 */
function varsToCss(vars: Record<string, string>): string {
  // Whatever wrote the value, one that could end the declaration or the rule is dropped here, at the sink.
  return Object.entries(vars)
    .filter(([name, value]) => isSafeCssVarName(name) && isSafeCssValue(value))
    .map(([name, value]) => cssDeclaration(name, value, ' !important'))
    .filter((decl) => decl !== undefined)
    .join(';')
}

/**
 * Build the dark theme CSS from a resolved dark CSS-variable map (the output of
 * `resolveAppearanceDarkVars`). Emits BOTH the manual force-dark rule and the
 * `prefers-color-scheme:dark` auto rule. Returns '' when there are no dark vars.
 *
 * @param darkVars - resolved `--pw-*` map for the dark variant
 * @param surfaceId - scopes the rules to ONE surface. Omitted, the rules match
 *   only a surface drawn without an id (`data-pw-surface=""`), never one that
 *   has its own: two surfaces sharing a document must not share a dark palette.
 */
export function buildDarkThemeCss(
  darkVars: Record<string, string>,
  surfaceId?: string,
  policy: AppearanceModePolicy = 'system'
): string {
  // The app says which modes it wears. A light-only app emits no
  // dark rule at all, so a dark device keeps it light; a dark-only app wears the
  // dark palette unconditionally. `system` follows the device.
  if (policy === 'light') return ''
  const vars = varsToCss(darkVars)
  if (!vars) return ''
  // Native controls (date pickers, checkboxes, select popups, scrollbars) draw in the scheme worn.
  const body = `${vars};color-scheme:dark !important`
  // Without an id, the rules match only a surface that has none (drawn with
  // `data-pw-surface=""`). The bare `[data-pw-surface]` matched every surface in
  // the document, so an app embedded in a host page (which carries an id of its
  // own) and the host repainted each other in dark mode, `!important` and
  // document order deciding.
  const scope = surfaceId ? surfaceScope(surfaceId) : '[data-pw-surface=""]'
  if (policy === 'dark') return `${scope}{${body}}`
  // 1. Manual force-dark: `data-pw-theme="dark"` on the surface root, or on
  // an element around it — the document element, where the visitor's
  // colour-scheme choice is set (appearance §4.1).
  const manual = `[data-pw-theme="dark"] ${scope},${scope}[data-pw-theme="dark"]{${body}}`
  // 2. Auto via OS preference, unless force-light (data-pw-theme="light") on
  // the root or around it.
  const auto = `@media (prefers-color-scheme:dark){${scope}:not([data-pw-theme="light"]):not([data-pw-theme="light"] *){${body}}}`
  return manual + auto
}
