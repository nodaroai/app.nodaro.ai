/**
 * Nodaro Cloud provider HTTP client (community cloud-connect, Phase 4a).
 *
 * Thin layer the NodaroCloud* providers share: create a generation job on the
 * connected cloud via its public /v1 routes, then poll GET /v1/jobs/:id until
 * the job reaches a terminal status. Auth rides `nodaroCloudFetch` (the stored
 * `ndr_app_` instance token — see lib/nodaro-connect.ts); the token resolves
 * to the connected cloud account, whose wallet is billed for the generation.
 *
 * Error mapping: cloud errors (402 insufficient_credits, 403 revoked/scope,
 * 5xx) are rethrown as NodaroCloudError carrying the cloud's own error
 * message, so the instance user sees the real reason a run failed.
 */

import { Agent } from "undici"
import { providerFetch } from "../egress.js"
import { readProviderJsonOrUndefined } from "../transport-error.js"
import { POLL_MISSED, pollDrops, pollPause, pollRead } from "../poll-read.js"
import { nodaroCloudFetch, getNodaroCredential, nodaroCloudBase } from "../../lib/nodaro-connect.js"
import { config } from "../../lib/config.js"
import { getR2ObjectSize, r2KeyFromOurUrl, readR2Object } from "../../lib/storage.js"
import { isUnroutableMediaUrl } from "../../lib/media-portability.js"
import type { ProgressCallback } from "../provider.interface.js"
import { MAX_REHOST_BYTES } from "./rehost-limit.js"
import { QueuedPollClock } from "../../lib/concurrency-lanes/queued-clock.js"
import { creditCoordinatorWait, waitsAsJob } from "../../lib/concurrency-lanes/coordinator-wait.js"
import { SPEAKER_TRACKS_UPLOAD_PURPOSE } from "../../lib/speaker-track-upload.js"
import { NODARO_CONNECTION_REJECTED_MESSAGE } from "../../lib/nodaro-connection-messages.js"

export { MAX_REHOST_BYTES }

/** Poll every 2s for the first few attempts, then 4s (spec: 2-4s interval). */
const POLL_FAST_MS = 2_000
const POLL_SLOW_MS = 4_000
const POLL_FAST_ATTEMPTS = 5
/** Wall-clock budget (~15 min) before giving up on a cloud job. */
export const POLL_BUDGET_MS = 15 * 60 * 1_000
/** Consecutive transient poll failures (network / 5xx / 429) tolerated. */
const MAX_TRANSIENT_POLL_FAILURES = 5

/** Error body every cloud route returns: `{ error: { code, message } }`. */
interface CloudErrorBody {
  error?: { code?: string; message?: string }
}

/** Public (sanitized) job shape from the cloud's GET /v1/jobs/:id. */
export interface CloudJob {
  id: string
  status: string
  progress?: number
  output_data?: Record<string, unknown> | null
  error_message?: string | null
  /** Relay cost passthrough (spec 2026-09-04-sai-local-development §8). The
   *  far end's PUBLIC_JOB_KEYS carry `credits` (routes/jobs.ts:148-152) — the
   *  amount RESERVED there — and a derived `credit_status`. Never
   *  `display_cost` / `credits_actual`: those are ADMIN_ONLY_JOB_KEYS and a
   *  relaying instance must not read the far end's USD. Display units are the
   *  NEAR end's own transform (lib/billing-display-unit.ts), never a wire
   *  field. Absent ⇒ NULL on the near row, never 0. */
  credits?: number | null
  /** What the far end actually charged once the hold settled (#2168) — `0`
   *  when refunded, `null` while the hold is open (`credit_status:
   *  "reserved"`); absent on a far end that predates it. `relay_credits`
   *  prefers it over `credits` (relay-cost.ts). */
  credits_charged?: number | null
  credit_status?: "reserved" | "committed" | "refunded" | null
}

/**
 * Terminal-ONLY, deliberately. The cloud can now answer `pending_review` — a
 * relayed job whose output the CLOUD's job policy is holding for review (spec
 * 2026-09-03-job-policy-hook-design Q7: relayed jobs ARE holdable; there is no
 * relay-specific `source` to exclude on, and the cloud's admin — not this
 * instance's — is the reviewer). Leaving it out of this set is the correct
 * behaviour: `!TERMINAL_STATUSES.has(status) → continue` means the relay keeps
 * polling, and mirrors whatever the review resolves the job to.
 *
 * KNOWN LIMIT, stated rather than hidden: the loop is bounded by
 * POLL_BUDGET_MS (~15 min), so a review longer than that surfaces on the
 * self-host as the generic "did not finish within N minutes" at the bottom of
 * this file, not as "awaiting review". Naming the hold there needs a distinct
 * `NodaroCloudError` arm and a self-host-side surface for a decision nobody on
 * that instance can make; deferred with the rest of the eligibility widening.
 */
