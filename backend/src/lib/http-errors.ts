import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { jobBlockOf, jobBlockedBody } from "./job-policy.js"
import { isGenerationSessionNotFound } from "./generation-session-error.js"
import { CLIENT_ORIGIN_RULE, isInvalidClientOrigin } from "./client-origin-error.js"
import { RetainedImageInUseError, RetainedVideoInUseError } from "./retained-image-errors.js"
import { UploadBlockedError, uploadBlockedBody } from "./upload-policy.js"
import { firstRemakeRunRefusal } from "./first-remake-run-refusal.js"
import { providerDetailsHidden } from "./provider-details.js"
import { failureTextShown } from "./failure-text-shown.js"
import { sanitizeLogUrl } from "./log-redaction.js"

/** The single generic string every unmarked `internal_error` 500 collapses to. */
const GENERIC_INTERNAL_MESSAGE = "Internal server error"

/**
 * Server-error telemetry: every 5xx the API produces — an uncaught route throw,
 * a `sendInternalError` call, or a body the sanitizer net had to genericize —
 * also drops a `kind: "internal-error"` row into `app_reports`, so real user-
 * facing failures surface in /admin/app-reports instead of living only in
 * container logs. Best-effort by contract (insertAppReport swallows failures)
 * and throttled per (method, route, message) so an error storm on one endpoint
 * produces one report per window, not thousands of rows.
 */
const ERROR_REPORT_THROTTLE_MS = 5 * 60_000
const recentErrorReports = new Map<string, number>()

/**
 * In-flight telemetry writes.
 *
 * The `app_reports` insert below is deliberately NOT awaited by the response
 * path — best-effort telemetry must never add latency to, or fail, the reply
 * it observes. That is right in production and a hazard in tests: the write
 * lands after the request has been answered, so under a slow enough run it
 * executes while a LATER test is in control of the shared Supabase mock, and
 * that test sees one extra `.insert()` it never made. It surfaced as a rare
 * "expected 4 calls, got 5" in generate-character.test.ts, only ever under
 * full-suite load, and it can reach any route test that both triggers a 500
 * and counts DB calls.
 *
 * Tracking the promise costs nothing at runtime and makes the write
 * awaitable, so a test boundary can be a real barrier.
 */
const inFlightReports = new Set<Promise<unknown>>()

function trackReport(p: Promise<unknown>): void {
  inFlightReports.add(p)
  void p.finally(() => inFlightReports.delete(p))
}

/**
 * Test hook — settle every best-effort telemetry write started so far.
 *
 * Loops because a write can start another turn of the microtask queue (the
 * lazy `import()` resolves, THEN the insert begins), so one `Promise.all` over
 * a snapshot is not enough.
 */
export async function __flushHttpErrorTelemetry(): Promise<void> {
  while (inFlightReports.size > 0) {
    await Promise.allSettled([...inFlightReports])
  }
}

/** Test hook — clears the in-process throttle window. */
export function __resetHttpErrorTelemetry(): void {
  recentErrorReports.clear()
}

function shouldReportErrorKey(key: string): boolean {
  const now = Date.now()
  const last = recentErrorReports.get(key)
  if (last !== undefined && now - last < ERROR_REPORT_THROTTLE_MS) return false
  recentErrorReports.set(key, now)
  if (recentErrorReports.size > 500) {
    for (const [k, ts] of recentErrorReports) {
      if (now - ts >= ERROR_REPORT_THROTTLE_MS) recentErrorReports.delete(k)
    }
  }
  return true
}

/** The request's path as a report or a log line may carry it: a token in it redacted, as the request log redacts it. */
export function loggablePath(url: string | undefined): string {
  return sanitizeLogUrl((url ?? "").split("?")[0])
}

/** The request's address as a log line may carry it (tokens in its path and query redacted). */
function loggableUrl(url: string | undefined): string | undefined {
  return url === undefined ? url : sanitizeLogUrl(url)
}

export function requestContext(req: FastifyRequest): { route: string; path: string; userId: string | null } {
  const path = loggablePath(req.url)
  return {
    path,
    route: req.routeOptions?.url ?? path,
    userId: (req as { userId?: string }).userId ?? null,
  }
}

