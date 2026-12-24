import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { RetainedImageInUseError, RetainedVideoInUseError } from "../retained-image-errors.js"
import { UploadBlockedError } from "../upload-policy.js"
import Fastify from "fastify"
import type { FastifyReply, FastifyRequest } from "fastify"

vi.mock("../app-reports.js", () => ({ insertAppReport: vi.fn(async () => true) }))

import { insertAppReport } from "../app-reports.js"
import { JobBlockedError } from "../job-policy.js"
import {
  sendInternalError,
  registerInternalErrorSanitizer,
  registerErrorTelemetry,
  isClientAbort,
  __flushHttpErrorTelemetry,
  __resetHttpErrorTelemetry,
} from "../http-errors.js"

beforeEach(() => {
  vi.mocked(insertAppReport).mockClear()
  __resetHttpErrorTelemetry()
})

function makeReply() {
  const reply = {
    statusCode: 200 as number,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code
      return this
    },
    send(payload: unknown) {
      this.body = payload
      return this
    },
  }
  return reply
}

function makeReq() {
  const error = vi.fn()
  const req = {
    log: { error, info: vi.fn() },
    method: "POST",
    url: "/v1/things?secret=1",
    routeOptions: { url: "/v1/things" },
    headers: {},
    userId: "00000000-0000-4000-8000-000000000042",
  } as unknown as FastifyRequest
  return { req, error }
}

describe("sendInternalError", () => {
  it("maps only the exact database capability refusal to a safe conflict", () => {
    const reply = makeReply(), { req, error } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, { code: "PT409", message: "production_capability_required", details: "private" })
    expect(reply.statusCode).toBe(409)
    expect(reply.body).toEqual({ error: { code: "production_capability_required",
      message: "Use a compatible Studio editor or production API to edit this linked production." } })
    expect(error).not.toHaveBeenCalled()
    const unrelated = makeReply()
    sendInternalError(unrelated as unknown as FastifyReply, req, { code: "PT409", message: "private schema detail" })
    expect(unrelated.statusCode).toBe(500)
    expect(JSON.stringify(unrelated.body)).not.toContain("private schema detail")
  })
  it("returns an actionable retention conflict without logging a server failure", () => {
    const reply = makeReply(), { req, error } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, new RetainedImageInUseError())
    expect(reply.statusCode).toBe(409)
    expect(reply.body).toEqual({ error: { code: "retained_image_in_use", message: "Retained image bytes cannot be deleted through the gallery" } })
    expect(error).not.toHaveBeenCalled()
  })
  it("maps a service upload denial without exposing its policy identity", () => {
    const reply = makeReply(), { req, error } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, new UploadBlockedError({ allow: false, reason: "Image not allowed", policyId: "private-policy" }))
    expect(reply.statusCode).toBe(400)
    expect(reply.body).toEqual({ error: { code: "upload_blocked", message: "Image not allowed" } })
    expect(error).not.toHaveBeenCalled()
  })
  it("responds 500 with the stable internal_error code and a generic default message", () => {
    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, new Error("boom"))
    expect(reply.statusCode).toBe(500)
    expect(reply.body).toEqual({
      error: { code: "internal_error", message: "Internal server error" },
    })
  })

  it("uses the caller-provided client message when given", () => {
    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, new Error("boom"), "Failed to create job")
    expect(reply.body).toEqual({
      error: { code: "internal_error", message: "Failed to create job" },
    })
  })

  it("NEVER leaks the raw error text into the response body (the whole point)", () => {
    const reply = makeReply()
    const { req } = makeReq()
    const secret = 'column "profiles.secret_hash" does not exist'
    sendInternalError(reply as unknown as FastifyReply, req, new Error(secret), "Failed to create job")
    expect(JSON.stringify(reply.body)).not.toContain("secret_hash")
    expect(JSON.stringify(reply.body)).not.toContain("does not exist")
  })

  it("sanitizes non-Error throws too (e.g. a raw string / Supabase error object)", () => {
    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(
      reply as unknown as FastifyReply,
      req,
      { code: "PGRST", message: "relation jobs does not exist" },
      "Failed to load executions",
    )
    expect(reply.body).toEqual({
      error: { code: "internal_error", message: "Failed to load executions" },
    })
    expect(JSON.stringify(reply.body)).not.toContain("relation jobs")
  })

  it("logs the real error server-side so operators/admins keep full detail", () => {
    const reply = makeReply()
    const { req, error } = makeReq()
    const raw = new Error("raw supabase detail")
    sendInternalError(reply as unknown as FastifyReply, req, raw, "Failed to create job")
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith({ err: raw }, "Failed to create job")
  })
})

