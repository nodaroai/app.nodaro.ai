/**
 * The seam between a provider's content-policy block and the worker's retry
 * decision (PR9 spec 2026-09-03-pr9-safety-block-handling). Redis-free and
 * dependency-light on purpose — it must be importable from a test (or any
 * future caller) without pulling in a queue connection.
 *
 * `KieError.contentPolicyClass` (`providers/kie/client.ts`) is the primary
 * signal, but this module deliberately duck-types instead of using
 * `instanceof KieError`: the private-plugin toolkit throws its own `Error`
 * subclasses that carry the same `contentPolicyClass` property (the
 * cross-repo contract already documented on `KieError.contentPolicy`), and
 * this seam must recognize those too. `KieError` is imported type-only so
 * this file never executes `providers/kie/client.ts`'s module body.
 */
import type { KieError } from "../providers/kie/client.js"
import { providerErrorText, refusalLeavesOnlyTheClip } from "../providers/kie/seedance-edit-mode.js"
import { safetyRetryPolicy, getModel } from "@nodaro/shared/model-catalog"
import { jobBlockOf } from "./job-policy.js"
import { walletRefusalFields, walletRefusalOfReply } from "./reserve-errors.js"
import type { ExternalWalletDenyReason, ExternalWalletOffer } from "@nodaro/shared/credits"

export type SafetyBlock = {
  class: "copyright" | "likeness" | "safety"
  maxAttempts: 1 | 2
  fallback?: string
}

function classOf(err: unknown): SafetyBlock["class"] | null {
  // Never throws: the worker's failure path calls this before it marks the
  // row failed and refunds, so a thrown value with a throwing getter (or a
  // Proxy) must read as "not a block", not abort that path.
  try {
    if (!(err instanceof Error)) return null
    const cls = (err as KieError).contentPolicyClass
    return cls === "copyright" || cls === "likeness" || cls === "safety" ? cls : null
  } catch {
    return null
  }
}

/**
 * Classifies a thrown error into a bounded retry policy, or null when it is
 * not a content-policy block at all (a normal retryable failure). `safety` is
 * the one class the provider is known to be non-deterministic on for some
 * models — `safetyRetryPolicy` (from the catalog's `safetyFilter` flag)
 * decides whether that model gets a second attempt and a fallback to offer.
 * `copyright`/`likeness` blocks are deterministic on the same input, so they
 * always get exactly one attempt and no fallback.
 */
export function safetyBlockOf(err: unknown, modelId: string | null | undefined): SafetyBlock | null {
  const cls = classOf(err)
  if (!cls) return null
  if (cls !== "safety") return { class: cls, maxAttempts: 1 }

  const policy = safetyRetryPolicy(modelId ?? "")
  return policy.fallback
    ? { class: cls, maxAttempts: policy.maxAttempts, fallback: policy.fallback }
    : { class: cls, maxAttempts: policy.maxAttempts }
}

/** BullMQ semantics mirror (see `workers/shared.ts` isFinalJobAttempt): a
 *  policy's `maxAttempts` — not the queue's global `attempts: 3` — decides
 *  when a content-policy block stops retrying. */
export function isFinalAttemptFor(job: { attemptsMade: number }, block: SafetyBlock): boolean {
  return job.attemptsMade + 1 >= block.maxAttempts
}

/** The `jobs.error_hint` (migration 376) wire shape — a user-safe,
 *  machine-readable verdict the editor/MCP can act on without parsing the
 *  free-text `error_message`. Named (not just `errorHintFor`'s inline return
 *  type) so callers two layers away (node-executor.ts's node-state carry, the
 *  MCP failure-guidance helper) can reference it without re-deriving it.
 *
 *  A PROVIDER's verdict. Contrast PolicyBlockHint, which is Nodaro's own. */
export type SafetyBlockHint = {
  kind: "safety-block"
  class: SafetyBlock["class"]
  retried: boolean
  suggestedProvider?: string
  /** Present when the provider named what it refused: `"input_video"` — the
   *  input video itself, so a caller can send a different clip; `"input_image"`
   *  — one of the input images, refused as possibly copyrighted (always with
   *  `class: "copyright"`), so a caller can send a different picture;
   *  `"prompt"` — the provider's own words named the prompt, so changing the
   *  prompt is the fix; `"audio"` — its own words blamed the generated audio,
   *  not the picture. A named input wins over the prompt, and the prompt over
   *  the audio. Absent ⇒ not known. The union may grow. */
  subject?: "input_video" | "input_image" | "prompt" | "audio"
}