/** Node stream / socket error codes a client can cause by going away
 *  mid-request (tab closed during an upload, connection dropped). */
const CLIENT_ABORT_CODES = new Set(["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET", "ECONNABORTED"])

/**
 * True when the error is the CLIENT's disconnect, not ours. Both conditions
 * are required: the request socket must be gone (`req.raw.destroyed` — the
 * documented replacement for the deprecated `req.raw.aborted`, DEP0156) AND
 * the error must carry an abort code. Either alone misfires: an ECONNRESET
 * from an OUTBOUND provider fetch inside a handler is a genuine 5xx and must
 * keep filing a report (W0, 2026-09-01: 8 "Premature close" rows on
 * /v1/upload were filed as internal errors).
 */
export function isClientAbort(req: FastifyRequest, err: unknown): boolean {
  const destroyed = (req.raw as { destroyed?: boolean } | undefined)?.destroyed === true
  const code = (err as { code?: unknown } | null)?.code
  return destroyed && typeof code === "string" && CLIENT_ABORT_CODES.has(code)
}

/** Unauthenticated, bot-shaped 400s that carry no product signal. The skip is
 *  ROUTE-WIDE, so it also drops image-proxy's SSRF "URL resolves to a blocked
 *  address" 400 — which `routes/image-proxy.ts` still `req.log.warn`s.
 *  `/v1/site/step` is a public, fire-and-forget counter any page on the web can
 *  post junk to: its 400 says only that a body was not a step. */
const STRUCTURED_FAILURE_ROUTE_SKIP = new Set(["/v1/image-proxy", "/v1/site/step"])

/** Throttle-checked, fail-safe report of one HTTP incident into `app_reports`. */
function fileHttpReport(
  req: FastifyRequest,
  opts: {
    kind: string
    severity: "info" | "warning" | "error"
    title: string
    throttleKey: string
    payload: Record<string, unknown>
  },
): void {
  try {
    if (!shouldReportErrorKey(`${opts.kind} ${opts.throttleKey}`)) return
    const { route, path, userId } = requestContext(req)
    // Lazy import: app-reports pulls in the Supabase client at module load, and
    // http-errors is imported by app.ts + nearly every route — keep this module
    // dependency-free so importing it never requires a configured environment.
    trackReport(
      import("./app-reports.js")
      .then(({ insertAppReport }) =>
        insertAppReport({
          node: "http-error-net",
          kind: opts.kind,
          severity: opts.severity,
          title: opts.title,
          payload: {
            method: req.method,
            route,
            path,
            ...(typeof req.headers?.origin === "string" ? { origin: req.headers.origin } : {}),
            ...opts.payload,
          },
          userId,
        }),
      )
        .catch(() => {}),
    )
  } catch {
    // Telemetry must never break the response path it observes.
  }
}

/**
 * The message a thrown value carries, whatever its prototype.
 *
 * A Supabase `PostgrestError` is NOT an `Error`: in the non-throwing
 * `{ data, error }` lane postgrest-js hands back the parsed response body as a
 * plain object, so `err instanceof Error` is false and an `err.message` read
 * gated on that check silently drops the only sentence that explains the
 * failure. That is how `GET /v1/jobs/status — Failed to fetch job statuses`
 * reached /admin/app-reports carrying our generic client sentence and nothing
 * else — untriageable. Read `message` STRUCTURALLY instead (which also covers
 * every real `Error`, a thrown string, and any future error-like value), and
 * treat a blank one as absent so the caller's fallback still applies.
 *
 * Report-side only: what the client is sent is still the curated
 * `clientMessage`, never this.
 */
export function errorMessageOf(err: unknown): string | undefined {
  const raw =
    typeof err === "string"
      ? err
      : err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : undefined
  const trimmed = raw?.trim()
  return trimmed ? trimmed : undefined
}

/** Per-field cap for the diagnostics below — `details` can quote row values. */
const ERROR_DETAIL_MAX = 500

