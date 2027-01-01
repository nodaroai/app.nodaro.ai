import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createHmac } from "node:crypto"
import Fastify, { type FastifyInstance } from "fastify"
import formbody from "@fastify/formbody"

// ---- mocks -----------------------------------------------------------------
type DeleteCall = { table: string; eq?: [string, unknown]; in?: [string, unknown]; contains?: [string, unknown] }
/** Every `.delete()` chain the route built, in order. */
let deleteCalls: ReadonlyArray<DeleteCall> = []
/** The rows each delete removes; by default only the root_internal_id match finds one. */
let rowsFor: (call: DeleteCall) => ReadonlyArray<{ id: string }> = () => []
let deleteError: { message: string } | null = null

vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => ({
      delete: () => {
        const captured: DeleteCall = { table }
        const chain = {
          eq(col: string, val: unknown) {
            captured.eq = [col, val]
            return chain
          },
          in(col: string, vals: unknown) {
            captured.in = [col, vals]
            return chain
          },
          contains(col: string, val: unknown) {
            captured.contains = [col, val]
            return chain
          },
          select() {
            deleteCalls = [...deleteCalls, captured]
            return { data: deleteError ? null : rowsFor(captured), error: deleteError }
          },
        }
        return chain
      },
    }),
  },
}))

import { metaCallbackRoutes, issueConfirmationCode, confirmationOutcome } from "../meta-callbacks.js"

// ---- helpers ---------------------------------------------------------------
const SECRET = "meta-app-secret-fixture" // gitleaks:allow — fake fixture
const IG_SECRET = "instagram-app-secret-fixture" // gitleaks:allow — fake fixture

/** Build a Meta-shaped signed_request: base64url(sig) "." base64url(payload). */
function sign(payload: Record<string, unknown>, secret = SECRET): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  const sig = createHmac("sha256", secret).update(body).digest("base64url")
  return `${sig}.${body}`
}

function form(signedRequest: string): { payload: string; headers: Record<string, string> } {
  return {
    payload: new URLSearchParams({ signed_request: signedRequest }).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded" },
  }
}

const VALID = () => sign({ algorithm: "HMAC-SHA256", user_id: "fb-user-1", issued_at: 1_700_000_000 })

let app: FastifyInstance
const SECRET_ENVS = ["META_APP_SECRET", "NODARO_CHAT_APP_SECRET"] as const
const savedEnv: Record<string, string | undefined> = {}

