#!/usr/bin/env node
/**
 * Every BSL-licensed package names its own version in its LICENSE.
 *
 * The Business Source License parameters are per version: "Licensed Work"
 * names the version and "Change Date" is when that version becomes Apache-2.0
 * (four years after it is first published, LICENCE.md). A LICENSE left at an
 * old version ships with every later release, which is how 2.0.0 went out
 * still saying 1.0.0. This check fails while any BSL package's LICENSE names a
 * version other than the one in its package.json, or a Change Date that is
 * not a valid date at least four years after today's release.
 *
 * The licence text itself is one text: apart from the "Licensed Work" line,
 * every BSL package's LICENSE must be the same file, and it must carry the
 * notice of the official Business Source License 1.1 (the licence may be used
 * under that name only with its text unchanged).
 *
 * The packages release in two groups with their own versions: the core
 * (every package but the CLI and the frozen ones, in lockstep) and the CLI (release.yml,
 * scripts/release-set.mjs). Each LICENSE names its own package's version, so
 * a CLI release does not touch the core's LICENSE files and the other way
 * round; the core's packages must all carry the same version.
 *
 * Usage: node scripts/check-licences.mjs [--release YYYY-MM-DD] [--group core|cli]
 *   --release  the publication date to check the Change Date against
 *              (the release workflow passes the tag's date); without it,
 *              only the version and the date's shape are checked
 *   --group    with --release, check the Change Date of that group's
 *              LICENSE files only (the group being released); default: all
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isFrozen } from './release-set.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const at = process.argv.indexOf('--release')
const release = at > 0 ? process.argv[at + 1] : undefined
const groupAt = process.argv.indexOf('--group')
const only = groupAt > 0 ? process.argv[groupAt + 1] : undefined
if (only !== undefined && only !== 'core' && only !== 'cli') {
  console.error('check-licences: --group is core or cli')
  process.exit(1)
}
const groupOf = (name) => (name === '@pwfabric/cli' ? 'cli' : 'core')
/** Version of every public package of the core group, by name. */
const coreVersions = new Map()
const problems = []
/** Each BSL LICENSE with its "Licensed Work" line taken out, by package folder. */
const bodies = new Map()
/** Sentences of the official text that a LICENSE must carry, whatever its line breaks. */
const OFFICIAL = [
  'The Business Source License (this document, or the "License") is not an Open Source license. However, the Licensed Work will eventually be made available under an Open Source License, as stated in this License.',
  'License text copyright (c) 2017 MariaDB Corporation Ab, All Rights Reserved. "Business Source License" is a trademark of MariaDB Corporation Ab.',
  '4. Not to modify this License in any other way.',
]
const flat = (s) => s.replace(/\s+/g, ' ')

for (const dir of readdirSync(join(ROOT, 'packages'))) {
  const manifest = join(ROOT, 'packages', dir, 'package.json')
  if (existsSync(manifest)) {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    if (!pkg.private && groupOf(pkg.name) === 'core' && !isFrozen(pkg.name)) coreVersions.set(pkg.name, pkg.version)
  }
  const licence = join(ROOT, 'packages', dir, 'LICENSE')
  if (!existsSync(licence)) continue
  const text = readFileSync(licence, 'utf8')
  if (!text.startsWith('Business Source License')) continue
  const { name, version } = JSON.parse(readFileSync(join(ROOT, 'packages', dir, 'package.json'), 'utf8'))
  const work = /Licensed Work:\s+(\S+)\s+(\S+)/.exec(text)
  const change = /Change Date:\s+(\d{4}-\d{2}-\d{2})/.exec(text)
  if (!work || work[1] !== name || work[2] !== version) {
    problems.push(`${dir}/LICENSE names "${work ? `${work[1]} ${work[2]}` : '?'}", package.json is ${name} ${version}`)
  }
  bodies.set(dir, text.replace(/^Licensed Work:.*$/m, 'Licensed Work:'))
  for (const part of OFFICIAL) {
    if (!flat(text).includes(part)) problems.push(`${dir}/LICENSE lacks official Business Source License text: "${part.slice(0, 60)}…"`)
  }
  if (!change || Number.isNaN(Date.parse(change[1]))) {
    problems.push(`${dir}/LICENSE has no valid Change Date`)
  } else if (release && (only === undefined || only === groupOf(name))) {
    // The workflow passes the publication day in UTC. The Licensor works in
    // Istanbul (UTC+3), whose calendar day can already be the next one, so a
    // Change Date one day later than UTC-day + 4 years is accepted too: it only
    // keeps the Licensed Work under the BSL one day longer, never shorter.
    const due = new Date(release)
    due.setUTCFullYear(due.getUTCFullYear() + 4)
    const next = new Date(due)
    next.setUTCDate(next.getUTCDate() + 1)
    const ok = [due, next].map((d) => d.toISOString().slice(0, 10))
    if (!ok.includes(change[1])) {
      problems.push(`${dir}/LICENSE Change Date is ${change[1]}; four years after ${release} (UTC) is ${ok[0]} (or ${ok[1]})`)
    }
  }
}

if (new Set(coreVersions.values()).size > 1) {
  problems.push(`the core packages are released in lockstep but carry different versions: ${[...coreVersions].map(([n, v]) => `${n}@${v}`).join(', ')}`)
}

const [first, ...rest] = [...bodies]
for (const [dir, body] of rest) {
  if (body !== first[1]) problems.push(`${dir}/LICENSE differs from ${first[0]}/LICENSE beyond the "Licensed Work" line`)
}

if (problems.length) {
  console.error('check-licences:')
  for (const p of problems) console.error('  x ' + p)
  process.exit(1)
}
console.log(`check-licences: ${bodies.size} BSL LICENSE files name their package version and carry one text`)
