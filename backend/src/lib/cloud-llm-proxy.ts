/**
 * Forward a stateless LLM route to the connected cloud.
 *
 * The LLM lane never reaches the capability router — every feature calls
 * `llm-client` directly — and most of these routes answer synchronously rather
 * than creating a job, so neither the provider registry nor the job-replay
 * path can rescue them. What CAN: the cloud runs the same code, so the same
 * request body against the same route path returns the same response. The
 * instance forwards it and passes the answer straight back.
 *
 * Only for routes that are a pure function of their body. Entity routes
 * (`/v1/characters/:id/llm-caption` and friends) read and write rows in THIS
 * database — the id means nothing on the cloud — so they are deliberately not
 * proxied; see the note at the bottom of this file.
 *
 * "Same body" has one carve-out, and "same response" one addition — both
 * because a job lives in exactly one database:
 *
 * - The body may name rows of THIS instance: `workflowId` (the orchestrator
 *   attributes a node's job to its workflow), `nodeId`, `userId`. Forwarded
 *   verbatim, the cloud's own `insertJob(... workflow_id ...)` hits a foreign
 *   key for a workflow it has never seen and the whole call dies as a 500 —
 *   how Choose Best inside a workflow failed on a connected install
 *   (2026-08-16), while the very same node run standalone worked. Those keys
 *   are stripped before forwarding and kept here, on the mirror row below.
 * - The cloud answers with ITS `jobId`. Everything downstream — the
 *   orchestrator's `pollJobToCompletion`, `GET /v1/jobs/:id`, the SDK, the
 *   execution history — resolves a jobId in THIS database, so a foreign id
 *   surfaces as "Job … not found". The proxy therefore mirrors the finished
 *   cloud job as a local `completed` row (same model as the vendor-direct
 *   relay in workers/handlers/cloud-video-relay.ts: `viaNodaroCloud: true`)
 *   and rewrites the response's `jobId` to it. The row's `output_data` IS the
 *   cloud response, so `buildNodeOutputFromJobData` reads the poll path and
 *   the sync path identically.
 */

import type { FastifyReply, FastifyRequest } from "fastify"
import { localLlmKeySet } from "./llm/anthropic-availability.js"
import { getNodaroCredential, getNodaroProviderPrefs, nodaroCloudBase } from "./nodaro-connect.js"
import { ensureCloudReachableMediaUrl, NodaroCloudError } from "../providers/nodaro/client.js"
import { URL_FIELD } from "./media-portability.js"
import { insertSyncJob } from "./insert-job.js"
import { extractForcePrivate, extractNodeId, extractWorkflowId } from "./request-helpers.js"
import { completedJobColumns } from "./job-status.js"
import { providerDetailsHidden } from "./provider-details.js"
import { withoutProviderNames } from "./provider-names.js"
import { failureTextShown } from "./failure-text-shown.js"
import { shownStreamFrame } from "./stream-event-shown.js"

/**
 * True when nothing local can serve an LLM call and the cloud can.
 *
 * The lane tries KIE, then Anthropic, then Gemini (see lib/llm-client.ts), so
 * an install holding ANY of the three keeps its own path untouched.
 */
export async function shouldProxyLlmToCloud(): Promise<boolean> {
  const prefs = await getNodaroProviderPrefs()
  // scope "exclusives": LLM calls behave as if the credential did not exist.
  if (prefs.scope === "exclusives") return false
  const hasLocalLane = localLlmKeySet()
  // precedence "nodaro": every LLM call goes through the connection, local
  // keys or not — the "ignore my other providers" choice.
  if (hasLocalLane && prefs.precedence !== "nodaro") return false
  // getNodaroCredential, not getNodaroConnection: the key lane (env/pasted
  // NODARO_API_KEY) must proxy too — same parity fix as the media re-host.
  const credential = await getNodaroCredential().catch(() => null)
  return credential !== null
}

/**
 * Body keys that name rows or identities of THIS instance. `workflowId` is a
 * foreign key into the local `workflows` table (the cloud's insert fails on
 * it), `nodeId` names a node inside that workflow, `userId` is the
 * orchestrator's identity channel — the cloud attributes to the connection.
 * Read by the same `request-helpers` accessors the routes use, so the two
 * cannot drift apart. `forcePrivate` is a preference, not an id — it travels.
 */
