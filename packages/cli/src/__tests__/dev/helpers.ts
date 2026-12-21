import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FIXTURES = fileURLToPath(new URL('../../__fixtures__/', import.meta.url))
export const PACK_REL = ['.pwf', 'packs', '@pwpack', 'k', 'kit@1.0.0']

/** A temp copy of the k-app fixture with the k-pack fixture in its pack cache. */
export async function makeApp(options: { withPack?: boolean } = {}): Promise<{ root: string; cleanup: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), 'pwf-k-'))
  await cp(join(FIXTURES, 'k-app'), root, { recursive: true })
  if (options.withPack !== false) await cp(join(FIXTURES, 'k-pack'), join(root, ...PACK_REL), { recursive: true })
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) }
}

/** The words every app must set for the engine's own screens, so that nothing refuses it. */
export const WORDS = { 'notFound.title': 'Page not found', 'notFound.body': 'No page has this address.', 'notFound.home': 'Go to the home page', 'ui.retry': 'Try again' }

/** {@link makeApp} with its words set: an app `pwf validate` accepts, as `pwf dev` needs to serve its pages. */
export async function makeValidApp(): ReturnType<typeof makeApp> {
  const { readFile, writeFile } = await import('node:fs/promises')
  const a = await makeApp()
  const plan = join(a.root, 'app', 'plan.json')
  await writeFile(plan, JSON.stringify({ ...(JSON.parse(await readFile(plan, 'utf8')) as object), messages: WORDS }))
  return a
}

export const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes)
export const parse = (bytes: Uint8Array | undefined): unknown => JSON.parse(text(bytes))

/**
 * Re-pin every pack the app at `root` pins to the content of its cache
 * folder, as `pwf add` would. A test that edits a cached pack calls it: 5.0
 * refuses a cache that no longer matches its pin (PACK_PIN_MISMATCH).
 * A pin whose folder is missing or unnamed is left as it is.
 */
export async function repin(root: string): Promise<void> {
  const { readFile, writeFile } = await import('node:fs/promises')
  const { existsSync } = await import('node:fs')
  const { readFolder, hashPack, DEFAULT_IGNORED_NAMES } = await import('@pwfabric/pack')
  const file = join(root, 'pwpack.json')
  if (!existsSync(file)) return
  const doc = JSON.parse(await readFile(file, 'utf8')) as { packs?: { id: string; version: string; hash?: string }[] }
  for (const pin of doc.packs ?? []) {
    if (!/^@[a-z0-9-]+\/[a-z0-9-]+(\/[a-z0-9-]+)?$/.test(pin.id)) continue
    const dir = join(root, '.pwf', 'packs', ...`${pin.id}@${pin.version}`.split('/'))
    if (!existsSync(dir)) continue
    pin.hash = hashPack(await readFolder(dir, { ignore: DEFAULT_IGNORED_NAMES }))
  }
  await writeFile(file, JSON.stringify(doc, null, 2))
}

/** `assemblePwapp` after {@link repin}: for tests that edit the pack cache on purpose. */
export async function assembleRepinned(root: string, options?: import('../../dev/assemble.js').AssembleOptions): ReturnType<typeof import('../../dev/assemble.js').assemblePwapp> {
  await repin(root)
  const { assemblePwapp } = await import('../../dev/assemble.js')
  return assemblePwapp(root, options)
}
