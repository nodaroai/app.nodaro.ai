/**
 * THE network-failure classifier: every place that asks "did this fail in the
 * network, and could the request have been seen?" asks here. The provider
 * egress (`providers/egress.ts`), the boot-time retry (`boot-retry.ts`), the
 * orchestrator's loopback calls (`services/workflow-engine/loopback-fetch.ts`),
 * the KIE LLM lane breaker (`lib/llm/kie-lane-breaker.ts`), the Copilot lane
 * and the user-facing message all read the same codes and the same rule.
 *
 * Node's fetch (undici) wraps every transport failure the same way: it rejects
 * with `TypeError("fetch failed")` (or `TypeError("terminated")` when the body
 * read is cut), and only `err.cause` says what happened — a system error with
 * a `code` and a `syscall` (`connect ECONNREFUSED …`, `getaddrinfo ENOTFOUND
 * …`), undici's own (`UND_ERR_SOCKET` "other side closed",
 * `UND_ERR_CONNECT_TIMEOUT`), or an `AggregateError` whose `.errors` carry one
 * per address tried (a host with an IPv4 and an IPv6 address).
 *
 * The line that matters: NEVER DELIVERED means no connection was ever made, so
 * the far end cannot have seen the request and sending it again is safe.
 * Anything else — a reset, a socket closed mid-flight, a timeout after the
 * connect — may have reached it, and a request that starts paid work must not
 * be sent again on that.
 *
 * What the line is drawn from: only what the failure itself proves about the
 * PHASE it happened in. The connect phase (the name lookup, the TCP connect,
 * the TLS handshake) ends before the request's first byte is written, so a
 * failure there is never delivered: a DNS code, a refused or timed-out
 * connect, a failure whose `syscall` is `connect` or `getaddrinfo`, the TLS
 * socket closed before the handshake finished, a certificate refused. Every
 * failure on a connection that was open is taken as possibly delivered,
 * whatever its words — a reset or a closed socket on a read or a write,
 * including a stale keep-alive socket the far end closed while it sat idle in
 * the pool: the request was handed to that socket, and nothing in the failure
 * says whether the far end read it before the reset.
 *
 * No imports by design, so any layer can use it without a cycle.
 */

/**
 * Codes that mean "no connection was ever established", on whatever call they
 * arrive: a name that did not resolve, a connect the far end refused, undici's
 * own connect timeout. A `connect` or `getaddrinfo` syscall failure counts
 * too, whatever its code (a connect `ETIMEDOUT`, unlike a read one). The
 * routing codes (`EHOSTUNREACH`, `ENETUNREACH`, `ENETDOWN`) are NOT here: a
 * route can be lost under an open connection as well, so they count only with
 * the `connect` syscall.
 */
export const NEVER_DELIVERED_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
])

/**
 * Certificate refusals: Node's TLS layer raises them while it checks the far
 * end's certificate, inside the handshake, before the request is written.
 */
const TLS_HANDSHAKE_CODES: ReadonlySet<string> = new Set([
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_REVOKED",
  "CERT_UNTRUSTED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_TLS_HANDSHAKE_TIMEOUT",
])

/**
 * Node's own sentence for a TLS socket closed before its handshake finished
 * (`_tls_wrap.js`, code `ECONNRESET`): the request had not been written.
 */
const TLS_HANDSHAKE_RESET_TEXT = /before secure TLS connection was established/

/** Every code that means a network failure, delivered or not. */
export const TRANSPORT_ERROR_CODES: ReadonlySet<string> = new Set([
  ...NEVER_DELIVERED_CODES,
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENETDOWN",
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_CLOSED",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
])

const NEVER_DELIVERED_SYSCALLS: ReadonlySet<string> = new Set(["connect", "getaddrinfo"])

/**
 * Raw transport words as they reach a message: Node's, undici's, and the
 * socket-only codes. `EPIPE` is left out on purpose: a local pipe (a process's
 * stdin) says it too, and that is not a network failure.
 *
 * A phrase counts only as the whole message or its tail after a colon (with
 * at most a bracketed detail after it), the way Node and a wrapper write it
 * ("fetch failed", "TypeError: fetch failed", "upload: socket hang up"). Our
 * own sentences use the same words for other things ("Gemini media fetch
 * failed (404) for …", "RSS fetch failed: HTTP 503", a social post's "network
 * error (…). The post was NOT published …"), and those are not network drops.
 */
