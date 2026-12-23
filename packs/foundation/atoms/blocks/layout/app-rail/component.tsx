import * as React from 'react'
import type { BlockDefinition } from '@pwfabric/core'
import type { BlockComponent } from '../../../lib/component-types.js'
import { safeRenderValue, safeHref, ICON_PATHS, iconOf, type AppIcons, listOf, PRESS_CSS, BOTTOM_BAR_SCROLL_CSS, SKIP_LINK_CSS, skipTargetOf, textOf, BAR_SLOT_FIT, barLabelStyle, turkishSoftHyphens } from '../../../lib/_shared-utils.js'
import {
  AccountAvatar,
  AccountControl,
  placeAccountInBar,
  firstWord,
  readAccount,
  routeState,
  sameRoute,
  useBottomBarHeightVar,
  type AccountInfo,
} from '../../../lib/_shared-account-menu.js'
import { createSkipLink, messageOf, useAppMessages } from '@pwfabric/runtime'

// ============================================================
// PROPS — declared in manifest.json, applied by the runtime
// ============================================================

/**
 * The narrow, always-present left rail — the chrome an application wears when
 * navigation is a permanent fixture rather than a page element.
 *
 * It is deliberately NOT `tree-view`. A tree browses a hierarchy and expands;
 * a rail switches between a small fixed set of top-level areas and never grows
 * a second level. Using a tree as a rail is what produced the measured defect
 * this block replaces: a rail declared in the shell, handed a title and no
 * nodes, rendering as an empty column on every page.
 */
export interface AppRailItem {
  readonly label: string
  readonly href?: string
  readonly icon?: string
  /** `prefix`: also marks the section on every page below href. Default exact. */
  readonly match?: 'exact' | 'prefix'
}

export interface AppRailProps {
  readonly items: readonly AppRailItem[]
  /** Pinned to the bottom of the rail — account, settings, help. */
  readonly footerItems: readonly AppRailItem[]
  readonly activeHref?: string
  /** The rail's width in px; a longer word in a label makes it wider, never splits. */
  readonly width: number
  readonly showLabels: boolean
  /** The nav landmark's name. Unset: "Application navigation". */
  readonly ariaLabel?: string
  /**
   * The visitor of a published app, injected by the runner: an avatar button
   * at the rail's bottom, or a "Sign in" target. Read through `readAccount`.
   */
  readonly account?: AccountInfo
  /**
   * The id of the page's main content (its main landmark). A "Skip to content"
   * link becomes the rail's first keyboard stop, hidden until focused — set it
   * when the rail is the first bar of the frame (no navbar before it).
   */
  readonly skipTo?: string
  /** The skip link's word. Unset: the app's ui.skipToContent. */
  readonly skipLinkLabel?: string
}

// ============================================================
// DEFINITION
// ============================================================

export const app_railDefinition: BlockDefinition = {
  type: 'app-rail',
  name: 'AppRail',
  category: 'layout',
  icon: '▏',
  defaultProps: {
    items: [],
    footerItems: [],
    width: 88,
    showLabels: true,
  },
  defaultLayout: { span: { xs: 4, sm: 2, md: 2, lg: 2 } },
  canHaveChildren: false,
}

// ============================================================
// COMPONENT
// ============================================================

/**
 * `ICON_PATHS` is keyed by `string`, so every lookup is `readonly string[] |
 * undefined` — chaining to another key of the same table (`ICON_PATHS.circle`)
 * proved nothing, because that read is equally indefinite. The last resort is
 * a named value: the same geometry the generated `circle` entry carries, so a
 * name that is absent from the table still renders a glyph rather than
 * throwing on `.join`.
 */
const FALLBACK_ICON_PATHS: readonly string[] = ['<circle cx="12" cy="12" r="10"/>']

function RailIcon({ name, icons }: { name: string; icons?: AppIcons | undefined }): React.ReactElement {
  const paths = iconOf(name, icons) ?? ICON_PATHS.circle ?? FALLBACK_ICON_PATHS
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: paths.join('') }}
    />
  )
}