const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "cancelled",
])

export class NodaroCloudError extends Error {
  readonly statusCode?: number
  readonly code?: string

  constructor(message: string, statusCode?: number, code?: string) {
    super(message)
    this.name = "NodaroCloudError"
    this.statusCode = statusCode
    this.code = code
  }
}

async function readCloudErrorBody(res: Response): Promise<CloudErrorBody["error"]> {
  const body = (await res.json().catch(() => null)) as CloudErrorBody | null
  return body?.error ?? undefined
}

/**
 * Build a NodaroCloudError for a non-OK cloud response, preferring the
 * cloud's own error message (the real reason) over a generic fallback.
 */
function cloudError(
  status: number,
  err: CloudErrorBody["error"],
  operation: string,
): NodaroCloudError {
  const fallback =
    status === 402
      // Reached ONLY when the far end's own error body is malformed (its
      // message wins below). It must not tell the caller to top up "your
      // connected account": on a deployment-payer instance — a self-host or a
      // developer laptop relaying on the operator's wallet — the person who
      // pressed Generate holds no account there and can do nothing about it.
      // Name the party who can (spec §13.3).
      ? "The nodaro.ai account behind this deployment is out of credits — the operator of this deployment must top it up."
      : status === 401 || status === 403
        ? NODARO_CONNECTION_REJECTED_MESSAGE
        : `${operation} failed (${status})`
  const message = err?.message?.trim() ? err.message : fallback
  return new NodaroCloudError(`nodaro.ai: ${message}`, status, err?.code)
}

/**
 * A synchronous cloud route answers only when the work is done, with no headers
 * on the wire until then. undici's default headersTimeout (300 s) would drop
 * the socket at five minutes while the cloud finishes and bills the connected
 * account, so held calls go through a dispatcher whose deadlines cover a
 * 600 s route budget.
 *
 * The scrapers no longer come through here: the cloud's edge cuts a held
 * request at ~100 s whatever this socket allows, so they ask for a job id and
 * poll it (`createCloudJob` + `waitForCloudJob`). What is left is short — an
 * advertiser lookup, a video probe — and the long deadlines are only headroom.
 */
const LONG_CALL_TIMEOUT_MS = 620_000
let longCallAgent: Agent | null = null
function longCallDispatcher(): Agent {
  if (!longCallAgent) {
    longCallAgent = new Agent({ headersTimeout: LONG_CALL_TIMEOUT_MS, bodyTimeout: LONG_CALL_TIMEOUT_MS })
  }
  return longCallAgent
}

/**
 * A synchronous cloud route — one that answers with the result in the
 * response body rather than a job to poll (an advertiser lookup, a video
 * probe). Returns the parsed JSON; throws NodaroCloudError with the cloud's own
 * message on refusal.
 */
export async function callCloudRoute(
  path: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await nodaroCloudFetch(
    path,
    {
      method: "POST",
      body: JSON.stringify(body),
      // Node's global fetch is undici's — `dispatcher` is honoured though the DOM
      // RequestInit type does not name it.
      ...({ dispatcher: longCallDispatcher() } as unknown as RequestInit),
    },
    // The route runs (and bills) the work while the request is held open.
    { startsPaidWork: true },
  )
  if (!res.ok) {
    throw cloudError(res.status, await readCloudErrorBody(res), `POST ${path}`)
  }
  // A malformed body reads as none; a connection that drops while it arrives is
  // typed and marked (the work was done and billed), never read as "no body".
  const json = (await readProviderJsonOrUndefined(res)) as Record<string, unknown> | null | undefined
  if (!json || typeof json !== "object") {
    throw new NodaroCloudError(`nodaro.ai: POST ${path} succeeded but returned no body`, res.status)
  }
  return json
}

/**
 * POST a generation request to a cloud route (e.g. /v1/generate-image) and
 * return the created cloud job id. The instance sends the same body the
 * route's Zod schema accepts — identical vocabulary to a direct API caller.
 */
