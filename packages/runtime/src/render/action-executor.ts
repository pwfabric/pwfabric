import type { AuthAction, SurfaceAction } from './data-binding-types.js'
/** Same dispatch semantics as 4.4.0, with effects injected instead of React/window dependencies. */
export interface ActionEffects {
  persistNow(action: SurfaceAction): void
  setStateValue(key: string, value: unknown): void
  addToStateList(key: string, value: unknown): void
  removeFromStateList(key: string, index: unknown): void
  refreshSource(sourceId: string): unknown
  fetchAllSources(): unknown
  /** `target: '_top'` asks for a document load, never the host's in-place swap. */
  navigate(url: string, target?: '_self' | '_top'): void
  runWrite(action: Extract<SurfaceAction,{type:'write'}>): unknown
  runDownload(action: Extract<SurfaceAction,{type:'download'}>): unknown
  runCapability(action: Extract<SurfaceAction,{type:'capability'}>): unknown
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
    case 'showBlock': e.setStateValue('__show:' + action.blockId,true); break
    case 'hideBlock': e.setStateValue('__show:' + action.blockId,false); break
    case 'navigate': e.navigate(action.url, action.target); break
    case 'write': return e.runWrite(action)
    case 'download': return e.runDownload(action)
    case 'capability': return e.runCapability(action)
    case 'auth:signIn':
    case 'auth:register':
    case 'auth:signOut': e.performAuth(action,values); break
  }
  return undefined
}
