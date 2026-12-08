/**
 * `/mcp` with the account's personal API key (decided 2026-12-03): the
 * session gets the personal key's full set of scopes, so the client sees the
 * same tools an OAuth client does, and the connection goes by the name the
 * account gave the key, not "Nodaro Web".
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.hoisted(() => {
  process.env.MCP_ENABLED = "true"
})

const USER_ID = "00000000-0000-4000-8000-0000000007a1"

// `resolveClientName` reads `developer_apps`.
vi.mock("../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const m of ["select", "eq", "is", "order", "lt", "limit"]) chain[m] = vi.fn(() => chain)
  chain.maybeSingle = vi.fn(async () => ({ data: { name: "Some Client" }, error: null }))
  return { supabase: { from: vi.fn(() => chain) } }
})

/** What the route asked for a server with: the only thing this file is about. */
const built = vi.hoisted(() => ({ opts: null as Record<string, unknown> | null }))
vi.mock("../../lib/mcp/server.js", () => ({
  buildMcpServer: async (opts: Record<string, unknown>) => {
    built.opts = opts
    return {}
  },
}))
vi.mock("../../lib/mcp/tools-built-once.js", () => ({
  mcpServerForRequest: async (opts: Record<string, unknown>) => {
    built.opts = opts
    return {}
  },
}))
vi.mock("../../lib/mcp/fastify-adapter.js", () => ({
  handleMcpRequest: async (_server: unknown, _req: unknown, reply: { send: (b: unknown) => void }) => {
    reply.send({ ok: true })
  },
}))

const { registerMcpRoute } = await import("../mcp.js")
const { PERSONAL_KEY_MCP_SCOPES } = await import("../../lib/scopes.js")

type Caller = Record<string, unknown>

async function appAs(caller: Caller): Promise<FastifyInstance> {
  const app = Fastify()
  app.addHook("preHandler", async (req) => {
    Object.assign(req, { userId: USER_ID, ...caller })
  })
  await registerMcpRoute(app)
  return app
}

const personalKey = (name: string, workflowIds: string[] = []): Caller => ({
  authKind: "api_token",
  apiToken: { id: "tok-1", userId: USER_ID, name, workflowIds, rateLimit: 30, tokenHash: "h", workspaceId: null },
})

const initialize = (clientInfo?: Record<string, string>) => ({
  jsonrpc: "2.0",
  method: "initialize",
  id: 1,
  params: { protocolVersion: "2025-06-18", capabilities: {}, ...(clientInfo ? { clientInfo } : {}) },
})

async function post(app: FastifyInstance, payload: object = initialize()) {
  const res = await app.inject({ method: "POST", url: "/mcp", payload })
  expect(res.statusCode).toBe(200)
  await app.close()
  return built.opts!
}

beforeEach(() => {
  built.opts = null
})

describe("/mcp with a personal API key", () => {
  it("gets the personal key's full set of scopes", async () => {
    const opts = await post(await appAs(personalKey("Instinct")))
    expect(opts.scopes).toEqual([...PERSONAL_KEY_MCP_SCOPES])
  })

  it("goes by the name the account gave the key, and its conversations too", async () => {
    const opts = await post(await appAs(personalKey("Instinct")), initialize({ name: "some-client", version: "1.0.0" }))
    expect(opts.clientName).toBe("Instinct")
    expect(opts.conversation).toMatchObject({ client: "other", agent: { name: "some-client", version: "1.0.0" } })
  })

  it("a key with a blank name is API key, and keeps what its client said for its label", async () => {
    const opts = await post(await appAs(personalKey("  ")), initialize({ name: "codex-mcp-client", title: "Codex", version: "0.173.0" }))
    expect(opts.clientName).toBe("API key")
    expect(opts.conversation).toMatchObject({ agent: { name: "codex-mcp-client", title: "Codex" } })
  })

  it("a key's name never decides the conversation's client family", async () => {
    const opts = await post(await appAs(personalKey("Claude + n8n")), initialize({ name: "cursor-vscode", version: "1.0.0" }))
    expect(opts.clientName).toBe("Claude + n8n")
    expect(opts.conversation).toMatchObject({ client: "other", key: null })
  })

  it("a key limited to some workflows gets no scopes, as before", async () => {
    const opts = await post(await appAs(personalKey("Runner", ["0b9a6f8e-1111-4222-8333-444455556666"])))
    expect(opts.scopes).toEqual([])
  })

  it("a key bound to a workspace gets no scopes, as before: the session would not run in its workspace", async () => {
    const bound = personalKey("Team agent")
    const opts = await post(await appAs({ ...bound, apiToken: { ...(bound.apiToken as object), workspaceId: "6f1e6b4c-6a4e-4b7b-9d2a-2f0f0a1d9c34" } }))
    expect(opts.scopes).toEqual([])
    expect(opts.clientName).toBe("Team agent")
  })
})

describe("/mcp with any other credential, unchanged", () => {
  it("an app token: its grant's scopes, its app's name", async () => {
    const opts = await post(
      await appAs({ authKind: "app_token", appAuthorization: { appId: "00000000-0000-4000-8000-00000000a001", authorizationId: "z", scopes: ["credits:read"] } }),
    )
    expect(opts.scopes).toEqual(["credits:read"])
    expect(opts.clientName).toBe("Some Client")
  })

  it("an app token's name still decides the Claude family, as before", async () => {
    const opts = await post(
      await appAs({ authKind: "app_token", appAuthorization: { appId: "00000000-0000-4000-8000-00000000a002", authorizationId: "z", scopes: [] } }),
    )
    // The mocked app row is "Some Client": no family from the name.
    expect(opts.conversation).toMatchObject({ client: "other" })
  })

  it("a browser session: no scopes, Nodaro Web", async () => {
    const opts = await post(await appAs({ authKind: "jwt" }))
    expect(opts.scopes).toEqual([])
    expect(opts.clientName).toBe("Nodaro Web")
  })
})

describe("/mcp names the credential the session was opened with", () => {
  // Every request its tools make carries it (lib/mcp-caller-auth.ts), so a route can refuse an API key.
  it("as the request's own auth kind, for each credential", async () => {
    expect((await post(await appAs(personalKey("Instinct")))).callerAuthKind).toBe("api_token")
    expect((await post(await appAs({ authKind: "jwt" }))).callerAuthKind).toBe("jwt")
    expect(
      (await post(await appAs({ authKind: "app_token", appAuthorization: { appId: "00000000-0000-4000-8000-00000000a003", authorizationId: "z", scopes: [] } }))).callerAuthKind,
    ).toBe("app_token")
    expect((await post(await appAs({ authKind: "billing_key" }))).callerAuthKind).toBe("billing_key")
  })
})

describe("/mcp names the OAuth app the session was opened through", () => {
  // Every request its tools make carries it (lib/mcp-caller-auth.ts), so a route can bind what it makes to that app.
  it("an app token's own app; no app for any other credential", async () => {
    const appId = "00000000-0000-4000-8000-00000000a003"
    expect((await post(await appAs({ authKind: "app_token", appAuthorization: { appId, authorizationId: "z", scopes: [] } }))).callerAppId).toBe(appId)
    expect((await post(await appAs({ authKind: "jwt" }))).callerAppId).toBeUndefined()
    expect((await post(await appAs(personalKey("Instinct")))).callerAppId).toBeUndefined()
  })
})
