/**
 * A `mount` block in the renderer (contracts `block-module.ts`).
 *
 * The renderer draws with React; a block need not. This adapter gives a
 * `mount` block one element of its own, calls `mount` once that element is on
 * the page, `update` when the placement's props change, and `unmount` (after
 * aborting `ctx.signal`) when it leaves. React never writes inside the
 * element after the first frame: the block owns it.
 *
 * @module @pwfabric/runtime/render/mount-adapter
 */
import { sameValue } from './same-value.js'
import * as React from 'react'
import { createPortal } from 'react-dom'
import type { BlockFirstFrame, BlockMount, BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import type { BlockComponent, BlockSizingDeclaration } from './types.js'
import { AppLocaleContext, useAppMessages } from './app-messages.js'
import { messageOf } from './messages.js'
import { isNamespacedEvent, warnLegacyEvent } from './event-names.js'
import { SurfaceEventContext } from '../blocks/surface-event-context.js'
import { SurfaceIdContext } from '../blocks/surface-id-context.js'
import { SurfacePerformContext } from './surface-perform-context.js'

/** The parts of a compiled block module a `mount` block is made of. */
export interface MountModule {
  readonly mount: BlockMount
  readonly html?: BlockFirstFrame
  readonly sizing?: BlockSizingDeclaration
}

/** True when a module is a `mount` block (and not a React one). */
export function isMountModule(mod: unknown): mod is MountModule {
  if (!mod || typeof mod !== 'object') return false
  const m = mod as Record<string, unknown>
  return typeof m['mount'] === 'function' && typeof m['Component'] !== 'function'
}

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

/** Where a `mount` container's `html()` puts its child blocks in the first frame. */
export const MOUNT_CHILDREN_TAG = 'pw-children'

/** An attribute value as React writes it, so the static paint finds what React wrote. */
function attr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** The marker nonce of the server render in progress (inlineMountChildrenOf); null otherwise. */
let renderNonce: string | null = null

function randomNonce(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Renders a page on the server and puts each `mount` container's children
 * into its first frame.
 *
 * React writes a block's `html()` as one string, so it cannot place the
 * block's children inside it. The server writes them beside the block between
 * two markers instead, and this moves them into the container's
 * `<pw-children>`. The markers and the place carry a nonce drawn for this
 * render only: nothing a page draws (a record's text, a block's own HTML, a
 * script's content) can forge or close one, so a match is exact and no tag
 * is counted. In the browser the page hydrates against the moved markup; the
 * live children replace the copy once the block calls `placeChildren`. A
 * container whose `html()` names no place keeps no children in the first frame.
 */
export function inlineMountChildrenOf(render: () => string): string {
  const nonce = randomNonce()
  renderNonce = nonce
  let html: string
  try {
    html = render()
  } finally {
    renderNonce = null
  }
  return inlineMountChildren(html, nonce)
}

/** The moving step of {@link inlineMountChildrenOf}, for the markers of one render's nonce. */
export function inlineMountChildren(html: string, nonce: string): string {
  const open = `<template data-pw-mount-children="${nonce}:`
  let out = html
  for (;;) {
    const start = out.indexOf(open)
    if (start === -1) break
    const idEnd = out.indexOf('"', start + open.length)
    const key = `${nonce}:${out.slice(start + open.length, idEnd)}`
    const contentStart = out.indexOf('>', idEnd) + 1
    const end = `<template data-pw-mount-end="${key}"></template>`
    const close = out.indexOf(end, contentStart)
    if (contentStart === 0 || close === -1) break
    // Drop the start marker's own closing tag: the content is everything up to the end marker.
    const opened = out.slice(contentStart, close)
    const content = opened.endsWith('</template>') ? opened.slice(0, -'</template>'.length) : opened
    out = out.slice(0, start) + out.slice(close + end.length)
    const place = `<${MOUNT_CHILDREN_TAG} data-pw-for="${key}"></${MOUNT_CHILDREN_TAG}>`
    const at = out.indexOf(place)
    if (at !== -1) out = out.slice(0, at) + `<${MOUNT_CHILDREN_TAG} data-pw-for="${key}">${content}</${MOUNT_CHILDREN_TAG}>` + out.slice(at + place.length)
  }
  // The places keep the plain block id, as the browser's own render names them.
  return out.split(`data-pw-for="${nonce}:`).join('data-pw-for="')
}

/** The child blocks drawn where the block placed them: all into one element, or each into its own. */
function portalsOf(children: React.ReactNode, slots: ReadonlyMap<number | 'all', HTMLElement>): React.ReactNode {
  const all = slots.get('all')
  if (all) return createPortal(children, all)
  const list = React.Children.toArray(children)
  return list.map((child, i) => {
    const el = slots.get(i)
    return el ? createPortal(child, el, `pw-child-${i}`) : null
  })
}

/** The renderer component that hosts one `mount` block. */
export function componentFromMount(mod: MountModule): BlockComponent {
  const { mount, html } = mod
  const MountBlock: BlockComponent = ({ block, props, context, children }) => {
    const messages = useAppMessages()
    // Where the block asked its child blocks to go (ctx.placeChildren): all of
    // them (key 'all') or child i alone (key i).
    const [slots, setSlots] = React.useState<ReadonlyMap<number | 'all', HTMLElement>>(() => new Map())
    const bus = React.useContext(SurfaceEventContext)
    const surfaceId = React.useContext(SurfaceIdContext)
    const locale = React.useContext(AppLocaleContext)
    const ref = React.useRef<HTMLDivElement>(null)
    // What the block's callbacks read: always the latest render's values.
    const perform = React.useContext(SurfacePerformContext)
    const latest = React.useRef({ props, context, messages, locale, bus, surfaceId, block, perform })
    latest.current = { props, context, messages, locale, bus, surfaceId, block, perform }

    const contextOf = React.useCallback(
      (signal: AbortSignal): BlockMountContext => ({
        blockId: block.id,
        blockType: block.type,
        ...(latest.current.locale !== undefined ? { locale: latest.current.locale } : {}),
        interactive: latest.current.context.interactionMode !== 'inert',
        word: (id, vars) => messageOf(latest.current.messages, id, undefined, vars, latest.current.locale),
        emit: (type, payload, options) => {
          if (!isNamespacedEvent(type)) {
            warnLegacyEvent(type, block.id)
            return
          }
          const part = options?.part
          const blockId = typeof part === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(part) ? `${block.id}-${part}` : block.id
          const { bus: liveBus, surfaceId: liveSurface, context: liveContext } = latest.current
          // Through the page's bus, where behaviors and form bindings listen
          // (it reaches the renderer's onEvent too); without one, onEvent.
          if (liveBus) liveBus.emit({ type, surfaceId: liveSurface, blockId, ...(payload !== undefined ? { payload: payload as NonNullable<unknown> } : {}), timestamp: Date.now() })
          else liveContext.onEvent?.({ type, blockId, ...(payload !== undefined ? { payload } : {}) })
        },
        // The page's dispatcher, awaited (5.0.1). Absent where there is none.
        ...(latest.current.perform
          ? { perform: (action: unknown) => (latest.current.perform ? latest.current.perform(action) : Promise.resolve({ ok: false as const, reason: 'refused' })) }
          : {}),
        signal,
        placeChildren: (el, index) => {
          if (signal.aborted) return
          const target = el instanceof HTMLElement ? el : null
          // The first frame's copy of the children (static paint) gives way to the live ones.
          if (target?.localName === MOUNT_CHILDREN_TAG) target.replaceChildren()
          const key: number | 'all' = typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : 'all'
          setSlots((prev) => {
            const next = new Map(prev)
            if (target) next.set(key, target)
            else next.delete(key)
            return next
          })
        },
        get children() {
          return (latest.current.block.children ?? []).map((c) => ({ id: c.id, type: c.type, ...(c.layout ? { layout: c.layout as unknown as Readonly<Record<string, unknown>> } : {}) }))
        },
        get style() {
          return (latest.current.block.style ?? {}) as Readonly<Record<string, unknown>>
        },
        get icons() {
          return latest.current.context.icons ?? {}
        },
        get viewport() {
          return latest.current.context.viewport
        },
      }),
      [block.id, block.type]
    )

    // The first frame, computed once: React must not rewrite the element's
    // content on a later render, or it would undo what the block drew. The
    // HTML is the block's own code, trusted as a React block's JSX is: a
    // pack the build operator does not trust never reaches this (the build
    // draws it from its view/1 data, or refuses it).
    const [first] = React.useState(() => {
      if (!html) return ''
      try {
        const frame = String(html(props as Readonly<Record<string, unknown>>, contextOf(new AbortController().signal)) ?? '')
        // Name the children's place with this placement, for the static paint (inlineMountChildren).
        const empty = `<${MOUNT_CHILDREN_TAG}></${MOUNT_CHILDREN_TAG}>`
        const key = renderNonce !== null ? `${renderNonce}:${attr(block.id)}` : attr(block.id)
        return frame.includes(empty) ? frame.replace(empty, `<${MOUNT_CHILDREN_TAG} data-pw-for="${key}"></${MOUNT_CHILDREN_TAG}>`) : frame
      } catch (err) {
        console.error(`[pwfabric] block "${block.type}" html() failed:`, err)
        return ''
      }
    })
    // On the server, inside inlineMountChildrenOf: the children go beside the
    // frame, between this render's markers, to be moved in.
    const nonce = typeof document === 'undefined' ? renderNonce : null

    const mounted = React.useRef<{ handle: MountedBlock | void; controller: AbortController } | null>(null)
    const start = React.useCallback(() => {
      const el = ref.current
      if (!el) return
      const controller = new AbortController()
      let handle: MountedBlock | void = undefined
      try {
        handle = mount(el, latest.current.props as Readonly<Record<string, unknown>>, contextOf(controller.signal))
      } catch (err) {
        console.error(`[pwfabric] block "${block.type}" mount() failed:`, err)
      }
      mounted.current = { handle, controller }
    }, [contextOf, block.type])
    const stop = React.useCallback(() => {
      const current = mounted.current
      mounted.current = null
      if (!current) return
      current.controller.abort()
      setSlots(new Map())
      try {
        current.handle?.unmount?.()
      } catch (err) {
        console.error(`[pwfabric] block "${block.type}" unmount() failed:`, err)
      }
    }, [block.type])

    useIsomorphicLayoutEffect(() => {
      start()
      return stop
    }, [start, stop])

    // A change of props after the first mount: update, or mount again.
    const firstProps = React.useRef(props)
    useIsomorphicLayoutEffect(() => {
      // By VALUE (5.3): a source asked again hands new objects with the same
      // data; a board redrew twice a second and a block with no update()
      // was mounted again, losing what was typed, its focus and its scroll.
      if (firstProps.current === props || sameValue(firstProps.current, props)) {
        firstProps.current = props
        return
      }
      firstProps.current = props
      const current = mounted.current
      if (!current) return
      if (typeof current.handle?.update === 'function') {
        try {
          current.handle.update(props as Readonly<Record<string, unknown>>, contextOf(current.controller.signal))
        } catch (err) {
          console.error(`[pwfabric] block "${block.type}" update() failed:`, err)
        }
      } else {
        stop()
        if (ref.current) ref.current.replaceChildren()
        start()
      }
    }, [props])

    // Child blocks are React's, drawn into the element the block named; the
    // rest of the block's element stays the block's.
    return (
      <>
        <div ref={ref} data-block-id={block.id} data-pw-mount="" dangerouslySetInnerHTML={{ __html: first }} />
        {nonce !== null && children && first.includes(`data-pw-for="${nonce}:`) ? (
          <>
            <template data-pw-mount-children={`${nonce}:${block.id}`}>{children}</template>
            <template data-pw-mount-end={`${nonce}:${block.id}`} />
          </>
        ) : null}
        {children ? portalsOf(children, slots) : null}
      </>
    )
  }
  if (mod.sizing !== undefined) Object.assign(MountBlock, { sizing: mod.sizing })
  Object.assign(MountBlock, { displayName: 'MountBlock' })
  return MountBlock
}