describe("sendInternalError and a job-policy block", () => {
  // A block is a CLIENT outcome. Without the leading branch every job-creating
  // route answers 500 internal_error to a request its own deployment refused,
  // the policy's reason is swallowed, and app_reports fills with server-error
  // telemetry for a working system.
  const block = { code: "job_blocked", policyId: "sai-moderation", message: "Not allowed here" } as const

  it("answers 422 job_blocked for the { error: { blocked } } arm the insert helpers return", () => {
    const reply = makeReply()
    const { req, error } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, { message: "Not allowed here", blocked: block })
    expect(reply.statusCode).toBe(422)
    expect(reply.body).toEqual({ error: { code: "job_blocked", message: "Not allowed here" } })
    expect(error).not.toHaveBeenCalled()
    expect(insertAppReport).not.toHaveBeenCalled()
  })

  it("answers 422 for a thrown JobBlockedError (the insertJobIdempotent lane)", () => {
    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, new JobBlockedError(block))
    expect(reply.statusCode).toBe(422)
    expect((reply.body as { error: { message: string } }).error.message).toBe("Not allowed here")
  })

  it("leaves every other error a sanitized 500", () => {
    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, { message: "db down" })
    expect(reply.statusCode).toBe(500)
    expect((reply.body as { error: { code: string } }).error.code).toBe("internal_error")
  })
})


describe("registerInternalErrorSanitizer (onSend net)", () => {
  async function buildTestApp() {
    const app = Fastify()
    registerInternalErrorSanitizer(app)

    // A route that FORGOT the helper and echoes a raw DB error verbatim.
    app.get("/leak", async (_req, reply) =>
      reply
        .status(500)
        .send({ error: { code: "internal_error", message: 'column "x" does not exist' } }),
    )
    // A route using the helper — marked, so its curated message must survive.
    app.get("/helper", async (req, reply) =>
      sendInternalError(reply, req, new Error("raw db detail"), "Failed to create job"),
    )
    // A 500 with a DIFFERENT code — must pass through untouched.
    app.get("/other500", async (_req, reply) =>
      reply
        .status(500)
        .send({ error: { code: "provider_down", message: "upstream 503 from KIE" } }),
    )
    // A structured non-500 error — untouched, extra fields intact.
    app.get("/402", async (_req, reply) =>
      reply.status(402).send({
        error: { code: "insufficient_credits", message: "need 5", required: 5, available: 1 },
      }),
    )
    // A healthy 200 — never touched.
    app.get("/ok", async (_req, reply) => reply.send({ ok: true }))

    await app.ready()
    return app
  }

  it("genericizes an unmarked internal_error 500 body — no raw leak on the wire", async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: "GET", url: "/leak" })
    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({
      error: { code: "internal_error", message: "Internal server error" },
    })
    expect(res.body).not.toContain("does not exist")
    // content-length must match the rewritten (shorter) body, not the original.
    expect(Number(res.headers["content-length"])).toBe(Buffer.byteLength(res.body))
    await app.close()
  })

  it("preserves the curated message from sendInternalError (marked reply)", async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: "GET", url: "/helper" })
    expect(res.statusCode).toBe(500)
    expect(res.json()).toEqual({
      error: { code: "internal_error", message: "Failed to create job" },
    })
    expect(res.body).not.toContain("raw db detail")
    await app.close()
  })

  it("leaves other 500 error codes untouched", async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: "GET", url: "/other500" })
    expect(res.json()).toEqual({
      error: { code: "provider_down", message: "upstream 503 from KIE" },
    })
    await app.close()
  })

  it("leaves structured non-500 errors untouched, including extra fields", async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: "GET", url: "/402" })
    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      error: { code: "insufficient_credits", message: "need 5", required: 5, available: 1 },
    })
    await app.close()
  })

  it("never touches non-error responses", async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: "GET", url: "/ok" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true })
    await app.close()
  })
})

