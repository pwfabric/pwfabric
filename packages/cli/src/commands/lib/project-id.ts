/**
 * The project id: a UUID made once for an app (or pack) folder and kept in
 * its `pwpack.json` as `projectId`, so it survives a clone and a move. It is
 * sent as `X-Project-Id` on a pack download, which lets the market count the
 * organisation's apps; it names nothing else.
 */
import { randomUUID } from 'node:crypto'
import type { PackFolder } from '@pwfabric/pack'
import { formatIdentity, readIdentityFile, writeIdentityFile, type IdentityJson } from './identity.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A new project id. */
export function newProjectId(): string {
  return randomUUID()
}

/** The id `doc` carries, or undefined (a value that is not a UUID is no id). */
export function projectIdOf(doc: IdentityJson): string | undefined {
  const id = doc['projectId']
  return typeof id === 'string' && UUID.test(id) ? id : undefined
}

/** The folder's project id, created and written into its `pwpack.json` the first time. */
export async function ensureProjectId(root: string, doc?: IdentityJson): Promise<string> {
  const identity = doc ?? (await readIdentityFile(root))
  const existing = projectIdOf(identity)
  if (existing) return existing
  const id = newProjectId()
  identity['projectId'] = id
  await writeIdentityFile(root, identity)
  return id
}

/**
 * The pack content without the project id: a project id belongs to the app
 * folder it was made for and a pack never ships one. `pwf pack` and `pwf add`
 * (whose pin hashes the content) both read content through this.
 */
export function withoutProjectId(content: PackFolder): PackFolder {
  const bytes = content.files.get('pwpack.json')
  if (!bytes) return content
  let doc: unknown
  try {
    doc = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return content
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc) || !('projectId' in doc)) return content
  const { projectId: _projectId, ...rest } = doc as Record<string, unknown>
  const files = new Map(content.files)
  files.set('pwpack.json', new TextEncoder().encode(formatIdentity(rest)))
  return { ...content, files }
}
