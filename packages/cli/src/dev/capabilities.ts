/**
 * The capability modules a build ships (contracts `capability-module.ts`):
 * `capabilities/<namespace>.<hash>.mjs` and `capabilities/manifest.json`.
 *
 * A capability atom of the app or a pinned pack is shipped when the app uses
 * its namespace: an expression that calls `<namespace>.<helper>(` or an
 * action with `"capability": "<namespace>"`, anywhere in `app/`. Each shipped
 * module carries its integrity and the build's execution decision, as a
 * block module does. Two atoms that claim one namespace stop the build.
 *
 * @module @pwfabric/cli/dev/capabilities
 */
import { CAPABILITY_MEMBER_PATTERN, CAPABILITY_NAMESPACE_PATTERN, type CapabilityModuleDescriptor } from '@pwfabric/contracts'
import type { CompiledAtom } from './compile.js'
import type { AssembleDiagnostic } from './diagnostics.js'
import type { ExecutionDecision } from '@pwfabric/contracts'

/** The names a capability manifest declares: `["format"]` or `[{ "name": "format", … }]`. */
function declaredNames(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  return list
    .map((v) => (typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string' ? (v as { name: string }).name : ''))
    .filter((n) => CAPABILITY_MEMBER_PATTERN.test(n))
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Whether the app's own files use a namespace. */
export function usesCapability(appText: string, namespace: string): boolean {
  const ns = escapeRegExp(namespace)
  return new RegExp(`(^|[^A-Za-z0-9_.$])${ns}\\.[a-z][A-Za-z0-9_]*\\s*\\(`).test(appText) || new RegExp(`"capability"\\s*:\\s*"${ns}"`).test(appText)
}

export interface ShippedCapabilities {
  readonly modules: ReadonlyMap<string, Uint8Array>
  readonly manifest: readonly CapabilityModuleDescriptor[]
  readonly diagnostics: readonly AssembleDiagnostic[]
}

/**
 * The capability modules to ship for an app. `decide` gives the execution
 * decision of one compiled atom (the build's `decideExecution`).
 */
export function shipCapabilities(
  atoms: readonly CompiledAtom[],
  appText: string,
  decide: (atom: CompiledAtom) => ExecutionDecision,
  fileName: (namespace: string, hex: string) => string
): ShippedCapabilities {
  const enc = new TextEncoder()
  const diagnostics: AssembleDiagnostic[] = []
  const modules = new Map<string, Uint8Array>()
  const manifest: CapabilityModuleDescriptor[] = []
  const claimed = new Map<string, CompiledAtom>()
  for (const atom of atoms) {
    if (atom.kind !== 'capability') continue
    const namespace = atom.manifest?.['namespace']
    // A capability atom without a namespace is a 4.x declaration: nothing an app calls.
    if (namespace === undefined) continue
    const label = `${atom.source.id}@${atom.source.version} ${atom.relPath}`
    if (typeof namespace !== 'string' || !CAPABILITY_NAMESPACE_PATTERN.test(namespace)) {
      diagnostics.push({ severity: 'error', code: 'CAPABILITY_NAMESPACE_INVALID', message: `${label}: namespace ${JSON.stringify(namespace)} is not one an app can write (a-z, 0-9, _; starting with a letter; at most 32)` })
      continue
    }
    const earlier = claimed.get(namespace)
    if (earlier) {
      diagnostics.push({ severity: 'error', code: 'CAPABILITY_NAMESPACE_DUPLICATE', message: `capability namespace "${namespace}" is claimed by ${earlier.source.id} (${earlier.relPath}) and ${atom.source.id} (${atom.relPath})` })
      continue
    }
    claimed.set(namespace, atom)
    if (!usesCapability(appText, namespace)) continue
    if (!atom.code || !atom.hash) {
      diagnostics.push({ severity: 'error', code: 'CAPABILITY_NOT_COMPILED', message: `the app uses capability "${namespace}" but ${label} did not compile (see its compile errors)` })
      continue
    }
    const decision = decide(atom)
    // A capability runs only as trusted native code: there is no isolated
    // capability profile, so anything else is refused here (fail closed).
    if (decision.mode !== 'trusted' || decision.pin.profile !== 'native') {
      diagnostics.push({ severity: 'error', code: 'EXECUTION_BLOCKED', message: `capability "${namespace}" (${label}) cannot run: ${decision.mode === 'blocked' ? decision.reason : `${decision.mode}/${decision.pin.profile} is not a profile a capability runs under`}` })
      continue
    }
    const hex = atom.hash.replace(/^sha256:/, '')
    const file = fileName(namespace, hex)
    modules.set(file, enc.encode(atom.code))
    manifest.push({
      namespace,
      moduleUrl: file,
      integrity: hex,
      helpers: declaredNames(atom.manifest?.['helpers']),
      actions: declaredNames(atom.manifest?.['actions']),
      execution: { mode: decision.mode, profile: decision.pin.profile },
    })
  }
  manifest.sort((a, b) => (a.namespace < b.namespace ? -1 : 1))
  return { modules, manifest, diagnostics }
}
