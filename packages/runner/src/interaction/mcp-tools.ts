import type { AppInteraction, InteractionObject } from '@pwfabric/contracts'
/** SDK-neutral tool projection. NOT an MCP server or network transport. */
export function createMcpToolAdapter(app: AppInteraction) {
  return {
    listTools() {
      const snapshot = app.observe()
      return {
        revision: snapshot.revision,
        tools: snapshot.actions.map(d => ({ name: d.id, description: d.description, inputSchema: d.inputSchema })),
      }
    },
    async callTool(name: string, args: InteractionObject, revision: number) {
      const result = await app.invoke({ id: name, input: args, revision })
      return { isError: !result.ok, content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
    },
  }
}
