/**
 * The zod schema of `identity-provider.ts` (tooling only: `@pwfabric/contracts/schemas`).
 */
import { z } from 'zod'
import { insecureTokenUrlReason } from './secure-url.js'
import {
  DEFAULT_IDENTITY_PROVIDER_PROFILE,
  IDENTITY_PROVIDER_CLIENT_AUTH,
  IDENTITY_PROVIDER_CLIENT_TYPES,
  IDENTITY_PROVIDER_KINDS,
  RESERVED_AUTHORIZE_PARAMS,
} from './identity-provider.js'

/** An address that receives a token, a code or a credential: https (http only on a loopback host). */
const url = z.string().url().max(500)
const secureUrl = (what: string) =>
  url.refine((v) => insecureTokenUrlReason(v, what) === undefined, { error: (issue) => insecureTokenUrlReason(String(issue.input), what) ?? `${what} is not allowed` })
const path = z.string().min(1).max(120)

export const IdentityProviderProfileSchema = z
  .object({
    subject: path.default('sub'),
    email: path.default('email'),
    name: path.default('name'),
  })
  .strict()

export const IdentityProviderEmailLookupSchema = z
  .object({
    url: secureUrl('emailLookup.url'),
    list: z.string().max(120).default(''),
    address: path.default('email'),
    primary: path.default('primary'),
    verified: path.default('verified'),
  })
  .strict()

/**
 * NO SECRET FIELD, ON PURPOSE. A confidential client's secret is written to the
 * host through its own endpoint and stored encrypted; `.strict()` makes an
 * attempt to put one here a parse error rather than a silent leak.
 */
export const IdentityProviderSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'a provider id is lower-case letters, digits and "-", starting with a letter'),
    label: z.string().min(1).max(80),
    labelKey: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,79}$/).optional(),
    kind: z.enum(IDENTITY_PROVIDER_KINDS),
    clientType: z.enum(IDENTITY_PROVIDER_CLIENT_TYPES).default('public'),
    clientId: z.string().min(1).max(200),
    issuer: secureUrl('issuer').optional(),
    authorizeUrl: secureUrl('authorizeUrl').optional(),
    tokenUrl: secureUrl('tokenUrl').optional(),
    userinfoUrl: secureUrl('userinfoUrl').optional(),
    scopes: z.array(z.string().min(1).max(200).regex(/^[^\s,]+$/, 'a scope has no space or comma')).default([]),
    scopeSeparator: z.enum([' ', ',']).default(' '),
    pkce: z.boolean().default(true),
    authorizeParams: z.record(z.string().min(1).max(60), z.string().max(500)).default({}),
    clientAuth: z.enum(IDENTITY_PROVIDER_CLIENT_AUTH).default('body'),
    refresh: z.boolean().default(true),
    trustEmail: z.boolean().default(false),
    profile: IdentityProviderProfileSchema.default({ ...DEFAULT_IDENTITY_PROVIDER_PROFILE }),
    emailLookup: IdentityProviderEmailLookupSchema.optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    const bad = (key: string, message: string): void => {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message })
    }
    if (p.id === 'password') bad('id', '"password" is the built-in method, not a provider id')
    if (p.kind === 'oidc') {
      if (!p.issuer) bad('issuer', 'an oidc provider names its issuer')
      if (p.emailLookup) bad('emailLookup', 'emailLookup is for oauth2 providers; an oidc profile carries its e-mail')
    } else {
      if (p.issuer) bad('issuer', 'an oauth2 provider has no issuer; state authorizeUrl, tokenUrl and userinfoUrl')
      for (const key of ['authorizeUrl', 'tokenUrl', 'userinfoUrl'] as const) {
        if (!p[key]) bad(key, `an oauth2 provider states its ${key}`)
      }
    }
    if (p.clientType === 'public' && !p.pkce) bad('pkce', 'a public client has no secret: it must use PKCE')
    if (p.clientType === 'public' && p.clientAuth !== 'body') bad('clientAuth', 'a public client sends no secret, so clientAuth does not apply')
    for (const key of Object.keys(p.authorizeParams)) {
      if ((RESERVED_AUTHORIZE_PARAMS as readonly string[]).includes(key)) bad('authorizeParams', `"${key}" is set by the flow; it cannot be an extra authorize parameter`)
    }
  })
