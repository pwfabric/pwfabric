/**
 * The zod schemas of `atom.ts` (tooling only: `@pwfabric/<pkg>/schemas`).
 * The package root is zod-free, so the visitor bundle never loads zod.
 */
import { BLOCK_TOKEN_NAME, BLOCK_TOKEN_TYPES } from './block-tokens.js'
import { z } from 'zod'
import { ADDRESS_KEY, wholeAddressProblem } from './secure-url.js'
import { surfaceThemeSchema } from './surface-schema.schema.js'
import { ATOM_KINDS, BLOCK_ORIGIN_DIRECTIVES, BLOCK_ORIGIN_INVALID, BlockOriginDirective, BlockOrigins, BlockOriginsValidation, blockOriginProblem } from './atom.js'

export const AtomManifestKnowledgeSchema = z
  .object({
    purpose: z.string().min(1, 'knowledge.purpose is required'),
    useCases: z.array(z.string().min(1)).min(1, 'knowledge.useCases must have at least one entry'),
    composesWith: z.array(z.string().min(1)),
    antiPatterns: z
      .array(z.string().min(1))
      .min(1, 'knowledge.antiPatterns must have at least one entry'),
    /**
     * The build detail that must NOT ride on every composer call.
     *
     * The four fields above are what the prose generator reads, so every word
     * in them is spent on every compose. A generator that writes a component
     * tends to put the whole build specification into `purpose`; this is
     * where that spec goes instead:
     * it stays with the atom it describes, for a human or a repair agent
     * reading the manifest, and costs nothing per call because no prose
     * generator reads it.
     *
     * Optional, and the object stays `.strict()` — this authorises exactly one
     * named field, not an open bag. No length cap here either: `purpose` is
     * capped by the pack's own integrity gate, which is where a token-budget
     * rule can see what it is budgeting.
     */
    implementation: z.string().optional(),
  })
  .strict()

// ============================================================
// ATOM MANIFEST CONFIG (capability config-schema)