const TRANSPORT_TEXT = /(?:^|:\s*)(?:fetch failed|socket hang up|other side closed|network error|terminated)(?:\s*\([^()]*\))?[.\s]*$|\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENETDOWN)\b|\bUND_ERR_[A-Z_]+\b/i

/** A timeout's own words (`AbortSignal.timeout`'s DOMException), as they reach a message. */
const TIMEOUT_TEXT = /operation was aborted due to timeout/i

/** What a person reads for a network failure that carries no sentence of its own. */
export const NETWORK_FAILURE_MESSAGE = "A network connection dropped while this was running. Please try again in a moment."

/** What a person reads for a request that timed out and carries no sentence of its own. */
export const NETWORK_TIMEOUT_MESSAGE = "A network request took too long to answer. Please try again in a moment."

interface ChainLink {
  code?: string
  syscall?: string
  message?: string
  name?: string
  /** An AggregateError's own failures, one per address tried. */
  errors?: unknown[]
}

/** Every link of the `cause` chain, outermost first. Bounded, so a malformed cycle cannot spin. */
export function causeChain(err: unknown): ChainLink[] {
  const out: ChainLink[] = []
  let cursor: unknown = err
  for (let depth = 0; cursor && typeof cursor === "object" && depth < 8; depth++) {
    const record = cursor as { code?: unknown; syscall?: unknown; message?: unknown; name?: unknown; errors?: unknown; cause?: unknown }
    out.push({
      code: typeof record.code === "string" ? record.code : undefined,
      syscall: typeof record.syscall === "string" ? record.syscall : undefined,
      message: typeof record.message === "string" ? record.message : undefined,
      name: typeof record.name === "string" ? record.name : undefined,
      errors: Array.isArray(record.errors) ? record.errors : undefined,
    })
    if (record.cause === cursor) break
    cursor = record.cause
  }
  return out
}

function linkNeverDelivered(link: ChainLink, depth: number): boolean {
  // An AggregateError is the connect attempts to each address: never
  // delivered only when every one of them was. Its own `code` is the first
  // attempt's and says nothing about the others.
  if (link.errors && link.errors.length > 0) {
    return depth < 3 && link.errors.every((inner) => causeChain(inner).some((l) => linkNeverDelivered(l, depth + 1)))
  }
  if (link.code !== undefined && NEVER_DELIVERED_CODES.has(link.code)) return true
  if (link.code !== undefined && TLS_HANDSHAKE_CODES.has(link.code)) return true
  if (link.code === "ECONNRESET" && link.message !== undefined && TLS_HANDSHAKE_RESET_TEXT.test(link.message)) return true
  return link.syscall !== undefined && NEVER_DELIVERED_SYSCALLS.has(link.syscall) && link.code !== undefined
}

/** True when the failure proves the request never left: no connection was made. */
export function isNeverDeliveredTransportError(err: unknown): boolean {
  return causeChain(err).some((link) => linkNeverDelivered(link, 0))
}

/**
 * True when `err` is a network failure ("the other end is not there, or the
 * line dropped"), not an answer ("it said no"). Reads the codes on the cause
 * chain (an AggregateError's included), the words when a wrapper kept only
 * the message, and supabase-js's retryable fetch error.
 */
export function isTransportError(err: unknown): boolean {
  for (const link of causeChain(err)) {
    if (link.name === "AuthRetryableFetchError") return true
    if (link.code !== undefined && TRANSPORT_ERROR_CODES.has(link.code)) return true
    if (link.message !== undefined && TRANSPORT_TEXT.test(link.message)) return true
    if (link.errors?.some((inner) => isTransportError(inner))) return true
  }
  return false
}

/**
 * True when `err` itself is `fetch()`'s rejection at the transport level: it
 * could not connect, or the connection dropped before a response arrived.
 * A body read cut after the response (`terminated`) is not this.
 */
export function isFetchRejection(err: unknown): boolean {
  return err instanceof TypeError && err.message === "fetch failed"
}