/**
 * The structured diagnostics an error carries NEXT to its message: `code` /
 * `details` / `hint` on a PostgrestError, `code` on a Node system error. Those
 * are what turn "column does not exist" into a fixable report, so they ride
 * along in the payload — again report-side only, never on the wire. Absent and
 * non-scalar values are omitted rather than written as nulls (PGRST116 ships
 * `hint: null`; the raw-body shape `{ message }` has none of the three).
 */
function errorDetailOf(err: unknown): Record<string, string> {
  if (!err || typeof err !== "object") return {}
  const out: Record<string, string> = {}
  for (const key of ["code", "details", "hint"] as const) {
    const value = (err as Record<string, unknown>)[key]
    if (typeof value === "number" && Number.isFinite(value)) out[key] = String(value)
    else if (typeof value === "string" && value.trim()) out[key] = value.slice(0, ERROR_DETAIL_MAX)
  }
  return out
}

function reportServerError(
  req: FastifyRequest,
  message: string,
  via: "route-catch" | "uncaught" | "sanitizer-net",
  err?: unknown,
  clientMessage?: string,
): void {
  try {
    if (isClientAbort(req, err)) return
    const { route } = requestContext(req)
    fileHttpReport(req, {
      kind: "internal-error",
      severity: "error",
      title: `${req.method} ${route} — ${message}`,
      throttleKey: `${req.method} ${route} :: ${message.slice(0, 160)}`,
      payload: {
        message,
        via,
        // The sentence the USER actually saw, when it differs from the one we
        // are reporting — the only link between an admin row and a user report.
        ...(clientMessage && clientMessage !== message ? { clientMessage } : {}),
        ...errorDetailOf(err),
        ...(err instanceof Error && err.stack ? { stack: err.stack.slice(0, 2000) } : {}),
      },
    })
  } catch {
    // see fileHttpReport
  }
}

/**
 * Replies produced by `sendInternalError` are recorded here so the `onSend`
 * net below leaves their message untouched. We key on the reply OBJECT (not the
 * message text) because a raw DB leak and an intentional friendly message are
 * both just non-generic strings — intent is the only reliable signal, and this
 * is how a route declares "this message is safe, and I already logged the
 * error". A WeakSet means dead replies are GC'd with no bookkeeping.
 */
const sanitizedReplies = new WeakSet<object>()

/**
 * Send a sanitized HTTP 500 without leaking internal detail to the client.
 *
 * The real error (raw DB/provider messages, stack) is logged server-side via
 * `req.log` and is NEVER placed in the response body. Clients only ever see the
 * stable machine-readable `internal_error` code plus a safe, generic message.
 *
 * Behaviour-neutral for consumers: the SDK (`throwFromResponse`), CLI, frontend
 * (`throwApiError`) and studio all dispatch on `error.code` / HTTP status, never
 * on the message text — so swapping a raw message for a curated one changes only
 * display strings, not control flow.
 *
 * Pairs with `registerInternalErrorSanitizer`: this marks the reply so the net
 * preserves the caller's `clientMessage`; any `internal_error` 500 that does NOT
 * go through here is genericized by the net as a backstop.
 */
/** SQLSTATE 55000 raised by the legal hold's row triggers (migration 582), as PostgREST or a thrown error carries it. */
function isLegalHoldRefusal(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  const { code, message } = err as { code?: unknown; message?: unknown }
  return code === "55000" && typeof message === "string" && /held as evidence/i.test(message)
}

/**
 * A refusal a plugin toolkit member already shaped to be sent: a
 * `PluginHttpError` (`lib/private-plugins/types.ts`), whose status and body
 * are, by construction, what this function answers for its cause. Recognised
 * by name and shape rather than imported, so the plugin contract stays out of
 * the module graph of every route that imports this file. Only a 4xx with a
 * coded body qualifies: nothing here can turn into a server error's answer.
 */
function toolkitRefusalOf(err: unknown): ClientRefusal | null {
  if (!(err instanceof Error) || err.name !== "PluginHttpError") return null
  const { statusCode, body } = err as Error & { statusCode?: unknown; body?: { error?: { code?: unknown; message?: unknown } } }
  if (typeof statusCode !== "number" || statusCode < 400 || statusCode > 499) return null
  if (typeof body?.error?.code !== "string" || typeof body.error.message !== "string") return null
  return { statusCode, body: body as { error: { code: string; message: string } } }
}

