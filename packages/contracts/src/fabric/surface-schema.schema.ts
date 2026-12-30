/**
 * The zod schemas of `surface-schema.ts` (tooling only: `@pwfabric/<pkg>/schemas`).
 * The package root is zod-free, so the visitor bundle never loads zod.
 */
import { BLOCK_NAME, BLOCK_TOKEN_NAME } from './block-tokens.js'
import { FONT_FALLBACKS } from './surface-theme.js'
import { z } from 'zod'
import { blockOriginProblem } from './atom.js'
import { SurfaceAppearanceRefSchema } from './surface-appearance.schema.js'
import { findDuplicateBlockIds } from './surface-schema.js'
import { CAPABILITY_MEMBER_PATTERN, CAPABILITY_NAMESPACE_PATTERN } from './capability-module.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const blockSnapshotSchema: z.ZodType<any> = z.lazy(() =>
  z.object({
    id: z.string().min(1).optional(),
    type: z.string().min(1),
    props: z.record(z.string(), z.unknown()).optional(),
    // Visual style overrides. Each prop value is EITHER a flat CSS
    // string OR a per-breakpoint ResponsiveValue map. The runtime renders the
    // base (xs) value inline and emits scoped media-query CSS for the larger
    // breakpoints. Without the union here z.record(z.string()) would reject
    // (strip) any responsive object value on persist.
    style: z
      .record(
        z.string(), z.union([
          z.string(),
          z
            .object({
              xs: z.string().optional(),
              sm: z.string().optional(),
              md: z.string().optional(),
              lg: z.string().optional(),
              xl: z.string().optional(),
              '2xl': z.string().optional(),
            })
            .strict(),
        ])
      )
      .optional(),
    // Interaction-state styling (token-driven hover/active/focus). The runtime
    // emits scoped `[data-block-id]:hover/:active/:focus-visible` CSS rules from
    // these records. Without them here z.object would strip them on persist.
    states: z
      .object({
        hover: z.record(z.string(), z.string()).optional(),
        active: z.record(z.string(), z.string()).optional(),
        focus: z.record(z.string(), z.string()).optional(),
      })
      .optional(),
    // Conditional-state styling (aria/data/disabled/checked/:has variants). Each
    // entry is a CSS suffix selector + decl record; the runtime emits scoped
    // `[data-block-id]<selector>{…}` rules. Without this here z.object would
    // strip it on persist.
    conditionalStates: z
      .array(z.object({ selector: z.string(), style: z.record(z.string(), z.string()) }))
      .optional(),
    // Group-hover styling (Tailwind `group` + `group-hover:`). `groupRoot` marks
    // a hover-source ancestor; `groupStates.hover` are decls applied to a
    // descendant when its nearest `groupRoot` ancestor is hovered. The runtime
    // emits scoped `[data-block-id="<root>"]:hover [data-block-id="<desc>"]{…}`
    // rules. Without them here z.object would strip them on persist.
    groupRoot: z.boolean().optional(),
    groupStates: z
      .object({
        hover: z.record(z.string(), z.string()).optional(),
      })
      .optional(),
    layout: z.record(z.string(), z.unknown()).optional(),
    // Conditional visibility (resolve-expressions): the renderer hides a block
    // whose `visibleWhen` / `if` expression (e.g. "{{state.formOpen}}") is falsy.
    // Without these here, z.object stripped them on persist — so create_surface/
    // canonical surfaces lost their form↔success / show-on-state gating.
    visibleWhen: z.string().optional(),
    if: z.string().optional(),
    // Item-template expansion (resolve-expressions): a block carrying `repeat`
    // (e.g. "{{products}}") treats its children as a per-item template, cloned
    // once per element of the resolved array with `{{item.*}}` / `{{index}}` in
    // scope. The runtime has expanded it since the repeater family landed; the
    // schema did not know it, so z.object stripped it on persist and a
    // validated snapshot lost its list. Additive and optional — a snapshot
    // without it parses exactly as before.
    repeat: z.string().optional(),
    // What a repeating block draws instead of its rows (5.0): `repeatEmpty`
    // when the list is empty; `repeatLoading` while `when` is true (e.g.
    // "{{__loading.products}}"), its blocks drawn `count` times (a skeleton).
    repeatEmpty: z.array(blockSnapshotSchema).optional(),
    repeatLoading: z
      .object({ when: z.string().min(1), count: z.number().int().min(1).max(50).optional(), blocks: z.array(blockSnapshotSchema).min(1) })
      .strict()
      .optional(),
    // Page furniture (receipt §2): this one placement is chrome — llms-full.txt and
    // anything built from the page's text leave it out, as they leave out a block
    // whose type declares the `chrome` trait. Without it here z.object would strip it.
    chrome: z.boolean().optional(),
    children: z.array(blockSnapshotSchema).optional(),
  })
)