export const INSTANCE_LOCAL_BODY_KEYS = ["workflowId", "nodeId", "userId"] as const

/** The forwarded body: everything except the instance-local keys. */
export function stripInstanceLocalKeys(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body
  const rest = { ...(body as Record<string, unknown>) }
  for (const key of INSTANCE_LOCAL_BODY_KEYS) delete rest[key]
  return rest
}

// Field names whose values are media URLs — matched on the NAME so a prompt
// that happens to contain a link is never rewritten. One regex, shared with
// the workflow export/import walk (lib/media-portability.ts).

/**
 * Media in these bodies usually lives on THIS instance (a user upload), and
 * the cloud refuses private hosts by design — the same wall image-to-video
 * hit. Re-host URL-shaped fields before forwarding.
 */
async function rehostBodyMedia(body: unknown, depth = 0): Promise<unknown> {
  // Bodies here are plain JSON, but recurse with a cap rather than trusting
  // that forever. Nesting is real: scene-graph takes assets[].url, so a
  // top-level-only walk left local media in the payload for the cloud to
  // refuse.
  if (depth > 6) return body
  if (Array.isArray(body)) {
    return Promise.all(body.map((v) => rehostBodyMedia(v, depth + 1)))
  }
  if (!body || typeof body !== "object") return body
  const entries = await Promise.all(
    Object.entries(body as Record<string, unknown>).map(async ([key, value]) => {
      if (URL_FIELD.test(key)) {
        if (typeof value === "string") {
          return [key, await ensureCloudReachableMediaUrl(value)] as const
        }
        if (Array.isArray(value)) {
          return [
            key,
            await Promise.all(
              value.map((v) => (typeof v === "string" ? ensureCloudReachableMediaUrl(v) : v)),
            ),
          ] as const
        }
      }
      return [key, await rehostBodyMedia(value, depth + 1)] as const
    }),
  )
  return Object.fromEntries(entries)
}

/**
 * Route-owned adjustments around the forward. The proxy knows bodies and
 * answers only by shape; a route knows what its fields MEAN.
 *
 * `prepareBody` runs only when the call is actually forwarded, after the
 * instance-local keys are stripped and before the by-name media walk — the
 * place for media the walk cannot recognise (reduce's `inputs` are pictures
 * only when `strategyConfig.inputKind` says so; the cloud cannot fetch a
 * private host, so unrehosted they judge nothing). `mapAnswer` runs on a
 * finished 2xx JSON answer before it is mirrored and sent — e.g. to hand
 * back the caller's ORIGINAL url for the winner rather than the cloud copy.
 */
export interface CloudProxyHooks {
  prepareBody?: (body: unknown) => Promise<unknown> | unknown
  mapAnswer?: (answer: Record<string, unknown>) => Record<string, unknown>
  /**
   * Sent as the forwarded request's `Idempotency-Key`, so the cloud dedupes a
   * repeat (no second call, no second charge). The caller namespaces it by its
   * local user: every user of this install relays as the one connected
   * account, whose keys the cloud holds in one space.
   */
  idempotencyKey?: string
}

/**
 * A finished cloud job, mirrored as a local `completed` row so its id resolves
 * in THIS database. Returns the response body to send: the cloud's, with
 * `jobId` rewritten to the local row. When the row cannot be written the
 * answer still reaches the caller — minus the `jobId`, which would otherwise
 * point at nothing here (the orchestrator then takes its no-job path).
 * Anything that is not a 2xx JSON object carrying a string `jobId` passes
 * through untouched.
 */