export const AtomManifestConfigFieldSchema = z
  .object({
    key: z.string().min(1),
    type: z.enum(['string', 'number', 'boolean', 'select', 'multi-select', 'url', 'email', 'json']),
    required: z.boolean(),
    defaultValue: z.unknown().optional(),
    label: z.string().min(1),
    description: z.string().optional(),
    group: z.string().optional(),
    order: z.number().optional(),
    sensitive: z.boolean().optional(),
    options: z
      .array(
        z
          .object({
            value: z.string(),
            label: z.string(),
            description: z.string().optional(),
          })
          .strict()
      )
      .optional(),
    constraints: z
      .object({
        min: z.number().optional(),
        max: z.number().optional(),
        pattern: z.string().optional(),
        patternMessage: z.string().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()

export const AtomManifestConfigSchema = z
  .object({
    fields: z.array(AtomManifestConfigFieldSchema),
  })
  .strict()

// ============================================================
// CONNECTOR / PROVIDER SCOPE DECLARATION

export const AtomScopeDeclarationSchema = z
  .object({
    name: z.string().min(1),
    adminConsent: z.boolean().optional(),
    reason: z.string().optional(),
  })
  .strict()

// ============================================================
// ATOM FILE MANIFEST (per-atom manifest.json on disk)

/** One origin of `directive`: exact, or (not for `script`) with a leading `*.` host wildcard. */
const blockOriginSchema = (directive: BlockOriginDirective) =>
  z.string().superRefine((value, ctx) => {
    const problem = blockOriginProblem(value, directive)
    if (problem) {
      ctx.addIssue({
        code: 'custom',
        params: { code: BLOCK_ORIGIN_INVALID },
        message: `${BLOCK_ORIGIN_INVALID}: "${value}" — ${problem}`,
      })
    }
  })

export const BlockOriginsSchema = z
  .object(Object.fromEntries(BLOCK_ORIGIN_DIRECTIVES.map((d) => [d, z.array(blockOriginSchema(d)).optional()])) as {
    [D in BlockOriginDirective]: z.ZodOptional<z.ZodArray<ReturnType<typeof blockOriginSchema>>>
  })
  .strict()

/** Validate a block's `definition.origins` without throwing. Issues read `path: message`. */
export function safeParseBlockOrigins(input: unknown): BlockOriginsValidation {
  const parsed = BlockOriginsSchema.safeParse(input)
  if (parsed.success) return { ok: true, value: parsed.data as BlockOrigins }
  return {
    ok: false,
    issues: parsed.error.issues.map((i) => (i.path.length ? `${i.path.map(String).join('.')}: ${i.message}` : i.message)),
  }
}

const traitNameSchema = z.string().regex(/^[a-z][a-z0-9-]*$/, 'trait names must be kebab-case')

/** Schema twin of {@link BlockTokenDescriptor}: a look knob the block declares, with its type and default. */
const blockTokenSchema = z
  .object({
    name: z.string().regex(BLOCK_TOKEN_NAME, 'token names are camelCase'),
    type: z.enum(BLOCK_TOKEN_TYPES),
    default: z.string().min(1),
    description: z.string().min(1),
  })
  .strict()

/** Schema twin of {@link BlockMessage}: a `ui.*` word the block reads, the prop that replaces it and the props it is read under. */
const blockMessageSchema = z
  .object({
    id: z.string().regex(/^ui\.[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*$/),
    prop: z.string().min(1).optional(),
    when: z.string().min(1).optional(),
    is: z.array(z.union([z.string(), z.number(), z.boolean()])).min(1).optional(),
    includes: z.array(z.union([z.string(), z.number(), z.boolean()])).min(1).optional(),
    unless: z.string().min(1).optional(),
  })
  .strict()
  .refine((m) => m.is === undefined || m.when !== undefined, { message: '"is" lists the values of the prop "when" names, so it needs "when"', path: ['is'] })
  .refine((m) => m.includes === undefined || m.when !== undefined, { message: '"includes" lists values the list prop "when" names may hold, so it needs "when"', path: ['includes'] })
  .refine((m) => m.includes === undefined || m.is === undefined, { message: 'one entry has "is" (the value) or "includes" (an item of a list), not both', path: ['includes'] })

/** Schema twin of {@link BlockEvent}: an event a block emits, under a 5.0 `<namespace>:<name>`. */
const blockEventSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/, 'an event name is <namespace>:<name>, lower-case, e.g. block:click'),
    description: z.string().min(1),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()

export const AtomBlockDefinitionMetadataSchema = z
  .object({
    props: z.array(z.record(z.string(), z.unknown())),
    defaultProps: z.record(z.string(), z.unknown()),
    canHaveChildren: z.boolean(),
    allowedParents: z.array(z.string().min(1)).optional(),
    icon: z.string().optional(),
    traits: z.array(traitNameSchema).optional(),
    allowedChildTraits: z.array(traitNameSchema).optional(),
    origins: BlockOriginsSchema.optional(),
    messages: z.array(blockMessageSchema).optional(),
    events: z.array(blockEventSchema).optional(),
    // Look tokens (block-manifest `definition.tokens`): a theme sets them in
    // `blocks.<name>`, the block reads `var(--pw-<name>-<kebab-token>, <default>)`.
    tokens: z.array(blockTokenSchema).optional(),
  })
  .strict()

/** Schema twin of {@link AtomFileManifest.forkedFrom}. Module-private: the field ships as a type, not as a new schema export. */
const atomForkOriginSchema = z
  .object({
    pack: z.string().min(1),
    version: z.string().min(1),
    atomId: z.string().min(1),
    hash: z.string().min(1),
  })
  .strict()

/**
 * A connector atom DECLARES its engine instead of shipping
 * one.
 *
 * Once `HttpEntityConnector` carries the transport, what is left of a REST
 * engine is seven lines of fact. A class holding them would be transport the
 * base already owns plus two value transforms — and a signature to get wrong
 * (one options object where the runtime passes two positional arguments is
 * enough to request `lists/undefined`). A declaration has no signature to get
 * wrong.
 *
 * NOTHING EXECUTABLE MAY APPEAR HERE, and that is the whole discipline. There
 * is no function, no expression, no template language. `transforms[].use` is a
 * NAME resolved against a CLOSED registry in the runtime; an unknown name is a
 * validation error, never a silent pass. A declaration that could carry a
 * function would be a class again with extra steps.
 *
 * NO CREDENTIAL EITHER. `auth` states the KIND only. Which identity, and its
 * live token, come from the running app at call time — the
 * same rule that keeps credentials out of a published bundle keeps them out of
 * a manifest.
 */
/** The filter operators of the engine query language (`EntityFilter.operator`). */
export const ENGINE_QUERY_OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'startsWith'] as const

/** A declared engine's update: method, path below the collection, body wrap. */
const engineUpdateSchema = z
  .object({
    method: z.enum(['PATCH', 'PUT']),
    path: z.string().min(1).optional(),
    bodyWrap: z.string().min(1).optional(),
  })
  .strict()

/**
 * A declared engine's query mapping. NAMES ONLY, like `transforms`: a filter
 * is written in one of a closed set of dialects, never by a template.
 *
 *   filter.dialect `odata`  — `$filter`-style expression (`eq ne gt ge lt le`,
 *                             `startswith()`, `contains()`, `in` as `or`);
 *                  `params` — each `eq` of the top-level AND as `<field>=<value>`.
 *   filter.operators        — the operators the API honours; a node using any
 *                             other is not sent (it is applied in the browser).
 *   field                   — how a field is named there, `{field}` filled
 *                             (a row kept in a nested bag: `fields/{field}`).
 *   sort.style              — `space` (`f asc`), `colon` (`f:asc`), `minus` (`-f`).
 *   next.link               — path in the answer to the next page's URL
 *                             (`@odata.nextLink`, for the `odata` dialect), followed on the declared
 *                             host only, at most `maxPages` pages (default 10).
 *   filter.booleans         — `literal` (`true`, default) or `numeric` (`1`) boolean literals.
 *   filter.numeric          — field names (`*Suffix` allowed) whose number-looking text is
 *                             written as a number (`CategoryRefId eq 5`, not `'5'`).
 *   fieldMap                — fields named differently from `field` (`id` → `fields/ID`).
 *   filter.maxIn            — longest `in` list sent as an OR chain (default 50);
 *                             a longer one stays in the browser.
 *   recordKey               — the query field that IS the record's address (`id`):
 *                             a filter `<recordKey> eq <v>` reads that ONE record
 *                             (`GET <collection>/<v>`), not the collection.
 *   select                  — how the columns the page reads are asked for:
 *                             `param` + `value` with `{fields}` filled
 *                             (`expand`, `fields($select={fields})`).
 *   headers                 — fixed headers a mapped read needs.
 *   nonIndexed              — `fields`: per entity type (`*` = every one), the
 *                             columns the host has NO index on; a read that
 *                             filters or sorts on one carries `headers` (a
 *                             header that lets the host answer a filter it has
 *                             no index for)
 *                             and warns in development. Without this no read
 *                             carries them: an unindexed filter then fails at the
 *                             host's list-view threshold, loudly, not randomly.
 */
const engineQuerySchema = z
  .object({
    field: z.string().min(1).optional(),
    filter: z
      .object({
        param: z.string().min(1).optional(),
        dialect: z.enum(['odata', 'params']),
        operators: z.array(z.enum(ENGINE_QUERY_OPERATORS)).optional(),
        booleans: z.enum(['literal', 'numeric']).optional(),
        maxIn: z.number().int().min(1).max(200).optional(),
        numeric: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
    sort: z
      .object({ param: z.string().min(1), style: z.enum(['space', 'colon', 'minus']) })
      .strict()
      .optional(),
    limit: z.string().min(1).optional(),
    offset: z.string().min(1).optional(),
    search: z.string().min(1).optional(),
    next: z
      .object({ link: z.string().min(1), maxPages: z.number().int().min(1).max(100).optional() })
      .strict()
      .optional(),
    recordKey: z.string().min(1).optional(),
    fieldMap: z.record(z.string(), z.string().min(1)).optional(),
    select: z.object({ param: z.string().min(1), value: z.string().min(1) }).strict().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    nonIndexed: z
      .object({
        headers: z.record(z.string(), z.string()),
        fields: z.record(z.string(), z.array(z.string().min(1))),
      })
      .strict()
      .optional(),
  })
  .strict()

export const engineDeclarationSchema = z
  .object({
    /** Origin + version prefix, e.g. `api.example.com/v1.0`. */
    host: z.string().min(1),
    /**
     * Optional pre-flight: call `path`, take `field` from the answer, bind it
     * into the path template as `as`. An API may not address a collection until an
     * id it hands out is resolved, and declaring that step is precisely what stops it
     * from becoming an argument for an asynchronous base.
     */
    resolve: z
      .object({ path: z.string().min(1), field: z.string().min(1), as: z.string().min(1) })
      .strict()
      .optional(),
    /** Path template — `{entityType}` plus any binding named by `resolve.as`. */
    path: z.string().min(1),
    /** Fixed query parameters the API requires (e.g. `expand=fields`). */
    params: z.record(z.string(), z.string()).optional(),
    auth: z.object({ type: z.enum(['bearer', 'api-key', 'basic', 'none']) }).strict(),
    read: z
      .object({
        /** Path to the array in the response body, e.g. `value`. Exactly one of `items` and `item`. */
        items: z.string().min(1).optional(),
        /**
         * Path to ONE object in the response body, e.g. `user`; `$` is the
         * response itself. The read answers that object as a single record
         * (an endpoint such as `/me` that answers one object, not a list).
         * A path holding nothing is no record; one holding a list is an error.
         */
        item: z.string().min(1).optional(),
        /** Path to a record's id. A single object (`item`) that has none is the record `id: "item"`. */
        id: z.string().min(1),
        /** A nested bag whose keys are lifted to the row, e.g. `fields`. */
        flatten: z.string().min(1).optional(),
        /** Top-level keys to keep alongside the flattened bag. */
        lift: z.array(z.string().min(1)).optional(),
        /**
         * Row keys read from a path given as segments, for a nested key that
         * holds dots or an `@` (`{ link: ['item', '@api.link'] }`).
         */
        rename: z.record(z.string().min(1), z.array(z.string().min(1)).min(1)).optional(),
      })
      .strict()
      .refine((r) => (r.items === undefined) !== (r.item === undefined), {
        message: 'a read names where its records are with exactly one of "items" (a list) and "item" (one object)',
      }),
    /** Write shape — e.g. an API that wants the row under `fields`. */
    write: z
      .object({
        bodyWrap: z.string().min(1).optional(),
        /**
         * How a record is CHANGED. Absent: the engine refuses an update, as
         * before. `path` is appended to the collection path and may name
         * `{id}` (default `/{id}`); `bodyWrap` wraps the changed fields
         * (absent: sent as they are — an API whose update takes the bare
         * fields while its create wraps them).
         */
        update: engineUpdateSchema.optional(),
        /**
         * How a FILE is stored with a record. A write that carries `$files`
         * (an array of `File`) uploads each one with one request — `PUT` of
         * the bytes to `path` (a template; `{name}` is the file's name, made
         * safe, and `{entityType}` the entity type, URL-encoded as one
         * segment) — then writes the record with `field` holding the JSON list
         * `[{ url, name, type }]` (`url` is the file's server-relative
         * address, `type` is `image`, `video` or `file`). A file over
         * `maxBytes` is refused before anything is sent, naming the file.
         * `paths` (optional) names another `path` template per entity type: a
         * write to that entity type stores its files there instead of `path`.
         * A path may also name a configuration value, such as `{uploadFolder}`;
         * an empty value cannot stand for a path segment, so a path like
         * `/{uploadFolder}/{entityType}` needs a non-empty `uploadFolder`.
         */
        upload: z
          .object({
            path: z.string().min(1),
            paths: z.record(z.string(), z.string().min(1)).optional(),
            field: z.string().min(1),
            maxBytes: z.number().int().positive(),
            /** Another `maxBytes` per entity type (like `paths`): the files of a write to that entity type may be this large. */
            maxBytesByType: z.record(z.string(), z.number().int().positive()).optional(),
            /** A query string (`name=value`) added to the address each file is PUT to (an API's name-conflict policy, say). */
            query: z.string().min(1).optional(),
            /**
             * The keys of the PUT's JSON answer that say what was stored. Absent keys: `id`, `name`, `url`
             * (`url` is the file's absolute address; its path becomes the stored `url`).
             */
            response: z
              .object({ id: z.string().min(1).optional(), name: z.string().min(1).optional(), address: z.string().min(1).optional() })
              .strict()
              .optional(),
            /**
             * Needed by `$images` (picture columns): the JSON object stored in the record's picture column, one string
             * template per key, filled with `{name}` (stored file name), `{origin}` and `{path}` (of the stored address)
             * and `{alt}`. A key whose template names `{alt}` is left out when no alt text was given.
             */
            pictureValue: z.record(z.string().min(1), z.string()).optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    /**
     * How the engine query (filter, sort, limit, offset, search) is put to
     * the foreign API, and how its next page is followed. Every part is
     * optional; what the declaration does not map is applied in the browser
     * after the read, as before.
     */
    query: engineQuerySchema.optional(),
    /**
     * A SEARCH the API answers to a POST with a query body (a search service
     * that takes `{ requests: [...] }`, not a collection read). With it, a
     * query that carries `search` (the text) is sent as `method path` with
     * `body`, a JSON template whose strings fill `{q}` (the text, quotes
     * removed), `{from}` and `{size}` (a string that is only one of those two
     * becomes a number) and the connection's settings. The rows are the list
     * at `items` in the answer; each row key of `map` is read from the hit at
     * its path (the hit's id is the key `id`). `more` names a boolean in the
     * answer that says more hits exist; the next page is read (`from` moves by
     * `pageSize`) until the query's limit is met, `more` is false or
     * `maxPages` pages were read. Without `search` text no request is sent.
     * A search text that is a JSON OBJECT (`{"day":"2026-12-10","rooms":["a@b.c"]}`)
     * is not quoted-stripped: each key is bound as `{key}` in the body — a
     * string that is only `{key}` becomes the key's JSON value (array,
     * number, object), a `{key}` inside a longer string its text.
     */
    search: z
      .object({
        method: z.literal('POST'),
        path: z.string().min(1),
        body: z.unknown(),
        items: z.string().min(1),
        map: z.record(z.string(), z.string().min(1)),
        more: z.string().min(1).optional(),
        /** The keys a JSON-object search text may bind. Without it every key that is not `q`/`size` or a connection setting is accepted. */
        args: z.array(z.string().regex(/^\w+$/)).optional(),
        pageSize: z.number().int().positive().optional(),
        maxPages: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
    /**
     * Fields the list read does not carry but one read per row does (an API that
     * returns `birthday` only from `/users/{id}?$select=birthday`). For each
     * row that passes `when`, `path` (filled from the row's text values) is
     * read and the named `fields` are copied into the row ('' when the API has
     * none). With `batch` the reads go as JSON batches (`POST path`, `size`
     * requests each, a `/$batch` endpoint); without, one GET per row. At most
     * `max` rows are read (default 200). Answers are kept per row id for the
     * engine's life.
     */
    enrich: z
      .object({
        path: z.string().min(1),
        fields: z.array(z.string().min(1)).min(1),
        when: z.object({ field: z.string().min(1), equals: z.union([z.string(), z.number(), z.boolean()]) }).strict().optional(),
        batch: z.object({ path: z.string().min(1), size: z.number().int().min(1).max(20).optional() }).strict().optional(),
        max: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
    /**
     * Named value transforms, resolved against the runtime's closed registry.
     * `json-url` reads a JSON object value and joins the two members `parts` names
     * (`[originKey, pathKey]`) into one address.
     */
    transforms: z
      .array(z.object({ field: z.string().min(1), use: z.string().min(1), parts: z.array(z.string().min(1)).length(2).optional() }).strict())
      .optional(),
    /**
     * Fields whose value is the URL of a picture the API serves only with the
     * connection's token. The runner fetches it with that token and binds a
     * `blob:` (or `data:`) URL in its place. The token goes only to the
     * declared host: `via` (a path on that host naming `{url}` or
     * `{urlBase64Url}`) is how a URL on another host is reached; without
     * `via`, a URL on another host is left as it is.
     */
    media: z
      .object({
        fields: z.array(z.string().min(1)).min(1).optional(),
        /**
         * Pictures a row does not store but the API serves by the row's own
         * key (a person's photo at `/users/{id}/photo/$value`): for each row
         * `field` becomes the blob: URL of `path` on the declared host, `{key}`
         * filled from the row's text values ('' when the API has none, e.g. 404).
         */
        derived: z.array(z.object({ field: z.string().min(1), path: z.string().min(1), lazy: z.boolean().optional() }).strict()).optional(),
        via: z.string().min(1).optional(),
        /**
         * A signed download address the API hands out in JSON. A redirect to
         * such an address (a file endpoint that answers 302 to a storage host's
         * download page) carries no CORS header, so a browser cannot read
         * it. With `downloadUrl`, the picture is first looked up at `via`
         * (a path on the declared host naming `{url}` or `{urlBase64Url}`,
         * answering JSON), the address is read from `path` (the key's segments
         * in the answer, for a key that holds dots or an `@`; a segment of
         * digits picks a list element) and fetched WITHOUT the token; that
         * address is CORS-enabled. An address under the declared host and base
         * path is not a signed one: it is fetched with the token. A failed
         * lookup, or an address that is refused, falls back to the media `via`.
         */
        downloadUrl: z
          .object({
            via: z.string().min(1),
            path: z.array(z.string().min(1)).min(1),
            /**
             * Fetch a smaller rendition instead of the file: a list card needs a few KB, not the original. `via` is
             * the lookup that answers it (it names `{url}` or `{urlBase64Url}`, and `{size}`, filled with `size`; it
             * also answers the file's signed address at the main `path`), `path` the segments where its address is
             * read (`{size}` filled). A file with no such rendition (a vector picture, an animation) is fetched whole.
             * `content` is a path on the declared host that answers the rendition ITSELF (it names `{url}` or
             * `{urlBase64Url}`, and may name `{size}`): read with the token when the looked-up address is refused, as it
             * is by an API that stopped signing its addresses.
             */
            thumbnail: z
              .object({ size: z.string().min(1), via: z.string().min(1), path: z.array(z.string().min(1)).min(1), content: z.string().min(1).optional() })
              .strict()
              .optional(),
          })
          .strict()
          .optional(),
        maxBytes: z.number().int().positive().optional(),
        /**
         * Hosts the picture's address may REDIRECT to (a signed download URL:
         * a file endpoint that answers 302 to the tenant's storage host).
         * Templates like `host` (`{storageHost}`); the
         * build adds their origins to `connect-src`, or the browser blocks
         * the redirect. The token is not sent there: a browser drops
         * `Authorization` on a cross-origin redirect.
         */
        hosts: z.array(z.string().min(1)).optional(),
        /**
         * File extensions (without the dot, any case) a value's path must end in
         * to be fetched. A field that holds a picture's address in some rows and
         * another address in others (a library file's `webUrl` against a list
         * item's page) names the picture extensions here; a value of any other
         * kind is left as it is. Absent: every address is fetched.
         */
        extensions: z.array(z.string().min(1)).optional(),
        /**
         * The origin (a template like `host`: `https://{storageHost}`) a
         * picture's PATH is read from. A site moved between hosts keeps the old
         * host in the address its image columns store (`http://localhost:3003/…`):
         * the path is right, the host is stale. With `rebase`, an address on any
         * other origin is read from this one (path and query kept). Absent: the
         * address is used as written.
         */
        rebase: z.string().min(1).optional(),
        /**
         * Fields that hold a JSON list of `{ url, name, … }` (the files of a
         * record, see `write.upload`): each `url` is fetched like a media
         * field's value (any file type) and replaced by a `blob:` URL.
         */
        jsonFields: z.array(z.string().min(1)).optional(),
        /**
         * Each entry of a `jsonFields` list also carries `address`, the file's own absolute address (`rebase` applied; no
         * token goes there, the visitor's browser opens it as any link), and, where `downloadUrl.thumbnail` is declared and the entry's `type` is not
         * `image`, `thumbnail`: a lazy token for that rendition alone (`''` when the API has none, never the file). A
         * video or a document is then opened from `address`; `url` is bound as before. Both replace a stored value of the same name.
         */
        fileAddress: z.boolean().optional(),
        /**
         * Fields (of `fields` and `jsonFields`) whose pictures are fetched only when a block asks for them (it scrolls near the
         * viewport): the row carries a lazy token (`pwlazy:<n>`, see `loadLazyMedia`) in the value's place.
         */
        lazy: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    // A declaration may not take a whole address from a bound value.
    const check = (template: unknown, path: (string | number)[], what: string): void => {
      const reason = typeof template === 'string' ? wholeAddressProblem(template, what) : undefined
      if (reason) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: reason })
    }
    check(d.search?.path, ['search', 'path'], 'search.path')
    check(d.enrich?.path, ['enrich', 'path'], 'enrich.path')
    check(d.enrich?.batch?.path, ['enrich', 'batch', 'path'], 'enrich.batch.path')
    d.media?.derived?.forEach((dv, i) => check(dv.path, ['media', 'derived', i, 'path'], `media.derived[${i}].path`))
    const walk = (v: unknown, at: (string | number)[], key: string): void => {
      if (typeof v === 'string') {
        if (ADDRESS_KEY.test(key)) check(v, at, at.join('.'))
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...at, i], key))
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, [...at, k], k)
    }
    walk(d.search?.body, ['search', 'body'], '')
  })

const connectorEntityFieldBase = {
  name: z.string().min(1),
  label: z.string().optional(),
  required: z.boolean().optional(),
}

export const ConnectorEntityFieldSchema = z.union([
  z.object({ ...connectorEntityFieldBase, type: z.enum(['text', 'number', 'boolean', 'date']) }).strict(),
  z
    .object({ ...connectorEntityFieldBase, type: z.literal('relation'), targetTypeId: z.string().min(1).optional() })
    .strict(),
])

export const ConnectorEntityDeclarationSchema = z
  .object({
    entityType: z.string().min(1),
    displayName: z.string().optional(),
    fields: z.array(ConnectorEntityFieldSchema),
  })
  .strict()

export const AtomFileManifestSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(ATOM_KINDS),
    version: z.string().min(1),
    name: z.string().min(1),
    state: z.enum(['stable', 'beta', 'alpha', 'deprecated', 'experimental']),
    category: z.string().optional(),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
    knowledge: AtomManifestKnowledgeSchema,
    definition: AtomBlockDefinitionMetadataSchema.optional(),
    config: AtomManifestConfigSchema.optional(),
    theme: surfaceThemeSchema.optional(),
    // a ui-appearance atom's own dark variant (appearance.md): the tokens it
    // sets override the derived dark palette.
    darkTheme: surfaceThemeSchema.optional(),
    // a ui-appearance atom may name the theme it builds on (appearance §3.5): its
    // own token sets are laid over that theme's, so it writes only what differs.
    extends: z.string().min(1).optional(),
    // connector/provider payload. `connection` + `configSchema`
    // describe data already in production; `scopes` is the new declaration.
    connection: z.string().min(1).optional(),
    configSchema: AtomManifestConfigSchema.optional(),
    scopes: z.array(AtomScopeDeclarationSchema).optional(),
    // a connector atom may state its engine rather than
    // compile one. Absent, the atom behaves exactly as before.
    engine: engineDeclarationSchema.optional(),
    // the entities a connector serves and the fields of their rows.
    entities: z.array(ConnectorEntityDeclarationSchema).optional(),
    // Fork origin: absent = an original atom.
    forkedFrom: atomForkOriginSchema.optional(),
  })
  .strict()
