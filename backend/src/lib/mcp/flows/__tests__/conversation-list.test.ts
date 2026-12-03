import { describe, expect, it } from "vitest"
import { isMonth, jobIdsOf, sourceOf, summarize } from "../conversation-list.js"

const NOW = new Date("2026-10-25T10:00:00Z")
const IMG = "https://media.nodaro.ai/images/a.png"

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "c1",
    project_id: "p1",
    name: "two dolphins",
    thumbnail_url: null,
    updated_at: "2026-10-25T09:50:00Z",
    settings: {
      mcpConversation: {
        client: "claude-code" as const,
        clientName: "Claude Code (nodaro)",
        key: "s-1",
        startedAt: "2026-10-25T09:00:00Z",
        lastActivityAt: "2026-10-25T09:45:00Z",
        firstRequest: "make two dolphins",
      },
    },
    nodes: [
      { id: "u", type: "upload-image", data: { url: IMG } },
      {
        id: "a", type: "generate-image",
        data: { mcpProvenance: { jobId: "j1" }, generatedResults: [{ url: IMG, jobId: "j1" }, { url: "old", jobId: "j0" }], activeResultIndex: 0 },
      },
      { id: "b", type: "generate-video", data: { mcpProvenance: { jobId: "j2" }, currentJobId: "j2" } },
    ],
    ...overrides,
  }
}

describe("sourceOf", () => {
  it("folds a product's connections into one source", () => {
    expect(sourceOf("claude-code", "Claude Code (nodaro)")).toEqual({ client: "claude-code", label: "Claude Code" })
    expect(sourceOf("other", "Claude Code (staging)")).toEqual({ client: "claude-code", label: "Claude Code" })
    expect(sourceOf("other", "Cursor")).toEqual({ client: "cursor", label: "Cursor" })
    expect(sourceOf(null, null)).toEqual({ client: "other", label: "MCP" })
  })

  // Every (client, clientName) pair stored on production when the table came
  // in (2026-12-03): each keeps the source it was listed under before.
  it.each([
    ["claude", "Claude", "claude", "Claude"],
    ["claude-code", "Claude Code (nodaro-direct)", "claude-code", "Claude Code"],
    ["claude-code", "Claude Code (nodaro)", "claude-code", "Claude Code"],
    ["claude-code", "Claude Code (nodaro-staging)", "claude-code", "Claude Code"],
    ["claude-code", "Claude", "claude-code", "Claude Code"],
    ["chatgpt", "ChatGPT", "chatgpt", "ChatGPT"],
    ["other", "Codex", "codex", "Codex"],
    ["other", "Cursor", "cursor", "Cursor"],
    ["other", "Google Antigravity", "google antigravity", "Google Antigravity"],
  ])("a past conversation from %s / %s stays under %s", (client, clientName, id, label) => {
    expect(sourceOf(client, clientName)).toEqual({ client: id, label })
  })

  it.each([
    ["Visual Studio Code", "vs-code", "VS Code"],
    ["Cursor", "cursor", "Cursor"],
    ["Lovable", "lovable", "Lovable"],
    ["Base44 MCP Client", "base44", "Base44"],
    ["v0", "v0", "v0"],
    ["Cline", "cline", "Cline"],
    ["Continue Dev, Inc", "continue", "Continue.dev"],
    ["goose", "goose", "Goose"],
    ["Grok", "grok", "Grok"],
    ["OpenClaw MCP", "openclaw", "OpenClaw"],
    ["Hermes Agent", "hermes", "Hermes"],
    ["Codex", "codex", "Codex"],
  ])("names a client that registers as %s by its product", (clientName, id, label) => {
    expect(sourceOf("other", clientName)).toEqual({ client: id, label })
  })

  it("a personal API key's connection goes by the key's name", () => {
    expect(sourceOf("other", "Instinct", { agentName: "openai-mcp", userAgent: "openai-mcp/1.0.0" })).toEqual({ client: "instinct", label: "Instinct" })
    expect(sourceOf("other", "My research agent", { agentName: "codex-mcp-client" })).toEqual({ client: "my research agent", label: "My research agent" })
  })

  it("the connection's own name comes before what its client says on initialize", () => {
    // A product reaching the server through another company's hosted MCP client:
    // its clientInfo and User-Agent name the host.
    expect(sourceOf("other", "Lovable", { agentName: "openai-mcp", userAgent: "openai-mcp/1.0.0" })).toEqual({ client: "lovable", label: "Lovable" })
    expect(sourceOf("other", "MCP CLI Proxy", { agentName: "cursor-vscode" })).toEqual({ client: "mcp cli proxy", label: "MCP CLI Proxy" })
  })

  it("a connection with no name of its own is named by what its client said on initialize", () => {
    expect(sourceOf("other", "API key", { agentName: "codex-mcp-client", agentTitle: "Codex" })).toEqual({ client: "codex", label: "Codex" })
    expect(sourceOf("other", "API key", { agentName: "goose-desktop" })).toEqual({ client: "goose", label: "Goose" })
    expect(sourceOf("other", "API key", { agentName: "grok-shell-nodaro" })).toEqual({ client: "grok", label: "Grok" })
    expect(sourceOf("other", "API key", { agentName: "hermes-agent" })).toEqual({ client: "hermes", label: "Hermes" })
    // Whole names: the Codex app's is not ChatGPT's.
    expect(sourceOf("other", "API key", { agentName: "openai-mcp (Codex)" })).toEqual({ client: "codex", label: "Codex" })
    expect(sourceOf("other", "API key", { agentName: "openai-mcp" })).toEqual({ client: "chatgpt", label: "ChatGPT" })
  })

  it("a name said on initialize tells apart two products behind one host's headers", () => {
    expect(sourceOf("chatgpt", "Codex", { agentName: "openai-mcp (Codex)", userAgent: "openai-mcp/1.0.0" })).toEqual({ client: "codex", label: "Codex" })
    expect(sourceOf("chatgpt", "ChatGPT", { agentName: "openai-mcp", userAgent: "openai-mcp/1.0.0" })).toEqual({ client: "chatgpt", label: "ChatGPT" })
    expect(sourceOf("claude-code", "Claude", { agentName: "claude-code" })).toEqual({ client: "claude-code", label: "Claude Code" })
  })

  it("reads stored values defensively: not text is none, and a long one is read only in part", () => {
    expect(sourceOf("other", 5 as never, { agentName: { name: 1 } as never })).toEqual({ client: "other", label: "MCP" })
    const started = performance.now()
    const source = sourceOf("other", "(".repeat(1_000_000), { agentTitle: "(".repeat(1_000_000), userAgent: "(".repeat(1_000_000) })
    expect(performance.now() - started).toBeLessThan(200)
    expect(source.label).toHaveLength(256)
  })

  it("…else by its User-Agent", () => {
    expect(sourceOf("other", "API key", { userAgent: "codex-mcp-client/0.173.0-alpha.4.1" })).toEqual({ client: "codex", label: "Codex" })
    expect(sourceOf("other", "API key", { userAgent: "Visual Studio Code/1.107.0" })).toEqual({ client: "vs-code", label: "VS Code" })
    expect(sourceOf("other", "API key", { userAgent: "grok-cli/0.4.0" })).toEqual({ client: "grok", label: "Grok" })
    expect(sourceOf("other", "API key", { userAgent: "node" })).toEqual({ client: "other", label: "MCP" })
  })

  it("an unknown client is listed under its own name, never as another product", () => {
    expect(sourceOf("other", "Letta")).toEqual({ client: "letta", label: "Letta" })
    expect(sourceOf("other", "Cursorish Agent")).toEqual({ client: "cursorish agent", label: "Cursorish Agent" })
    expect(sourceOf("other", "API key", { agentName: "my-agent" })).toEqual({ client: "my-agent", label: "my-agent" })
    expect(sourceOf("other", "my-agent", { userAgent: "python-httpx/0.28.1" })).toEqual({ client: "my-agent", label: "my-agent" })
    // A library's default clientInfo name says nothing.
    expect(sourceOf("other", "API key", { agentName: "mcp" })).toEqual({ client: "other", label: "MCP" })
    expect(sourceOf("other", "Unknown MCP client")).toEqual({ client: "other", label: "MCP" })
  })
})