export async function createCloudJob(
  path: string,
  body: Record<string, unknown>,
  /**
   * `idempotencyKey`: sent as `Idempotency-Key` — the cloud answers a repeat
   * create under the same key with the job the first one made (`{ jobId,
   * deduped: true }`, its credit guard and the unique (user, key) on its jobs).
   */
  opts: { idempotencyKey?: string } = {},
): Promise<string> {
  const res = await nodaroCloudFetch(
    path,
    {
      method: "POST",
      body: JSON.stringify(body),
      ...(opts.idempotencyKey ? { headers: { "Idempotency-Key": opts.idempotencyKey } } : {}),
    },
    // A create: the cloud job runs, and bills the connected account, once made.
    // Under an idempotency key a repeat is answered with the job the first one
    // made, so sending it again is safe and the failure carries no mark.
    { startsPaidWork: !opts.idempotencyKey },
  )
  if (!res.ok) {
    throw cloudError(res.status, await readCloudErrorBody(res), `POST ${path}`)
  }
  // A connection that drops while the answer arrives is typed and marked: the
  // cloud job may exist, so the run is not sent again (a malformed body still
  // reads as no jobId).
  const json = (await readProviderJsonOrUndefined(res)) as { jobId?: unknown } | null | undefined
  const jobId = typeof json?.jobId === "string" ? json.jobId : undefined
  if (!jobId) {
    throw new NodaroCloudError(
      `nodaro.ai: POST ${path} succeeded but returned no jobId`,
      res.status,
    )
  }
  return jobId
}

/**
 * Poll the cloud's GET /v1/jobs/:id until the job is terminal.
 *
 * - `completed` → resolves with the job (caller reads output_data URLs).
 * - `failed` / `cancelled` → throws with the cloud's error_message.
 * - Transient poll errors (network, 5xx, 429) are tolerated up to
 *   MAX_TRANSIENT_POLL_FAILURES consecutive occurrences; auth-ish statuses
 *   (401/403/404) fail fast — the token was revoked or the job vanished.
 * - Gives up after POLL_BUDGET_MS (~15 min), or the caller's `budgetMs`.
 *   With `queueAware` (the worker-side relays: the exclusive relay and
 *   `run-on-cloud`) and running as a job (`waitsAsJob`), the budget counts
 *   from the cloud job's START: a poll that finds it `queued` — waiting for a
 *   free slot on the connected account's lines — moves the budget by the time
 *   since the previous poll, up to the queue timeout's bound (decided
 *   2026-10-30: nothing fails for waiting). That time is also the relaying
 *   job's own in-handler wait (`creditCoordinatorWait`), so its pre-task
 *   heartbeat keeps it alive while the cloud job waits. A route that waits
 *   inline (the scrapers, site capture) keeps its plain budget, as does any
 *   cloud job never seen `queued`.
 */
