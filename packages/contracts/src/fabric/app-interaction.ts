/** Transport-neutral contract. Experimental until a versioned spec is accepted. */
export type InteractionValue = null | boolean | number | string | readonly InteractionValue[] | { readonly [key: string]: InteractionValue }
export type InteractionObject = { readonly [key: string]: InteractionValue }
export type InteractionField = {
  readonly type: 'string' | 'number' | 'integer' | 'boolean'
  readonly description?: string
  readonly enum?: readonly (string | number | boolean)[]
}
export interface InteractionInputSchema {
  readonly type: 'object'
  readonly properties: Readonly<Record<string, InteractionField>>
  readonly required?: readonly string[]
  readonly additionalProperties: false
}
export interface InteractionDescriptor {
  readonly id: string
  readonly description: string
  readonly effect: 'read' | 'ui' | 'write'
  readonly inputSchema: InteractionInputSchema
}
export interface InteractionRequest {
  readonly id: string
  readonly revision: number
  readonly input: InteractionObject
  /**
   * Idempotency key of a write (1–128 of `A-Z a-z 0-9 _ - . :`). A write
   * retried with the same key and input is not run again once it completed:
   * the first result comes back. After `outcome_unknown` the retry runs, and
   * the handler gets the same key to hand its backend, which deduplicates.
   * The same key with another input is `invalid_input`.
   */
  readonly key?: string
}
export type InteractionResult =
  | { readonly ok: true; readonly value: InteractionValue }
  | { readonly ok: false; readonly code: 'unavailable' | 'stale' | 'denied' | 'invalid_input' | 'busy' | 'failed' | 'outcome_unknown' }
export interface InteractionSnapshot {
  readonly protocol?: '1.0'
  readonly content?: Readonly<Record<string, InteractionObject>>
  readonly instanceId: string
  readonly revision: number
  readonly page: string | null
  readonly actions: readonly InteractionDescriptor[]
}
export interface AppInteraction {
  subscribe?(listener: (revision: number) => void): () => void
  observe(): InteractionSnapshot
  invoke(request: InteractionRequest): Promise<InteractionResult>
}
