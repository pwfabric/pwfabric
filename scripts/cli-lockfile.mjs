#!/usr/bin/env node
/**
 * The lockfile a stable CLI release ships: `npm-shrinkwrap.json`.
 *
 *   node scripts/cli-lockfile.mjs --write            write packages/cli/npm-shrinkwrap.json
 *   node scripts/cli-lockfile.mjs --check <file>     check such a file against packages/cli/package.json
 *
 * Without it `npx @pwfabric/cli@X.Y.Z` pins the CLI alone: npm picks the newest
 * version every range of its dependencies allows, on the day of the install.
 * npm reads an `npm-shrinkwrap.json` inside a published package and installs
 * exactly what it names. (pnpm and Yarn do not read it.)
 *
 * The file is made while the CLI is published (release.yml), not committed. It
 * can name only versions that are on npmjs, and a pull request that raises the
 * core and the CLI together has a core that is not there yet. A committed file
 * would also pin the CLI that a core release is verified with to an older core.
 *
 * Node built-ins and npm only.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cleanEnv, npmjsFlags } from './release-verify.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const REGISTRY = 'https://registry.npmjs.org/'
export const LOCKFILE = 'npm-shrinkwrap.json'

/** The systems whose native packages a release must name, wherever the file was made. */
export const PLATFORMS = ['win32-x64', 'win32-arm64', 'darwin-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64']

/** The manifest npm sees for the published CLI: `workspace:` ranges as pnpm writes them, no devDependencies. */
export function publishedManifest(pkg) {
  const ranges = (deps = {}) =>
    Object.fromEntries(
      Object.entries(deps).map(([name, range]) => {
        const plain = range.replace(/^workspace:/, '')
        if (!/^[\^~]?\d+\.\d+\.\d+/.test(plain)) throw new Error(`${name}: "${range}" is not a version or a ^ or ~ range`)
        return [name, plain]
      })
    )
  const out = { name: pkg.name, version: pkg.version, license: pkg.license }
  out.dependencies = ranges(pkg.dependencies)
  if (pkg.optionalDependencies) out.optionalDependencies = ranges(pkg.optionalDependencies)
  if (pkg.bin) out.bin = pkg.bin
  if (pkg.engines) out.engines = pkg.engines
  return out
}

const same = (a = {}, b = {}) => {
  const sorted = (o) => JSON.stringify(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)))
  return sorted(a) === sorted(b)
}

/** What is wrong with a lockfile for this manifest; empty = it can be shipped. */
export function lockfileProblems(lock, manifest) {
  const out = []
  if (lock.lockfileVersion !== 3) out.push(`lockfileVersion is ${lock.lockfileVersion}, not 3`)
  if (lock.name !== manifest.name || lock.version !== manifest.version) out.push(`it is for ${lock.name}@${lock.version}, not ${manifest.name}@${manifest.version}`)
  const packages = lock.packages ?? {}
  const root = packages[''] ?? {}
  for (const field of ['dependencies', 'optionalDependencies']) {
    if (!same(root[field], manifest[field])) out.push(`its ${field} are not those of package.json`)
  }
  if (root.devDependencies) out.push('it names devDependencies')
  for (const [path, p] of Object.entries(packages)) {
    if (path === '') continue
    if (p.dev || p.link) out.push(`${path} is a ${p.link ? 'link' : 'development package'}`)
    if (!p.resolved?.startsWith(REGISTRY)) out.push(`${path} does not come from ${REGISTRY}`)
    if (!/^sha512-[A-Za-z0-9+/=]+$/.test(p.integrity ?? '')) out.push(`${path} has no single sha512 hash`)
  }
  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
    if (!packages[`node_modules/${name}`]) out.push(`${name} is missing`)
  }
  for (const platform of PLATFORMS) {
    if (!packages[`node_modules/@esbuild/${platform}`]) out.push(`esbuild's package for ${platform} is missing`)
  }
  return out
}

/**
 * What an install of the CLI did not take from the lockfile it shipped with:
 * `installed` lists { path, version } below the CLI's own folder, `path` as the
 * lockfile writes it. A package for another system may be absent; nothing else may.
 */
export function installMismatches(lock, installed) {
  const out = []
  const versions = new Map(installed.map((p) => [p.path, p.version]))
  for (const { path, version } of installed) {
    const locked = lock.packages[path]
    if (!locked) out.push(`${path}@${version} is not in the lockfile`)
    else if (locked.version !== version) out.push(`${path} is ${version}, the lockfile says ${locked.version}`)
  }
  for (const [path, p] of Object.entries(lock.packages)) {
    if (path !== '' && !p.optional && !p.peer && !versions.has(path)) out.push(`${path}@${p.version} is not installed`)
  }
  return out
}

function write(dir) {
  const manifest = publishedManifest(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')))
  if (/-/.test(manifest.version)) throw new Error(`${manifest.version} is a prerelease: its core is not on npmjs, so it ships no lockfile`)
  const work = mkdtempSync(join(tmpdir(), 'pwf-lock-'))
  try {
    const cache = join(work, 'cache')
    const project = join(work, 'cli')
    mkdirSync(cache)
    mkdirSync(project)
    const env = cleanEnv(cache, 'npmjs')
    writeFileSync(env.npm_config_userconfig, '')
    writeFileSync(join(project, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
    const args = ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', ...npmjsFlags(env.npm_config_userconfig)]
    const r = spawnSync('npm', args, { cwd: project, env, encoding: 'utf8', shell: process.platform === 'win32' })
    if (r.status !== 0) throw new Error(`npm could not resolve the CLI's dependencies on npmjs:\n${r.stdout}${r.stderr}`)
    const file = join(project, 'package-lock.json')
    const lock = JSON.parse(readFileSync(file, 'utf8'))
    const problems = lockfileProblems(lock, manifest)
    if (problems.length) throw new Error(`the lockfile cannot be shipped:\n${problems.join('\n')}`)
    copyFileSync(file, join(dir, LOCKFILE))
    return lock
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function main(argv) {
  const dir = join(ROOT, 'packages', 'cli')
  if (argv[0] === '--write') {
    const lock = write(dir)
    console.log(`packages/cli/${LOCKFILE}: ${Object.keys(lock.packages).length - 1} packages`)
    for (const [path, p] of Object.entries(lock.packages)) if (/(^|\/)@pwfabric\/[^/]+$/.test(path)) console.log(`  ${path.replace(/^.*node_modules\//, '')} ${p.version}`)
  } else if (argv[0] === '--check' && argv[1]) {
    const manifest = publishedManifest(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')))
    const problems = lockfileProblems(JSON.parse(readFileSync(resolve(argv[1]), 'utf8')), manifest)
    if (problems.length) throw new Error(problems.join('\n'))
    console.log(`${argv[1]} fits ${manifest.name}@${manifest.version}`)
  } else {
    throw new Error('usage: cli-lockfile.mjs --write | --check <file>')
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`cli-lockfile: ${err.message}`)
    process.exit(1)
  }
}
