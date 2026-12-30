import type { AuthAction, SurfaceAction } from './data-binding-types.js'
/** Same dispatch semantics as 4.4.0, with effects injected instead of React/window dependencies. */
export interface ActionEffects {
  persistNow(action: SurfaceAction): void
  setStateValue(key: string, value: unknown): void
  addToStateList(key: string, value: unknown): void
  removeFromStateList(key: string, index: unknown): void
  refreshSource(sourceId: string): unknown
  fetchAllSources(): unknown
  /** `cancelWrite`: stops the writes to the source that are still sending files. */
  cancelWrite?(sourceId: string): void
  /** `target: '_top'` asks for a document load, never the host's in-place swap. */
  navigate(url: string, target?: '_self' | '_top'): void
  runWrite(action: Extract<SurfaceAction,{type:'write'}>): unknown
  runDownload(action: Extract<SurfaceAction,{type:'download'}>): unknown
  runCapability(action: Extract<SurfaceAction,{type:'capability'}>): unknown
  /** `print`, `copy`, `share`: what the browser does for the page (5.3). */
  runBrowser?(action: Extract<SurfaceAction,{type:'print'|'copy'|'share'}>): unknown
  performAuth(action: AuthAction, values?: Readonly<Record<string,unknown>>): void
}
/**
 * Never expose this raw dispatcher to agents. They invoke registered, authorized operations.
 * Returns what a `write`, `download` or `capability` effect returned (the
 * write's promise of its outcome, 5.0.1); `undefined` for the other actions.
 */
export function executeSurfaceAction(e: ActionEffects, action: SurfaceAction, values?: Readonly<Record<string,unknown>>): unknown {
  e.persistNow(action)
  switch (action.type) {
    case 'setState': e.setStateValue(action.key,action.value); break
    case 'addToState': e.addToStateList(action.key,action.value); break
    case 'removeFromState': e.removeFromStateList(action.key,action.index); break
    case 'refresh': e.refreshSource(action.sourceId); break
    case 'refreshAll': e.fetchAllSources(); break
    case 'cancelWrite': e.cancelWrite?.(action.sourceId); break
    case 'showBlock': e.setStateValue('__show:' + action.blockId,true); break
    case 'hideBlock': e.setStateValue('__show:' + action.blockId,false); break
    case 'navigate': e.navigate(action.url, action.target); break
    // A FORM'S WRITE WITH NO `values` takes the fields submitted (5.3): a
    // create posted `{}` (a 400) and an update sent `PATCH {}` (a 200 that
    // changed nothing and showed "saved"). Written `values` win.
    case 'write': return e.runWrite(action.values === undefined && values !== undefined && action.op !== 'delete' ? { ...action, values } : action)
    case 'download': return e.runDownload(action)
    case 'capability': return e.runCapability(action)
    case 'print':
    case 'copy':
    case 'share': return e.runBrowser?.(action)
    case 'auth:signIn':
    case 'auth:register':
    case 'auth:signOut': e.performAuth(action,values); break
  }
  return undefined
}

/**
 * AN ACTION LIST WAITS FOR ITS WRITES. The actions run in order; a `write` is
 * awaited before the next action starts, and the list stops at the first
 * write that fails (its outcome is not `{ ok: true }`, or it threw). Until the
 * first write every action runs at once, in the same tick, so a list without
 * a write runs exactly as before. `dispatch` runs one action and returns what
 * `executeSurfaceAction` returned (a write's promise of its outcome).
 *
 * The second write of a list used to start before the first had answered,
 * and ran even when the first had been refused.
 */
export function runActionsInOrder(
  actions: readonly SurfaceAction[],
  dispatch: (action: SurfaceAction) => unknown
): Promise<void> | undefined {
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i] as SurfaceAction
    const ran = dispatch(action)
    if (action.type !== 'write') continue
    const rest = actions.slice(i + 1)
    return Promise.resolve(ran).then(
      (outcome) => {
        if (!writeSucceeded(outcome)) return undefined
        return runActionsInOrder(rest, dispatch)
      },
      (err: unknown) => {
        console.warn(`[surface] write to "${action.sourceId}" failed: ${err instanceof Error ? err.message : String(err)}; the actions after it were not run`)
      }
    )
  }
  return undefined
}

function writeSucceeded(outcome: unknown): boolean {
  return typeof outcome === 'object' && outcome !== null && (outcome as { ok?: unknown }).ok === true
}

/**
 * PRINT, COPY, SHARE (5.3): the browser's own. `copy` writes `text` to the
 * clipboard; `share` asks `navigator.share` and copies the address where
 * there is none. `resultKey` says what happened (`"copied"`, `"shared"`),
 * `errorKey` why it could not. A share sheet the visitor closes is no failure.
 */
export async function runBrowserAction(
  action: Extract<SurfaceAction, { type: 'print' | 'copy' | 'share' }>,
  setState: (key: string, value: unknown) => void
): Promise<void> {
  if (typeof window === 'undefined') return
  if (action.type === 'print') {
    window.print()
    return
  }
  const ok = (v: string): void => { if (action.resultKey) setState(action.resultKey, v) }
  const fail = (reason: string): void => {
    if (action.errorKey) setState(action.errorKey, reason)
    console.warn(`[surface] ${action.type} failed: ${reason}`)
  }
  if (action.errorKey) setState(action.errorKey, '')
  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      ok('copied')
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err))
    }
  }
  if (action.type === 'copy') return copy(String(action.text ?? ''))
  let url: URL
  try {
    url = new URL(String(action.url), window.location.href)
  } catch {
    return fail('the address to share is not an address')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return fail('only an http(s) address is shared')
  const nav = navigator as Navigator & { share?: (d: { url: string; title?: string; text?: string }) => Promise<void> }
  if (typeof nav.share === 'function') {
    try {
      await nav.share({ url: url.href, ...(action.title ? { title: action.title } : {}), ...(action.text ? { text: action.text } : {}) })
      ok('shared')
    } catch (err) {
      if ((err as { name?: string } | null)?.name !== 'AbortError') fail(err instanceof Error ? err.message : String(err))
    }
    return
  }
  return copy(url.href)
}
