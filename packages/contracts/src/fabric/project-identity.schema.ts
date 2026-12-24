/**
 * The zod schemas of `project-identity.ts` (tooling only: `@pwfabric/<pkg>/schemas`).
 * The package root is zod-free, so the visitor bundle never loads zod.
 */
import { z } from 'zod'
import { insecureTokenUrlReason } from './secure-url.js'
import { IDENTITY_METHODS, IDENTITY_REGISTRATIONS, IDENTITY_TOPOLOGIES } from './project-identity.js'
import { IdentityProviderSchema } from './identity-provider.schema.js'

export const IdentityTopologySchema = z.enum(IDENTITY_TOPOLOGIES)

// ============================================================
// LOGIN METHODS (app topology only)

export const IdentityMethodSchema = z.enum(IDENTITY_METHODS)

// ============================================================
// PROVIDERS (third-party sign-in; see identity-provider.schema.ts)


/** An address that receives a token, a code or a credential: https (http only on a loopback host). */
const secureUrl = (what: string) =>
  z.string().url().max(500).refine((v) => insecureTokenUrlReason(v, what) === undefined, { error: (issue) => insecureTokenUrlReason(String(issue.input), what) ?? `${what} is not allowed` })

export const ProjectIdentityIssuerSchema = z
  .object({
    issuer: secureUrl('issuer'),
    clientId: z.string().min(1).max(200),
    scopes: z.array(z.string().min(1).max(200)).default(['openid', 'profile', 'email']),
    audience: z.string().max(500).optional(),
    doorScope: z.string().min(1).max(500).optional(),
    resource: z.string().min(1).max(500).optional(),
    apiBase: secureUrl('apiBase').optional(),
    refresh: z.boolean().optional(),
    authorizeUrl: secureUrl('authorizeUrl').optional(),
    tokenUrl: secureUrl('tokenUrl').optional(),
    jwksUri: secureUrl('jwksUri').optional(),
    endSession: z.union([z.boolean(), secureUrl('endSession')]).optional(),
  })
  .strict()

export const ProjectIdentityClaimsSchema = z
  .object({
    subject: z.string().min(1).max(120).default('sub'),
    email: z.string().min(1).max(120).default('email'),
    name: z.string().min(1).max(120).default('name'),
    roles: z.string().min(1).max(120).optional(),
  })
  .strict()

// ============================================================
// REGISTRATION — who may make an account

export const IdentityRegistrationSchema = z.enum(IDENTITY_REGISTRATIONS)

/**
 * WHAT IS REFUSED HERE IS CONTRADICTION, NOT INCOMPLETENESS.
 *
 * The two topologies are exclusive, and saying both is a declaration error
 * rather than a precedence puzzle. A project that names an issuer AND login
 * buttons has not decided who runs its login, and every layer downstream would
 * have to guess — which is the class of bug this whole contract exists to end.
 */
export const ProjectIdentitySchema = z
  .object({
    required: z.boolean().default(false),
    topology: IdentityTopologySchema.default('app'),
    methods: z.array(IdentityMethodSchema).default([]),
    registration: IdentityRegistrationSchema.optional(),
    providers: z.array(IdentityProviderSchema).default([]),
    issuer: ProjectIdentityIssuerSchema.optional(),
    claims: ProjectIdentityClaimsSchema.default({ subject: 'sub', email: 'email', name: 'name' }),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.topology === 'external') {
      if (value.providers.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['providers'],
          message: 'providers belong to the app door; an external issuer runs its own',
        })
      }
      if (!value.issuer) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['issuer'],
          message: 'external identity must name an issuer',
        })
      }
      if (value.methods.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['methods'],
          message: 'login methods belong to the app door; an external issuer runs its own',
        })
      }
      return
    }
    if (value.issuer) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['issuer'],
        message: 'app identity is brokered here; naming an issuer means topology "external"',
      })
    }
    const seen = new Set<string>()
    value.providers.forEach((provider, i) => {
      if (seen.has(provider.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['providers', i, 'id'], message: `provider id "${provider.id}" is declared twice` })
      }
      seen.add(provider.id)
    })
    // `required` with no method is NOT refused here, and that is deliberate.
    //
    // It was, for one day, and it broke the thing this contract exists to
    // serve: a brief saying "customers must log in" makes the distiller write
    // `required: true` before anybody has chosen the buttons, so every such
    // plan failed to parse. A plan is a document under construction and an
    // unanswered slot is a QUESTION — the same law `shell: null` follows.
    //
    // The state is refused where it is USED, not where it is stored: the
    // middleware answers 401 with an empty `methods` list, the runner's gate
    // disables its button and says no provider is declared, and the canvas
    // card reads "sign-in required, but no way in is offered". Three places
    // that can ask the author to finish the thought, instead of one that
    // refuses to record it.
  })
