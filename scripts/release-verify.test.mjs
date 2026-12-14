// node --test scripts/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { cleanEnv, cliSource, collectPwfabric, npmjsFlags, registryFlags, registryFor, registryHosts, userconfigText, versionMismatches, servedReason, until } from './release-verify.mjs'
import { planRelease } from './release-set.mjs'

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

test('a prerelease is verified on GitHub Packages, a stable version on npmjs', () => {
  assert.equal(registryFor('4.4.0-next.1'), 'github')
  assert.equal(registryFor('4.4.0'), 'npmjs')
  assert.equal(registryFor('4.4.0-next.1', 'npmjs'), 'npmjs')
  assert.throws(() => registryFor('4.4.0', 'x'), /github or npmjs/)
})

test('the GitHub Packages flags and user config name only that registry, with the token in the config', () => {
  const flags = registryFlags('github', '/x/u.npmrc')
  // The default registry stays npmjs: only the @pwfabric scope goes to GitHub Packages.
  assert.deepEqual(flags, ['--registry=https://registry.npmjs.org/', '--@pwfabric:registry=https://npm.pkg.github.com/', '--userconfig=/x/u.npmrc'])
  const text = userconfigText('github', 'TKN')
  assert.match(text, /^@pwfabric:registry=https:\/\/npm\.pkg\.github\.com\/$/m)
  assert.match(text, /_authToken=TKN/)
  assert.ok(!text.includes('npmjs'))
  assert.equal(userconfigText('npmjs', undefined), '')
  assert.throws(() => userconfigText('github', ''), /packages: read/)
  assert.deepEqual(registryFlags('npmjs', '/x'), npmjsFlags('/x'))
})

const planPackages = (v) => [
  ...['contracts', 'core', 'runtime', 'runner', 'compiler', 'pack', 'embed'].map((n) => ({ name: `@pwfabric/${n}`, version: v, dir: `packages/${n}`, deps: {} })),
  { name: '@pwfabric/cli', version: v, dir: 'packages/cli', deps: { '@pwfabric/core': `workspace:^${v}` } },
]

test('a prerelease plan never touches npmjs, a stable plan never touches GitHub Packages', () => {
  for (const tag of ['v4.4.0-next.1', 'cli@4.4.0-next.1']) {
    const plan = planRelease(tag, true, planPackages('4.4.0-next.1'))
    assert.equal(plan.registry, 'github', tag)
    assert.equal(plan.promote, false, tag)
    assert.deepEqual(registryHosts(registryFor(plan.version)), ['npm.pkg.github.com'], tag)
  }
  for (const tag of ['v4.4.0', 'cli@4.4.0']) {
    const plan = planRelease(tag, false, planPackages('4.4.0'))
    assert.equal(plan.registry, 'npmjs', tag)
    assert.deepEqual(registryHosts(registryFor(plan.version)), ['registry.npmjs.org'], tag)
  }
})

/** A job of release.yml as text, comments removed, ending at the next job. */
function job(name) {
  const yml = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
  const at = yml.search(new RegExp(`^  ${name}:\\n`, 'm'))
  assert.ok(at >= 0, `job ${name}`)
  const rest = yml.slice(at + 1)
  const end = rest.search(/^  [a-z_]+:\n/m)
  const text = end >= 0 ? rest.slice(0, end) : rest
  return text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
}

test('release.yml: a prerelease publishes to GitHub Packages only, in the prerelease environment, never touching NPM_TOKEN', () => {
  const pre = job('publish_prerelease')
  assert.match(pre, /^    environment: prerelease$/m)
  assert.match(pre, /if: github\.event_name == 'release' && needs\.plan\.outputs\.registry == 'github'/)
  assert.match(pre, /Publish to GitHub Packages/)
  assert.doesNotMatch(pre, /NPM_TOKEN/)
  assert.doesNotMatch(pre, /secrets\.(?!GITHUB_TOKEN)/)
  assert.doesNotMatch(pre, /registry\.npmjs\.org\/:_authToken/)
  assert.doesNotMatch(pre, /id-token/)
  // verify and the plan hold no environment (and so no secret); the prerelease path never reaches promote
  for (const name of ['plan', 'verify']) assert.doesNotMatch(job(name), /environment:|NPM_TOKEN/, name)
  assert.doesNotMatch(job('verify'), /secrets\.(?!GITHUB_TOKEN)/)
})

test('release.yml: a stable release publishes to npmjs only, in the release environment, and promotes there', () => {
  const stable = job('publish')
  assert.match(stable, /^    environment: release$/m)
  assert.match(stable, /if: github\.event_name == 'release' && needs\.plan\.outputs\.registry == 'npmjs'/)
  assert.match(stable, /secrets\.NPM_TOKEN/)
  assert.doesNotMatch(stable, /Publish to GitHub Packages/)
  const promote = job('promote')
  assert.match(promote, /^    environment: release$/m)
  assert.match(promote, /needs\.plan\.outputs\.promote == 'true'/)
})

test('GitHub Packages mode routes the @pwfabric scope only: npmjs stays the default registry', () => {
  const lines = userconfigText('github', 'TKN').split('\n').filter(Boolean)
  assert.deepEqual(lines, ['@pwfabric:registry=https://npm.pkg.github.com/', '//npm.pkg.github.com/:_authToken=TKN'])
  assert.ok(!lines.some((l) => /^registry\s*=/.test(l)), 'no unscoped registry override')
  const env = cleanEnv('/c', 'github')
  assert.equal(env.npm_config_registry, 'https://registry.npmjs.org/')
  assert.equal(cleanEnv('/c', 'npmjs').npm_config_registry, 'https://registry.npmjs.org/')
  // a third-party package is not looked up on GitHub Packages
  assert.ok(registryFlags('github', '/u').includes('--registry=https://registry.npmjs.org/'))
})

test('release.yml: the floor check routes only @pwfabric to GitHub Packages, the registry stays npmjs', () => {
  const yml = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
  const at = yml.indexOf("- name: The CLI's core floor is on the release's registry")
  assert.ok(at > 0)
  const step = yml.slice(at, yml.indexOf('\n      # pnpm publishes', at))
  assert.match(step, /--registry=https:\/\/registry\.npmjs\.org\//)
  assert.match(step, /--@pwfabric:registry="\$reg"/)
  assert.doesNotMatch(step, /--registry="\$reg"/)
  // the publish job's scope-only .npmrc (setup-node) names the scope, never the whole registry
  assert.match(yml, /registry-url: https:\/\/npm\.pkg\.github\.com\n\s+scope: '@pwfabric'/)
})

test('release.yml: no checkout keeps the job token in .git/config', () => {
  const yml = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
  const checkouts = yml.split('\n').filter((l) => l.includes('uses: actions/checkout@')).length
  assert.ok(checkouts >= 5)
  assert.equal(yml.split('persist-credentials: false').length - 1, checkouts)
})

test('the verify install runs no dependency install scripts', () => {
  assert.match(readFileSync(new URL('./release-verify.mjs', import.meta.url), 'utf8'), /'install', '--no-audit', '--no-fund', '--ignore-scripts'/)
})

test('release.yml: promote is not skipped because the other publish job was skipped', () => {
  const promote = job('promote')
  // A job whose ancestor was skipped is skipped too unless its condition uses a
  // status function; a stable release always skips publish_prerelease.
  assert.match(promote, /^    if: \$\{\{ !cancelled\(\) && needs\.verify\.result == 'success' && needs\.plan\.outputs\.promote == 'true' \}\}$/m)
})