describe("summarize", () => {
  it("counts the assistant's steps (never the upload nodes) and takes the latest result as cover", () => {
    const c = summarize(row(), NOW, 42)
    expect(c).toMatchObject({
      id: "c1",
      projectId: "p1",
      client: "claude-code",
      clientLabel: "Claude Code",
      nodeCount: 2,
      counts: { image: 1, video: 1, audio: 0 },
      credits: 42,
      live: true,
      firstRequest: "make two dolphins",
      cover: { url: IMG, kind: "image", setByUser: false },
    })
  })

  it("lists a conversation under what its client called itself", () => {
    const base = row().settings.mcpConversation
    const c = summarize(
      row({ settings: { mcpConversation: { ...base, client: "other", clientName: "Codex", agent: { name: "codex-mcp-client", title: "Codex", version: "0.173.0" }, userAgent: "codex-mcp-client/0.173.0" } } }),
      NOW,
      null,
    )
    expect(c).toMatchObject({ client: "codex", clientLabel: "Codex", clientName: "Codex" })
  })

  it("a cover the user set wins; a quiet conversation is not live", () => {
    const c = summarize(row({ thumbnail_url: "https://x/cover.png", settings: { mcpConversation: { ...row().settings.mcpConversation, lastActivityAt: "2026-10-25T08:00:00Z" } } }), NOW, null)
    expect(c.cover).toEqual({ url: "https://x/cover.png", kind: "image", setByUser: true })
    expect(c.live).toBe(false)
    expect(c.credits).toBeNull()
  })
})

describe("jobIdsOf", () => {
  it("lists every job the steps ran, re-runs included", () => {
    expect(jobIdsOf(row().nodes).sort()).toEqual(["j0", "j1", "j2"])
  })
})

describe("isMonth", () => {
  it("accepts YYYY-MM only", () => {
    expect(isMonth("2026-10")).toBe(true)
    expect(isMonth("2026-13")).toBe(false)
    expect(isMonth("2026-1")).toBe(false)
    expect(isMonth(undefined)).toBe(false)
  })
})
