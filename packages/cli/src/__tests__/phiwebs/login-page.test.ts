/**
 * The page the browser shows after `pwf login`'s callback: the PhiWebs logo
 * over the message, styled inline, with nothing fetched from anywhere else
 * (it is served from the loopback listener on this machine).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { startLoopback, type Loopback } from '../../phiwebs/oauth.js'

const open: Loopback[] = []
afterEach(async () => {
  while (open.length) await (open.pop() as Loopback).close()
})

async function loopback(): Promise<Loopback> {
  const l = await startLoopback()
  open.push(l)
  return l
}

/** Every attribute or CSS value that would make the browser fetch something. */
function externalRequests(html: string): string[] {
  const found: string[] = []
  for (const m of html.matchAll(/\b(?:src|href|srcset|action|poster|data)\s*=\s*["']?([^"'\s>]+)/gi)) found.push(m[1] as string)
  for (const m of html.matchAll(/url\(\s*["']?([^"')]+)/gi)) found.push(m[1] as string)
  for (const m of html.matchAll(/@import\b[^;]*/gi)) found.push(m[0])
  for (const m of html.matchAll(/<(?:script|link|img|iframe|object|embed|use)\b/gi)) found.push(m[0])
  return found
}

describe('the loopback sign-in page', () => {
  it('shows the logo and the success message, and asks for nothing else', async () => {
    const l = await loopback()
    const pending = l.waitForCode('s1', 5_000)
    const res = await fetch(`${l.redirectUri}?code=abc&state=s1`)
    const html = await res.text()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await pending).toBe('abc')
    expect(html).toContain('<svg class="logo"')
    expect(html).toContain('aria-label="PhiWebs"')
    expect(html).toContain('<title>Signed in</title>')
    expect(html).toContain('<h1>Signed in</h1>')
    expect(html).toContain('<p>pwf is signed in. You can close this tab and return to the terminal.</p>')
    expect(html).toContain('prefers-color-scheme:dark')
    expect(html).not.toContain('class="failed"')
    expect(externalRequests(html)).toEqual([])
  })

  it('marks a failed sign-in, escapes what the server sent and asks for nothing else', async () => {
    const l = await loopback()
    const pending = l.waitForCode('s2', 5_000).catch((e: Error) => e)
    const res = await fetch(`${l.redirectUri}?error=access_denied&error_description=${encodeURIComponent('<img src=https://evil.example/x>')}&state=s2`)
    const html = await res.text()
    expect(res.status).toBe(400)
    expect((await pending) as Error).toBeInstanceOf(Error)
    expect(html).toContain('<main class="failed"><svg class="logo"')
    expect(html).toContain('<h1>Sign-in failed</h1>')
    expect(html).toContain('<p>access_denied: &#60;img src=https://evil.example/x&#62;</p>')
    expect(html).not.toContain('<img')
    expect(externalRequests(html.replace(/<p>.*<\/p>/, ''))).toEqual([])
  })

  it('shows the wrong-state answer on the same page', async () => {
    const l = await loopback()
    const pending = l.waitForCode('ours', 300).catch((e: Error) => e)
    const res = await fetch(`${l.redirectUri}?code=stolen&state=not-ours`)
    const html = await res.text()
    expect(res.status).toBe(400)
    expect(html).toContain('<main class="failed"><svg class="logo"')
    expect(html).toContain('<p>This answer does not belong to the sign-in pwf started. Run pwf login again.</p>')
    expect(externalRequests(html)).toEqual([])
    await pending
  })
})
