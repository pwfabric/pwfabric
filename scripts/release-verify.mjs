#!/usr/bin/env node
/**
 * Verify a release from a clean machine: on the public npm registry (a stable
 * release, which is published to npmjs only) or on GitHub Packages (a
 * prerelease, which is published there only and never to npmjs).
 *
 *   node scripts/release-verify.mjs --version 4.3.0 --packages "@pwfabric/core @pwfabric/pack"
 *        [--kind core|cli] [--cli-version 4.3.0] [--cli-tarball <file>] [--foundation <folder>]
 *        [--timeout-min 30] [--interval-s 30] [--registry github|npmjs]
 *
 * --registry defaults to what the version says (`registryFor`): a prerelease
 * (`X.Y.Z-next.N`) is read from GitHub Packages with $NODE_AUTH_TOKEN or
 * $GITHUB_TOKEN (`packages: read`) through a temporary user config that points
 * `@pwfabric` at npm.pkg.github.com; a stable version from npmjs, with no token.
 * Everything below applies to either registry.
 *
 * 1. Waits (default: up to 30 minutes, every 30 s) until `npm view
 *    <pkg>@<version>` answers for every package AND its tarball URL answers 200:
 *    a registry lists a version minutes before it serves the file.
 * 2. With --cli-version: runs `pwf --version`, then creates, validates and builds
 *    a minimal app with that CLI, on the foundation folder given (a tiny
 *    fixture from this repo), on an empty npm cache. Which CLI (`cliSource`):
 *    - a CORE release (--kind core): the CLI is released separately and later,
 *      so there is no CLI of this version on npmjs. The CLI of THIS checkout
 *      (--cli-tarball, a `pnpm pack` of it; its core ranges are `^<core>`) is
 *      installed in a clean project with every package of the release pinned to
 *      exactly <version> (overrides plus explicit installs): the core just
 *      published is what is tested.
 *    - a CLI release (--kind cli): `@pwfabric/cli@<cli-version>` installed from npmjs.
 *    Afterwards every @pwfabric/* copy in the project, nested ones included, is
 *    read: any package of the release that is not exactly the released version
 *    (and a CLI that is not exactly <cli-version>) fails the verification.
 *    A stable CLI release must ship its lockfile (cli-lockfile.mjs), and what npm
 *    installed below the CLI must be what that file names.
 *
 * One registry only per run (npmjs: no token), no project .npmrc, no
 * node_modules of this repository. A scoped registry (`@pwfabric:registry`, which
 * setup-node writes for GitHub Packages) wins over `registry`, so every npm call
 * names the scope's registry itself and reads an empty user config. Exit 0 = the release can be promoted.
 * On failure it writes a summary to $GITHUB_STEP_SUMMARY and exits 1.
 * Node built-ins and npm only.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { installMismatches, LOCKFILE } from './cli-lockfile.mjs'

const REGISTRY = 'https://registry.npmjs.org/'
const GITHUB_REGISTRY = 'https://npm.pkg.github.com/'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Retry `attempt` (returns null when done, else why not yet) until it is done or the time is up. */
export async function until(attempt, { timeoutMs, intervalMs, log = () => {}, wait = sleep, now = Date.now }) {
  const stop = now() + timeoutMs
  for (let n = 1; ; n++) {
    const why = await attempt()
    if (why === null) return null
    log(`attempt ${n}: ${why}`)
    if (now() + intervalMs > stop) return why
    await wait(intervalMs)
  }
}

/** Where the CLI under test comes from: a core release has no CLI of its version on npmjs yet. */
export function cliSource(kind) {
  if (kind !== 'core' && kind !== 'cli') throw new Error(`--kind must be core or cli (got "${kind}")`)
  return kind === 'core' ? 'checkout' : 'registry'
}

/** The flags that make one npm call read npmjs only, whatever .npmrc files and variables the runner has. */
export function npmjsFlags(userconfig) {
  return [`--registry=${REGISTRY}`, `--@pwfabric:registry=${REGISTRY}`, `--userconfig=${userconfig}`]
}