function RailItem({
  item,
  icons,
  state,
  showLabels,
}: {
  item: AppRailProps['items'][number]
  /** The app's own icons (`context.icons`), read before the set. */
  icons: AppIcons | undefined
  /** `page`: the page in view (aria-current); `section`: a `match: "prefix"` item above it (a lighter mark). */
  state: 'page' | 'section' | null
  showLabels: boolean
}): React.ReactElement {
  const active = state === 'page'
  const href = safeHref(item.href)
  const style: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    padding: '10px 4px',
    borderRadius: 'var(--pw-border-radius-lg)',
    textDecoration: 'none',
    fontSize: 'var(--pw-font-size-xs, 12px)',
    lineHeight: 1.2,
    textAlign: 'center',
    // The label is text ink, never the brand: --pw-color-primary as text can
    // fall to about 2:1 on a mid-lightness brand, and the brand ink is no
    // brighter than the muted labels in a dark theme. The icon takes the brand
    // ink; the active background is a tint of the brand.
    color: state !== null ? 'var(--pw-color-text, #18181b)' : 'var(--pw-color-text-muted, #71717a)',
    backgroundColor: active
      ? 'color-mix(in srgb, var(--pw-color-primary, #18181b) 12%, var(--pw-color-card, #ffffff))'
      : state === 'section'
        ? 'color-mix(in srgb, var(--pw-color-primary, #18181b) 6%, var(--pw-color-card, #ffffff))'
        : 'transparent',
    fontWeight: active ? 600 : state === 'section' ? 500 : 400,
  }
  const body = (
    <>
      {item.icon ? (
        <span style={{ display: 'inline-flex', color: state !== null ? 'var(--pw-color-primary-ink, #18181b)' : 'inherit' }}>
          <RailIcon name={item.icon} icons={icons} />
        </span>
      ) : null}
      {showLabels ? (
        // The label wraps between its words, never clips (RAIL_LABEL_CSS).
        <span data-pw-rail-label={safeRenderValue(item.label)}>{safeRenderValue(item.label)}</span>
      ) : null}
    </>
  )
  return href ? (
    <a
      href={href}
      // Hover tints the item in its own ink (PRESS_CSS, inside hover: hover).
      data-pw-press=""
      style={style}
      aria-current={active ? 'page' : undefined}
      data-pw-current={state ?? undefined}
      // With labels hidden the icon is the only affordance, so the accessible
      // name has to come from somewhere — the label still exists, it just moves
      // from the DOM to the attribute.
      aria-label={showLabels ? undefined : safeRenderValue(item.label)}
      title={showLabels ? undefined : safeRenderValue(item.label)}
    >
      {body}
    </a>
  ) : (
    <span style={style}>
      {body}
      {/* No href and no visible label: the icon alone names nothing.
          The label stays in the DOM for assistive technology only. */}
      {showLabels ? null : <span style={VISUALLY_HIDDEN}>{safeRenderValue(item.label)}</span>}
    </span>
  )
}

/**
 * THE CURRENT DESTINATION STANDS OUT IN BOTH MODES. Its label is the full text
 * ink and heavier; its icon is the brand ink on a pill of the brand's tint. A
 * label in the brand ink was no brighter than the muted labels beside it in a
 * dark theme (base dark: 7.53:1 against 7.54:1), so the current one looked
 * dimmer. The pill's padding is the same on every item, so nothing moves.
 */
export function barIndicatorStyle(state: 'page' | 'section' | null): React.CSSProperties {
  return {
    display: 'inline-flex',
    padding: '2px 14px',
    borderRadius: 'var(--pw-border-radius-full, 9999px)',
    color: state !== null ? 'var(--pw-color-primary-ink, var(--pw-color-primary, #18181b))' : 'inherit',
    backgroundColor:
      state === 'page'
        ? 'color-mix(in srgb, var(--pw-color-primary, #18181b) 18%, transparent)'
        : state === 'section'
          ? 'color-mix(in srgb, var(--pw-color-primary, #18181b) 8%, transparent)'
          : 'transparent',
  }
}

/**
 * A LABEL IS NEVER SPLIT INSIDE A WORD. The rail is at least as wide as its
 * longest word (min-content), in the theme's own font and at the visitor's own
 * text size, so `break-word` (which does not lower min-content, as `anywhere`
 * does) and no hyphenation. Past 12em a word does break, so one endless word
 * cannot take the page's room. The ::after holds the width of the label at the
 * weight of the page in view: the rail is as wide on every page.
 */
const RAIL_LABEL_CSS =
  '[data-pw-rail-label] { box-sizing: border-box; width: 100%; max-width: 12em; overflow-wrap: break-word; hyphens: manual; }' +
  ' [data-pw-rail-label]::after { content: attr(data-pw-rail-label); display: block; height: 0; overflow: hidden; visibility: hidden; font-weight: 600; }'

