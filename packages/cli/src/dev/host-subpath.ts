/**
 * HOST_SUBPATH_IMPORT: code of the app imports a part of a package the page
 * carries (`react-dom/client`) that the page does not.
 *
 * The compiler warns and leaves it external, because another host may map the
 * subpath itself. The import map pwf writes names the host imports exactly
 * and nothing else (`@pwfabric/core/host-imports`), so in an app pwf builds
 * such a module never loads: here it is an error.
 *
 * @module @pwfabric/cli/dev/host-subpath
 */
import { BLOCK_HOST_IMPORTS } from '@pwfabric/core/host-imports'
import { collectCompanions, scanSource } from '@pwfabric/compiler'
import type { PackFolder } from '@pwfabric/pack'
import { transform, type Loader } from 'esbuild'
import type { AssembleDiagnostic } from './diagnostics.js'

const CODE = 'HOST_SUBPATH_IMPORT'
const PROVIDED: readonly string[] = BLOCK_HOST_IMPORTS.map((i) => i.specifier)

/** The package of the page `spec` is an unprovided part of; undefined for what the page provides and for any other package. */
export function hostPackageOf(spec: string): string | undefined {
  return PROVIDED.includes(spec) ? undefined : PROVIDED.find((p) => spec.startsWith(`${p}/`))
}

function refusal(spec: string, host: string): string {
  const instead = PROVIDED.filter((p) => p === host || p.startsWith(`${host}/`)).map((p) => `'${p}'`)
  return `'${spec}' is not on the page, so the code that imports it would never load: the page provides ${instead.join(', ')}. Import what you need from ${instead.length > 1 ? 'one of those' : 'there'}; what only '${spec}' exports cannot be used in an app${host === 'react-dom' ? ' (a block returns its elements, and the page draws them)' : ''}`
}

/** A compiler diagnostic as pwf reports it: {@link hostPackageOf}'s imports are errors, every other is as it came. */
export function asPwfReports<T extends Pick<AssembleDiagnostic, 'severity' | 'code' | 'message'>>(d: T): T {
  // The compiler's message opens with the import it is about.
  const spec = d.code === CODE ? /^'([^']+)'/.exec(d.message)?.[1] : undefined
  const host = spec === undefined ? undefined : hostPackageOf(spec)
  return spec === undefined || host === undefined ? d : { ...d, severity: 'error', message: refusal(spec, host) }
}

const LOADERS: Readonly<Record<string, Loader>> = { ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx' }
/** A quoted word with a `/` in it: where such an import can be, found without reading the code. */
const QUOTED = /['"]((?:@[\w.-]+\/)?[\w.-]+\/[\w./-]+)['"]/g

interface Found {
  readonly spec: string
  readonly line: number
}

/**
 * The refused imports of each source under `atoms/`. A file that may hold one
 * has its types and unused imports taken out first, as the compiler does: an
 * import of a type is erased, and loads nothing.
 */
async function scanFolder(folder: PackFolder): Promise<ReadonlyMap<string, readonly Found[]>> {
  const out = new Map<string, readonly Found[]>()
  for (const [path, bytes] of folder.files) {
    const loader = path.startsWith('atoms/') ? LOADERS[path.slice(path.lastIndexOf('.') + 1)] : undefined
    if (!loader) continue
    const text = new TextDecoder().decode(bytes)
    if (![...text.matchAll(QUOTED)].some((m) => hostPackageOf(m[1] as string) !== undefined)) continue
    // Code that does not parse is the build's finding (ESBUILD_FAILED).
    const js = await transform(text, { loader, jsx: 'automatic', target: 'es2022', logLevel: 'silent' }).catch(() => undefined)
    if (!js) continue
    const kept = new Set(scanSource(js.code).imports.map((i) => i.spec))
    const found = scanSource(text).imports.filter((i) => kept.has(i.spec) && hostPackageOf(i.spec) !== undefined)
    if (found.length > 0) out.set(path, found)
  }
  return out
}

/** Scans by the folder read: `pwf dev` keeps its packs between builds, and so their scans. */
const scans = new WeakMap<PackFolder, Promise<ReadonlyMap<string, readonly Found[]>>>()

/** An atom to judge: its source's path in its folder, and how findings name that folder (`''` for the app). */
export interface AtomSource {
  readonly folder: PackFolder
  readonly relPath: string
  readonly label: string
}

/** HOST_SUBPATH_IMPORT for every atom whose source, or the shared code it imports, holds such an import; nothing is bundled. */
export async function checkHostSubpaths(atoms: readonly AtomSource[]): Promise<AssembleDiagnostic[]> {
  const out = new Map<string, AssembleDiagnostic>()
  for (const { folder, relPath, label } of atoms) {
    if (!scans.has(folder)) scans.set(folder, scanFolder(folder))
    const found = await (scans.get(folder) as Promise<ReadonlyMap<string, readonly Found[]>>)
    if (found.size === 0 || !relPath.startsWith('atoms/')) continue
    const tree = Object.fromEntries([...folder.files].filter(([p]) => p.startsWith('atoms/')).map(([p, b]) => [p.slice('atoms/'.length), b]))
    const entry = relPath.slice('atoms/'.length)
    for (const reached of [entry, ...collectCompanions(tree, entry).companions]) {
      for (const { spec, line } of found.get(`atoms/${reached}`) ?? []) {
        const path = `${label ? `${label}/` : ''}atoms/${reached}`
        out.set(`${path}:${line}:${spec}`, { severity: 'error', code: CODE, message: refusal(spec, hostPackageOf(spec) as string), path, line })
      }
    }
  }
  return [...out.values()]
}