/** The registry a version is verified on: a prerelease lives on GitHub Packages only, a stable version on npmjs only. */
export function registryFor(version, explicit) {
  if (explicit !== undefined) {
    if (explicit !== 'github' && explicit !== 'npmjs') throw new Error(`--registry must be github or npmjs (got "${explicit}")`)
    return explicit
  }
  return /-next\.\d+$/.test(version) ? 'github' : 'npmjs'
}

/**
 * The flags of one npm call for a release on `registry` (the user config holds the token). Only the
 * `@pwfabric` scope ever goes to GitHub Packages: every other package (the CLI's own dependencies,
 * `@modelcontextprotocol/sdk` and the rest) comes from npmjs, which GitHub Packages does not mirror.
 */
export function registryFlags(registry, userconfig) {
  if (registry === 'npmjs') return npmjsFlags(userconfig)
  return [`--registry=${REGISTRY}`, `--@pwfabric:registry=${GITHUB_REGISTRY}`, `--userconfig=${userconfig}`]
}

/**
 * The text of the temporary user config for `registry` (npmjs: nothing, no token). For GitHub Packages
 * it routes the `@pwfabric` scope and authenticates that host; it sets no unscoped `registry=`, so the
 * default registry stays npmjs.
 */
export function userconfigText(registry, token) {
  if (registry === 'npmjs') return ''
  if (!token) throw new Error('verifying on GitHub Packages needs a token with packages: read (NODE_AUTH_TOKEN or GITHUB_TOKEN)')
  return `@pwfabric:registry=${GITHUB_REGISTRY}\n//npm.pkg.github.com/:_authToken=${token}\n`
}

/** The hosts a verify run on `registry` contacts. */
export function registryHosts(registry) {
  return registry === 'npmjs' ? ['registry.npmjs.org'] : ['npm.pkg.github.com']
}

/** Every @pwfabric/* package under `root`'s node_modules, nested copies included: [{ name, version, dir }]. */
export function collectPwfabric(root) {
  const found = []
  const walk = (modules) => {
    if (!existsSync(modules)) return
    for (const entry of readdirSync(modules, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      const dir = join(modules, entry.name)
      const pkgs = entry.name.startsWith('@') ? readdirSync(dir).map((n) => join(dir, n)) : [dir]
      for (const pkgDir of pkgs) {
        const manifest = join(pkgDir, 'package.json')
        if (existsSync(manifest)) {
          try {
            const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'))
            if (typeof name === 'string' && name.startsWith('@pwfabric/')) found.push({ name, version, dir: pkgDir })
          } catch {
            /* not a package manifest we can read: not ours */
          }
        }
        walk(join(pkgDir, 'node_modules'))
      }
    }
  }
  walk(join(root, 'node_modules'))
  return found
}

/**
 * What does not match the release: every copy of a package of `expected`
 * ({ name: exact version }) that is another version, and every expected
 * package that is not installed at all. Empty = the gate tests what was released.
 */
export function versionMismatches(found, expected) {
  const out = []
  for (const [name, version] of Object.entries(expected)) {
    const copies = found.filter((f) => f.name === name)
    if (!copies.length) out.push(`${name}@${version} is not installed`)
    for (const c of copies) if (c.version !== version) out.push(`${name} resolved to ${c.version}, not ${version} (${c.dir})`)
  }
  return out
}

/** Every package installed below `cliDir`: [{ path, version }], `path` as a lockfile writes it. */
export function installedBelow(cliDir) {
  const found = []
  const walk = (dir, prefix) => {
    const modules = join(dir, 'node_modules')
    if (!existsSync(modules)) return
    for (const entry of readdirSync(modules)) {
      if (entry.startsWith('.')) continue
      const names = entry.startsWith('@') ? readdirSync(join(modules, entry)).map((n) => `${entry}/${n}`) : [entry]
      for (const name of names) {
        const manifest = join(modules, name, 'package.json')
        if (!existsSync(manifest)) continue
        const path = `${prefix}node_modules/${name}`
        found.push({ path, version: JSON.parse(readFileSync(manifest, 'utf8')).version })
        walk(join(modules, name), `${path}/`)
      }
    }
  }
  walk(cliDir, '')
  return found
}

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32', ...options })
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), stdout: (r.stdout ?? '').trim() }
}

