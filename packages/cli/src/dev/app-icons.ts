/**
 * The app's own icons (`app/icons/<name>.svg`) as the build carries them and
 * the findings about them. The reading and sanitising is the pack's
 * (`@pwfabric/pack` app-icons); here: what is worth telling the author.
 *
 *   APP_ICON_INVALID  (warning) unsafe content was removed from the file, its
 *                     viewBox is not 0 0 24 24, it is fill-based or paints a
 *                     hard colour where the set is stroked in currentColor,
 *                     or it gives no icon at all (a bad name, unreadable,
 *                     nothing drawable).
 *   APP_ICON_UNUSED   (info) no page names the icon (see look.ts).
 */
import type { AppIcons } from '@pwfabric/pack'
import type { AssembleDiagnostic } from './diagnostics.js'

export const APP_ICON_INVALID = 'APP_ICON_INVALID'
export const APP_ICON_UNUSED = 'APP_ICON_UNUSED'

/** APP_ICON_INVALID findings, one per file that needs one. */
export function appIconFindings(read: AppIcons): AssembleDiagnostic[] {
  const out: AssembleDiagnostic[] = []
  for (const f of read.files) {
    if (f.skipped) {
      out.push({ severity: 'warning', code: APP_ICON_INVALID, path: f.path, message: `${f.path} gives no icon: ${f.skipped}` })
      continue
    }
    if (f.removed.length > 0) {
      out.push({ severity: 'warning', code: APP_ICON_INVALID, path: f.path, message: `${f.path}: unsafe or unknown content was removed (${f.removed.join('; ')}); an icon holds only path, circle, rect, line, polyline, polygon, ellipse and g` })
    }
    if (f.style.length > 0) {
      out.push({ severity: 'warning', code: APP_ICON_INVALID, path: f.path, message: `${f.path} is not drawn like the icon set: ${f.style.join('; ')}. Draw it in a 24×24 viewBox with strokes in currentColor, round caps and joins, no fill` })
    }
  }
  return out
}
