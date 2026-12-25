/**
 * `pwf` starts in a project without `react-dom`: it is no dependency of the
 * CLI, and only the render index of the runtime asks for it. This repository
 * has it installed, so the imports are read instead of run.
 */
import { globSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..')

it('imports nothing at run time from the whole runtime, whose index loads react-dom', () => {
  const files = globSync('**/*.ts', { cwd: SRC }).filter((f) => !f.includes('__tests__'))
  expect(files.length).toBeGreaterThan(50)
  const whole = files.filter((f) => /^(?:import|export)\s+(?!type\b)[^;'"]*from\s+['"]@pwfabric\/runtime(?:\/render)?['"]/m.test(readFileSync(resolve(SRC, f), 'utf8')))
  expect(whole).toEqual([])
})