/** A refusal shaped to be sent as itself: its own 4xx and the `{ error: { code, message } }` envelope. */
interface ClientRefusal {
  statusCode: number
  body: { error: { code: string; message: string } }
}

/**
 * The voice lock's own coded refusal: `VoiceNotAvailableError`
 * (`lib/voice-policy.ts`), which the lanes with no reply to send throw. A 400
 * `voice_not_available` with its own sentence, the answer a route gives for
 * the same voice. Recognised by name and shape, like a toolkit refusal:
 * voice-policy reads the surface profile, and this module stays free of
 * imports that need a configured environment.
 */
function voiceLockRefusalOf(err: unknown): ClientRefusal | null {
  if (!(err instanceof Error) || err.name !== "VoiceNotAvailableError") return null
  const code = (err as { code?: unknown }).code
  if (code !== "voice_not_available" || err.message.length === 0) return null
  return { statusCode: 400, body: { error: { code, message: err.message } } }
}

/**
 * A Generate Video Pro or Edit Video Pro run its own price refuses
 * (`VideoProRunRefusedError`, `lib/generate-video-pro-run.ts`): a model the node
 * does not offer, segments its model cannot render, a length that is no number.
 * The request is what is wrong, so it is a 400 with the sentence that says how.
 * Recognised by name, as the voice lock's is.
 */
function videoProRefusalOf(err: unknown): ClientRefusal | null {
  if (!(err instanceof Error) || err.name !== "VideoProRunRefusedError" || err.message.length === 0) return null
  return { statusCode: 400, body: { error: { code: "validation_error", message: err.message } } }
}

/** A refusal that answers as itself wherever it surfaces: a toolkit member's, the voice lock's, or a Pro video price's. */
function clientRefusalOf(err: unknown): ClientRefusal | null {
  return toolkitRefusalOf(err) ?? voiceLockRefusalOf(err) ?? videoProRefusalOf(err)
}

