// node --test scripts/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decide } from './release-promote.mjs'
import { cliFloor, compare, parseTag, planRelease, readPackages } from './release-set.mjs'

const core = (v) =>
  ['contracts', 'core', 'runtime', 'runner', 'compiler', 'pack', 'embed', 'authoring'].map((n) => ({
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
  assert.equal(p.packages.length, 8)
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
  exact[8].deps['@pwfabric/core'] = 'workspace:*'
  assert.throws(() => cliFloor(exact), /workspace:\^/)
})

test('compare', () => {
  assert.equal(compare('4.2.0', '4.10.0'), -1)
  assert.equal(compare('5.0.0-next.1', '5.0.0'), -1)
  assert.equal(compare('5.0.0-next.10', '5.0.0-next.9'), 1)
  assert.equal(compare('4.2.0', '4.2.0'), 0)
})

test('this repository: a tag for its own versions plans cleanly', () => {
  const packages = readPackages()
  const coreV = packages.find((p) => p.name === '@pwfabric/core').version
  const cliV = packages.find((p) => p.name === '@pwfabric/cli').version
  assert.equal(planRelease(`v${coreV}`, false, packages).packages.length, packages.length - 1)
  assert.deepEqual(planRelease(`cli@${cliV}`, false, packages).packages, ['@pwfabric/cli'])
})

test('promote never moves latest backwards', () => {
  assert.equal(decide(undefined, '4.3.0'), 'add')
  assert.equal(decide('4.2.0', '4.3.0'), 'add')
  assert.equal(decide('4.3.0', '4.3.0'), 'keep')
  assert.equal(decide('4.4.0', '4.3.0'), 'keep')
})