/** A NODARO-side policy decision, not a provider's — written by the job-policy
 *  registry on a `block` verdict at either hook point (spec
 *  2026-09-03-job-policy-hook-design §9, D12/D13).
 *
 *  `reason` is USER-SAFE BY CONTRACT: `error_hint` is on `PUBLIC_JOB_KEYS`, so
 *  `sanitizeJobForPublic` passes it through to non-admins unchanged and it
 *  lands verbatim on the owner's canvas — exactly like `upload_blocked`. It is
 *  the verdict's `userMessage ?? reason`; the MACHINE text (scores, labels)
 *  stays in `job_policy_decisions.reason` and must never be copied here. A
 *  policy that would leak its internals has to return a generic reason.
 *
 *  `hookPoint` lets one surface render both gates: "blocked before it ran"
 *  (request) vs "the result was blocked and wasn't saved" (result). */
export type PolicyBlockHint = {
  kind: "policy-block"
  policyId: string
  reason: string
  hookPoint: "request" | "result"
  /** A blocked result whose charge was kept (the content check under
   *  `enforce`, decided 2026-12-09): its credits are not returned. Absent on
   *  every block that is refunded. */
  creditsKept?: true
}

/** The run could not be paid for partway through: a handler's own credit
 *  reservation (a child job it dispatches) was refused — the balance ran out,
 *  or a plan or workspace cap was reached. The job is refunded like any plain
 *  failure; the hint lets a client say "top up" instead of "it failed".
 *
 *  `code` is the refusal code the reserving route answered with
 *  (`insufficient_credits`, `free_video_limit`, `budget_exceeded`, …): a
 *  lowercase snake_case token, never free text — `creditsHintOf` drops
 *  anything else, so it is user-safe like the other arms.
 *
 *  A deployment's external wallet that declined (`external_wallet_denied`)
 *  and said why adds its reason and the next step it offers with that step's
 *  link (@nodaro/shared/credits): only values the shared rules keep, passed
 *  on from the refused route's reply, never written by the thrower. */
export type CreditsHint = {
  kind: "credits"
  code: string
  reason?: ExternalWalletDenyReason
  offer?: ExternalWalletOffer
  actionUrl?: string
}

/** A PROVIDER refused the job's input video without naming a content-policy
 *  class (its message is about the file, not a policy). Like an unclassified
 *  failure for the person — no fallback model is offered — but a caller that
 *  can change the input (send a different clip) knows which input to change. */
export type InputRefusedHint = {
  kind: "input-refused"
  subject: "input_video"
}

/** The job never got a concurrency slot, so it did not run (it is refunded):
 *  the queue timeout ran out (`timeout`), its place in line was lost and could
 *  not be put back (`lost`), or a live call's wait limit ran out
 *  (`live-wait`). `waitedMinutes`: whole minutes waited, rounded down.
 *  Carried by `LaneWaitTimeoutError` (`lib/concurrency-lanes/errors.ts`). */
export type QueueTimeoutHint = {
  kind: "queue-timeout"
  reason: "timeout" | "lost" | "live-wait"
  waitedMinutes: number
}

/** A PROVIDER refused the request as it was sent, naming a fault of the request
 *  (its status was 400 or 422): the same inputs are refused the same way, so
 *  only a change to them can succeed. Not a content block. On a plugin's run,
 *  one step's refusal: the run carries it, in a sentence of its own. */
export type RequestRefusedHint = {
  kind: "request-refused"
  /** The provider's words name the input video as the fault, on a job that sent
   *  one: that is the input to change. Absent ⇒ not named. Not the input-refused
   *  hint: the file was read and judged. */
  subject?: "input_video"
}

/** WE refused the job's input file before any provider call, from what the
 *  file is (never from a provider's word): the same file is refused the same
 *  way on every run, so only a different file can succeed. The job is refunded.
 *  `reason`: `no-sound` — a video with no sound in it, where the job needs its
 *  sound (a separation); `image` — a picture or a GIF where audio or a video
 *  with sound is needed; `too-large` — a video over the size the job can take
 *  its sound out of. Carried by the thrown error (`failureHint`, read by
 *  `inputUnusableHintOf`). The set may grow. */
export type InputUnusableHint = {
  kind: "input-unusable"
  reason: "no-sound" | "image" | "too-large"
}

