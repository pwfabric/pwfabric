// node --test scripts/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { servedReason, until } from './release-verify.mjs'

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
