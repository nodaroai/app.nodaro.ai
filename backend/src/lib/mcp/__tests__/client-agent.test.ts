import { describe, expect, it } from "vitest"
import { agentFromInitialize, agentFromSessionId, agentOfRequest, apiKeyConnectionName, newMcpSessionId } from "../client-agent.js"

const initialize = (clientInfo: unknown) => ({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo } })

describe("agentFromInitialize", () => {
  it("reads clientInfo off an initialize request, and nothing else", () => {
    expect(agentFromInitialize(initialize({ name: "codex-mcp-client", title: "Codex", version: "0.173.0" }))).toEqual({
      name: "codex-mcp-client",
      title: "Codex",
      version: "0.173.0",
    })
    expect(agentFromInitialize({ method: "tools/call", params: { clientInfo: { name: "x" } } })).toBeUndefined()
    expect(agentFromInitialize(initialize(undefined))).toBeUndefined()
    expect(agentFromInitialize(initialize({ name: "   " }))).toBeUndefined()
    expect(agentFromInitialize(initialize({ name: 42 }))).toBeUndefined()
    expect(agentFromInitialize(undefined)).toBeUndefined()
  })

  it("never keeps half a surrogate pair, which Postgres refuses in JSON", () => {
    const agent = agentFromInitialize(initialize({ name: `a\ud83db${"x".repeat(61)}\u{1F600}`, title: "\udc00Codex" }))
    expect(agent?.name).toBe(`ab${"x".repeat(61)}\u{1F600}`)
    expect(agent?.title).toBe("Codex")
    // encodeURIComponent throws on half a surrogate pair.
    expect(() => encodeURIComponent(agent!.name)).not.toThrow()
  })

  it("reads only the start of a huge name", () => {
    const started = performance.now()
    const agent = agentFromInitialize(initialize({ name: "n".repeat(8_000_000), title: "(".repeat(8_000_000) }))
    expect(performance.now() - started).toBeLessThan(250)
    expect(agent?.name).toHaveLength(64)
  })

  it("drops control characters and keeps names short", () => {
    const agent = agentFromInitialize(initialize({ name: `bad\nname\u0007${"x".repeat(200)}`, version: "1".repeat(100) }))
    expect(agent?.name).toBe(`badname${"x".repeat(57)}`)
    expect(agent?.version).toHaveLength(32)
  })
})

describe("the session id carries the agent", () => {
  it("round-trips name, title and version", () => {
    const agent = { name: "Visual Studio Code", title: "VS Code", version: "1.107.0" }
    const id = newMcpSessionId(agent)
    expect(agentFromSessionId(id)).toEqual(agent)
  })

  it("is visible ASCII only, starts with a fresh UUID, and stays under the 200 characters a conversation key keeps", () => {
    const long = { name: "名".repeat(64), title: "題".repeat(64), version: "9".repeat(32) }
    for (const agent of [undefined, { name: "a" }, { name: "x".repeat(64), title: "y".repeat(64), version: "z".repeat(32) }, long]) {
      const id = newMcpSessionId(agent)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[A-Za-z0-9_-]+)?$/)
      expect(id.length).toBeLessThan(200)
    }
    expect(newMcpSessionId({ name: "a" })).not.toBe(newMcpSessionId({ name: "a" }))
  })

  it("cuts a name too long for the id between code points, never inside a pair", () => {
    const name = "\u{1F600}".repeat(40)
    const agent = agentFromSessionId(newMcpSessionId({ name }))
    expect(agent?.name.length).toBeGreaterThan(0)
    expect(name.startsWith(agent!.name)).toBe(true)
    // encodeURIComponent throws on half a surrogate pair.
    expect(() => encodeURIComponent(agent!.name)).not.toThrow()
  })

  it("drops the title, then the version, before it would grow too long, and keeps the name", () => {
    const agent = agentFromSessionId(newMcpSessionId({ name: "名".repeat(30), title: "題".repeat(64), version: "1.0.0" }))
    expect(agent?.name).toBe("名".repeat(30))
    expect(agent?.title).toBeUndefined()
  })

  it("a plain UUID (an id from before) or a foreign id carries nothing", () => {
    expect(agentFromSessionId("3f2a7c1e-0d4b-4e8a-9c55-1b2d3e4f5a6b")).toBeUndefined()
    expect(agentFromSessionId("abc.%%%not-base64")).toBeUndefined()
    expect(agentFromSessionId(`x.${Buffer.from('{"name":"object, not array"}').toString("base64url")}`)).toBeUndefined()
    expect(agentFromSessionId(undefined)).toBeUndefined()
  })
})

describe("agentOfRequest", () => {
  it("reads the initialize itself, else the session id the client echoes", () => {
    expect(agentOfRequest({}, initialize({ name: "Cline", version: "3.40.0" }))).toEqual({ name: "Cline", version: "3.40.0" })
    const id = newMcpSessionId({ name: "goose", version: "1.20.0" })
    expect(agentOfRequest({ "mcp-session-id": id }, { method: "tools/call" })).toEqual({ name: "goose", version: "1.20.0" })
    expect(agentOfRequest({ "mcp-session-id": [id] }, { method: "tools/list" })).toEqual({ name: "goose", version: "1.20.0" })
    expect(agentOfRequest({}, { method: "tools/call" })).toBeUndefined()
  })
})

describe("apiKeyConnectionName", () => {
  it("is the name the account gave the key", () => {
    expect(apiKeyConnectionName("Instinct")).toBe("Instinct")
    expect(apiKeyConnectionName("  My agent ")).toBe("My agent")
  })

  it("is API key for a key with no name: the client is named from what it sent when the conversation is read", () => {
    expect(apiKeyConnectionName("   ")).toBe("API key")
    expect(apiKeyConnectionName(undefined)).toBe("API key")
    expect(apiKeyConnectionName(null)).toBe("API key")
  })
})