async function mirrorCloudJob(
  req: FastifyRequest,
  res: Response,
  text: string,
  jobType: string,
  mapAnswer?: CloudProxyHooks["mapAnswer"],
): Promise<string> {
  if (!res.ok) return text
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return text
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return text
  const { jobId: cloudJobId, ...rawAnswer } = parsed as Record<string, unknown>
  if (typeof cloudJobId !== "string" || !cloudJobId) return text
  const answer = mapAnswer ? mapAnswer(rawAnswer) : rawAnswer

  const userId = req.userId
  const now = new Date().toISOString()
  const { data: job, error } = userId
    ? await insertSyncJob(req, {
        user_id: userId,
        // Local attribution — the very keys the cloud must not see.
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: extractForcePrivate(req.body) || undefined,
        status: "completed",
        ...completedJobColumns(),
        provider: "nodaro",
        started_at: now,
        completed_at: now,
        // Bounded on purpose: the cloud holds the real job (and the routes
        // themselves keep e.g. reduce's 1000 inputs out of input_data).
        input_data: { type: jobType, viaNodaroCloud: true, cloudJobId },
        output_data: { ...answer, viaNodaroCloud: true, cloudJobId },
        // Relay provenance, lane 3 (spec §8.2, migration 383). `relay_job_id`
        // costs nothing here — the far id is already in scope — and it is the
        // marker the delete paths read before touching bytes another instance
        // created. `relay_credits` is deliberately LEFT UNSET: this lane
        // mirrors the far end's ROUTE response body, which is
        // { jobId, generatedText } (routes/llm-chat.ts) and carries no
        // `credits`. Settlement covers it — a near end billing its own users
        // re-reads GET /v1/jobs/:relay_job_id for `credit_status` anyway, and
        // that read answers `credits` at the same time. An in-path GET would
        // tax the fastest lane for a number nobody reads at that moment.
        relay_job_id: cloudJobId,
      })
    : { data: null, error: { message: "no local user on the request" } }

  if (error || !job) {
    req.log.error({ err: error, cloudJobId, jobType }, "[cloud-llm-proxy] could not mirror the cloud job locally")
    return JSON.stringify({ ...answer, viaNodaroCloud: true, cloudJobId })
  }
  return JSON.stringify({ ...answer, jobId: job.id, viaNodaroCloud: true, cloudJobId })
}

/**
 * Forward this request to the cloud and mirror the response. Returns true when
 * it handled the request (the caller must then return immediately), false when
 * the caller should run its own local path.
 *
 * The cloud's status and body are passed through verbatim: a 402 for an empty
 * wallet, a 400 for a bad body and a 200 for the answer all reach the user
 * unchanged, so nothing has to be re-mapped or re-worded here. The one
 * rewrite is the `jobId` of a finished job (see `mirrorCloudJob`). (A failed
 * answer leaves through Fastify, so the error-body net every answer passes,
 * lib/http-errors.ts, reads it as it reads a local one.)
 *
 * `jobType` labels the mirrored row (`input_data.type`) the way the route's
 * own insert would — pass the same string the route gives
 * `buildJobInputData`. `hooks` are the route's own adjustments (see
 * `CloudProxyHooks`).
 */
export async function maybeProxyLlmRouteToCloud(
  req: FastifyRequest,
  reply: FastifyReply,
  cloudPath: string,
  jobType: string,
  hooks: CloudProxyHooks = {},
): Promise<boolean> {
  if (!(await shouldProxyLlmToCloud())) return false

  const credential = await getNodaroCredential()
  if (!credential) return false

  try {
    const stripped = stripInstanceLocalKeys(req.body)
    const prepared = hooks.prepareBody ? await hooks.prepareBody(stripped) : stripped
    const body = await rehostBodyMedia(prepared)
    // Stop the upstream call when the client goes away, exactly as the local
    // routes do — otherwise the cloud keeps generating, and billing, for an
    // answer nobody will read.
    const abort = new AbortController()
    req.raw.on("close", () => abort.abort())
    const res = await fetch(`${nodaroCloudBase()}${cloudPath}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credential.token}`,
        "Content-Type": "application/json",
        ...(hooks.idempotencyKey ? { "Idempotency-Key": hooks.idempotencyKey } : {}),
      },
      body: JSON.stringify(body ?? {}),
      signal: abort.signal,
    })
    const text = await mirrorCloudJob(req, res, await res.text(), jobType, hooks.mapAnswer)
    void reply
      .status(res.status)
      .header("content-type", res.headers.get("content-type") ?? "application/json")
      .send(text)
    return true
  } catch (err) {
    req.log.error({ err, cloudPath }, "[cloud-llm-proxy] forward failed")
    // Media that could not be handed to the cloud (too large, on a host this
    // install does not own, unreadable) is the user's to fix and the client
    // says exactly what — pass that sentence on instead of blaming the
    // connection.
    if (err instanceof NodaroCloudError) {
      void reply.status(502).send({ error: { code: "cloud_media_unavailable", message: err.message } })
      return true
    }
    void reply.status(502).send({
      error: {
        code: "cloud_unreachable",
        message: "Could not reach nodaro.ai to run this. Check the connection in Integrations.",
      },
    })
    return true
  }
}

