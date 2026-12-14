// The @pwfabric/embed shim serves the runner's code and bytes (build-shim.mjs).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)

test('embed.js and static.js are byte-for-byte the runner files', () => {
  for (const file of ['embed.js', 'static.js']) {
    const shim = readFileSync(require.resolve(`@pwfabric/embed/${file}`))
    const runner = readFileSync(require.resolve(`@pwfabric/runner/${file}`))
    assert.ok(shim.length > 100_000, `${file} is the bundle`)
    assert.ok(shim.equals(runner), `${file} differs from @pwfabric/runner/${file}`)
  }
})

test('the third-party notices ship with the copies of the bundles', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(pkg.files.includes('THIRD-PARTY-NOTICES.txt'))
  const here = readFileSync(new URL('../THIRD-PARTY-NOTICES.txt', import.meta.url), 'utf8')
  const runner = readFileSync(new URL('../../runner/THIRD-PARTY-NOTICES.txt', import.meta.url), 'utf8')
  assert.ok(here.length > 100 && here === runner)
})

test('the package root re-exports @pwfabric/runner/embed, default export included', async () => {
  const shim = await import('@pwfabric/embed')
  const runner = await import('@pwfabric/runner/embed')
  assert.deepEqual(Object.keys(shim).sort(), Object.keys(runner).sort())
  for (const name of ['renderFat', 'loadThin', 'buildFatHtml', 'mountSurface', 'loadBlocks', 'default']) {
    assert.equal(shim[name], runner[name], name)
  }
})
