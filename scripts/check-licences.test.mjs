// node --test scripts/*.test.mjs
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const LICENSE = readFileSync(join(REPO, 'packages', 'core', 'LICENSE'), 'utf8')

/** A scratch repository with one BSL package whose package.json and LICENSE name the given versions. */
function check(packageVersion, licensedVersion, args = []) {
  const root = mkdtempSync(join(tmpdir(), 'pwf-licences-'))
  try {
    mkdirSync(join(root, 'scripts'))
    for (const f of ['check-licences.mjs', 'release-set.mjs']) cpSync(join(REPO, 'scripts', f), join(root, 'scripts', f))
    mkdirSync(join(root, 'packages', 'core'), { recursive: true })
    writeFileSync(join(root, 'packages', 'core', 'package.json'), JSON.stringify({ name: '@pwfabric/core', version: packageVersion }))
    writeFileSync(join(root, 'packages', 'core', 'LICENSE'), LICENSE.replace(/^Licensed Work:.*$/m, `Licensed Work:        @pwfabric/core ${licensedVersion}`).replace(/^Change Date:.*$/m, 'Change Date:          2030-12-14'))
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'check-licences.mjs'), ...args], { encoding: 'utf8' })
    return { status: r.status, out: `${r.stdout}${r.stderr}` }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('a prerelease version is accepted when the LICENSE names that exact version', () => {
  const r = check('4.4.0-next.1', '4.4.0-next.1', ['--release', '2026-12-14', '--group', 'core'])
  assert.equal(r.status, 0, r.out)
})

test('a prerelease package whose LICENSE still names the release version is refused', () => {
  const r = check('4.4.0-next.1', '4.4.0')
  assert.equal(r.status, 1)
  assert.match(r.out, /names "@pwfabric\/core 4\.4\.0", package\.json is @pwfabric\/core 4\.4\.0-next\.1/)
})

test('a stable version is accepted, and a stale LICENSE version is refused', () => {
  assert.equal(check('4.4.0', '4.4.0').status, 0)
  assert.equal(check('4.4.0', '4.3.1').status, 1)
})