/** Environment of every npm call: npmjs only, no auth, no project config. */
export function cleanEnv(cache, registry) {
  const env = { ...process.env }
  // Every npm setting of the runner goes (setup-node sets NPM_CONFIG_USERCONFIG, any case), then ours.
  for (const key of Object.keys(env)) if (/^npm_config_/i.test(key) || key === 'NODE_AUTH_TOKEN') delete env[key]
  return { ...env, npm_config_registry: REGISTRY, npm_config_cache: cache, npm_config_userconfig: join(cache, 'none.npmrc') }
}

/** null when `pkg@version` is listed and its tarball is served, else why not. */
export async function servedReason(pkg, version, env, { view = npmView, get = fetch } = {}) {
  const url = view(`${pkg}@${version}`, env)
  if (!url) return `${pkg}@${version} is not listed yet`
  let res
  try {
    res = await get(url)
    await res.body?.cancel()
  } catch (err) {
    return `${url}: ${err.message}`
  }
  return res.status === 200 ? null : `${url} answers ${res.status}`
}

function npmView(spec, env, registry = 'npmjs') {
  const r = run('npm', ['view', spec, 'dist.tarball', ...registryFlags(registry, env.npm_config_userconfig)], { env })
  return r.ok && /^https?:\/\//.test(r.stdout) ? r.stdout.split(/\s+/)[0] : ''
}

