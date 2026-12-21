/**
 * The one-shot KIE retry for a direct lane whose PLATFORM account refused
 * (balance/quota gone, key refused — `../llm-platform-exhaustion.ts`).
 */

import { getLlmModel, type LlmModelDef } from "@nodaro/shared/llm-models"
import { LlmAdvancedModeUnavailableError, LlmPlatformExhaustedError } from "../llm-errors.js"
import { directLaneLatch } from "../llm-platform-exhaustion.js"
import { anthropicDirectUsable, anthropicKeySet, kieKeySet } from "./anthropic-availability.js"
import { callKie, streamKie } from "./kie-lane.js"
import { laneFallbackAllowed, serveFromFallback, type LaneFallbackCtx } from "./lane-fallback.js"
import { KIE_INLINE_DATA_URL_MAX_CHARS } from "../kie-inline-image.js"
import type { LlmContentBlock, LlmRequest, LlmResponse } from "./types.js"

/**
 * Can KIE carry this request as it stands? Every registry model but a
 * `directOnly` one has a KIE twin (`kieSlugOrModel` — the same model, served by the aggregator: the
 * registry IS the equivalence table, see `kieEquivalentOf`), but no KIE wire
 * carries inline video bytes, and a video/audio URL would reach it only as an
 * `image_url` stand-in — a differently-grounded answer, not the same call.
 * Text and images travel: the chat-completions and responses wires inline
 * image URLs (`inlineImagesForKie`); the Claude wire sends them as URLs, which
 * KIE fetches itself — a caller that needs them inline converts them first
 * (`inlineImagesForClaudeKie`).
 A document travels only as its model's declared shape
 * ({@link kieCanCarryFile}).
 */
export function kieCanCarry(req: LlmRequest, model: Pick<LlmModelDef, "fileWire"> | undefined = req.modelId ? getLlmModel(req.modelId) : undefined): boolean {
  const fileWire = model?.fileWire?.kie
  return req.messages.every((m) =>
    typeof m.content === "string" || m.content.every((b) =>
      b.type !== "video_base64" && b.type !== "video" && b.type !== "audio" && (b.type !== "file_base64" || kieCanCarryFile(b, fileWire)),
    ),
  )
}

/**
 * A document travels to KIE only in the shape its model declares for that
 * lane. On the chat-completions dialect (`image-url`) that is inline up to the
 * part's limit or by a stored link, so a larger file with no link (a call
 * built for the vendor's own API, which takes the bytes) cannot be carried.
 */
function kieCanCarryFile(b: Extract<LlmContentBlock, { type: "file_base64" }>, wire: "input-file" | "image-url" | undefined): boolean {
  if (wire === "input-file") return true
  if (wire !== "image-url") return false
  return b.hostedUrl !== undefined || `data:${b.mediaType};base64,`.length + b.data.length <= KIE_INLINE_DATA_URL_MAX_CHARS
}

/** The KIE model id a registry model is served as there — its own `kieSlugOrModel`;
 *  none for a `directOnly` model, which KIE never serves. */
export function kieEquivalentOf(modelId: string): string | undefined {
  const model = getLlmModel(modelId)
  return model?.directOnly ? undefined : model?.kieSlugOrModel
}

/**
 * KIE as the ONE retry for a DIRECT lane whose platform account refused —
 * even on a call pinned direct, because a pin chooses a lane for the answer's
 * sake, and a drained or refused account gives no answer at all (staging 2026-10-14: the
 * UGC writer, pinned direct by the plugin host's multimodal default, failed
 * outright while KIE served the same model). Undefined when KIE cannot take
 * it: no key, the call is pinned to KIE already, or it carries media KIE
 * cannot carry ({@link kieCanCarry}) — and for an Advanced-mode call
 * (`LlmRequest.advancedMode`), which must never run there.
 *
 * Billing is unchanged by it: the user's charge is the node's own reservation,
 * made before any lane ran; only the provider cost recorded follows the lane
 * that answered. KIE takes a Claude reasoning effort only as its binary
 * `thinkingFlag`, so an effort-bearing call answered here thinks, but not at
 * the level asked — logged, not refused. Never for a `directOnly` model: it
 * has no KIE twin to retry on.
 */
export function exhaustionKieFallback(model: LlmModelDef, req: LlmRequest): (() => Promise<LlmResponse>) | undefined {
  // Advanced mode is the vendor's own API: never served from KIE (advancedModeRefusalOf names it instead).
  if (!kieKeySet() || model.directOnly || req.requireLane === "kie" || req.advancedMode || !kieCanCarry(req, model)) return undefined
  return () => {
    if (req.reasoningEffort !== undefined) {
      console.warn(`[llm-lane-fallback] ${model.id}: reasoning effort ${req.reasoningEffort} runs as KIE's on/off thinkingFlag, not at its level`)
    }
    return callKie(model, req)
  }
}

/**
 * KIE in place of a DIRECT lane whose platform account is latched out
 * (`DIRECT_LANE_LATCH_MS`, armed by the refusal itself in `toPlatformExhausted`
 * — out of credit/quota, or a refused key where the caller asked to latch it):
 * the call goes straight to the leg a refusal would have sent it to, without
 * paying the refused round-trip first. Undefined — run the lanes as usual — when
 * nothing is latched for `provider`, or there is no KIE leg that can take the
 * call (no key, a KIE pin, media KIE cannot carry, Advanced mode: pass the leg
 * {@link exhaustionKieFallback} builds, which already says so). The skip goes
 * through `serveFromFallback` with the refusal the latch remembers, so its log
 * line names the latch and its kind, and a KIE failure still reads as the
 * capacity sentence.
 */
