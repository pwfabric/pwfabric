#!/usr/bin/env node
/**
 * Verify a release on the public npm registry, from a clean machine.
 *
 *   node scripts/release-verify.mjs --version 4.3.0 --packages "@pwfabric/core @pwfabric/pack"
 *        [--kind core|cli] [--cli-version 4.3.0] [--cli-tarball <file>] [--foundation <folder>]
 *        [--timeout-min 30] [--interval-s 30]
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
 *      installed in a clean project; npm resolves the core from npmjs, so the
 *      core just published is what is tested.
 *    - a CLI release (--kind cli): `npx @pwfabric/cli@<cli-version>` from npmjs.
 *
 * Only the public npm registry is used: no token, no project .npmrc, no
 * node_modules of this repository. A scoped registry (`@pwfabric:registry`, which
 * setup-node writes for GitHub Packages) wins over `registry`, so every npm call
 * names the scope's registry itself and reads an empty user config. Exit 0 = the release can be promoted.
 * On failure it writes a summary to $GITHUB_STEP_SUMMARY and exits 1.
 * Node built-ins and npm only.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const REGISTRY = 'https://registry.npmjs.org/'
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

function run(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32', ...options })
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), stdout: (r.stdout ?? '').trim() }
}

/** Environment of every npm call: npmjs only, no auth, no project config. */
function cleanEnv(cache) {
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

function npmView(spec, env) {
  const r = run('npm', ['view', spec, 'dist.tarball', ...npmjsFlags(env.npm_config_userconfig)], { env })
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
  if (!version || !packages.length) throw new Error('usage: release-verify.mjs --version <v> --packages "<names>" [--cli-version <v> --foundation <dir>]')
  if (cliVersion && !foundation) throw new Error('--cli-version needs --foundation <folder>')
  const source = cliVersion ? cliSource(kind) : undefined
  if (source === 'checkout' && !cliTarball) throw new Error('a core release needs --cli-tarball <file>: the CLI of this checkout, packed')

  const work = mkdtempSync(join(tmpdir(), 'pwf-verify-'))
  const env = cleanEnv(join(work, 'npm-cache'))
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
          const reason = await servedReason(pkg, version, env)
          if (reason === null) pending.delete(pkg)
        }
        return pending.size ? `not served yet: ${[...pending].join(', ')}` : null
      },
      { timeoutMs, intervalMs, log: (m) => console.log(m) }
    )
    if (why) return fail(`Not on npmjs after waiting: ${why}`, [...pending].map((p) => `${p}@${version}`).join('\n'))
    steps.push(`${packages.length} package(s) listed on npmjs with a tarball that answers 200`)

    if (cliVersion) {
      const flags = npmjsFlags(env.npm_config_userconfig)
      let pwf
      let label
      if (source === 'checkout') {
        // A clean project; npm resolves the CLI's core ranges from npmjs.
        const proj = join(work, 'cli-project')
        mkdirSync(proj)
        writeFileSync(join(proj, 'package.json'), '{"name":"verify-cli","version":"0.0.0","private":true}\n')
        const inst = run('npm', ['install', '--no-audit', '--no-fund', resolve(cliTarball), ...flags], { env, cwd: proj })
        if (!inst.ok) return fail(`installing the CLI of this checkout (${cliTarball}) on npmjs failed`, inst.out)
        pwf = (args) => run('npx', ['--no-install', 'pwf', ...args], { env, cwd: proj })
        label = `the CLI of this checkout, installed from its tarball against npmjs`
      } else {
        pwf = (args) => run('npx', ['--yes', ...flags, `@pwfabric/cli@${cliVersion}`, ...args], { env, cwd: work })
        label = `@pwfabric/cli@${cliVersion} from npmjs`
      }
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
  const text = `### Release ${version} verified on npmjs\n\n${steps.map((s) => `- ${s}`).join('\n')}\n`
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`release-verify: ${err.message}`)
    process.exit(1)
  })
}
