import { describe, expect, it } from "vitest"
import { MCP_CLIENT_PRODUCTS } from "@nodaro/render-rules"
import { sourceOptions } from "../source-filter"
import { mcpClientLabel } from "@/lib/mcp-client-label"

describe("sourceOptions", () => {
  it("always offers every client the table names, in its order, greyed out at zero, then any other the month has", () => {
    const options = sourceOptions([
      { client: "claude-code", label: "Claude Code", conversations: 3, connections: [{ clientName: "Claude Code (nodaro)", conversations: 3 }] },
      { client: "goose", label: "Goose", conversations: 1, connections: [] },
      { client: "google antigravity", label: "Google Antigravity", conversations: 2, connections: [] },
    ])
    expect(options.map((o) => [o.client, o.conversations])).toEqual([
      ["claude", 0],
      ["claude-code", 3],
      ["chatgpt", 0],
      ["vs-code", 0],
      ["cursor", 0],
      ["lovable", 0],
      ["bolt", 0],
      ["base44", 0],
      ["v0", 0],
      ["cline", 0],
      ["continue", 0],
      ["goose", 1],
      ["grok", 0],
      ["openclaw", 0],
      ["hermes", 0],
      ["instinct", 0],
      ["codex", 0],
      ["google antigravity", 2],
    ])
  })

  it("labels each known source as the table does", () => {
    const options = sourceOptions([])
    expect(options.map((o) => o.label)).toEqual(MCP_CLIENT_PRODUCTS.map((p) => p.label))
  })
})

describe("mcpClientLabel", () => {
  it("shows the product, never the connection's own name", () => {
    expect(mcpClientLabel("claude-code", "Claude Code (nodaro)")).toBe("Claude Code")
    expect(mcpClientLabel("other", "Cursor (work)")).toBe("Cursor")
    expect(mcpClientLabel(undefined, undefined)).toBe("MCP")
  })

  it("names a client by what it called itself, as the server's list does", () => {
    expect(mcpClientLabel("other", "Visual Studio Code")).toBe("VS Code")
    expect(mcpClientLabel("other", "API key", { agent: { name: "codex-mcp-client", title: "Codex" } })).toBe("Codex")
    expect(mcpClientLabel("other", "API key", { userAgent: "codex-mcp-client/0.173.0" })).toBe("Codex")
    expect(mcpClientLabel("other", "Letta")).toBe("Letta")
    expect(mcpClientLabel("other", "API key")).toBe("MCP")
  })

  it("reads a step's stored provenance defensively: a value that is not text is none", () => {
    expect(mcpClientLabel("other", 5 as never, { agent: { name: 7 as never } })).toBe("MCP")
  })
})
