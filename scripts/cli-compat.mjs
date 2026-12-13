#!/usr/bin/env node
/**
 * Install the CLI the way a user gets it, from tarballs, next to a chosen set
 * of core packages, and print the path of its `bin.js`.
 *
 *   node scripts/cli-compat.mjs --cli <cli.tgz> --core <folder of core .tgz> --out <empty folder>
 *
 * The CLI declares caret ranges on the core (`^4.2.0`). Its tarball is
 * installed as it is published, and `overrides` point every `@pwfabric/*`
 * dependency at the given core tarballs, so the same CLI runs on the oldest
 * core its ranges allow (built from that release's tag) or on the core of this
 * checkout. CI then runs the CLI smoke against the printed bin (PWF_BIN).
 * Node built-ins and npm only.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const arg = (name) => {
  const at = process.argv.indexOf(name)
  if (at < 0 || !process.argv[at + 1]) throw new Error(`missing ${name}`)
  return resolve(process.argv[at + 1])
}
const url = (file) => `file:${file.replaceAll('\\', '/')}`

const cli = arg('--cli')
const coreDir = arg('--core')
const out = arg('--out')
const overrides = {}
for (const file of readdirSync(coreDir).filter((f) => /^pwfabric-.+\.tgz$/.test(f))) {
  // pnpm pack names @pwfabric/core 4.2.0 "pwfabric-core-4.2.0.tgz".
  const name = /^pwfabric-(.+?)-\d+\.\d+\.\d+(?:-next\.\d+)?\.tgz$/.exec(file)?.[1]
  if (!name) throw new Error(`unexpected tarball name ${file}`)
  if (name !== 'cli') overrides[`@pwfabric/${name}`] = url(join(coreDir, file))
}
if (!Object.keys(overrides).length) throw new Error(`no core tarballs in ${coreDir}`)

mkdirSync(out, { recursive: true })
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify({ name: 'cli-compat', private: true, dependencies: { '@pwfabric/cli': url(cli) }, overrides }, null, 2)
)
const r = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: out, stdio: 'inherit', shell: process.platform === 'win32' })
if (r.status !== 0) throw new Error(`npm install exited ${r.status}`)
console.log(join(out, 'node_modules', '@pwfabric', 'cli', 'dist', 'bin.js'))
