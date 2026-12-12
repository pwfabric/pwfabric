import { describe, expect, it } from 'vitest'
import { appFolderFiles } from '../../dev/out-app.js'
import { CommandFailure } from '../../commands/lib/failure.js'

const enc = new TextEncoder()
const j = (v: unknown): Uint8Array => enc.encode(JSON.stringify(v))

const build = (extra: Record<string, Uint8Array> = {}): Map<string, Uint8Array> =>
  new Map<string, Uint8Array>([
    ['index.html', enc.encode('<html>')],
    ['assets/runner.1.js', enc.encode('x')],
    ['blocks/manifest.json', j([{ blockType: 'content-list' }, { blockType: 'button' }, { blockType: 'unused-block' }])],
    ['blocks/button.1.mjs', enc.encode('x')],
    ['engines/manifest.json', j([{ connection: 'c', atomId: 'Declared', kind: 'connector', engine: { host: 'api.example.com' } }])],
    ['pwpack/project.json', j({ id: '@pwpack/local/shop', title: 'Shop', locales: ['fr', 'en'], entrySurfaceId: 'home', identity: { required: true, topology: 'external' } })],
    ['pwpack/surfaces/home.receipt.json', j({ blocks: [{ type: 'content-list', props: { slot: { type: 'button' } } }, { type: 'pw:page' }] })],
    ['pwpack/media/logo.svg', enc.encode('<svg/>')],
    ['pwpack/stray.js', enc.encode('alert(1)')],
    ...Object.entries(extra),
  ])
const auth = { issuer: { issuer: 'https://login.example.com/t/v2.0', scopes: ['openid', 'offline_access', 'Profile.Read', 'Records.Read'] } }
const RESOURCES = { resources: ['https://api.example.com'] }
const input = (files: Map<string, Uint8Array>, over = {}) => ({ files, engine: '3.15.0', version: '0.1.0', auth, launcher: { requires: RESOURCES }, ...over })

describe('appFolderFiles', () => {
  it('keeps pwpack definitions and media, drops every code file and the host parts', () => {
    const out = appFolderFiles(input(build()))
    const names = [...out.keys()].sort()
    expect(names).toEqual(['app.json', 'pwpack/engines.json', 'pwpack/media/logo.svg', 'pwpack/project.json', 'pwpack/surfaces/home.receipt.json'])
    expect(names.some((n) => /\.(m?js|html?)$/.test(n))).toBe(false)
  })
  it('writes app.json: id, titles, engine, entry, requires, used block types, reserved fields', () => {
    const app = JSON.parse(new TextDecoder().decode(appFolderFiles(input(build())).get('app.json')))
    expect(app).toMatchObject({
      id: 'shop',
      title: { fr: 'Shop', en: 'Shop' },
      version: '0.1.0',
      engine: '3.15.0',
      entry: 'home',
      requires: { identity: 'oidc', issuer: 'https://login.example.com/t/v2.0', scopes: ['Profile.Read', 'Records.Read'], resources: ['https://api.example.com'], server: false },
      blocks: ['button', 'content-list'],
      signature: null,
      license: null,
    })
  })
  it('requires no sign-in (identity none) when there is no issuer, no method and only public rules', () => {
    const files = build({ 'pwpack/project.json': j({ id: '@pwpack/local/site', title: 'Site', locales: ['fr'], entrySurfaceId: 'home' }) })
    const open = { access: { rules: [{ subject: 'public', model: 'News', rule: 'read' }] } }
    const app = JSON.parse(new TextDecoder().decode(appFolderFiles(input(files, { auth: open })).get('app.json')))
    expect(app.requires.identity).toBe('none')
    const withMember = { access: { rules: [{ subject: 'member', model: 'News', rule: 'read' }] } }
    expect(JSON.parse(new TextDecoder().decode(appFolderFiles(input(files, { auth: withMember })).get('app.json'))).requires.identity).toBe('password')
  })
  it('the card text, order and server flag come from the launcher file when the source has one', () => {
    const launcher = { title: { fr: 'Portal' }, order: 1, requires: { server: true, ...RESOURCES } }
    const app = JSON.parse(new TextDecoder().decode(appFolderFiles(input(build(), { launcher })).get('app.json')))
    expect(app).toMatchObject({ title: { fr: 'Portal' }, order: 1, requires: { server: true } })
  })
  it('the host settings of the launcher file reach app.json', () => {
    const app = JSON.parse(new TextDecoder().decode(appFolderFiles(input(build(), { launcher: { host: { followTheme: true }, requires: RESOURCES } })).get('app.json')))
    expect(app.host).toEqual({ followTheme: true })
  })
  it('the audience (group keys) of the launcher file reaches app.json; an empty one does not', () => {
    const read = (launcher: object) => JSON.parse(new TextDecoder().decode(appFolderFiles(input(build(), { launcher })).get('app.json')))
    expect(read({ audience: ['ed-admin'], requires: RESOURCES }).audience).toEqual(['ed-admin'])
    expect(read({ audience: [], requires: RESOURCES })).not.toHaveProperty('audience')
  })
  it('fails for an app that asks for scopes without declaring the resources they are for', () => {
    expect(() => appFolderFiles(input(build(), { launcher: undefined }))).toThrow(/requires\.resources/)
    try {
      appFolderFiles(input(build(), { launcher: {} }))
    } catch (e) {
      expect((e as CommandFailure).code).toBe('OUT_APP_NEEDS_RESOURCES')
    }
    // an app that asks for no scope needs no resource
    expect(() => appFolderFiles(input(build(), { auth: { issuer: { issuer: 'https://login.example.com/t', scopes: ['openid'] } }, launcher: undefined }))).not.toThrow()
  })
  it('fails for an app that ships a bundled engine rather than ship code', () => {
    const files = build({ 'engines/manifest.json': j([{ connection: 'c', atomId: 'Bundled', kind: 'connector', moduleUrl: 'engines/x.mjs' }]) })
    expect(() => appFolderFiles(input(files))).toThrow(CommandFailure)
    try {
      appFolderFiles(input(files))
    } catch (e) {
      expect((e as CommandFailure).code).toBe('OUT_APP_BUNDLED_ENGINE')
    }
  })
})
