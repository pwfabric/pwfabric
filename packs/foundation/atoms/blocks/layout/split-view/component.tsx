import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { cssId, safeRenderValue, PRESS_CSS } from '../../../lib/_shared-utils.js'
import { useShellSelection } from '../../../lib/hooks.js'
import { useAppMessage } from '@pwfabric/runtime'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

/**
 * The SPLIT body: a list that chooses and a detail that answers.
 *
 * The whole arrangement rests on one fact — which item is selected — and that
 * fact does not belong to this block. It lives in the runtime's shell selection
 * and is projected onto the URL (`?<selectionKey>=<itemId>`), so the third
 * message in a thread can be linked to, Back returns to the second, and any
 * other block on the surface can read the same key.
 *
 * TWO DETAIL MODES, and the difference is not decorative:
 *
 *   `document` — the detail is read top-down. It scrolls from the top, it may
 *                carry a footer, and children render after the body.
 *   `stream`   — the detail is a conversation. The newest entry is at the
 *                BOTTOM, so it opens scrolled to the bottom, the composer is
 *                the LAST child of the detail pane, and a page footer is a
 *                contradiction: nothing sits below "type here".
 */
interface SplitItem {
  readonly id: string
  readonly title: string
  readonly meta?: string | undefined
  readonly excerpt?: string | undefined
  /** Read top-down in `document` mode. */
  readonly body?: string | undefined
  /** Rendered bottom-anchored in `stream` mode. */
  readonly entries?: readonly { readonly from?: string | undefined; readonly text: string; readonly at?: string | undefined }[] | undefined
}

/**
 * WHICH FIELD IS WHICH. The list read only `id / title / meta / excerpt
 * / body`, so a list bound to real records (`headline`, `content`) drew empty
 * rows and an empty body. The `*Key` props name the record's own fields — a
 * dotted path reaches a nested one ("data.title") — like select's
 * labelKey/valueKey. Unset keys keep the old names, then a few common ones.
 */
export interface SplitViewProps {
  /** Items in the split shape, or any records read through the `*Key` props. */
  readonly items: readonly Readonly<Record<string, unknown>>[]
  readonly idKey?: string
  readonly titleKey?: string
  readonly metaKey?: string
  readonly excerptKey?: string
  readonly bodyKey?: string
  readonly entriesKey?: string
  /** Select the first item when nothing is selected. Unset: on, unless an `emptyLabel` is given. */
  readonly autoSelect?: boolean
  readonly detailMode: 'document' | 'stream'
  readonly listTitle?: string
  readonly listWidth: number
  /** URL query parameter carrying the selection. */
  readonly selectionKey: string
  /** Shown in the detail pane while nothing is selected — also when the address names an id that is not in the list. No default: English filler reached visitors. */
  readonly emptyLabel?: string
  /** `stream` mode only: the height of the thread side by side. A `document` detail is never a fixed box. */
  readonly height: string
  /** Heading level of the open record's title. Default `h2`: the PAGE owns its h1. */
  readonly titleLevel: 'h1' | 'h2' | 'h3'
}

// ============================================================
// DEFINITION
// ============================================================

export const split_viewDefinition: BlockDefinition = {
  type: 'split-view',
  name: 'SplitView',
  category: 'layout',
  icon: '◫',
  defaultProps: {
    items: [],
    detailMode: 'document',
    listWidth: 320,
    selectionKey: 'sec',
    height: '72vh',
  },
  defaultLayout: { span: { xs: 4, sm: 8, md: 8, lg: 12 } },
  canHaveChildren: true,
}

// ============================================================
// COMPONENT
// ============================================================