const VISUALLY_HIDDEN: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

/**
 * Two shapes, one block. On the `xs` viewport the rail does not thin — it
 * TURNS INTO a bottom bar: the first five destinations (rail items first, then
 * footer items) become icon + label targets pinned to the viewport bottom, the
 * rest are hidden. Measured across the mobile gallery: every
 * composite/rail shell kept a 76px rail on a 390px screen while its knowledge
 * promised a bottom bar. The shell patterns stay unchanged; the block keeps
 * the promise itself.
 */
/**
 * BOTH SHAPES ARE IN THE MARKUP, A MEDIA QUERY PICKS ONE. The static first
 * frame is drawn without the visitor's viewport (always at `xs`), so a shape
 * chosen from `context.viewport` painted the bottom bar at every width and
 * swapped to the side rail after hydration: a layout shift at desktop widths
 * and a "drawn again" finding in `pwf check --hydration`. `xs` is below 640px
 * (the `sm` breakpoint); the hidden shape is `display: none`, so it is out of
 * the accessibility tree and the tab order.
 */
const SHAPE_CSS =
  '@media (max-width: 639.98px) { [data-pw-shape="side-rail"] { display: none !important; } }' +
  '@media (min-width: 640px) { [data-pw-shape="bottom-bar"] { display: none !important; } }'

/**
 * How many targets share the phone bar evenly: six fit a 360px phone at 60px
 * each (above the 44px touch target). A sixth was drawn at a 72px step in a
 * scrolling bar and cut off at the screen edge; more than six still scroll.
 */
const XS_MAX_TARGETS = 6
const BAR_HEIGHT = 60