/**
 * The members of a block node the engine reads (receipt §2), taken from
 * `blockSnapshotSchema` itself so a validator's list cannot drift from it.
 */
export function blockNodeMembers(): readonly string[] {
  return Object.keys((blockSnapshotSchema as unknown as { unwrap(): { shape: Record<string, unknown> } }).unwrap().shape)
}

// ============================================================
// LEGACY SURFACE THEME SCHEMA (retained for AppearanceConfig validation)

/**
 * Zod schema for the legacy SurfaceTheme shape.
 *
 * The appearance work moved `theme` off the surface root and into
 * `surface.appearance.config.theme`. This schema is kept here because:
 * 1. An appearance pack accepts this exact shape as its world-supplied
 *    config payload.
 * 2. Some API-layer validators still reference the loose theme shape
 *    (marketplace validation, composer-validator).
 *
 * Retired surface root usage — no longer directly attached to
 * `surfaceDocumentSchema`.
 */
/** A font file of the app: `media/fonts/<file>.woff2` (appearance §3.3). */
const fontFileSchema = z
  .object({
    src: z.string().regex(/^media\/fonts\/(?!\.)[A-Za-z0-9._-]+\.woff2$/),
    // A CSS weight, 1 to 1000; a variable font's range low to high.
    weight: z.union([
      z.number().int().min(1).max(1000),
      z
        .string()
        .regex(/^(?:1000|[1-9]\d{0,2}) (?:1000|[1-9]\d{0,2})$/)
        .refine((r) => {
          const [lo, hi] = r.split(' ').map(Number)
          return (lo as number) <= (hi as number)
        }, 'a range runs from low to high'),
    ]),
    style: z.enum(['normal', 'italic']).optional(),
    unicodeRange: z
      .string()
      .regex(/^U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?(?:, ?U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?)*$/)
      .optional(),
  })
  .strict()