export function serveIfDirectLatched<T>(
  ctx: LaneFallbackCtx, provider: string, kie: (() => Promise<T>) | undefined,
): Promise<T> | undefined {
  if (!kie) return undefined
  const latch = directLaneLatch(provider)
  if (!latch) return undefined
  const left = Math.max(1, Math.ceil((latch.until - Date.now()) / 1000))
  const remembered = new LlmPlatformExhaustedError(
    `${provider} direct lane: platform account ${latch.kind === "billing" ? "out of credit/quota" : "key refused"} — latched, not re-asked for ${left} s more — ${latch.detail}`,
    { lane: "direct", provider, exhaustion: latch.kind },
  )
  return serveFromFallback({ ...ctx, primary: `${ctx.primary}, latched` }, remembered, kie)
}

/** Run a direct lane; on a platform-account refusal ONLY, serve once from KIE. A latched lane is skipped ({@link serveIfDirectLatched}). */
export async function withExhaustionFallback(
  ctx: LaneFallbackCtx,
  provider: string,
  primary: () => Promise<LlmResponse>,
  kie: (() => Promise<LlmResponse>) | undefined,
): Promise<LlmResponse> {
  const latched = serveIfDirectLatched(ctx, provider, kie)
  if (latched) return latched
  try {
    return await primary()
  } catch (err) {
    if (!kie || !(err instanceof LlmPlatformExhaustedError)) throw err
    return serveFromFallback(ctx, err, kie)
  }
}

/** Streaming twin: only before the first token reached the caller. */
export async function streamWithExhaustionFallback(
  ctx: LaneFallbackCtx,
  provider: string,
  primary: (onToken: (chunk: string) => void) => Promise<LlmResponse>,
  kie: ((onToken: (chunk: string) => void) => Promise<LlmResponse>) | undefined,
  onToken: (chunk: string) => void,
): Promise<LlmResponse> {
  const latched = serveIfDirectLatched(ctx, provider, kie && (() => kie(onToken)))
  if (latched) return latched
  let emitted = false
  try {
    return await primary((chunk) => { emitted = true; onToken(chunk) })
  } catch (err) {
    if (emitted || !kie || !(err instanceof LlmPlatformExhaustedError)) throw err
    return serveFromFallback(ctx, err, () => kie(onToken))
  }
}

/**
 * A direct-first stream's lanes: the direct lane, then KIE for ANY failure
 * before the first token reached the caller — as the one-shot call's
 * direct-first branch does (`withFallback` in router.ts), not only for a
 * platform-account refusal ({@link streamWithExhaustionFallback}, a pinned
 * call's rule). A latched direct lane is skipped ({@link serveIfDirectLatched}).
 *
 * Never re-asked on KIE:
 *  - after a token reached the caller (the stream is tainted: a restart would
 *    repeat what was already sent);
 *  - once the caller's `signal` has fired, for any reason: a caller's stop
 *    wants no answer, and a deadline that ran out leaves no time for one (a
 *    second lane would start a call nobody waits for);
 *  - a failure {@link laneFallbackAllowed} keeps (a cap stop, a refusal, a
 *    stopped stream).
 */
export async function streamWithDirectFirstFallback(
  ctx: LaneFallbackCtx,
  provider: string,
  primary: (onToken: (chunk: string) => void) => Promise<LlmResponse>,
  kie: ((onToken: (chunk: string) => void) => Promise<LlmResponse>) | undefined,
  onToken: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<LlmResponse> {
  const latched = serveIfDirectLatched(ctx, provider, kie && (() => kie(onToken)))
  if (latched) return latched
  let emitted = false
  try {
    return await primary((chunk) => { emitted = true; onToken(chunk) })
  } catch (err) {
    if (emitted || !kie || signal?.aborted === true || !laneFallbackAllowed(err)) throw err
    return serveFromFallback(ctx, err, () => kie(onToken))
  }
}

/** {@link exhaustionKieFallback} for a stream. */
export function exhaustionKieStreamFallback(
  model: LlmModelDef, req: LlmRequest, signal?: AbortSignal,
): ((onToken: (chunk: string) => void) => Promise<LlmResponse>) | undefined {
  if (!kieKeySet() || model.directOnly || req.requireLane === "kie" || req.advancedMode || !kieCanCarry(req, model)) return undefined
  return (cb) => streamKie(model, req, cb, signal)
}

/**
 * An Advanced-mode Claude call pinned direct while the Anthropic account
 * cannot serve it here — no key, or latched out after a refusal — is refused
 * before any request is made: there is no lane it may run on. (A Gemini
 * Advanced call's key is checked at admission; its mid-call refusal is
 * re-typed by {@link advancedModeRefusalOf}.)
 */
export function assertAdvancedModeServable(model: LlmModelDef, req: LlmRequest): void {
  if (!req.advancedMode || req.requireLane !== "direct") return
  if (model.directGeminiModel || !model.directFallbackModel) return
  if (anthropicDirectUsable()) return
  throw new LlmAdvancedModeUnavailableError(
    `${model.id}: Advanced mode pinned direct, but the Anthropic account is not usable (${anthropicKeySet() ? "latched out" : "no key"})`,
  )
}

/** An Advanced-mode call's platform-account refusal, as `LlmAdvancedModeUnavailableError`; any other error unchanged. */
export function advancedModeRefusalOf(req: LlmRequest, err: unknown): unknown {
  if (!req.advancedMode || !(err instanceof LlmPlatformExhaustedError)) return err
  return new LlmAdvancedModeUnavailableError(`advanced mode: ${err.internalDetails}`, err)
}
