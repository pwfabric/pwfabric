/**
 * The app's host hook (5.0.1): `app/host.mjs`, the app's own code that the
 * generated boot hands to `runApp` — its `interaction` options and its
 * `onInstance` — so a page can mount the app with Interaction on without
 * rewriting the boot script.
 *
 * It is compiled like the app's other code (the engine's compiler, bundled
 * with what it imports from `app/`; a host import stays external) and served
 * as `assets/host.<hash>.js`, a module of the app's own origin that `boot.js`
 * imports: no inline script, the policy unchanged. It is trusted as the app's
 * own blocks are. An app without the file gets the boot it always had.
 *
 * @module @pwfabric/cli/dev/host-module
 */
import { COMPILER_VERSION, ESBUILD_VERSION, compileAtom } from '@pwfabric/compiler'
import type { AssembleDiagnostic } from './diagnostics.js'
import { asPwfReports } from './host-subpath.js'
import { sha256, type CompileCache } from './compile.js'

/** The host hook's file in an app folder. */
export const HOST_MODULE_FILE = 'app/host.mjs'

const CODE = /\.(m?js|m?ts)$/
const ENTRY = '_pw-host-entry.js'

export type HostModule =
  | { readonly ok: true; readonly code: string; readonly diagnostics: readonly AssembleDiagnostic[] }
  | { readonly ok: false; readonly diagnostics: readonly AssembleDiagnostic[] }

/**
 * Compiles `app/host.mjs` of the app's files, with the code files under
 * `app/` it may import; `null` when the app has none.
 */
export async function compileHostModule(files: ReadonlyMap<string, Uint8Array>, cache: CompileCache): Promise<HostModule | null> {
  if (!files.has(HOST_MODULE_FILE)) return null
  const tree: Record<string, Uint8Array> = {}
  for (const [path, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (path.startsWith('app/') && CODE.test(path)) tree[path.slice('app/'.length)] = bytes
  }
  // The compiler's wrapper imports its entry as `./<name>.js`: the hook is
  // handed to it under a name of that form, beside the files it imports.
  tree[ENTRY] = files.get(HOST_MODULE_FILE) as Uint8Array
  const key = sha256(JSON.stringify([COMPILER_VERSION, ESBUILD_VERSION, 'host-module', Object.entries(tree).map(([p, b]) => [p, sha256(b)])]))
  let result = await cache.get(key)
  if (!result) {
    // `capability` is the compiler's opaque kind: the module's own exports, as written.
    const compiled = await compileAtom({ files: tree, entry: ENTRY, kind: 'capability' })
    result = { ok: compiled.ok, code: compiled.code, hash: compiled.hash, diagnostics: compiled.diagnostics }
    await cache.set(key, result)
  }
  const diagnostics: AssembleDiagnostic[] = result.diagnostics.map(asPwfReports).map((d) => ({
    severity: d.severity,
    code: d.code,
    message: d.message,
    path: d.file === undefined || d.file === ENTRY || d.file.startsWith('_') ? HOST_MODULE_FILE : `app/${d.file}`,
    ...(d.line !== undefined ? { line: d.line } : {}),
    ...(d.column !== undefined ? { column: d.column } : {}),
  }))
  if (!result.ok) {
    diagnostics.push({ severity: 'error', code: 'HOST_MODULE_INVALID', message: `${HOST_MODULE_FILE} did not compile (see the errors above): the app is not built without its host hook`, path: HOST_MODULE_FILE })
    return { ok: false, diagnostics }
  }
  return { ok: true, code: result.code, diagnostics }
}