describe("registerInternalErrorSanitizer — provider names where the deployment hides its provider details", () => {
  const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
    else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
  })

  const NAMES = /\b(?:kie|replicate|fal|apify)\b/i

  /** Each route's body, as it sends it. */
  const BODIES = {
    "/502": { status: 502, body: { error: { code: "llm_failed", message: "KIE task failed: Replicate quota hit, see https://api.kie.ai/x" } } },
    "/other500": { status: 500, body: { error: { code: "provider_down", message: "upstream 503 from KIE" } } },
    "/leak": { status: 500, body: { error: { code: "internal_error", message: "KIE said column x does not exist" } } },
    "/zod": {
      status: 400,
      body: { error: { code: "validation_error", message: "Not offered on fal.ai", issues: [{ path: ["provider"], message: "Not offered on fal.ai" }] } },
    },
    "/detail": { status: 500, body: { error: { code: "db_error", detail: "Replicate refused the file" } } },
    "/string": { status: 409, body: { error: "KIE is busy", detail: "Apify run aborted", code: "busy" } },
    "/plain-words": { status: 404, body: { error: { code: "not_found", message: "Job not found" } } },
  } as const

  async function buildApp() {
    const app = Fastify()
    registerInternalErrorSanitizer(app)
    for (const [url, { status, body }] of Object.entries(BODIES)) {
      app.get(url, async (_req, reply) => reply.status(status).send(body))
    }
    // An uncaught throw: Fastify's own error shape carries the message at the top.
    app.get("/throw", async () => {
      throw new Error("KIE upstream exploded")
    })
    // Not JSON, and a success: neither is read.
    app.get("/text", async (_req, reply) => reply.status(503).type("text/plain").send("KIE down"))
    app.get("/ok", async (_req, reply) => reply.send({ message: "KIE answered" }))
    await app.ready()
    return app
  }

  it("with the variable unset, every body is sent byte for byte as before, and an error body is never parsed for it", async () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const app = await buildApp()
    for (const [url, { status, body }] of Object.entries(BODIES)) {
      if (url === "/leak") continue // the 500 sanitize, pinned above
      const res = await app.inject({ method: "GET", url })
      expect(res.statusCode).toBe(status)
      expect(res.body).toBe(JSON.stringify(body))
    }
    expect((await app.inject({ method: "GET", url: "/throw" })).json().message).toBe("KIE upstream exploded")
    expect((await app.inject({ method: "GET", url: "/text" })).body).toBe("KIE down")
    expect((await app.inject({ method: "GET", url: "/ok" })).body).toBe(JSON.stringify({ message: "KIE answered" }))
    // A 404 is outside the telemetry statuses: off, nothing parses its body.
    const parse = vi.spyOn(JSON, "parse")
    await app.inject({ method: "GET", url: "/plain-words" })
    expect(parse).not.toHaveBeenCalled()
    parse.mockRestore()
    await app.close()
  })

  it("a provider failure a route forwards names no provider; its code and status stay; content-length follows", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const app = await buildApp()
    const res = await app.inject({ method: "GET", url: "/502" })
    expect(res.statusCode).toBe(502)
    expect(res.json()).toEqual({ error: { code: "llm_failed", message: "The provider task failed: The provider quota hit, see the provider" } })
    expect(Number(res.headers["content-length"])).toBe(Buffer.byteLength(res.body))
    await app.close()
  })

  it("every sentence field of an error body is read: message, detail, a string error, issues, Fastify's own message", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const app = await buildApp()
    for (const url of ["/other500", "/zod", "/detail", "/string", "/throw"]) {
      const res = await app.inject({ method: "GET", url })
      expect(res.body, url).not.toMatch(NAMES)
      expect(Number(res.headers["content-length"]), url).toBe(Buffer.byteLength(res.body))
    }
    const zod = (await app.inject({ method: "GET", url: "/zod" })).json()
    expect(zod).toEqual({
      error: { code: "validation_error", message: "Not offered on the provider", issues: [{ path: ["provider"], message: "Not offered on the provider" }] },
    })
    const string = (await app.inject({ method: "GET", url: "/string" })).json()
    expect(string).toEqual({ error: "The provider is busy", detail: "The provider run aborted", code: "busy" })
    await app.close()
  })

  it("keeps the 500 sanitize as it is, and leaves alone a body that names no provider, plain text and a success", async () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const app = await buildApp()
    expect((await app.inject({ method: "GET", url: "/leak" })).json()).toEqual({ error: { code: "internal_error", message: "Internal server error" } })
    expect((await app.inject({ method: "GET", url: "/plain-words" })).body).toBe(JSON.stringify(BODIES["/plain-words"].body))
    expect((await app.inject({ method: "GET", url: "/text" })).body).toBe("KIE down")
    expect((await app.inject({ method: "GET", url: "/ok" })).body).toBe(JSON.stringify({ message: "KIE answered" }))
    await app.close()
  })
})

