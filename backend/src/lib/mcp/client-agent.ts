import { randomUUID } from "node:crypto"
import { MCP_API_KEY_CONNECTION_NAME } from "@nodaro/render-rules"

/**
 * What an MCP client says it is on `initialize` (`clientInfo`), kept for the
 * rest of its session.
 *
 * `clientInfo` arrives on `initialize` alone, and the transport is stateless
 * (fastify-adapter.ts): every later request is served by a server built for
 * it. So the name rides on the session id this server hands out on
 * `initialize`, which the client echoes on every later request: the id's
 * random part, then a dot and the name, version and title as base64url JSON.
 * Nothing is stored.
 *
 * Self-asserted, like everything else a client sends about itself (its OAuth
 * `client_name`, its User-Agent): it names the client in labels and logs, and
 * nothing is ever allowed or refused by it. A forged id mislabels only its own
 * sender's conversations.
 */
export interface McpAgent {
  readonly name: string
  readonly title?: string
  readonly version?: string
}

const NAME_MAX = 64
const TITLE_MAX = 64
const VERSION_MAX = 32
/**
 * The encoded part's byte budget: with the 36-character UUID and the dot, the
 * whole id stays under the 200 characters a conversation key keeps
 * (flows/conversation-key.ts), so a key is never cut.
 */
const ENCODED_JSON_MAX_BYTES = 110

/** A code point kept in a name: not a control character (the name lands in logs and labels), not half a surrogate pair (Postgres refuses one in JSON). */
function keptCodePoint(char: string): boolean {
  const code = char.codePointAt(0) ?? 0
  return code > 0x1f && code !== 0x7f && (code < 0xd800 || code > 0xdfff)
}

/**
 * At most `max` code points of a client-sent string. The string is cut before
 * it is read (a body may carry megabytes, and only the start is kept), and
 * never inside a surrogate pair.
 */
function clean(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined
  const text = [...value.slice(0, max * 4)].filter(keptCodePoint).join("").trim()
  return text ? [...text].slice(0, max).join("") : undefined
}

function agentOf(info: unknown): McpAgent | undefined {
  if (!info || typeof info !== "object") return undefined
  const record = info as Record<string, unknown>
  const name = clean(record.name, NAME_MAX)
  if (!name) return undefined
  const title = clean(record.title, TITLE_MAX)
  const version = clean(record.version, VERSION_MAX)
  return { name, ...(title ? { title } : {}), ...(version ? { version } : {}) }
}

/** The `clientInfo` of an `initialize` request body, or undefined for any other body. */
export function agentFromInitialize(body: unknown): McpAgent | undefined {
  if (!body || typeof body !== "object") return undefined
  const record = body as Record<string, unknown>
  if (record.method !== "initialize") return undefined
  const params = record.params as Record<string, unknown> | undefined
  return agentOf(params?.clientInfo)
}

/** The agent's fields, dropped from the least useful until they fit the budget. */
function encodedJson(agent: McpAgent): string | undefined {
  const candidates: Array<readonly string[]> = [
    [agent.name, agent.version ?? "", agent.title ?? ""],
    [agent.name, agent.version ?? ""],
    [agent.name],
  ]
  for (const fields of candidates) {
    const json = JSON.stringify(fields)
    if (Buffer.byteLength(json, "utf8") <= ENCODED_JSON_MAX_BYTES) return json
  }
  // A long name in a wide script: as much of it as fits, never half a surrogate pair.
  const chars = [...agent.name]
  for (let length = chars.length - 1; length > 0; length -= 1) {
    const json = JSON.stringify([chars.slice(0, length).join("")])
    if (Buffer.byteLength(json, "utf8") <= ENCODED_JSON_MAX_BYTES) return json
  }
  return undefined
}

/** A new session id: random, carrying the agent when there is one. */
export function newMcpSessionId(agent: McpAgent | undefined): string {
  const id = randomUUID()
  const json = agent ? encodedJson(agent) : undefined
  return json ? `${id}.${Buffer.from(json, "utf8").toString("base64url")}` : id
}

/** The agent a session id carries, or undefined (an id from before, or one this server did not make). */
export function agentFromSessionId(sessionId: string | undefined): McpAgent | undefined {
  if (!sessionId) return undefined
  const dot = sessionId.indexOf(".")
  if (dot < 0) return undefined
  try {
    const fields = JSON.parse(Buffer.from(sessionId.slice(dot + 1), "base64url").toString("utf8")) as unknown
    if (!Array.isArray(fields)) return undefined
    const [name, version, title] = fields as unknown[]
    return agentOf({ name, version, title })
  } catch {
    return undefined
  }
}

type Headers = Record<string, string | string[] | undefined>

function header(headers: Headers, name: string): string | undefined {
  const value = headers[name]
  const first = Array.isArray(value) ? value[0] : value
  return first?.trim() || undefined
}

/** The agent behind a request: its own `initialize`, else the session id it echoes. */
export function agentOfRequest(headers: Headers, body: unknown): McpAgent | undefined {
  return agentFromInitialize(body) ?? agentFromSessionId(header(headers, "mcp-session-id"))
}

/**
 * A personal-API-key connection's name: the name the account gave the key
 * (decided 2026-12-03: a key made for an agent is named after it, as an OAuth
 * app registers under its own name), else "API key". A key with a blank name
 * is not named after what its client sent: that is kept with the conversation
 * (`agent`), and the MCP client table names the client from it when the
 * conversation is read, exactly as for any connection with no name of its own.
 */
export function apiKeyConnectionName(keyName: string | null | undefined): string {
  return keyName?.trim() || MCP_API_KEY_CONNECTION_NAME
}
