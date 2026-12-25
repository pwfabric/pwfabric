/**
 * The pack content as it leaves its folder: without the project id and without
 * the credential-like keys of `connections.json`. `pwf pack` archives it and
 * `pwf add` caches and pins it, so a folder and its archive have one hash.
 */
import { packContent, type PackFolder } from '@pwfabric/pack'
import { connectionsWithoutCredentials } from '../../dev/envelope.js'
import { formatJson } from './identity.js'
import { withoutProjectId } from './project-id.js'

const CONNECTIONS = 'app/definitions/connections.json'

/** The pack content of `folder` that ships. The folder on disk is not changed. */
export function shippedContent(folder: PackFolder): PackFolder {
  return withoutCredentials(withoutProjectId(packContent(folder)))
}

/** `content` itself when there is nothing to drop, so an untouched file keeps its bytes. */
function withoutCredentials(content: PackFolder): PackFolder {
  const bytes = content.files.get(CONNECTIONS)
  if (!bytes) return content
  let doc: unknown
  try {
    doc = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return content
  }
  const clean = connectionsWithoutCredentials(doc)
  if (clean === doc) return content
  const files = new Map(content.files)
  files.set(CONNECTIONS, new TextEncoder().encode(formatJson(clean)))
  return { ...content, files }
}
