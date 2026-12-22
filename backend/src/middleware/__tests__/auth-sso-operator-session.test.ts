/**
 * Where sign-in is SSO only and there is no deployment payer, a platform
 * operator's own (unmarked) session is let through the SSO gate: the operator
 * routes refuse every marked account, so nobody could reach them otherwise.
 * Named on the host, confirmed, and already an admin: all three, or refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"

const h = vi.hoisted(() => ({ getUser: vi.fn(), role: "admin" as string | null }))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => ({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), single: async () => ({ data: { role: h.role }, error: null }) }),
    auth: { getUser: h.getUser },
  },
}))
vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "cloud" },
  isBusiness: () => false,
  isCloud: () => true,
  isCommunity: () => false,
  hasCredits: () => true,
  hasAdmin: () => true,
}))

import { registerAuthHook } from "../auth.js"
import { __resetSurfaceProfileCacheForTests } from "../../lib/surface-profile.js"
import { __resetDeploymentPayerForTests, __setDeploymentPayerForTests } from "../../lib/deployment-payer.js"

const OPERATOR = { id: "op-1", email: "Ops@platform.example", email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {} }
let n = 0
async function ask(user: Record<string, unknown>): Promise<number> {
  h.getUser.mockResolvedValue({ data: { user }, error: null })
  const app = Fastify({ logger: false })
  registerAuthHook(app)
  app.get("/v1/echo", async () => ({ ok: true }))
  // A token of its own each time: the hook keeps its answers by token.
  const res = await app.inject({ method: "GET", url: "/v1/echo", headers: { authorization: `Bearer tok-${n++}` } })
  await app.close()
  return res.statusCode
}

const REAL = { ...process.env }
beforeEach(() => {
  h.role = "admin"
  process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ auth: { methods: ["sso"], ssoLabel: "Continue" } })
  process.env.PLATFORM_OPERATOR_EMAILS = "ops@platform.example"
  process.env.PLATFORM_OWNER_EMAIL = "owner@platform.example"
  __resetSurfaceProfileCacheForTests()
})
afterEach(() => {
  for (const key of ["NODARO_SURFACE_PROFILE", "PLATFORM_OPERATOR_EMAILS", "PLATFORM_OWNER_EMAIL"]) {
    if (REAL[key] === undefined) delete process.env[key]
    else process.env[key] = REAL[key]
  }
  __resetSurfaceProfileCacheForTests()
  __resetDeploymentPayerForTests()
})

describe("a platform operator's own session on an SSO-only deployment without a payer", () => {
  it("is let through", async () => {
    expect(await ask(OPERATOR)).toBe(200)
  })

  it("is refused without each of the three: named, confirmed, admin", async () => {
    expect(await ask({ ...OPERATOR, email: "someone@acme.example" })).toBe(403)
    expect(await ask({ ...OPERATOR, email_confirmed_at: null })).toBe(403)
    h.role = "user"
    expect(await ask(OPERATOR)).toBe(403)
  })

  it("is refused while another sign-in reaches the account: half unlinked, or a second provider", async () => {
    expect(await ask({ ...OPERATOR, user_metadata: { sso: "acme" } })).toBe(403)
    expect(await ask({ ...OPERATOR, app_metadata: { providers: ["email", "keycloak"] } })).toBe(403)
    expect(await ask({ ...OPERATOR, app_metadata: { provider: "email", providers: ["email"] } })).toBe(200)
  })

  it("the owner fallback names no operator here", async () => {
    process.env.PLATFORM_OPERATOR_EMAILS = ""
    expect(await ask({ ...OPERATOR, email: "owner@platform.example" })).toBe(403)
  })

  it("under a payer the gate is as it was: the payer alone is exempt", async () => {
    __setDeploymentPayerForTests("payer-1")
    expect(await ask(OPERATOR)).toBe(403)
  })
})