export async function waitForCloudJob(
  jobId: string,
  onProgress?: ProgressCallback,
  opts: { budgetMs?: number; queueAware?: boolean } = {},
): Promise<CloudJob> {
  const startedAt = Date.now()
  // Default stays POLL_BUDGET_MS (~15 min). The exclusive-node relay passes
  // a bigger budget for gvp/evp-class runs (they legitimately take an hour+),
  // kept under the orchestrator's 90-min NODE_TIMEOUT_MS.
  const budgetMs = opts.budgetMs ?? POLL_BUDGET_MS
  let attempt = 0
  let transientFailures = 0
  // A dropped connection is missed and read again (providers/poll-read.ts); a
  // drop that does not end throws the poll helper's typed failure, whose words
  // name no host or code. 5xx / 429 answers keep their own allowance below.
  const drops = pollDrops()
  const queued = opts.queueAware && waitsAsJob() ? new QueuedPollClock(creditCoordinatorWait) : null

  while (Date.now() - startedAt - (queued?.queuedMs ?? 0) < budgetMs) {
    if (attempt > 0) {
      await pollPause(attempt <= POLL_FAST_ATTEMPTS ? POLL_FAST_MS : POLL_SLOW_MS)
    }
    attempt += 1

    let read
    try {
      read = await pollRead(drops, { provider: "nodaro", operation: "GET /v1/jobs" }, async () => {
        const res = await nodaroCloudFetch(`/v1/jobs/${jobId}`)
        return { res, json: res.ok ? await readProviderJsonOrUndefined<{ data?: CloudJob } | null>(res) : undefined }
      })
    } catch (err) {
      // Each poll reads this install's connection first. A read of it that
      // failed (a short database blip, `NodaroConnectionUnreadableError`, read
      // by its mark) is a missed poll on the same allowance as a 5xx; a
      // connection that is truly gone still fails at once.
      if ((err as { connectionUnreadable?: unknown } | null)?.connectionUnreadable !== true) throw err
      transientFailures += 1
      if (transientFailures > MAX_TRANSIENT_POLL_FAILURES) {
        throw new NodaroCloudError(`nodaro.ai: polling job ${jobId} failed repeatedly (${(err as Error).message})`)
      }
      continue
    }
    if (read === POLL_MISSED) continue
    const { res } = read
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        throw cloudError(res.status, await readCloudErrorBody(res), `GET /v1/jobs/${jobId}`)
      }
      // 5xx / 429: transient — retry within the failure allowance.
      transientFailures += 1
      if (transientFailures > MAX_TRANSIENT_POLL_FAILURES) {
        throw cloudError(res.status, await readCloudErrorBody(res), `GET /v1/jobs/${jobId}`)
      }
      continue
    }
    const job: CloudJob | undefined = read.json?.data ?? undefined

    if (!job) {
      transientFailures += 1
      if (transientFailures > MAX_TRANSIENT_POLL_FAILURES) {
        throw new NodaroCloudError(
          `nodaro.ai: job ${jobId} poll returned no data repeatedly`,
        )
      }
      continue
    }
    transientFailures = 0
    queued?.observe(job.status)

    if (typeof job.progress === "number" && onProgress) {
      try {
        await onProgress(job.progress)
      } catch {
        // Progress reporting is best-effort — never fail the poll for it.
      }
    }

    if (!TERMINAL_STATUSES.has(job.status)) continue

    if (job.status === "completed") return job
    if (job.status === "cancelled") {
      throw new NodaroCloudError(
        `nodaro.ai: generation was cancelled on the cloud (job ${jobId})`,
      )
    }
    throw new NodaroCloudError(
      `nodaro.ai: ${job.error_message?.trim() ? job.error_message : `generation failed (job ${jobId})`}`,
    )
  }

  throw new NodaroCloudError(
    `nodaro.ai: job ${jobId} did not finish within ${Math.round(POLL_BUDGET_MS / 60_000)} minutes`,
  )
}


// ─── Instance→cloud media handoff ─────────────────────────────────
//
// Local artifacts live in the instance's own storage (MinIO / self-host R2),
// often on localhost or a private network the cloud cannot and will not fetch
// (its safe-fetch guard rejects private hosts — the exact error the founder
// hit live: "imageUrl: URL must use http(s) and must not point to localhost
// or private networks"). Any media INPUT the instance sends to a cloud job is
// therefore re-hosted first: read the bytes locally, push them through the
// cloud's public upload route with the instance token, pass the returned
// public URL.

/**
 * Origins whose media this instance is willing to read and re-upload.
 *
 * SECURITY: re-hosting reads the URL with a PLAIN fetch — the safe-fetch guard
 * is deliberately bypassed because our own storage often sits on a private
 * host. That bypass must therefore be narrow. Re-hosting anything that merely
 * "looks private" would turn any node's URL field into a way to read internal
 * addresses (169.254.169.254, an intranet host) and publish the bytes to a
 * public cloud URL. So: our storage origins only, everything else refused.
 */
function instanceMediaOrigins(): string[] {
  const origins: string[] = []
  for (const candidate of [config.R2_PUBLIC_URL, config.PUBLIC_URL]) {
    if (!candidate) continue
    try {
      origins.push(new URL(candidate).origin)
    } catch {
      /* malformed config value — ignore rather than crash a generation */
    }
  }
  return origins
}

/** True for a url on this instance's own media storage (see `instanceMediaOrigins`). */
export function isOurMediaUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol !== "http:" && u.protocol !== "https:") return false
    if (config.R2_PUBLIC_FALLBACK_DOMAIN && u.hostname === config.R2_PUBLIC_FALLBACK_DOMAIN) {
      return true
    }
    return instanceMediaOrigins().includes(u.origin)
  } catch {
    return false
  }
}

// The host classification lives in lib/media-portability.ts (one list for
// "can the cloud fetch this?" and the workflow export/import checks, #866).
const isCloudUnreachableUrl = isUnroutableMediaUrl