/** One jsonb column, several verdict sources. A DISCRIMINATED UNION on `kind` —
 *  which was already the discriminant every reader tested
 *  (`hint.kind === "safety-block"`), so widening it breaks none of them.
 *
 *  Hand-copied mirrors that must be updated in the same change (each says so in
 *  its own comment): `frontend/src/types/nodes.ts` `JobErrorHint`,
 *  `packages/client/src/resources/jobs.ts` `JobErrorHint` (minor + changeset),
 *  `lib/private-plugins/types.ts` `PluginJobErrorHint` (and the plugin repo's
 *  copy of that contract).
 *  `packages/client/dist/index.d.ts` is REBUILT, never hand-edited. */
export type ErrorHint = SafetyBlockHint | PolicyBlockHint | CreditsHint | InputRefusedHint | QueueTimeoutHint | RequestRefusedHint | InputUnusableHint

/** A credits refusal code as a route sends it; anything else is not passed on. */
const CREDITS_CODE_RE = /^[a-z0-9_]{1,64}$/

/** A handler's credits refusal, read off the thrown error (or anything on its
 *  `cause` chain): a duck-typed `failureHint: { kind: "credits", code }` own
 *  property, which survives the plugin boundary where a class would not.
 *  Returns a FRESH object of exactly those two fields (and, for a wallet
 *  decline that said why, its kept reason and offer) — the column reaches
 *  non-admins verbatim, so nothing else the thrower attached may ride along.
 *  A malformed hint (other kind, a code that is not a plain token) is null.
 *  Never throws: the worker calls it before it marks the row failed and
 *  refunds, so a throwing getter or Proxy anywhere on the chain reads as "no
 *  hint" rather than aborting that path. */
export function creditsHintOf(err: unknown): CreditsHint | null {
  try {
    let cur: unknown = err
    for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
      const hint = (cur as { failureHint?: unknown }).failureHint
      if (typeof hint === "object" && hint !== null) {
        const { kind, code } = hint as { kind?: unknown; code?: unknown }
        if (kind === "credits" && typeof code === "string" && CREDITS_CODE_RE.test(code)) {
          // The wallet's reason and offer ride only with its own code, read again by the shared rules.
          return { kind: "credits", code, ...walletRefusalFields(walletRefusalOfReply(hint)) }
        }
      }
      cur = (cur as { cause?: unknown }).cause
    }
    return null
  } catch {
    return null
  }
}

const QUEUE_TIMEOUT_REASONS: ReadonlySet<QueueTimeoutHint["reason"]> = new Set(["timeout", "lost", "live-wait"])

/** A wait for a concurrency slot that ran out, read off the thrown error (or
 *  anything on its `cause` chain): a duck-typed `failureHint: { kind:
 *  "queue-timeout", reason, waitedMinutes }` (`LaneWaitTimeoutError`,
 *  lib/concurrency-lanes/errors.ts). Returns a FRESH object of exactly those
 *  three fields — `reason` one of the closed set, `waitedMinutes` a whole,
 *  non-negative number — so nothing else the thrower attached reaches the
 *  column. Anything malformed is null. Never throws, like `creditsHintOf`. */
export function queueTimeoutHintOf(err: unknown): QueueTimeoutHint | null {
  try {
    let cur: unknown = err
    for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
      const hint = (cur as { failureHint?: unknown }).failureHint
      if (typeof hint === "object" && hint !== null) {
        const { kind, reason, waitedMinutes } = hint as { kind?: unknown; reason?: unknown; waitedMinutes?: unknown }
        if (
          kind === "queue-timeout" &&
          typeof reason === "string" && QUEUE_TIMEOUT_REASONS.has(reason as QueueTimeoutHint["reason"]) &&
          typeof waitedMinutes === "number" && Number.isFinite(waitedMinutes)
        ) {
          return { kind: "queue-timeout", reason: reason as QueueTimeoutHint["reason"], waitedMinutes: Math.max(0, Math.floor(waitedMinutes)) }
        }
      }
      cur = (cur as { cause?: unknown }).cause
    }
    return null
  } catch {
    return null
  }
}

const INPUT_UNUSABLE_REASONS: ReadonlySet<InputUnusableHint["reason"]> = new Set(["no-sound", "image", "too-large"])

/** An input file we refused from what it is, read off the thrown error (or
 *  anything on its `cause` chain): a duck-typed `failureHint: { kind:
 *  "input-unusable", reason }` (the separation's refusals,
 *  providers/audio/separable-audio.ts). Returns a FRESH object of exactly those
 *  two fields, `reason` one of the closed set; anything malformed is null.
 *  Never throws, like `creditsHintOf`. */
