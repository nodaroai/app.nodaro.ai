import { LlmAdvancedModeUnavailableError, LlmLaneError, LlmStreamResponseError } from "./llm-errors.js"
import { BOX_SHORTAGE_MESSAGE, causedByResourceShortage } from "../providers/video/ffmpeg-shortage-retry.js"
import { NETWORK_FAILURE_MESSAGE, NETWORK_TIMEOUT_MESSAGE, PROGRAM_FAILURE_MESSAGE, isFetchFailure, isTimeoutError, readableFailureText } from "./network-errors.js"
import { engineMessageIsRaw } from "./plugin-engine-failure.js"

/**
 * The message a person sees for a failed job or request.
 *
 * An error from a model's serving lane (`LlmLaneError`, or the usage-carrying
 * `LlmStreamResponseError` family) carries a `userMessage` that names no lane,
 * vendor or internal model id — its `message` is the full diagnostic, which
 * logs and the private plugins' retry classifier still read, and which the
 * job keeps in `error_detail`. It is found anywhere on the `cause` chain, so a
 * caller that wraps it does not leak the diagnostic. A failure the server's
 * own passing shortage caused (a program it could not start, a thread it could
 * not create — marked by the runners, `ffmpeg-shortage-retry.ts`) reads as the
 * server being busy, never as the program's words for it ("spawn ffmpeg
 * EAGAIN", "Error while opening encoder — maybe incorrect parameters"), which
 * send a person looking for a fault in their own file. Any other error's own
 * message stands: provider classes such as `KieError` are already sanitized
 * where they are thrown. A network failure reads as one: a provider call's
 * typed `ProviderTransportError` carries its own sentence (`userMessage`,
 * found on the `cause` chain below any link that is empty or raw), and Node's
 * raw `fetch failed` / `terminated`, a request's own timeout, or a message
 * with raw network words in it reads as a plain sentence — never the words
 * themselves. A wrapper's own sentence above the failure wins over both. The
 * JavaScript engine's own error text ("Cannot read properties of undefined
 * …", a bug of ours) reads as one plain sentence too (`readableFailureText`).
 * So does the raw message of a failure thrown out of a private plugin's engine
 * function (`engineMessageIsRaw`, lib/plugin-engine-failure.ts: a built-in
 * step called the engine, and its error neither keeps its operator text apart
 * nor vouches for its message): the engine's words go to admins, as the
 * job's detail (`providerDetailOf`).
 */
export function userFacingMessage(err: unknown, fallback: string): string {
  const detail = (err as { internalDetails?: unknown } | null)?.internalDetails
  if (typeof detail === "string" && (detail === "SOURCE_CHECK_TIMEOUT" || detail.startsWith("SOURCE_CHECK_TIMEOUT | "))) {
    return "We couldn't finish checking the source video in time. Please try again in a moment."
  }
  return (
    laneUserMessage(err) ??
    (causedByResourceShortage(err) ? BOX_SHORTAGE_MESSAGE : undefined) ??
    networkUserMessage(err) ??
    (engineMessageIsRaw(err) ? PROGRAM_FAILURE_MESSAGE : undefined) ??
    (err instanceof Error ? readableFailureText(err.message) : fallback)
  )
}

/**
 * The sentence for a network failure, or undefined when `err` is not one or
 * already says what failed.
 *
 * The `cause` chain is read from the outside in, and the first link that says
 * something wins: a `ProviderTransportError` (by its mark) says it with its
 * own `userMessage`; any other link whose message is neither empty nor raw
 * network text is a sentence of its own — a wrapper's ("Layer 1: image could
 * not be fetched"), a plugin's that vouches for its words — and stands, so
 * this answers undefined and the caller keeps it. Only when every link above
 * the failure is empty or raw does a raw fetch failure or a timeout read as
 * the generic network sentence.
 */
export function networkUserMessage(err: unknown): string | undefined {
  let cur: unknown = err
  for (let depth = 0; cur !== null && typeof cur === "object" && depth < 8; depth++) {
    const record = cur as { providerTransport?: unknown; userMessage?: unknown; message?: unknown; name?: unknown; code?: unknown; cause?: unknown }
    if (record.providerTransport === true && typeof record.userMessage === "string") return record.userMessage
    const message = typeof record.message === "string" ? record.message.trim() : ""
    // A link that is fetch's own failure (supabase-js's retryable error, an undici code) says nothing of its own.
    const fetchOwn = record.name === "AuthRetryableFetchError" || (typeof record.code === "string" && record.code.startsWith("UND_ERR_"))
    if (message !== "" && !fetchOwn && readableFailureText(message) === message) return undefined
    cur = record.cause
  }
  if (isFetchFailure(err)) return NETWORK_FAILURE_MESSAGE
  if (err instanceof Error && err.name === "TimeoutError" && isTimeoutError(err)) return NETWORK_TIMEOUT_MESSAGE
  return undefined
}

/**
 * Only the model-lane sentence: the `userMessage` of an `LlmLaneError` /
 * `LlmStreamResponseError` anywhere on the `cause` chain, or undefined when
 * there is none. For an answer that must otherwise keep its own fixed
 * sentence rather than pass another error's message through.
 */
export function laneUserMessage(err: unknown): string | undefined {
  let cur: unknown = err
  for (let depth = 0; cur !== null && cur !== undefined && depth < 8; depth++) {
    if (cur instanceof LlmLaneError || cur instanceof LlmStreamResponseError) return cur.userMessage
    cur = (cur as { cause?: unknown }).cause
  }
  return undefined
}

/**
 * The wire code for a failed model call: `advanced_mode_unavailable` when
 * Advanced mode could not run on the model's own provider (anywhere on the
 * `cause` chain), else `fallback`. The message is `userFacingMessage`'s, and a
 * route refunds either way.
 */
export function llmErrorCode(err: unknown, fallback = "llm_error"): string {
  let cur: unknown = err
  for (let depth = 0; cur !== null && cur !== undefined && depth < 8; depth++) {
    if (cur instanceof LlmAdvancedModeUnavailableError) return cur.code
    cur = (cur as { cause?: unknown }).cause
  }
  return fallback
}