const MIME_TO_UPLOAD_NAME: Record<string, string> = {
  "image/png": "frame.png",
  "image/jpeg": "frame.jpg",
  "image/webp": "frame.webp",
  "image/avif": "frame.avif",
  "video/mp4": "clip.mp4",
  "video/quicktime": "clip.mov",
  "video/webm": "clip.webm",
  "audio/mpeg": "audio.mp3",
  "audio/mp3": "audio.mp3",
  "audio/wav": "audio.wav",
  "audio/x-wav": "audio.wav",
  "audio/mp4": "audio.m4a",
  "audio/x-m4a": "audio.m4a",
  "audio/aac": "audio.aac",
  // A stored JSON file (Speaker View's face tracks, P3.9): the upload route
  // files it under its data lane, byte for byte.
  "application/json": "tracks.json",
}

function uploadNameFor(mime: string): string {
  const known = MIME_TO_UPLOAD_NAME[mime]
  if (known) return known
  const [kind] = mime.split("/")
  return kind === "video" ? "clip.mp4" : kind === "audio" ? "audio.mp3" : "frame.png"
}

/** A media file over `MAX_REHOST_BYTES`. Carries its size (and the code
 *  `media_too_large`) so a caller that knows WHICH file it was can name it —
 *  the relay names the EDL source (SV12, decided 2026-10-06). */
export class MediaTooLargeError extends NodaroCloudError {
  readonly bytes: number
  constructor(bytes: number) {
    super(
      `nodaro.ai: media is too large to send to the cloud (${Math.round(bytes / 1_000_000)} MB; limit ${MAX_REHOST_BYTES / 1_000_000} MB)`,
      undefined,
      "media_too_large",
    )
    this.name = "MediaTooLargeError"
    this.bytes = bytes
  }
}

const tooLarge = (bytes: number): NodaroCloudError => new MediaTooLargeError(bytes)

/**
 * The size of a media URL the re-host WOULD read, learned without reading it:
 * our own object's size from the store, else a HEAD of our own URL. The same
 * narrowing as `ensureCloudReachableMediaUrl` — a URL nodaro.ai can fetch
 * itself, or a private host this install does not own, is never re-hosted and
 * so never sized (`undefined`). A size neither can tell is `undefined` too:
 * a preflight refuses only on a real hit, and the in-rehost cap stays the
 * backstop.
 */
export async function rehostByteSize(url: string): Promise<number | undefined> {
  if (!url || !isCloudUnreachableUrl(url) || !isOurMediaUrl(url)) return undefined
  try {
    const key = r2KeyFromOurUrl(url)
    if (key) {
      const stored = await getR2ObjectSize(key).catch(() => 0)
      if (stored > 0) return stored
    }
    const head = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10_000) }) // egress-allow: local self-probe
    if (!head.ok) return undefined
    const declared = Number(head.headers.get("content-length") ?? "")
    return Number.isFinite(declared) && declared > 0 ? declared : undefined
  } catch {
    return undefined
  }
}

/**
 * The bytes of one of OUR media urls, for the re-host upload.
 *
 * Through the storage client first: this code runs INSIDE the app container,
 * where the install's public origin often does not resolve (a remapped host
 * port, a domain behind a proxy, split-horizon DNS) — `fetch("http://
 * localhost:3002/storage/…")` from within died with ECONNREFUSED on a
 * healthy install (2026-08-16), while `R2_ENDPOINT` (`http://minio:9000`)
 * always answers in there. The plain fetch of the public url stays as the
 * fallback for media served under PUBLIC_URL by something other than the
 * bucket (deliberately not safe-fetch: our storage is on a private host by
 * design). Bounded either way — a multi-GB clip would otherwise be read fully
 * into memory and take the process down before the cloud ever refused it.
 */
