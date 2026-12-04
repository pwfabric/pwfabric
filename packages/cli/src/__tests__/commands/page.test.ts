import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { main } from '../../index.js'
import { applyPattern, parseSlotValue } from '../../commands/lib/pattern-apply.js'
import { capture, FIXTURE_FOUNDATION, tempDir } from './helpers.js'

async function app(): Promise<string> {
  const cwd = await tempDir()
  expect(await main(['create', 'demo', '--foundation', FIXTURE_FOUNDATION], capture(cwd).io)).toBe(0)
  return join(cwd, 'demo')
}
const json = async (root: string, rel: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(join(root, ...rel.split('/')), 'utf8'))

/** The spec's own example (pattern-format §1), shortened. */
const RECORD_LIST = {
  name: 'record-list',
  role: 'band',
  body: 'dense',
  description: 'A list of records.',
  knowledge: { purpose: 'x', useCases: ['x'], composesWith: [], antiPatterns: ['x'] },
  placeholders: {
    '{{TITLE}}': 'heading.text',
    '{{ENTITY}}': 'the entity type',
    '{{TITLE_FIELD}}': { description: 'the row field shown', type: 'field' },
    '{{ROWS}}': 'fallback rows',
  },
  usesBlocks: ['section', 'heading', 'repeater', 'text'],
  dataSources: [{ id: 'records', kind: 'entity', entityType: '{{ENTITY}}', fallback: '{{ROWS}}' }],
  snippet: {
    id: '{{ID}}',
    type: 'section',
    props: {},
    children: [
      { id: '{{ID}}-h', type: 'heading', props: { text: '{{TITLE}}', level: 'h2' } },
      { id: '{{ID}}-list', type: 'repeater', repeat: '{{records}}', props: {}, children: [{ id: '{{ID}}-line', type: 'text', props: { content: '{{item.{{TITLE_FIELD}}}}' } }] },
    ],
  },
}
const FILLED = ['--slot', 'TITLE=Tickets', '--slot', 'ENTITY=Ticket', '--slot', 'TITLE_FIELD=subject', '--slot', 'ROWS=[]']

