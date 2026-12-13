// node --test scripts/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currentLatest, decide } from './release-promote.mjs'
import { CLI, FROZEN, cliFloor, compare, floorPlan, tagFromInputs, parseTag, planRelease, readPackages } from './release-set.mjs'

const core = (v) =>
  ['contracts', 'core', 'runtime', 'runner', 'compiler', 'pack', 'embed'].map((n) => ({
    name: `@pwfabric/${n}`,
    version: v,
    dir: `packages/${n}`,
    deps: {},
  }))
const cli = (v, floor = '4.2.0') => ({
  name: '@pwfabric/cli',
  version: v,
  dir: 'packages/cli',
  deps: { '@pwfabric/core': `workspace:^${floor}`, '@pwfabric/contracts': `workspace:^${floor}`, zod: '^4.6.7' },
})
const pkgs = (coreV, cliV, floor) => [...core(coreV), cli(cliV, floor)]

test('tags', () => {
  assert.deepEqual(parseTag('v4.3.0'), { kind: 'core', version: '4.3.0' })
  assert.deepEqual(parseTag('cli@4.3.1'), { kind: 'cli', version: '4.3.1' })
  assert.deepEqual(parseTag('v5.0.0-next.2'), { kind: 'core', version: '5.0.0-next.2' })
  for (const bad of ['4.3.0', 'v4.3', 'v4.3.0-rc.0', 'cli@v4.3.0', 'x@4.3.0']) assert.throws(() => parseTag(bad), bad)
})

test('a core tag publishes the core and promotes', () => {
  const p = planRelease('v4.3.0', false, pkgs('4.3.0', '4.2.0'))
  assert.equal(p.kind, 'core')
  assert.equal(p.packages.length, 7)
  assert.ok(!p.packages.includes('@pwfabric/authoring'))
  assert.ok(!p.packages.includes('@pwfabric/cli'))
  assert.equal(p.distTag, 'next')
  assert.equal(p.promote, true)
  assert.equal(p.cliVersion, '4.2.0')
  assert.equal(p.exerciseCli, true)
})

test('a cli tag publishes only the cli', () => {
  const p = planRelease('cli@4.2.1', false, pkgs('4.2.0', '4.2.1'))
  assert.deepEqual(p.packages, ['@pwfabric/cli'])
  assert.equal(p.cliVersion, '4.2.1')
  assert.equal(p.promote, true)
})

test('a prerelease goes to next and is not promoted', () => {
  const p = planRelease('v5.0.0-next.1', true, pkgs('5.0.0-next.1', '5.0.0-next.0', '5.0.0-next.0'))
  assert.equal(p.promote, false)
  assert.equal(p.distTag, 'next')
  assert.equal(p.exerciseCli, false)
})

test('versions must agree within the group only', () => {
  assert.throws(() => planRelease('v4.3.0', false, [...core('4.3.0').slice(1), { ...core('4.2.0')[0] }, cli('4.2.0')]), /@pwfabric\/contracts@4.2.0/)
  assert.throws(() => planRelease('cli@4.3.0', false, pkgs('4.2.0', '4.2.0')), /@pwfabric\/cli@4.2.0/)
})

test('the Pre-release flag has to agree with the version', () => {
  assert.throws(() => planRelease('v4.3.0', true, pkgs('4.3.0', '4.2.0')), /Pre-release/)
  assert.throws(() => planRelease('v5.0.0-next.0', false, pkgs('5.0.0-next.0', '4.2.0')), /Pre-release/)
})

test('the cli floor', () => {
  assert.equal(cliFloor(pkgs('4.5.0', '4.2.0', '4.2.0')), '4.2.0')
  assert.throws(() => cliFloor(pkgs('4.2.0', '4.2.0', '4.3.0')), /no newer/)
  assert.throws(() => cliFloor(pkgs('5.0.0', '4.2.0', '4.2.0')), /5\.x/)
  const exact = pkgs('4.2.0', '4.2.0')
  exact[7].deps['@pwfabric/core'] = 'workspace:*'
  assert.throws(() => cliFloor(exact), /workspace:\^/)
})

test('compare', () => {
  assert.equal(compare('4.2.0', '4.10.0'), -1)
  assert.equal(compare('5.0.0-next.1', '5.0.0'), -1)
  assert.equal(compare('5.0.0-next.10', '5.0.0-next.9'), 1)
  assert.equal(compare('4.2.0', '4.2.0'), 0)
})