function AppRailAsBottomBar({
  items,
  activeHref,
  appRoot,
  ariaLabel,
  account,
  inert,
  block,
  icons,
  locale,
}: {
  /** The app's locale: a Turkish label carries its syllable breaks. */
  locale: string | undefined
  /** The app's own icons (`context.icons`), read before the set. */
  icons: AppIcons | undefined
  items: AppRailProps['items']
  activeHref: string | undefined
  /** The app's root ("/shop/" under a base path): never a prefix of every page. */
  appRoot: string | undefined
  ariaLabel: string
  account: AccountInfo | undefined
  inert: boolean
  block: { id: string; style?: React.CSSProperties }
}): React.ReactElement {
  // MORE THAN THE BAR HOLDS: every item stays, and the bar scrolls sideways.
  // A sixth item (a fifth beside the account) was dropped on a phone without
  // a word, and its page could not be reached there.
  const overflow = (items?.length ?? 0) + (account ? 1 : 0) > XS_MAX_TARGETS
  const { items: shown, accountLabel } = placeAccountInBar(items, account, overflow ? Number.MAX_SAFE_INTEGER : XS_MAX_TARGETS)
  // Both shapes are always in the markup (the first frame is drawn without a
  // viewport); the bar's height is published only while its wrapper is shown.
  const wrapRef = React.useRef<HTMLDivElement>(null)
  const barRef = React.useRef<HTMLElement>(null)
  useBottomBarHeightVar(BAR_HEIGHT, true, wrapRef, barRef)
  const barStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'stretch',
    justifyContent: 'space-around',
    // The least: labels that need more lines (200% text) make the bar taller.
    minHeight: BAR_HEIGHT,
    boxSizing: 'border-box',
    ...(overflow ? { justifyContent: 'flex-start', overflowX: 'auto' as const, overflowY: 'hidden' as const, scrollbarWidth: 'thin' as const } : {}),
    backgroundColor: 'var(--pw-color-card, #ffffff)',
    borderTop: '1px solid var(--pw-color-border, #e4e4e7)',
    position: 'fixed',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 'var(--pw-z-sticky, 150)' as unknown as number,
  }
  const itemStyle = (state: 'page' | 'section' | null): React.CSSProperties => ({
    ...BAR_SLOT_FIT,
    flex: overflow ? '0 0 auto' : '1 1 0',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minWidth: overflow ? 72 : 0,
    padding: '6px 2px',
    textDecoration: 'none',
    fontSize: 'var(--pw-font-size-xs, 12px)',
    // The page in view is bold ink; the section a `match: "prefix"` item
    // marks is ink at a medium weight.
    fontWeight: state === 'page' ? 600 : state === 'section' ? 500 : 400,
    color: state !== null ? 'var(--pw-color-text, #18181b)' : 'var(--pw-color-text-muted, #71717a)',
  })
  return (
    // The outer element takes no room. A rail sits FIRST in its shell's body
    // row, and on a phone that row stacks — an in-flow spacer of the bar's
    // height landed above the page, and the fixed bar covered its last band.
    // The bar publishes `--pw-bottom-bar-height` instead and the shell pads
    // the page bottom by it.
    <div
      ref={wrapRef}
      id={`${block.id}-bar`}
      data-pw-shape="bottom-bar"
      style={{ height: 0, flexShrink: 0, width: '100%', ...block.style, flex: undefined }}
    >
      <style>{PRESS_CSS + BOTTOM_BAR_SCROLL_CSS}</style>
      <nav ref={barRef} style={barStyle} aria-label={ariaLabel}>
        {shown.map((item, i) => {
          const href = safeHref(item.href)
          const state = routeState(item.href, activeHref, item.match, appRoot)
          const body = (
            <>
              {item.icon ? (
                <span data-pw-bar-indicator="" style={barIndicatorStyle(state)}>
                  <RailIcon name={item.icon} icons={icons} />
                </span>
              ) : null}
              <span data-pw-bar-label="" style={barLabelStyle(safeRenderValue(item.label))}>
                {turkishSoftHyphens(safeRenderValue(item.label), locale)}
              </span>
            </>
          )
          return href ? (
            <a key={`${item.label}-${i}`} href={href} data-pw-press="" style={itemStyle(state)} aria-current={state === 'page' ? 'page' : undefined} data-pw-current={state ?? undefined}>
              {body}
            </a>
          ) : (
            <span key={`${item.label}-${i}`} style={itemStyle(state)}>
              {body}
            </span>
          )
        })}
        {account && (
          <AccountControl
            account={account}
            blockId={`${block.id}-bar`}
            inert={inert}
            presentation="sheet"
            foldedLabel={accountLabel}
            wrapperStyle={{ flex: overflow ? '0 0 auto' : '1 1 0', minWidth: overflow ? 72 : 0, display: 'flex' }}
            renderTrigger={({ ref, ...trigger }, state) => {
              const active = state.signedIn && sameRoute(state.account.profileHref, activeHref)
              return (
                <button data-pw-press=""
                  ref={ref}
                  {...trigger}
                  aria-current={active ? 'page' : undefined}
                  style={{
                    ...itemStyle(active || state.open ? 'page' : null),
                    border: 'none',
                    background: 'transparent',
                    fontFamily: 'inherit',
                    fontSize: 'var(--pw-font-size-xs, 12px)',
                    cursor: 'pointer',
                  }}
                >
                  {state.signedIn ? <AccountAvatar account={state.account} size={22} /> : <RailIcon name="log-in" icons={icons} />}
                  <span data-pw-bar-label="" style={barLabelStyle(state.signedIn ? accountLabel || firstWord(state.label) : state.label)}>
                    {turkishSoftHyphens(state.signedIn ? accountLabel || firstWord(state.label) : state.label, locale)}
                  </span>
                </button>
              )
            }}
          />
        )}
      </nav>
    </div>
  )
}

