/**
 * `@pwfabric/cli/mcp` — the local MCP server `pwf mcp` runs.
 *
 * The only module that loads the MCP SDK; `pwf mcp` imports it on demand, so
 * no other command pays for it. It serves tools only (no sampling,
 * elicitation, resource subscriptions or progress notifications), because
 * those are what MCP clients differ on: every client that lists and calls
 * tools can use all of it. What a client needs to use the tools well comes
 * from here — the server instructions, each tool's description, and each
 * answer's next step.
 *
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { SERVER_INSTRUCTIONS } from './instructions.js'
import type { AddPackDeps } from '../commands/add.js'
import { ADD_PACK_TOOL, addPackTool, CREATE_APP_TOOL, createAppTool, TOOLS, type ToolAnswer, type ToolDefinition } from './tools.js'

export { SERVER_INSTRUCTIONS } from './instructions.js'
export { addPackTool, createAppTool, TOOLS, failureAnswer, type ToolAnswer, type ToolDefinition } from './tools.js'

export interface PwfMcpServerOptions {
  /** The version the server reports; `pwf mcp` passes the CLI's. */
  readonly version: string
  /** The tools to serve; default {@link TOOLS}. */
  readonly tools?: readonly ToolDefinition[]
  /**
   * Where the PhiWebs session lives; `pwf mcp` passes the process's
   * environment. With it, pwf_add_pack and pwf_create_app also take a PhiWebs
   * pack id. Absent: a pack id fails as signed out.
   */
  readonly phiwebs?: AddPackDeps
}

/** A local tool as `tools/list` lists it: its input schema as JSON Schema. */
function listed(tool: ToolDefinition): Record<string, unknown> {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: z.toJSONSchema(z.object(tool.inputSchema), { target: 'draft-7', io: 'input' }),
    annotations: {
      title: tool.title,
      readOnlyHint: tool.readOnly,
      destructiveHint: false,
      idempotentHint: tool.readOnly,
      openWorldHint: false,
    },
  }
}

async function runLocal(tool: ToolDefinition, args: unknown): Promise<ToolAnswer> {
  const parsed = await z.object(tool.inputSchema).safeParseAsync(args ?? {})
  if (!parsed.success) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Input validation error: Invalid arguments for tool ${tool.name}: ${z.prettifyError(parsed.error)}` }],
    }
  }
  try {
    return await tool.run(parsed.data as Record<string, unknown>)
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: (e as Error).message }] }
  }
}

/** A server with the pwf tools, not yet connected to a transport. */
export function createPwfMcpServer(options: PwfMcpServerOptions): Server {
  // With a PhiWebs session, pwf_add_pack and pwf_create_app also take a PhiWebs pack id.
  const phiwebsOptions = options.phiwebs
  const base = (options.tools ?? TOOLS).map((t) =>
    !phiwebsOptions ? t : t.name === ADD_PACK_TOOL ? addPackTool(phiwebsOptions) : t.name === CREATE_APP_TOOL ? createAppTool(phiwebsOptions) : t
  )
  const local = new Map(base.map((t) => [t.name, t]))
  const server = new Server(
    { name: 'pwfabric', title: 'PWFabric', version: options.version },
    { capabilities: { tools: {} }, instructions: SERVER_INSTRUCTIONS }
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: base.map(listed),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params
    const tool = local.get(name)
    if (tool) return runLocal(tool, args)
    throw new McpError(ErrorCode.InvalidParams, `Tool ${name} not found`)
  })
  return server
}

/**
 * Serves the tools over stdio until the client closes the connection.
 * stdout carries the protocol only; nothing else may write to it.
 */
export async function serveStdio(options: PwfMcpServerOptions): Promise<void> {
  const server = createPwfMcpServer(options)
  const transport = new StdioServerTransport()
  const closed = new Promise<void>((done) => {
    transport.onclose = () => done()
  })
  await server.connect(transport)
  await closed
}