export function sendInternalError(
  reply: FastifyReply,
  req: FastifyRequest,
  err: unknown,
  clientMessage = GENERIC_INTERNAL_MESSAGE,
  /**
   * Safe, caller-built fields added to the 500's `error` object beside
   * `code` and `message` (the job ids a batch did start, say). Never derived
   * from `err`; used only on the 500 itself, not on a refusal answered above.
   */
  details?: Readonly<Record<string, unknown>>,
): FastifyReply {
  // A plugin route that catches a toolkit refusal (a job-policy block, a
  // session or origin the request may not use, a voice the lock refuses) and
  // hands it here gets the refusal it carries, exactly as if it had sent
  // `err.body` itself — a client outcome, logged at info, never a 500. The
  // voice lock's own error answers the same way.
  const refusal = clientRefusalOf(err)
  if (refusal) {
    req.log.info({ code: refusal.body.error.code }, "request refused")
    return reply.status(refusal.statusCode).send(refusal.body)
  }
  // This exact server-defined database refusal is a conflict, not a 500.
  // Never forward arbitrary database messages through this exception.
  if (err && typeof err === "object" && "code" in err && err.code === "PT409"
    && "message" in err && err.message === "production_capability_required") {
    return reply.status(409).send({ error: { code: "production_capability_required",
      message: "Use a compatible Studio editor or production API to edit this linked production." } })
  }
  // A job-policy BLOCK is a CLIENT outcome, not a server error: 422 with the
  // policy's own user-safe reason, the same shape and status the upload lanes
  // use. It is caught HERE rather than at the ~103 insert call sites so every
  // existing `if (error) return sendInternalError(...)` and every
  // `catch (err) { return sendInternalError(...) }` gets it for free — and so a
  // route added tomorrow cannot forget it. Deliberately the FIRST branch: the
  // error must not be reported as a server failure or logged at error level.
  // (The 500-sanitizer net only rewrites `internal_error` 500 bodies, so this
  // 422 passes through it untouched.)
  // A running first Remake run (or what holds it) the database refused to
  // trash or delete: 409 with its own code, never the database's text.
  const firstRemake = firstRemakeRunRefusal(err)
  if (firstRemake) return reply.status(firstRemake.statusCode).send(firstRemake.body)
  if (err instanceof RetainedImageInUseError || err instanceof RetainedVideoInUseError) {
    return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message } })
  }
  if (err instanceof UploadBlockedError) return reply.status(400).send(uploadBlockedBody(err.decision))
  // A `sessionId` the caller may not use, refused by the job funnel before any
  // row or reservation exists: 404 on every generation route, for free.
  if (isGenerationSessionNotFound(err)) {
    return reply.status(404).send({ error: { code: "not_found", message: err.message } })
  }
  // An `origin` that is not a client app's slug, refused by the same funnel at
  // the same point: 400 in the shape a route's own Zod refusal has.
  if (isInvalidClientOrigin(err)) {
    return reply.status(400).send({
      error: { code: "validation_error", message: err.message, issues: [{ path: "origin", message: CLIENT_ORIGIN_RULE }] },
    })
  }
  const blocked = jobBlockOf(err)
  if (blocked) {
    req.log.info({ policyId: blocked.policyId }, "job blocked by policy")
    return reply.status(422).send(jobBlockedBody({ userMessage: blocked.message }))
  }
  // The legal hold's own refusal (migration 582, SQLSTATE 55000 from the
  // row triggers): a delete that reached the row of a held file or job. A
  // conflict with one sentence, the same one the library's delete answers.
  if (isLegalHoldRefusal(err)) {
    req.log.info("delete refused: the row is held as evidence")
    return reply.status(409).send({ error: { code: "content_held", message: "This file cannot be deleted right now." } })
  }
  req.log.error({ err }, clientMessage)
  reportServerError(req, errorMessageOf(err) ?? clientMessage, "route-catch", err, clientMessage)
  sanitizedReplies.add(reply)
  return reply.status(500).send({
    error: { ...details, code: "internal_error", message: clientMessage },
  })
}

/**
 * Error telemetry for UNCAUGHT route errors: Fastify's default error handler
 * turns a thrown error into a 500 without passing through `sendInternalError`
 * or matching the sanitizer net's body shape, so without this hook those
 * failures never reach `app_reports`. `onError` observes the error (with its
 * stack) and cannot modify the reply, so response behavior is untouched.
 * Register alongside `registerInternalErrorSanitizer` in app.ts.
 */
export function registerErrorTelemetry(app: FastifyInstance): void {
  app.addHook("onError", async (req, _reply, error) => {
    // A refusal is answered as its own 4xx (registerRefusalErrorHandler): a
    // client outcome, even when the error carries no status of its own.
    if (clientRefusalOf(error)) return
    if (jobBlockOf(error)) return
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status < 500) return // 4xx = client errors (validation, auth) — not telemetry
    reportServerError(req, errorMessageOf(error) ?? "Unknown error", "uncaught", error)
  })
}

/**
 * The root error handler, for a refusal that ESCAPES a route handler: a plugin
 * route that lets `tk.voices.assertAllowed`'s (or any toolkit member's)
 * `PluginHttpError` propagate instead of sending it, or the voice lock's own
 * `VoiceNotAvailableError`. It is answered as the refusal it carries — its own
 * 4xx, `{ error: { code, message } }` — exactly as `sendInternalError` answers
 * it. Fastify's default handler would send `{ statusCode, error: "Bad Request",
 * message }` instead, which drops the code: the SDK then reads it as
 * `internal_error`, and a client cannot tell a locked voice from a failure.
 *
 * Every other error is re-thrown, which hands it to Fastify's own default
 * handler (this one's parent), so it answers byte for byte as it always has;
 * the `onError` hooks do not run a second time. The handler is async on
 * purpose: Fastify sends a REJECTED handler's value down the error path
 * whatever it is, while a value thrown synchronously that is not an `Error`
 * (a thrown string) would be sent as a 200 body. Register it before any
 * route: a route keeps the error handler its context had when it registered.
 */