describe("server-error telemetry → app_reports", () => {
  /** Reporting goes through a lazy dynamic import — flush it before asserting. */
  const flushReports = () => vi.waitFor(() => expect(insertAppReport).toHaveBeenCalled())

  it("sendInternalError files an internal-error report with route, user, raw message and stack", async () => {
    const reply = makeReply()
    const { req } = makeReq()
    const err = new Error("relation jobs does not exist")
    sendInternalError(reply as unknown as FastifyReply, req, err, "Failed to create job")

    await flushReports()
    expect(insertAppReport).toHaveBeenCalledTimes(1)
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.node).toBe("http-error-net")
    expect(report.kind).toBe("internal-error")
    expect(report.severity).toBe("error")
    expect(report.title).toBe("POST /v1/things — relation jobs does not exist")
    expect(report.userId).toBe("00000000-0000-4000-8000-000000000042")
    expect(report.payload).toMatchObject({
      method: "POST",
      route: "/v1/things",
      path: "/v1/things", // query string stripped
      via: "route-catch",
    })
    expect(String(report.payload?.stack)).toContain("relation jobs does not exist")
    // A real Error carries no code/details/hint — none may be invented.
    expect(report.payload).not.toHaveProperty("code")
    expect(report.payload).not.toHaveProperty("details")
    expect(report.payload).not.toHaveProperty("hint")
    // ...and the sentence the user actually saw rides along beside it.
    expect(report.payload).toMatchObject({ clientMessage: "Failed to create job" })
  })

  // A Supabase PostgrestError is a PLAIN OBJECT, not an Error (postgrest-js
  // only constructs the class on the throwOnError path). Gating the report's
  // message on `err instanceof Error` therefore dropped the only sentence that
  // explained the failure and filed our generic client sentence instead —
  // which is how `GET /v1/jobs/status — Failed to fetch job statuses` reached
  // /admin/app-reports with nothing to triage on.
  it("keeps a PostgrestError's message and diagnostics in the report (it is not an Error)", async () => {
    const reply = makeReply()
    const { req } = makeReq()
    const pgError = {
      code: "42703",
      details: "Perhaps you meant to reference the column \"jobs.error_message\".",
      hint: null,
      message: 'column jobs.error_msg does not exist',
    }
    sendInternalError(reply as unknown as FastifyReply, req, pgError, "Failed to fetch job statuses")

    // The wire is unchanged: the client still sees only the curated sentence.
    expect(reply.body).toEqual({ error: { code: "internal_error", message: "Failed to fetch job statuses" } })
    expect(JSON.stringify(reply.body)).not.toContain("error_msg")

    await flushReports()
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.title).toBe("POST /v1/things — column jobs.error_msg does not exist")
    expect(report.payload).toMatchObject({
      message: "column jobs.error_msg does not exist",
      code: "42703",
      details: pgError.details,
      clientMessage: "Failed to fetch job statuses",
      via: "route-catch",
    })
    // `hint: null` is omitted, not written as a null key; a plain object has no stack.
    expect(report.payload).not.toHaveProperty("hint")
    expect(report.payload).not.toHaveProperty("stack")
  })

  it("falls back to the client message when the thrown value has no usable message", async () => {
    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, { message: "   " }, "Failed to load executions")
    await flushReports()
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.title).toBe("POST /v1/things — Failed to load executions")
    expect(report.payload).toMatchObject({ message: "Failed to load executions" })
    expect(report.payload).not.toHaveProperty("clientMessage")
  })

  // Before the fix every database failure on one route reported under the SAME
  // client sentence, so the throttle collapsed unrelated outages into a single
  // row for five minutes. Distinct messages are now distinct incidents.
  it("no longer collapses two different database failures on one route into one report", async () => {
    const reply = makeReply()
    const { req } = makeReq()
    const fail = async (message: string, code: string) => {
      sendInternalError(reply as unknown as FastifyReply, req, { code, message, details: "", hint: null }, "Failed to fetch job statuses")
      await __flushHttpErrorTelemetry()
    }

    await fail("column jobs.error_msg does not exist", "42703")
    await fail("canceling statement due to statement timeout", "57014")
    expect(insertAppReport).toHaveBeenCalledTimes(2)

    // ...while a genuine repeat of the SAME failure is still throttled away.
    await fail("column jobs.error_msg does not exist", "42703")
    expect(insertAppReport).toHaveBeenCalledTimes(2)
  })

  it("registerErrorTelemetry keeps the message of a thrown non-Error too", async () => {
    const app = Fastify()
    registerErrorTelemetry(app)
    app.get("/throws-pg", async () => {
      // A route that lets a Supabase error propagate — Fastify hands the plain
      // object to onError exactly as thrown, `message` and all.
      throw { code: "PGRST301", message: "JWT expired", details: null, hint: null }
    })
    await app.ready()
    await app.inject({ method: "GET", url: "/throws-pg" })

    await flushReports()
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.title).toBe("GET /throws-pg — JWT expired")
    expect(report.payload).toMatchObject({ via: "uncaught", message: "JWT expired", code: "PGRST301" })
    await app.close()
  })

  // The report is filed WITHOUT being awaited by the response path — right in
  // production, and the reason a straggler used to be recorded against a later
  // test's Supabase mock (a phantom `.insert()` that showed up as a rare
  // "expected 4 calls, got 5" in generate-character.test.ts under full-suite
  // load). src/test/setup.ts drains this after every test; these two pin the
  // hook it drains with, so the barrier cannot quietly stop being one.
  it("does not await the report on the response path", async () => {
    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, new Error("async by design"))

    // Already replied, report not yet filed: that is the contract.
    expect(reply.statusCode).toBe(500)
    expect(insertAppReport).not.toHaveBeenCalled()

    await __flushHttpErrorTelemetry()
    expect(insertAppReport).toHaveBeenCalledTimes(1)
  })

  it("__flushHttpErrorTelemetry waits for a report still in flight", async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    vi.mocked(insertAppReport).mockImplementationOnce(async () => {
      await gate
      return true
    })

    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, new Error("slow report"))

    let settled = false
    const flushing = __flushHttpErrorTelemetry().then(() => {
      settled = true
    })

    // The write has started but cannot finish until the gate opens; the flush
    // must still be waiting. A flush that resolved here would be useless — it
    // is exactly the "one Promise.all over a snapshot" mistake.
    await vi.waitFor(() => expect(insertAppReport).toHaveBeenCalledTimes(1))
    expect(settled).toBe(false)

    release()
    await flushing
    expect(settled).toBe(true)
  })

  it("flushing with nothing in flight resolves immediately", async () => {
    await expect(__flushHttpErrorTelemetry()).resolves.toBeUndefined()
  })

  it("throttles repeats of the same (method, route, message) into one report", async () => {
    const reply = makeReply()
    const { req } = makeReq()
    sendInternalError(reply as unknown as FastifyReply, req, new Error("boom"))
    sendInternalError(reply as unknown as FastifyReply, req, new Error("boom"))
    await flushReports()
    expect(insertAppReport).toHaveBeenCalledTimes(1)

    sendInternalError(reply as unknown as FastifyReply, req, new Error("different failure"))
    await vi.waitFor(() => expect(insertAppReport).toHaveBeenCalledTimes(2))
  })

  it("reports and logs a request whose path carries a link token with that token redacted", async () => {
    // A link token's shape (payload.signature), built here so no key-shaped literal sits in the file.
    const token = ["eyJ1c2VyIjoxfQ", "c2lnbmF0dXJl"].join(".")
    const reply = makeReply()
    const { req, error } = makeReq()
    Object.assign(req, { url: `/v1/upload-page/${token}?x=1`, routeOptions: { url: "/v1/upload-page/:token" } })
    sendInternalError(reply as unknown as FastifyReply, req, new Error("storage write failed"), "Upload failed")
    await flushReports()
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.payload).toMatchObject({ route: "/v1/upload-page/:token", path: "/v1/upload-page/[redacted]" })
    expect(JSON.stringify(report)).not.toContain(token)
    expect(JSON.stringify(error.mock.calls)).not.toContain(token)

    // The sanitizer's own log line (a route that composed its internal_error 500 by hand).
    const app = Fastify()
    const logged: unknown[] = []
    registerInternalErrorSanitizer(app)
    app.addHook("onRequest", async (r) => {
      r.log.error = ((obj: unknown) => void logged.push(obj)) as typeof r.log.error
    })
    app.get("/v1/upload-page/:token", async (_req, r) => r.status(500).send({ error: { code: "internal_error", message: "raw detail" } }))
    await app.ready()
    await app.inject({ method: "GET", url: `/v1/upload-page/${token}` })
    expect(logged.length).toBeGreaterThan(0)
    expect(JSON.stringify(logged)).toContain("/v1/upload-page/[redacted]")
    expect(JSON.stringify(logged)).not.toContain(token)
    await app.close()
  })

  it("registerErrorTelemetry reports UNCAUGHT route throws without altering the response", async () => {
    const app = Fastify()
    registerErrorTelemetry(app)
    app.get("/explodes", async () => {
      throw new Error("undefined is not a function")
    })
    await app.ready()

    const res = await app.inject({ method: "GET", url: "/explodes" })
    expect(res.statusCode).toBe(500)
    // Fastify's default 500 body stays exactly as it was — telemetry observes only.
    expect(res.body).not.toContain("app_reports")

    await flushReports()
    expect(insertAppReport).toHaveBeenCalledTimes(1)
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.kind).toBe("internal-error")
    expect(report.payload).toMatchObject({ via: "uncaught", route: "/explodes", method: "GET" })
    expect(String(report.payload?.stack)).toContain("undefined is not a function")
    await app.close()
  })

  it("ignores 4xx errors (validation/auth are not server-error telemetry)", async () => {
    const app = Fastify()
    registerErrorTelemetry(app)
    app.get("/teapot", async () => {
      const err = new Error("short and stout") as Error & { statusCode: number }
      err.statusCode = 418
      throw err
    })
    await app.ready()

    const res = await app.inject({ method: "GET", url: "/teapot" })
    expect(res.statusCode).toBe(418)
    // Negative case: give the (would-be) async report a beat to land, then assert silence.
    await new Promise((resolve) => setImmediate(resolve))
    expect(insertAppReport).not.toHaveBeenCalled()
    await app.close()
  })

  it("the sanitizer net reports hand-composed internal_error 500s, but not marked (helper) replies twice", async () => {
    const app = Fastify()
    registerInternalErrorSanitizer(app)
    app.get("/leak", async (_req, reply) =>
      reply.status(500).send({ error: { code: "internal_error", message: 'column "x" does not exist' } }),
    )
    app.get("/helper", async (req, reply) =>
      sendInternalError(reply, req, new Error("raw db detail"), "Failed to create job"),
    )
    await app.ready()

    await app.inject({ method: "GET", url: "/leak" })
    await flushReports()
    expect(insertAppReport).toHaveBeenCalledTimes(1)
    expect(vi.mocked(insertAppReport).mock.calls[0][0].payload).toMatchObject({
      via: "sanitizer-net",
      message: 'column "x" does not exist',
    })

    await app.inject({ method: "GET", url: "/helper" })
    // exactly one MORE report — from sendInternalError, not a second from the net
    await vi.waitFor(() => expect(insertAppReport).toHaveBeenCalledTimes(2))
    expect(vi.mocked(insertAppReport).mock.calls[1][0].payload).toMatchObject({ via: "route-catch" })
    await app.close()
  })
})

