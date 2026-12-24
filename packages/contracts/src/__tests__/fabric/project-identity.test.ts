/**
 * ProjectIdentity — the declaration must refuse to be ambiguous.
 *
 * The defaults are the easy half. What is worth testing is the half that says
 * no: a project which names an issuer AND login buttons has not decided who
 * runs its login, and every layer downstream — the runner building an
 * authorize URL, the API validating a token, the canvas drawing a card — would
 * have to guess differently. That guess is the bug class this contract exists
 * to end, so it fails at parse.
 *
 * @module @pwfabric/contracts/__tests__/fabric/project-identity
 */

import { describe, it, expect } from 'vitest'
import { registrationOf, ANONYMOUS_IDENTITY, IDENTITY_METHODS, IDENTITY_TOPOLOGIES, discoveryUrlOf } from '../../fabric/project-identity.js'
import { ProjectIdentitySchema, ProjectIdentityIssuerSchema, IdentityMethodSchema } from '../../fabric/project-identity.schema.js'

describe('ProjectIdentitySchema', () => {
  it('an empty declaration is an anonymous app, not an error', () => {
    const parsed = ProjectIdentitySchema.parse({})
    expect(parsed).toEqual(ANONYMOUS_IDENTITY)
  })

  it('defaults the claim names to the OIDC standard', () => {
    const parsed = ProjectIdentitySchema.parse({ required: true, methods: ['password'] })
    expect(parsed.claims).toEqual({ subject: 'sub', email: 'email', name: 'name' })
    // Roles are absent rather than defaulted: an app can have authenticated
    // visitors and no roles at all, and inventing a claim name would make
    // every token look like it failed to carry one.
    expect(parsed.claims.roles).toBeUndefined()
  })

  it('accepts the app door with login methods', () => {
    const parsed = ProjectIdentitySchema.parse({
      required: true,
      topology: 'app',
      methods: ['password'],
      providers: [{ id: 'alpha', label: 'Alpha', kind: 'oidc', clientId: 'c', issuer: 'https://id.example' }],
    })
    expect(parsed.methods).toEqual(['password'])
    expect(parsed.providers.map((p) => p.id)).toEqual(['alpha'])
    expect(parsed.issuer).toBeUndefined()
  })

  it('records a required sign-in with no method chosen yet — that is a question, not an error', () => {
    // This WAS refused, for one day, and it broke the pipeline it exists to
    // serve: a brief saying "customers must log in" makes the distiller set
    // `required` before anyone has picked the buttons, so every such plan
    // failed to parse. A plan under construction must be able to hold an
    // unanswered slot; the middleware, the runner's gate and the canvas card
    // are the three places that then ask the author to finish the thought.
    const r = ProjectIdentitySchema.safeParse({ required: true, methods: [] })
    expect(r.success).toBe(true)
    expect(r.success && r.data.methods).toEqual([])
  })

  it('accepts an external issuer and derives nothing it was not told', () => {
    const parsed = ProjectIdentitySchema.parse({
      required: true,
      topology: 'external',
      issuer: { issuer: 'https://id.grocer.example', clientId: 'app-1' },
    })
    expect(parsed.issuer?.scopes).toEqual(['openid', 'profile', 'email'])
    // Endpoints stay absent — discovery answers them at call time, and
    // guessing a vendor's URL shape here is exactly the hardcode that made
    // one tenant the only identity an app could have.
    expect(parsed.issuer?.authorizeUrl).toBeUndefined()
    expect(parsed.issuer?.jwksUri).toBeUndefined()
  })

  it('refuses external identity with no issuer', () => {
    const r = ProjectIdentitySchema.safeParse({ topology: 'external' })
    expect(r.success).toBe(false)
    expect(r.success === false && r.error.issues[0]?.path).toEqual(['issuer'])
  })

  it('refuses the two topologies at once, from either side', () => {
    const issuerOnPlatform = ProjectIdentitySchema.safeParse({
      topology: 'app',
      issuer: { issuer: 'https://id.grocer.example', clientId: 'app-1' },
    })
    const methodsOnExternal = ProjectIdentitySchema.safeParse({
      topology: 'external',
      methods: ['password'],
      issuer: { issuer: 'https://id.grocer.example', clientId: 'app-1' },
    })
    expect(issuerOnPlatform.success).toBe(false)
    expect(methodsOnExternal.success).toBe(false)
  })

  it('rejects an unknown login method rather than passing it through', () => {
    // The set is closed because the host's own door implements exactly
    // these; an unknown one would render a button that authenticates nobody.
    expect(ProjectIdentitySchema.safeParse({ methods: ['okta'] }).success).toBe(false)
    expect(IDENTITY_METHODS).toEqual(['password'])
  })

  it('names the two topologies app and external — platform is gone', () => {
    expect(IDENTITY_TOPOLOGIES).toEqual(['app', 'external'])
    expect(ProjectIdentitySchema.parse({}).topology).toBe('app')
    expect(ProjectIdentitySchema.safeParse({ topology: 'platform' }).success).toBe(false)
  })

  it('accepts the password door beside a provider', () => {
    const parsed = ProjectIdentitySchema.parse({
      required: true,
      methods: ['password'],
      providers: [{ id: 'alpha', label: 'Alpha', kind: 'oidc', clientId: 'c', issuer: 'https://id.example' }],
    })
    expect(parsed.methods).toEqual(['password'])
    expect(parsed.providers).toHaveLength(1)
  })

  it('no longer knows the two vendor-named methods (they are generic providers now)', () => {
    const named = [['goo', 'gle'].join(''), ['git', 'hub'].join('')]
    for (const m of named) {
      expect(ProjectIdentitySchema.safeParse({ methods: [m] }).success).toBe(false)
      expect(IdentityMethodSchema.safeParse(m).success).toBe(false)
    }
  })

  it('refuses a vendor account method: it is an external issuer now (4.0.0)', () => {
    const vendor = ['phi', 'webs'].join('')
    expect(ProjectIdentitySchema.safeParse({ methods: [vendor] }).success).toBe(false)
    expect(IdentityMethodSchema.safeParse(vendor).success).toBe(false)
  })

  it('refuses `host`, a pre-1.0 method name', () => {
    expect(ProjectIdentitySchema.safeParse({ methods: ['host'] }).success).toBe(false)
    expect(IdentityMethodSchema.safeParse('host').success).toBe(false)
  })
})

