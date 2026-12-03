import { mcpClientSource } from "@nodaro/render-rules"

/** What the server keeps of an MCP client besides `client` and `clientName` (a conversation's marker, a step's provenance). */
export interface McpClientSignals {
  /** What the client called itself on MCP `initialize`. */
  readonly agent?: { readonly name?: string | null; readonly title?: string | null } | null
  readonly userAgent?: string | null
}

/**
 * The name an MCP client is shown by: its product when the MCP client table
 * knows the client, else its own name, never another product's ("Claude Code
 * (nodaro)" shows as "Claude Code"). The table is the one the server's MCP
 * Conversations list reads (`mcpClientSource`, @nodaro/render-rules), so a
 * step, its conversation's banner and the list all say the same.
 */
export function mcpClientLabel(
  client: string | null | undefined,
  clientName: string | null | undefined,
  signals: McpClientSignals = {},
): string {
  return mcpClientSource({
    client,
    clientName,
    agentName: signals.agent?.name,
    agentTitle: signals.agent?.title,
    userAgent: signals.userAgent,
  }).label
}
