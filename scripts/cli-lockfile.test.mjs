// node --test scripts/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installMismatches, lockfileProblems, PLATFORMS, publishedManifest } from './cli-lockfile.mjs'
import { installedBelow } from './release-verify.mjs'

const PKG = {
  name: '@pwfabric/cli',
  version: '9.1.0',
  license: 'Apache-2.0',
  dependencies: { '@pwfabric/core': 'workspace:^9.0.0', esbuild: '^0.28.2', exact: '1.2.3' },
  devDependencies: { vitest: '^5.0.0' },
}
const MANIFEST = publishedManifest(PKG)
const entry = (name, version, more = {}) => ({ version, resolved: `https://registry.npmjs.org/${name}/-/${version}.tgz`, integrity: 'sha512-abc=', ...more })
const lock = () => ({
  name: PKG.name,
  version: PKG.version,
  lockfileVersion: 3,
  packages: {
    '': { name: PKG.name, version: PKG.version, dependencies: { ...MANIFEST.dependencies } },
    'node_modules/@pwfabric/core': entry('@pwfabric/core', '9.0.4'),
    'node_modules/esbuild': entry('esbuild', '0.28.2'),
    'node_modules/exact': entry('exact', '1.2.3'),
    ...Object.fromEntries(PLATFORMS.map((p) => [`node_modules/@esbuild/${p}`, entry(`@esbuild/${p}`, '0.28.2', { optional: true })])),
  },
})
const after = (change) => {
  const l = lock()
  change(l.packages, l)
  return lockfileProblems(l, MANIFEST)
}

test('the published manifest has plain ranges and no devDependencies', () => {
  assert.deepEqual(MANIFEST.dependencies, { '@pwfabric/core': '^9.0.0', esbuild: '^0.28.2', exact: '1.2.3' })
  assert.equal(MANIFEST.devDependencies, undefined)
  assert.throws(() => publishedManifest({ ...PKG, dependencies: { a: 'workspace:*' } }), /a: "workspace:\*" is not a version/)
})

test('the CLI of this checkout has a manifest a lockfile can be made for', () => {
  const pkg = JSON.parse(readFileSync(new URL('../packages/cli/package.json', import.meta.url), 'utf8'))
  assert.ok(Object.keys(publishedManifest(pkg).dependencies).includes('@pwfabric/core'))
  assert.ok(pkg.files.includes('npm-shrinkwrap.json'))
})

test('a lockfile that fits has no problems', () => {
  assert.deepEqual(lockfileProblems(lock(), MANIFEST), [])
})

test('a lockfile that cannot be shipped says why', () => {
  assert.match(after((_, l) => (l.version = '9.0.9')).join(), /it is for @pwfabric\/cli@9\.0\.9/)
  assert.match(after((_, l) => (l.lockfileVersion = 2)).join(), /lockfileVersion is 2/)
  assert.match(after((p) => (p[''].dependencies.exact = '1.2.4')).join(), /its dependencies are not those of package\.json/)
  assert.match(after((p) => (p['node_modules/x'] = entry('x', '1.0.0', { dev: true }))).join(), /node_modules\/x is a development package/)
  assert.match(after((p) => (p['node_modules/exact'].resolved = 'https://npm.pkg.github.com/exact.tgz')).join(), /does not come from/)
  assert.match(after((p) => delete p['node_modules/exact'].integrity).join(), /no single sha512/)
  assert.match(after((p) => delete p['node_modules/exact']).join(), /exact is missing/)
  assert.match(after((p) => delete p['node_modules/@esbuild/darwin-arm64']).join(), /darwin-arm64 is missing/)
})

test('an install is compared with the lockfile, packages of another system aside', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pwf-lock-test-'))
  try {
    const put = (path, version) => {
      mkdirSync(join(dir, path), { recursive: true })
      writeFileSync(join(dir, path, 'package.json'), JSON.stringify({ version }))
    }
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true })
    put('node_modules/@pwfabric/core', '9.0.4')
    put('node_modules/esbuild', '0.28.2')
    put('node_modules/exact', '1.2.3')
    put('node_modules/@esbuild/linux-x64', '0.28.2')
    assert.deepEqual(installMismatches(lock(), installedBelow(dir)), [])
    put('node_modules/@pwfabric/core', '9.0.5')
    put('node_modules/exact/node_modules/extra', '1.0.0')
    rmSync(join(dir, 'node_modules', 'esbuild'), { recursive: true })
    assert.deepEqual(installMismatches(lock(), installedBelow(dir)).sort(), [
      'node_modules/@pwfabric/core is 9.0.5, the lockfile says 9.0.4',
      'node_modules/esbuild@0.28.2 is not installed',
      'node_modules/exact/node_modules/extra@1.0.0 is not in the lockfile',
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('release.yml writes the lockfile before a CLI release is published, and only there', () => {
  const yml = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
  const write = yml.indexOf('node scripts/cli-lockfile.mjs --write')
  assert.ok(write > 0)
  assert.equal(yml.indexOf('node scripts/cli-lockfile.mjs --write', write + 1), -1)
  assert.match(yml.slice(yml.lastIndexOf('\n', write), write), /\[ "\$KIND" = cli \]/)
  assert.ok(yml.indexOf('--access public --no-git-checks --tag next', write) > 0)
})
