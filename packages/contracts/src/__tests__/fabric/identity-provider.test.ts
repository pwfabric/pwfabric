import { describe, it, expect } from 'vitest'
import { IdentityProviderSchema } from '../../fabric/identity-provider.schema.js'

const oidc = { id: 'alpha', label: 'Alpha', kind: 'oidc', clientId: 'c-1', issuer: 'https://id.example' }
const oauth2 = {
  id: 'beta',
  label: 'Beta',
  kind: 'oauth2',
  clientId: 'c-2',
  authorizeUrl: 'https://id.example/authorize',
  tokenUrl: 'https://id.example/token',
  userinfoUrl: 'https://id.example/me',
}

describe('IdentityProviderSchema', () => {
  it('defaults an oidc provider: public client, PKCE, space-separated, standard claims, refresh kept', () => {
    expect(IdentityProviderSchema.parse(oidc)).toEqual({
      ...oidc,
      clientType: 'public',
      scopes: [],
      scopeSeparator: ' ',
      pkce: true,
      authorizeParams: {},
      clientAuth: 'body',
      refresh: true,
      trustEmail: false,
      profile: { subject: 'sub', email: 'email', name: 'name' },
    })
  })

  it('takes an oauth2 provider with its three addresses, a mapping, a comma separator and an e-mail lookup', () => {
    const p = IdentityProviderSchema.parse({
      ...oauth2,
      clientType: 'confidential',
      clientAuth: 'basic',
      scopes: ['read:user', 'user:email'],
      scopeSeparator: ',',
      pkce: false,
      authorizeParams: { allow_signup: 'false' },
      profile: { subject: 'data.id', email: 'data.mail', name: 'data.login' },
      emailLookup: { url: 'https://id.example/me/emails' },
    })
    expect(p.scopeSeparator).toBe(',')
    expect(p.emailLookup).toEqual({ url: 'https://id.example/me/emails', list: '', address: 'email', primary: 'primary', verified: 'verified' })
  })

  it('needs an issuer for oidc, and the three addresses (no issuer) for oauth2', () => {
    expect(IdentityProviderSchema.safeParse({ ...oidc, issuer: undefined }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oauth2, userinfoUrl: undefined }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oauth2, issuer: 'https://id.example' }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oidc, emailLookup: { url: 'https://id.example/e' } }).success).toBe(false)
  })

  it('a public client must use PKCE and sends no secret', () => {
    expect(IdentityProviderSchema.safeParse({ ...oidc, pkce: false }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oidc, clientAuth: 'basic' }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oidc, clientType: 'confidential', pkce: false }).success).toBe(true)
  })

  it('has no secret field: writing one is a parse error', () => {
    expect(IdentityProviderSchema.safeParse({ ...oidc, clientType: 'confidential', clientSecret: 'x' }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oidc, secret: 'x' }).success).toBe(false)
  })

  it('refuses a bad id, the built-in id, and parameters the flow owns', () => {
    for (const id of ['Alpha', '1a', 'a b', 'password', '']) expect(IdentityProviderSchema.safeParse({ ...oidc, id }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oidc, authorizeParams: { state: 'x' } }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oidc, authorizeParams: { prompt: 'login' } }).success).toBe(true)
  })

  it('a scope has no space or comma in it', () => {
    expect(IdentityProviderSchema.safeParse({ ...oidc, scopes: ['a b'] }).success).toBe(false)
    expect(IdentityProviderSchema.safeParse({ ...oidc, scopes: ['a,b'] }).success).toBe(false)
  })

  it('keeps a message key for the button', () => {
    expect(IdentityProviderSchema.parse({ ...oidc, labelKey: 'gate.provider.alpha' }).labelKey).toBe('gate.provider.alpha')
    expect(IdentityProviderSchema.safeParse({ ...oidc, labelKey: 'has space' }).success).toBe(false)
  })
})
