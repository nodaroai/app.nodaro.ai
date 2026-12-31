import { sniffInputType } from "../../../lib/media-sniff.js"
import { redactProviderDetail } from "../../../lib/provider-error-detail.js"
import { safeFetch } from "../../../lib/safe-fetch.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../providers/types.js"
import type { SubmissionHooks } from "./index.js"

/**
 * The steps X, LinkedIn and YouTube share: download the media, call the
 * network, wait for it to process an upload.
 *
 * All three take the media first, and the post exists only after a last call.
 * So everything before that call provably posted nothing, and its failures are
 * typed that way. Only the last call can have an unknown outcome.
 *
 * One deadline covers the whole publish, and the last call is not started once
 * it is near: a post must never go out after its caller has given up on it.
 */

const CALL_TIMEOUT_MS = 30_000
/** One upload request: a picture, or one part of a video. */
export const UPLOAD_TIMEOUT_MS = 2 * 60_000
/** The whole publish, unless a network asks for longer (a video of several GB). The publish lock is renewed meanwhile (connection-lock.ts). */
const PUBLISH_BUDGET_MS = 9 * 60_000
/** Kept for the call that creates the post. */
const LAST_CALL_RESERVE_MS = 15_000
const MAX_REASON_CHARS = 300
/** The network's own code and words, kept beside a sentence of ours. */
const MAX_TECHNICAL_CHARS = 200

export interface PublishMedia {
  bytes: Buffer
  /** Read from the file's first bytes; the server's word only when they say nothing. */
  contentType: string
}

export type UploadState = { state: "ready" } | { state: "failed"; reason?: string } | { state: "processing"; waitMs: number }

export interface CallOptions {
  timeoutMs?: number
  /** A status that is an answer here, not a refusal, though it is not a 2xx. */
  alsoOk?: number
  /** Added to a refusal for a missing permission (HTTP 403). */
  forbiddenHint?: string
  /** Said instead of the network's own words for a missing permission. */
  forbidden?: string
  /** What is being sent, in a refusal. A post unless said otherwise. */
  what?: string
}

export interface PublishSteps {
  /** The time a step before the post may take, at most `stepMs`. Throws once none is left. */
  timeFor(stepMs: number): number
  /** The media's bytes, at most `maxBytes`. */
  download(url: string | undefined, maxBytes: number, maxMs?: number): Promise<PublishMedia>
  /** A call made before the post exists: every failure means nothing was posted. */
  callBefore(url: string, init: RequestInit, opts?: CallOptions): Promise<Response>
  /** The same, returning the JSON answer. */
  jsonBefore<T>(url: string, init: RequestInit, opts?: CallOptions): Promise<T>
  /** Ask until the network has processed the upload. `check` returns what the network says now. */
  waitUntilReady(first: UploadState, check: () => Promise<UploadState>): Promise<void>
  /**
   * The call that creates the post. A refusal is definite; a dropped
   * connection or a server error is left untyped, because the post may exist.
   */
  callToPost(url: string, init: RequestInit, opts?: CallOptions): Promise<Response>
}