export function registerRefusalErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler(async (error, req, reply) => {
    const refusal = clientRefusalOf(error)
    if (refusal) {
      req.log.info({ code: refusal.body.error.code }, "request refused")
      void reply.status(refusal.statusCode).send(refusal.body)
      return
    }
    // A policy block that escapes a route (a prompt the content guard refused,
    // thrown from the prompt funnel, which most routes do not catch around):
    // the same 422 `job_blocked` body as a block a route answers itself.
    const blocked = jobBlockOf(error)
    if (blocked) {
      req.log.info({ policyId: blocked.policyId }, "job blocked by policy")
      void reply.status(422).send(jobBlockedBody({ userMessage: blocked.message }))
      return
    }
    throw error
  })
}

/** Statuses the onSend net inspects. 500 for the sanitize+report flow; the
 *  rest are observe-only product-failure telemetry (never rewritten). */
const TELEMETRY_STATUSES = new Set([400, 402, 500, 503])

/**
 * The structured-failure telemetry for an error answer that does not pass
 * through `onSend` (a route that writes its answer itself, as the upload
 * lanes' bounded refusals do — lib/upload-refusal.ts): the same recording the
 * `onSend` net makes, for the same statuses. A 500 is not observed here: it is
 * reported where it is made.
 */
export function observeStructuredFailure(req: FastifyRequest, statusCode: number, body: unknown): void {
  if (statusCode === 500 || !TELEMETRY_STATUSES.has(statusCode)) return
  if (!body || typeof body !== "object") return
  reportStructuredFailure(req, statusCode, body as Parameters<typeof reportStructuredFailure>[2])
}

/** Observe-only telemetry for structured client-visible failures: credit
 *  walls, parameter rejects that never reach a provider, and missing-price
 *  misconfig. Reports into `app_reports`, response bytes untouched. */
function reportStructuredFailure(
  req: FastifyRequest,
  statusCode: number,
  body: { error?: { code?: string; message?: string; issues?: unknown }; required?: unknown; balance?: unknown },
): void {
  const code = body.error?.code
  const message = body.error?.message ?? ""
  const { route, userId } = requestContext(req)

  if (statusCode === 402 && code === "insufficient_credits") {
    // Keyed per user: the interesting fact is WHO keeps hitting the wall.
    fileHttpReport(req, {
      kind: "insufficient-credits",
      severity: "info",
      title: `Insufficient credits: ${req.method} ${route}`,
      throttleKey: `${req.method} ${route} :: ${userId ?? "anon"}`,
      payload: { message, required: body.required ?? null, balance: body.balance ?? null },
    })
  } else if (statusCode === 400 && code === "validation_error" && !STRUCTURED_FAILURE_ROUTE_SKIP.has(route)) {
    // Wrong parameters that never reach the provider — from our own UI these
    // are OUR bugs (the recurring stale-enum / Zod-reject class).
    fileHttpReport(req, {
      kind: "validation-reject",
      severity: "warning",
      title: `${req.method} ${route} — invalid parameters: ${message.slice(0, 200)}`,
      throttleKey: `${req.method} ${route} :: ${message.slice(0, 160)}`,
      payload: { message, issues: body.error?.issues ?? null },
    })
  } else if (statusCode === 503 && code === "price_not_configured") {
    // Hard-fail pricing policy tripped — ops-critical config gap.
    fileHttpReport(req, {
      kind: "price-not-configured",
      severity: "error",
      title: `Price not configured: ${req.method} ${route} — ${message.slice(0, 200)}`,
      throttleKey: `${req.method} ${route} :: ${message.slice(0, 160)}`,
      payload: { message },
    })
  }
}