export function inputUnusableHintOf(err: unknown): InputUnusableHint | null {
  try {
    let cur: unknown = err
    for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
      const hint = (cur as { failureHint?: unknown }).failureHint
      if (typeof hint === "object" && hint !== null) {
        const { kind, reason } = hint as { kind?: unknown; reason?: unknown }
        if (kind === "input-unusable" && typeof reason === "string" && INPUT_UNUSABLE_REASONS.has(reason as InputUnusableHint["reason"])) {
          return { kind: "input-unusable", reason: reason as InputUnusableHint["reason"] }
        }
      }
      cur = (cur as { cause?: unknown }).cause
    }
    return null
  } catch {
    return null
  }
}

/** Constructor for the policy arm, so no call site hand-writes the literal
 *  `kind` (the way a mistyped discriminant silently falls through every
 *  reader's `switch` to "unknown failure"). */
export function policyBlockHint(
  policyId: string,
  reason: string,
  hookPoint: "request" | "result",
  opts?: { readonly creditsKept?: boolean },
): PolicyBlockHint {
  return { kind: "policy-block", policyId, reason, hookPoint, ...(opts?.creditsKept === true ? { creditsKept: true as const } : {}) }
}

/** Whether a job's hint says its blocked result kept its charge. */
export function isKeptChargeHint(hint: unknown): boolean {
  return (
    typeof hint === "object" && hint !== null
    && (hint as { kind?: unknown }).kind === "policy-block"
    && (hint as { creditsKept?: unknown }).creditsKept === true
  )
}

/** The hint of a thrown policy block (`JobBlockedError`) anywhere on the error's
 *  `cause` chain: a request a policy refused while a job was running (the
 *  content guard at a worker's prompt funnel), carried like any other policy
 *  block. `reason` is the block's user-safe sentence, never its machine text. */
export function jobBlockHintOf(err: unknown): PolicyBlockHint | null {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && cur !== null && typeof cur === "object"; depth++) {
    const block = jobBlockOf(cur)
    if (block) return policyBlockHint(block.policyId, block.message, "request")
    cur = (cur as { cause?: unknown }).cause
  }
  return null
}

/** The hint when the thrown error (or anything on its `cause` chain) says the
 *  provider refused the request as it was sent: a duck-typed
 *  `requestRefused === true` own property (`KieError.requestRefused`, or a
 *  plugin's error carrying the same flag across the plugin boundary, when its
 *  run failed on such a child), with `requestRefusedSubject: "input_video"`
 *  beside it when the refusal names the clip, kept only when the clip is what can
 *  change on this job: it sent a video (`sentVideoInput`, the gate the input-refused
 *  arm has) and the words leave nothing else (`refusalLeavesOnlyTheClip`). A FRESH
 *  object of exactly those fields, as `creditsHintOf`'s; never throws, for the same
 *  reason. */
export function requestRefusedHintOf(err: unknown, jobInput?: unknown): RequestRefusedHint | null {
  try {
    let cur: unknown = err
    for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
      const { requestRefused, requestRefusedSubject } = cur as { requestRefused?: unknown; requestRefusedSubject?: unknown }
      if (requestRefused === true) {
        const namesClip =
          requestRefusedSubject === "input_video" && sentVideoInput(jobInput) && refusalLeavesOnlyTheClip(providerErrorText(cur), jobInput)
        return namesClip ? { kind: "request-refused", subject: "input_video" } : { kind: "request-refused" }
      }
      cur = (cur as { cause?: unknown }).cause
    }
    return null
  } catch {
    return null
  }
}

/** Constructor for the input-refused arm (same reason as `policyBlockHint`). */
export function inputRefusedHint(): InputRefusedHint {
  return { kind: "input-refused", subject: "input_video" }
}

/** True when the thrown error (or anything on its `cause` chain) says the
 *  provider refused the input video: a duck-typed `inputVideoRefused === true`
 *  own property (`KieError.inputVideoRefused`, or a plugin's error carrying
 *  the same flag across the plugin boundary). Never throws, for the same
 *  reason as `creditsHintOf`. */
export function inputVideoRefusedOf(err: unknown): boolean {
  try {
    let cur: unknown = err
    for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
      if ((cur as { inputVideoRefused?: unknown }).inputVideoRefused === true) return true
      cur = (cur as { cause?: unknown }).cause
    }
    return false
  } catch {
    return false
  }
}

