/**
 * Form → Entity Declarative Bridge
 *
 * Attaches a form-to-entity bridge to the SurfaceEventBus.
 * When a specified form emits 'form:submit', writes to the data source the
 * binding names — our own store or anyone else's endpoint.
 *
 * Requires `platform/entities` capability (platform/input retired;
 * form submissions now flow exclusively through entity_records).
 *
 * @module @pwfabric/runtime/forms/form-entity-bridge
 */

import type { SurfaceEventBus } from '@pwfabric/contracts'
import type { EntityMutationResult, EntityOperationError } from '../entity/types.js'
import { writeFailureDetail, writeFailureFields, writeFailureReason } from './form-write-target.js'

// Re-export Unsubscribe from contracts for convenience
export type { Unsubscribe } from '@pwfabric/contracts'

export interface FormEntityBridgeConfig {
  /** The form block ID to listen for. */
  formId: string
  /**
   * The DATA SOURCE this form writes to.
   *
   * It used to be `entityType` — a platform model — which is why "why can we
   * not POST to our own endpoint?" was a question with no answer: the form's
   * only expressible destination was our store. A source has an address, and
   * our store's address is one of them.
   *
   * The read half already worked this way; this is the write half catching up.
   */
  sourceId: string
  /** How to write. Defaults to POST — the only shape a form has ever had. */
  method?: 'POST' | 'PUT' | 'PATCH'
  /**
   * Optional mapping from form values to entity data.
   * If omitted, form values are passed as-is.
   */
  mapping?: (values: Record<string, unknown>) => Record<string, unknown>
  /**
   * Page actions run in order once the write has FAILED, after the status
   * keys (data-protocol §4.4) — the mirror of `onSuccess`: show the help,
   * move a wizard back a step. Each is resolved at that moment against the
   * page scope (there is no `result`); why it failed is in the status keys
   * (`reason`, `fields`, `detail`). A `write` or an `auth:*` action among
   * them is not run.
   *
   * A host that attaches the bridge itself may give a function instead: it
   * is called with the error.
   */
  onError?: readonly { readonly type: string; readonly [k: string]: unknown }[] | ((error: EntityOperationError) => void)
  /**
   * Optional path to navigate to after success.
   * Uses window.location.assign (client-side only).
   *
   * It may carry expressions (`/confirmation?id={{result.id}}`), resolved
   * after the write against the page scope plus `result`, the record the
   * write returned (data-protocol §4.4) — see `resolveRedirect` below.
   */
  successRedirect?: string
  /**
   * Page actions run in order after a successful write, before
   * `successRedirect` (data-protocol §4.4): empty the basket, then leave.
   * Each is resolved at that moment like `successRedirect`: against the page
   * scope plus `result`, the record the write returned (see `resolveAction`
   * below). A `write` or an `auth:*` action among them is not run.
   */
  onSuccess?: readonly { readonly type: string; readonly [k: string]: unknown }[]
  /**
   * Surface-state keys the bridge drives across the create lifecycle, so the
   * UI reflects the REAL API result (not an optimistic onSubmitAction):
   * `loading` true while the create is in flight, then `success` OR `error`.
   * Each is a boolean set via setState; gate blocks with if:{{state.<key>}}.
   */
  statusKeys?: {
    loading?: string
    success?: string
    error?: string
    /**
     * Where WHY goes on failure — a code the page writes its own words for:
     * `validation`, `unauthenticated`, `forbidden`, `server`, `network` or
     * `error` (writeFailureReason). The engine writes no sentence. Cleared
     * (`''`) when an attempt starts and on success, so a toast bound to it
     * never shows yesterday's refusal.
     */
    reason?: string
    /**
     * Where an upload's progress goes while a file is sent: a number, 0 to 100
     * (back to 0 when the write fails). Written only when the form's values
     * carry a file the source takes.
     */
    progress?: string
    /**
     * Where the field names a refusal named go (`['email']`) — what a form
     * highlights. Cleared (`[]`) like `reason`.
     */
    fields?: string
    /**
     * Where the writer's OWN WORDS go on failure — the server's status, code
     * and message (`403 FORBIDDEN: You may not create Order records.`). For
     * the developer: a page branches on `reason`, it does not show this.
     * Cleared like `reason`.
     */
    detail?: string
  }
}

/**
 * Where a form's submission is actually sent.
 *
 * One method, because a form has one job. The host decides what a source id
 * means — the entity facade for a platform-backed source, an HTTP call for a
 * rest one — which is what lets the same declaration serve both without the
 * bridge knowing the difference.
 */
export interface FormWriter {
  write(
    sourceId: string,
    values: Record<string, unknown>,
    method: 'POST' | 'PUT' | 'PATCH',
    /** Told how much of an upload has been sent (0 to 1). */
    onProgress?: (fraction: number) => void
  ): Promise<EntityMutationResult>
}

/**
 * Attaches a form-to-entity bridge to the SurfaceEventBus.
 * When the specified form emits 'form:submit', writes to the source the
 * binding names.
 *
 * Requires `platform/entities` capability active (platform/input retired).
 *
 * @returns Unsubscribe function — call on surface unmount.
 */