describe('ProjectIdentitySchema — providers', () => {
  const alpha = { id: 'alpha', label: 'Alpha', kind: 'oidc', clientId: 'c', issuer: 'https://id.example' }

  it('refuses a provider id declared twice', () => {
    const r = ProjectIdentitySchema.safeParse({ providers: [alpha, alpha] })
    expect(r.success).toBe(false)
    expect(r.success === false && r.error.issues[0]?.path).toEqual(['providers', 1, 'id'])
  })

  it('refuses providers on an external issuer', () => {
    const r = ProjectIdentitySchema.safeParse({
      topology: 'external',
      issuer: { issuer: 'https://id.grocer.example', clientId: 'app-1' },
      providers: [alpha],
    })
    expect(r.success).toBe(false)
    expect(r.success === false && r.error.issues.some((i) => i.path[0] === 'providers')).toBe(true)
  })

  it('refuses the removed connections member', () => {
    expect(ProjectIdentitySchema.safeParse({ methods: ['password'], connections: { password: { owner: 'own' } } }).success).toBe(false)
  })
})

describe('discoveryUrlOf', () => {
  it('builds the standard document address and tolerates a trailing slash', () => {
    expect(discoveryUrlOf('https://id.grocer.example')).toBe(
      'https://id.grocer.example/.well-known/openid-configuration'
    )
    expect(discoveryUrlOf('https://id.grocer.example/')).toBe(
      'https://id.grocer.example/.well-known/openid-configuration'
    )
  })
})

describe('registration — who may make an account', () => {
  it('is what the app declares; else closed when sign-in is required, open when it is not', () => {
    expect(registrationOf({ required: true })).toBe('closed')
    expect(registrationOf({ required: false })).toBe('open')
    expect(registrationOf({})).toBe('open')
    expect(registrationOf({ required: true, registration: 'open' })).toBe('open')
    expect(registrationOf({ required: false, registration: 'invite' })).toBe('invite')
    expect(registrationOf({ required: true, registration: 'nonsense' })).toBe('closed')
  })

  it('the identity schema takes it, and only the three values', () => {
    expect(ProjectIdentitySchema.safeParse({ methods: ['password'], registration: 'invite' }).success).toBe(true)
    expect(ProjectIdentitySchema.safeParse({ methods: ['password'], registration: 'anyone' }).success).toBe(false)
  })
})

describe('ProjectIdentityIssuerSchema — what an app declares for an external issuer', () => {
  const base = { issuer: 'https://id.example', clientId: 'spa' }

  it('takes signing out at the issuer as a yes or as the endpoint, which receives an ID token and so is https', () => {
    const base = { issuer: 'https://id.example.test', clientId: 'spa' }
    for (const endSession of [true, false, 'https://id.example.test/logout?x=1', 'http://localhost:4000/logout']) {
      expect(ProjectIdentityIssuerSchema.parse({ ...base, endSession }).endSession).toBe(endSession)
    }
    expect(ProjectIdentityIssuerSchema.parse(base)).not.toHaveProperty('endSession')
    for (const endSession of ['http://id.example.test/logout', 'javascript:alert(1)', '/logout', 'true', '', 1]) {
      expect(ProjectIdentityIssuerSchema.safeParse({ ...base, endSession }).success).toBe(false)
    }
  })

  it('keeps the door scope, the resource indicator, the API base and the refresh choice', () => {
    const parsed = ProjectIdentityIssuerSchema.parse({
      ...base,
      doorScope: 'door.use',
      resource: 'https://api.example.com',
      apiBase: 'https://api.example.com/v1',
      refresh: false,
    })
    expect(parsed).toMatchObject({ doorScope: 'door.use', resource: 'https://api.example.com', apiBase: 'https://api.example.com/v1', refresh: false })
  })

  it('all of them are optional, and a base that is not an address is refused', () => {
    expect(ProjectIdentityIssuerSchema.parse(base)).toMatchObject({ scopes: ['openid', 'profile', 'email'] })
    expect(ProjectIdentityIssuerSchema.safeParse({ ...base, apiBase: 'not an address' }).success).toBe(false)
    expect(ProjectIdentityIssuerSchema.safeParse({ ...base, resource: '' }).success).toBe(false)
  })
})
