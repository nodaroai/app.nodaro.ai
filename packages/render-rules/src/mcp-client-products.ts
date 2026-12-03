/**
 * The MCP clients Nodaro names, and how each one is recognised: the one table
 * the server (the MCP Conversations list and its source filter) and the editor
 * (a step's "Where it came from", the conversation banner, the filter's
 * always-offered sources) both read.
 *
 * A client is recognised by what the server receives from it, strongest first:
 *  1. the family its request headers name (`client`): Claude, Claude Code and
 *     ChatGPT send headers of their own (backend flows/conversation-key.ts).
 *     One host's headers can carry two products (ChatGPT and the Codex app
 *     send the same User-Agent), so a name the client gave on `initialize`
 *     that names another product exactly tells them apart;
 *  2. the connection's own name: the name it registered with over OAuth
 *     (`client_name`), or the name the account gave the personal API key it
 *     connects with. A trailing "(…)" is dropped: "Claude Code (nodaro)" is
 *     Claude Code;
 *  3. only when the connection has no name of its own: the name it gave on
 *     MCP `initialize` (`clientInfo.name`, then its `title`), which the server
 *     carries on the session id it hands out, then its User-Agent's product
 *     token ("codex-mcp-client/0.173.0" is Codex).
 *
 * The connection's name comes before what the client says on `initialize`
 * because a product that reaches this server through another company's
 * hosted MCP client registers under its own name, while its `clientInfo` and
 * User-Agent name the host it runs on. Read the other way round, that product
 * would be listed as the host.
 *
 * Names compare whole and case-insensitively, never as substrings, so a client
 * is never shown as another product. A client the table does not know is shown
 * under its own name (its connection's name, else the name it gave on
 * `initialize`); only a connection with no name at all is "MCP".
 *
 * Nothing is stored resolved: a conversation keeps what its client sent, and
 * this table labels it when it is read. So a name added here later labels the
 * conversations already recorded with it, and a conversation recorded before
 * these signals were kept (only `client` and `clientName`) keeps its label.
 */

export interface McpClientProduct {
  /** The source filter's key (`?sources=`). Never change one: links and saved filters carry it. */
  readonly id: string
  /** The product's name as nodaro.ai/mcp writes it. */
  readonly label: string
  /** Names it registers with over OAuth (`client_name`), compared without a trailing "(…)". */
  readonly clientNames: readonly string[]
  /** Names it gives on MCP `initialize` (`clientInfo.name`), compared whole. */
  readonly agentNames: readonly string[]
  /** Starts of `clientInfo.name` for a client that puts the server's name after its own ("grok-shell-nodaro"). */
  readonly agentNamePrefixes?: readonly string[]
  /** Its User-Agent's product token: the part before the first "/". */
  readonly userAgents: readonly string[]
}

/**
 * In nodaro.ai/mcp's order, then Codex. An id is the label lowercased where
 * the two agree, which is what this list replaced for the names it did not
 * know: conversations already listed as "codex" or "cursor" keep their key.
 *
 * Where each name comes from (checked 2026-12-03): the client's published
 * OAuth client metadata or its source code where there is one, else its own
 * documentation. Bolt.new publishes neither, so its two names are the ones
 * its product goes by; a Bolt.new connection that registers otherwise is
 * listed under the name it sent until it is added here.
 *
 * Grok Bot signs in through Cursor's connector service: it registers as
 * "Cursor" and says "Cursor" on `initialize`, exactly as Cursor's own command
 * line and cloud agents do, so the server cannot tell them apart and lists all
 * three as Cursor. "Grok" is what Grok's web connectors and its own command
 * line register as.
 *
 * Instinct has no MCP settings: it connects with a personal API key the
 * account names after it, and that key's name is the connection's name.
 */
