#!/usr/bin/env node
import { main } from './index.js'
import { lineWriter } from './output.js'

const code = await main(process.argv.slice(2), {
  cwd: process.cwd(),
  out: lineWriter(process.stdout),
  err: lineWriter(process.stderr),
  env: process.env,
})
process.exitCode = code