describe("structured-failure telemetry (402 / 400 / 503) — observe-only", () => {
  async function buildTestApp() {
    const app = Fastify()
    app.addHook("preHandler", async (req) => {
      const header = req.headers["x-user-id"]
      if (typeof header === "string") (req as unknown as { userId?: string }).userId = header
    })
    registerInternalErrorSanitizer(app)
    app.post("/generate", async (req, reply) => {
      const mode = (req.body as { mode?: string })?.mode
      if (mode === "credits")
        return reply.status(402).send({
          error: { code: "insufficient_credits", message: "Insufficient credits" },
          required: 50,
          balance: 3,
        })
      if (mode === "validation")
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: "resolution: Invalid enum value",
            issues: [{ path: "resolution", message: "Invalid enum value" }],
          },
        })
      if (mode === "price")
        return reply.status(503).send({
          error: { code: "price_not_configured", message: "No price for kling-4:10s" },
        })
      if (mode === "forbidden") return reply.status(403).send({ error: { code: "forbidden", message: "nope" } })
      return reply.send({ ok: true })
    })
    await app.ready()
    return app
  }

  it("reports a 402 credit wall per user, body untouched", async () => {
    const app = await buildTestApp()
    const res = await app.inject({
      method: "POST", url: "/generate", payload: { mode: "credits" },
      headers: { "x-user-id": "user-a" },
    })
    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      error: { code: "insufficient_credits", message: "Insufficient credits" },
      required: 50,
      balance: 3,
    })
    await vi.waitFor(() => expect(insertAppReport).toHaveBeenCalledTimes(1))
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.kind).toBe("insufficient-credits")
    expect(report.severity).toBe("info")
    expect(report.userId).toBe("user-a")
    expect(report.payload).toMatchObject({ required: 50, balance: 3, route: "/generate" })

    // Same user again within the window → throttled. A DIFFERENT user → reported.
    await app.inject({ method: "POST", url: "/generate", payload: { mode: "credits" }, headers: { "x-user-id": "user-a" } })
    await app.inject({ method: "POST", url: "/generate", payload: { mode: "credits" }, headers: { "x-user-id": "user-b" } })
    await vi.waitFor(() => expect(insertAppReport).toHaveBeenCalledTimes(2))
    expect(vi.mocked(insertAppReport).mock.calls[1][0].userId).toBe("user-b")
    await app.close()
  })

  it("reports a 400 validation reject with its issues, body untouched", async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: "POST", url: "/generate", payload: { mode: "validation" } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.issues).toEqual([{ path: "resolution", message: "Invalid enum value" }])
    await vi.waitFor(() => expect(insertAppReport).toHaveBeenCalledTimes(1))
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.kind).toBe("validation-reject")
    expect(report.severity).toBe("warning")
    expect(report.title).toContain("invalid parameters: resolution: Invalid enum value")
    expect(report.payload).toMatchObject({ issues: [{ path: "resolution", message: "Invalid enum value" }] })
    await app.close()
  })

  it("reports a 503 price_not_configured as an error", async () => {
    const app = await buildTestApp()
    await app.inject({ method: "POST", url: "/generate", payload: { mode: "price" } })
    await vi.waitFor(() => expect(insertAppReport).toHaveBeenCalledTimes(1))
    const report = vi.mocked(insertAppReport).mock.calls[0][0]
    expect(report.kind).toBe("price-not-configured")
    expect(report.severity).toBe("error")
    expect(report.title).toContain("kling-4:10s")
    await app.close()
  })

  it("ignores other structured errors (403, 200)", async () => {
    const app = await buildTestApp()
    await app.inject({ method: "POST", url: "/generate", payload: { mode: "forbidden" } })
    await app.inject({ method: "POST", url: "/generate", payload: {} })
    await new Promise((resolve) => setImmediate(resolve))
    expect(insertAppReport).not.toHaveBeenCalled()
    await app.close()
  })
})

