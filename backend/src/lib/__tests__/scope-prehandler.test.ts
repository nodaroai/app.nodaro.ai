import { describe, it, expect, vi } from "vitest"
import type { FastifyReply, FastifyRequest } from "fastify"
import { requireAllAppScopes, requireAnyAppScope, requireAppScope } from "../scope-prehandler.js"

function makeReply() {
  const captured = { statusCode: 0, body: undefined as unknown }
  const r: Record<string, unknown> = {}
  r.status = vi.fn((c: number) => { captured.statusCode = c; return r })
  r.send = vi.fn((b: unknown) => { captured.body = b; return r })
  return { reply: r as unknown as FastifyReply, captured }
}

describe("requireAppScope preHandler", () => {
  it("no-op (returns undefined) for first-party JWT / personal-token callers (no appAuthorization)", async () => {
    const { reply, captured } = makeReply()
    const result = await requireAppScope("assets:write")({} as FastifyRequest, reply)
    expect(result).toBeUndefined()
    expect(captured.statusCode).toBe(0) // nothing sent → handler runs (owner's own request)
  })

  it("passes (returns undefined) when the OAuth app HAS the scope", async () => {
    const { reply, captured } = makeReply()
    const req = { appAuthorization: { appId: "a", authorizationId: "z", scopes: ["assets:write"] } } as unknown as FastifyRequest
    const result = await requireAppScope("assets:write")(req, reply)
    expect(result).toBeUndefined()
    expect(captured.statusCode).toBe(0)
  })

  it("HALTS by RETURNING the reply (not just await send) + 403 when the app LACKS the scope — guards the auth fail-open", async () => {
    const { reply, captured } = makeReply()
    const req = { appAuthorization: { appId: "a", authorizationId: "z", scopes: ["assets:read"] } } as unknown as FastifyRequest
    const result = await requireAppScope("assets:write")(req, reply)
    // Returning the reply object is the Fastify async-hook halt signal — proves
    // the route handler will NOT execute (the unauthorized write is actually
    // blocked, not merely 403'd after the side effect already ran).
    expect(result).toBe(reply)
    expect(captured.statusCode).toBe(403)
    expect((captured.body as { error?: { code?: string } })?.error?.code).toBe("insufficient_scope")
  })
})

describe("requireAnyAppScope preHandler", () => {
  const app = (scopes: string[]) =>
    ({ appAuthorization: { appId: "a", authorizationId: "z", scopes } }) as unknown as FastifyRequest

  it("no-op for first-party JWT / personal-token callers", async () => {
    const { reply, captured } = makeReply()
    expect(await requireAnyAppScope(["assets:read", "jobs:read"])({} as FastifyRequest, reply)).toBeUndefined()
    expect(captured.statusCode).toBe(0)
  })

  it("passes when the OAuth app holds ANY of the scopes", async () => {
    for (const held of [["assets:read"], ["jobs:read"], ["jobs:read", "assets:write"]]) {
      const { reply, captured } = makeReply()
      expect(await requireAnyAppScope(["assets:read", "jobs:read"])(app(held), reply)).toBeUndefined()
      expect(captured.statusCode, held.join(",")).toBe(0)
    }
  })

  it("HALTS with 403 when it holds none, naming the first scope as missing and every one in the message", async () => {
    const { reply, captured } = makeReply()
    const result = await requireAnyAppScope(["assets:read", "jobs:read"])(app(["presets:read"]), reply)
    expect(result).toBe(reply)
    expect(captured.statusCode).toBe(403)
    expect(captured.body).toEqual({
      error: {
        code: "insufficient_scope",
        message: "Missing required scope: one of assets:read, jobs:read",
        missingScope: "assets:read",
      },
    })
  })
})

describe("requireAllAppScopes preHandler", () => {
  const app = (scopes: string[]) =>
    ({ appAuthorization: { appId: "a", authorizationId: "z", scopes } }) as unknown as FastifyRequest
  const gate = requireAllAppScopes(["editor:read", "editor:write"])

  it("no-op for first-party JWT / personal-token callers", async () => {
    const { reply, captured } = makeReply()
    expect(await gate({} as FastifyRequest, reply)).toBeUndefined()
    expect(captured.statusCode).toBe(0)
  })

  it("refuses to be made with no scope: an empty list would let every app through", () => {
    expect(() => requireAllAppScopes([] as unknown as Parameters<typeof requireAllAppScopes>[0])).toThrow(/at least one scope/)
  })

  it("passes only when the OAuth app holds EVERY scope", async () => {
    const { reply, captured } = makeReply()
    expect(await gate(app(["editor:write", "assets:read", "editor:read"]), reply)).toBeUndefined()
    expect(captured.statusCode).toBe(0)
  })

  it("HALTS with requireAppScope's own 403, naming the first scope missing in the order given", async () => {
    for (const [held, missing] of [
      [[], "editor:read"],
      [["assets:read", "assets:write"], "editor:read"],
      [["editor:write"], "editor:read"],
      [["editor:read"], "editor:write"],
    ] as const) {
      const { reply, captured } = makeReply()
      const result = await gate(app([...held]), reply)
      expect(result, held.join(",")).toBe(reply)
      expect(captured.statusCode, held.join(",")).toBe(403)
      expect(captured.body, held.join(",")).toEqual({
        error: { code: "insufficient_scope", message: `Missing required scope: ${missing}`, missingScope: missing },
      })
    }
  })
})