/** True when the thrown error (or anything on its `cause` chain) says the
 *  provider refused one of the job's INPUT IMAGES as possibly copyrighted: a
 *  duck-typed `inputImageRefused === true` own property
 *  (`KieError.inputImageRefused`, or a plugin's error carrying the same flag).
 *  Not gated on the payload like the video flag: the provider's wording names
 *  the input image explicitly. Never throws. */
export function inputImageRefusedOf(err: unknown): boolean {
  try {
    let cur: unknown = err
    for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
      if ((cur as { inputImageRefused?: unknown }).inputImageRefused === true) return true
      cur = (cur as { cause?: unknown }).cause
    }
    return false
  } catch {
    return false
  }
}

/** True when the thrown error (or anything on its `cause` chain) says the
 *  provider's own words named the PROMPT in a content-policy refusal: a
 *  duck-typed `promptRefused === true` own property (`KieError.promptRefused`,
 *  or a plugin's error carrying the same flag). Never throws. */
export function promptRefusedOf(err: unknown): boolean {
  try {
    let cur: unknown = err
    for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
      if ((cur as { promptRefused?: unknown }).promptRefused === true) return true
      cur = (cur as { cause?: unknown }).cause
    }
    return false
  } catch {
    return false
  }
}

/** True when the thrown error (or anything on its `cause` chain) says the
 *  provider's own words blamed the GENERATED AUDIO in a content-policy refusal:
 *  a duck-typed `audioRefused === true` own property (`KieError.audioRefused`,
 *  or a plugin's error carrying the same flag). Never throws. */
export function audioRefusedOf(err: unknown): boolean {
  try {
    let cur: unknown = err
    for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
      if ((cur as { audioRefused?: unknown }).audioRefused === true) return true
      cur = (cur as { cause?: unknown }).cause
    }
    return false
  } catch {
    return false
  }
}

const nonBlank = (v: unknown): boolean => typeof v === "string" && v.trim() !== ""

/** True when the job's payload sent a video to the provider: a source video
 *  (`videoUrl` — video-to-video, motion transfer, retake…) or a reference
 *  video (`referenceVideoUrl` / `referenceVideoUrls` — the multi-reference
 *  video models). The worker marks an input-video refusal only on such a
 *  job: the provider's file-level wording is generic, and a job that sent no
 *  video has no input video to blame. */
export function sentVideoInput(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false
  const d = data as { videoUrl?: unknown; referenceVideoUrl?: unknown; referenceVideoUrls?: unknown }
  return (
    nonBlank(d.videoUrl) ||
    nonBlank(d.referenceVideoUrl) ||
    (Array.isArray(d.referenceVideoUrls) && d.referenceVideoUrls.some(nonBlank))
  )
}

export function errorHintFor(
  block: SafetyBlock,
  retried: boolean,
  opts?: { inputVideoRefused?: boolean; inputImageRefused?: boolean; promptRefused?: boolean; audioRefused?: boolean },
): SafetyBlockHint {
  const hint: SafetyBlockHint = block.fallback
    ? { kind: "safety-block", class: block.class, retried, suggestedProvider: block.fallback }
    : { kind: "safety-block", class: block.class, retried }
  if (opts?.inputVideoRefused) return { ...hint, subject: "input_video" }
  // Only a copyright block names an input image (KieError sets the flag only
  // beside that class); a stray flag on another class is not passed on.
  if (opts?.inputImageRefused && block.class === "copyright") return { ...hint, subject: "input_image" }
  if (opts?.promptRefused) return { ...hint, subject: "prompt" }
  if (opts?.audioRefused) return { ...hint, subject: "audio" }
  return hint
}

/** The `jobs.error_hint` for a provider's refusal of a job, or null when it was
 *  not one: a classified content-policy block (naming the input video or the
 *  input image when the provider refused that, else the prompt or the generated
 *  audio when the provider's words named it), else a refused input video
 *  with no class, else a refused request. The
 *  ONE mapping shared by every writer that fails a job on a provider's
 *  verdict — the worker's catch path and the reconcile path (a job re-picked
 *  after a worker restart is failed there, and must carry the same hint).
 *  `inputVideoRefused` is already gated on the job having sent a video
 *  (`inputVideoRefusedOf(err) && sentVideoInput(data)`). */
export function refusalHintFor(
  block: SafetyBlock | null,
  retried: boolean,
  inputVideoRefused: boolean,
  inputImageRefused = false,
  requestRefused: RequestRefusedHint | null = null,
  promptRefused = false,
  audioRefused = false,
): SafetyBlockHint | InputRefusedHint | RequestRefusedHint | null {
  if (block) return errorHintFor(block, retried, { inputVideoRefused, inputImageRefused, promptRefused, audioRefused })
  if (inputVideoRefused) return inputRefusedHint()
  return requestRefused
}

