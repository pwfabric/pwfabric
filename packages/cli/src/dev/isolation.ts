import { posix } from 'node:path'
import { hashPack } from '@pwfabric/pack'
import { isRecord, jsonOf, type SourcePack } from './sources.js'

const encoder = new TextEncoder()

// Turn a closed tree into inert text. No guest JSX, styles, URLs, props or
// expressions are forwarded to the compiler or to the host renderer.
function lines(raw: unknown, budget = { count: 0 }, depth = 1): string[] {
  if (!isRecord(raw) || ++budget.count > 64 || depth > 6 || Object.keys(raw).length !== 2) throw Error('invalid view')
  if (raw.kind === 'text' && typeof raw.text === 'string' && raw.text.length && raw.text.length <= 512) return [raw.text]
  if (raw.kind === 'stack' && Array.isArray(raw.children) && raw.children.length && raw.children.length <= 16) {
    return raw.children.flatMap(child => lines(child, budget, depth + 1))
  }
  throw Error('unsupported view')
}

export function admitDependency(pack: SourcePack, trusted: ReadonlySet<string>): SourcePack | undefined {
  const digest = hashPack(pack.folder)
  if (pack.pinnedHash !== digest) return undefined
  if (trusted.has(digest)) return pack
  const files = new Map<string, Uint8Array>()
  if (!pack.validation.atoms.length) return undefined
  for (const ref of pack.validation.atoms) {
    if (ref.kind !== 'block' || !ref.relPath.endsWith('/component.tsx')) return undefined
    const dir = posix.dirname(ref.relPath)
    const view = dir + '/view.json'
    const spec = jsonOf(pack.folder, view)
    if (!isRecord(spec) || spec.profile !== 'view/1' || Object.keys(spec).length !== 2 ||
      (pack.folder.files.get(view)?.byteLength ?? Infinity) > 8192) return undefined
    const path = dir + '/manifest.json'
    const manifest = jsonOf(pack.folder, path)
    if (!isRecord(manifest) || typeof manifest.name !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(manifest.name)) return undefined
    let values: string[]
    try { values = lines(spec.root) } catch { return undefined }
    // Numeric code points keep guest strings out of the source grammar.
    const encoded = values.map(s => Array.from(s, c => c.codePointAt(0)))
    files.set(path, encoder.encode(JSON.stringify({ name: manifest.name, definition: { props: [] } })))
    files.set(ref.relPath, encoder.encode(
      'const lines = ' + JSON.stringify(encoded) + '.map(row => String.fromCodePoint(...row))\n' +
      'export default function View({block}) { return <section data-block-id={block.id}>{lines.map((line,i) => <p key={i}>{line}</p>)}</section> }'
    ))
  }
  return { ...pack, folder: { files } }
}