function inMegabytes(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`
}

/** The network's own sentence from its error body, whichever of the known shapes it uses. */
function reasonFrom(raw: string): string {
  try {
    const body = JSON.parse(raw) as {
      detail?: unknown
      message?: unknown
      title?: unknown
      error?: { message?: unknown } | string
      errors?: Array<{ message?: unknown; detail?: unknown }>
    }
    const nested = typeof body.error === "object" ? body.error?.message : undefined
    const first = body.errors?.[0]
    const reason = [body.detail, nested, first?.message, first?.detail, body.message, body.title].find(
      (value): value is string => typeof value === "string" && value.length > 0,
    )
    return (reason ?? "").slice(0, MAX_REASON_CHARS).replace(/[.\s]+$/, "")
  } catch {
    return "" // An HTML error page says nothing to a person.
  }
}

/**
 * The network's status, error code and words, for whoever reads a failure
 * where our own sentence replaced them: LinkedIn's `serviceErrorCode` and
 * `code` name a missing permission exactly. Redacted, and short.
 */
function technicalNote(network: string, status: number, raw: string): string {
  let codes: unknown[] = []
  try {
    const body = JSON.parse(raw) as { serviceErrorCode?: unknown; code?: unknown }
    codes = [body.serviceErrorCode, body.code]
  } catch {
    // Not JSON: the status alone.
  }
  const words = [...codes.filter((c) => typeof c === "number" || (typeof c === "string" && c !== "")), reasonFrom(raw)]
    .filter((w) => w !== "")
    .join(" ")
  const redacted = redactProviderDetail(words)?.slice(0, MAX_TECHNICAL_CHARS)
  return ` (${network} ${status}${redacted ? `: ${redacted}` : ""})`
}

/**
 * One server log line for a call that creates a post and was not taken: the
 * status and the network's own answer, redacted and cut short, with the ids
 * that name the post and the account. Never the request, its headers or the token.
 */
function logRefusal(network: string, what: string, status: number, raw: string, metadata: Record<string, unknown>): void {
  const ids = (["scheduledPostId", "connectionId"] as const)
    .filter((key) => typeof metadata[key] === "string" && metadata[key] !== "")
    .map((key) => `${key}=${String(metadata[key])}`)
  const where = ids.length > 0 ? ` [${ids.join(" ")}]` : ""
  console.warn(`[social] ${network} did not take the ${what} (HTTP ${status})${where}: ${redactProviderDetail(raw) ?? "no body"}`)
}

/** A refusal, typed for the retry rules. Only for a call that posted nothing. `raw` is the answer's body. */
function refusal(res: Response, raw: string, network: string, { forbiddenHint = "", forbidden, what = "post" }: CallOptions): Error {
  const reason = reasonFrom(raw)
  if (res.status === 401) {
    return Object.assign(
      new RefreshTokenError(`${network} no longer accepts this connection. Reconnect the account in Integrations.`),
      { code: "reconnect_needed" },
    )
  }
  if (res.status === 429 || res.status >= 500) {
    return new NotPublishedError(`${network} is busy right now. Nothing was posted. Try again in a few minutes.`)
  }
  if (res.status === 403 && forbidden) return new BadBodyError(`${forbidden}${technicalNote(network, res.status, raw)}`)
  const hint = res.status === 403 && forbiddenHint ? ` ${forbiddenHint}` : ""
  return new BadBodyError(`${network} refused the ${what}: ${reason || `HTTP ${res.status}`}.${hint}`)
}

/** The body, given up on as soon as it passes `maxBytes`; null when it does. */
async function readUpTo(res: Response, maxBytes: number): Promise<Buffer | null> {
  if (Number(res.headers.get("content-length")) > maxBytes) {
    await res.body?.cancel().catch(() => {})
    return null
  }
  const chunks: Uint8Array[] = []
  let length = 0
  // Leaving the loop early cancels the download.
  for await (const chunk of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    length += chunk.byteLength
    if (length > maxBytes) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}

function typeOf(bytes: Buffer, declared: string | null): string {
  const seen = sniffInputType(bytes, "image") ?? sniffInputType(bytes, "video")
  return seen?.contentType ?? (declared ?? "").split(";")[0].trim().toLowerCase()
}

/** The steps of one publish. `publishDeadlineMs` is set by a caller that holds a request open. */
export function publishSteps(network: string, metadata: Record<string, unknown>, budgetMs = PUBLISH_BUDGET_MS): PublishSteps {
  const own = Date.now() + budgetMs
  const callers = metadata.publishDeadlineMs
  const deadline = typeof callers === "number" && callers > 0 ? Math.min(own, callers) : own

  /** Time a step before the post may take. Throws once none is left. */
  const timeFor = (stepMs: number): number => {
    const left = deadline - LAST_CALL_RESERVE_MS - Date.now()
    if (left <= 0) {
      throw new NotPublishedError(`Posting to ${network} took too long and was stopped. Nothing was posted. Try again.`)
    }
    return Math.min(stepMs, left)
  }

  const steps: PublishSteps = {
    timeFor,

    async download(url, maxBytes, maxMs = PUBLISH_BUDGET_MS) {
      if (!url) throw new BadBodyError(`This ${network} post needs a picture or a video.`)
      const timeoutMs = timeFor(maxMs)
      let bytes: Buffer | null
      let declared: string | null
      try {
        // safeFetch: the URL is user-supplied, so internal hosts are blocked.
        const res = await safeFetch(url, { timeoutMs })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        declared = res.headers.get("content-type")
        bytes = await readUpTo(res, maxBytes)
      } catch {
        throw new NotPublishedError(`Could not read the file to post to ${network}. Nothing was posted.`)
      }
      if (!bytes) throw new BadBodyError(`This file is too large for ${network}. The limit is ${inMegabytes(maxBytes)}.`)
      if (bytes.length === 0) throw new BadBodyError("The file to post is empty.")
      return { bytes, contentType: typeOf(bytes, declared) }
    },

    async callBefore(url, init, opts = {}) {
      const signal = AbortSignal.timeout(timeFor(opts.timeoutMs ?? CALL_TIMEOUT_MS))
      let res: Response
      try {
        res = await fetch(url, { ...init, signal })
      } catch {
        throw new NotPublishedError(`Could not reach ${network}. Nothing was posted. Try again in a few minutes.`)
      }
      if (!res.ok && res.status !== opts.alsoOk) throw refusal(res, await res.text().catch(() => ""), network, opts)
      return res
    },

    async jsonBefore<T>(url: string, init: RequestInit, opts?: CallOptions): Promise<T> {
      const res = await steps.callBefore(url, init, opts)
      try {
        return (await res.json()) as T
      } catch {
        throw new NotPublishedError(`${network} gave an unreadable answer. Nothing was posted. Try again in a few minutes.`)
      }
    },

    async waitUntilReady(first, check) {
      let current = first
      while (current.state === "processing") {
        const { waitMs } = current
        if (Date.now() + waitMs >= deadline - LAST_CALL_RESERVE_MS) {
          throw new NotPublishedError(`${network} is still processing the file. Nothing was posted. Try again in a few minutes.`)
        }
        await new Promise((resolve) => setTimeout(resolve, waitMs))
        current = await check()
      }
      if (current.state === "failed") {
        throw new BadBodyError(`${network} could not process this file${current.reason ? `: ${current.reason}` : ""}. Nothing was posted.`)
      }
    },

    async callToPost(url, init, opts = {}) {
      // Recorded first, so a run cut off from here on is never sent again.
      await (metadata as SubmissionHooks).onSending?.().catch(() => {
        throw new NotPublishedError(`Could not prepare the post to ${network}. Nothing was posted. Try again in a few minutes.`)
      })
      timeFor(1) // Not started without its reserve.
      const signal = AbortSignal.timeout(Math.min(opts.timeoutMs ?? CALL_TIMEOUT_MS, deadline - Date.now()))
      const res = await fetch(url, { ...init, signal })
      if (res.ok || res.status === opts.alsoOk) return res
      const raw = await res.text().catch(() => "")
      logRefusal(network, opts.what ?? "post", res.status, raw, metadata)
      if (res.status >= 500) throw new Error(`${network} failed while creating the ${opts.what ?? "post"} (HTTP ${res.status}).`)
      throw refusal(res, raw, network, opts)
    },
  }
  return steps
}