async function readOwnMedia(url: string): Promise<{ buffer: Buffer; mime: string }> {
  const key = r2KeyFromOurUrl(url)
  if (key) {
    const obj = await readR2Object(key, { maxBytes: MAX_REHOST_BYTES })
    if (obj) {
      if (obj.size !== null && obj.size > MAX_REHOST_BYTES) throw tooLarge(obj.size)
      return { buffer: obj.body, mime: obj.contentType?.split(";")[0] ?? "application/octet-stream" }
    }
  }

  // Reading OUR OWN media over PUBLIC_URL, not a provider egress — no
  // decoration/metering applies (allowlisted in Task 8's guard). The marker
  // sits on the fetch line ITSELF: the guard now allows this exact line, not a
  // window around it, so a raw fetch nearby is still named.
  const local = await fetch(url) // egress-allow: local self-probe
  if (!local.ok) {
    throw new NodaroCloudError(
      `nodaro.ai: failed to read local media for cloud upload (${local.status})`,
    )
  }
  const declared = Number(local.headers.get("content-length") ?? "0")
  if (declared > MAX_REHOST_BYTES) throw tooLarge(declared)
  const buffer = Buffer.from(await local.arrayBuffer())
  if (buffer.length > MAX_REHOST_BYTES) throw tooLarge(buffer.length)
  return { buffer, mime: local.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream" }
}

/**
 * Pass public URLs through untouched; re-host instance-local ones.
 *
 * Works for images, video and audio alike — the generic `POST /v1/upload`
 * accepts every media kind and reports back one shape. Video and audio matter
 * as much as images here: lip-sync, motion-transfer, video-upscale and
 * video-to-video all send clips the cloud cannot reach on a private host.
 */
export async function ensureCloudReachableMediaUrl(url: string): Promise<string>
export async function ensureCloudReachableMediaUrl(url: string | undefined): Promise<string | undefined>
export async function ensureCloudReachableMediaUrl(url: string | undefined): Promise<string | undefined> {
  if (!url || !isCloudUnreachableUrl(url)) return url
  return rehostOwnMedia(url, {})
}

/**
 * A Speaker Frames face-track file (Speaker View's `tracks.url`, P3.9),
 * re-hosted like media but naming its purpose, so nodaro.ai's upload takes it
 * up to the track-set cap instead of the data category's 50 MB (decided
 * 2026-10-10: a 64 MiB limit for this file type only). Byte for byte, so the
 * descriptor's `sha256` and `bytes` still hold. A URL nodaro.ai can reach is
 * left alone.
 */
export async function ensureCloudReachableTrackFileUrl(url: string): Promise<string> {
  if (!url || !isCloudUnreachableUrl(url)) return url
  return rehostOwnMedia(url, { purpose: SPEAKER_TRACKS_UPLOAD_PURPOSE })
}

/** Read one of OUR media urls and upload it to nodaro.ai's `/v1/upload`,
 *  with `fields` sent before the file part (the route reads them there). */
async function rehostOwnMedia(url: string, fields: Readonly<Record<string, string>>): Promise<string> {

  // Only our own storage is read and re-hosted (see instanceMediaOrigins).
  if (!isOurMediaUrl(url)) {
    throw new NodaroCloudError(
      "nodaro.ai: that media lives on a host the cloud can't reach and this " +
        "install doesn't own. Upload it here first, or use a public URL.",
    )
  }

  const { buffer, mime } = await readOwnMedia(url)

  // getNodaroCredential, NOT getNodaroConnection: the connection object is
  // the OAuth registration only, so a NODARO_API_KEY-lane install (env or
  // pasted) could create cloud jobs but died right here on the very first
  // media re-host with a misleading "not connected" (4b plan, PR 1). The
  // credential covers every lane and is what nodaroCloudFetch itself uses.
  const credential = await getNodaroCredential()
  if (!credential) {
    throw new NodaroCloudError("nodaro.ai is not connected")
  }
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  form.append("file", new Blob([new Uint8Array(buffer)], { type: mime }), uploadNameFor(mime))
  const res = await providerFetch(
    // An upload starts nothing paid: a dropped one keeps its queue retries.
    { provider: "nodaro", operation: "nodaro.upload", modelKey: null, body: undefined, dimensions: {}, startsPaidWork: false },
    `${nodaroCloudBase()}/v1/upload`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${credential.token}` },
      body: form,
    },
  )
  if (!res.ok) {
    throw new NodaroCloudError(`nodaro.ai: media upload failed (${res.status})`, res.status)
  }
  // The generic route answers { data: { url } }; the legacy image route answers
  // { url }. Accept both so this keeps working if a call site changes routes.
  const json = (await res.json().catch(() => null)) as
    | { url?: string; data?: { url?: string } }
    | null
  const uploaded = json?.data?.url ?? json?.url
  if (!uploaded) {
    throw new NodaroCloudError("nodaro.ai: media upload returned no url")
  }
  return uploaded
}

/** Back-compat alias — images were the first (and for a while only) kind. */
export const ensureCloudReachableImageUrl = ensureCloudReachableMediaUrl

/** Array form (order preserved). */
export async function ensureCloudReachableMediaUrls(
  urls: string[] | undefined,
): Promise<string[] | undefined> {
  if (!urls?.length) return urls
  return Promise.all(urls.map((u) => ensureCloudReachableMediaUrl(u)))
}

/** Back-compat alias. */
export const ensureCloudReachableImageUrls = ensureCloudReachableMediaUrls