/** True when the job's payload sent an audio file to the provider: the
 *  driving audio of a lip-sync or an audio-driven video (`audioUrl` /
 *  `audioUrls`) or a reference audio (`referenceAudioUrl` /
 *  `referenceAudioUrls`). A provider's safety refusal does not say which
 *  input it judged, so the message names the audio among the things to change
 *  only on such a job. */
export function sentAudioInput(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false
  const d = data as { audioUrl?: unknown; audioUrls?: unknown; referenceAudioUrl?: unknown; referenceAudioUrls?: unknown }
  return (
    nonBlank(d.audioUrl) ||
    nonBlank(d.referenceAudioUrl) ||
    (Array.isArray(d.audioUrls) && d.audioUrls.some(nonBlank)) ||
    (Array.isArray(d.referenceAudioUrls) && d.referenceAudioUrls.some(nonBlank))
  )
}

/** The model a job runs under, read off its payload (the BullMQ data or the
 *  `jobs.input_data` request — same keys): `model` wins when set — the
 *  synthetic LoRA model, or, on a workflow run, the image-to-image sibling a
 *  reference swapped to (the workflow engine's payload-builder sends it there
 *  and keeps `provider` as the model the user picked) — then `resolvedModel`,
 *  the model the worker runs as the single-node route records it (on
 *  `input_data` only: the sibling or the LoRA model its queue payload sends,
 *  or, for an edit of a base, the sibling the worker swaps the payload's
 *  text-to-image model to — so the two reads can name the two members of a
 *  pair, which share one safety policy, pinned in @nodaro/shared's
 *  safety-retry-policy test), else `provider` (the route enqueue shape). */
export function jobModelIdOf(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null
  const { model, resolvedModel, provider } = data as { model?: unknown; resolvedModel?: unknown; provider?: unknown }
  if (typeof model === "string") return model
  if (typeof resolvedModel === "string") return resolvedModel
  return typeof provider === "string" ? provider : null
}

/** True iff the thrown error ITSELF vouches that its `message` is user-safe:
 *  a strict `userSafeMessage === true` own property. A plugin handler that
 *  fails a job with a fixed sentence of its own (and `contentPolicyClass` for
 *  the hint) sets it so the worker keeps that sentence instead of the generic
 *  `safetyBlockMessage` — whose "adjust the prompt" advice is wrong for a run
 *  whose prompt the user never wrote.
 *
 *  Read on the TOP-LEVEL error only, never the `cause` chain: the text kept is
 *  the top-level message, and a marker on a cause would vouch for a wrapper's
 *  text nobody checked. Never throws (a throwing getter or Proxy reads as "not
 *  marked"). The worker honours it for plugin-served job types only. */
export function hasUserSafeMessage(err: unknown): boolean {
  try {
    return err instanceof Error && Object.hasOwn(err, "userSafeMessage")
      && (err as { userSafeMessage?: unknown }).userSafeMessage === true
  } catch {
    return false
  }
}

/** User-facing message for a FINAL `safety`-class block only — copyright and
 *  likeness blocks are deterministic and never retried, so they keep KIE's
 *  existing `CONTENT_POLICY_MESSAGES` text unchanged. `retried` must reflect
 *  what actually happened: a model without the stochastic flag gets ONE
 *  attempt, and its message must not claim a retry. `sentAudio`
 *  (`sentAudioInput` of the job's payload) adds the audio to the inputs the
 *  message suggests changing: the filter judges it too, and its refusal does
 *  not say which input it was. */
export function safetyBlockMessage(fallbackLabel?: string, retried = true, sentAudio = false): string {
  const lead = retried
    ? "The provider's safety filter blocked this output. This filter is not always consistent, so the request was retried once."
    : "The provider's safety filter blocked this output."
  return fallbackLabel
    ? `${lead} You can try the same prompt and references on ${fallbackLabel}, or adjust the prompt.`
    : sentAudio
      ? `${lead} Try adjusting the prompt, the input image or the audio.`
      : `${lead} Try adjusting the prompt or the input image.`
}

/** The catalog display label for a fallback model id, or undefined when the
 *  id isn't a real catalog entry. */
export function fallbackLabelOf(modelId: string): string | undefined {
  return getModel(modelId)?.label
}