/**
 * A failed answer's body from the cloud as this deployment sends it on: where
 * it hides its provider details, a JSON body's failure sentences
 * (lib/failure-text-shown.ts) and any other text without the provider's names;
 * the body as it came otherwise, or when nothing in it names one.
 */
export function relayedErrorBody(text: string): string {
  if (!providerDetailsHidden()) return text
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return withoutProviderNames(text)
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return text
  const shown = failureTextShown(body as Record<string, unknown>)
  return shown === body ? text : JSON.stringify(shown)
}

/** The most text a relayed frame may hold before it is passed on as it arrives (memory bound). */
const MAX_PENDING_FRAME_CHARS = 4_000_000

const FRAME_PREFIX = "data: "

/** A frame whose event the stream rule rewrites words of (lib/stream-event-shown.ts): its type, written first. */
const SHOWN_EVENT_FRAME = /^data: \{"type":"(progress|error|done|execution|metadata)"/

/** The keys whose text the rule rewrites (lib/failure-text-shown.ts): a sentence, or an object of them. */
const SENTENCE_KEY = /^(?:message|details?|error)$|(?:Message|_message|Details?|_details?|Error|_error)$/
const ISSUES_KEY = "issues"

/**
 * Where a JSON value sits, for the rule: the event itself (`progress-event`,
 * `failure-event`), an object whose keys follow the failure-text rule (`rule`),
 * a value under one of its sentence keys (`sentence`: a string is rewritten,
 * an object follows the rule), its `issues` (`issues`: objects that follow
 * it), a progress line (`message`), and everything the rule never reads (`skip`).
 */
type ValueRole = "skip" | "rule" | "sentence" | "issues" | "message" | "progress-event" | "failure-event"

interface Container {
  readonly array: boolean
  readonly role: ValueRole
  expectKey: boolean
}

function roleOfKey(container: ValueRole, key: string): ValueRole {
  if (container === "progress-event") return key === "message" ? "message" : "skip"
  if (container === "failure-event") return key === "data" ? "rule" : "skip"
  if (container === "rule") return key === ISSUES_KEY ? "issues" : SENTENCE_KEY.test(key) ? "sentence" : "skip"
  return "skip"
}

function objectRole(role: ValueRole): ValueRole {
  if (role === "sentence") return "rule"
  return role === "rule" || role === "progress-event" || role === "failure-event" ? role : "skip"
}

/** A held sentence (a JSON string's content, escapes included) without the provider's names; the same text when none changes. */
function heldSentenceShown(raw: string): string {
  let text: string
  try {
    text = JSON.parse(`"${raw}"`) as string
  } catch {
    // A sentence the stream cut short: its names replaced where they stand.
    return withoutProviderNames(raw)
  }
  const shown = withoutProviderNames(text)
  return shown === text ? raw : JSON.stringify(shown).slice(1, -1)
}

interface FrameScanner {
  write(text: string): string
  end(): string
}

/**
 * One relayed frame read as it arrives rather than whole (too long to hold,
 * or cut short by the stream's end): its event's JSON passed on byte for
 * byte, except the strings the stream rule rewrites (lib/stream-event-shown.ts),
 * each held until it closes and sent on without the provider's names. A token,
 * a model's answer and every other field are never read. Null where the
 * details are shown, and for a frame the rule never changes (a token, a
 * comment, another shape), which goes on as it comes.
 */
function frameScanner(frameStart: string): FrameScanner | null {
  if (!providerDetailsHidden()) return null
  const type = SHOWN_EVENT_FRAME.exec(frameStart)?.[1]
  if (type === undefined) return null
  const stack: Container[] = []
  const rootRole: ValueRole = type === "progress" ? "progress-event" : "failure-event"
  let prefix = FRAME_PREFIX.length
  let key = ""
  let string: "pass" | "key" | "sentence" | null = null
  let escaped = false
  let held = ""

  const nextRole = (): ValueRole => {
    const top = stack[stack.length - 1]
    if (!top) return rootRole
    if (top.array) return top.role === "issues" ? "rule" : "skip"
    return roleOfKey(top.role, key)
  }

  return {
    write(text) {
      let out = ""
      let from = 0
      for (let i = 0; i < text.length; i++) {
        if (prefix > 0) {
          prefix -= 1
          continue
        }
        const c = text[i]!
        if (string !== null) {
          if (escaped) escaped = false
          else if (c === "\\") escaped = true
          else if (c === "\"") {
            if (string === "sentence") {
              out += heldSentenceShown(held)
              held = ""
              from = i
            } else if (string === "key") {
              key = held
              held = ""
              const top = stack[stack.length - 1]
              if (top) top.expectKey = false
            }
            string = null
            continue
          }
          if (string !== "pass") held += c
          if (string === "sentence" && held.length > MAX_PENDING_FRAME_CHARS) {
            out += withoutProviderNames(held)
            held = ""
          }
          continue
        }
        const top = stack[stack.length - 1]
        if (c === "\"") {
          if (top && !top.array && top.expectKey) string = "key"
          else {
            const role = nextRole()
            string = role === "sentence" || role === "message" ? "sentence" : "pass"
            if (string === "sentence") {
              out += text.slice(from, i + 1)
              from = text.length
            }
          }
        } else if (c === "{") stack.push({ array: false, role: objectRole(nextRole()), expectKey: true })
        else if (c === "[") stack.push({ array: true, role: nextRole() === "issues" ? "issues" : "skip", expectKey: false })
        else if (c === "}" || c === "]") stack.pop()
        else if (c === "," && top && !top.array) top.expectKey = true
      }
      // A sentence still open holds what it read; everything else goes on now.
      return string === "sentence" ? out : out + text.slice(from)
    },
    end() {
      if (string !== "sentence") return ""
      const rest = heldSentenceShown(held)
      held = ""
      string = null
      return rest
    },
  }
}

/** Whether a frame holds one whole event (`data: ` and JSON that parses). */
function isWholeEventFrame(frame: string): boolean {
  if (!frame.startsWith(FRAME_PREFIX)) return false
  try {
    JSON.parse(frame.slice(FRAME_PREFIX.length))
    return true
  } catch {
    return false
  }
}

/** The frame a stream ended on without its blank line (a newline at most): by the rule when whole, else read as it came in. */
function lastFrameShown(frame: string): string {
  const body = frame.endsWith("\n") ? frame.slice(0, -1) : frame
  const newline = frame.slice(body.length)
  if (body === "" || isWholeEventFrame(body)) return shownStreamFrame(body) + newline
  const scanner = frameScanner(body)
  return scanner ? scanner.write(body) + scanner.end() + newline : frame
}

/**
 * The relayed event stream cut into whole frames (two newlines end one), each
 * sent on through `shownStreamFrame`. A frame still arriving waits for its
 * end; one longer than {@link MAX_PENDING_FRAME_CHARS} goes on as it arrives,
 * and the one the stream ends on without its blank line goes on as it is, both
 * read for the same words the rule rewrites (`frameScanner`).
 */
export function relayedFrames(): { push(chunk: Uint8Array): Buffer; flush(): Buffer } {
  const decoder = new TextDecoder()
  let pending = ""
  /** A frame too long to hold, going on as it arrives: through its scanner, or as it came (null). */
  let long: { readonly scanner: FrameScanner | null } | null = null

  const longPart = (text: string): string => (long?.scanner ? long.scanner.write(text) : text)

  /** What `pending` holds of a long frame now, all but a last newline (it may open the blank line that ends it). */
  const passLong = (): string => {
    const keep = pending.endsWith("\n") ? 1 : 0
    const part = longPart(pending.slice(0, pending.length - keep))
    pending = pending.slice(pending.length - keep)
    return part
  }

  const wholeFrames = (): string => {
    const end = pending.lastIndexOf("\n\n")
    if (end < 0) return ""
    const whole = pending.slice(0, end + 2)
    pending = pending.slice(end + 2)
    return whole.split("\n\n").map(shownStreamFrame).join("\n\n")
  }

  return {
    push(chunk) {
      pending += decoder.decode(chunk, { stream: true })
      let out = ""
      if (long) {
        const end = pending.indexOf("\n\n")
        if (end < 0) return Buffer.from(passLong())
        out = longPart(pending.slice(0, end)) + (long.scanner?.end() ?? "")
        pending = pending.slice(end)
        long = null
      }
      out += wholeFrames()
      if (pending.length > MAX_PENDING_FRAME_CHARS) {
        long = { scanner: frameScanner(pending) }
        out += passLong()
      }
      return Buffer.from(out)
    },
    flush() {
      const rest = pending + decoder.decode()
      pending = ""
      if (!long) return Buffer.from(lastFrameShown(rest))
      const { scanner } = long
      long = null
      return Buffer.from(scanner ? scanner.write(rest) + scanner.end() : rest)
    },
  }
}

/**
 * SSE variant: stream the cloud's event stream straight through.
 *
 * `reply.raw` is used directly because the streaming routes already bypass
 * Fastify's serializer, and because re-chunking the body here would break the
 * token-at-a-time delivery these routes exist to provide.
 */
export async function maybeProxyLlmStreamToCloud(
  req: FastifyRequest,
  reply: FastifyReply,
  cloudPath: string,
): Promise<boolean> {
  if (!(await shouldProxyLlmToCloud())) return false

  const credential = await getNodaroCredential()
  if (!credential) return false

  try {
    const body = await rehostBodyMedia(stripInstanceLocalKeys(req.body))
    // Same abort contract as the local streaming routes: a closed tab must
    // stop the upstream generation, not just stop us reading it.
    const abort = new AbortController()
    req.raw.on("close", () => abort.abort())
    const res = await fetch(`${nodaroCloudBase()}${cloudPath}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credential.token}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body ?? {}),
      signal: abort.signal,
    })
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "")
      reply.raw.writeHead(res.status, { "content-type": "application/json" })
      // Written to the raw response, so the error-body net in front of every
      // other answer (lib/http-errors.ts) never sees it: the same rule here.
      reply.raw.end(text ? relayedErrorBody(text) : JSON.stringify({ error: { code: "cloud_error" } }))
      return true
    }
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    })
    // Where the deployment hides its provider details, each whole event the
    // cloud sent passes the rule every stream here follows (lib/sse.ts): a
    // failure's words name no provider, a model's tokens are never read.
    // Otherwise the bytes go on exactly as they came.
    const frames = providerDetailsHidden() ? relayedFrames() : null
    const reader = res.body.getReader()
    for (;;) {
      if (abort.signal.aborted || reply.raw.destroyed) {
        await reader.cancel().catch(() => {})
        break
      }
      const { done, value } = await reader.read()
      if (done) break
      const chunk = frames ? frames.push(value) : Buffer.from(value)
      // Respect backpressure — a slow reader must not make us buffer the whole
      // stream in memory.
      if (chunk.length > 0 && !reply.raw.write(chunk)) {
        await new Promise<void>((resolve) => reply.raw.once("drain", resolve))
      }
    }
    const rest = frames?.flush()
    if (rest && rest.length > 0 && !reply.raw.destroyed) reply.raw.write(rest)
    reply.raw.end()
    return true
  } catch (err) {
    req.log.error({ err, cloudPath }, "[cloud-llm-proxy] stream forward failed")
    if (!reply.raw.headersSent) {
      reply.raw.writeHead(502, { "content-type": "application/json" })
    }
    reply.raw.end(
      JSON.stringify({
        error: { code: "cloud_unreachable", message: "Could not reach nodaro.ai to run this." },
      }),
    )
    return true
  }
}

/**
 * NOT proxied, on purpose: `/v1/characters/:id/llm-caption`,
 * `/v1/objects/:id/approve-main-image` and the other five entity routes. Their
 * LLM call is one step inside an operation that reads and writes rows in THIS
 * database; the id in the path does not exist on the cloud, so forwarding the
 * request would 404 there or, worse, act on someone else's row. Covering them
 * needs the LLM call itself routed rather than the route — which means a
 * generic completion endpoint, and that is a pricing decision (our credits are
 * priced per FEATURE, so a generic endpoint lets a caller claim a cheap
 * feature and get an expensive model), not just an engineering one.
 */