test('a frozen package is in no release and does not hold the lockstep back', () => {
  const frozen = { name: '@pwfabric/authoring', version: '4.3.1', dir: 'packages/authoring', deps: {} }
  assert.deepEqual(FROZEN, ['@pwfabric/authoring'])
  const all = [...pkgs('4.4.0', '4.4.0', '4.4.0'), frozen]
  const p = planRelease('v4.4.0', false, all)
  assert.deepEqual(p.packages.sort(), core('4.4.0').map((c) => c.name).sort())
  assert.equal(p.coreVersion, '4.4.0')
  assert.equal(cliFloor(all), '4.4.0')
  assert.deepEqual(planRelease('cli@4.4.0', false, all).packages, ['@pwfabric/cli'])
  // frozen first in the list changes nothing
  assert.equal(planRelease('v4.4.0', false, [frozen, ...pkgs('4.4.0', '4.4.0', '4.4.0')]).coreVersion, '4.4.0')
})

test('this repository: a tag for its own versions plans cleanly', () => {
  const packages = readPackages()
  const coreV = packages.find((p) => p.name === '@pwfabric/core').version
  const cliV = packages.find((p) => p.name === '@pwfabric/cli').version
  const plan = planRelease(`v${coreV}`, coreV.includes('-'), packages)
  assert.equal(plan.packages.length, packages.length - 2)
  assert.ok(!plan.packages.includes('@pwfabric/authoring'))
  assert.ok(!plan.packages.includes(CLI))
  assert.deepEqual(planRelease(`cli@${cliV}`, cliV.includes('-'), packages).packages, ['@pwfabric/cli'])
})

test('promote never moves latest backwards', () => {
  assert.equal(decide(null, '4.3.0'), 'add')
  assert.equal(decide('4.2.0', '4.3.0'), 'add')
  assert.equal(decide('4.3.0', '4.3.0'), 'keep')
  assert.equal(decide('4.4.0', '4.3.0'), 'keep')
})

test('promote fails closed', () => {
  // a lookup that fails is an error, never "no latest"
  assert.throws(() => currentLatest('@pwfabric/core', () => ({ ok: false, out: 'npm error code ETIMEDOUT', stdout: '' })), /failed/)
  assert.throws(() => currentLatest('@pwfabric/core', () => ({ ok: false, out: 'npm error code E401', stdout: '' })), /failed/)
  assert.equal(currentLatest('@pwfabric/core', () => ({ ok: false, out: 'npm error code E404', stdout: '' })), null)
  assert.equal(currentLatest('@pwfabric/core', () => ({ ok: true, out: '', stdout: '' })), null)
  assert.equal(currentLatest('@pwfabric/core', () => ({ ok: true, out: '4.2.0', stdout: '4.2.0' })), '4.2.0')
  // only an explicit "no latest" (null) adds without comparing
  assert.throws(() => decide(undefined, '4.3.0'), /not a valid/)
  assert.throws(() => decide('', '4.3.0'), /not a valid/)
  assert.throws(() => decide('npm ERR! code E404', '4.3.0'), /not a valid/)
  assert.throws(() => decide('4.2.0', 'latest'), /not a valid/)
  assert.throws(() => decide('4.2.0', '4.3'), /not a valid/)
})

test('the floor leg: this checkout\'s core when the floor is its own version, else the floor\'s tag', () => {
  assert.deepEqual(floorPlan(pkgs('4.3.0', '4.3.0', '4.3.0')), { floor: '4.3.0', coreVersion: '4.3.0', current: true, tag: 'v4.3.0' })
  assert.deepEqual(floorPlan(pkgs('4.3.0', '4.3.0', '4.2.0')), { floor: '4.2.0', coreVersion: '4.3.0', current: false, tag: 'v4.2.0' })
})

test('the dispatch inputs name an existing stable version, nothing else', () => {
  assert.equal(tagFromInputs('core', '4.3.0'), 'v4.3.0')
  assert.equal(tagFromInputs('cli', '4.3.0'), 'cli@4.3.0')
  for (const [k, v] of [['core', '5.0.0-next.1'], ['core', 'v4.3.0'], ['core', '4.3'], ['core', '4.3.0; rm -rf /'], ['core', ''], ['core', undefined], ['both', '4.3.0'], ['', '4.3.0'], [undefined, '4.3.0']]) {
    assert.throws(() => tagFromInputs(k, v), `${k} ${v}`)
  }
  // the plan is the one the tag would give, so a version the checkout does not carry is refused
  assert.equal(planRelease(tagFromInputs('core', '4.3.0'), undefined, pkgs('4.3.0', '4.3.0', '4.3.0')).kind, 'core')
  assert.throws(() => planRelease(tagFromInputs('core', '4.3.0'), undefined, pkgs('4.4.0', '4.3.0', '4.3.0')))
})