export const MCP_CLIENT_PRODUCTS: readonly McpClientProduct[] = [
  {
    id: "claude",
    label: "Claude",
    clientNames: ["Claude"],
    agentNames: ["claude-ai", "Anthropic/ClaudeAI"],
    userAgents: ["Claude-User"],
  },
  { id: "claude-code", label: "Claude Code", clientNames: ["Claude Code"], agentNames: ["claude-code"], userAgents: ["claude-code"] },
  { id: "chatgpt", label: "ChatGPT", clientNames: ["ChatGPT"], agentNames: ["openai-mcp"], userAgents: ["openai-mcp"] },
  {
    id: "vs-code",
    label: "VS Code",
    clientNames: ["Visual Studio Code", "Visual Studio Code - Insiders", "VS Code"],
    agentNames: ["Visual Studio Code", "Visual Studio Code - Insiders", "vscode-agent-host"],
    userAgents: ["Visual Studio Code", "Visual Studio Code - Insiders"],
  },
  { id: "cursor", label: "Cursor", clientNames: ["Cursor"], agentNames: ["cursor-vscode", "Cursor"], userAgents: ["Cursor"] },
  { id: "lovable", label: "Lovable", clientNames: ["Lovable"], agentNames: [], userAgents: [] },
  { id: "bolt", label: "Bolt.new", clientNames: ["Bolt", "Bolt.new"], agentNames: [], userAgents: [] },
  { id: "base44", label: "Base44", clientNames: ["Base44", "Base44 MCP Client"], agentNames: [], userAgents: [] },
  { id: "v0", label: "v0", clientNames: ["v0"], agentNames: [], userAgents: [] },
  { id: "cline", label: "Cline", clientNames: ["Cline"], agentNames: ["Cline"], userAgents: [] },
  {
    id: "continue",
    label: "Continue.dev",
    clientNames: ["Continue", "Continue.dev", "Continue Dev, Inc"],
    agentNames: ["continue-client"],
    userAgents: [],
  },
  { id: "goose", label: "Goose", clientNames: ["Goose"], agentNames: ["goose", "goose-desktop", "goose-cli"], userAgents: ["goose"] },
  {
    id: "grok",
    label: "Grok",
    clientNames: ["Grok", "Grok Bot"],
    agentNames: [],
    agentNamePrefixes: ["grok-shell-"],
    userAgents: ["grok-cli"],
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    clientNames: ["OpenClaw", "OpenClaw MCP"],
    agentNames: ["openclaw", "openclaw-bundle-mcp", "openclaw-node-host"],
    userAgents: [],
  },
  { id: "hermes", label: "Hermes", clientNames: ["Hermes", "Hermes Agent"], agentNames: ["hermes-agent"], userAgents: ["Hermes-Agent"] },
  { id: "instinct", label: "Instinct", clientNames: ["Instinct"], agentNames: [], userAgents: [] },
  {
    id: "codex",
    label: "Codex",
    clientNames: ["Codex"],
    agentNames: ["codex-mcp-client", "openai-mcp (Codex)"],
    userAgents: ["codex-mcp-client"],
  },
]

/** What the server received from a client. Any of it may be missing. */
export interface McpClientSignals {
  /** The family its headers named: "claude", "claude-code", "chatgpt" or "other". */
  readonly client?: string | null
  /** The connection's name: its OAuth `client_name`, its personal API key's name, or a stand-in for one with neither. */
  readonly clientName?: string | null
  /** `clientInfo.name` from its `initialize`. */
  readonly agentName?: string | null
  /** `clientInfo.title` from its `initialize`. */
  readonly agentTitle?: string | null
  readonly userAgent?: string | null
}

export interface McpClientSource {
  /** A product's id, or the client's own name lowercased. */
  readonly id: string
  readonly label: string
}

/** An API-key connection's name when its key has none and its client gave none on `initialize`. */
export const MCP_API_KEY_CONNECTION_NAME = "API key"

/** The server's name for an OAuth connection whose app row is gone. */
export const MCP_UNKNOWN_APP_CONNECTION_NAME = "Unknown MCP client"

/** Connection names that say nothing about the client: never shown as one. */
export const MCP_ANONYMOUS_CONNECTION_NAMES: readonly string[] = [MCP_API_KEY_CONNECTION_NAME, MCP_UNKNOWN_APP_CONNECTION_NAME]

/**
 * `clientInfo` names that are a library's default, not a product's: shown as
 * nothing rather than as a client called "mcp".
 */
const LIBRARY_AGENT_NAMES = new Set(["mcp", "mcp-client", "client", "unknown"])

/** A trailing "(…)". `[^()]`, not `[^)]`: a run of "(" is then read in linear time. */
const TRAILING_PARENTHESES = /\s*\([^()]*\)\s*$/

