/**
 * The runtime contract a pack binds to.
 *
 * A pack states what it needs from the engine as a RUNTIME CONTRACT, not as a
 * range of engine versions: `"runtime": "4"` (the major) or `"runtime": "4.2"`
 * (the major, and the lowest minor that has a feature the pack uses). The
 * contract is the surface a pack relies on: blocks, receipts, connectors and
 * the runtime API. It moves when the `@pwfabric/runtime` package's
 * `MAJOR.MINOR` does, and not when the command line or the pack library is
 * released, so a change to the CLI alone cannot put a pack out of range.
 *
 * Compatible means: the majors are equal, and the engine's minor is at least
 * the pack's (a pack that names no minor needs none).
 *
 * @module @pwfabric/contracts/fabric/pwpack-runtime
 */

/**
 * The runtime contract this engine implements: the `MAJOR.MINOR` of the
 * `@pwfabric/runtime` package. Kept as one constant here; a contracts test
 * fails when it differs from `packages/runtime/package.json`, so a release
 * that moves the runtime's minor cannot ship the old contract.
 */
export const RUNTIME_CONTRACT = '5.2'

/** What a pack's `runtime` must look like: `"4"` or `"4.2"` (digits, no leading zeros, no range syntax). */
export const PWPACK_RUNTIME_PATTERN = /^(0|[1-9]\d*)(\.(0|[1-9]\d*))?$/

/** A parsed runtime contract: the major, and the minor when one was written. */
export interface RuntimeContractVersion {
  readonly major: number
  readonly minor?: number
}

/** Parse `"4"` or `"4.2"`. `null` for anything else (`"four"`, `"4.x"`, `"^4"`, `"4.2.1"`, `""`). */
export function parseRuntimeContract(value: unknown): RuntimeContractVersion | null {
  if (typeof value !== 'string' || !PWPACK_RUNTIME_PATTERN.test(value)) return null
  const [major, minor] = value.split('.')
  return minor === undefined ? { major: Number(major) } : { major: Number(major), minor: Number(minor) }
}

/**
 * Whether an engine that implements `engineRuntime` runs a pack that declares
 * `packRuntime`: the majors are equal and the engine's minor is at least the
 * pack's. An unparsable value on either side is not compatible; the schema
 * refuses such a `runtime` before a reader gets here.
 *
 * @param packRuntime The pack's `runtime`, `"4"` or `"4.2"`.
 * @param engineRuntime The engine's contract; defaults to {@link RUNTIME_CONTRACT}.
 */
export function isRuntimeCompatible(packRuntime: string, engineRuntime: string = RUNTIME_CONTRACT): boolean {
  const pack = parseRuntimeContract(packRuntime)
  const engine = parseRuntimeContract(engineRuntime)
  if (!pack || !engine) return false
  if (pack.major !== engine.major) return false
  return (pack.minor ?? 0) <= (engine.minor ?? 0)
}