/**
 * True when `err` is fetch's own transport failure, as it leaves `fetch()` or
 * a body read: `TypeError("fetch failed")` / `TypeError("terminated")`, an
 * undici code, or supabase-js's retryable fetch error. Narrower than
 * `isTransportError` (no bare socket codes, no words), for a reader that sees
 * every kind of failure and must not mistake a local one for the network.
 */
export function isFetchFailure(err: unknown): boolean {
  return causeChain(err).some(
    (link) =>
      (link.name === "TypeError" && (link.message === "fetch failed" || link.message === "terminated")) ||
      link.name === "AuthRetryableFetchError" ||
      (link.code !== undefined && link.code.startsWith("UND_ERR_") && TRANSPORT_ERROR_CODES.has(link.code)),
  )
}

/** True when `err` is a request's own timeout (`AbortSignal.timeout`), not a caller's abort. */
export function isTimeoutError(err: unknown): boolean {
  return causeChain(err).some((link) => link.name === "TimeoutError")
}

/** The first network code on the cause chain, for a log line or an operator detail. */
export function transportCodeOf(err: unknown): string | undefined {
  for (const link of causeChain(err)) {
    if (link.code !== undefined && TRANSPORT_ERROR_CODES.has(link.code)) return link.code
    const inner = link.errors?.map((e) => transportCodeOf(e)).find((c) => c !== undefined)
    if (inner) return inner
  }
  return undefined
}

/**
 * `TypeError: fetch failed` → `fetch failed (ECONNREFUSED: connect ECONNREFUSED
 * 127.0.0.1:9000)`. The outer message stays first so existing log greps still
 * match; everything the cause chain knows follows it. For logs and operator
 * details only — never what a person reads.
 */
export function describeFetchError(err: unknown): string {
  const chain = causeChain(err)
  const head = chain[0]?.message ?? String(err)
  const detail = chain
    .slice(1)
    .map((link) => {
      const own = [link.code, link.message].filter(Boolean).join(": ")
      const inner = link.errors?.map((e) => describeFetchError(e)).filter(Boolean).join(", ")
      return inner ? `${own}${own ? " " : ""}[${inner}]` : own
    })
    .filter((text) => text.length > 0)
  return detail.length > 0 ? `${head} (${detail.join(" ← ")})` : head
}

/**
 * The provider's typed network failure on `err`'s `cause` chain, read by its
 * mark (`providerTransport`), so a reader in `lib/` needs no provider import.
 */
function providerTransportLinkOf(err: unknown): Record<string, unknown> | undefined {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
    const record = cur as Record<string, unknown>
    if (record.providerTransport === true) return record
    cur = record.cause
  }
  return undefined
}

/**
 * True when `err` (or its `cause` chain) is a provider call that starts paid
 * work and failed after it may have reached the provider: sending it again
 * could start a second paid task. The failure says so with an own boolean
 * property, `mayHaveStartedWork`, and the first link of the chain that carries
 * one decides: the provider's typed network failure
 * (`ProviderTransportError.mayHaveStartedWork`), or a failure an SDK's
 * transport threw in its place with no `cause` chain for the SDK's own retry to
 * read (fal's send-once submit, `FalSubmitAmbiguousError`). A mark of its own,
 * never `deterministic`: the job is not a refusal of its inputs, and the
 * worker decides from the job's own state whether it can be run again
 * (`workers/video-worker.ts`).
 */
export function mayHaveStartedProviderWork(err: unknown): boolean {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
    const record = cur as Record<string, unknown>
    if (Object.hasOwn(record, "mayHaveStartedWork") && typeof record.mayHaveStartedWork === "boolean") {
      return record.mayHaveStartedWork
    }
    cur = record.cause
  }
  return false
}

/**
 * The operator's detail of a provider network failure on `err`'s `cause`
 * chain (the provider, the call, the codes and words of the cause chain), for
 * a server log line only: it can name a host or an address, so it is never
 * stored where a caller reads it (`jobs.error_detail` is returned to the
 * job's owner).
 */
export function transportDetailsOf(err: unknown): string | undefined {
  const details = providerTransportLinkOf(err)?.transportDetails
  return typeof details === "string" ? details : undefined
}

/** What a person reads for a failure whose only words are the JavaScript engine's own (a bug of ours, not their input). */
export const PROGRAM_FAILURE_MESSAGE = "Something went wrong on our side. Please try again."