describe("client aborts (W0)", () => {
  function abortedReq() {
    const { req } = makeReq()
    ;(req as unknown as { raw: { destroyed: boolean } }).raw = { destroyed: true }
    return req
  }
  function liveReq() {
    const { req } = makeReq()
    ;(req as unknown as { raw: { destroyed: boolean } }).raw = { destroyed: false }
    return req
  }
  const premature = Object.assign(new Error("Premature close"), { code: "ERR_STREAM_PREMATURE_CLOSE" })
  const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })

  it("isClientAbort needs BOTH a destroyed request and an abort code", () => {
    expect(isClientAbort(abortedReq(), premature)).toBe(true)
    expect(isClientAbort(abortedReq(), reset)).toBe(true)
    expect(isClientAbort(liveReq(), reset)).toBe(false) // an outbound provider reset — a real 5xx
    expect(isClientAbort(abortedReq(), new Error("boom"))).toBe(false)
  })

  it("sendInternalError files no internal-error report for a client abort", async () => {
    const reply = makeReply()
    sendInternalError(reply as unknown as FastifyReply, abortedReq(), premature)
    await __flushHttpErrorTelemetry()
    expect(insertAppReport).not.toHaveBeenCalled()
    expect(reply.statusCode).toBe(500)
  })

  it("the onError hook files no report for a client abort but still does for a real throw", async () => {
    const app = Fastify()
    registerErrorTelemetry(app)
    app.get("/abort", async (req) => {
      ;(req.raw as { destroyed: boolean }).destroyed = true
      throw premature
    })
    app.get("/real", async () => {
      throw new Error("db exploded")
    })
    await app.ready()
    await app.inject({ method: "GET", url: "/abort" })
    await __flushHttpErrorTelemetry()
    expect(insertAppReport).not.toHaveBeenCalled()
    await app.inject({ method: "GET", url: "/real" })
    await __flushHttpErrorTelemetry()
    expect(insertAppReport).toHaveBeenCalledTimes(1)
    await app.close()
  })
})

