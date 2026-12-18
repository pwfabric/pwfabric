/**
 * The page's way to run one surface action and learn how it ended (5.0.1):
 * a mount block's `ctx.perform`. Provided by the data-bound renderer; `null`
 * where there is no dispatcher (the static first paint, a bare renderer).
 *
 * @module @pwfabric/runtime/render/surface-perform-context
 */
import * as React from 'react'
import type { BlockActionOutcome } from '@pwfabric/contracts'

export type SurfacePerform = (action: unknown) => Promise<BlockActionOutcome>

export const SurfacePerformContext = React.createContext<SurfacePerform | null>(null)

/** The outcome of an action that is no surface action, or of a page drawn inert. */
export const REFUSED: BlockActionOutcome = Object.freeze({ ok: false, reason: 'refused' })
