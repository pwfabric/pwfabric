/**
 * The framework-neutral block module (PWFabric 5.0).
 *
 * A block module exports EITHER a React component (`Component`, or a default
 * export in source that the compiler names `Component`) OR a `mount`
 * function that draws into a DOM element it is handed. A `mount` block needs
 * no React: it may draw with the DOM, with Lit, with any library the compiler
 * lets it import. The engine places the element, keeps it, and tells the
 * block when its props change and when it leaves the page.
 *
 *   export function mount(el, props, ctx) {
 *     el.textContent = ctx.word('ui.greeting')
 *     return { update(next) { … }, unmount() { … } }
 *   }
 *
 * Optional companions, all named exports of the same module:
 * - `html(props, ctx)`: the block's first frame as HTML, drawn by the static
 *   first paint and kept until `mount` runs on the same element (which may
 *   take it over or replace it).
 * - `sizing`: as a React block's static (`'intrinsic' | 'fill'`, or a function
 *   of the props).
 *
 * A `mount` block that takes child blocks (`definition.canHaveChildren`)
 * says where they go with `ctx.placeChildren(el)` (all of them) or
 * `ctx.placeChildren(el, i)` (child `i` alone): the engine draws them into
 * that element and keeps them there. The block's own element is
 * `display: contents`: it draws its own root inside it. The static first paint draws a
 * `mount` block's own `html()` only, not its children.
 *
 * @module @pwfabric/contracts/fabric/block-module
 */

/** An event name: `<namespace>:<name>`, e.g. `block:click`. */
export type BlockEventName = `${string}:${string}`

/** What the engine hands a mounted block besides its props. */
export interface BlockMountContext {
  /** The placement's id (`data-block-id` of `el`). */
  readonly blockId: string
  /** The block type as placed. */
  readonly blockType: string
  /** The app's locale for this page (BCP 47), when it has one. */
  readonly locale?: string
  /**
   * `false` in an editor or preview that draws the page inert: the block
   * must not navigate, write data or run side effects then.
   */
  readonly interactive: boolean
  /** The app's word for a `ui.*` message id, `{placeholders}` filled from `vars`; `''` when the app sets none. */
  word(id: string, vars?: Readonly<Record<string, string | number>>): string
  /**
   * Sends an event under a 5.0 name through the page's event bus (where
   * behaviors and form bindings listen). A payload that carries `action` (one
   * surface action) runs it, as a React block's `context.onEvent` does.
   * `options.part` names a part of the block: the event's block id is then
   * `<blockId>-<part>` (a form's secondary button).
   */
  emit(type: BlockEventName, payload?: unknown, options?: { readonly part?: string }): void
  /**
   * Runs one surface action on the page, as `emit` with `payload.action`
   * would but without an event (no behavior listens), and resolves when it
   * has finished (5.0.1). It runs as written, as a payload action does: no
   * expression in it is resolved, so a value put into it is never read as one. A `write` resolves to its outcome: `{ ok: true,
   * record }` with the record the write returned and its id, or `{ ok: false,
   * reason, fields, detail }`; any other action to `{ ok: true }` once it ran.
   * A value that is no surface action, or a page drawn inert, resolves to
   * `{ ok: false, reason: 'refused' }`. Absent where the page has no
   * dispatcher (the static first paint).
   */
  perform?(action: unknown): Promise<BlockActionOutcome>
  /** Aborted when the block leaves the page: listeners, timers and requests should follow it. */
  readonly signal: AbortSignal
  /**
   * Where the engine draws the block's child blocks: an element inside `el`
   * that the block keeps on the page (its library must not replace it or
   * rewrite its content). `null` takes them out. A leaf never calls it.
   */
  placeChildren(el: BlockHostElement | null, index?: number): void
  /**
   * The placement's child blocks as placed (id, type, layout), in order, for
   * a container that lays them out itself (a grid's spans, a tab per child).
   * `placeChildren(el, i)` puts child `i` alone into `el`.
   */
  readonly children: readonly { readonly id: string; readonly type: string; readonly layout?: Readonly<Record<string, unknown>> }[]
  /** The placement's own style (`block.style`), for the block to apply where it draws. */
  readonly style: Readonly<Record<string, unknown>>
  /** The app's own icons (name → SVG path data), as React blocks get them. */
  readonly icons: Readonly<Record<string, readonly string[]>>
  /** The current breakpoint (`xs`…`xl`); undefined when the renderer does not know it. */
  readonly viewport: string | undefined
}

/**
 * How an action a block ran with `ctx.perform` ended. `record` is a write's
 * record as the source returned it, with its `id`. `reason` is a write's
 * failure code (`validation`, `conflict`, `unauthenticated`, `forbidden`,
 * `server`, `network` or `error`, as a write's `statusKeys.reason` reads it)
 * or `refused`; `fields` the refused
 * fields, `detail` the server's word.
 */
export type BlockActionOutcome =
  | { readonly ok: true; readonly record?: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly reason: string; readonly fields?: readonly string[]; readonly detail?: string }

/** What `mount` may return: how the engine reaches the block afterwards. */
export interface MountedBlock {
  /** The props changed (same placement). Absent: the engine unmounts and mounts again. */
  update?(props: Readonly<Record<string, unknown>>, ctx: BlockMountContext): void
  /** The block leaves the page. `ctx.signal` is aborted before it is called. */
  unmount?(): void
}

/**
 * The element a block draws into: `HTMLElement` where the DOM types are in
 * scope (a block's own build), an opaque object where they are not (this
 * package has no DOM).
 */
export type BlockHostElement = typeof globalThis extends { HTMLElement: { prototype: infer T } } ? T : object

/** A block's `mount` export. */
export type BlockMount = (
  el: BlockHostElement,
  props: Readonly<Record<string, unknown>>,
  ctx: BlockMountContext
) => MountedBlock | void

/** A `mount` block's optional first frame. Runs without a DOM (on the build machine too): plain string work only. */
export type BlockFirstFrame = (props: Readonly<Record<string, unknown>>, ctx: BlockMountContext) => string
