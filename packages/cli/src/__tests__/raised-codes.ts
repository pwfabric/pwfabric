/**
 * Every finding code the engine's sources raise, read with the TypeScript
 * checker rather than a text search.
 *
 * A site that raises one is an object literal that
 *  - is written where a finding is expected (its `code` is the `code` of
 *    `PackIssue`, `AssembleDiagnostic`, the compiler's `Diagnostic` or
 *    doctor's `Finding`, also through `Pick`, `Partial` and the like), or
 *  - states both a `severity` and a `code` that is text, whatever its type.
 *
 * Its `code` is followed to the words it can be: a literal, a constant, the
 * branches of a condition, a member of a literal union, and, for a parameter
 * (`add(severity, code, …)`), that argument at every call. Copying another
 * finding's `code` raises nothing new. Anything else is `unresolved`: a code
 * nobody can list.
 */
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

export const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

/** The interfaces a finding is written as. */
const FINDING_TYPES = new Set(['PackIssue', 'AssembleDiagnostic', 'Diagnostic', 'Finding'])

export interface RaisedCodes {
  /** Code → the places that raise it (`packages/…/file.ts:line`). */
  readonly raised: ReadonlyMap<string, readonly string[]>
  /** Places whose code cannot be listed. */
  readonly unresolved: readonly string[]
}

/** The engine's own sources: every package's `src`, without tests and fixtures. */
export function engineSources(): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!/^__.*__$/.test(e.name)) walk(join(dir, e.name))
      } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(join(dir, e.name))
    }
  }
  const packages = join(REPOSITORY, 'packages')
  for (const name of readdirSync(packages)) if (existsSync(join(packages, name, 'src'))) walk(join(packages, name, 'src'))
  return out
}

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
}

