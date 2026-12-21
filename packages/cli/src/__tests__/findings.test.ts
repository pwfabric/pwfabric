import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { FINDINGS, UNNUMBERED_FINDINGS } from '@pwfabric/contracts/findings'
import { engineSources, raisedCodes, REPOSITORY, type RaisedCodes } from './raised-codes.js'

/** What is wrong between the codes the sources raise and the list of numbers. */
function faults({ raised, unresolved }: RaisedCodes): string[] {
  const listed = new Map(FINDINGS.map((f) => [f.code, f]))
  return [
    ...unresolved.map((at) => `${at} raises a code that cannot be listed`),
    ...[...raised].filter(([code]) => !listed.has(code) && !(code in UNNUMBERED_FINDINGS)).map(([code, at]) => `${code} has no number (${at.join(', ')})`),
    ...[...raised].filter(([code]) => listed.get(code)?.retired !== undefined).map(([code, at]) => `${code} is retired but raised (${at.join(', ')})`),
    ...FINDINGS.filter((f) => f.retired === undefined && !raised.has(f.code)).map((f) => `${f.code} is raised nowhere: mark it retired`),
    ...Object.keys(UNNUMBERED_FINDINGS).filter((code) => !raised.has(code)).map((code) => `${code} is raised nowhere: take it out of the unnumbered list`),
  ]
}

describe('every finding code the sources raise', () => {
  const sources = engineSources()
  let engine: RaisedCodes
  beforeAll(() => {
    engine = raisedCodes(sources)
  }, 120_000)

  it('has a number, and every number is of a code some source raises', () => {
    expect(faults(engine)).toEqual([])
  })

  it('is found however it is written', () => {
    const planted = join(REPOSITORY, 'packages/cli/src/dev/planted.ts')
    const text = `
import type { PackIssue } from '@pwfabric/pack'
import type { AssembleDiagnostic } from './diagnostics.js'
const CONSTANT = 'PLANTED_CONSTANT'
export function plant(out: AssembleDiagnostic[], issues: PackIssue[], which: boolean, made: string): void {
  out.push({ severity: 'error', code: 'PLANTED_LITERAL', message: '' })
  out.push({ severity: 'error', code: CONSTANT, message: '' })
  out.push({ severity: 'error', code: which ? 'PLANTED_THEN' : 'PLANTED_ELSE', message: '' })
  const add = (severity: PackIssue['severity'], code: string): void => void issues.push({ severity, code, message: '' })
  add('warning', 'PLANTED_ARGUMENT')
  const part = (): Pick<PackIssue, 'code' | 'message'> => ({ code: 'PLANTED_PART', message: '' })
  issues.push({ severity: 'info', ...part() })
  const other = { severity: 'warning', code: 'PLANTED_OTHER_TYPE' }
  console.log(other)
  for (const i of issues) out.push({ severity: i.severity, code: i.code, message: i.message })
  out.push({ severity: 'error', code: \`PLANTED_\${made}\`, message: '' })
}
`
    const found = raisedCodes(sources, { [planted]: text })
    expect([...found.raised.keys()].filter((c) => c.startsWith('PLANTED_'))).toEqual(
      ['ARGUMENT', 'CONSTANT', 'ELSE', 'LITERAL', 'OTHER_TYPE', 'PART', 'THEN'].map((c) => `PLANTED_${c}`)
    )
    expect(found.unresolved).toEqual(['packages/cli/src/dev/planted.ts:16'])
    expect(faults(found)).toHaveLength(8)
  }, 120_000)
})