async function main(argv) {
  const arg = (name) => {
    const at = argv.indexOf(name)
    return at >= 0 ? argv[at + 1] : undefined
  }
  const version = arg('--version')
  const packages = (arg('--packages') ?? '').split(/\s+/).filter(Boolean)
  const cliVersion = arg('--cli-version')
  const foundation = arg('--foundation')
  const cliTarball = arg('--cli-tarball')
  const kind = arg('--kind') ?? 'cli'
  const registry = registryFor(version ?? '', arg('--registry'))
  const where = registry === 'npmjs' ? 'npmjs' : 'GitHub Packages'
  const token = process.env.NODE_AUTH_TOKEN || process.env.GITHUB_TOKEN
  if (!version || !packages.length) throw new Error('usage: release-verify.mjs --version <v> --packages "<names>" [--cli-version <v> --foundation <dir>]')
  if (cliVersion && !foundation) throw new Error('--cli-version needs --foundation <folder>')
  const source = cliVersion ? cliSource(kind) : undefined
  if (source === 'checkout' && !cliTarball) throw new Error('a core release needs --cli-tarball <file>: the CLI of this checkout, packed')

  const work = mkdtempSync(join(tmpdir(), 'pwf-verify-'))
  const env = cleanEnv(join(work, 'npm-cache'), registry)
  mkdirSync(join(work, 'npm-cache'), { recursive: true })
  writeFileSync(env.npm_config_userconfig, userconfigText(registry, token))
  const get = (url) => fetch(url, registry === 'github' ? { headers: { authorization: `Bearer ${token}` } } : {})
  const steps = []
  const fail = (what, detail) => {
    const text = `### Release ${version} FAILED verification\n\n**${what}**\n\n\`\`\`\n${detail}\n\`\`\`\n\n` +
      'The dist-tag `latest` was **not** moved: `latest` still points at the previous version, and this version is on `next` only. ' +
      'Fix forward with a new version (a published version cannot be replaced), or re-run the failed job if it was only a slow registry.\n'
    console.error(text)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
    rmSync(work, { recursive: true, force: true })
    process.exit(1)
  }

  try {
    const timeoutMs = Number(arg('--timeout-min') ?? 30) * 60_000
    const intervalMs = Number(arg('--interval-s') ?? 30) * 1000
    const pending = new Set(packages)
    const why = await until(
      async () => {
        for (const pkg of [...pending]) {
          const reason = await servedReason(pkg, version, env, { view: (spec, e) => npmView(spec, e, registry), get })
          if (reason === null) pending.delete(pkg)
        }
        return pending.size ? `not served yet: ${[...pending].join(', ')}` : null
      },
      { timeoutMs, intervalMs, log: (m) => console.log(m) }
    )
    if (why) return fail(`Not on ${where} after waiting: ${why}`, [...pending].map((p) => `${p}@${version}`).join('\n'))
    steps.push(`${packages.length} package(s) listed on ${where} with a tarball that answers 200`)

    if (cliVersion) {
      const flags = registryFlags(registry, env.npm_config_userconfig)
      // A clean project. Every package of the release is pinned to exactly the released version
      // (`overrides` reach nested copies, the explicit installs the top level), so a `^` range of
      // the CLI cannot pull a newer core: the gate tests what was published.
      const proj = join(work, 'cli-project')
      mkdirSync(proj)
      const pinned = source === 'checkout' ? Object.fromEntries(packages.map((p) => [p, version])) : {}
      writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'verify-cli', version: '0.0.0', private: true, overrides: pinned }) + '\n')
      const wanted = source === 'checkout' ? [resolve(cliTarball), ...packages.map((p) => `${p}@${version}`)] : [`@pwfabric/cli@${cliVersion}`]
      const inst = run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts', ...wanted, ...flags], { env, cwd: proj })
      const label = source === 'checkout' ? 'the CLI of this checkout, installed from its tarball against ' + where : `@pwfabric/cli@${cliVersion} from ${where}`
      if (!inst.ok) return fail(`installing ${label} failed`, inst.out)
      const expected = { '@pwfabric/cli': cliVersion, ...(source === 'checkout' ? pinned : {}) }
      const wrong = versionMismatches(collectPwfabric(proj), expected)
      if (wrong.length) return fail(`${label} did not resolve to the released versions`, wrong.join('\n'))
      steps.push(`installed ${Object.entries(expected).map(([n, v]) => `${n}@${v}`).join(', ')}; no other copy of them in the tree`)
      if (source === 'registry' && registry === 'npmjs') {
        const cliDir = join(proj, 'node_modules', '@pwfabric', 'cli')
        if (!existsSync(join(cliDir, LOCKFILE))) return fail(`${label} ships no ${LOCKFILE}`, 'release.yml writes it before the CLI is published (scripts/cli-lockfile.mjs --write)')
        const installed = installedBelow(cliDir)
        const drift = installMismatches(JSON.parse(readFileSync(join(cliDir, LOCKFILE), 'utf8')), installed)
        if (drift.length) return fail(`${label} did not install what its ${LOCKFILE} names`, drift.join('\n'))
        steps.push(`${installed.length} packages below the CLI, each at the version its ${LOCKFILE} names`)
      }
      // The install ran with --ignore-scripts: isolated-vm ships its binaries inside the package, so the
      // first paint must still run. PWF_REQUIRE_SANDBOX turns a missing sandbox into a failed build.
      const pwf = (args) => run('npx', ['--no-install', 'pwf', ...args], { env: { ...env, PWF_REQUIRE_SANDBOX: '1' }, cwd: proj })
      const v = pwf(['--version'])
      if (!v.ok) return fail(`pwf --version failed with ${label}`, v.out)
      steps.push(`${label}: \`pwf --version\` printed ${v.stdout.split('\n').pop()}`)
      const app = join(work, 'verify-app')
      for (const args of [
        ['create', 'verify-app', '--dir', app, '--foundation', resolve(foundation)],
        ['validate', app],
        ['build', app],
      ]) {
        const r = pwf(args)
        if (!r.ok) return fail(`pwf ${args[0]} failed with ${label}`, r.out)
      }
      steps.push('a minimal app was created, validated and built with that CLI')
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  const text = `### Release ${version} verified on ${where}\n\n${steps.map((s) => `- ${s}`).join('\n')}\n`
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`release-verify: ${err.message}`)
    process.exit(1)
  })
}
