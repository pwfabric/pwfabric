#!/usr/bin/env node
/**
 * Which packages does a release tag publish, and under which rules?
 *
 *   v4.3.0            the core, every package in packages/ except the CLI
 *   v5.0.0-next.1     the core as a prerelease (from the `next-major` branch)
 *   cli@4.3.1         only @pwfabric/cli
 *   cli@4.4.0-next.0  only @pwfabric/cli, as a prerelease
 *
 * The core packages (contracts, core, runtime, runner, compiler, pack, and
 * `embed` while it lives as a shim of the runner) share one version. The
 * frozen packages (FROZEN below: `authoring`) stay in packages/ but are in no
 * release set: no tag publishes them, the lockstep check and the CLI floor
 * ignore them. The CLI has its own version line and depends
 * on the core with caret ranges inside one major: `workspace:^X.Y.Z` in its
 * package.json, which pnpm publishes as `^X.Y.Z`. X.Y.Z is the oldest core the
 * CLI is built and tested against (the "floor"); raise it by hand when the CLI
 * starts to need a newer core.
 *
 * Every publish goes to the dist-tag `next`; only a stable version is
 * promoted to `latest` afterwards (release.yml). A prerelease is `X.Y.Z-next.N`
 * and is never promoted.
 *
 * Usage:
 *   node scripts/release-set.mjs --tag <tag> [--prerelease true|false] [--github-output]
 *   node scripts/release-set.mjs --kind core|cli --version X.Y.Z   the same plan for an existing stable version
 *   node scripts/release-set.mjs --floor      print the lowest core version the CLI allows
 *   node scripts/release-set.mjs --floor-plan the floor, the core version here, and whether the floor is this checkout's core
 *
 * `--prerelease` is the GitHub Release's own Pre-release flag; it has to agree
 * with the version. With `--github-output` the result is also appended to
 * $GITHUB_OUTPUT. Node built-ins only.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const CLI = '@pwfabric/cli'
/**
 * Packages that stay in the repository but are published by no release.
 * `@pwfabric/authoring` is frozen (last published 4.3.0; its source carries
 * 4.3.1, never published) and removed in 5.0 (ADR-231): a block declares its props in manifest.json, and the
 * renderer bundle seeds the old `@pwfabric/authoring` import for packs that
 * still use it (packages/runner/src/embed/authoring-compat.ts). Its source
 * keeps its own version; a tag's group never includes it.
 */
export const FROZEN = Object.freeze(['@pwfabric/authoring'])
/** Is `name` a frozen package? */
export const isFrozen = (name) => FROZEN.includes(name)
const STABLE = /^(\d+)\.(\d+)\.(\d+)$/
const NEXT = /^(\d+)\.(\d+)\.(\d+)-next\.(\d+)$/

/** The public packages of a checkout: [{ name, version, dir, deps }]. */
export function readPackages(root = ROOT) {
  const out = []
  for (const dir of readdirSync(join(root, 'packages'))) {
    const file = join(root, 'packages', dir, 'package.json')
    if (!existsSync(file)) continue
    const pkg = JSON.parse(readFileSync(file, 'utf8'))
    if (pkg.private) continue
    out.push({ name: pkg.name, version: pkg.version, dir: `packages/${dir}`, deps: pkg.dependencies ?? {} })
  }
  return out
}

/** A tag → { kind, version }, or an Error naming what is wrong with it. */
export function parseTag(tag) {
  const cli = /^cli@(.+)$/.exec(tag)
  const core = /^v(.+)$/.exec(tag)
  const version = (cli ?? core)?.[1]
  if (!version) throw new Error(`tag "${tag}": expected v<version> (the core) or cli@<version> (the CLI)`)
  if (!STABLE.test(version) && !NEXT.test(version)) {
    throw new Error(`tag "${tag}": "${version}" is neither X.Y.Z nor X.Y.Z-next.N (the only prerelease form)`)
  }
  return { kind: cli ? 'cli' : 'core', version }
}

/**
 * The tag of an existing STABLE version, from the inputs of the verify-and-promote
 * dispatch: `kind` is `core` or `cli`, `version` is X.Y.Z. A prerelease is never
 * promoted, so it is refused here. Anything else (spaces, a ref, a shell word) throws.
 */
export function tagFromInputs(kind, version) {
  if (kind !== 'core' && kind !== 'cli') throw new Error(`kind must be core or cli (got "${String(kind)}")`)
  if (typeof version !== 'string' || !STABLE.test(version)) throw new Error(`version must be a stable X.Y.Z (got "${String(version)}"): a prerelease is never promoted`)
  return kind === 'cli' ? `cli@${version}` : `v${version}`
}

