/**
 * A link with an expression INSIDE it keeps the form its author wrote: data
 * never makes an in-app path protocol-relative (`/{{state.x}}` with x empty
 * gave `//`; with `evil.com`, `//evil.com`, an open redirect) and never gives
 * a link a scheme.
 */
import { describe, expect, it } from 'vitest'
import { resolveBlockExpressions } from '../resolve-expressions.js'
import { safeTemplateLink } from '../links.js'

const items = (href: string, state: Record<string, unknown>) =>
  ((resolveBlockExpressions([{ id: 'b', type: 'bottom-bar', props: { items: [{ label: 'X', href }] } } as never], { state })[0]!.props as { items: { href?: string }[] }).items[0]!.href)

describe('an absolute template keeps the host its author wrote', () => {
  it('data after a bare host cannot change it', () => {
    for (const x of ['@evil.com', '.evil.com', ':8080@evil.com']) expect(safeTemplateLink('https://example.com{{x}}', `https://example.com${x}`)).toBeUndefined()
  })
  it('a host from an expression is refused', () => {
    expect(safeTemplateLink('https://{{x}}/', 'https://evil.com/')).toBeUndefined()
    expect(safeTemplateLink('https://shop.{{x}}/', 'https://shop.evil.com/')).toBeUndefined()
  })
  it('a scheme no link may carry is refused', () => {
    expect(safeTemplateLink('javascript:{{x}}', 'javascript:alert(1)')).toBeUndefined()
    expect(safeTemplateLink('data:text/html,{{x}}', 'data:text/html,<b>')).toBeUndefined()
  })
  it('a whole host, then data in the path or query, is kept (guard)', () => {
    expect(safeTemplateLink('https://example.com/{{x}}', 'https://example.com/@evil.com')).toBe('https://example.com/@evil.com')
    expect(safeTemplateLink('https://example.com?q={{x}}', 'https://example.com?q=a')).toBe('https://example.com?q=a')
    expect(safeTemplateLink('tel:{{x}}', 'tel:+15550100')).toBe('tel:+15550100')
  })
})

describe('a link with an expression inside it', () => {
  it('collapses a leading // that came from the data, and stays in the app', () => {
    expect(items('/{{state.x}}', { x: '' })).toBe('/')
    expect(items('/{{state.x}}', { x: 'evil.com' })).toBe('/evil.com')
    expect(items('/{{state.x}}', { x: '/evil.com' })).toBe('/evil.com')
    expect(items('/{{state.x}}', { x: '\\\\evil.com' })).toBe('/evil.com')
    expect(items('/{{state.x}}', { x: '\t/evil.com' })).toBe('/evil.com')
  })
  it('an in-app template stays as resolved (guard)', () => {
    expect(items('/dish?id={{state.id}}', { id: '7' })).toBe('/dish?id=7')
    expect(items('/{{state.page}}', { page: 'visit' })).toBe('/visit')
  })
  it('data cannot give a link without a scheme one, nor make it protocol-relative', () => {
    expect(items('{{state.a}}x', { a: 'javascript:alert(1)//' })).toBeUndefined()
    expect(safeTemplateLink('#{{x}}', '#top')).toBe('#top')
    expect(safeTemplateLink('a{{x}}', 'ajavascript:alert(1)')).toBeUndefined()
    expect(safeTemplateLink('?q={{x}}', '?q=//evil')).toBe('?q=//evil')
  })
  it('an absolute link the author wrote keeps its scheme', () => {
    expect(items('https://example.com/{{state.p}}', { p: 'a' })).toBe('https://example.com/a')
    expect(items('mailto:{{state.m}}', { m: 'a@example.test' })).toBe('mailto:a@example.test')
  })
})

describe('a link whose page holds an expression is written for the router once resolved (5.3)', () => {
  const linkHref = (h: string) => `#${h}`
  const one = (href: string, state: Record<string, unknown>) =>
    ((resolveBlockExpressions([{ id: 'b', type: 'link', props: { href } } as never], { state }, undefined, { linkHref })[0]!.props as { href?: string }).href)
  it('/{{…}} with a ? inside the expression resolves to / (never written raw)', () => {
    const v = "/{{state.d ? concat('?day=', state.d) : ''}}"
    expect(one(v, { d: '' })).toBe('#/')
    expect(one(v, { d: 'mon' })).toBe('#/?day=mon')
  })
})