/**
 * What the engine names in a call or an iteration: `x`, `o.render`, `o[k]`,
 * `[1].map(...).foo`, `(intermediate value)(...).bar`. One token with no space
 * (bar the engine's own "(intermediate value)"), so a sentence is never one.
 */
const ENGINE_SUBJECT = String.raw`(?:\(intermediate value\)|[\w$.\[\]()])+`

/**
 * The JavaScript engine's own error texts, as V8 words them: a property read
 * or set on undefined / null, a destructure of undefined / null, a call, an
 * iteration or a construction of the wrong thing, a name not defined or used
 * before its initialization, `JSON.parse`'s refusals, an invalid date, a call
 * stack that overflowed, an invalid array length. Only as the WHOLE message or
 * its tail after a colon (the anchoring of the transport words above), so a
 * wrapper's prefix ("Node execution failed: n1: …") is replaced with it, and a
 * sentence of ours that merely shares a word ("Invalid data found when
 * processing input", "HEADER_VERSIONS_PRODUCTS is not valid JSON.") is not.
 * Matched by the text alone, never by the error's class: our own code throws
 * `RangeError`s whose text is a sentence for a person.
 */
const PROGRAM_TEXT = new RegExp(
  String.raw`(?:^|:\s*)(?:` +
    [
      String.raw`Cannot (?:read|set) properties of (?:undefined|null)(?: \((?:reading|setting) '[^']*'\))?`,
      String.raw`Cannot (?:read|set) property '[^']*' of (?:undefined|null)`,
      String.raw`Cannot destructure (?:property '[^']*' of )?'[^']*' as it is (?:undefined|null)`,
      String.raw`${ENGINE_SUBJECT} is not a function`,
      String.raw`(?:(?:number|string|boolean|bigint|symbol|object|function) )?${ENGINE_SUBJECT} is not iterable(?: \(cannot read property Symbol\(Symbol\.iterator\)\))?`,
      String.raw`${ENGINE_SUBJECT} is not a constructor`,
      String.raw`Class extends value \S+ is not a constructor or null`,
      String.raw`[\w$]+ is not defined`,
      String.raw`Cannot access '[^']*' before initialization`,
      // The engine quotes at most a short piece of the source ("<html><bod"...), so every span here is bounded.
      String.raw`(?:Unexpected token '[\s\S]{0,4}', )?(?:\.\.\.)?"[\s\S]{0,40}"(?:\.\.\.)? is not valid JSON`,
      String.raw`Unexpected end of JSON input`,
      String.raw`[^\n:]{0,80} (?:in|after) JSON at position \d+(?: \(line \d+ column \d+\))?`,
      String.raw`Invalid time value`,
      String.raw`Maximum call stack size exceeded`,
      String.raw`Invalid array length`,
    ].join("|") +
    String.raw`)[.\s]*$`,
)

/** Whether `message` is (or ends, after a colon, with) the JavaScript engine's own error text — never a sentence for a person. */
export function isProgramFailureText(message: string): boolean {
  return PROGRAM_TEXT.test(message)
}

/**
 * The first `count` lines of `err`'s stack (the message and the frames that
 * threw), on one line for a server log: where an engine error came from.
 * Undefined for a value that is not an Error or has no stack.
 */
export function stackHeadOf(err: unknown, count = 6): string | undefined {
  if (!(err instanceof Error) || typeof err.stack !== "string" || err.stack === "") return undefined
  return err.stack.split("\n").slice(0, count).map((line) => line.trim()).join(" | ")
}

/**
 * A failure text as a person may read it: raw transport words (`fetch failed`,
 * `terminated`, `ECONNRESET`, `UND_ERR_SOCKET`, a timeout's DOMException) are
 * replaced by a readable sentence, and so is the JavaScript engine's own error
 * text ({@link isProgramFailureText}); any other text is returned as it is.
 * The backstop the job-failure funnel applies to every `error_message`.
 */
export function readableFailureText(message: string): string {
  if (TIMEOUT_TEXT.test(message)) return NETWORK_TIMEOUT_MESSAGE
  if (TRANSPORT_TEXT.test(message)) return NETWORK_FAILURE_MESSAGE
  if (PROGRAM_TEXT.test(message)) return PROGRAM_FAILURE_MESSAGE
  return message
}