/** The lowest core version the CLI's `workspace:^X.Y.Z` ranges allow. */
export function cliFloor(packages) {
  const cli = packages.find((p) => p.name === CLI)
  if (!cli) throw new Error(`${CLI} is not in packages/`)
  const core = packages.filter((p) => p.name !== CLI && !isFrozen(p.name))
  const coreVersion = core[0]?.version
  const floors = []
  for (const [name, range] of Object.entries(cli.deps)) {
    if (!core.some((p) => p.name === name)) continue
    const m = /^workspace:\^(\d+\.\d+\.\d+(?:-next\.\d+)?)$/.exec(range)
    if (!m) throw new Error(`${CLI} depends on ${name} as "${range}": write "workspace:^<floor>" (published as a caret range)`)
    floors.push(m[1])
  }
  if (!floors.length) throw new Error(`${CLI} has no dependency on the core`)
  const floor = floors.reduce((a, b) => (compare(a, b) >= 0 ? a : b))
  if (coreVersion && (compare(floor, coreVersion) > 0 || major(floor) !== major(coreVersion))) {
    throw new Error(`${CLI} floor ${floor} must be a ${major(coreVersion)}.x version no newer than the core ${coreVersion}`)
  }
  return floor
}

const major = (v) => v.split('.')[0]

/** Semver order for the two shapes allowed here (a prerelease sorts before its release). */
export function compare(a, b) {
  const pa = a.split('-')
  const pb = b.split('-')
  const na = pa[0].split('.').map(Number)
  const nb = pb[0].split('.').map(Number)
  for (let i = 0; i < 3; i++) if (na[i] !== nb[i]) return na[i] < nb[i] ? -1 : 1
  if (pa[1] === undefined && pb[1] === undefined) return 0
  if (pa[1] === undefined) return 1
  if (pb[1] === undefined) return -1
  return Math.sign(Number(pa[1].split('.')[1]) - Number(pb[1].split('.')[1]))
}

/**
 * The release a tag stands for. Throws when the tag does not fit the
 * packages: a wrong version in any package of the group, a GitHub Release
 * flagged against its version, a CLI floor the core cannot satisfy.
 */
export function planRelease(tag, prereleaseFlag, packages) {
  const { kind, version } = parseTag(tag)
  const prerelease = version.includes('-')
  if (prereleaseFlag !== undefined && prereleaseFlag !== prerelease) {
    throw new Error(
      prerelease
        ? `${tag} is a prerelease version: mark the GitHub Release as Pre-release`
        : `${tag} is a stable version but the GitHub Release is marked Pre-release`
    )
  }
  const group = packages.filter((p) => !isFrozen(p.name) && (kind === 'cli') === (p.name === CLI))
  if (!group.length) throw new Error(`no package in the ${kind} group`)
  const bad = group.filter((p) => p.version !== version).map((p) => `${p.name}@${p.version}`)
  if (bad.length) throw new Error(`tag ${tag} but: ${bad.join(', ')}`)
  const floor = cliFloor(packages)
  const coreVersion = packages.find((p) => p.name !== CLI && !isFrozen(p.name)).version
  return {
    kind,
    version,
    prerelease,
    // Every publish lands on `next`; promotion to `latest` is a later job.
    distTag: 'next',
    // Prereleases are internal: GitHub Packages only, never npmjs. A stable release goes to npmjs only.
    registry: prerelease ? 'github' : 'npmjs',
    promote: !prerelease,
    packages: group.map((p) => p.name),
    // The CLI version the verify job runs: the one published now, or for a
    // core release the one in this checkout.
    cliVersion: kind === 'cli' ? version : packages.find((p) => p.name === CLI).version,
    coreVersion,
    cliFloor: floor,
    // A core prerelease is outside every CLI range of the stable line, so the
    // CLI cannot be exercised against it.
    exerciseCli: !(kind === 'core' && prerelease),
  }
}

/**
 * Where the floor leg gets its core. When the floor IS the core version of this
 * checkout (a release that raises the floor to itself), there is no tag for it
 * yet and this checkout's core is that core: `current` is true. Otherwise the
 * core is built from the tag `v<floor>`.
 */
export function floorPlan(packages) {
  const floor = cliFloor(packages)
  const coreVersion = packages.find((p) => p.name !== CLI && !isFrozen(p.name))?.version
  return { floor, coreVersion, current: floor === coreVersion, tag: `v${floor}` }
}

function main(argv) {
  const arg = (name) => {
    const at = argv.indexOf(name)
    return at >= 0 ? argv[at + 1] : undefined
  }
  const packages = readPackages()
  if (argv.includes('--floor')) {
    console.log(cliFloor(packages))
    return
  }
  if (argv.includes('--floor-plan')) {
    console.log(JSON.stringify(floorPlan(packages)))
    return
  }
  // An existing version, named by kind and version (the verify-and-promote dispatch).
  const tag = arg('--kind') !== undefined || arg('--version') !== undefined ? tagFromInputs(arg('--kind'), arg('--version')) : arg('--tag')
  if (!tag) throw new Error('usage: release-set.mjs --tag <tag> | --kind <core|cli> --version <X.Y.Z> [--prerelease true|false] [--github-output] | --floor')
  const flag = arg('--prerelease')
  const plan = planRelease(tag, flag === undefined || flag === '' ? undefined : flag === 'true', packages)
  console.log(JSON.stringify(plan, null, 2))
  if (argv.includes('--github-output') && process.env.GITHUB_OUTPUT) {
    const lines = Object.entries(plan).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(' ') : v}`)
    appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n')
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`release-set: ${err.message}`)
    process.exitCode = 1
  }
}
