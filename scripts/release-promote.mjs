#!/usr/bin/env node
/**
 * Move the dist-tag `latest` of each published package to the verified version.
 *
 *   node scripts/release-promote.mjs --version 4.3.0 --packages "@pwfabric/core ..." [--dry-run]
 *
 * Runs on npmjs only (the registry of the environment: NODE_AUTH_TOKEN with
 * dist-tag rights on the @pwfabric scope). It never moves `latest` backwards:
 * a package whose `latest` is already newer than this version (a re-run of an
 * old release) is left alone and reported. Node built-ins and npm only.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { compare } from './release-set.mjs'

const REGISTRY = 'https://registry.npmjs.org/'

function npm(args) {
  const r = spawnSync('npm', [...args, `--registry=${REGISTRY}`, `--@pwfabric:registry=${REGISTRY}`], { encoding: 'utf8', shell: process.platform === 'win32' })
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), stdout: (r.stdout ?? '').trim() }
}

const SEMVER = /^\d+\.\d+\.\d+(?:-next\.\d+)?$/

/**
 * What to do for one package: 'add', or 'keep' when latest is already this
 * version or newer. Fails closed: `current` is a version, or null when the
 * lookup SUCCEEDED and the registry has no `latest` at all; anything that is
 * not valid semver (an error text, an empty string, undefined) throws.
 */
export function decide(current, version) {
  if (!SEMVER.test(version)) throw new Error(`"${version}" is not a valid version`)
  if (current === null) return 'add'
  if (typeof current !== 'string' || !SEMVER.test(current)) throw new Error(`latest "${current}" is not a valid version`)
  return compare(current, version) >= 0 ? 'keep' : 'add'
}

/** The registry's `latest` of a package: a version, or null when it has none. Throws when the lookup fails. */
export function currentLatest(pkg, run = npm) {
  const r = run(['view', pkg, 'dist-tags.latest'])
  if (r.ok) return r.stdout === '' ? null : r.stdout
  // Absent only when npm says so explicitly (E404); any other failure aborts.
  if (/\bE404\b/.test(r.out)) return null
  throw new Error(`npm view ${pkg} dist-tags.latest failed: ${r.out.split('\n')[0]}`)
}

function main(argv) {
  const arg = (name) => {
    const at = argv.indexOf(name)
    return at >= 0 ? argv[at + 1] : undefined
  }
  const version = arg('--version')
  const packages = (arg('--packages') ?? '').split(/\s+/).filter(Boolean)
  if (!version || !packages.length) throw new Error('usage: release-promote.mjs --version <v> --packages "<names>" [--dry-run]')
  if (version.includes('-')) throw new Error(`${version} is a prerelease: it is never promoted to latest`)
  const dry = argv.includes('--dry-run')
  const rows = []
  let failed = false
  for (const pkg of packages) {
    let current
    let action
    try {
      current = currentLatest(pkg)
      action = decide(current, version)
    } catch (err) {
      failed = true
      rows.push(`| ${pkg} | ? | ABORTED: ${err.message} |`)
      continue
    }
    if (action === 'keep') {
      rows.push(`| ${pkg} | ${current} | kept (already ${version} or newer) |`)
      continue
    }
    if (dry) {
      rows.push(`| ${pkg} | ${current ?? 'none'} | would become ${version} |`)
      continue
    }
    const r = npm(['dist-tag', 'add', `${pkg}@${version}`, 'latest'])
    if (!r.ok) failed = true
    rows.push(`| ${pkg} | ${current ?? 'none'} | ${r.ok ? `now ${version}` : `FAILED: ${r.out.split('\n')[0]}`} |`)
  }
  const text = `### latest on npmjs\n\n| package | was | result |\n|---|---|---|\n${rows.join('\n')}\n`
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
  if (failed) throw new Error('npm dist-tag add failed (the token needs publish and dist-tag rights on @pwfabric)')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`release-promote: ${err.message}`)
    process.exitCode = 1
  }
}
