// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { mountSessionPill, sessionLabel } from './session-pill.js'
import { runnerMessages } from './messages.js'
import type { AuthBridge } from './auth.js'
import type { AuthSession } from '@pwfabric/runtime/auth'
import type { PwappAuth } from './types.js'

/** An app that writes its pill words in Turkish (`plan.json` `messages`). */
const TR = runnerMessages({ 'pill.signedIn': 'Oturum açık', 'pill.signIn': 'Oturum aç', 'pill.signOut': 'Çıkış' })

function fakeBridge(overrides?: Partial<AuthBridge>): AuthBridge & { fire(): void } {
  const listeners = new Set<() => void>()
  const bridge = {
    session: undefined as AuthSession | undefined,
    lastError: undefined,
    init: vi.fn(),
    loginWithPkce: vi.fn(),
    logout: vi.fn(),
    getAccessToken: vi.fn(),
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    fire: () => listeners.forEach((l) => l()),
    ...overrides,
  }
  return bridge as unknown as AuthBridge & { fire(): void }
}

const issuerSession = (email?: string, name?: string): AuthSession =>
  ({
    id: 's1',
    state: 'authenticated',
    provider: 'oidc',
    createdAt: 0,
    ...(email ? { user: { id: 'u1', email, ...(name ? { name } : {}) } } : {}),
  }) as unknown as AuthSession

const DOOR = { provider: 'password', logoutUrl: 'https://api.example/logout' } as PwappAuth

function pill(): HTMLElement | null {
  return document.getElementById('pwapp-session-pill')
}

beforeEach(() => {
  document.body.innerHTML = ''
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sessionLabel', () => {
  it('prefers the platform principal name, then the issuer user name, then a plain state; never an e-mail', () => {
    expect(sessionLabel(undefined, { token: 't', expiresAt: '', principal: { id: 'p', email: 'a@x', displayName: 'Ali' } })).toBe('Ali')
    expect(sessionLabel(undefined, { token: 't', expiresAt: '', principal: { id: 'p', email: 'a@x' } })).toBe('')
    expect(sessionLabel({ email: 'b@x' }, null)).toBe('')
    expect(sessionLabel({ name: 'Ayşe' }, null)).toBe('Ayşe')
    expect(sessionLabel(undefined, null)).toBe('')
    expect(sessionLabel(undefined, null, TR)).toBe('Oturum açık')
  })
})

