/**
 * Surface Data Context
 *
 * What the data-bound renderer has CURRENTLY bound, keyed by source id — the
 * same object block expressions resolve `{{<sourceId>}}` against, offered to
 * the providers that sit between the data layer and the blocks.
 *
 * The form writer needs it: a binding that says `PATCH` can only name a
 * record the page has loaded, and until this context existed the writer
 * could not see one — so it patched the collection path and the API said
 * 404. `null` outside the data-bound path (behaviours-only surfaces, plain
 * `SurfaceRenderer`), where there is nothing bound to consult.
 *
 * @module @pwfabric/runtime/render/surface-data-context
 */

import { createContext, useContext } from 'react'
import type { CapabilityScope } from '../capability-modules.js'
import type { LinkHref } from './links.js'

export type SurfaceData = Readonly<Record<string, unknown>>

export const SurfaceDataContext = createContext<SurfaceData | null>(null)

export function useSurfaceData(): SurfaceData | null {
  return useContext(SurfaceDataContext)
}

/**
 * How this page writes an in-app link (the renderer's `linkHref` option), for
 * the providers that resolve a link after render — a form's
 * `successRedirect`. `null` when the host gave none: a link is followed as
 * resolved.
 */
export const SurfaceLinkHrefContext = createContext<LinkHref | null>(null)

export function useSurfaceLinkHref(): LinkHref | null {
  return useContext(SurfaceLinkHrefContext)
}

/**
 * The capabilities of the app this page is of (`capabilityScope`), for the
 * same providers: a form's `onSuccess` may call one. `null`: the page's
 * registry.
 */
export const SurfaceCapabilityScopeContext = createContext<CapabilityScope | null>(null)

export function useSurfaceCapabilityScope(): CapabilityScope | null {
  return useContext(SurfaceCapabilityScopeContext)
}
