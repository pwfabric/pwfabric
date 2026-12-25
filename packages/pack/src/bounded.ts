/**
 * Bounds on what a pack can make its reader do.
 *
 * A schema finds problems for every item of a list, each a few hundred bytes
 * in memory, so a list is counted before it is parsed ({@link listOver}).
 *
 * A block manifest may state a regular expression (a prop's `pattern`), and
 * some expressions take exponential time on a short text. They cannot be told
 * apart by sight, and a timer cannot interrupt one that runs, so the work is
 * run under the deadline Node's `vm` keeps, which can.
 *
 * @module @pwfabric/pack/bounded
 */
import { createContext, Script, type Context } from 'node:vm'

/** How many problems of one file are reported. */
const MAX_PROBLEMS = 20

/** Whether `value[key]` is a list of more than `max` items. */
export function listOver(value: unknown, key: string, max: number): boolean {
  const list = value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
  return Array.isArray(list) && list.length > max
}

/** The first problems of one file, and how many more there are. */
export function firstProblems(problems: readonly string[]): readonly string[] {
  return problems.length <= MAX_PROBLEMS ? problems : [...problems.slice(0, MAX_PROBLEMS), `has ${problems.length - MAX_PROBLEMS} more problems like these`]
}

const script = new Script('work()')
let context: Context | undefined

/**
 * Runs `work`; `true` when it finished, `false` when `ms` passed first. It is
 * then stopped wherever it was: what it wrote before that stays.
 */
export function finishesWithin(ms: number, work: () => void): boolean {
  context ??= createContext({})
  context['work'] = work
  try {
    script.runInContext(context, { timeout: Math.ceil(ms) })
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return false
    throw e
  } finally {
    context['work'] = undefined
  }
}
