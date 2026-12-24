/**
 * Where each schema comes from, and the reference schema it must agree with.
 *
 * GENERATED entries are derived from a zod schema in
 * `@pwfabric/contracts`. A zod schema can carry rules a
 * JSON Schema cannot (a refinement is a function), and some rules a refinement
 * states CAN be written declaratively; `patch` adds exactly those, so the
 * published JSON Schema and the reference schema accept and refuse the same
 * documents. Rules neither form can express are listed in the format's
 * document under "Rules beyond the schema".
 *
 * TWINS are the reference check the conformance test runs next to the JSON
 * Schema: every example must be accepted (valid/) or refused (invalid/) by
 * BOTH. A schema with no twin is hand-written from the format's behaviour and
 * is checked by the JSON Schema alone; its document says so.
 */
import {
  AppearanceConfigSchema,
  AtomFileManifestSchema,
  MediaDeclarationSchema,
  ProjectIdentitySchema,
  PwpackIdentitySchema,
  persistenceCapabilityConfigSchema,
  surfaceThemeSchema,
} from '@pwfabric/contracts/schemas'

/** The atom manifest, narrowed to the kinds one document covers. */
function atomManifestOfKinds(kinds) {
  return (doc) => {
    const parsed = AtomFileManifestSchema.safeParse(doc)
    return parsed.success && kinds.includes(parsed.data.kind)
  }
}

/** The kind discriminator a per-kind atom manifest document adds. */
function kindPatch(kinds) {
  return (schema) => {
    schema.properties.kind = kinds.length === 1 ? { const: kinds[0] } : { enum: [...kinds] }
    return schema
  }
}

/**
 * `app/definitions/auth.json` may carry `access` beside the identity; a reader
 * splits it off before parsing the identity (which is strict).
 */
function identityWithoutAccess(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false
  const { access, ...identity } = doc
  if (!accessMatchesKnown(access)) return false
  return ProjectIdentitySchema.safeParse(identity).success
}

/**
 * The engine reads a rule's `match` only as `{ field, equals: "$caller.email" | "$caller.id" }`;
 * any other form makes the rule invalid (pwf validate reports it). The identity schema does
 * not carry `access`, so the twin states that one rule itself.
 */
function accessMatchesKnown(access) {
  if (!access || typeof access !== 'object' || !Array.isArray(access.rules)) return true
  return access.rules.every((r) => {
    if (r && typeof r === 'object' && r.aggregate !== undefined && !aggregateOptionsKnown(r.aggregate)) return false
    if (!r || typeof r !== 'object' || r.match === undefined) return true
    const m = r.match
    return !!m && typeof m === 'object' && !Array.isArray(m) &&
      typeof m.field === 'string' && m.field.length > 0 &&
      (m.equals === '$caller.email' || m.equals === '$caller.id') &&
      Object.keys(m).every((k) => k === 'field' || k === 'equals')
  })
}

/** A rule's `aggregate` is `{ fields: string[], minGroup?: whole number >= 1 }` and nothing else. */
function aggregateOptionsKnown(agg) {
  return !!agg && typeof agg === 'object' && !Array.isArray(agg) &&
    Array.isArray(agg.fields) && agg.fields.every((f) => typeof f === 'string' && f.length > 0) &&
    (agg.minGroup === undefined || (Number.isInteger(agg.minGroup) && agg.minGroup >= 1)) &&
    Object.keys(agg).every((k) => k === 'fields' || k === 'minGroup')
}

/** Topology rules the identity's refinement states, written declaratively. */
function identityPatch(schema) {
  schema.properties.access = {
    description:
      'Optional roles and row rules that travel beside the identity. Not part of the identity itself; a reader removes it before validating the identity.',
    type: 'object',
    properties: {
      roles: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 120 } },
      rules: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            subject: { type: 'string', minLength: 1, maxLength: 120 },
            model: { type: 'string', minLength: 1, maxLength: 120 },
            rule: { type: 'string', minLength: 1, maxLength: 500 },
            aggregate: {
              description:
                'Options of the aggregate verb: the fields a count, sum or groupBy may use, and the smallest group a grouped answer shows.',
              type: 'object',
              properties: {
                fields: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 120 } },
                minGroup: { type: 'integer', minimum: 1 },
              },
              required: ['fields'],
              additionalProperties: false,
            },
            match: {
              type: 'object',
              properties: {
                field: { type: 'string', minLength: 1, maxLength: 120 },
                equals: { type: 'string', enum: ['$caller.email', '$caller.id'] },
              },
              required: ['field', 'equals'],
              additionalProperties: false,
            },
          },
          required: ['subject', 'model', 'rule'],
        },
      },
    },
  }
  schema.allOf = [
    {
      if: { properties: { topology: { const: 'external' } }, required: ['topology'] },
      then: {
        required: ['issuer'],
        properties: {
          methods: { maxItems: 0 },
          providers: { maxItems: 0 },
        },
      },
      else: { not: { required: ['issuer'] } },
    },
  ]
  return schema
}

const safe = (zod) => (doc) => zod.safeParse(doc).success

/**
 * The declaration's `file` is checked by a refinement; the same rule as a
 * pattern: `media/<name>`, one name with no `/`, backslash or NUL, not `.`,
 * `..` or `provenance.json`.
 */
function mediaFilePatch(schema) {
  schema.properties.file = {
    type: 'string',
    description: 'Path of the bytes from the pack root: media/<name>, the form of media/provenance.json items[].path.',
    pattern: '^media/(?!\\.{1,2}$)(?!provenance\\.json$)[^/\\\\\\u0000]+$',
  }
  return schema
}

