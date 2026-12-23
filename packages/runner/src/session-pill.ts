/**
 * Session bar — the one place a visitor can enter and leave, when the app's
 * shell draws no account control of its own.
 *
 * DOCKED IN THE PAGE'S FLOW, NOT FLOATING. It is a slim bar after the app, at
 * the end of the document. It used to float in the bottom-right corner above
 * everything (`position: fixed`), and there it covered whatever the page put
 * in that corner — a table's last column, a form's submit button — at every
 * width. In the flow it cannot cover anything: the page ends, then the bar.
 *
 * Both doors end here. With a PKCE bridge and no session the pill offers
 * "Sign in"; with a session of either kind (an issuer session on the bridge,
 * or a host session from the password door) it shows who is signed in and
 * offers "Sign out". Without a bridge and without a session it stays hidden —
 * the password door draws its own gate over the page.
 *
 * Sign-out is the runner's business, not the pill's: the pill calls the door's
 * logout (bridge.logout() or POST logoutUrl) and then reports through
 * `onSignedOut`, and the runner clears its own state and re-routes. That keeps
 * the pill free of storage keys and route logic, the same split the gate has.
 *
 * @module @pwfabric/runner/session-pill
 */
import type { AuthBridge } from './auth.js'
import { signOut, type AppSession } from './app-session.js'
import type { PwappAuth } from './types.js'
import { applyThemeVars, ensureShellStyles, PRINT_ATTR } from './shell-theme.js'
import { NO_MESSAGES, labelWith, type RunnerMessages } from './messages.js'

const PILL_ID = 'pwapp-session-pill'
const ERROR_ID = 'pwapp-login-error'

export interface SessionPillOptions {
  readonly bridge: AuthBridge | null
  /**
   * The app has a way in (`hasDoor`: a password door, a provider, or an
   * issuer). Without one there is nothing to enter or leave, so the pill is
   * not drawn at all — no element, and none of its words (`pill.*`) asked
   * for. `pwf validate` reaches `pill.*` on the same condition.
   */
  readonly door: boolean
  /** The export's auth declaration, for `logoutUrl`. */
  readonly auth?: PwappAuth | null | undefined
  /** The live platform session, read on every refresh. */
  readonly getAppSession: () => AppSession | null
  /** Called after the door's logout has run; the runner clears its state. */
  readonly onSignedOut: () => void
  /**
   * The runner's whole sign-out sequence. When given, the pill calls this
   * INSTEAD of running the door logouts and `onSignedOut` itself.
   */
  readonly onSignOut?: (() => void | Promise<void>) | undefined
  /**
   * The app declared `navigation.account` — its shell draws the account, so
   * the pill is not drawn at all. It is the fallback, never a second control.
   */
  readonly accountSlot?: boolean | undefined
  /** The app's resolved appearance variables (see `shellThemeVars`). */
  readonly themeVars?: Readonly<Record<string, string>> | undefined
  /** The app's words (`pill.*`). Default: the neutral fallbacks. */
  readonly messages?: RunnerMessages | undefined
}

export interface SessionPill {
  /** Re-read both doors and redraw. Call after a platform sign-in or sign-out. */
  refresh(): void
  /** Drop the bridge subscription and remove the elements. */
  unmount(): void
}

/** What the pill shows for a signed-in visitor: a display name, or a plain state. Never an e-mail address. */
export function sessionLabel(
  bridgeUser: { name?: string | undefined; email?: string | undefined } | undefined,
  appSession: AppSession | null,
  say: RunnerMessages = NO_MESSAGES
): string {
  return (
    appSession?.principal?.displayName ||
    bridgeUser?.name ||
    say('pill.signedIn')
  )
}

export function mountSessionPill(options: SessionPillOptions): SessionPill {
  const { bridge } = options
  if (options.accountSlot || !options.door) return { refresh: () => {}, unmount: () => {} }
  ensureShellStyles()
  const say = options.messages ?? NO_MESSAGES

  // A LANDMARK OF ITS OWN. Outside every landmark it was content no
  // landmark held (axe `region`, on every page): it is complementary to the
  // app, so an `<aside>` named for what it is.
  let pill = document.getElementById(PILL_ID) as HTMLElement | null
  if (!pill) {
    pill = document.createElement('aside')
    pill.id = PILL_ID
    // App chrome: left off paper (the print rules of the build's theme.css and the shell sheet).
    pill.setAttribute(PRINT_ATTR, 'hide')
    document.body.appendChild(pill)
  }

  // Failure note. Without it a rejected callback was invisible: the user came
  // back from the issuer to the same anonymous page with the same pill and no
  // way to tell a failed login from one they never started.
  let note = document.getElementById(ERROR_ID) as HTMLDivElement | null
  if (!note) {
    note = document.createElement('div')
    note.id = ERROR_ID
    note.setAttribute(PRINT_ATTR, 'hide')
    note.setAttribute('role', 'alert')
    note.style.display = 'none'
    // Inside the bar's landmark, above what it explains (see render).
    pill.append(note)
  }

  if (options.themeVars) {
    applyThemeVars(pill, options.themeVars)
    applyThemeVars(note, options.themeVars)
  }

  let busy = false

  const signOutEverywhere = async (): Promise<void> => {
    if (busy) return
    busy = true
    if (options.onSignOut) {
      try {
        await options.onSignOut()
      } finally {
        busy = false
      }
      return
    }
    try {
      const app = options.getAppSession()
      if (app) await signOut(options.auth, app.token)
      // The bridge notifies its subscribers, which redraws the pill; the
      // platform door has no subscribers, so `onSignedOut` is what redraws it.
      if (bridge?.session) bridge.logout()
    } finally {
      busy = false
    }
    options.onSignedOut()
  }

  const render = (): void => {
    if (!pill || !note) return
    const app = options.getAppSession()
    const signedIn = Boolean(bridge?.session) || app !== null

    // Named on every draw: the app's words may arrive after the first one (locales).
    labelWith(pill, say('pill.region'), 'pill.region', 'aria-label')
    pill.replaceChildren()
    if (signedIn) {
      pill.setAttribute('data-session', 'in')
      const who = document.createElement('span')
      who.setAttribute('data-session-label', '')
      who.textContent = sessionLabel(bridge?.session?.user, app, say)
      const out = document.createElement('button')
      out.type = 'button'
      out.setAttribute('data-session-signout', '')
      labelWith(out, say('pill.signOut'), 'pill.signOut')
      out.addEventListener('click', () => void signOutEverywhere())
      pill.append(who, out)
      pill.style.display = 'flex'
    } else if (bridge) {
      pill.setAttribute('data-session', 'out')
      const login = document.createElement('button')
      login.type = 'button'
      login.setAttribute('data-session-signin', '')
      labelWith(login, say('pill.signIn'), 'pill.signIn')
      login.addEventListener('click', () => bridge.loginWithPkce())
      pill.append(login)
      pill.style.display = 'flex'
    } else {
      // The password door's gate is the way in; nothing to offer here.
      pill.setAttribute('data-session', 'none')
      pill.style.display = 'none'
    }

    // The note lives in the landmark too; `replaceChildren` above took it out.
    pill.prepend(note)
    const message = signedIn ? undefined : bridge?.lastError
    note.textContent = message ?? ''
    note.style.display = message ? 'block' : 'none'
  }

  const unsubscribe = bridge ? bridge.subscribe(render) : (): void => {}
  render()

  return {
    refresh: render,
    unmount: () => {
      unsubscribe()
      pill?.remove()
      note?.remove()
    },
  }
}