beforeEach(async () => {
  for (const k of SECRET_ENVS) savedEnv[k] = process.env[k]
  process.env.META_APP_SECRET = SECRET
  // The developer .env carries a real Instagram app secret; clear it so the
  // suite controls exactly which apps are "configured".
  delete process.env.NODARO_CHAT_APP_SECRET
  deleteCalls = []
  rowsFor = (call) => (call.eq?.[0] === "root_internal_id" ? [{ id: "conn-1" }] : [])
  deleteError = null

  app = Fastify({ logger: false })
  // Meta posts urlencoded — mirror app.ts so the test exercises the real parse.
  await app.register(formbody)
  await app.register(metaCallbackRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
  for (const k of SECRET_ENVS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})

// ---- tests -----------------------------------------------------------------
describe("POST /v1/social/meta/data-deletion", () => {
  it("deletes the user's Meta connections and returns Meta's response shape", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    expect(r.statusCode).toBe(200)
    const body = r.json() as { url: string; confirmation_code: string }
    expect(body.confirmation_code).toBeTruthy()
    expect(body.url).toContain("/v1/social/meta/data-deletion/status?code=")
    expect(body.url).toContain(encodeURIComponent(body.confirmation_code))

    expect(deleteCalls).toHaveLength(3)
    expect(deleteCalls.every((c) => c.table === "social_connections")).toBe(true)
    // Matched on the person (root_internal_id) first.
    expect(deleteCalls[0]!.eq).toEqual(["root_internal_id", "fb-user-1"])
  })

  it("also finds a Nodaro Chat connection by the login's user ids kept in metadata", async () => {
    // Nodaro Chat's root_internal_id is the business's system user, not the
    // person Meta names; the ids the login's token named are kept in metadata.
    rowsFor = (call) => (call.contains ? [{ id: "chat-conn-1" }, { id: "chat-conn-2" }] : [])

    const r = await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    expect(r.statusCode).toBe(200)
    const byMetadata = deleteCalls.find((c) => c.contains)!
    expect(byMetadata.contains).toEqual(["metadata", { meta_user_ids: ["fb-user-1"] }])
    expect((byMetadata.in as [string, string[]])[1]).toEqual(expect.arrayContaining(["facebook", "instagram", "instagram-standalone"]))
    const code = (r.json() as { confirmation_code: string }).confirmation_code
    expect(confirmationOutcome(code, SECRET)).toBe("deleted")
  })

  it("matches an Instagram account id only against Nodaro Chat connections, never a Page id", async () => {
    await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    const byAccount = deleteCalls.find((c) => c.eq?.[0] === "platform_user_id")!
    expect(byAccount.eq).toEqual(["platform_user_id", "fb-user-1"])
    const [, platforms] = byAccount.in as [string, string[]]
    expect(platforms).toContain("instagram-standalone")
    // The Facebook-chained providers keep a Page / IG-business id there.
    expect(platforms).not.toContain("facebook")
    expect(platforms).not.toContain("instagram")
  })

  it("counts a connection matched two ways once", async () => {
    rowsFor = () => [{ id: "same-conn" }]

    const r = await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    expect(r.statusCode).toBe(200)
    expect(confirmationOutcome((r.json() as { confirmation_code: string }).confirmation_code, SECRET)).toBe("deleted")
  })

  it("still answers Meta when nothing matched, but never claims a deletion", async () => {
    rowsFor = () => []

    const r = await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    expect(r.statusCode).toBe(200)
    const body = r.json() as { url: string; confirmation_code: string }
    expect(body.url).toContain("/v1/social/meta/data-deletion/status?code=")
    expect(confirmationOutcome(body.confirmation_code, SECRET)).toBe("none")

    const page = await app.inject({
      method: "GET",
      url: `/v1/social/meta/data-deletion/status?code=${encodeURIComponent(body.confirmation_code)}`,
    })
    expect(page.statusCode).toBe(200)
    expect(page.body).toContain("nothing to delete")
    expect(page.body).not.toContain("have been deleted")
  })

  it("scopes the delete to Meta-backed platforms, derived from the registry", async () => {
    await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    const [column, platforms] = deleteCalls[0]!.in as [string, string[]]
    expect(column).toBe("platform")
    // Whatever the registry currently declares — must include both Meta networks
    // and must NOT sweep unrelated providers into a Meta deletion request.
    expect(platforms).toEqual(expect.arrayContaining(["facebook", "instagram"]))
    expect(platforms).not.toContain("telegram")
    expect(platforms).not.toContain("bluesky")
  })

  it("rejects a forged signature without touching the database", async () => {
    const forged = sign({ algorithm: "HMAC-SHA256", user_id: "fb-user-1" }, "wrong-secret")

    const r = await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(forged) })

    expect(r.statusCode).toBe(400)
    expect((r.json() as { error: { code: string } }).error.code).toBe("invalid_signed_request")
    expect(deleteCalls).toHaveLength(0)
  })

  it("rejects a payload swapped in under a valid signature", async () => {
    const [sig] = VALID().split(".")
    const swapped = Buffer.from(JSON.stringify({ user_id: "victim" }), "utf8").toString("base64url")

    const r = await app.inject({
      method: "POST",
      url: "/v1/social/meta/data-deletion",
      ...form(`${sig}.${swapped}`),
    })

    expect(r.statusCode).toBe(400)
    expect(deleteCalls).toHaveLength(0)
  })

  it("rejects an algorithm downgrade", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/social/meta/data-deletion",
      ...form(sign({ algorithm: "none", user_id: "fb-user-1" })),
    })

    expect(r.statusCode).toBe(400)
    expect(deleteCalls).toHaveLength(0)
  })

  it("rejects a request with no user id and one with no signed_request at all", async () => {
    const noUser = await app.inject({
      method: "POST",
      url: "/v1/social/meta/data-deletion",
      ...form(sign({ algorithm: "HMAC-SHA256" })),
    })
    expect(noUser.statusCode).toBe(400)

    const empty = await app.inject({
      method: "POST",
      url: "/v1/social/meta/data-deletion",
      payload: "",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    })
    expect(empty.statusCode).toBe(400)
    expect(deleteCalls).toHaveLength(0)
  })

  it("does not hand out a confirmation code when the delete failed", async () => {
    deleteError = { message: "connection reset" }

    const r = await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    expect(r.statusCode).toBe(500)
    expect(r.json()).not.toHaveProperty("confirmation_code")
  })

  it("503s when the deployment has no Meta app configured", async () => {
    for (const k of SECRET_ENVS) delete process.env[k]

    const r = await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    expect(r.statusCode).toBe(503)
    expect(deleteCalls).toHaveLength(0)
  })

  it("accepts a request signed by the Instagram app, not just the Facebook one", async () => {
    // Facebook Login and Instagram Login are separate Meta apps with separate
    // secrets. Meta signs with whichever the user authorized, so verifying
    // against only one would silently drop half the deletion requests.
    process.env.NODARO_CHAT_APP_SECRET = IG_SECRET
    const signedByIg = sign({ algorithm: "HMAC-SHA256", user_id: "ig-user-9" }, IG_SECRET)

    const r = await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(signedByIg) })

    expect(r.statusCode).toBe(200)
    expect(deleteCalls[0]!.eq).toEqual(["root_internal_id", "ig-user-9"])
  })

  it("still rejects a request signed by neither app", async () => {
    process.env.NODARO_CHAT_APP_SECRET = IG_SECRET

    const r = await app.inject({
      method: "POST",
      url: "/v1/social/meta/data-deletion",
      ...form(sign({ algorithm: "HMAC-SHA256", user_id: "x" }, "third-party-secret")),
    })

    expect(r.statusCode).toBe(400)
    expect(deleteCalls).toHaveLength(0)
  })

  it("covers instagram-standalone in the deletion scope", async () => {
    await app.inject({ method: "POST", url: "/v1/social/meta/data-deletion", ...form(VALID()) })

    const [, platforms] = deleteCalls[0]!.in as [string, string[]]
    // Registry-derived: the standalone provider uses NODARO_CHAT_APP_ID, a
    // different app from facebook/instagram, and must still be swept.
    expect(platforms).toEqual(expect.arrayContaining(["facebook", "instagram", "instagram-standalone"]))
  })
})

