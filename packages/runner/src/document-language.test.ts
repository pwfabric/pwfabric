/**
 * @vitest-environment jsdom
 *
 * After a language switch `<html lang>` (and `dir`) follow the locale drawn.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { applyDocumentLanguage, directionOf } from './document-language.js'

afterEach(() => {
  document.documentElement.removeAttribute('lang')
  document.documentElement.removeAttribute('dir')
})

describe('directionOf', () => {
  it('knows the right-to-left languages, with or without a region or script', () => {
    for (const tag of ['ar', 'ar-EG', 'he', 'fa-IR', 'ur', 'yi']) expect(directionOf(tag)).toBe('rtl')
    for (const tag of ['tr', 'en-GB', 'de', 'ja', 'az-Latn']) expect(directionOf(tag)).toBe('ltr')
  })

  it('reads a script subtag over the language', () => {
    expect(directionOf('az-Arab')).toBe('rtl')
    expect(directionOf('pa-Arab')).toBe('rtl')
  })

  it('answers ltr for what is not a tag', () => {
    expect(directionOf('')).toBe('ltr')
    expect(directionOf('not a tag')).toBe('ltr')
  })
})

describe('applyDocumentLanguage', () => {
  it('writes lang, adds dir="rtl" for a right-to-left language and takes it away again', () => {
    document.documentElement.lang = 'tr'
    applyDocumentLanguage(document, 'en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.documentElement.hasAttribute('dir')).toBe(false)
    applyDocumentLanguage(document, 'ar')
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.getAttribute('dir')).toBe('rtl')
    applyDocumentLanguage(document, 'tr')
    expect(document.documentElement.lang).toBe('tr')
    expect(document.documentElement.hasAttribute('dir')).toBe(false)
  })
})
