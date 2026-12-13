// node --test scripts/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cliSource, collectPwfabric, npmjsFlags, versionMismatches, servedReason, until } from './release-verify.mjs'

const body = { cancel: async () => {} }

test('until retries until the attempt is done', async () => {
  let n = 0
  const waits = []
  const why = await until(async () => (++n < 3 ? 'not yet' : null), {
    timeoutMs: 600_000,
    intervalMs: 30_000,
    wait: async (ms) => waits.push(ms),
    now: () => 0,
  })
  assert.equal(why, null)
  assert.deepEqual(waits, [30_000, 30_000])
})

test('until gives up with the last reason when the time is up', async () => {
  let clock = 0
  let n = 0
  const why = await until(async () => `no ${++n}`, {
    timeoutMs: 90_000,
    intervalMs: 30_000,
    wait: async (ms) => (clock += ms),
    now: () => clock,
  })
  assert.equal(why, 'no 4')
  assert.equal(n, 4)
})

test('a version is served only when npm lists it and the tarball answers 200', async () => {
  const ok = await servedReason('@pwfabric/core', '4.3.0', {}, { view: () => 'https://r/x.tgz', get: async () => ({ status: 200, body }) })
  assert.equal(ok, null)
  assert.match(await servedReason('@pwfabric/core', '4.3.0', {}, { view: () => '', get: async () => ({ status: 200, body }) }), /not listed/)
  assert.match(await servedReason('@pwfabric/core', '4.3.0', {}, { view: () => 'https://r/x.tgz', get: async () => ({ status: 404, body }) }), /404/)
  assert.match(await servedReason('@pwfabric/core', '4.3.0', {}, { view: () => 'https://r/x.tgz', get: async () => { throw new Error('boom') } }), /boom/)
})

test('a core release tests the CLI of this checkout, a CLI release the one on npmjs', () => {
  assert.equal(cliSource('core'), 'checkout')
  assert.equal(cliSource('cli'), 'registry')
  assert.throws(() => cliSource('x'), /core or cli/)
})

test('every npm call names the scope\'s registry and an empty user config', () => {
  const flags = npmjsFlags('/x/none.npmrc')
  assert.ok(flags.includes('--registry=https://registry.npmjs.org/'))
  assert.ok(flags.includes('--@pwfabric:registry=https://registry.npmjs.org/'))
  assert.ok(flags.includes('--userconfig=/x/none.npmrc'))
})

test('until keeps trying for the whole time given, however long an attempt takes', async () => {
  let clock = 0
  let n = 0
  await until(async () => { n++; clock += 2_000; return 'no' }, { timeoutMs: 1_800_000, intervalMs: 30_000, wait: async (ms) => (clock += ms), now: () => clock })
  assert.equal(n, Math.floor(1_800_000 / 32_000) + 1)
})

test('a resolved version that is not the released one is a mismatch, nested copies included', () => {
  const expected = { '@pwfabric/core': '4.3.0', '@pwfabric/cli': '4.3.0' }
  const ok = [{ name: '@pwfabric/core', version: '4.3.0', dir: 'a' }, { name: '@pwfabric/cli', version: '4.3.0', dir: 'b' }]
  assert.deepEqual(versionMismatches(ok, expected), [])
  const newer = [...ok, { name: '@pwfabric/core', version: '4.3.1', dir: 'nested' }]
  assert.match(versionMismatches(newer, expected)[0], /core resolved to 4\.3\.1, not 4\.3\.0 \(nested\)/)
  assert.match(versionMismatches([ok[1]], expected)[0], /core@4\.3\.0 is not installed/)
  assert.match(versionMismatches([ok[0], { name: '@pwfabric/cli', version: '4.2.0', dir: 'c' }], expected)[0], /cli resolved to 4\.2\.0/)
  // a package outside the release (here the CLI on a core release) is not judged
  assert.deepEqual(versionMismatches([ok[0], { name: '@pwfabric/pack', version: '9.9.9', dir: 'd' }], { '@pwfabric/core': '4.3.0' }), [])
})

test('collectPwfabric reads nested @pwfabric copies from node_modules', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = mkdtempSync(join(tmpdir(), 'collect-'))
  try {
    const put = (dir, name, version) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version })) }
    put(join(root, 'node_modules', '@pwfabric', 'core'), '@pwfabric/core', '4.3.0')
    put(join(root, 'node_modules', 'x', 'node_modules', '@pwfabric', 'core'), '@pwfabric/core', '4.3.1')
    put(join(root, 'node_modules', 'other'), 'other', '1.0.0')
    const found = collectPwfabric(root)
    assert.deepEqual(found.map((f) => f.version).sort(), ['4.3.0', '4.3.1'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
