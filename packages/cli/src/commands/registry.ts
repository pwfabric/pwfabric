import type { Command } from './types.js'
import { create } from './create.js'
import { devCommand } from './dev.js'
import { buildCommand } from './build.js'
import { validate } from './validate.js'
import { pack } from './pack.js'
import { archive } from './archive.js'
import { add } from './add.js'
import { run } from './run.js'
import { migrate } from './migrate.js'
import { mcpCommand } from './mcp.js'
import { loginCommand, logoutCommand, whoamiCommand } from './login.js'
import { fontCommand } from './font.js'
import { outdatedCommand, updateCommand } from './packs.js'
import { licenceCommand } from './licence.js'
import { EXTRA_COMMANDS } from './registry-extra.js'

/**
 * Every `pwf` command. Lanes add their command module here and nowhere else.
 * Order is the order `pwf help` prints.
 */
export const COMMANDS: Command[] = [create, devCommand, buildCommand, validate, pack, archive, add, fontCommand, run, migrate, mcpCommand, loginCommand, logoutCommand, whoamiCommand, outdatedCommand, updateCommand, licenceCommand]
COMMANDS.push(...EXTRA_COMMANDS)

export function findCommand(name: string): Command | undefined {
  return COMMANDS.find((c) => c.name === name)
}
