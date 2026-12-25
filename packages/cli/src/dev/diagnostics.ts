/**
 * What an assembly says about the folder it read: one shape for compiler
 * output, validation findings and the assembler's own checks, so the terminal
 * and the overlay page print the same list.
 */

import { findingLabel } from '@pwfabric/contracts/findings'
import { printableLine, printableText } from '../commands/lib/printable.js'

export type AssembleSeverity = 'error' | 'warning' | 'info'

export interface AssembleDiagnostic {
  readonly severity: AssembleSeverity
  /** Machine-readable reason, e.g. `PACK_NOT_CACHED` or a compiler code. */
  readonly code: string
  readonly message: string
  /** The file the finding is about, relative to the app folder when it can be. */
  readonly path?: string
  readonly line?: number
  readonly column?: number
}

/** `error  app/surfaces/home.receipt.json:3:7  PWF6001 UNKNOWN_BLOCK_TYPE  …` */
export function formatDiagnostic(d: AssembleDiagnostic): string {
  const where = d.path ? `${d.path}${d.line !== undefined ? `:${d.line}${d.column !== undefined ? `:${d.column}` : ''}` : ''}  ` : ''
  const text = `${where}${findingLabel(d.code)}  ${d.message}`
  // INTERNAL may carry a stack (`pwf dev --debug`), which keeps its lines.
  return `${d.severity.padEnd(7)} ${d.code === 'INTERNAL' ? printableText(text) : printableLine(text)}`
}

export function hasErrors(diagnostics: readonly AssembleDiagnostic[]): boolean {
  return diagnostics.some((d) => d.severity === 'error')
}

/** Errors first, then warnings, then info; stable within a severity. */
export function sortDiagnostics(diagnostics: readonly AssembleDiagnostic[]): AssembleDiagnostic[] {
  const rank: Record<AssembleSeverity, number> = { error: 0, warning: 1, info: 2 }
  return diagnostics
    .map((d, i) => [d, i] as const)
    .sort((a, b) => rank[a[0].severity] - rank[b[0].severity] || a[1] - b[1])
    .map(([d]) => d)
}

/**
 * `own` with what `more` adds, sorted. A finding `own` has is not said again,
 * nor one that says the same words under another code (a pack that is not
 * cached is PACK_NOT_CACHED to the assembly, PIN_NOT_CACHED to validation).
 */
export function mergeDiagnostics(own: readonly AssembleDiagnostic[], more: readonly AssembleDiagnostic[]): AssembleDiagnostic[] {
  const codes = new Map<string, Set<string>>()
  for (const d of own) codes.set(d.message, (codes.get(d.message) ?? new Set()).add(`${d.code}\u0000${d.path ?? ''}\u0000${d.severity}`))
  const said = (d: AssembleDiagnostic): boolean => {
    const at = [...(codes.get(d.message) ?? [])]
    return at.includes(`${d.code}\u0000${d.path ?? ''}\u0000${d.severity}`) || at.some((c) => !c.startsWith(`${d.code}\u0000`))
  }
  return sortDiagnostics([...own, ...more.filter((d) => !said(d))])
}
