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
import * as React from 'react'
import { createPortal } from 'react-dom'
import type { BlockFirstFrame, BlockMount, BlockMountContext, MountedBlock } from '@pwfabric/contracts'
import type { BlockComponent, BlockSizingDeclaration } from './types.js'
import { AppLocaleContext, useAppMessages } from './app-messages.js'
import { messageOf } from './messages.js'
import { isNamespacedEvent, warnLegacyEvent } from './event-names.js'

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

/**
 * The first frame of a page with `mount` containers, children in place.
 *
 * On the server a `mount` container cannot hand React its own markup with
 * the children inside it: React writes the block's `html()` as one string. So
 * the server writes the children beside it in a `<template data-pw-mount-children>`,
 * and this moves each template's content into the container's
 * `<pw-children data-pw-for>` (outermost first, so nested containers work),
 * removing the template. In the browser the page hydrates against the moved
 * markup: the container's element is the block's (React does not compare
 * it), and its children are drawn live once the block calls `placeChildren`.
 * A container whose `html()` names no place keeps no children in the first frame.
 */
export function inlineMountChildren(html: string): string {
  const OPEN = '<template data-pw-mount-children="'
  let out = html
  for (let guard = 0; guard < 10_000; guard++) {
    const start = out.indexOf(OPEN)
    if (start === -1) return out
    const idEnd = out.indexOf('"', start + OPEN.length)
    const id = out.slice(start + OPEN.length, idEnd)
    const contentStart = out.indexOf('>', idEnd) + 1
    // The matching </template>: templates may nest (a container in a container).
    let depth = 1
    let at = contentStart
    let contentEnd = -1
    while (depth > 0) {
      const nextOpen = out.indexOf('<template', at)
      const nextClose = out.indexOf('</template>', at)
      if (nextClose === -1) return out
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++
        at = nextOpen + 9
      } else {
        depth--
        at = nextClose + 11
        if (depth === 0) contentEnd = nextClose
      }
    }
    const content = out.slice(contentStart, contentEnd)
    out = out.slice(0, start) + out.slice(contentEnd + 11)
    const place = `<${MOUNT_CHILDREN_TAG} data-pw-for="${id}"></${MOUNT_CHILDREN_TAG}>`
    const i = out.indexOf(place)
    if (i !== -1) out = out.slice(0, i) + `<${MOUNT_CHILDREN_TAG} data-pw-for="${id}">` + content + out.slice(i + place.length - `</${MOUNT_CHILDREN_TAG}>`.length)
  }
  return out
}

/** The renderer component that hosts one `mount` block. */
export function componentFromMount(mod: MountModule): BlockComponent {
  const { mount, html } = mod
  const MountBlock: BlockComponent = ({ block, props, context, children }) => {
    const messages = useAppMessages()
    // Where the block asked its child blocks to go (ctx.placeChildren).
    const [slot, setSlot] = React.useState<HTMLElement | null>(null)
    const locale = React.useContext(AppLocaleContext)
    const ref = React.useRef<HTMLDivElement>(null)
    // What the block's callbacks read: always the latest render's values.
    const latest = React.useRef({ props, context, messages, locale })
    latest.current = { props, context, messages, locale }

    const contextOf = React.useCallback(
      (signal: AbortSignal): BlockMountContext => ({
        blockId: block.id,
        blockType: block.type,
        ...(latest.current.locale !== undefined ? { locale: latest.current.locale } : {}),
        interactive: latest.current.context.interactionMode !== 'inert',
        word: (id, vars) => messageOf(latest.current.messages, id, undefined, vars, latest.current.locale),
        emit: (type, payload) => {
          if (!isNamespacedEvent(type)) {
            warnLegacyEvent(type, block.id)
            return
          }
          latest.current.context.onEvent?.({ type, blockId: block.id, ...(payload !== undefined ? { payload } : {}) })
        },
        signal,
        placeChildren: (el) => {
          if (signal.aborted) return
          const target = el instanceof HTMLElement ? el : null
          // The first frame's copy of the children (static paint) gives way to the live ones.
          if (target?.localName === MOUNT_CHILDREN_TAG) target.replaceChildren()
          setSlot(target)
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
        return frame.includes(empty) ? frame.replace(empty, `<${MOUNT_CHILDREN_TAG} data-pw-for="${attr(block.id)}"></${MOUNT_CHILDREN_TAG}>`) : frame
      } catch (err) {
        console.error(`[pwfabric] block "${block.type}" html() failed:`, err)
        return ''
      }
    })
    // On the server: the children go beside the frame, for inlineMountChildren to move in.
    const onServer = typeof document === 'undefined'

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
      setSlot(null)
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
      if (firstProps.current === props) return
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
        {onServer && children && first.includes(`data-pw-for=`) ? <template data-pw-mount-children={block.id}>{children}</template> : null}
        {slot && children ? createPortal(children, slot) : null}
      </>
    )
  }
  if (mod.sizing !== undefined) Object.assign(MountBlock, { sizing: mod.sizing })
  Object.assign(MountBlock, { displayName: 'MountBlock' })
  return MountBlock
}
