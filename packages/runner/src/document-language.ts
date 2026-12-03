/**
 * THE DOCUMENT'S LANGUAGE follows the locale drawn (WCAG 3.1.1, envelope
 * §2.3): `<html lang>` names it, and `<html dir>` says `rtl` for a language
 * written right to left — so a screen reader speaks the words in the right
 * voice and the page runs the right way after a language switch, not only
 * on a document load.
 *
 * The direction comes from the browser (`Intl.Locale` text info) when it
 * knows, else from the languages written right to left; a left-to-right
 * language carries no `dir` (the document's default).
 *
 * @module @pwfabric/runner/document-language
 */

/** Language subtags written right to left (when `Intl.Locale` cannot say). */
const RTL = new Set(['ar', 'arc', 'ckb', 'dv', 'fa', 'he', 'iw', 'ks', 'ku-arab', 'pa-arab', 'ps', 'sd', 'syr', 'ug', 'ur', 'yi'])

/** `rtl` or `ltr` for a language tag; `ltr` for one that cannot be read. */
export function directionOf(lang: string): 'ltr' | 'rtl' {
  try {
    const locale = new Intl.Locale(lang) as Intl.Locale & {
      getTextInfo?: () => { direction?: string }
      textInfo?: { direction?: string }
    }
    const info = typeof locale.getTextInfo === 'function' ? locale.getTextInfo() : locale.textInfo
    if (info?.direction === 'rtl' || info?.direction === 'ltr') return info.direction
    const script = locale.script?.toLowerCase()
    if (script === 'arab' || script === 'hebr' || script === 'thaa' || script === 'syrc' || script === 'nkoo' || script === 'adlm') return 'rtl'
    if (script) return 'ltr'
  } catch {
    // not a tag Intl reads: the list below
  }
  const t = lang.toLowerCase()
  const [primary] = t.split('-')
  return RTL.has(t) || RTL.has(primary ?? '') ? 'rtl' : 'ltr'
}

/** Writes `lang` (and its direction) on the document element. */
export function applyDocumentLanguage(doc: Document, lang: string): void {
  const html = doc.documentElement
  if (html.lang !== lang) html.lang = lang
  if (directionOf(lang) === 'rtl') html.setAttribute('dir', 'rtl')
  else if (html.getAttribute('dir') === 'rtl') html.removeAttribute('dir')
}