describe('mountSessionPill', () => {
  it('offers sign-in when there is a bridge and no session', () => {
    const bridge = fakeBridge()
    mountSessionPill({ door: true, bridge, getAppSession: () => null, onSignedOut: vi.fn() })
    expect(pill()?.getAttribute('data-session')).toBe('out')
    ;(pill()?.querySelector('[data-session-signin]') as HTMLButtonElement).click()
    expect(bridge.loginWithPkce).toHaveBeenCalled()
  })

  it('is not drawn, and asks for none of its words, on an app with no way in', () => {
    // Under `pwf dev` a word the app does not set is named in the console.
    ;(globalThis as { __pwfabric_dev?: unknown }).__pwfabric_dev = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const handle = mountSessionPill({ door: false, bridge: null, getAppSession: () => null, onSignedOut: vi.fn() })
    expect(pill()).toBeNull()
    expect(document.getElementById('pwapp-login-error')).toBeNull()
    expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('pill.'))).toEqual([])
    expect(() => {
      handle.refresh()
      handle.unmount()
    }).not.toThrow()
    warn.mockRestore()
    delete (globalThis as { __pwfabric_dev?: unknown }).__pwfabric_dev
  })

  it('is left off paper: the bar and its error line are marked data-pw-print="hide", and the shell sheet hides that in print', () => {
    mountSessionPill({ door: true, bridge: fakeBridge({ session: issuerSession('a@x', 'Ali') }), getAppSession: () => null, onSignedOut: vi.fn() })
    expect(pill()?.getAttribute('data-pw-print')).toBe('hide')
    expect(document.getElementById('pwapp-login-error')?.getAttribute('data-pw-print')).toBe('hide')
    expect(document.getElementById('pwapp-shell-css')?.textContent).toMatch(/@media print\{\[data-pw-print="hide"\]\{display:none!important\}\}/)
  })

  it('hides itself when there is neither a bridge nor a session', () => {
    mountSessionPill({ door: true, bridge: null, getAppSession: () => null, onSignedOut: vi.fn() })
    expect(pill()?.getAttribute('data-session')).toBe('none')
    expect(pill()?.style.display).toBe('none')
  })

  it('shows who is signed in and signs the issuer session out through the bridge', () => {
    const bridge = fakeBridge({ session: issuerSession('ali@example.com', 'Ali Veli') })
    const onSignedOut = vi.fn()
    mountSessionPill({ door: true, bridge, getAppSession: () => null, onSignedOut })
    expect(pill()?.getAttribute('data-session')).toBe('in')
    expect(pill()?.querySelector('[data-session-label]')?.textContent).toBe('Ali Veli')
    expect(pill()?.textContent).not.toContain('@')
    ;(pill()?.querySelector('[data-session-signout]') as HTMLButtonElement).click()
    expect(bridge.logout).toHaveBeenCalled()
  })

  it('signs a platform session out at logoutUrl, then reports so the runner can clear it', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    let session: { token: string; expiresAt: string } | null = { token: 'tok', expiresAt: '' }
    const onSignedOut = vi.fn(() => {
      session = null
    })
    const handle = mountSessionPill({
      door: true,
      bridge: null,
      auth: DOOR,
      getAppSession: () => session,
      onSignedOut,
    })
    expect(pill()?.getAttribute('data-session')).toBe('in')
    ;(pill()?.querySelector('[data-session-signout]') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(onSignedOut).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example/logout',
      expect.objectContaining({ method: 'POST', headers: { 'x-app-session': 'tok' } })
    )
    expect(fetchMock).toHaveBeenCalledWith(
      '/_auth/logout',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin' })
    )
    // The runner cleared its session and asked for a redraw: no session, no
    // bridge — the pill steps aside for the gate.
    handle.refresh()
    expect(pill()?.getAttribute('data-session')).toBe('none')
  })

  it('redraws on bridge events and shows the last error only while signed out', () => {
    const bridge = fakeBridge({ lastError: 'state mismatch' })
    mountSessionPill({ door: true, bridge, getAppSession: () => null, onSignedOut: vi.fn() })
    const note = document.getElementById('pwapp-login-error') as HTMLDivElement
    expect(note.style.display).toBe('block')
    ;(bridge as { session: AuthSession | undefined }).session = issuerSession()
    bridge.fire()
    expect(pill()?.getAttribute('data-session')).toBe('in')
    expect(pill()?.querySelector('[data-session-label]')?.textContent).toBe('')
    expect(note.style.display).toBe('none')
  })

  it('unmount removes the elements and stops listening', () => {
    const bridge = fakeBridge()
    const handle = mountSessionPill({ door: true, bridge, getAppSession: () => null, onSignedOut: vi.fn() })
    handle.unmount()
    expect(pill()).toBeNull()
    expect(document.getElementById('pwapp-login-error')).toBeNull()
  })

  it('is not drawn at all when the app declares an account slot — the shell owns the account', () => {
    const handle = mountSessionPill({
      door: true,
      bridge: fakeBridge({ session: issuerSession('ali@example.com') }),
      getAppSession: () => null,
      onSignedOut: vi.fn(),
      accountSlot: true,
    })
    expect(pill()).toBeNull()
    expect(document.getElementById('pwapp-login-error')).toBeNull()
    expect(() => {
      handle.refresh()
      handle.unmount()
    }).not.toThrow()
  })

  it('is docked in the page flow after the app, so it never covers content', () => {
    // It floated (position:fixed, bottom-right) over whatever the page put in
    // that corner, at every width.
    const app = document.createElement('div')
    app.id = 'root'
    document.body.appendChild(app)
    mountSessionPill({ door: true, bridge: fakeBridge(), getAppSession: () => null, onSignedOut: vi.fn() })
    const css = document.getElementById('pwapp-shell-css')?.textContent ?? ''
    const rule = /#pwapp-session-pill\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toMatch(/position:\s*static/)
    expect(rule).not.toMatch(/fixed|z-index/)
    // A fixed bottom bar of the app's own does not cover it either.
    expect(rule).toMatch(/margin:[^;]*var\(--pw-bottom-bar-height,\s*0px\)/)
    expect(/#pwapp-login-error\s*\{([^}]*)\}/.exec(css)?.[1]).not.toMatch(/fixed/)
    // After the app, the note inside the bar, before its controls.
    expect(app.compareDocumentPosition(pill()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(pill()?.firstElementChild?.id).toBe('pwapp-login-error')
    expect(pill()?.style.position).toBe('')
  })

  it('is a landmark of its own, named, with 44 px targets', () => {
    // Outside every landmark it was flagged on every page (axe `region`); its
    // "Sign out" was 53×14 px on a phone.
    mountSessionPill({ door: true, bridge: fakeBridge(), getAppSession: () => null, onSignedOut: vi.fn() })
    expect(pill()?.tagName).toBe('ASIDE')
    // Named by the app (pill.region); without its word, by the id — never unnamed.
    expect(pill()?.getAttribute('aria-label')).toBe('pill.region')
    const css = document.getElementById('pwapp-shell-css')?.textContent ?? ''
    const button = /#pwapp-session-pill button\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(button).toMatch(/min-height:44px/)
    expect(button).toMatch(/min-width:44px/)
  })

  it("paints with the app's appearance tokens", () => {
    mountSessionPill({
      door: true,
      bridge: fakeBridge(),
      getAppSession: () => null,
      onSignedOut: vi.fn(),
      themeVars: { '--pw-color-card': '#101010', '--pw-font-family': 'Lora, serif' },
    })
    expect(pill()?.style.getPropertyValue('--pw-color-card')).toBe('#101010')
    expect(pill()?.style.getPropertyValue('--pw-font-family')).toBe('Lora, serif')
    const css = document.getElementById('pwapp-shell-css')?.textContent ?? ''
    expect(css).toMatch(/#pwapp-session-pill\s*\{[^}]*background:\s*var\(--pw-color-card,/)
    expect(css).toMatch(/#pwapp-session-pill\s*\{[^}]*font-family:\s*var\(--pw-font-family,/)
  })

  it('hands sign-out to the runner when it supplies one', async () => {
    const bridge = fakeBridge({ session: issuerSession('ali@example.com') })
    const onSignOut = vi.fn(async () => {})
    const onSignedOut = vi.fn()
    mountSessionPill({ door: true, bridge, getAppSession: () => null, onSignedOut, onSignOut })
    ;(pill()?.querySelector('[data-session-signout]') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(onSignOut).toHaveBeenCalled())
    // The runner's sign-out owns the whole sequence; the pill does not repeat it.
    expect(bridge.logout).not.toHaveBeenCalled()
    expect(onSignedOut).not.toHaveBeenCalled()
  })
})

describe('the pill speaks the app’s language', () => {
  it('writes no word of its own: a control the app left unworded is named by its id (E-4)', () => {
    mountSessionPill({ door: true, bridge: fakeBridge(), getAppSession: () => null, onSignedOut: vi.fn() })
    const signIn = pill()?.querySelector('[data-session-signin]')
    expect(signIn?.textContent).toBe('')
    expect(signIn?.getAttribute('aria-label')).toBe('pill.signIn')
    document.body.innerHTML = ''
    mountSessionPill({
      door: true,
      bridge: null,
      getAppSession: () => ({ token: 't', expiresAt: '' }),
      onSignedOut: vi.fn(),
    })
    const signOut = pill()?.querySelector('[data-session-signout]')
    expect(signOut?.textContent).toBe('')
    expect(signOut?.getAttribute('aria-label')).toBe('pill.signOut')
    expect(pill()?.querySelector('[data-session-label]')?.textContent).toBe('')
  })

  it('writes the app’s own words (messages) when it sets them', () => {
    mountSessionPill({
      door: true,
      bridge: fakeBridge(),
      getAppSession: () => null,
      onSignedOut: vi.fn(),
      messages: TR,
    })
    expect(pill()?.querySelector('[data-session-signin]')?.textContent).toBe('Oturum aç')
    document.body.innerHTML = ''
    mountSessionPill({
      door: true,
      bridge: null,
      getAppSession: () => ({ token: 't', expiresAt: '' }),
      onSignedOut: vi.fn(),
      messages: TR,
    })
    expect(pill()?.querySelector('[data-session-signout]')?.textContent).toBe('Çıkış')
    expect(pill()?.querySelector('[data-session-label]')?.textContent).toBe('Oturum açık')
  })
})
