#!/usr/bin/env node
import { printableText } from './commands/lib/printable.js'
import { main } from './index.js'
import { lineWriter } from './output.js'

const code = await main(process.argv.slice(2), {
  cwd: process.cwd(),
  out: lineWriter(process.stdout, printableText),
  err: lineWriter(process.stderr, printableText),
  env: process.env,
})
process.exitCode = code