/** A field by name, or by a dotted path into nested objects ("data.title"). */
function pick(rec: Record<string, unknown>, key: string): unknown {
  if (key in rec) return rec[key]
  let cur: unknown = rec
  for (const part of key.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

const asText = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined

/** The first field that has a value: the named key, then the default names. */
function field(rec: Record<string, unknown>, key: unknown, fallbacks: readonly string[]): unknown {
  const keys = typeof key === 'string' && key ? [key] : fallbacks
  for (const k of keys) {
    const v = pick(rec, k)
    if (v !== undefined && v !== null && v !== '') return v
  }
  return undefined
}

/** Records in any shape → the split shape, through the `*Key` props. */
export function toSplitItems(raw: unknown, props: Record<string, unknown>): SplitItem[] {
  if (!Array.isArray(raw)) return []
  const out: SplitItem[] = []
  raw.forEach((r, i) => {
    if (!r || typeof r !== 'object') return
    const rec = r as Record<string, unknown>
    const id = asText(field(rec, props.idKey, ['id', '_id', 'slug', 'key'])) ?? String(i)
    const title = asText(field(rec, props.titleKey, ['title', 'name', 'label', 'baslik', 'ad'])) ?? ''
    const meta = asText(field(rec, props.metaKey, ['meta', 'subtitle']))
    const excerpt = asText(field(rec, props.excerptKey, ['excerpt', 'summary', 'description']))
    const body = asText(field(rec, props.bodyKey, ['body', 'content', 'text', 'icerik']))
    const rawEntries = field(rec, props.entriesKey, ['entries', 'messages'])
    const entries = Array.isArray(rawEntries)
      ? rawEntries
          .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
          .map((e) => ({
            from: asText(e.from ?? e.author ?? e.name),
            text: asText(e.text ?? e.body ?? e.content) ?? '',
            at: asText(e.at ?? e.createdAt ?? e.time),
          }))
      : undefined
    out.push({ id, title, meta, excerpt, body, entries })
  })
  return out
}

/** A body as paragraphs: split on blank lines; single breaks stay inside a paragraph. */
export function bodyParagraphs(body: unknown): string[] {
  const text = safeRenderValue(body, '').replace(/\r\n/g, '\n').trim()
  if (!text) return []
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
}

export const SplitViewBlock: BlockComponent = ({ props, children, block, context }) => {
  const items = toSplitItems(props.items, props as Record<string, unknown>)
  const listWord = useAppMessage('ui.splitView.list', '')
  const emptyLabel = safeRenderValue(props.emptyLabel)
  const autoSelect = typeof props.autoSelect === 'boolean' ? props.autoSelect : !emptyLabel
  const p = props as unknown as SplitViewProps
  const detailMode = p.detailMode
  const listWidth = p.listWidth
  // An empty key or height is no value: keep the defaults.
  const selectionKey = p.selectionKey || 'sec'
  const height = p.height || '72vh'
  const titleLevel = p.titleLevel
  const TitleTag = titleLevel
  const fixedHeight = detailMode === 'stream'
  const listTitleId = `${block.id}-list-title`
  const inert = context?.interactionMode === 'inert'

  // An inert host (editor/preview canvas) selects in memory only — the same
  // rule every other side-effecting block follows.
  // The block knows its rows, so it passes their ids: an address naming an id
  // that is not among them (a stale or mistyped link) selects NOTHING — the
  // detail shows `emptyLabel` and the page can say the record is not there —
  // instead of quietly opening the first row. Auto-selection is only for an
  // address that names nothing.
  const idList = items.map((i) => i.id).join(' ')
  const ids = React.useMemo(() => (idList ? idList.split(' ') : []), [idList])
  const [selectedId, select] = useShellSelection(selectionKey, {
    ...(autoSelect ? { fallback: items[0]?.id } : {}),
    ids,
    syncUrl: !inert,
  })
  const selected = selectedId === undefined ? undefined : items.find((i) => i.id === selectedId)

  /**
   * NARROW MEANS STACKED — and what is narrow is THIS BLOCK'S BOX, not the screen.
   *
   * Two panels side by side need the list width plus a readable detail
   * (280px: a detail title and one line of text without squeezing). Below that
   * the panels STACK: the list on top, the detail under it, the action area
   * (children) last, and the page scrolls them like any other band.
   *
   * The trigger is the box, not the viewport: this block may sit in a shell's
   * main slot, in a card or in a 360px column of a 1536px screen. A breakpoint
   * cannot see that; `ResizeObserver` can.
   *
   * WHY NOT "LIST PAGE, THEN DETAIL PAGE" (the earlier behaviour). The narrow
   * form used to show ONLY the list and reveal the detail after a tap. Measured
   * at 390px: with an empty list nothing could be
   * tapped, so the detail and the whole action area — the "add" button, the
   * app itself — were unreachable; the visitor saw an empty sidebar. Stacked,
   * every part is on the page whatever the list holds.
   */
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const detailRef = React.useRef<HTMLDivElement | null>(null)
  const [narrow, setNarrow] = React.useState(false)
  React.useEffect(() => {
    const node = rootRef.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const fits = (w: number): boolean => w >= listWidth + 280
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(!fits(entry.contentRect.width))
    })
    ro.observe(node)
    setNarrow(!fits(node.getBoundingClientRect().width))
    return () => ro.disconnect()
  }, [listWidth])

  const streamRef = React.useRef<HTMLDivElement | null>(null)
  // Bottom lock. A conversation that opens at the top shows the OLDEST message
  // first, which is the wrong end of every thread. Re-runs on selection change
  // because switching threads is the same event as opening one.
  React.useEffect(() => {
    if (detailMode !== 'stream') return
    const node = streamRef.current
    if (!node) return
    node.scrollTop = node.scrollHeight
  }, [detailMode, selected?.id, narrow])

  // Listbox keyboard: Up/Down move and select, Home/End jump to the ends.
  const onListKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (items.length === 0) return
    const at = Math.max(0, items.findIndex((i) => i.id === selected?.id))
    const to =
      e.key === 'ArrowDown' ? Math.min(items.length - 1, at + 1)
      : e.key === 'ArrowUp' ? Math.max(0, at - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
      : -1
    if (to < 0) return
    e.preventDefault()
    const next = items[to]
    if (!next) return
    select(next.id)
    const box = e.currentTarget
    const focusNext = (): void => {
      const el = [...box.querySelectorAll<HTMLElement>('[data-pw-split-option]')].find((n) => n.getAttribute('data-pw-split-option') === next.id)
      el?.focus()
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focusNext)
    else focusNext()
  }

  // Stacked, the detail is below the list: bring it into view, as the old
  // narrow form did by switching to it. A live page only — an inert canvas
  // must not scroll the editor. AFTER the chosen record is drawn: scrolled at
  // the tap, the detail still held the empty text, and the page stopped short
  // of the record that came in below it.
  const scrollPending = React.useRef(false)
  const [chosenTick, setChosenTick] = React.useState(0)
  const choose = (id: string): void => {
    select(id)
    if (narrow && !inert) {
      scrollPending.current = true
      setChosenTick((n) => n + 1)
    }
  }
  React.useEffect(() => {
    if (!scrollPending.current) return
    scrollPending.current = false
    const go = (): void => detailRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(go))
    else go()
  }, [selectedId, children, chosenTick])

  const border = '1px solid var(--pw-color-border, #e4e4e7)'

  const rootStyle: React.CSSProperties = {
    display: 'flex',
    flexDirection: narrow ? 'column' : 'row',
    alignItems: 'stretch',
    // A STREAM side by side keeps one fixed height (the thread scrolls, the
    // composer stays put). A DOCUMENT never does: a fixed box cut the endpoint
    // reference at the fold and, stacked, hid list rows behind an inner
    // scroller. It takes the height of what it holds and the page scrolls.
    height: narrow || !fixedHeight ? 'auto' : height,
    minHeight: 0,
    width: '100%',
    boxSizing: 'border-box',
    border,
    borderRadius: 'var(--pw-border-radius-lg)',
    overflow: 'hidden',
    backgroundColor: 'var(--pw-color-card, #ffffff)',
    ...block.style,
    ...(narrow || !fixedHeight ? { height: 'auto' } : {}),
  }

  const listStyle: React.CSSProperties = narrow
    ? {
        flex: '0 0 auto',
        width: '100%',
        boxSizing: 'border-box',
        borderBottom: border,
        // Every row is on the page: an inner 45vh scroller hid list rows on a
        // phone. The page scrolls; choosing a row brings the detail into view.
        padding: 8,
      }
    : {
        flex: `0 0 ${listWidth}px`,
        maxWidth: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
        borderRight: border,
        ...(fixedHeight ? { overflowY: 'auto' as const } : {}),
        padding: 8,
      }

  /**
   * THE DETAIL SCROLLS AS ONE, in `document` mode. Measured: the body scrolled on its own and the children sat
   * below it with `flex-shrink: 0` in an `overflow: hidden` root — 2713px of
   * content in a 619px box, everything past the first screen unreachable. A
   * document is read top-down, header, body and action area together, so the
   * pane itself is the scroller. `stream` keeps its own contract: the thread
   * scrolls, the composer stays pinned at the bottom.
   */
  const detailStyle: React.CSSProperties = {
    flex: narrow ? '0 0 auto' : '1 1 0',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
  }

  const bodyScrolls = detailMode === 'stream'
  const bodyStyle: React.CSSProperties = {
    flex: narrow || !bodyScrolls ? '0 0 auto' : '1 1 auto',
    minHeight: 0,
    ...(bodyScrolls ? { overflowY: 'auto', ...(narrow ? { maxHeight: '60vh' } : {}) } : {}),
    padding: '16px 20px',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    // A stream fills from the bottom: with few entries they sit at the bottom
    // edge where the newest one belongs, instead of floating at the top of an
    // empty pane.
    ...(detailMode === 'stream' ? { justifyContent: 'flex-end' } : {}),
  }

  // Stacked, an empty list is not drawn at all: an empty band with a title is
  // exactly the "empty sidebar" the visitor saw instead of the app.
  const showList = !narrow || items.length > 0

  /**
   * STACKED FROM THE FIRST FRAME. `narrow` is measured after mount, so a page
   * painted before the script runs (a pre-rendered page, the first frame) drew
   * the two panels side by side at 390px and then stacked them: the whole
   * thread jumped (CLS 0.39 on a phone). The same rule is written as a
   * container query on a wrapper around the block, so the box is stacked from
   * its first paint; `narrow` then agrees with it and drives the behaviour
   * (scrolling the detail into view, dropping an empty list).
   */
  const sel = `[data-pw-split-root="${cssId(block.id)}"]`
  const stackCss =
    `@container (max-width: ${(Number(listWidth) || 320) + 279.98}px) {` +
    `${sel}{flex-direction:column!important;height:auto!important}` +
    `${sel}>[data-pw-split-list]{flex:0 0 auto!important;width:100%!important;max-width:none!important;border-right:0!important;border-bottom:${border}!important;overflow-y:visible!important}` +
    `${sel}>[data-pw-split-list][data-pw-split-empty]{display:none!important}` +
    `${sel}>[data-pw-split-detail]{flex:0 0 auto!important}` +
    `${sel} [data-pw-split-body]{flex:0 0 auto!important${bodyScrolls ? ';max-height:60vh!important' : ''}}` +
    `${sel} [data-pw-split-note]{margin:16px 20px!important}` +
    `${sel} [data-pw-split-actions]{max-height:none!important;overflow-y:visible!important}` +
    `}`

  return (
    <div data-pw-split-box="" style={{ containerType: 'inline-size', width: '100%', minWidth: 0 }}>
    <style>{PRESS_CSS + stackCss}</style>
    <div
      ref={rootRef}
      id={block.id}
      data-block-id={block.id}
      data-block-type="split-view"
      data-pw-split={narrow ? 'stack' : 'both'}
      data-pw-split-root={block.id}
      style={rootStyle}
    >
      {showList ? (
        <div style={listStyle} data-pw-split-list="" data-pw-split-empty={items.length === 0 ? '' : undefined}>
          {/* The list title is a LABEL, not a heading, and it sits OUTSIDE the
              listbox: an h2 here came before the page's h1 and was a child
              that role=listbox does not allow. */}
          {props.listTitle ? (
            <p
              id={listTitleId}
              style={{
                margin: '4px 8px 8px',
                fontSize: 'var(--pw-font-size-xs, 12px)',
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '.04em',
                color: 'var(--pw-color-text-muted, #71717a)',
              }}
            >
              {safeRenderValue(props.listTitle)}
            </p>
          ) : null}
          <div
            role="listbox"
            {...(props.listTitle ? { 'aria-labelledby': listTitleId } : { 'aria-label': listWord || undefined })}
            onKeyDown={onListKey}
          >
          {items.map((item, index) => {
            const active = selected?.id === item.id
            // Roving tabindex: one stop in the Tab order, the arrows move.
            const tabStop = selected ? active : index === 0
            return (
              <button data-pw-press=""
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                tabIndex={tabStop ? 0 : -1}
                data-pw-split-option={item.id}
                onClick={() => choose(item.id)}
                style={{
                  minHeight: 44,
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  border: 'none',
                  cursor: 'pointer',
                  borderRadius: 'var(--pw-border-radius)',
                  padding: '10px 12px',
                  marginBottom: 2,
                  backgroundColor: active ? 'var(--pw-color-card, #fafafa)' : 'transparent',
                  color: 'var(--pw-color-text, #09090b)',
                  borderLeft: active
                    ? '3px solid var(--pw-color-primary, #18181b)'
                    : '3px solid transparent',
                }}
              >
                <span
                  style={{
                    display: 'block',
                    fontWeight: active ? 600 : 500,
                    fontSize: 'var(--pw-font-size-sm, 14px)',
                  }}
                >
                  {safeRenderValue(item.title)}
                </span>
                {item.meta ? (
                  <span
                    style={{
                      display: 'block',
                      fontSize: 'var(--pw-font-size-xs, 12px)',
                      color: 'var(--pw-color-text-muted, #71717a)',
                    }}
                  >
                    {safeRenderValue(item.meta)}
                  </span>
                ) : null}
                {item.excerpt ? (
                  <span
                    style={{
                      display: 'block',
                      marginTop: 2,
                      fontSize: 'var(--pw-font-size-xs, 12px)',
                      color: 'var(--pw-color-text-muted, #71717a)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {safeRenderValue(item.excerpt)}
                  </span>
                ) : null}
              </button>
            )
          })}
          </div>
        </div>
      ) : null}

      <div ref={detailRef} style={detailStyle} data-pw-split-detail="">
        {selected ? (
          <>
            <header
              style={{
                padding: '14px 20px',
                borderBottom: border,
                flexShrink: 0,
              }}
            >
              {/* The split view IS its page (the split-doc / split-stream shells):
                  the open record's title is the page's one h1. */}
              <TitleTag
                style={{
                  margin: 0,
                  // The theme's size for this level: an h1 smaller than the
                  // page's h2s read upside down.
                  fontSize: `var(--pw-font-size-${titleLevel}, var(--pw-font-size-xl, 20px))`,
                  fontFamily: 'var(--pw-font-family-heading, inherit)',
                  fontWeight: 'var(--pw-font-weight-heading, 700)' as React.CSSProperties['fontWeight'],
                  lineHeight: 1.3,
                }}
              >
                {safeRenderValue(selected.title)}
              </TitleTag>
              {selected.meta ? (
                <p
                  style={{
                    margin: '2px 0 0',
                    fontSize: 'var(--pw-font-size-xs, 12px)',
                    color: 'var(--pw-color-text-muted, #71717a)',
                  }}
                >
                  {safeRenderValue(selected.meta)}
                </p>
              ) : null}
            </header>
            <div ref={streamRef} style={bodyStyle} data-pw-split-body="">
              {detailMode === 'stream' && selected.entries?.length ? (
                selected.entries.map((entry, i) => (
                  <div
                    key={i}
                    style={{
                      alignSelf: 'flex-start',
                      maxWidth: '78%',
                      backgroundColor: 'var(--pw-color-card, #fafafa)',
                      borderRadius: 'var(--pw-border-radius-xl)',
                      padding: '8px 12px',
                    }}
                  >
                    {entry.from ? (
                      <span
                        style={{
                          display: 'block',
                          fontSize: 'var(--pw-font-size-xs, 12px)',
                          fontWeight: 600,
                          // INK, not the fill colour.
                          color: 'var(--pw-color-primary-ink, var(--pw-color-primary, #18181b))',
                        }}
                      >
                        {safeRenderValue(entry.from)}
                      </span>
                    ) : null}
                    <span style={{ fontSize: 'var(--pw-font-size-sm, 14px)' }}>
                      {safeRenderValue(entry.text)}
                    </span>
                    {entry.at ? (
                      <span
                        style={{
                          display: 'block',
                          marginTop: 2,
                          fontSize: 'var(--pw-font-size-xs, 12px)',
                          color: 'var(--pw-color-text-muted, #71717a)',
                        }}
                      >
                        {safeRenderValue(entry.at)}
                      </span>
                    ) : null}
                  </div>
                ))
              ) : (
                // Line breaks are kept: a blank line starts a paragraph, a
                // single break stays a break (it was one run-on line).
                bodyParagraphs(selected.body).map((para, i) => (
                  <p
                    key={i}
                    style={{ margin: 0, fontSize: 'var(--pw-font-size-base, 16px)', lineHeight: 1.6, whiteSpace: 'pre-line', maxWidth: '72ch' }}
                  >
                    {para}
                  </p>
                ))
              )}
            </div>
          </>
        ) : emptyLabel ? (
          <p
            data-pw-split-note=""
            style={{
              margin: narrow ? '16px 20px' : 'auto',
              color: 'var(--pw-color-text-muted, #71717a)',
            }}
          >
            {emptyLabel}
          </p>
        ) : null}
        {/* Children are the ACTION area and they are the LAST child on purpose:
            in `stream` mode this is the composer, and a composer with anything
            below it is not a composer. In `stream` mode side by side the thread
            keeps the pane: the action area may take at most half of it and
            scrolls inside itself beyond that, so it can never be clipped. */}
        {children ? (
          <div
            data-pw-split-actions=""
            style={{
              flexShrink: 0,
              borderTop: border,
              padding: '12px 20px',
              ...(!narrow && detailMode === 'stream' ? { maxHeight: '50%', overflowY: 'auto' } : {}),
            }}
          >
            {children}
          </div>
        ) : null}
      </div>
    </div>
    </div>
  )
}