describe('applyPattern', () => {
  it('expands as pattern-format §4 shows', () => {
    const values = new Map<string, unknown>([
      ['TITLE', 'Open tickets'],
      ['ENTITY', 'Ticket'],
      ['TITLE_FIELD', 'subject'],
      ['ROWS', []],
    ])
    const applied = applyPattern(RECORD_LIST, 'tickets', values)
    const section = applied.blocks[0] as { id: string; children: { id: string; children?: { props: { content: string } }[] }[] }
    expect([section.id, ...section.children.map((c) => c.id)]).toEqual(['tickets', 'tickets-h', 'tickets-list'])
    expect(section.children[1]?.children?.[0]?.props.content).toBe('{{item.subject}}')
    expect(applied.capabilities).toEqual([{ capability: 'platform/persistence', config: { dataSources: [{ id: 'records', kind: 'entity', entityType: 'Ticket', fallback: [] }] } }])
  })

  it('leaves out the member of an optional slot left out, and still asks for the required ones', () => {
    const pattern = {
      ...RECORD_LIST,
      placeholders: {
        ...RECORD_LIST.placeholders,
        '{{EMPTY_TEXT}}': { description: 'shown with no rows', optional: true },
        '{{EMAIL_WHEN}}': { description: '{{false}} hides the e-mail line; left out, it shows', optional: true },
        '{{RATED}}': { description: 'true shows the rating', optional: true },
        '{{CONFLICT}}': { description: 'the failure copy on a conflict; left out, the generic one', optional: true },
      },
      snippet: {
        ...RECORD_LIST.snippet,
        props: { emptyText: '{{EMPTY_TEXT}}' },
        children: [
          { id: '{{ID}}-email', type: 'text', visibleWhen: '{{EMAIL_WHEN}}', props: { content: 'e-mail' } },
          { id: '{{ID}}-stars', type: 'text', visibleWhen: "{{'{{RATED}}' == 'true'}}", props: { content: 'stars' } },
          { id: '{{ID}}-tags', type: 'text', props: { content: 'tags', lines: ['one', '{{EMPTY_TEXT}}'] } },
        ],
      },
      initialState: { copy: { conflict: '{{CONFLICT}}', fallback: 'Not saved' } },
    }
    const values = new Map<string, unknown>([
      ['TITLE', 'Open tickets'],
      ['ENTITY', 'Ticket'],
      ['TITLE_FIELD', 'subject'],
      ['ROWS', []],
    ])
    const applied = applyPattern(pattern, 'tickets', values)
    const section = applied.blocks[0] as { props: Record<string, unknown>; children: Record<string, unknown>[] }
    // Each block, and the page state, takes its own default: the pattern's documented one, not "".
    expect(section.props).toEqual({})
    expect(section.children[0]).toEqual({ id: 'tickets-email', type: 'text', props: { content: 'e-mail' } })
    // Inside a longer string the slot is text, and no text is the empty string.
    expect(section.children[1]?.['visibleWhen']).toBe("{{'' == 'true'}}")
    expect(section.children[2]?.['props']).toEqual({ content: 'tags', lines: ['one'] })
    expect(applied.capabilities).toEqual([
      { capability: 'platform/persistence', config: { dataSources: expect.any(Array), initialState: { copy: { fallback: 'Not saved' } } } },
    ])
    // The empty string given on purpose is a value like any other.
    const given = applyPattern(pattern, 'tickets', new Map([...values, ['EMPTY_TEXT', ''], ['EMAIL_WHEN', '{{false}}']]))
    const filled = given.blocks[0] as { props: Record<string, unknown>; children: Record<string, unknown>[] }
    expect(filled.props).toEqual({ emptyText: '' })
    expect(filled.children[0]?.['visibleWhen']).toBe('{{false}}')
    let lines: readonly string[] = []
    try {
      applyPattern(pattern, 'tickets', new Map([['TITLE', 'x']]))
    } catch (e) {
      lines = (e as { lines?: readonly string[] }).lines ?? []
    }
    const named = lines.slice(1).map((l) => l.trim().split(':')[0])
    expect(named).toEqual(['ENTITY', 'TITLE_FIELD', 'ROWS'])
  })

  it('moves sessionState into the page persistence with the rest of the wiring', () => {
    const pattern = {
      name: 'cart-lines',
      placeholders: { '{{ID}}': 'block id prefix' },
      snippet: { id: '{{ID}}', type: 'text', props: { content: '{{length(state.cart)}}' } },
      initialState: { cart: [] },
      sessionState: ['cart'],
    }
    const applied = applyPattern(pattern, 'basket', new Map())
    expect(applied.capabilities).toEqual([{ capability: 'platform/persistence', config: { initialState: { cart: [] }, sessionState: ['cart'] } }])
  })

  it('reads slot values', () => {
    expect(parseSlotValue('ROWS=[]')).toEqual(['ROWS', []])
    expect(parseSlotValue('N=12')).toEqual(['N', 12])
    expect(parseSlotValue('TITLE=12 loaves')).toEqual(['TITLE', '12 loaves'])
    expect(parseSlotValue('TITLE=a=b')).toEqual(['TITLE', 'a=b'])
    expect(() => parseSlotValue('title=x')).toThrow(/upper-case/)
  })
})

describe('a shell or weave pattern: its main slot takes the page blocks (pattern-format §3.4, §4 step 5)', () => {
  // Measured: foundation shells declare {{MAIN}} and leave an empty "{{ID}}-main"
  // node, the catalog lists MAIN as a slot, and `page add --slot MAIN=…`
  // answered "the pattern has no slot MAIN". The main node is where a layout
  // made from the same shell holds { "type": "pw:page" }; a page made from
  // it holds the page's own blocks there.
  const SHELL = {
    name: 'shell-none-flow',
    layoutOnly: true,
    placeholders: { '{{BRAND}}': 'brand name', '{{MAIN}}': 'main slot: the bands of the page' },
    snippet: {
      id: '{{ID}}',
      type: 'container',
      children: [
        { id: '{{ID}}-brand', type: 'text', props: { content: '{{BRAND}}' } },
        { id: '{{ID}}-content', type: 'container', props: { landmark: 'main' }, children: [{ id: '{{ID}}-main', type: 'container', children: [] }] },
        { id: '{{ID}}-foot', type: 'container', children: [] },
      ],
    },
  }
  const mainOf = (blocks: unknown[]) => ((blocks[0] as { children: { children: { id: string; children: unknown[] }[] }[] }).children[1]?.children[0])

  it('MAIN fills the first node with empty children, and only that one', () => {
    const intro = { id: 'intro', type: 'heading', props: { text: 'Apply' } }
    const applied = applyPattern(SHELL, 'frame', new Map<string, unknown>([['BRAND', 'Kasa'], ['MAIN', [intro]]]))
    expect(mainOf(applied.blocks)).toEqual({ id: 'frame-main', type: 'container', children: [intro] })
    expect((applied.blocks[0] as { children: { children?: unknown[] }[] }).children[2]?.children).toEqual([])
    // One block given as an object is a list of one.
    expect(mainOf(applyPattern(SHELL, 'frame', new Map<string, unknown>([['BRAND', 'Kasa'], ['MAIN', intro]])).blocks)?.children).toEqual([intro])
  })

  it('MAIN left out leaves the main node empty; MAIN that is not blocks, or on a pattern with no main slot, is refused', () => {
    expect(mainOf(applyPattern(SHELL, 'frame', new Map([['BRAND', 'Kasa']])).blocks)?.children).toEqual([])
    expect(() => applyPattern(SHELL, 'frame', new Map<string, unknown>([['BRAND', 'Kasa'], ['MAIN', 'hello']]))).toThrow('takes the page')
    expect(() => applyPattern({ name: 'plain', placeholders: {}, snippet: { id: '{{ID}}', type: 'text' } }, 'p', new Map<string, unknown>([['MAIN', []]]))).toThrow('MAIN is the main slot of a shell or weave; this pattern declares none')
  })
})

