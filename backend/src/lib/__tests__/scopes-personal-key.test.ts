import { describe, expect, it } from "vitest"
import { ALL_SCOPES, PERSONAL_KEY_MCP_SCOPES, PERSONAL_KEY_MCP_WITHHELD } from "../scopes.js"
import { mcpSessionScopes } from "../mcp/session-scopes.js"

describe("a personal API key's scopes on MCP", () => {
  it("every scope is decided: given to the key, or withheld with a reason", () => {
    for (const scope of ALL_SCOPES) {
      const given = PERSONAL_KEY_MCP_SCOPES.includes(scope)
      const withheld = Object.hasOwn(PERSONAL_KEY_MCP_WITHHELD, scope)
      expect(given !== withheld, `${scope}: given ${given}, withheld ${withheld}`).toBe(true)
    }
    for (const scope of [...PERSONAL_KEY_MCP_SCOPES, ...Object.keys(PERSONAL_KEY_MCP_WITHHELD)]) {
      expect(ALL_SCOPES as readonly string[]).toContain(scope)
    }
  })

  it("withholds the workspace scopes, as existing grants are not given them", () => {
    expect(PERSONAL_KEY_MCP_SCOPES).not.toContain("workspaces:read")
    expect(PERSONAL_KEY_MCP_SCOPES).not.toContain("workspaces:write")
    expect(PERSONAL_KEY_MCP_SCOPES).toEqual(expect.arrayContaining(["workflows:execute", "jobs:read", "assets:write", "credits:read"]))
  })

  it("withholds both editor scopes: only an OAuth app the person authorized opens an editor session", () => {
    for (const scope of ["editor:read", "editor:write"] as const) {
      expect(ALL_SCOPES).toContain(scope)
      expect(PERSONAL_KEY_MCP_SCOPES).not.toContain(scope)
      expect(PERSONAL_KEY_MCP_WITHHELD[scope]?.length ?? 0, `${scope}: say why`).toBeGreaterThan(30)
    }
  })

  it("an OAuth grant that holds the editor scopes keeps them; the personal key never has them", () => {
    const app = mcpSessionScopes({ appAuthorization: { appId: "a", authorizationId: "z", scopes: ["editor:read", "editor:write"] }, authKind: "app_token" } as never)
    expect(app).toEqual(["editor:read", "editor:write"])
    const personal = mcpSessionScopes({ authKind: "api_token", apiToken: { id: "t", userId: "u", name: "k", workflowIds: [], rateLimit: 30, tokenHash: "h", workspaceId: null } } as never)
    expect(personal).not.toContain("editor:read")
    expect(personal).not.toContain("editor:write")
  })
})

describe("mcpSessionScopes", () => {
  const key = (workflowIds: string[]) => ({ authKind: "api_token" as const, apiToken: { id: "t", userId: "u", name: "Instinct", workflowIds, rateLimit: 30, tokenHash: "h", workspaceId: null } })

  it("an app token gets what its grant holds", () => {
    expect(mcpSessionScopes({ appAuthorization: { appId: "a", authorizationId: "z", scopes: ["credits:read"] }, authKind: "app_token" } as never)).toEqual(["credits:read"])
  })

  it("the account's personal key gets the personal key's full set", () => {
    expect(mcpSessionScopes(key([]) as never)).toEqual([...PERSONAL_KEY_MCP_SCOPES])
  })

  it("a key bound to a workspace gets none, as before", () => {
    const bound = key([])
    expect(mcpSessionScopes({ ...bound, apiToken: { ...bound.apiToken, workspaceId: "6f1e6b4c-6a4e-4b7b-9d2a-2f0f0a1d9c34" } } as never)).toEqual([])
  })

  it("a key limited to some workflows gets none, as before", () => {
    expect(mcpSessionScopes(key(["0b9a6f8e-1111-4222-8333-444455556666"]) as never)).toEqual([])
  })

  it("a browser session gets none, as before", () => {
    expect(mcpSessionScopes({ authKind: "jwt" } as never)).toEqual([])
  })
})