describe("POST /v1/social/meta/deauthorize", () => {
  it("deletes the connections behind a revoked login", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/social/meta/deauthorize", ...form(VALID()) })

    expect(r.statusCode).toBe(200)
    expect(deleteCalls[0]!.eq).toEqual(["root_internal_id", "fb-user-1"])
  })

  it("rejects a forged signature", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/social/meta/deauthorize",
      ...form(sign({ algorithm: "HMAC-SHA256", user_id: "x" }, "wrong-secret")),
    })

    expect(r.statusCode).toBe(400)
    expect(deleteCalls).toHaveLength(0)
  })
})

describe("GET /v1/social/meta/data-deletion/status", () => {
  it("confirms deletion for a code we issued", async () => {
    const code = issueConfirmationCode("fb-user-1", SECRET, 1_700_000_000_000)

    const r = await app.inject({
      method: "GET",
      url: `/v1/social/meta/data-deletion/status?code=${encodeURIComponent(code)}`,
    })

    expect(r.statusCode).toBe(200)
    expect(r.headers["content-type"]).toContain("text/html")
    expect(r.body).toContain("have been deleted")
  })

  it("says nothing was held for a code that records no match", async () => {
    const code = issueConfirmationCode("fb-user-1", SECRET, 1_700_000_000_000, "none")

    const r = await app.inject({
      method: "GET",
      url: `/v1/social/meta/data-deletion/status?code=${encodeURIComponent(code)}`,
    })

    expect(r.statusCode).toBe(200)
    expect(r.body).toContain("nothing to delete")
  })

  it("reads a code issued before outcomes were recorded as a completed deletion", () => {
    const body = "fb-user-1.1700000000000"
    const sig = createHmac("sha256", SECRET).update(body).digest("hex").slice(0, 24)
    const legacy = `${Buffer.from(body, "utf8").toString("base64url")}.${sig}`

    expect(confirmationOutcome(legacy, SECRET)).toBe("deleted")
    expect(confirmationOutcome(legacy, "wrong-secret")).toBeNull()
  })

  it("404s a code minted with someone else's secret", async () => {
    const forged = issueConfirmationCode("fb-user-1", "wrong-secret", 1_700_000_000_000)

    const r = await app.inject({
      method: "GET",
      url: `/v1/social/meta/data-deletion/status?code=${encodeURIComponent(forged)}`,
    })

    expect(r.statusCode).toBe(404)
    expect(r.body).toContain("could not find")
  })

  it("404s a missing code instead of throwing", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/social/meta/data-deletion/status" })
    expect(r.statusCode).toBe(404)
  })
})