describe('pwf page add', () => {
  it('writes an empty page, appends it to the order and to the plan that lists pages', async () => {
    const root = await app()
    expect(await main(['page', 'add', 'docs/intro', '--title', 'Introduction', '--layout', 'false'], capture(root).io)).toBe(0)
    expect(await json(root, 'app/surfaces/docs/intro.receipt.json')).toEqual({ title: 'Introduction', layout: false, blocks: [] })
    expect(((await json(root, 'pwpack.json'))['app'] as { surfaceOrder: string[] }).surfaceOrder).toEqual(['home', 'docs/intro'])
    const surfaces = (await json(root, 'app/plan.json'))['surfaces'] as Record<string, unknown>[]
    expect(surfaces.at(-1)).toMatchObject({ key: 'docs/intro', name: 'Introduction', isEntry: false, status: 'applied' })
    expect(await main(['validate'], capture(root).io)).toBe(0)

    const again = capture(root)
    expect(await main(['page', 'add', 'docs/intro'], again.io)).toBe(1)
    expect(again.text()).toMatch(/exists already/)
    expect(await main(['page', 'add', 'Docs'], capture(root).io)).toBe(2)
    expect(await main(['page', 'add', 'assets/x'], capture(root).io)).toBe(1)
  })

  it('keeps a page the plan already lists, in its own words, and does not list it twice', async () => {
    const root = await app()
    const plan = await json(root, 'app/plan.json')
    plan['surfaces'] = [...(plan['surfaces'] as unknown[]), { key: 'about', name: 'Hakkımızda', purpose: 'Kliniği anlatır', isEntry: false, status: 'planned' }]
    await writeFile(join(root, 'app', 'plan.json'), JSON.stringify(plan))
    expect(await main(['page', 'add', 'about', '--title', 'About'], capture(root).io)).toBe(0)
    const about = ((await json(root, 'app/plan.json'))['surfaces'] as Record<string, unknown>[]).filter((s) => s['key'] === 'about')
    expect(about).toEqual([{ key: 'about', name: 'Hakkımızda', purpose: 'Kliniği anlatır', isEntry: false, status: 'applied' }])
  })

  it('writes a page pwpack.json names but has no file for, without listing it twice', async () => {
    const root = await app()
    const pack = await json(root, 'pwpack.json')
    const appDoc = pack['app'] as { entry: string; surfaceOrder: string[] }
    appDoc.entry = 'orders'
    appDoc.surfaceOrder = ['orders', ...appDoc.surfaceOrder]
    await writeFile(join(root, 'pwpack.json'), JSON.stringify(pack))
    expect(await main(['page', 'add', 'orders'], capture(root).io)).toBe(0)
    expect(existsSync(join(root, 'app', 'surfaces', 'orders.receipt.json'))).toBe(true)
    const order = ((await json(root, 'pwpack.json'))['app'] as { surfaceOrder: string[] }).surfaceOrder
    expect(order.filter((k) => k === 'orders')).toHaveLength(1)
    expect(await main(['page', 'add', 'orders'], capture(root).io)).toBe(1)
  })

  it('leaves the plan alone when it lists no pages', async () => {
    const root = await app()
    const plan = await json(root, 'app/plan.json')
    delete plan['surfaces']
    await writeFile(join(root, 'app', 'plan.json'), JSON.stringify(plan))
    expect(await main(['page', 'add', 'about'], capture(root).io)).toBe(0)
    expect((await json(root, 'app/plan.json'))['surfaces']).toBeUndefined()
  })

  it('builds a page from a pattern, and names every slot it lacks', async () => {
    const root = await app()
    await mkdir(join(root, 'atoms', 'patterns'), { recursive: true })
    await writeFile(join(root, 'atoms', 'patterns', 'record-list.json'), JSON.stringify(RECORD_LIST))
    const lacking = capture(root)
    expect(await main(['page', 'add', 'tickets', '--pattern', 'record-list', '--slot', 'TITLE=Tickets'], lacking.io)).toBe(1)
    expect(lacking.err).toContain('  TITLE_FIELD: the row field shown (field)')
    expect(lacking.err).toContain('  ENTITY: the entity type')
    expect(existsSync(join(root, 'app', 'surfaces', 'tickets.receipt.json'))).toBe(false)

    const c = capture(root)
    expect(await main(['page', 'add', 'tickets', '--pattern', 'record-list', ...FILLED], c.io)).toBe(0)
    expect(c.out[1]).toMatch(/the pattern record-list from atoms\/patterns\/record-list\.json/)
    const receipt = await json(root, 'app/surfaces/tickets.receipt.json')
    expect((receipt['blocks'] as { id: string }[])[0]?.id).toBe('tickets')
    expect(receipt['capabilities']).toHaveLength(1)
  })

  it('writes no empty string for an optional slot the caller did not give', async () => {
    const root = await app()
    const pattern = {
      ...RECORD_LIST,
      placeholders: { ...RECORD_LIST.placeholders, '{{EMAIL_WHEN}}': { description: 'left out, the e-mail line shows', optional: true } },
      snippet: { ...RECORD_LIST.snippet, visibleWhen: '{{EMAIL_WHEN}}' },
    }
    await mkdir(join(root, 'atoms', 'patterns'), { recursive: true })
    await writeFile(join(root, 'atoms', 'patterns', 'record-list.json'), JSON.stringify(pattern))
    expect(await main(['page', 'add', 'tickets', '--pattern', 'record-list', ...FILLED], capture(root).io)).toBe(0)
    const text = await readFile(join(root, 'app', 'surfaces', 'tickets.receipt.json'), 'utf8')
    expect(text).not.toContain('visibleWhen')
    expect(text).not.toContain('""')
  })

  it('finds a pattern in a pinned pack, and refuses an unknown one', async () => {
    const root = await app()
    const pin = ((await json(root, 'pwpack.json'))['packs'] as { id: string; version: string }[])[0] as { id: string; version: string }
    const dir = join(root, '.pwf', 'packs', ...`${pin.id}@${pin.version}`.split('/'), 'atoms', 'patterns')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'record-list.json'), JSON.stringify(RECORD_LIST))
    const c = capture(root)
    expect(await main(['page', 'add', 'list', '--pattern', `${pin.id}/record-list`, ...FILLED], c.io)).toBe(0)
    expect(c.out[1]).toContain(`from ${pin.id}@${pin.version}`)
    const none = capture(root)
    expect(await main(['page', 'add', 'x', '--pattern', 'no-such'], none.io)).toBe(1)
    expect(none.text()).toMatch(/no pattern "no-such"/)
  })

  it('takes per-locale paths in an app with locales and refuses a conflicting one', async () => {
    const root = await app()
    expect(await main(['page', 'add', 'pricing', '--path', 'de=preise'], capture(root).io)).toBe(2)
    expect(await main(['locale', 'add', 'de'], capture(root).io)).toBe(0)
    expect(await main(['page', 'add', 'pricing', '--path', 'de=preise'], capture(root).io)).toBe(0)
    expect((await json(root, 'app/surfaces/pricing.receipt.json'))['path']).toEqual({ de: 'preise' })
    const clash = capture(root)
    expect(await main(['page', 'add', 'prices', '--path', 'de=preise'], clash.io)).toBe(1)
    expect(clash.text()).toMatch(/share the address "de\/preise\/"/)
    const prefix = capture(root)
    expect(await main(['page', 'add', 'de/about'], prefix.io)).toBe(1)
    expect(prefix.text()).toMatch(/starts with a locale prefix/)
    expect(await main(['page', 'add', 'home.de'], capture(root).io)).toBe(1)
  })
})