export const AppRailBlock: BlockComponent = ({ props, block, context }) => {
  const appWords = useAppMessages()
  const p = props as unknown as AppRailProps
  const items = listOf<AppRailItem>(p.items)
  const footerItems = listOf<AppRailItem>(p.footerItems)
  const activeHref = p.activeHref
  // The app's root under a base path ("/shop/") is active only on its own page.
  const appRoot = typeof context?.appHref === 'function' ? context.appHref('/') : undefined
  const width = p.width
  const showLabels = p.showLabels
  const ariaLabel = safeRenderValue(props.ariaLabel) || messageOf(appWords, 'ui.nav.rail', '')
  const account = readAccount(props.account)
  const inert = context?.interactionMode === 'inert'
  // The skip link: the first keyboard stop of the rail, at every width (on a
  // phone the bar is drawn at the bottom, but it still comes before the page).
  const skipTo = skipTargetOf(p.skipTo)
  const skipLabel = textOf(p.skipLinkLabel) || messageOf(appWords, 'ui.skipToContent', '')
  const skipEl =
    skipTo && skipLabel ? (
      <>
        <style>{SKIP_LINK_CSS}</style>
        <a href={`#${skipTo}`} data-pw-skip-link="" onClick={(e) => createSkipLink(skipTo, skipLabel).handleClick(e.nativeEvent)}>
          {skipLabel}
        </a>
      </>
    ) : null

  const outerStyle: React.CSSProperties = {
    flex: `0 0 ${width}px`,
    width,
    // Never narrower than its longest word (RAIL_LABEL_CSS).
    minWidth: 'min-content',
    alignSelf: 'stretch',
    // FULL HEIGHT. The renderer wraps the block in its own (block) wrapper,
    // which the shell row stretches — but alignSelf on the rail itself then
    // stretches nothing, so the panel and its border stopped mid-page under
    // the last item. 100% of the stretched wrapper is the row's height.
    height: '100%',
    minHeight: '100%',
    boxSizing: 'border-box',
    borderRight: '1px solid var(--pw-color-border, #e4e4e7)',
    backgroundColor: 'var(--pw-color-card, #ffffff)',
    ...block.style,
  }

  return (
    <>
      {skipEl}
      <style>{SHAPE_CSS}</style>
      <AppRailAsBottomBar
        icons={context?.icons}
        locale={context?.locale}
        items={[...items, ...footerItems]}
        activeHref={activeHref}
        appRoot={appRoot}
        ariaLabel={ariaLabel}
        account={account}
        inert={inert}
        block={block}
      />
        <div id={block.id} data-block-id={block.id} data-block-type="app-rail" data-pw-print="hide" data-pw-shape="side-rail" style={outerStyle}>
          <style>{PRESS_CSS + RAIL_LABEL_CSS}</style>
          <nav
            aria-label={ariaLabel}
            style={{
              // Sticky, not fixed: the rail belongs to its row, so it must scroll
              // out of the way when a page footer finally arrives — fixed would
              // float it over content that is no longer beside it.
              position: 'sticky',
              top: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              padding: '10px 6px',
              maxHeight: '100vh',
              overflowY: 'auto',
            }}
          >
            {items.map((item, i) => (
              <RailItem
                icons={context.icons}
                key={`${item.label}-${i}`}
                item={item}
                state={routeState(item.href, activeHref, item.match, appRoot)}
                showLabels={showLabels}
              />
            ))}
            {(footerItems.length > 0 || account) && (
              <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {footerItems.map((item, i) => (
                  <RailItem
                    icons={context.icons}
                    key={`f-${item.label}-${i}`}
                    item={item}
                    state={routeState(item.href, activeHref, item.match, appRoot)}
                    showLabels={showLabels}
                  />
                ))}
                {account && (
                  <AccountControl
                    account={account}
                    blockId={block.id}
                    inert={inert}
                    presentation="popover"
                    // Opens beside the rail, bottom-aligned with the trigger, so it
                    // never runs off the bottom of the screen.
                    placement="right-end"
                    wrapperStyle={{ display: 'flex', justifyContent: 'center' }}
                    renderTrigger={({ ref, ...trigger }, state) => (
                      <button data-pw-press=""
                        ref={ref}
                        {...trigger}
                        title={state.label}
                        aria-current={
                          state.signedIn && sameRoute(state.account.profileHref, activeHref) ? 'page' : undefined
                        }
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 4,
                          width: '100%',
                          padding: '8px 4px',
                          border: 'none',
                          borderRadius: 'var(--pw-border-radius-lg)',
                          background: state.open ? 'var(--pw-color-card, #fafafa)' : 'transparent',
                          color: 'var(--pw-color-text-muted, #71717a)',
                          fontFamily: 'inherit',
                          fontSize: 'var(--pw-font-size-xs, 12px)',
                          lineHeight: 1.2,
                          cursor: 'pointer',
                        }}
                      >
                        {state.signedIn ? <AccountAvatar account={state.account} size={32} /> : <RailIcon name="log-in" icons={context.icons} />}
                        {showLabels && !state.signedIn ? (
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                            {state.label}
                          </span>
                        ) : null}
                      </button>
                    )}
                  />
                )}
              </div>
            )}
          </nav>
        </div>
    </>
  )
}

// A rail is as wide as its column of destinations: in its shell's body row it
// must not take an equal share beside the page (a hand-written rail layout
// drew the page from x=736 at 1440). Declared here, applied by the runtime.
// `Object.assign` as in avatar: the pack compiles against older runtime types.
Object.assign(AppRailBlock, { sizing: 'intrinsic' })
