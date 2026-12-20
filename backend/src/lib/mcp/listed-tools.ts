import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

/**
 * The names of the tools a server lists: every tool that reached the SDK's
 * registration, recorded as it registers.
 *
 * Installed on `server.registerTool` before any other wrapper (the conversation
 * argument, the deployment's name, the offer), so it is the innermost one: a
 * tool the offer withholds, or a family whose scope gate or switch is not
 * passed (it never calls `registerTool`), is never recorded. What is recorded
 * is exactly the `tools/list` this server answers, whatever the reason a tool
 * is missing (edition, scope, switch, the deployment's offer).
 *
 * A tool that reads the list does so in its handler, when the call is made:
 * by then every family has registered. The list belongs to the server, never
 * to a caller, so a server whose tools are built once and shared by many
 * requests (`tools-built-once.ts`) answers the same list to each of them, as
 * it answers them the same `tools/list` (its build shape decides both).
 *
 * A server nothing was recorded on lists nothing here: a reader fails closed.
 */
const LISTED = new WeakMap<McpServer, Set<string>>()

const NOTHING: ReadonlySet<string> = new Set()

type ToolCallback = (...args: unknown[]) => unknown

/** Record every tool `server` registers from now on. Call it before any tool registers and before any other wrapper. */
export function recordListedTools(server: McpServer): void {
  if (LISTED.has(server)) return
  const names = new Set<string>()
  LISTED.set(server, names)
  const register = server.registerTool.bind(server) as (name: string, config: Record<string, unknown>, cb: ToolCallback) => unknown
  const recording = (name: string, config: Record<string, unknown>, cb: ToolCallback): unknown => {
    const registered = register(name, config, cb)
    names.add(name)
    return registered
  }
  ;(server as unknown as { registerTool: typeof recording }).registerTool = recording
}

/** The tools `server` lists, read when a tool runs; empty for a server nothing was recorded on. */
export function listedToolsOf(server: McpServer): ReadonlySet<string> {
  return LISTED.get(server) ?? NOTHING
}