/**
 * Longest value read. Every value the server stores is shorter (a User-Agent
 * is kept to 200 characters), but a conversation's settings are the account's
 * own to write: a longer value is read only up to here, and one that is not
 * text at all is read as none.
 */
const MAX_SIGNAL_LENGTH = 256

function text(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MAX_SIGNAL_LENGTH) : ""
}

/** A connection's name as compared: no trailing "(…)", spaces collapsed, lowercase. */
function connectionKey(name: string | null | undefined): string {
  return (name ?? "").replace(TRAILING_PARENTHESES, "").replace(/\s+/g, " ").trim().toLowerCase()
}

/** A `clientInfo` name as compared: whole ("openai-mcp (Codex)" is not "openai-mcp"), lowercase. */
function agentKey(name: string | null | undefined): string {
  return (name ?? "").replace(/\s+/g, " ").trim().toLowerCase()
}

/** "codex-mcp-client/0.173.0-alpha.4.1" → "codex-mcp-client"; "Visual Studio Code/1.107.0" → "visual studio code". */
function userAgentKey(userAgent: string | null | undefined): string {
  return connectionKey((userAgent ?? "").split("/", 1)[0])
}

function byConnectionName(name: string): McpClientProduct | undefined {
  return name ? MCP_CLIENT_PRODUCTS.find((p) => p.clientNames.some((n) => connectionKey(n) === name)) : undefined
}

function byAgentName(name: string): McpClientProduct | undefined {
  if (!name) return undefined
  return (
    MCP_CLIENT_PRODUCTS.find((p) => p.agentNames.some((n) => agentKey(n) === name)) ??
    MCP_CLIENT_PRODUCTS.find((p) => (p.agentNamePrefixes ?? []).some((prefix) => name.startsWith(agentKey(prefix))))
  )
}

function byUserAgent(token: string): McpClientProduct | undefined {
  return token ? MCP_CLIENT_PRODUCTS.find((p) => p.userAgents.some((n) => connectionKey(n) === token)) : undefined
}

/** The product with this id, if the table knows it. */
export function mcpClientProductById(id: string | null | undefined): McpClientProduct | undefined {
  return id ? MCP_CLIENT_PRODUCTS.find((p) => p.id === id) : undefined
}

/** The connection's own name, or "" for none (no name, or a stand-in that says nothing). */
function connectionName(signals: McpClientSignals): string {
  const name = (signals.clientName ?? "").replace(TRAILING_PARENTHESES, "").trim()
  return name && !MCP_ANONYMOUS_CONNECTION_NAMES.some((n) => connectionKey(n) === connectionKey(name)) ? name : ""
}

/** What the client called itself on `initialize`, unless it is a library's default. */
function saidName(signals: McpClientSignals): string {
  for (const said of [signals.agentTitle, signals.agentName]) {
    const name = (said ?? "").trim()
    if (name && !LIBRARY_AGENT_NAMES.has(name.toLowerCase())) return name
  }
  return ""
}

/** The source a client is listed under: its product when the table knows it, else its own name. */
export function mcpClientSource(received: McpClientSignals): McpClientSource {
  const signals: McpClientSignals = {
    client: text(received.client),
    clientName: text(received.clientName),
    agentName: text(received.agentName),
    agentTitle: text(received.agentTitle),
    userAgent: text(received.userAgent),
  }
  const family = mcpClientProductById(signals.client)
  if (family) {
    const said = byAgentName(agentKey(signals.agentName))
    const product = said && said.id !== family.id ? said : family
    return { id: product.id, label: product.label }
  }

  const connection = connectionName(signals)
  if (connection) {
    const product = byConnectionName(connectionKey(connection))
    return product ? { id: product.id, label: product.label } : { id: connection.toLowerCase(), label: connection }
  }

  const product =
    byAgentName(agentKey(signals.agentName)) ??
    byConnectionName(connectionKey(signals.agentTitle)) ??
    byUserAgent(userAgentKey(signals.userAgent))
  if (product) return { id: product.id, label: product.label }
  const said = saidName(signals)
  return said ? { id: said.toLowerCase(), label: said } : { id: "other", label: "MCP" }
}
