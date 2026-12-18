import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256Hex } from '@pwfabric/pack'
import { main } from '../../index.js'
import { runMedia } from '../../commands/media.js'
import { parseArgs } from '../../args.js'
import { sniffImage } from '../../commands/lib/image-type.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46])

async function app(): Promise<{ cwd: string; root: string }> {
  const cwd = await tempDir()
  expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  return { cwd, root: join(cwd, 'demo') }
}

const json = async (path: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(path, 'utf8'))

describe('image types', () => {
  it('tells the formats by their bytes', () => {
    expect(sniffImage(PNG)).toBe('png')
    expect(sniffImage(JPEG)).toBe('jpeg')
    expect(sniffImage(new TextEncoder().encode('GIF89a....'))).toBe('gif')
    expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp')
    expect(sniffImage(new Uint8Array([0, 0, 0, 0x1c, ...new TextEncoder().encode('ftypavif')]))).toBe('avif')
    expect(sniffImage(new TextEncoder().encode('<?xml version="1.0"?>\n<!-- x -->\n<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg')
    expect(sniffImage(new TextEncoder().encode('<html><svg/></html>'))).toBeUndefined()
    expect(sniffImage(new TextEncoder().encode('%PDF-1.7'))).toBeUndefined()
  })
})

describe('pwf media add', () => {
  it('copies a file, records its provenance and declares it in the app; again, it changes nothing', async () => {
    const { cwd, root } = await app()
    await writeFile(join(cwd, 'Hero Shot.png'), PNG)
    const c = capture(root)
    const at = new Date('2026-11-01T10:00:00.000Z')
    expect(await runMedia(parseArgs(['media', 'add', '../Hero Shot.png', '--name', 'hero.png', '--alt', 'A loaf on a table', '--licence', 'CC0-1.0']).args, c.io, { now: () => at })).toBe(0)
    expect(c.out[0]).toBe('Added media/hero.png (image/png, 16 bytes)')
    expect(new Uint8Array(await readFile(join(root, 'media', 'hero.png')))).toEqual(PNG)
    expect(await json(join(root, 'media', 'provenance.json'))).toEqual({
      items: [{ path: 'media/hero.png', hash: `sha256:${sha256Hex(PNG)}`, source: 'uploaded', createdAt: at.toISOString(), license: 'CC0-1.0' }],
    })
    expect(await json(join(root, 'app', 'media', 'hero.json'))).toEqual({ kind: 'image', origin: 'uploaded', file: 'media/hero.png', purpose: 'A loaf on a table' })
    expect(await main(['validate'], capture(root).io)).toBe(0)

    const again = capture(root)
    expect(await runMedia(parseArgs(['media', 'add', '../Hero Shot.png', '--name', 'hero.png']).args, again.io, { now: () => new Date() })).toBe(0)
    expect(again.out[0]).toBe('Unchanged media/hero.png (image/png, 16 bytes)')
    expect((await json(join(root, 'media', 'provenance.json')))['items']).toHaveLength(1)
  })

  it('downloads an https address and records it as the origin; a refused download fails', async () => {
    const { root } = await app()
    const seen: string[] = []
    const fetchStub = (async (url: string) => {
      seen.push(url)
      return url.endsWith('missing.jpg') ? new Response('no', { status: 404 }) : new Response(JPEG, { status: 200 })
    }) as unknown as typeof fetch
    const c = capture(root)
    expect(await runMedia(parseArgs(['media', 'add', 'https://images.example.com/a/bread.jpg']).args, c.io, { fetch: fetchStub })).toBe(0)
    const items = (await json(join(root, 'media', 'provenance.json')))['items'] as Record<string, unknown>[]
    expect(items[0]).toMatchObject({ path: 'media/bread.jpg', origin: 'https://images.example.com/a/bread.jpg', source: 'uploaded' })
    expect(seen).toEqual(['https://images.example.com/a/bread.jpg'])

    const bad = capture(root)
    await expect(runMedia(parseArgs(['media', 'add', 'https://images.example.com/missing.jpg']).args, bad.io, { fetch: fetchStub })).rejects.toThrow(/HTTP 404/)
    const plain = capture(root)
    expect(await main(['media', 'add', 'http://images.example.com/x.jpg'], plain.io)).toBe(2)
  })

  it('refuses a wrong extension, an unknown type, a taken name, an unsafe SVG and a text --source', async () => {
    const { cwd, root } = await app()
    await writeFile(join(cwd, 'photo.png'), JPEG)
    await writeFile(join(cwd, 'doc.pdf'), '%PDF-1.7')
    await writeFile(join(cwd, 'bad.svg'), '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')
    await writeFile(join(cwd, 'other.png'), new Uint8Array([...PNG, 1]))
    await writeFile(join(cwd, 'hero.png'), PNG)
    const run = async (...argv: string[]): Promise<[number, string]> => {
      const c = capture(root)
      const code = await main(['media', 'add', ...argv], c.io)
      return [code, c.text()]
    }
    const [mismatch, mismatchText] = await run('../photo.png')
    expect(mismatch).toBe(1)
    expect(mismatchText).toMatch(/named as PNG, and its bytes are JPEG; name it photo\.jpg/)
    // A file that is not a picture is added as one the app links to: declared `kind: "file"`.
    const [pdf] = await run('../doc.pdf', '--source', 'provided')
    expect(pdf).toBe(0)
    expect(JSON.parse(await readFile(join(root, 'app', 'media', 'doc.json'), 'utf8'))).toMatchObject({ kind: 'file', file: 'media/doc.pdf' })
    expect(JSON.parse(await readFile(join(root, 'media', 'provenance.json'), 'utf8')).items.some((i: { path: string }) => i.path === 'media/doc.pdf')).toBe(true)
    // Named as a picture, bytes that are not one: refused.
    await writeFile(join(cwd, 'fake.png'), 'not a picture')
    const [fake, fakeText] = await run('../fake.png')
    expect(fake).toBe(1)
    expect(fakeText).toMatch(/named as PNG, and its bytes are not that image/)
    const [svg, svgText] = await run('../bad.svg')
    expect(svg).toBe(1)
    expect(svgText).toMatch(/is not a plain SVG picture: <svg> has the event attribute onload/)
    expect(existsSync(join(root, 'media', 'bad.svg'))).toBe(false)
    expect((await run('../hero.png'))[0]).toBe(0)
    const [taken, takenText] = await run('../other.png', '--name', 'hero.png')
    expect(taken).toBe(1)
    expect(takenText).toMatch(/media\/hero\.png holds another file/)
    const [text, textText] = await run('../hero.png', '--source', 'Photo by a friend')
    expect(text).toBe(2)
    expect(textText).toMatch(/--source takes the address/)
  })

  it('records pictures the app drew into media/ where they are, several at once (MEDIA_UNDECLARED names the command)', async () => {
    const { root } = await app()
    const svg = (n: number) => new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="' + n + '"/></svg>')
    await mkdir(join(root, 'media'), { recursive: true })
    await writeFile(join(root, 'media', 'a.svg'), svg(1))
    await writeFile(join(root, 'media', 'b.svg'), svg(2))
    const before = capture(root)
    await main(['validate'], before.io)
    expect([...before.out, ...before.err].join('\n')).toContain('MEDIA_UNDECLARED media/a.svg: media/a.svg has no entry in media/provenance.json: record where it came from with pwf media add media/a.svg --source')
    const c = capture(root)
    expect(await runMedia(parseArgs(['media', 'add', 'media/a.svg', 'media/b.svg', '--source', 'generated']).args, c.io)).toBe(0)
    expect(c.out.filter((l) => l.startsWith('Added'))).toEqual(['Added media/a.svg (image/svg+xml, 95 bytes)', 'Added media/b.svg (image/svg+xml, 95 bytes)'])
    const items = (await json(join(root, 'media', 'provenance.json')))['items'] as Record<string, unknown>[]
    expect(items.map((i) => [i['path'], i['source']])).toEqual([['media/a.svg', 'generated'], ['media/b.svg', 'generated']])
    expect(await json(join(root, 'app', 'media', 'b.json'))).toEqual({ kind: 'image', origin: 'generated', file: 'media/b.svg' })
    const after = capture(root)
    await main(['validate'], after.io)
    expect([...after.out, ...after.err].join('\n')).not.toContain('MEDIA_UNDECLARED')
    await expect(runMedia(parseArgs(['media', 'add', 'media/a.svg', 'media/b.svg', '--alt', 'x']).args, capture(root).io)).rejects.toThrow('--alt names one image')
  })

  it('in a pack writes no declaration, and records --source provided', async () => {
    const cwd = await tempDir()
    const root = join(cwd, 'kit')
    await mkdir(root)
    await writeFile(join(root, 'pwpack.json'), JSON.stringify({ id: '@pwpack/example/kit', version: '1.0.0' }))
    await writeFile(join(cwd, 'logo.png'), PNG)
    expect(await main(['media', 'add', '../logo.png', '--source', 'provided'], capture(root).io)).toBe(0)
    expect(existsSync(join(root, 'app'))).toBe(false)
    expect(((await json(join(root, 'media', 'provenance.json')))['items'] as unknown[])[0]).toMatchObject({ source: 'provided' })
  })
  it('records and prints a downloaded address without its query or fragment, and refuses credentials in it', async () => {
    const { root } = await app()
    const asked: string[] = []
    const fetchStub = (async (url: string) => {
      asked.push(url)
      return new Response(JPEG, { status: 200 })
    }) as unknown as typeof fetch
    const c = capture(root)
    const signed = 'https://cdn.example.com/p/loaf.jpg?X-Amz-Signature=secret-token&X-Amz-Credential=abc#frag'
    expect(await runMedia(parseArgs(['media', 'add', signed]).args, c.io, { fetch: fetchStub })).toBe(0)
    expect(asked).toEqual([signed])
    const text = await readFile(join(root, 'media', 'provenance.json'), 'utf8')
    expect(JSON.parse(text).items[0].origin).toBe('https://cdn.example.com/p/loaf.jpg')
    expect(text).not.toMatch(/secret-token|Credential|frag/)
    expect(c.text()).not.toMatch(/secret-token/)

    const failing = (async () => new Response('no', { status: 403 })) as unknown as typeof fetch
    await expect(runMedia(parseArgs(['media', 'add', 'https://cdn.example.com/x.jpg?token=secret-token']).args, capture(root).io, { fetch: failing })).rejects.toThrow(
      /^https:\/\/cdn\.example\.com\/x\.jpg answered HTTP 403$/
    )

    const creds = capture(root)
    expect(await main(['media', 'add', 'https://user:pass@cdn.example.com/x.jpg'], creds.io)).toBe(2)
    expect(creds.text()).toMatch(/user name or password/)
    expect(creds.text()).not.toMatch(/pass@/)
    const source = capture(root)
    expect(await main(['media', 'add', '../nothing.png', '--source', 'https://u:p@example.com/x'], source.io)).toBe(2)
    expect(source.text()).toMatch(/--source carries a user name or password/)

    const credited = capture(root)
    await writeFile(join(root, '..', 'k.png'), PNG)
    expect(await main(['media', 'add', '../k.png', '--source', 'https://example.com/photos/k?session=abc'], credited.io)).toBe(0)
    const items = JSON.parse(await readFile(join(root, 'media', 'provenance.json'), 'utf8')).items as { path: string; origin?: string }[]
    expect(items.find((i) => i.path === 'media/k.png')?.origin).toBe('https://example.com/photos/k')
  })
})