/** The font families the app ships, each once, each file once (appearance §3.3). */
const fontsSchema = z
  .array(
    z
      .object({
        family: z.string().min(1).max(100).regex(/^[^"';{}<>\\,]+$/),
        files: z.array(fontFileSchema).min(1),
        fallback: z.enum(FONT_FALLBACKS).optional(),
      })
      .strict()
  )
  .superRefine((fonts, ctx) => {
    const families = new Set<string>()
    const files = new Set<string>()
    fonts.forEach((f, i) => {
      const name = f.family.trim().toLowerCase()
      if (families.has(name)) ctx.addIssue({ code: 'custom', message: `fonts[${i}].family "${f.family}" is listed twice`, path: [i, 'family'] })
      families.add(name)
      for (const file of f.files) {
        if (files.has(file.src)) ctx.addIssue({ code: 'custom', message: `fonts[${i}] names ${file.src}, which another face names too`, path: [i, 'files'] })
        files.add(file.src)
      }
    })
  })

export const surfaceThemeSchema = z
  .object({
    fonts: fontsSchema.optional(),
    // `card` is the container colour's one name; the old `surface` key is
    // refused rather than ignored, so a theme written for it fails loudly.
    colors: z
      .record(z.string(), z.string())
      .refine((c) => !('surface' in c), {
        message: 'colors.surface is not a theme colour — use colors.card',
        path: ['surface'],
      })
      .optional(),
    border: z
      .object({
        radius: z.string().optional(),
        width: z.string().optional(),
        style: z.string().optional(),
        radiusLarge: z.string().optional(),
      })
      .optional(),
    typography: z
      .object({
        fontFamily: z.string().optional(),
        headingFontFamily: z.string().optional(),
        baseFontSize: z.string().optional(),
        headingWeight: z.string().optional(),
        headingLineHeight: z.string().optional(),
        letterSpacing: z.string().optional(),
        bodyLineHeight: z.string().optional(),
        fontSizeSm: z.string().optional(),
        fontSizeXs: z.string().optional(),
        headingWeightH1: z.string().optional(),
        headingLineHeightH1: z.string().optional(),
        headingWeightH2: z.string().optional(),
        headingLineHeightH2: z.string().optional(),
        headingWeightH3: z.string().optional(),
        headingLineHeightH3: z.string().optional(),
        headingWeightH4: z.string().optional(),
        headingLineHeightH4: z.string().optional(),
        headingWeightH5: z.string().optional(),
        headingLineHeightH5: z.string().optional(),
        headingWeightH6: z.string().optional(),
        headingLineHeightH6: z.string().optional(),
      })
      .optional(),
    spacing: z.object({ base: z.string().optional() }).optional(),
    // Block look tokens by block name (appearance §3.4); without it here z.object would strip them.
    blocks: z
      .record(z.string().regex(BLOCK_NAME), z.record(z.string().regex(BLOCK_TOKEN_NAME), z.string().min(1).regex(/^[^;{}<>\n\r]+$/)))
      .optional(),
    layout: z
      .object({
        gap: z.string().optional(),
        padding: z.string().optional(),
        containerMaxWidth: z.string().optional(),
        gridGap: z.string().optional(),
      })
      .optional(),
    shadows: z
      .object({
        card: z.string().optional(),
        button: z.string().optional(),
      })
      .optional(),
    motion: z
      .object({
        durationFast: z.string().optional(),
        durationNormal: z.string().optional(),
        durationSlow: z.string().optional(),
        easing: z.string().optional(),
        easingBounce: z.string().optional(),
      })
      .optional(),
  })
  .optional()

// ============================================================
// DATA SOURCE SCHEMA (persistence capability config)

/**
 * Data source declaration. It lives inside the `platform/persistence`
 * capability config.
 */
export const dataSourceSchema = z.object({
  id: z.string(),
  kind: z.enum(['rest', 'static', 'state', 'entity']),
  endpoint: z.string().optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE']).optional(),
  staticData: z.unknown().optional(),
  refreshInterval: z.number().optional(),
  // 'entity' kind: list records of `entityType` via the platform/entities facade.
  // The records bind as a list under the source id — {{<id>}} (the items
  // array; `{{data.<id>}}` is the same value) — and refresh on refreshAll
  // (e.g. after a form→entity create). An `aggregate` source binds one
  // object instead: {{<id>.value}}. Backs the read half of the
  // entities CRUD capability (EntityDataSource).
  entityType: z.string().optional(),
  query: z.record(z.string(), z.unknown()).optional(),
  /**
   * The response property holding the list — `data`, `products`, or absent
   * when the body IS the array. Without it, a `rest` source hands the binding
   * context a whole JSON body while an `entity` source hands it an array, and
   * a block bound to a list cannot take both.
   */
  returns: z.string().optional(),
  /**
   * `rest`: the endpoint applies the query itself (data-protocol §3.1) — a
   * runtime sends `filter`, `sort`, `offset` and `limit` (§5.1) and binds the
   * rows as answered. The own-records rewrite writes it.
   */
  serverQuery: z.boolean().optional(),
  // which connection serves this source (e.g. 'rest-lists'); absent =
  // the app's own records of `entityType` (data-protocol §2.2).
  connector: z.string().optional(),
  // reference to the world connection/auth binding BY NAME;
  // never carries credential values (auth law).
  authProviderRef: z.string().optional(),
  /**
   * Sample payload for a source NOTHING IS CONNECTED to serve — a connector
   * the host did not register, no entity facade, no records base (a pack
   * gallery, a preview). The runtime binds it with the source's `query`
   * applied, and `__errorCodes.<id>` is `"unconnected"`. A REAL failure — a
   * refused read, a not-found, a server error, a network failure — binds no
   * rows, whatever `fallback` says (data-protocol §2.5). Shape mirrors the
   * live payload: an array for list sources.
   */
  fallback: z.unknown().optional(),
  /**
   * The source is THE RECORD THE PAGE SHOWS (a detail page's `?id=`). When it
   * settles with no record — a 404, no row, or not fetched because the path
   * value it needs is empty — the page is not found: the host renders the
   * app's not-found page at this address (data-protocol, envelope §3). A
   * refused read or a server error is not "not found"; it is the source's
   * error state.
   */
  notFoundWhenEmpty: z.boolean().optional(),
  /**
   * ONE RECORD BY ID (data-protocol §2.2): the source reads the record with
   * this id — an expression, `"{{state.id}}"` — and binds that record, not a
   * list (`{{<id>.<field>}}`). An own-records `entity` source asks
   * `GET <base>/records/<entityType>/<id>`, which the host answers by the
   * `view` grant, not `list`; a `rest` source asks `<endpoint>/<id>`. The id
   * is percent-encoded once; resolved to nothing (or to `.`/`..`) the source
   * is idle. A 404 is its not-found state. It never takes a list member
   * (`query`, `aggregate`, `serverQuery`). A `write` that names no id writes
   * the record it holds.
   */
  recordId: z.union([z.string(), z.number()]).optional(),
  /**
   * ONLY A SIGNED-IN VISITOR CAN BE ANSWERED FOR THIS SOURCE (data-protocol
   * §2.6): the app's access rules grant a visitor who is not signed in no
   * read of it (a `read own` model, an app that requires sign-in). While the
   * host says nobody is signed in, a runtime does not ask it — the answer
   * could only be a 401 — and binds that refusal: no rows,
   * `__errors.<id>` "unauthenticated". A sign-in asks it. A builder writes it
   * onto an own-records `entity` source from the declared access rules; an
   * author MAY write it on any source.
   */
  requiresSession: z.boolean().optional(),
  /**
   * THE RECORD'S FIELDS, name → declared type (`entities.json` "Field
   * types"). A write to this source — a form binding, the `write` action —
   * sends only these, each as its type (a number field's `"10"` goes as
   * `10`, a checkbox's `"on"` as `true`); any other named value (a one-time
   * code, a confirmation box) stays on the page (data-protocol §4.1).
   * Absent: the write sends what it gathered, as gathered. A builder writes
   * it onto an own-records `entity` source from the type's declaration; an
   * author MAY write it on any source.
   */
  fields: z.record(z.string(), z.string()).optional(),
  /**
   * `rest`: A FILE GOES STRAIGHT TO STORAGE (data-protocol §4.5). A write
   * that carries a file asks `<endpoint>/<path>` for a signed address, PUTs
   * the bytes there and sends the record with the answer's `value` in the
   * file's place. `origins` are the storage's, for the app's policy. Absent:
   * the write is sent as `multipart/form-data`.
   */
  upload: z
    .object({
      path: z.string().min(1),
      origins: z
        .array(
          z.string().superRefine((value, ctx) => {
            const problem = blockOriginProblem(value, 'connect')
            if (problem) ctx.addIssue({ code: 'custom', message: `"${value}" — ${problem}` })
          })
        )
        .optional(),
    })
    .strict()
    .optional(),
  /**
   * Ask for ONE NUMBER over the collection instead of its rows. The
   * source binds `{ fn, field?, value, count }` — `{{<id>.value}}` is the
   * number — and is exempt from the list wrap. `count` needs no field; the
   * rest reduce `field`. `filter` is the `query.filter` shape. The platform
   * serves it from `GET …/records/<type>/count` and `…/aggregate`, so a
   * counter on an intake collection does not list what it may not list, and
   * a public one does not hand every row to a stranger to count. Optional.
   * Read only on `kind: 'entity'` sources. `fn` is exactly what the platform
   * serves today; a published enum can widen later, never narrow.
   */
  aggregate: z
    .object({
      fn: z.enum(['count', 'sum', 'avg']),
      field: z.string().optional(),
      filter: z.record(z.string(), z.unknown()).optional(),
      // One number per value of this field: the source binds `groups`,
      // `[{ key, value, count }]`, beside `value` and `count`.
      groupBy: z.string().optional(),
    })
    .optional(),
})

// ============================================================
// SURFACE BEHAVIOR SCHEMA (event → actions)

/**
 * The page actions — state, sources, blocks, navigation — without a write or
 * an identity action: what a write's `onSuccess` may run.
 */
const pageActionSchemas = [
  z.object({ type: z.literal('setState'), key: z.string().min(1), value: z.unknown().optional() }),
  // A list held in state, one element at a time: a basket's lines (data-protocol §1.2).
  z.object({ type: z.literal('addToState'), key: z.string().min(1), value: z.unknown() }),
  z.object({ type: z.literal('removeFromState'), key: z.string().min(1), index: z.union([z.number().int().nonnegative(), z.string().min(1)]) }),
  z.object({ type: z.literal('refresh'), sourceId: z.string().min(1) }),
  z.object({ type: z.literal('refreshAll') }),
  /**
   * Stop a `write` to `sourceId` whose files are still being sent: the record is not written. No effect once the files
   * are stored, on a write without files, or on one whose files travel in the record's own request.
   */
  z.object({ type: z.literal('cancelWrite'), sourceId: z.string().min(1) }),
  z.object({ type: z.literal('showBlock'), blockId: z.string().min(1) }),
  z.object({ type: z.literal('hideBlock'), blockId: z.string().min(1) }),
  // `target: "_top"` loads `url` as a document (a page's own document, with its own head and policy)
  // instead of swapping the page in place; absent or `"_self"`, the page is followed as a link would be.
  z.object({ type: z.literal('navigate'), url: z.string().min(1), target: z.enum(['_self', '_top']).optional() }),
  /**
   * Save a FILE the visitor may read through a connection: `GET` of `path`
   * (an address on the connection's host, starting with `/`) with the
   * visitor's bearer token (the connection's `resource` token), kept as a
   * blob and saved under the name the server's `Content-Disposition` gives
   * it, else `filename`, else the path's last segment. `connection`, `path`
   * and `filename` are resolved like the rest of the action (`{{item.id}}`).
   * `loadingKey` is set `true` while it runs; `errorKey` receives the reason
   * when it fails (and is cleared when it starts). The fetch is a request
   * to the connection's host, so the page's `connect-src` already allows it.
   */
  z.object({
    type: z.literal('download'),
    connection: z.string().min(1),
    path: z.string().min(1),
    filename: z.string().min(1).optional(),
    loadingKey: z.string().min(1).optional(),
    errorKey: z.string().min(1).optional(),
  }),
  /** Print the page (`window.print()`), 5.3. */
  z.object({ type: z.literal('print') }),
  /**
   * Copy `text` to the clipboard, 5.3. `resultKey` is set `"copied"` when it is
   * there; `errorKey` receives the reason when the browser refused.
   */
  z.object({ type: z.literal('copy'), text: z.string(), resultKey: z.string().min(1).optional(), errorKey: z.string().min(1).optional() }),
  /**
   * Share an address (`navigator.share`), else copy it, 5.3. `url` is an
   * http(s) or in-app address (another scheme shares nothing). `resultKey` is
   * set `"shared"` or `"copied"`; `errorKey` receives the reason of a failure
   * (a visitor who closes the share sheet is no failure).
   */
  z.object({ type: z.literal('share'), url: z.string().min(1), title: z.string().optional(), text: z.string().optional(), resultKey: z.string().min(1).optional(), errorKey: z.string().min(1).optional() }),
] as const
const pageActionSchema = z.discriminatedUnion('type', [...pageActionSchemas])

/**
 * One action the runtime can dispatch. Mirrors the runtime `SurfaceAction`
 * union one-to-one; `navigate` URLs are guarded at dispatch (http(s)/relative).
 */
export const surfaceActionSchema = z.discriminatedUnion('type', [
  ...pageActionSchemas,
  /**
   * Write ONE record of a source — create, update or delete (data-protocol
   * §1.3). `id` names the record of an update or a delete; `values` are the
   * fields of a create or an update. Both are resolved like the rest of the
   * action. Who may write is the server's access rules; after a successful
   * write every source is fetched again (`refreshAll`). `statusKeys` drives
   * page state like a form binding's (§4.2).
   */
  z.object({
    type: z.literal('write'),
    sourceId: z.string().min(1),
    op: z.enum(['create', 'update', 'delete']),
    id: z.union([z.string(), z.number()]).optional(),
    values: z.record(z.string(), z.unknown()).optional(),
    // The HTTP verb and an address under the source's endpoint, for a server
    // whose write is not `POST <endpoint>` / `PATCH <endpoint>/<id>`.
    method: z.enum(['POST', 'PUT', 'PATCH', 'DELETE']).optional(),
    path: z.string().min(1).optional(),
    statusKeys: z
      .object({
        loading: z.string().min(1).optional(),
        progress: z.string().min(1).optional(),
        success: z.string().min(1).optional(),
        error: z.string().min(1).optional(),
        reason: z.string().min(1).optional(),
        fields: z.string().min(1).optional(),
        detail: z.string().min(1).optional(),
      })
      .optional(),
    // Run in order once the write has succeeded (after the refetch), never
    // after a failed one: empty the basket, go to the thank-you page.
    onSuccess: z.array(pageActionSchema).optional(),
    // Run in order once the write has failed (after its status keys), never
    // after a success: open the help panel, say so in a toast.
    onError: z.array(pageActionSchema).optional(),
  }),
  /**
   * Run an ACTION of a capability module (5.0, contracts capability-module):
   * `capability` is its namespace, `action` the name it exports, `input` a
   * JSON object resolved like the rest of the action. `loadingKey` is `true`
   * while it runs; `errorKey` receives the reason when it fails (cleared when
   * it starts); `resultKey` receives its JSON result; `onSuccess` runs after
   * it succeeded and may read `result`.
   */
  z.object({
    type: z.literal('capability'),
    capability: z.string().regex(CAPABILITY_NAMESPACE_PATTERN),
    action: z.string().regex(CAPABILITY_MEMBER_PATTERN),
    input: z.record(z.string(), z.unknown()).optional(),
    loadingKey: z.string().min(1).optional(),
    errorKey: z.string().min(1).optional(),
    resultKey: z.string().min(1).optional(),
    onSuccess: z.array(pageActionSchema).optional(),
  }),
  /**
   * The visitor's identity (session-protocol "identity on the page"): start
   * signing in — by `method` (`password`, a provider method, `issuer`) or the
   * host's choice — register, sign out. The host performs them; fired from a
   * form's submit, the form's values (`email`, `password`, `name`) go along.
   */
  z.object({ type: z.literal('auth:signIn'), method: z.string().min(1).optional() }),
  z.object({ type: z.literal('auth:register'), method: z.string().min(1).optional() }),
  z.object({ type: z.literal('auth:signOut') }),
])

/**
 * A behavior DECLARED by the surface (or brought in by a pattern): when
 * `event` fires — optionally only from `targetBlockId` — run `actions`.
 * Declaring behaviors in the document is what lets a pack ship one and a
 * composer write one. Declared behaviors live in `platform/persistence` config next to
 * `dataSources`/`initialState` (same state machinery) and merge with any
 * host-provided behaviors at render time.
 * `event` accepts canonical colon form (`block:click`) only.
 */
export const surfaceBehaviorSchema = z.object({
  id: z.string().min(1),
  event: z.string().regex(/^[^.:\s]+:[^\s]+$/),
  targetBlockId: z.string().optional(),
  /** With `event: "when:true"`: the expression whose change from false to true runs the actions, once per change (5.3). */
  when: z.string().min(1).optional(),
  actions: z.array(surfaceActionSchema).min(1),
})

/**
 * Capability binding on a surface.
 *
 * `platform/persistence` capability config now carries
 * `dataSources` and `initialState` (moved off the surface root).
 */
export const capabilityBindingSchema = z.object({
  capability: z.string(),
  required: z.boolean(),
  config: z.record(z.string(), z.unknown()).optional(),
})

// ============================================================
// SURFACE DOCUMENT SCHEMA (consolidated shape)

/**
 * Zod schema for a complete SurfaceDocument.
 *
 * Surface root holds ONLY declarations + references + metadata:
 *   - blocks         (UI tree — block atom refs by type)
 *   - appearance     (ui-appearance atom ref + config)
 *   - capabilities[] (capability bindings — persistence config holds
 *                     dataSources + initialState)
 *   - description/tags/thumbnailUrl (metadata)
 *
 * Retired from root (migrated):
 *   - theme          → surface.appearance.config.theme
 *   - styleVariables → surface.appearance.config.styleVariables
 *   - dataSources    → persistence capability config
 *   - initialState   → persistence capability config
 *
 * Used for validating surface definitions in persistence (surfaces.ts)
 * and for the context.surface field in composer routes.
 */
export const surfaceDocumentSchema = z.object({
  blocks: z.array(blockSnapshotSchema).optional().default([]),

  // appearance reference (replaces theme + styleVariables + layout roots)
  appearance: SurfaceAppearanceRefSchema.optional(),

  // Capability bindings — persistence config now holds dataSources + initialState
  capabilities: z.array(capabilityBindingSchema).optional(),

  // Metadata fields embedded in definition for round-trip preservation
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  thumbnailUrl: z.string().optional(),
})

/**
 * `surfaceDocumentSchema` plus the uniqueness rule: a `custom` issue at every
 * repeat AFTER the first (`['blocks', 2, 'id']` for the second copy of a
 * band). Opt-in for writers; readers keep `surfaceDocumentSchema`.
 */
export const surfaceDocumentStrictSchema = surfaceDocumentSchema.superRefine((doc, ctx) => {
  for (const dup of findDuplicateBlockIds(doc.blocks)) {
    for (const path of dup.paths.slice(1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: `Duplicate block id '${dup.id}' — every block in a surface needs its own id`,
      })
    }
  }
})