describe("image-proxy 400s are not validation-reject reports (W0)", () => {
  it("skips /v1/image-proxy, still reports other routes", async () => {
    const app = Fastify()
    registerInternalErrorSanitizer(app)
    const reject = async (_req: unknown, reply: { status: (c: number) => { send: (b: unknown) => unknown } }) =>
      reply.status(400).send({ error: { code: "validation_error", message: "Missing or invalid 'url' query parameter" } })
    app.get("/v1/image-proxy", reject as never)
    app.get("/v1/other", reject as never)
    await app.ready()
    await app.inject({ method: "GET", url: "/v1/image-proxy" })
    await __flushHttpErrorTelemetry()
    expect(insertAppReport).not.toHaveBeenCalled()
    await app.inject({ method: "GET", url: "/v1/other" })
    await __flushHttpErrorTelemetry()
    expect(insertAppReport).toHaveBeenCalledTimes(1)
    await app.close()
  })
})

describe("site-step 400s are not validation-reject reports", () => {
  it("skips POST /v1/site/step: outside pages can post anything to it", async () => {
    const app = Fastify()
    registerInternalErrorSanitizer(app)
    app.post("/v1/site/step", (async (_req: unknown, reply: { status: (c: number) => { send: (b: unknown) => unknown } }) =>
      reply.status(400).send({ error: { code: "validation_error", message: "Not a site step" } })) as never)
    await app.ready()
    await app.inject({ method: "POST", url: "/v1/site/step", payload: "junk", headers: { "content-type": "text/plain" } })
    await __flushHttpErrorTelemetry()
    expect(insertAppReport).not.toHaveBeenCalled()
    await app.close()
  })
})

it("returns the retained video deletion refusal without turning it into a 500", () => {
  const reply = makeReply()
  const req = { log: { error: vi.fn() } } as unknown as FastifyRequest
  sendInternalError(reply as unknown as FastifyReply, req, new RetainedVideoInUseError())
  expect(reply.statusCode).toBe(409)
  expect(reply.body).toMatchObject({ error: { code: "retained_video_in_use" } })
})