/** Reads the codes `files` raise; `planted` are further sources (absolute path → text) that are not on disk. */
export function raisedCodes(files: readonly string[], planted: Readonly<Record<string, string>> = {}): RaisedCodes {
  const texts = new Map(Object.entries(planted).map(([p, text]) => [resolve(p), text]))
  const host = ts.createCompilerHost(OPTIONS)
  const { fileExists, readFile, getSourceFile } = host
  host.fileExists = (p) => texts.has(resolve(p)) || fileExists(p)
  host.readFile = (p) => texts.get(resolve(p)) ?? readFile(p)
  host.getSourceFile = (p, target, ...rest) => {
    const text = texts.get(resolve(p))
    return text === undefined ? getSourceFile(p, target, ...rest) : ts.createSourceFile(p, text, target)
  }
  const roots = [...files, ...texts.keys()]
  const program = ts.createProgram(roots, OPTIONS, host)
  const checker = program.getTypeChecker()
  const own = new Set(roots.map((p) => resolve(p)))
  const sources = program.getSourceFiles().filter((f) => own.has(resolve(f.fileName)))

  const raised = new Map<string, Set<string>>()
  const unresolved = new Set<string>()
  const placeOf = (node: ts.Node): string => {
    const file = node.getSourceFile()
    return `${relative(REPOSITORY, file.fileName).replace(/\\/g, '/')}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  }
  const add = (code: string, node: ts.Node): void => void raised.set(code, (raised.get(code) ?? new Set()).add(placeOf(node)))

  // One pass for what the rest looks up: calls by the name they call, and
  // the literals written as a value (an argument, a member), which a code
  // known only by its union type must have.
  const calls = new Map<string, ts.CallExpression[]>()
  const written = new Map<string, ts.Node>()
  const literals: ts.ObjectLiteralExpression[] = []
  const collect = (node: ts.Node): void => {
    if (ts.isTypeNode(node)) return
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression
      if (ts.isIdentifier(callee)) calls.set(callee.text, [...(calls.get(callee.text) ?? []), node])
      for (const a of node.arguments) if (ts.isStringLiteralLike(a)) written.set(a.text, a)
    } else if (ts.isPropertyAssignment(node)) {
      if (ts.isStringLiteralLike(node.initializer)) written.set(node.initializer.text, node.initializer)
    } else if (ts.isObjectLiteralExpression(node)) literals.push(node)
    ts.forEachChild(node, collect)
  }
  for (const file of sources) collect(file)
  /** Every call of a function that has a name (its own, or the variable's or member's it is the value of). */
  const callsOf = (fn: ts.SignatureDeclaration): ts.CallExpression[] => {
    const named = fn.name ?? ((ts.isVariableDeclaration(fn.parent) || ts.isPropertyAssignment(fn.parent)) ? fn.parent.name : undefined)
    return (named ? (calls.get(named.getText()) ?? []) : []).filter((c) => checker.getResolvedSignature(c)?.declaration === fn)
  }

  const isFindingCode = (type: ts.Type | undefined): boolean => {
    if (!type) return false
    const types = type.isUnion() ? type.types : [type]
    return types.some((t) => (t.getProperty('code')?.declarations ?? []).some((d) => ts.isInterfaceDeclaration(d.parent) && FINDING_TYPES.has(d.parent.name.text) && d.parent.members.some((m) => m.name?.getText() === 'severity')))
  }
  const words = (type: ts.Type): string[] | undefined => {
    const types = (type.isUnion() ? type.types : [type]).filter((t) => !(t.flags & ts.TypeFlags.Undefined))
    return types.length > 0 && types.every((t) => t.isStringLiteral()) ? types.map((t) => (t as ts.StringLiteralType).value) : undefined
  }

  const seen = new Set<ts.Node>()
  const follow = (expr: ts.Expression): void => {
    if (seen.has(expr)) return
    seen.add(expr)
    if (ts.isStringLiteralLike(expr)) return add(expr.text, expr)
    if (ts.isParenthesizedExpression(expr) || ts.isNonNullExpression(expr)) return follow(expr.expression)
    if (ts.isConditionalExpression(expr)) return follow(expr.whenTrue), follow(expr.whenFalse)
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return follow(expr.left), follow(expr.right)
    // Another finding's code, copied.
    if (ts.isPropertyAccessExpression(expr) && expr.name.text === 'code' && isFindingCode(checker.getTypeAtLocation(expr.expression))) return
    const symbol = ts.isIdentifier(expr) ? (ts.isShorthandPropertyAssignment(expr.parent) ? checker.getShorthandAssignmentValueSymbol(expr.parent) : checker.getSymbolAtLocation(expr)) : undefined
    const from = symbol?.valueDeclaration
    if (from && ts.isParameter(from)) {
      const at = from.parent.parameters.indexOf(from)
      const to = callsOf(from.parent)
      if (to.length === 0) return void unresolved.add(placeOf(expr))
      for (const call of to) {
        const arg = call.arguments[at]
        if (arg) follow(arg)
        else if (from.initializer) follow(from.initializer)
        else unresolved.add(placeOf(call))
      }
      return
    }
    if (from && ts.isVariableDeclaration(from) && from.initializer && own.has(resolve(from.getSourceFile().fileName))) return follow(from.initializer)
    // Known by its type only: each member some source writes as a value.
    const known = words(checker.getTypeAtLocation(expr))
    if (!known) return void unresolved.add(placeOf(expr))
    for (const word of known) {
      const at = known.length === 1 ? expr : written.get(word)
      if (at) add(word, at)
    }
  }

  for (const literal of literals) {
    const member = (name: string): ts.ObjectLiteralElementLike | undefined => literal.properties.find((p) => p.name !== undefined && ts.isIdentifier(p.name) && p.name.text === name)
    const code = member('code')
    if (!code || !(member('severity') || isFindingCode(checker.getContextualType(literal)))) continue
    // A schema that describes a finding (`code: z.string()`) raises none.
    if (ts.isPropertyAssignment(code) && checker.getTypeAtLocation(code.initializer).flags & ts.TypeFlags.Object) continue
    if (ts.isPropertyAssignment(code)) follow(code.initializer)
    else if (ts.isShorthandPropertyAssignment(code)) follow(code.name)
    else unresolved.add(placeOf(code))
  }
  return { raised: new Map([...raised].sort(([a], [b]) => (a < b ? -1 : 1)).map(([c, at]) => [c, [...at].sort()])), unresolved: [...unresolved].sort() }
}
