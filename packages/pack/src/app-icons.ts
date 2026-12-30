/**
 * The app's own icons: every `app/icons/<name>.svg` of its folder, sanitised
 * (`sanitizeIconSvg`, `@pwfabric/contracts/icon-svg`) and carried to the
 * blocks as the bundled icon set is.
 *
 * @module @pwfabric/pack/app-icons
 */
import { APP_ICON_MAX_BYTES, sanitizeIconSvg } from '@pwfabric/contracts/icon-svg'

export { APP_ICON_ELEMENTS, APP_ICON_MAX_BYTES, sanitizeIconSvg, type SanitizedIcon } from '@pwfabric/contracts/icon-svg'

/** Where an app keeps its own icons: `app/icons/<name>.svg`. */
export const APP_ICONS_DIR = 'app/icons/'

/** An icon name as the icon sets spell them: lower-case words joined by hyphens (`qr-code`). */
export const ICON_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** One file under `app/icons/`, as read. */
export interface AppIconFile {
  /** The icon's name: the file name without `.svg`. */
  readonly name: string
  readonly path: string
  readonly paths: readonly string[]
  readonly removed: readonly string[]
  readonly style: readonly string[]
  /** Why the file gives no icon at all (a bad name, too large, unreadable, nothing drawable). */
  readonly skipped?: string
}

/** The app's icons, from its files: name → the drawing's elements, and every file as read. */
export interface AppIcons {
  readonly icons: Readonly<Record<string, readonly string[]>>
  readonly files: readonly AppIconFile[]
}

/**
 * The app's own icons from its folder's files (path → bytes): every
 * `app/icons/<name>.svg`, sanitised. Names in order; a file whose name is not
 * an icon name, that is too large, does not parse or draws nothing gives no
 * icon (it is listed with `skipped`). Files in sub-folders are not icons.
 */
export function appIconsOf(files: ReadonlyMap<string, Uint8Array>): AppIcons {
  const icons: Record<string, readonly string[]> = {}
  const read: AppIconFile[] = []
  const paths = [...files.keys()].filter((p) => p.startsWith(APP_ICONS_DIR) && !p.slice(APP_ICONS_DIR.length).includes('/') && p.toLowerCase().endsWith('.svg')).sort()
  for (const path of paths) {
    const name = path.slice(APP_ICONS_DIR.length, -'.svg'.length)
    const bytes = files.get(path) as Uint8Array
    const none = { name, path, paths: [], removed: [], style: [] }
    if (!ICON_NAME.test(name)) {
      read.push({ ...none, skipped: `"${name}" is not an icon name (lower-case words joined by hyphens, like qr-code)` })
      continue
    }
    if (bytes.byteLength > APP_ICON_MAX_BYTES) {
      read.push({ ...none, skipped: `it is ${bytes.byteLength} bytes, over the ${APP_ICON_MAX_BYTES} an icon may be` })
      continue
    }
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      read.push({ ...none, skipped: 'it is not UTF-8 text' })
      continue
    }
    const icon = sanitizeIconSvg(text)
    if (icon.unreadable) {
      read.push({ ...none, skipped: `it does not parse: ${icon.unreadable}` })
      continue
    }
    if (icon.paths.length === 0) {
      read.push({ name, path, paths: [], removed: icon.removed, style: icon.style, skipped: 'nothing drawable is left in it' })
      continue
    }
    icons[name] = icon.paths
    read.push({ name, path, paths: icon.paths, removed: icon.removed, style: icon.style })
  }
  return { icons, files: read }
}