/**
 * A manifest's `definition.origins` entries are checked by a refinement (the
 * value must equal its own URL origin); the same rule as a pattern: http(s),
 * a lower-case host or a bracketed IPv6 address, an optional port, nothing
 * after. A `script` origin is exact (BLOCK_ORIGIN_PATTERN); every other
 * directive also takes a host that starts with the CSP wildcard `*.` before a
 * domain of at least two labels (BLOCK_ORIGIN_WILDCARD_PATTERN). A default
 * port (`:443` on https) and an IP-like host after `*.` (`https://*.10.0.0.1`)
 * pass the pattern and are refused by the reference reader; block-manifest
 * "Rules beyond the schema".
 */
export const BLOCK_ORIGIN_PATTERN = '^https?://(?:[a-z0-9-]+(?:\\.[a-z0-9-]+)*|\\[[0-9a-f:.]+\\])(?::[0-9]{1,5})?$'
export const BLOCK_ORIGIN_WILDCARD_PATTERN =
  '^https?://(?:\\*\\.[a-z0-9-]+(?:\\.[a-z0-9-]+)+|[a-z0-9-]+(?:\\.[a-z0-9-]+)*|\\[[0-9a-f:.]+\\])(?::[0-9]{1,5})?$'

/**
 * A declared engine's `read` names its records with exactly one of `items` (a
 * list) and `item` (one object): a refinement in the reference schema, stated
 * here declaratively.
 */
function engineReadPatch(schema) {
  const read = schema.properties.engine?.properties?.read
  if (read) read.oneOf = [{ required: ['items'] }, { required: ['item'] }]
  return schema
}

/**
 * The origin patterns on `definition.origins`, which every atom manifest
 * shares, then the kind. And `is` of a message lists the values of the prop
 * `when` names, so it needs `when`: a refinement in the reference schema.
 */
function originsPatch(kinds) {
  return (schema) => {
    schema.properties.definition.properties.messages.items.dependentRequired = { is: ['when'] }
    const origins = schema.properties.definition.properties.origins
    for (const [name, directive] of Object.entries(origins.properties)) {
      directive.items.pattern = name === 'script' ? BLOCK_ORIGIN_PATTERN : BLOCK_ORIGIN_WILDCARD_PATTERN
    }
    return kindPatch(kinds)(schema)
  }
}

/** Schemas derived from contracts. Key = schema name (file `schemas/<name>.schema.json`). */
export const GENERATED = {
  'pwpack-format': {
    title: 'pwpack.json',
    description: 'The identity file at the root of a pwpack folder.',
    zod: PwpackIdentitySchema,
    from: 'PwpackIdentitySchema',
  },
  'block-manifest': {
    title: 'Block atom manifest',
    description: 'The manifest.json beside a block atom (atoms/blocks/<category>/<name>/manifest.json).',
    zod: AtomFileManifestSchema,
    from: 'AtomFileManifestSchema (kind "block")',
    patch: originsPatch(['block']),
  },
  'capability-manifest': {
    title: 'Capability atom manifest',
    description: 'The manifest.json beside a capability atom (atoms/capabilities/<name>/manifest.json).',
    zod: AtomFileManifestSchema,
    from: 'AtomFileManifestSchema (kind "capability")',
    patch: originsPatch(['capability']),
  },
  'connector-manifest': {
    title: 'Connector atom manifest',
    description: 'The manifest of a connector or provider atom: its connection name, configuration fields, delegated scopes and engine declaration.',
    zod: AtomFileManifestSchema,
    from: 'AtomFileManifestSchema (kind "connector" or "provider")',
    patch: (schema) => engineReadPatch(originsPatch(['connector', 'provider'])(schema)),
  },
  appearance: {
    title: 'Appearance configuration',
    description: "An app's or a page's appearance: token set, dark variant, mode policy and brand assets.",
    zod: AppearanceConfigSchema,
    from: 'AppearanceConfigSchema',
  },
  'definitions.auth': {
    title: 'app/definitions/auth.json',
    description: 'Who may enter the app: the identity declaration, optionally with access roles and rules.',
    zod: ProjectIdentitySchema,
    from: 'ProjectIdentitySchema (+ topology rules, + access)',
    patch: identityPatch,
  },
  'pwpack-format.media-declaration': {
    title: 'app/media/<key>.json',
    description: 'One media declaration: which image or file an app needs and which page slots its address goes into. No bytes; `file` names media/<name>.',
    zod: MediaDeclarationSchema,
    from: 'MediaDeclarationSchema',
    patch: mediaFilePatch,
  },
  'data-protocol': {
    title: 'Persistence capability configuration',
    description: "The data a page declares: its data sources, initial state and behaviours (the platform/persistence capability's config).",
    zod: persistenceCapabilityConfigSchema,
    from: 'persistenceCapabilityConfigSchema',
  },
}

/** The reference check per schema name. Absent = no reference schema exists. */
export const TWINS = {
  'pwpack-format': safe(PwpackIdentitySchema),
  'pwpack-format.media-declaration': safe(MediaDeclarationSchema),
  'block-manifest': atomManifestOfKinds(['block']),
  'capability-manifest': atomManifestOfKinds(['capability']),
  'connector-manifest': atomManifestOfKinds(['connector', 'provider']),
  appearance: safe(AppearanceConfigSchema),
  // Hand-written from the full token vocabulary; the reference schema is the
  // narrower legacy one. See appearance.md, "Differences".
  'appearance.theme': safe(surfaceThemeSchema),
  'definitions.auth': identityWithoutAccess,
  'data-protocol': safe(persistenceCapabilityConfigSchema),
}
