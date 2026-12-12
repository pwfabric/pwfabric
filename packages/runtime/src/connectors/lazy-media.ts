/**
 * Lazy media: a `media.derived` entry declared `lazy` leaves a short token in
 * the row instead of the picture. The token is turned into the picture (a
 * `blob:` URL, or '' when the API has none) only when a block asks, e.g. when
 * its card scrolls near the viewport. The registry is on `globalThis` so the
 * connector and the blocks share it whichever copy of the runtime they run.
 *
 * @module @pwfabric/runtime/connectors/lazy-media
 */

const KEY = Symbol.for('pwfabric.lazyMedia')
const PREFIX = 'pwlazy:'

type Registry = { n: number; loaders: Map<string, () => Promise<string>> }

function registry(): Registry {
  const g = globalThis as unknown as Record<symbol, Registry | undefined>
  return (g[KEY] ??= { n: 0, loaders: new Map() })
}

/** Registers a loader and returns the token a row carries. */
export function registerLazyMedia(load: () => Promise<string>): string {
  const r = registry()
  const token = `${PREFIX}${++r.n}`
  r.loaders.set(token, load)
  return token
}

/** True for a value that is a lazy token. */
export function isLazyMedia(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PREFIX)
}

/** The picture of a lazy token (once per token; '' when there is none). Any other value comes back as given. */
export function loadLazyMedia(value: string): Promise<string> {
  if (!isLazyMedia(value)) return Promise.resolve(value)
  const load = registry().loaders.get(value)
  return load ? load() : Promise.resolve('')
}
