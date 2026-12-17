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
          setSlot(el instanceof HTMLElement ? el : null)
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
        return String(html(props as Readonly<Record<string, unknown>>, contextOf(new AbortController().signal)) ?? '')
      } catch (err) {
        console.error(`[pwfabric] block "${block.type}" html() failed:`, err)
        return ''
      }
    })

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
        {slot && children ? createPortal(children, slot) : null}
      </>
    )
  }
  if (mod.sizing !== undefined) Object.assign(MountBlock, { sizing: mod.sizing })
  Object.assign(MountBlock, { displayName: 'MountBlock' })
  return MountBlock
}