export function attachFormEntityBridge(
  bus: SurfaceEventBus,
  writer: FormWriter,
  config: FormEntityBridgeConfig,
  /**
   * Completes what the form block gathered before it is mapped and written —
   * the host adds the named controls `FormData` cannot see (a control drawn
   * from buttons has no native field; see forms/named-control-values).
   */
  completeValues?: (formId: string, values: Record<string, unknown>) => Record<string, unknown>,
  /**
   * Resolves `successRedirect` against the page scope plus `result` (the
   * written record) and writes it in the router's form. Without it the
   * address is followed as written.
   */
  resolveRedirect?: (template: string, result: Record<string, unknown>) => string | undefined,
  /**
   * Resolves one `onSuccess` action the same way: the page scope as bound
   * after the write, plus `result`. Without it the action runs as written.
   * An `onError` action is resolved by it too, without a `result`.
   */
  resolveAction?: <A extends { readonly type: string }>(action: A, result?: Record<string, unknown>) => A
): () => void {
  // Drive a surface-state boolean via setState on the bus → handleEvent
  // (DataBoundInner) applies it. Lets the UI reflect the REAL create lifecycle.
  const sk = config.statusKeys
  const setState = (surfaceId: string, blockId: string | undefined, key: string, value: unknown): void => {
    bus.emit({
      type: 'capability:form-status',
      surfaceId,
      ...(blockId ? { blockId } : {}),
      payload: { action: { type: 'setState', key, value } },
      timestamp: Date.now(),
    })
  }

  // `onSuccess` / `onError`: each action resolved now, then handed to the
  // page in order; a `write` or an `auth:*` action is not run.
  const runPageActions = (
    surfaceId: string,
    blockId: string | undefined,
    declared: readonly { readonly type: string; readonly [k: string]: unknown }[] | undefined,
    result?: Record<string, unknown>
  ): void => {
    for (const each of declared ?? []) {
      if (each.type === 'write' || each.type.startsWith('auth:')) continue
      const action = resolveAction ? resolveAction(each, result) : each
      bus.emit({
        type: 'capability:form-status',
        surfaceId,
        ...(blockId ? { blockId } : {}),
        payload: { action },
        timestamp: Date.now(),
      })
    }
  }

  return bus.on('form:submit', async (descriptor) => {
    // Only handle events for the configured form
    if (descriptor.blockId !== config.formId) return

    const gathered = (descriptor.payload?.values as Record<string, unknown>) ?? {}
    const rawValues = completeValues ? completeValues(config.formId, gathered) : gathered
    const mapped = config.mapping ? config.mapping(rawValues) : rawValues

    // Lifecycle start: loading on, clear any prior success/error so the UI is
    // accurate for THIS attempt.
    if (sk?.loading) setState(descriptor.surfaceId, descriptor.blockId, sk.loading, true)
    if (sk?.progress) setState(descriptor.surfaceId, descriptor.blockId, sk.progress, 0)
    if (sk?.success) setState(descriptor.surfaceId, descriptor.blockId, sk.success, false)
    if (sk?.error) setState(descriptor.surfaceId, descriptor.blockId, sk.error, false)
    if (sk?.reason) setState(descriptor.surfaceId, descriptor.blockId, sk.reason, '')
    if (sk?.fields) setState(descriptor.surfaceId, descriptor.blockId, sk.fields, [])
    if (sk?.detail) setState(descriptor.surfaceId, descriptor.blockId, sk.detail, '')

    const progressKey = sk?.progress
    const method = config.method ?? 'POST'
    const result = progressKey
      ? await writer.write(config.sourceId, mapped, method, (fraction) =>
          setState(descriptor.surfaceId, descriptor.blockId, progressKey, Math.round(fraction * 100))
        )
      : await writer.write(config.sourceId, mapped, method)
    if (progressKey && !result.success) setState(descriptor.surfaceId, descriptor.blockId, progressKey, 0)

    // Loading off regardless of outcome.
    if (sk?.loading) setState(descriptor.surfaceId, descriptor.blockId, sk.loading, false)

    if (result.success) {
      // Success is bound to the API result (not optimistic).
      if (sk?.success) setState(descriptor.surfaceId, descriptor.blockId, sk.success, true)
      // Reactive read half: re-fetch data sources so an entity-backed list
      // (dataSource kind:'entity') reflects the just-created record.
      bus.emit({
        type: 'entity:created',
        surfaceId: descriptor.surfaceId,
        ...(descriptor.blockId ? { blockId: descriptor.blockId } : {}),
        // Keyed by the SOURCE, because that is what a reader re-fetches. It
        // used to be the entity type, which only a platform-backed list could
        // match.
        payload: { action: { type: 'refreshAll' }, sourceId: config.sourceId },
        timestamp: Date.now(),
      })
      // The record the write returned, with its id: `result` to onSuccess
      // and to successRedirect.
      const written = { ...((result.data ?? {}) as Record<string, unknown>), id: result.id }
      runPageActions(descriptor.surfaceId, descriptor.blockId, config.onSuccess, written)
      if (config.successRedirect) {
        const target = resolveRedirect ? resolveRedirect(config.successRedirect, written) : config.successRedirect
        // Client-side navigation — safe to call in browser context. A target
        // that resolved to nothing (a refused `javascript:` from data) stays.
        if (target && typeof window !== 'undefined') {
          window.location.assign(target)
        }
      }
    } else {
      if (typeof config.onError === 'function') config.onError(result.error)
      // Failure is bound to the API result: why, which fields, and the detail.
      if (sk?.error) setState(descriptor.surfaceId, descriptor.blockId, sk.error, true)
      if (sk?.reason) setState(descriptor.surfaceId, descriptor.blockId, sk.reason, writeFailureReason(result.error))
      if (sk?.fields) setState(descriptor.surfaceId, descriptor.blockId, sk.fields, writeFailureFields(result.error))
      if (sk?.detail) setState(descriptor.surfaceId, descriptor.blockId, sk.detail, writeFailureDetail(result.error))
      // Then `onError`, the mirror of `onSuccess`.
      if (Array.isArray(config.onError)) runPageActions(descriptor.surfaceId, descriptor.blockId, config.onError)
    }
  })
}