/**
 * Global backstop: an `onSend` hook that rewrites the body of ANY `internal_error`
 * 500 response to the generic message (logging the original server-side first),
 * UNLESS the reply was produced by `sendInternalError` (which already curated +
 * logged it). This guarantees no route — present or future — can leak a raw error
 * message in an `internal_error` body just by forgetting the helper.
 *
 * Rewriting is deliberately narrow: only `statusCode === 500` bodies shaped
 * `{ error: { code: "internal_error", ... } }` are ever modified. The same hook
 * ALSO observes (never rewrites) 402 insufficient_credits, 400 validation_error
 * and 503 price_not_configured bodies for `app_reports` telemetry — see
 * `reportStructuredFailure`. Every other structured error (403 `forbidden`,
 * 409 `name_taken`, …) passes straight through untouched. SSE responses write
 * to `reply.raw` and bypass `onSend` entirely, so streams are unaffected.
 *
 * Then, on a deployment that hides its provider details, every error body
 * leaves without provider names (`errorBodyWithoutProviderNames`).
 */
export function registerInternalErrorSanitizer(app: FastifyInstance): void {
  app.addHook("onSend", async (req, reply, payload) =>
    errorBodyWithoutProviderNames(reply, sanitizeInternalErrorBody(req, reply, payload)),
  )
}

/** The 500 sanitize and the structured-failure telemetry (see `registerInternalErrorSanitizer`). */
function sanitizeInternalErrorBody(req: FastifyRequest, reply: FastifyReply, payload: unknown): unknown {
  if (!TELEMETRY_STATUSES.has(reply.statusCode)) return payload
  if (typeof payload !== "string") return payload

  let body: { error?: { code?: string; message?: string; issues?: unknown }; required?: unknown; balance?: unknown }
  try {
    body = JSON.parse(payload)
  } catch {
    return payload // not JSON — leave as-is
  }
  if (!body || typeof body !== "object") return payload

  if (reply.statusCode !== 500) {
    observeStructuredFailure(req, reply.statusCode, body)
    return payload
  }

  if (sanitizedReplies.has(reply)) return payload
  if (body.error?.code !== "internal_error") return payload

  const raw = body.error.message
  if (raw && raw !== GENERIC_INTERNAL_MESSAGE) {
    // Keep full diagnostics in the logs; strip them from the wire.
    req.log.error({ rawMessage: raw, path: loggableUrl(req.url) }, "sanitized internal_error response body")
  }
  // Marked replies were already reported at the sendInternalError site; this
  // covers routes that composed an internal_error 500 by hand. No throwable
  // reaches here, so `isClientAbort` can never match on this path — a
  // hand-composed internal_error 500 during a client abort is still reported
  // (the 8 observed abort rows arrived via "uncaught", which IS covered).
  reportServerError(req, raw ?? GENERIC_INTERNAL_MESSAGE, "sanitizer-net")
  body.error.message = GENERIC_INTERNAL_MESSAGE

  const out = JSON.stringify(body)
  // onSend does not recompute content-length after a payload change — set it
  // explicitly or the shorter body is sent under a stale (larger) length.
  reply.header("content-length", Buffer.byteLength(out))
  return out
}

/**
 * On a deployment that hides its provider details (lib/provider-details.ts),
 * a JSON body answered with any status outside 2xx names no provider: every
 * sentence it carries (lib/failure-text-shown.ts: a string `error`, the
 * message and details of an `error` object and of its `issues`, and the
 * top-level message of Fastify's own error shape) reads "the provider" where
 * a forwarded provider failure named one. Codes, ids and every other field
 * are kept. Runs after the 500 sanitize, so a body it genericized stays
 * generic.
 *
 * Off, the payload leaves as it came: never parsed, never re-serialized. A
 * body that names no provider (or is not a JSON object) leaves as it came too.
 */
function errorBodyWithoutProviderNames(reply: FastifyReply, payload: unknown): unknown {
  if (reply.statusCode >= 200 && reply.statusCode < 300) return payload
  if (typeof payload !== "string" || !providerDetailsHidden()) return payload
  let body: unknown
  try {
    body = JSON.parse(payload)
  } catch {
    return payload
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return payload
  const shown = failureTextShown(body as Record<string, unknown>)
  if (shown === body) return payload
  const out = JSON.stringify(shown)
  // The rewritten body has its own length (see sanitizeInternalErrorBody).
  reply.header("content-length", Buffer.byteLength(out))
  return out
}
