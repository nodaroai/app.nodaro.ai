/**
 * KIE.ai API Client - Core HTTP + polling logic
 *
 * Extracted from services/kie-ai.ts. Provides the low-level API client
 * used by all KIE provider modules (image, video, audio).
 *
 * API docs: https://docs.kie.ai/
 * Base URL: https://api.kie.ai
 * Auth: Bearer token (KIE_API_KEY)
 */

import { config, hasCredits } from "../../lib/config.js"
import { MAX_POLL_ATTEMPTS_VIDEO, pollDelay } from "./poll-delay.js"
import { PLATFORM_CAPACITY_MESSAGE } from "../../lib/llm-platform-exhaustion.js"
import { requireProviderKey, MissingProviderKeyError } from "../provider-keys.js"
import { isWorkerDraining, DrainAbortError } from "../../lib/worker-drain.js"
import { sleep as delay } from "../../lib/sleep.js"
import { throwIfJobCancelled } from "../../lib/job-cancellation.js"
import { fireOnTaskCreated } from "../../lib/reconcile/fire-on-task-created.js"
import { providerFetch, readUserSafeMessage, type EgressMeta } from "../egress.js"
import { providerDeadline, readProviderAnswer } from "../transport-error.js"
import { POLL_MISSED, pollDrops, pollRead, pollReadText } from "../poll-read.js"
import { applyProviderSafety, kieSafetyEntry } from "../../lib/provider-safety.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { aspectRatioRefusalSentence, requestedAspectRatioOf } from "./aspect-ratio-sentence.js"
import type { ReconcileOpts } from "../provider.interface.js"
import type { RunFailureClass } from "../../lib/run-failure-class.js"
import { checkKieSend, kieSendInert } from "../../lib/content-check-send.js"
import { kieSendContext, type KieSendCheck } from "./content-check-fields.js"
import { VEO_EXTEND_TIER, type VeoExtendTier } from "@nodaro/shared/models"

const DEBUG = config.NODE_ENV === "development"

// =============================================================================
// CONSTANTS
// =============================================================================

/** THE KIE host for every lane, media and LLM alike. Overridable via
 *  KIE_API_BASE_URL — see the note there before pointing it anywhere. */
export const KIE_API_BASE = config.KIE_API_BASE_URL
export const POLL_INTERVAL_MS = 2000 // Used by kling3-client
// With exponential backoff: ~15 min total for 120 attempts
export const MAX_POLL_ATTEMPTS = 120
export { MAX_POLL_ATTEMPTS_VIDEO }
// Kling AI Avatar 2.0 accepts up to 5min audio; KIE warns long generations
// can take "tens of minutes". 360 attempts × ~10s cap ≈ 1 hour ceiling.
export const MAX_POLL_ATTEMPTS_LIP_SYNC_LONG = 360

// =============================================================================
// ERROR SANITIZATION (Cloud edition: don't expose "KIE.ai" to customers)
// =============================================================================

/**
 * Custom error class that carries both sanitized message (for UI) and internal details (for logs/debugging).
 * The `message` property is user-friendly, while `internalDetails` contains the raw KIE.ai error.
 */
/** Friendly fail-fast for keyless self-hosts hitting KIE-direct handlers
 *  (suno, special models, ...) that bypass the registry — a raw KIE 401 told
 *  the operator nothing about WHERE the key goes. */
export function requireKieKey(label: string): void {
  requireProviderKey(config.KIE_API_KEY, "KIE_API_KEY", label)
}

export class KieError extends Error {
  public readonly internalDetails: string
  public readonly context: string
  /** True when KIE reported a TERMINAL `state:"fail"` for the task (as opposed
   *  to a timeout / transient / network error). Reconcile keys off this to
   *  fail-fast + refund instead of bumping toward the 18-attempt exhaustion.
   *  The raw failCode/failMsg stay in `internalDetails` (and are logged). */
  public readonly isUpstreamFailure: boolean
  /** True when the terminal failure was classified as a content-policy
   *  failure (copyright/IP, public figure/celebrity likeness, moderation —
   *  see `classifyContentPolicy`). A SUBSET of `isUpstreamFailure` — always
   *  implies it, never the reverse. This property name is a duck-typed
   *  cross-repo contract (the private plugin toolkit's `isContentPolicyError`
   *  checks `err.contentPolicy === true`) — do not rename. */
  public readonly contentPolicy: boolean
  /** Which kind of content block, when `contentPolicy` is true; null otherwise.
   *  Additive beside the boolean — the boolean is the cross-repo contract. */
  public readonly contentPolicyClass: ContentPolicyClass | null
  /** True when the provider refused the INPUT VIDEO itself — not the prompt,
   *  a reference image or the output (see `isInputVideoRefusal`). Independent
   *  of `contentPolicyClass`: a refusal can carry a class (copyright) or none.
   *  Read duck-typed by `lib/safety-block.ts` (`inputVideoRefusedOf`) to mark
   *  the job's `error_hint`; this flag never changes the user-facing message
   *  (a copyright refusal of the input video gets its own sentence from
   *  `copyrightSubjectOf`, decided on the text, not on this flag). */
  public readonly inputVideoRefused: boolean
  /** True when the provider refused one of the INPUT IMAGES as possibly
   *  copyrighted ("the input image may be related to copyright
   *  restrictions") — not the prompt or the output. Only ever set beside
   *  `contentPolicyClass: "copyright"` (see `copyrightSubjectOf`). Read
   *  duck-typed by `lib/safety-block.ts` (`inputImageRefusedOf`) to name the
   *  input on the job's `error_hint` (`subject: "input_image"`). */
  public readonly inputImageRefused: boolean
  /** True when the provider refused the REQUEST as it was sent: a 400/422 that
   *  named a fault of the request, so the same inputs are refused again (see
   *  `createSanitizedError`). Never a content block, a failed upload or a bare
   *  "Generation failed". Read duck-typed by `lib/safety-block.ts`
   *  (`requestRefusedHintOf`) to mark the job's `error_hint`, so whatever wraps this
   *  job (a plugin's run) can say the same; this flag never changes the
   *  user-facing message. */
  public readonly requestRefused: boolean
  /** What a refused request's words name, when they name the input video as the
   *  fault: the input that has to change. Read duck-typed beside
   *  `requestRefused`. Null otherwise. */
  public readonly requestRefusedSubject: "input_video" | null
  /** True when a content-policy refusal's own words name the PROMPT (see
   *  `createUpstreamFailureError`): changing the prompt is the fix. Read
   *  duck-typed by `lib/safety-block.ts` (`promptRefusedOf`) to name it on the
   *  job's `error_hint` (`subject: "prompt"`); this flag never changes the
   *  user-facing message. */
  public promptRefused = false
  /** True when a content-policy refusal's own words blame the GENERATED AUDIO
   *  (see `blamesGeneratedAudio`), not the picture. Read duck-typed by
   *  `lib/safety-block.ts` (`audioRefusedOf`) to name it on the job's
   *  `error_hint` (`subject: "audio"`); this flag never changes the user-facing
   *  message. */
  public audioRefused = false
  /** True when the provider ended the TASK with its own timeout code (see
   *  `createUpstreamFailureError`): its side gave up, nothing was produced, and
   *  the same request sent again can run. Never set for an HTTP-level timeout on
   *  a create or poll call, where the task may still be running. Read by
   *  `isProviderTaskTimeout`; this flag never changes the user-facing message. */
  public providerTaskTimeout = false
  /** Whose fault the failure is, in the platform's neutral classes
   *  (lib/run-failure-class.ts `runFailureClassOf` reads it): decided where
   *  the error is built (`createSanitizedError`, `createUpstreamFailureError`),
   *  from the provider's status and words. "unknown" when nothing decided it.
   *  This flag never changes the user-facing message, a retry or a refund. */
  public failureClass: RunFailureClass = "unknown"

  constructor(
    sanitizedMessage: string,
    internalDetails: string,
    context: string,
    isUpstreamFailure = false,
    contentPolicy = false,
    contentPolicyClass: ContentPolicyClass | null = null,
    inputVideoRefused = false,
    inputImageRefused = false,
    requestRefused = false,
    requestRefusedSubject: "input_video" | null = null,
  ) {
    super(sanitizedMessage)
    this.name = "KieError"
    this.internalDetails = internalDetails
    this.context = context
    this.isUpstreamFailure = isUpstreamFailure
    this.contentPolicy = contentPolicy
    this.contentPolicyClass = contentPolicy ? contentPolicyClass : null
    this.inputVideoRefused = inputVideoRefused
    this.inputImageRefused = this.contentPolicyClass === "copyright" && inputImageRefused
    this.requestRefused = requestRefused && !contentPolicy
    this.requestRefusedSubject = this.requestRefused ? requestRefusedSubject : null
    this.failureClass = contentPolicy ? "content" : this.requestRefused ? "request" : "unknown"
  }

  /** Get full error message including internal details (for logging/debugging) */
  getFullMessage(): string {
    return `[${this.context}] ${this.message} | Internal: ${this.internalDetails}`
  }
}

/** The upstream status a KIE call answered with. `string` because KIE's
 *  `failCode` is typed as one; "no_code" and friends simply never parse. */
export type UpstreamStatus = number | string | null | undefined

/**
 * True for the two statuses that mean "the REQUEST was wrong", not "the
 * provider had a bad minute": 400 and 422. Everything else — 5xx, 429 (already
 * claimed by the rate-limit branch), 401/403 (our key, not the user's inputs),
 * a missing/unparseable code — is left alone, so a status we cannot read can
 * never turn a transient into a permanent verdict.
 */
export function isRequestRejectStatus(status: UpstreamStatus): boolean {
  const n = typeof status === "number" ? status : Number.parseInt(String(status ?? ""), 10)
  return n === 400 || n === 422
}

/**
 * KIE's catch-all failure sentences: the provider failed the task and gave NO
 * reason. Matched against the WHOLE of the provider's own words (anchored), so
 * a generic opening followed by an actual reason ("Generation failed: duration
 * must be…") is never treated as reasonless. `Unknown error` is pollKieTask's
 * own default for a fail with no `failMsg`; an empty message also matches.
 * Prod 2026-10-26, job 4064e12e: `[400] Generation failed. Please try again later.`
 */
const GENERIC_PROVIDER_FAILURE_RE =
  /^(?:(?:generation|task|request) failed|unknown error)?(?:[.,!:]?\s*(?:please\s+)?try again(?:\s+later)?)?[.!]?$/i

/**
 * KIE's own failures that also name no fault of the request, whatever their
 * status: whole sentences seen in production (job c05ccfd7; logs, October 2026).
 * Each new one is added here: a 400/422 otherwise reads as a refused request.
 */
const NO_FAULT_PROVIDER_FAILURE_RE =
  /^(?:something went wrong\. please try again, or change your input files or prompt\.?|generate playground failed, task id is blank|record result error)$/i

/**
 * KIE could not load a file it was sent, whatever the status: "[400] upload
 * failed" (prod 2026-10-31 and 2026-11-01: each succeeded on the same request
 * moments later), "[400] Image fetch failed. Check access settings…", and
 * "[400] File processing failed" when it goes on to ask to check the link
 * (staging, 2026-10-20). Neither a refused request nor a refused clip.
 */
const MEDIA_LOAD_FAILED_RE =
  /\b(?:upload|image fetch) failed\b|\bfile processing failed\b.*\b(?:check the url|asset link|re-?upload)\b/i

/** A refused request's words naming the input video as the fault: its length, its
 *  size, or no character found in it. The field's name alone is no fault of the
 *  clip ("video_url is required"). */
const REFUSED_INPUT_VIDEO_RE =
  /video_urls?\b[^.]*\b(?:duration|length|long|size|seconds)\b|\bvideo_\d+ duration\b|\bduration of the video\b|\b(?:input|reference) video (?:duration|must)\b|\bvideo pixel count\b|\bno valid characters detected in the video\b/i

/** A content refusal's words blaming the audio the model made: "the generated
 *  audio may involve copyright restrictions", "the output audio may be related to
 *  copyright restrictions" (the video supplier's measured refusal, decided
 *  2026-11-30), or that refusal's own code (`OutputAudioSensitiveContentDetected`)
 *  when it reaches the text. Deliberately these only: a refusal about the video
 *  or a picture that mentions its sound, or the audio it was sent ("input
 *  audio"), is not this. */
const GENERATED_AUDIO_RE = /\b(?:generated|output) audio\b|\bOutputAudioSensitiveContent/i

/** A content refusal's words naming the prompt (the plural counts: reading too
 *  much here errs toward treating it as the prompt's fault). */
const PROMPT_RE = /\bprompts?\b/i

/** True when a content refusal's words name the prompt (`PROMPT_RE`): the one
 *  test behind `subject: "prompt"` on the default route and a routed one. */
export function namesPrompt(words: string): boolean {
  return PROMPT_RE.test(words)
}

/** True when a content refusal's words blame the audio the model made
 *  (`GENERATED_AUDIO_RE`): the one test behind `subject: "audio"` on the default
 *  route (`createUpstreamFailureError`) and a routed one
 *  (`lib/routed-content-refusal.ts`). Read only on a refusal of content. */
export function blamesGeneratedAudio(words: string): boolean {
  return GENERATED_AUDIO_RE.test(words)
}

/** The provider's own words inside one of our wrapped internal messages:
 *  `task failed: [400] <failMsg>` (pollKieTask), or
 *  `<op> error (code 422): {"code":422,"msg":"<msg>",…}` and
 *  `<op> failed: 422 - {"code":422,"msg":"<msg>",…}` (createTask paths).
 *  Anything else is returned trimmed, as is. */
function providerWordsOf(internalMessage: string): string {
  const polled = /^task failed:\s*\[[^\]]*\]\s*([\s\S]*)$/i.exec(internalMessage)
  if (polled) return polled[1]!.trim()
  const brace = internalMessage.indexOf("{")
  if (brace !== -1 && /(?:\(code \d+\):|failed: \d+ -)\s*\{/.test(internalMessage)) {
    try {
      const body = JSON.parse(internalMessage.slice(brace)) as { msg?: unknown; message?: unknown }
      const msg = typeof body.msg === "string" ? body.msg : typeof body.message === "string" ? body.message : null
      if (msg !== null) return msg.trim()
    } catch {
      // Not JSON after all: fall through to the raw text.
    }
  }
  return internalMessage.trim()
}

/** True when a failure carries only the provider's generic sentence: no named
 *  parameter, limit or policy. Exported for tests. */
export function isGenericProviderFailure(internalMessage: string): boolean {
  const words = providerWordsOf(internalMessage).replace(/\s+/g, " ")
  return GENERIC_PROVIDER_FAILURE_RE.test(words) || NO_FAULT_PROVIDER_FAILURE_RE.test(words)
}

/**
 * Create a sanitized error for user display while logging full details.
 * In cloud edition, we don't want to expose "KIE.ai" provider name to customers.
 * Returns a KieError that carries both the sanitized message and internal details.
 */
export function createSanitizedError(
  internalMessage: string,
  context: string,
  isUpstreamFailure = false,
  contentPolicy = false,
  opts?: {
    userSafeMessage?: string | null
    upstreamStatus?: UpstreamStatus
    inputVideoRefused?: boolean
    /** The aspect ratio the request chose (`requestedAspectRatioOf`), named in the sentence for a
     *  ratio the model refused when it is one as a person picks it ("3:2"). `null`: the request is in
     *  hand and names none; left out: no request in hand, so the ratio the provider's words say it was
     *  sent is named instead. */
    requestedAspectRatio?: string | null
  },
): KieError {
  const inputVideoRefused = opts?.inputVideoRefused === true
  // Log the full internal error for debugging (visible in Railway logs)
  console.error(
    `[KIE.ai INTERNAL ERROR] ${context}: ${internalMessage}`
  )

  // A10: a proxy/decorator may mark a message user-safe STRUCTURALLY (via the
  // egress `observe` hook → readUserSafeMessage). When marked, honor it verbatim
  // — the proxy is the sole author of that text, so it needs no sanitizing.
  // Our own checks mark their sentence the same way when they write it from
  // facts in hand (a picture too wide for the model: video.ts).
  // Unmarked (the default: no decorator) sanitizes exactly as before. A blank
  // mark is not a mark.
  const marked = opts?.userSafeMessage
  if (typeof marked === "string" && marked.trim()) {
    return new KieError(marked, internalMessage, context, isUpstreamFailure, contentPolicy, null, inputVideoRefused)
  }

  // Whose fault this is (`KieError.failureClass`), decided beside the sentence:
  // each branch below names its class. A status-only provider fault (5xx) and a
  // task the provider failed are the provider's; a call that timed out is not
  // known yet (the task may still be running).
  const serverStatus = isServerErrorStatus(opts?.upstreamStatus)
  let failureClass: RunFailureClass

  // Parse specific error patterns and return user-friendly messages
  const lowerMsg = internalMessage.toLowerCase()

  let sanitizedMessage: string
  // The provider's status says the request was refused (`KieError.requestRefused`):
  // each branch that names a fault of the request claims it. A timeout, our key,
  // a rate limit, our balance, a content block, a failed upload and a catch-all
  // sentence never do, whatever the status.
  const rejectStatus = isRequestRejectStatus(opts?.upstreamStatus)
  let requestRefused = false

  if (
    lowerMsg.includes("aspect_ratio") ||
    lowerMsg.includes("aspect ratio")
  ) {
    requestRefused = rejectStatus
    failureClass = "request"
    // The ratio the request chose and the ratios the model takes, or the picture's shape
    // when the provider's words name a range (aspect-ratio-sentence.ts).
    sanitizedMessage = aspectRatioRefusalSentence(providerWordsOf(internalMessage), opts?.requestedAspectRatio)
  } else if (
    lowerMsg.includes("timed out") ||
    lowerMsg.includes("timeout")
  ) {
    sanitizedMessage = "Generation timed out. Please try again."
    failureClass = isUpstreamFailure ? "provider" : "in-provider"
  } else if (
    lowerMsg.includes("not configured") ||
    lowerMsg.includes("api_key")
  ) {
    // "Contact support" is a SaaS answer. On a self-host the operator IS
    // support, and the fix is a key in their own .env — so say that instead
    // (community grind, 2026-08-13). Cloud keeps the original wording, where a
    // missing key really is ours to fix.
    sanitizedMessage = hasCredits()
      ? "Service is not properly configured. Please contact support."
      : new MissingProviderKeyError("KIE_API_KEY").message
    failureClass = "provider"
  } else if (
    lowerMsg.includes("rate limit") ||
    lowerMsg.includes("quota") ||
    lowerMsg.includes("429")
  ) {
    sanitizedMessage =
      "Service is temporarily busy. Please try again in a moment."
    failureClass = "provider"
  } else if (
    lowerMsg.includes("credits insufficient") ||
    lowerMsg.includes("insufficient credits") ||
    lowerMsg.includes("insufficient balance") ||
    (lowerMsg.includes("balance") && lowerMsg.includes("top up"))
  ) {
    // OUR KIE.ai account is drained — nothing to do with the user's Nodaro
    // credits (the worker refunds those). The generic retry fallback hid this
    // in prod (job 3b2f644d): the user saw "try again" while every KIE-routed
    // generation was failing. Distinct message + a greppable [ALERT] marker so
    // an empty provider balance is diagnosable from Railway logs at a glance.
    // Staging and production print the same line, so it names the
    // environment: an operator can tell which deployment's traffic hit it.
    console.error(
      `[ALERT] KIE.ai account balance exhausted — top up required (env: ${getRuntimeEnv()}, context: ${context})`
    )
    sanitizedMessage =
      PLATFORM_CAPACITY_MESSAGE
    failureClass = "provider"
  } else if (
    lowerMsg.includes("invalid") ||
    lowerMsg.includes("validation")
  ) {
    requestRefused = rejectStatus
    sanitizedMessage =
      "Invalid input parameters. Please check your settings and try again."
    failureClass = requestRefused ? "request" : serverStatus ? "provider" : "unknown"
  } else if (lowerMsg.includes("not support")) {
    requestRefused = rejectStatus
    sanitizedMessage =
      "This operation is not supported with the current provider."
    failureClass = requestRefused ? "request" : serverStatus ? "provider" : "unknown"
  } else if (
    // BEFORE the file-size group, which "cannot exceed" / "too long" would
    // otherwise claim: a prompt over the model's character cap has nothing to do
    // with a file, and telling the user to "use a shorter or smaller file" when
    // no file exists is advice they cannot act on. KIE phrases it
    // `{"code":500,"msg":"The text length cannot exceed the maximum limit"}`
    // (three z-image runs, prod 2026-09-07 — reported as an oversized upload).
    lowerMsg.includes("text length") ||
    lowerMsg.includes("prompt is too long") ||
    lowerMsg.includes("prompt length") ||
    lowerMsg.includes("prompt exceeds")
  ) {
    // "too long" is deliberate wording: it is one of the INPUT_LIMIT_PATTERNS
    // in lib/mcp/tools/_job-error.ts, so this stays NON-retryable — re-running
    // the same prompt fails identically.
    requestRefused = rejectStatus
    sanitizedMessage =
      "That prompt is too long for this model. Shorten it, or pick a model with a larger prompt limit."
    failureClass = "request"
  } else if (
    // "exceed(s)" covers "exceeds", "cannot exceed" and KIE's Kling 4 combined
    // reference cap, `{"code":422,"msg":"video_urls total duration must not
    // exceed 30 seconds"}` (refused at createTask, 2026-10-27), which used to
    // fall through to the generic "rejected these settings". Not "exceeded":
    // "max retries exceeded" and the like are no input limit.
    /\bexceeds?\b/.test(lowerMsg) ||
    lowerMsg.includes("too long") ||
    lowerMsg.includes("too large") ||
    lowerMsg.includes("file size") ||
    lowerMsg.includes("duration limit")
  ) {
    requestRefused = rejectStatus
    sanitizedMessage =
      "Input file exceeds the size or duration limit. Please use a shorter or smaller file."
    failureClass = "request"
  } else if (
    // BEFORE the generic content-policy group: "copyright violation" must get
    // this message, not the "violat" match below. KIE's copyright failMsg says
    // "restrictions", not "violation", so without these patterns it fell to the
    // generic "please try again" fallback — actively wrong advice, the block is
    // deterministic on the same inputs (prod report 2026-08-03). ONE vocabulary
    // with the classifier (`COPYRIGHT_RE`): a wording it learns is learned here.
    COPYRIGHT_RE.test(internalMessage)
  ) {
    // The provider named the INPUT (a picture or a video it was sent), not
    // the output: rephrasing the prompt cannot help, so say which input.
    const subject = copyrightSubjectOf(internalMessage)
    sanitizedMessage = subject
      ? INPUT_COPYRIGHT_MESSAGES[subject]
      : "Blocked for copyright: the provider refused this generation because the output may contain copyrighted material (recognizable characters, footage, music, or logos). Change the input image/clip or rephrase the prompt — retrying the same request will fail again."
    failureClass = "content"
  } else if (
    lowerMsg.includes("filtered") ||
    lowerMsg.includes("prohibited") ||
    lowerMsg.includes("content policy") ||
    lowerMsg.includes("safety filter") ||
    lowerMsg.includes("safety policy") ||
    // Log pull 2026-09-02 (spec §11.3): three phrasings, 10 rows, that reached
    // the generic fallback. "safety system" (4), "flagged as sensitive" (5),
    // and the weak "input was rejected" (1) — the last is safe HERE because
    // the `invalid`/`validation` branch above already claims the parameter
    // case before control reaches this group.
    lowerMsg.includes("safety system") ||
    lowerMsg.includes("flagged by the safety") ||
    // Prod 2026-10-06 (gemini-omni-flash, jobs 01deaa71 / a5c8658d): KIE relays
    // Google's own wording — "[400] Request blocked: The uploaded audio was
    // flagged by Google safety review." Neither phrase above matches it, so the
    // 400 fell to the status branch and read as "rejected these settings".
    lowerMsg.includes("safety review") ||
    lowerMsg.includes("flagged as sensitive") ||
    // M-19a: the weak signal carries the SAME parameter guard the classifier
    // uses. Relying on the `invalid`/`validation` branch above is not enough —
    // "Your input was rejected — duration out of range" matches neither, so
    // without this the two layers disagree on one string: classifier `null`
    // (retryable), sanitizer "Content policy violation" (permanent).
    (lowerMsg.includes("input was rejected") && !PARAM_REJECT_RE.test(internalMessage)) ||
    // "moderat", not "moderation": the provider says "caught by our AI
    // moderator" (prod report 2026-09-07, nano-banana-2-lite) and the noun
    // form matched nothing, so an unfixable moderation block was told to
    // "try again". Same widening in SAFETY_RE and in _job-error.ts.
    lowerMsg.includes("moderat") ||
    lowerMsg.includes("violat") ||
    lowerMsg.includes("nsfw") ||
    lowerMsg.includes("inappropriate") ||
    // "[400] The generated images appear to be unsafe. Try modifying the prompts."
    // — gpt-image-2 via KIE, seen on the 2026-09-03 staging replay of PR 9:
    // an output-side safety block that carried none of the phrases above.
    lowerMsg.includes("unsafe")
  ) {
    sanitizedMessage =
      "Content policy violation: The output was blocked by the provider's safety filter. Try modifying your prompt or input image."
    failureClass = "content"
  } else if (
    // BEFORE the request-reject status branch: KIE answers "[400] upload
    // failed" when IT could not fetch or re-upload the media it was sent, not
    // when the request was wrong. Prod 2026-10-31 (job d3736b0d) and 2026-11-01
    // (job 57c29d77): two Kling 4 runs, each told "rejected these settings…
    // will fail again", each succeeded on the same request moments later.
    MEDIA_LOAD_FAILED_RE.test(lowerMsg)
  ) {
    sanitizedMessage =
      `${context} failed: the provider couldn't load the input media. ` +
      "This is usually temporary — try again."
    failureClass = "provider"
  } else if (isRequestRejectStatus(opts?.upstreamStatus)) {
    // LAST, immediately before the generic fallback: every branch above reads
    // the provider's WORDS, this one reads its STATUS. A 400/422 means the
    // provider refused the REQUEST — deterministic on the same inputs — so the
    // generic "please try again" is actively wrong advice, and it is what 13
    // production reports got (2026-09-15 lane-G triage): seedance-2.5's
    // ratio/duration video-edit reject, its 2-30s reference-audio bound and
    // its r2v pixel-count floor, wan-3's 1-15s reference-video bound, VEO's
    // "reference to video is Fast/Lite only". Not one of them shares a keyword
    // with another, which is exactly why the keyword list keeps missing them
    // and the status does not.
    //
    // 5xx deliberately keeps the retry message: KIE answers a genuinely
    // transient internal error with a validation-shaped sentence
    // ("code 500: This field is required"), and the SAME payload succeeded
    // minutes later in production — the words lie there, the status does not.
    //
    // EXCEPT when the 4xx carries only KIE's catch-all sentence ("Generation
    // failed. Please try again later.") — prod 2026-10-26, job 4064e12e, a
    // Kling 4.0 reference video too large in pixels. KIE named no setting, so
    // "rejected these settings… will fail again" claims a verdict it never gave
    // and sends the user after duration/aspect/resolution. Say only what is
    // known. The words "gave no reason" keep MCP `retryable: false` exactly as
    // before (lib/mcp/tools/_job-error.ts) — that classification is unchanged.
    requestRefused = !isGenericProviderFailure(internalMessage)
    sanitizedMessage = isGenericProviderFailure(internalMessage)
      ? `${context} failed: the provider couldn't produce a result and gave no reason. ` +
        "It may be a temporary problem on their side, or something about the input media " +
        "(such as its size or format). Try again, or change the input media and try again."
      : `${context} failed: the provider rejected these settings for this model. ` +
      "Retrying the same request will fail again — change the settings or the input media " +
      "(duration, aspect ratio, resolution, or the reference image/video/audio) and try again."
    // A refusal with no reason given is the provider's; one naming the request is the request's.
    failureClass = requestRefused ? "request" : "provider"
  } else {
    // Generic fallback - hide all provider-specific details
    sanitizedMessage = `${context} failed. Please try again or contact support if the issue persists.`
    // A task the provider failed naming no fault of the content or the request, or a 5xx.
    failureClass = isUpstreamFailure || serverStatus ? "provider" : "unknown"
  }

  // The createTask paths classify no content, and a keyword branch above can
  // claim a content block's words ("Invalid input: NSFW…"): never a refused request.
  const refused = requestRefused && classifyContentPolicyClass(internalMessage) === null
  const err = new KieError(
    sanitizedMessage, internalMessage, context, isUpstreamFailure, contentPolicy, null, inputVideoRefused, false,
    refused, refused && REFUSED_INPUT_VIDEO_RE.test(providerWordsOf(internalMessage)) ? "input_video" : null,
  )
  // A caller's content verdict wins over the words' branch; a refused request
  // whose words a content classifier claimed is not the provider's either.
  err.failureClass = contentPolicy ? "content" : failureClass === "request" && !refused && requestRefused ? "content" : failureClass
  return err
}

/** A 5xx from the provider: its own fault, whatever its words (see the status branch above). */
function isServerErrorStatus(status: UpstreamStatus): boolean {
  const n = typeof status === "number" ? status : Number.parseInt(String(status ?? ""), 10)
  return Number.isFinite(n) && n >= 500 && n <= 599
}

/** Construct a KieError for a TERMINAL upstream provider failure (KIE reported
 *  `state:"fail"` / `successFlag` 2|3 / a callback error). Sets isUpstreamFailure
 *  so the reconcile cron fails the job fast + refunds instead of bumping it
 *  toward the 18-attempt / 90-min exhaustion. Use this at EVERY terminal-failure
 *  throw in the poll clients — a transient/timeout/no-result error must NOT use
 *  it (those should keep bumping for the next cron tick).
 *
 *  Classification happens HERE by default (W0): omitting `options` no longer
 *  means "not a content block" — it means "classify `internalMessage` for me"
 *  (`classifyContentPolicyClass`), so every client throwing through this helper
 *  gets the class + the honest message. A caller that has already classified
 *  passes `options.contentPolicy` (authoritative) and optionally
 *  `options.contentPolicyClass` / `options.userMessage` to override the message. */
export function createUpstreamFailureError(
  internalMessage: string,
  context: string,
  options?: {
    contentPolicy?: boolean
    contentPolicyClass?: ContentPolicyClass | null
    userMessage?: string
    /** The provider's own status for this failure — see isRequestRejectStatus. */
    upstreamStatus?: UpstreamStatus
    /** The provider refused the input video itself (see isInputVideoRefusal).
     *  Never inferred here from `internalMessage`: the caller decides it on the
     *  provider's bare failMsg (pollKieTask does). Default false. */
    inputVideoRefused?: boolean
    /** The aspect ratio the request chose, for the sentence when the model refused it. */
    requestedAspectRatio?: string | null
    /** The code the provider put on the failed TASK, when the caller does not
     *  pass it as `upstreamStatus` (which also words the message). Read only to
     *  recognise the provider's own task timeout — see `isProviderTaskTimeout`. */
    taskCode?: UpstreamStatus
  },
): KieError {
  const inputVideoRefused = options?.inputVideoRefused === true
  // W0: every terminal upstream failure is classified HERE, so the 9
  // non-`pollKieTask` throw sites across six client files (kie/veo in this file,
  // suno, kling3, luma, runway, kontext) all get the class + the honest message
  // — not just pollKieTask. An explicit `contentPolicy` from the caller is
  // authoritative.
  const cls: ContentPolicyClass | null =
    options?.contentPolicy === undefined
      ? (options?.contentPolicyClass ?? classifyContentPolicyClass(internalMessage))
      : options.contentPolicy
        ? (options.contentPolicyClass ?? classifyContentPolicyClass(internalMessage) ?? "safety")
        : null
  const contentPolicy = cls !== null
  // A copyright refusal of one of the job's INPUTS (an image or a video it was
  // sent) gets its own sentence: the output-resemblance message's "rephrase the
  // prompt" advice cannot help when the provider refused a picture. The class
  // stays `copyright` either way (the hint, the retry policy and the refund
  // are unchanged); only the sentence and the hint's `subject` differ.
  const copyrightSubject = cls === "copyright" ? copyrightSubjectOf(internalMessage) : null
  const userMessage =
    options?.userMessage ??
    (copyrightSubject ? INPUT_COPYRIGHT_MESSAGES[copyrightSubject] : cls ? CONTENT_POLICY_MESSAGES[cls] : undefined)
  if (userMessage) {
    // Mirrors createSanitizedError's debug logging — we skip calling it below
    // (its generic pattern matching would clobber the caller-supplied
    // userMessage), so log here instead to keep the same Railway visibility.
    console.error(`[KIE.ai INTERNAL ERROR] ${context}: ${internalMessage}`)
    const err = new KieError(
      userMessage, internalMessage, context, true, contentPolicy, cls, inputVideoRefused,
      copyrightSubject === "input_image",
    )
    // The provider's words only, never our wrapper or `context`. The plural
    // counts: reading too much here errs toward treating it as the prompt's fault.
    const providerWords = providerWordsOf(internalMessage)
    err.promptRefused = cls !== null && namesPrompt(providerWords)
    err.audioRefused = cls !== null && blamesGeneratedAudio(providerWords)
    return err
  }
  const err = createSanitizedError(internalMessage, context, true, contentPolicy, {
    upstreamStatus: options?.upstreamStatus,
    inputVideoRefused,
    requestedAspectRatio: options?.requestedAspectRatio,
  })
  // Only here: a failure with a content class or a caller's own sentence
  // returned above, and is never a timeout to send again.
  err.providerTaskTimeout = isProviderTimeoutCode(options?.taskCode ?? options?.upstreamStatus)
  // The provider ended the task on its own side: its fault, whatever the words were.
  if (err.providerTaskTimeout) err.failureClass = "provider"
  return err
}

/** The code a provider puts on a task it gave up waiting for. */
const PROVIDER_TASK_TIMEOUT_CODE = 524

function isProviderTimeoutCode(code: UpstreamStatus): boolean {
  const n = typeof code === "number" ? code : Number.parseInt(String(code ?? ""), 10)
  return n === PROVIDER_TASK_TIMEOUT_CODE
}

/**
 * True when the provider ended a task with its own timeout: it reported the
 * task as failed with code 524. Its side gave up, a failed task is not charged,
 * and the same request sent again has run. Decided on the task's code at the
 * place the failure is built (`createUpstreamFailureError`), never on a
 * message, and never for an HTTP 524 on a create or poll call.
 */
export function isProviderTaskTimeout(err: unknown): boolean {
  return (err as { providerTaskTimeout?: unknown } | null)?.providerTaskTimeout === true
}

/**
 * Runs one whole provider task (create, save its id, poll) and, when the
 * provider timed the task out on its own side, runs it once more. `run` must
 * create the task itself: the second run is a new task with a new id, saved
 * the same way the first was, and passes the same cancellation check. Every
 * place that creates a task and waits for it goes through here
 * (`provider-timeout-retry-totality.test.ts`); a task picked up again from its
 * saved id has no request to send and does not.
 */
export async function retryOnProviderTaskTimeout<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (!isProviderTaskTimeout(err)) throw err
    console.warn(`[KIE.ai] ${label}: the provider timed the task out on its side; sending it once more`)
    return run()
  }
}

/** A function that creates a task and waits for it, behind `retryOnProviderTaskTimeout`. */
export function withProviderTimeoutRetry<A extends unknown[], R>(
  label: string,
  runOnce: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
  return (...args) => retryOnProviderTaskTimeout(label, () => runOnce(...args))
}

/** True for a KieError marking a terminal upstream provider failure (vs a
 *  transient/timeout/network error). The single classification shared by every
 *  reconcile path (`reconcileKieJob`, `reconcileKieSunoJob`) — never string-match
 *  the sanitized `.message`. */
export function isUpstreamKieFailure(err: unknown): boolean {
  return err instanceof KieError && err.isUpstreamFailure
}

// =============================================================================
// CONTENT POLICY CLASSIFICATION
// =============================================================================

/** Three classes of provider content block, each with its own honest message.
 *  Order matters in `classifyContentPolicyClass`: copyright text often also
 *  contains "violation" (a safety word), so copyright is tested first, then
 *  likeness, then the generic safety/moderation vocabulary. */
export type ContentPolicyClass = "copyright" | "likeness" | "safety"

/** Copyright / IP vocabulary. The last alternative is a provider's wording for
 *  a picture it refused as protected IP — "The uploaded image may contain
 *  protected or restricted IP content." (an image-to-video run, prod
 *  2026-11-09): none of the first three words appear in it, so the 400 fell to
 *  the status branch and read as "rejected these settings". The adjective must
 *  precede `IP` as a whole word, so "clip", "ship" and "zip" never match.
 *  "matches an existing recording" is the music model's wording for an audio
 *  file it recognised as a released track ("This audio matches an existing
 *  recording in our catalog.", a mashup run, prod 2026-11-29): no copyright
 *  word in it, so it read as "failed, please try again". */
const COPYRIGHT_RE = /copyright|intellectual.?property|trademark|\b(?:protected|restricted)(?: or (?:protected|restricted))? ip\b|matches an existing recording/i
const LIKENESS_RE = /public.?figure|celebrit|real.?person|likeness/i
/**
 * Unambiguous safety/moderation vocabulary. Widened 2026-09-02 by the
 * app-reports log pull (spec §11.3): ten G1 rows carried moderation text that
 * matched NOTHING here and landed on the generic "Generation failed, please
 * try again" fallback — actively wrong advice for a block that is permanent on
 * the same input.
 *   - `safety.?(?:filter|policy|system)` — the provider says "safety system",
 *     not "safety filter" (4 rows).
 *   - `flagged.?as.?sensitive` — `sensitive.?content` required the word
 *     "content" to FOLLOW "sensitive", which this phrasing never does (5 rows).
 *   - `safety.?review` / `flagged.?by.?google.?safety` — Google's own phrasing,
 *     relayed by KIE for Gemini Omni ("The uploaded audio was flagged by Google
 *     safety review", prod 2026-10-06, 2 jobs).
 * `flagged.?by.?the.?safety` is belt-and-braces for the first group; keeping
 * both means a provider that drops the noun still classifies.
 */
const SAFETY_RE = /content.?polic|prohibited.?content|sensitive.?content|safety.?(?:filter|policy|system|review)|flagged.?by.?(?:the|google).?safety|flagged.?as.?sensitive|moderat|nsfw|inappropriate|\bunsafe\b/i

/**
 * The one WEAK signal from the log pull (1 row): "Your input was rejected."
 * On its own that is a moderation refusal, but the same sentence carrying a
 * parameter complaint is a fixable validation error — and classifying THAT as
 * `safety` would hand the user a permanent "blocked" verdict plus
 * `retryable: false` (via _job-error.ts) on something they can just correct.
 * So it fires only when no parameter vocabulary is present.
 *
 * Exported for the table-driven test only — production code goes through
 * `classifyContentPolicyClass` / `createSanitizedError`, never these directly.
 */
export const SAFETY_WEAK_RE = /\binput was rejected\b/i

/** Parameter-reject vocabulary. Drawn from the log pull's own PR 5 strings
 *  (§11.3: seedance ratio/duration, minimax-h3 reference duration, suno
 *  missing-required-param) so the guard is calibrated against real text.
 *  Exported for the same test-only reason as SAFETY_WEAK_RE. */
export const PARAM_REJECT_RE =
  /invalid|not valid|validation|not within the range|out of range|not supported|cannot be (?:empty|null)|expected \[|duration|resolution|\bratio\b|aspect/i

/** Classifies a provider `failMsg` into a content-policy class, or null when it
 *  is not a content block (timeout, 5xx, bad parameter…). */
export function classifyContentPolicyClass(failMsg: string): ContentPolicyClass | null {
  if (COPYRIGHT_RE.test(failMsg)) return "copyright"
  if (LIKENESS_RE.test(failMsg)) return "likeness"
  if (SAFETY_RE.test(failMsg)) return "safety"
  // Weak signal last, and only when nothing in the message reads like a
  // fixable parameter (see SAFETY_WEAK_RE).
  if (SAFETY_WEAK_RE.test(failMsg) && !PARAM_REJECT_RE.test(failMsg)) return "safety"
  return null
}

/** The provider's refusals of the INPUT VIDEO (as opposed to the prompt, a
 *  reference image or the output): "Input video may be related to copyright
 *  restrictions…" (also classified `copyright` above) and "File processing
 *  failed" (no class). */
const INPUT_VIDEO_REFUSAL_RE = /input video may be related to copyright|file processing failed/i

/** True when a provider `failMsg` says the input video itself was refused.
 *  Not when it asks to check the file's link: it could not load the file. */
export function isInputVideoRefusal(failMsg: string): boolean {
  return INPUT_VIDEO_REFUSAL_RE.test(failMsg) && !MEDIA_LOAD_FAILED_RE.test(failMsg)
}

/** Which INPUT a copyright refusal names, when it names one. The provider
 *  refuses a picture it was sent with "The request failed because the input
 *  image may be related to copyright restrictions." (Seedance 2.5, staging
 *  2026-10-28) or "The uploaded image may contain protected or restricted IP
 *  content." (an image-to-video model, prod 2026-11-09), and a clip with
 *  "Input video may be related to copyright restrictions…". Either way the
 *  prompt is not the problem. Plural and "picture"/"photo" spellings are
 *  accepted; "copyright", "protected" or "restricted" must follow within the
 *  same sentence, so an unrelated mention of an input image never matches. */
export type CopyrightSubject = "input_image" | "input_video" | "input_audio"

const INPUT_IMAGE_COPYRIGHT_RE = /\b(?:input|uploaded) (?:image|picture|photo)s?\b[^.]{0,80}\b(?:copyright|protected|restricted)/i
const INPUT_VIDEO_COPYRIGHT_RE = /\binput (?:video|clip)s?\b[^.]{0,80}\bcopyright/i
/** An audio file the job was sent: "This audio matches an existing recording
 *  in our catalog." or "Uploaded audio contains copyrighted lyrics." (both the
 *  music model's). The audio the model MADE is never this: its refusals say
 *  "generated audio" / "output audio" (`blamesGeneratedAudio`). */
const INPUT_AUDIO_COPYRIGHT_RE = /\b(?:this|input|uploaded) audio\b[^.]{0,80}\b(?:copyright|existing recording)/i

/** The input a copyright refusal names, or null when it names none (the
 *  output-resemblance case keeps `CONTENT_POLICY_MESSAGES.copyright`). */
export function copyrightSubjectOf(failMsg: string): CopyrightSubject | null {
  if (INPUT_IMAGE_COPYRIGHT_RE.test(failMsg)) return "input_image"
  if (INPUT_VIDEO_COPYRIGHT_RE.test(failMsg)) return "input_video"
  if (INPUT_AUDIO_COPYRIGHT_RE.test(failMsg)) return "input_audio"
  return null
}

/** The user-facing sentence for a copyright refusal of one of the job's
 *  inputs. The vendor is never named, like every other message here. The
 *  words "as possibly copyrighted" are matched by `lib/mcp/tools/_job-error.ts`
 *  (non-retryable, copyright rejection) — keep them. The audio sentence says
 *  the credits came back (the failed job is refunded, as every failed job is;
 *  stated unconditionally, like the reconcile's dead-send sentences) and
 *  points at audio the user may use: "a different audio file" sent people to
 *  try another released song. */
export const INPUT_COPYRIGHT_MESSAGES: Readonly<Record<CopyrightSubject, string>> = {
  input_image:
    "The video model declined one of your pictures as possibly copyrighted. Try a different picture.",
  input_video:
    "The video model declined one of your videos as possibly copyrighted. Try a different video.",
  input_audio:
    "The model declined one of your audio files as possibly copyrighted: it matches a released recording. Your credits were returned. Use your own recording, or a song made here.",
}

/** Boolean twin, kept for the existing call sites and the plugin contract. */
export function classifyContentPolicy(failMsg: string): boolean {
  return classifyContentPolicyClass(failMsg) !== null
}

export const CONTENT_POLICY_MESSAGES: Readonly<Record<ContentPolicyClass, string>> = {
  copyright:
    "The provider declined this generation: the output may resemble protected (copyrighted) content. Rephrasing the prompt usually resolves this.",
  likeness:
    "The provider declined this generation because it may depict a real person's likeness. Use a stylized or non-photoreal reference, or switch to a model that allows likeness edits.",
  safety:
    "Content policy violation: The output was blocked by the provider's safety filter. Try modifying your prompt or input image.",
}

/** Legacy alias — the copyright message. Kept so existing imports and tests
 *  keep compiling; new code reads CONTENT_POLICY_MESSAGES[cls]. */
export const CONTENT_POLICY_MESSAGE = CONTENT_POLICY_MESSAGES.copyright

// =============================================================================
// TYPES
// =============================================================================

export interface KieTaskResponse {
  code: number
  message: string
  data: {
    taskId: string
    status?: string
  }
}

export interface KieRecordInfoResponse {
  code: number
  message: string
  data: {
    taskId: string
    // Valid states per docs.kie.ai/market/common/get-task-detail:
    // - "waiting": Task is queued and waiting to be processed
    // - "queuing": Task is in the processing queue
    // - "generating": Task is currently being processed
    // - "success": Task completed successfully
    // - "fail": Task failed (NOTE: "fail" not "failed"!)
    state: "waiting" | "queuing" | "generating" | "success" | "fail"
    resultJson?: string // JSON string: {"resultUrls": ["url1", "url2"]}
    failCode?: string
    failMsg?: string
    costTime?: number
    completeTime?: string
    createTime?: string
    progress?: number // 0-100
  }
}

export interface VeoRecordInfoResponse {
  code: number
  msg: string
  data: {
    taskId: string
    paramJson?: string
    // Unix epoch ms (per live API); typed as number | string for safety
    createTime?: number | string
    completeTime?: number | string
    successFlag: number // 0=generating, 1=success, 2=failed, 3=generation failed
    fallbackFlag?: boolean
    errorCode?: number
    errorMessage?: string
    response?: {
      taskId: string
      resultUrls: string[]
      originUrls?: string[]
      // VEO Extend tasks return the full stitched video here
      fullResultUrls?: string[]
      // Snake-case duplicate the API also emits — kept for forward-compat
      full_result_urls?: string[]
      // Per-result audio presence flags (parallel to resultUrls)
      hasAudioList?: boolean[]
      // Per-result seeds VEO actually used — KIE returns these even when
      // no seed was supplied in the request. Source of truth for
      // reproducibility; used by the perfect-loop component to pin a
      // winning roll.
      seeds?: number[]
      resolution?: string
    }
  }
}

export interface KieResultJson {
  resultUrls?: string[]
  audioUrl?: string // For TTS/music
  videoUrl?: string // For video
}

/** Progress callback type for real-time progress updates */
export type ProgressCallback = (progress: number) => Promise<void>

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Poll-loop sleep, drain-aware. Every KIE poll loop (this file + the
 * kling3/kontext/luma/runway/suno clients) waits through this helper, so a
 * worker drain (SIGTERM on deploy — see `lib/worker-drain.ts`) aborts ALL
 * in-flight provider waits at their next wait point: checked on entry and
 * again after the timeout, worst-case abort latency is one poll delay
 * (≤10s), inside the worker's 25s drain window. Non-worker processes never
 * set the drain flag, so API/cron behavior is unchanged. The delay itself is
 * the shared `lib/sleep.js`, so a test that mocks it runs a poll loop without
 * the wall-clock wait.
 */
export async function sleep(ms: number): Promise<void> {
  if (isWorkerDraining()) throw new DrainAbortError()
  await delay(ms)
  if (isWorkerDraining()) throw new DrainAbortError()
}

/** Exponential backoff: 2s for first 5, ramp to 10s cap (`poll-delay.ts`). */
export { pollDelay }

// =============================================================================
// CORE API FUNCTIONS
// =============================================================================

export interface CreateKieTaskResult {
  taskId: string
}

/**
 * Options for the standard createTask path. `onTaskCreated` fires AFTER
 * createTask returns a taskId, BEFORE the first poll (used by the reconciliation
 * system to persist `jobs.provider_task_id` so a crashed worker can be recovered
 * — throws here are caught + logged, never preventing polling); `modelKey` /
 * `dimensions` carry the money-bearing egress metadata. All three are the
 * shared `ReconcileOpts` shape, so a caller's `reconcileOpts` flows straight in.
 */
export type RunKieTaskOptions = ReconcileOpts

// The content check at a send (decided 2026-12-10): every create below takes
// what its request sends (`KieSendCheck`, ./content-check-fields.ts) and checks
// it once, before it goes (`kieSendInert(contentCheck) ? input : await
// checkKieSend(...)`): an exempt send, or any send with no checker installed,
// goes out with its own request and no `await` of the check's.

/**
 * Submit a task to KIE.ai. Returns the upstream taskId. Split off from
 * `runKieTask` so callers can resume polling an existing task without
 * re-creating it. `contentCheck` is what the request sends (the content
 * check's request hook): the request is checked once, here, before it goes.
 */
export async function createKieTask(
  model: string,
  input: Record<string, unknown>,
  contentCheck: KieSendCheck,
  meta?: EgressMeta,
  opts?: KieCreateOpts & {
    /** The job the send is for, where no running job's context says it (a recovery's resend). */
    readonly jobId?: string | null
  },
): Promise<CreateKieTaskResult> {
  const sendInput = kieSendInert(contentCheck) ? input : await checkKieSend(input, contentCheck, kieSendContext(meta?.modelKey, model, { jobId: opts?.jobId }))
  return postKieCreateTask(model, sendInput, meta, opts)
}

interface KieCreateOpts {
  /**
   * A caller's own bound on the create (a content check's deadline): the
   * request is also aborted with it. An abort while the create is in flight
   * cannot say whether KIE made the task, so a caller that passes one
   * accepts a task it will never read.
   */
  readonly signal?: AbortSignal
  /**
   * Keep KIE's answer out of the logs and the error (only its status or
   * code): for a caller whose request text must not reach a log line, and
   * KIE's words about a refused create can quote it.
   */
  readonly omitResponseText?: boolean
}

/**
 * The createTask call itself, for a request its caller already checked
 * (`createKieTask`, and `runKieTask` once for all its resends).
 */
async function postKieCreateTask(
  model: string,
  input: Record<string, unknown>,
  meta?: EgressMeta,
  opts?: KieCreateOpts,
): Promise<CreateKieTaskResult> {
  // Cancellation is only honored BEFORE we call the external provider — once the
  // task is submitted, KIE has no cancel API and it runs to completion. If the
  // user cancelled during the pre-call window (queue pickup / input download),
  // abort here so we never spend the upstream call.
  await throwIfJobCancelled()

  requireKieKey("This node")
  const apiKey = config.KIE_API_KEY

  if (!apiKey) {
    throw createSanitizedError(
      "KIE_API_KEY is not configured",
      "Image generation"
    )
  }

  // The admin's content-filter setting for this model, if any (lib/provider-safety.ts).
  // With nothing set this is the same object, so the request is byte-identical.
  const requestBody = { model, input: await applyProviderSafety(kieSafetyEntry(model, meta?.modelKey), input) }

  if (DEBUG && opts?.omitResponseText !== true) {
    console.log(`[KIE.ai] >>>>>> SENDING TO KIE.AI API <<<<<<`)
    console.log(`[KIE.ai] Endpoint: ${KIE_API_BASE}/api/v1/jobs/createTask`)
    console.log(`[KIE.ai] Model: ${model}`)
    console.log(`[KIE.ai] FULL REQUEST BODY:`)
    console.log(JSON.stringify(requestBody, null, 2))
    console.log(`[KIE.ai] >>>>>> END REQUEST BODY <<<<<<`)
  }

  const createResponse = await providerFetch(
    {
      provider: "kie",
      operation: "jobs.createTask",
      modelKey: meta?.modelKey ?? null,
      body: requestBody,
      dimensions: meta?.dimensions ?? {},
    },
    `${KIE_API_BASE}/api/v1/jobs/createTask`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: providerDeadline(30_000, opts?.signal).signal,
    }
  )

  // A connection cut while the answer arrives may leave a task behind: typed, never sent again.
  const responseText = await readProviderAnswer({ provider: "kie", operation: "jobs.createTask" }, createResponse)
  const quiet = opts?.omitResponseText === true
  /** KIE's answer as a log line or an error may carry it: itself, or nothing when the caller keeps it out. */
  const said = (text: string): string => (quiet ? "(answer withheld)" : text)
  if (DEBUG && !quiet) {
    console.log(`[KIE.ai] Response status: ${createResponse.status}`)
    console.log(`[KIE.ai] Response body (first 500 chars): ${responseText.substring(0, 500)}`)
  }

  if (!createResponse.ok) {
    console.error(
      `[KIE.ai] createTask HTTP error - Status: ${createResponse.status}, Body: ${said(responseText)}`
    )
    // A10: if a decorator's observe() marked this response user-safe, honor that
    // verbatim instead of running the sanitizer heuristic (default: no mark).
    throw createSanitizedError(
      `createTask failed: ${createResponse.status} - ${said(responseText)}`,
      "Generation",
      false,
      false,
      { userSafeMessage: readUserSafeMessage(createResponse), upstreamStatus: createResponse.status, requestedAspectRatio: requestedAspectRatioOf(input) },
    )
  }

  let createData: KieTaskResponse
  try {
    createData = JSON.parse(responseText) as KieTaskResponse
  } catch {
    throw createSanitizedError(
      `response is not valid JSON: ${said(responseText)}`,
      "Generation"
    )
  }

  if (
    createData.code !== 0 &&
    createData.code !== 200 &&
    createData.code !== undefined
  ) {
    console.error(
      `[KIE.ai] createTask API error - Code: ${createData.code}, Message: ${said(String(createData.message))}, Full: ${said(JSON.stringify(createData))}`
    )
    throw createSanitizedError(
      `createTask error (code ${createData.code}): ${said(createData.message ?? JSON.stringify(createData))}`,
      "Generation",
      false,
      false,
      { upstreamStatus: createData.code, requestedAspectRatio: requestedAspectRatioOf(input) },
    )
  }

  if (!createData.data?.taskId) {
    throw createSanitizedError(
      `createTask response missing taskId: ${said(JSON.stringify(createData))}`,
      "Generation"
    )
  }

  const taskId = createData.data.taskId
  console.log(`[KIE.ai] Task created: ${taskId}`)
  return { taskId }
}

/**
 * Options for `pollKieTask`. `onFail` lets a caller turn a terminal `fail`
 * into its own typed error: it runs after the raw failCode/failMsg are logged,
 * and an Error it returns is thrown INSTEAD of the generic upstream failure
 * (`undefined` keeps the generic one). Omitted, nothing changes.
 */
export interface PollKieTaskOptions {
  onFail?: (failCode: string, failMsg: string) => Error | undefined
  /** The aspect ratio the task's request chose, for the sentence when the model refuses it.
   *  A resumed task has no request in hand and leaves it out. */
  requestedAspectRatio?: string | null
}

/**
 * Poll an existing KIE task until success / fail / max attempts.
 * Mirrors the original `runKieTask` poll loop body verbatim — same retry
 * semantics for HTTP errors, JSON-parse errors, missing-state responses, and
 * AbortSignal timeouts (any of those continue to the next attempt instead of
 * throwing).
 */
export async function pollKieTask(
  taskId: string,
  maxAttempts: number = MAX_POLL_ATTEMPTS,
  onProgress?: ProgressCallback,
  opts?: PollKieTaskOptions,
): Promise<{
  resultJson: KieResultJson
  /** Provider-reported generation time in seconds (KIE `costTime`). */
  costTime?: number
  /** Same as `costTime` but in milliseconds for ProviderResult.providerMs. */
  providerMs?: number
  rawRecordInfo?: Record<string, unknown>
  taskId: string
}> {
  requireKieKey("This node")
  const apiKey = config.KIE_API_KEY
  if (!apiKey) {
    throw createSanitizedError("KIE_API_KEY is not configured", "Image generation")
  }

  let attempts = 0
  const drops = pollDrops()
  while (attempts < maxAttempts) {
    attempts++
    await sleep(pollDelay(attempts))

    const detailResponse = await pollReadText(
      drops,
      { provider: "kie", operation: "jobs.recordInfo" },
      () =>
        providerFetch(
          { provider: "kie", operation: "jobs.recordInfo", modelKey: null, body: undefined, dimensions: {} },
          `${KIE_API_BASE}/api/v1/jobs/recordInfo?taskId=${taskId}`,
          { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) }
        ),
      () => {
        if (DEBUG) console.log(`[KIE.ai] Poll attempt ${attempts} timeout, retrying...`)
      },
    )
    if (detailResponse === POLL_MISSED) continue

    if (!detailResponse.ok) {
      console.warn(
        `[KIE.ai] Poll attempt ${attempts} failed: ${detailResponse.status}`
      )
      continue
    }

    const detailText = detailResponse.text
    let detailData: KieRecordInfoResponse
    try {
      detailData = JSON.parse(detailText) as KieRecordInfoResponse
    } catch {
      console.warn(
        `[KIE.ai] Poll attempt ${attempts} invalid JSON`
      )
      continue
    }

    const state = detailData.data?.state
    if (!state) {
      console.warn(
        `[KIE.ai] Poll attempt ${attempts} missing state`
      )
      continue
    }

    // Log progress (0-100) and call callback if provided
    const progress = detailData.data.progress
    if (DEBUG) {
      console.log(`[KIE.ai] Task ${taskId} state: ${state}${progress !== undefined ? ` (progress: ${progress}%)` : ""} (attempt ${attempts})`)
    }

    // Call progress callback if we have progress data
    if (progress !== undefined && onProgress) {
      try {
        await onProgress(progress)
      } catch (e) {
        console.warn(`[KIE.ai] Progress callback error:`, e)
      }
    }

    if (state === "success") {
      const resultJsonStr = detailData.data.resultJson
      if (!resultJsonStr) {
        throw createSanitizedError(
          "task succeeded but no resultJson found",
          "Generation"
        )
      }

      let resultJson: KieResultJson
      try {
        resultJson = JSON.parse(resultJsonStr) as KieResultJson
      } catch {
        throw createSanitizedError(
          `resultJson is not valid JSON: ${resultJsonStr}`,
          "Generation"
        )
      }

      // Capture the full raw response for credit audit (credit-related fields may be hidden)
      const rawRecordInfo = detailData as unknown as Record<string, unknown>
      const costTime = detailData.data.costTime
      // KIE returns costTime in seconds; convert to ms for ProviderResult.providerMs.
      const providerMs = costTime !== undefined ? Math.round(costTime * 1000) : undefined
      return { resultJson, costTime, providerMs, rawRecordInfo, taskId }
    }

    // NOTE: KIE.ai API returns "fail" not "failed"!
    if (state === "fail") {
      const failMsg = detailData.data.failMsg ?? "Unknown error"
      const failCode = detailData.data.failCode ?? "no_code"
      console.error(`[KIE.ai] Task ${taskId} FAILED:`)
      console.error(`  failCode: ${failCode}`)
      console.error(`  failMsg: ${failMsg}`)
      console.error(
        `  Full response: ${JSON.stringify(detailData, null, 2)}`
      )
      const typed = opts?.onFail?.(failCode, failMsg)
      if (typed) throw typed
      // Terminal upstream failure → reconcile fails fast + refunds.
      // Content-policy failures are a SUBSET of upstream failures (both flags
      // end up true). Classify the BARE failMsg here rather than letting the
      // helper classify the `[failCode] failMsg` wrapper, so the class is
      // decided on the provider's own words; the helper would reach the same
      // answer, this just keeps the input honest.
      const cls = classifyContentPolicyClass(failMsg)
      throw createUpstreamFailureError(
        `task failed: [${failCode}] ${failMsg}`,
        "Generation",
        {
          contentPolicy: cls !== null,
          contentPolicyClass: cls,
          upstreamStatus: failCode,
          inputVideoRefused: isInputVideoRefusal(failMsg),
          requestedAspectRatio: opts?.requestedAspectRatio,
        },
      )
    }

    // States "waiting", "queuing", "generating" are all in-progress - continue polling
  }

  throw createSanitizedError(
    `task timed out after ${maxAttempts} poll attempts`,
    "Generation"
  )
}

/**
 * What a KIE task was asked to do, as KIE recorded it: its model and its input
 * (`param`, whose `input` is a JSON string). Null when the record is out of reach
 * or carries neither: the caller goes on as it would without one.
 */
export async function readKieTaskRequest(
  taskId: string,
): Promise<{ model: string; input: Record<string, unknown> } | null> {
  const apiKey = config.KIE_API_KEY
  if (!apiKey) return null
  try {
    const response = await providerFetch(
      { provider: "kie", operation: "jobs.recordInfo", modelKey: null, body: undefined, dimensions: {} },
      `${KIE_API_BASE}/api/v1/jobs/recordInfo?taskId=${taskId}`,
      { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) },
    )
    if (!response.ok) return null
    const record = (await response.json()) as { data?: { model?: unknown; param?: unknown } }
    if (typeof record.data?.param !== "string") return null
    const param = JSON.parse(record.data.param) as { input?: unknown; model?: unknown }
    const input: unknown = typeof param.input === "string" ? JSON.parse(param.input) : param.input
    const model = record.data.model ?? param.model
    if (typeof model !== "string" || typeof input !== "object" || input === null || Array.isArray(input)) return null
    return { model, input: input as Record<string, unknown> }
  } catch {
    return null
  }
}

/**
 * Submit a task to KIE.ai and poll for completion.
 *
 * Backwards-compatible wrapper: create → opts.onTaskCreated → poll.
 *
 * @param onProgress - Optional callback called when progress updates (0-100)
 * @param opts.onTaskCreated - Optional callback fired AFTER createTask returns
 *                             the taskId, BEFORE the first poll. Used to
 *                             persist `jobs.provider_task_id` for crash
 *                             reconciliation. Throws are caught + logged.
 */
export async function runKieTask(
  model: string,
  input: Record<string, unknown>,
  /** What the request sends (the content check's request hook): checked once, before the first send; a resend sends the same request. */
  contentCheck: KieSendCheck,
  maxAttempts: number = MAX_POLL_ATTEMPTS,
  onProgress?: ProgressCallback,
  opts?: RunKieTaskOptions,
): Promise<{
  resultJson: KieResultJson
  /** Provider-reported generation time in seconds (KIE `costTime`). */
  costTime?: number
  /** Same as `costTime` but in milliseconds for ProviderResult.providerMs. */
  providerMs?: number
  rawRecordInfo?: Record<string, unknown>
  taskId?: string
}> {
  const sendInput = kieSendInert(contentCheck) ? input : await checkKieSend(input, contentCheck, kieSendContext(opts?.modelKey, model, { reconcileOpts: opts }))
  return retryOnProviderTaskTimeout(opts?.modelKey ?? model, async () => {
    const { taskId } = await postKieCreateTask(model, sendInput, {
      modelKey: opts?.modelKey ?? null,
      dimensions: opts?.dimensions,
    })
    await fireOnTaskCreated(opts, taskId, "[KIE.ai]")
    return pollKieTask(taskId, maxAttempts, onProgress, { requestedAspectRatio: requestedAspectRatioOf(input) })
  })
}

/**
 * VEO3 uses a special API endpoint: /api/v1/veo/generate
 * Polling uses: /api/v1/veo/record-info (NOT the standard /api/v1/jobs/recordInfo)
 * Status is indicated by successFlag (not state):
 *   0 = generating (still processing)
 *   1 = success
 *   2 = failed
 *   3 = generation failed
 */
/** What a VEO generation sends: its prompt and its frames. */
export const VEO_GENERATE_SEND: KieSendCheck = { check: { texts: ["prompt"], images: ["imageUrls"] } }

/**
 * A VEO generation: its prompt and frames checked once (the content check's
 * request hook), then sent, and sent again as it is on a task KIE timed out.
 */
export async function runVeoTask(
  model: string,
  prompt: string,
  imageUrls?: string[],
  options?: Parameters<typeof runVeoTaskOnce>[3],
  reconcileOpts?: ReconcileOpts,
): ReturnType<typeof runVeoTaskOnce> {
  const sendPrompt = kieSendInert(VEO_GENERATE_SEND)
    ? prompt
    : (await checkKieSend({ prompt, imageUrls }, VEO_GENERATE_SEND, kieSendContext(reconcileOpts?.modelKey, model, { reconcileOpts }))).prompt
  return runVeoTaskResent(model, sendPrompt, imageUrls, options, reconcileOpts)
}

const runVeoTaskResent = withProviderTimeoutRetry("VEO", runVeoTaskOnce)

/** One VEO generation's send, for a prompt `runVeoTask` checked. */
async function runVeoTaskOnce(
  model: string,
  prompt: string,
  imageUrls?: string[],
  options?: { aspectRatio?: string; seed?: number; generationType?: string; resolution?: string; enableTranslation?: boolean; duration?: number },
  reconcileOpts?: ReconcileOpts,
): Promise<{
  resultJson: KieResultJson
  costTime?: number
  taskId: string
  rawRecordInfo?: Record<string, unknown>
  /** Seed VEO used (returned by KIE even when none was supplied). */
  seed?: number
  /** True iff KIE silently swapped to the deprecated fallback model. */
  fallbackFlag?: boolean
  /** Provider generation duration in ms (KIE completeTime − createTime). */
  providerMs?: number
}> {
  // Pre-call cancellation guard (see createKieTask) — VEO has its own endpoint.
  await throwIfJobCancelled()

  requireKieKey("This node")
  const apiKey = config.KIE_API_KEY

  if (!apiKey) {
    throw createSanitizedError(
      "KIE_API_KEY is not configured",
      "Video generation"
    )
  }

  const requestBody: Record<string, unknown> = {
    model, // "veo3_lite" (veo3 and veo3_fast were retired by KIE on 2026-12-09)
    prompt,
  }

  // Add image URLs for image-to-video mode
  if (imageUrls?.length) {
    requestBody.imageUrls = imageUrls
    if (options?.generationType) {
      requestBody.generationType = options.generationType
    } else {
      // Use FIRST_AND_LAST_FRAMES_2_VIDEO only when both start+end frames are provided;
      // single image uses IMAGE_2_VIDEO to avoid VEO treating it as both first and last frame
      requestBody.generationType = imageUrls.length >= 2
        ? "FIRST_AND_LAST_FRAMES_2_VIDEO"
        : "IMAGE_2_VIDEO"
    }
  } else {
    requestBody.generationType = options?.generationType ?? "TEXT_2_VIDEO"
  }

  // VEO-specific optional params
  if (options?.aspectRatio) {
    requestBody.aspect_ratio = options.aspectRatio
  }
  if (options?.seed !== undefined) {
    requestBody.seeds = options.seed
  }
  // 720p (default) or 1080p inline. 4K requires the separate
  // /api/v1/veo/get-4k-video endpoint and is exposed via a dedicated node.
  if (options?.resolution) {
    requestBody.resolution = options.resolution
  }
  // Default 8s on KIE; we send only when caller specifies. Caller is
  // responsible for snapping to allowed [4, 6, 8] via snapToAllowedDuration.
  if (options?.duration !== undefined) {
    requestBody.duration = options.duration
  }
  // Default true upstream. Surfaced so users with non-English prompts
  // can opt out of KIE's auto-translate (which can subtly rewrite the
  // perfect-loop seal phrase).
  if (options?.enableTranslation !== undefined) {
    requestBody.enableTranslation = options.enableTranslation
  }

  if (DEBUG) {
    console.log(`[KIE.ai VEO] Creating VEO task with model: ${model}`)
    console.log(`[KIE.ai VEO] Request body:`, JSON.stringify(requestBody, null, 2))
  }

  // Step 1: Create VEO task using special endpoint
  const createResponse = await providerFetch(
    {
      provider: "kie",
      operation: "veo.generate",
      modelKey: reconcileOpts?.modelKey ?? null,
      body: requestBody,
      dimensions: reconcileOpts?.dimensions ?? {},
    },
    `${KIE_API_BASE}/api/v1/veo/generate`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: providerDeadline(30_000).signal,
    }
  )

  const responseText = await readProviderAnswer({ provider: "kie", operation: "veo.generate" }, createResponse)
  if (DEBUG) {
    console.log(`[KIE.ai VEO] Response status: ${createResponse.status}`)
    console.log(`[KIE.ai VEO] Response body: ${responseText.substring(0, 500)}`)
  }

  if (!createResponse.ok) {
    throw createSanitizedError(
      `VEO generate failed: ${createResponse.status} - ${responseText}`,
      "Video generation",
      false,
      false,
      { upstreamStatus: createResponse.status, requestedAspectRatio: requestedAspectRatioOf(requestBody) },
    )
  }

  let createData: KieTaskResponse
  try {
    createData = JSON.parse(responseText) as KieTaskResponse
  } catch {
    throw createSanitizedError(
      `VEO response is not valid JSON: ${responseText}`,
      "Video generation"
    )
  }

  if (
    createData.code !== 0 &&
    createData.code !== 200 &&
    createData.code !== undefined
  ) {
    throw createSanitizedError(
      `VEO generate error (code ${createData.code}): ${createData.message ?? JSON.stringify(createData)}`,
      "Video generation",
      false,
      false,
      { upstreamStatus: createData.code, requestedAspectRatio: requestedAspectRatioOf(requestBody) },
    )
  }

  if (!createData.data?.taskId) {
    throw createSanitizedError(
      `VEO generate response missing taskId: ${JSON.stringify(createData)}`,
      "Video generation"
    )
  }

  const taskId = createData.data.taskId
  console.log(`[KIE.ai VEO] Task created: ${taskId}`)

  await fireOnTaskCreated(reconcileOpts, taskId, "[KIE.ai VEO]")

  const poll = await pollVeoRecordInfo(taskId, "VEO", apiKey, requestedAspectRatioOf(requestBody))
  return {
    resultJson: { resultUrls: poll.resultUrls },
    costTime: undefined,
    taskId,
    rawRecordInfo: poll.rawRecordInfo,
    seed: poll.seeds?.[0],
    fallbackFlag: poll.fallbackFlag,
    providerMs: poll.providerMs,
  }
}

export interface VeoPollResult {
  resultUrls: string[]
  /** Per-result seeds VEO used; index-aligned with resultUrls. */
  seeds?: number[]
  /** True iff KIE silently swapped to the deprecated fallback model. */
  fallbackFlag?: boolean
  /** Provider generation duration in ms (completeTime - createTime). */
  providerMs?: number
  /** Raw record-info payload, kept for credit-audit and debugging. */
  rawRecordInfo?: Record<string, unknown>
}

/**
 * Shared VEO record-info polling loop.
 * Polls GET /api/v1/veo/record-info?taskId= until successFlag=1 (success) or 2/3 (failure).
 * Returns resultUrls + raw response on success; throws on failure or timeout.
 *
 * Exported wrapper for reconciliation handlers. `label` distinguishes log
 * lines between "VEO", "VEO Extend", and "VEO 4K"; defaults to "VEO".
 * `apiKey` defaults to `config.KIE_API_KEY`.
 */
export async function pollVeoTask(
  taskId: string,
  label: string = "VEO",
  apiKey?: string,
): Promise<VeoPollResult> {
  const resolvedKey = apiKey ?? config.KIE_API_KEY
  if (!resolvedKey) throw createSanitizedError("KIE_API_KEY is not configured", "Video generation")
  return pollVeoRecordInfo(taskId, label, resolvedKey)
}

async function pollVeoRecordInfo(
  taskId: string,
  label: string,
  apiKey: string,
  /** The aspect ratio the task's request chose, when it is in hand (`requestedAspectRatioOf`). */
  requestedAspectRatio?: string | null,
): Promise<VeoPollResult> {
  let attempts = 0
  const drops = pollDrops()
  while (attempts < MAX_POLL_ATTEMPTS_VIDEO) {
    attempts++
    await sleep(pollDelay(attempts))

    const detailResponse = await pollReadText(
      drops,
      { provider: "kie", operation: "veo.recordInfo" },
      () =>
        providerFetch(
          { provider: "kie", operation: "veo.recordInfo", modelKey: null, body: undefined, dimensions: {} },
          `${KIE_API_BASE}/api/v1/veo/record-info?taskId=${taskId}`,
          { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) }
        ),
      () => console.warn(`[KIE.ai ${label}] Poll attempt ${attempts} timeout, retrying...`),
    )
    if (detailResponse === POLL_MISSED) continue

    if (!detailResponse.ok) {
      console.warn(`[KIE.ai ${label}] Poll attempt ${attempts} HTTP ${detailResponse.status} for taskId=${taskId}`)
      continue
    }

    const detailText = detailResponse.text
    if (DEBUG) {
      console.log(`[KIE.ai ${label}] Poll attempt ${attempts} response: ${detailText.substring(0, 300)}`)
    }

    let detailData: VeoRecordInfoResponse
    try {
      detailData = JSON.parse(detailText) as VeoRecordInfoResponse
    } catch {
      console.warn(`[KIE.ai ${label}] Poll attempt ${attempts} invalid JSON for taskId=${taskId}`)
      continue
    }

    const successFlag = detailData.data?.successFlag
    if (DEBUG) {
      console.log(`[KIE.ai ${label}] Task ${taskId} successFlag: ${successFlag} (attempt ${attempts})`)
    }

    if (successFlag === 1) {
      const resultUrls = detailData.data.response?.resultUrls
      if (!resultUrls?.length) {
        throw createSanitizedError(`${label} succeeded but no resultUrls found`, "Video generation")
      }
      const seeds = detailData.data.response?.seeds
      const fallbackFlag = detailData.data.fallbackFlag
      const create = detailData.data.createTime
      const complete = detailData.data.completeTime
      const providerMs =
        create !== undefined && complete !== undefined
          ? Number(complete) - Number(create)
          : undefined
      if (fallbackFlag === true) {
        console.warn(
          `[KIE.ai ${label}] fallbackFlag=true for task ${taskId} — KIE silently used the backup model. Output forced to 720p / 16:9; cannot be upgraded via /get-1080p-video.`,
        )
      }
      if (DEBUG) {
        console.log(
          `[KIE.ai ${label}] Complete! URLs: ${resultUrls.join(", ")}${
            seeds?.length ? ` (seeds: ${seeds.join(",")})` : ""
          }${providerMs !== undefined ? ` (providerMs: ${providerMs})` : ""}`,
        )
      } else {
        console.log(`[KIE.ai ${label}] Complete! URLs: ${resultUrls.join(", ")}`)
      }
      return {
        resultUrls,
        seeds,
        fallbackFlag,
        providerMs,
        rawRecordInfo: detailData as unknown as Record<string, unknown>,
      }
    }

    if (successFlag === 2 || successFlag === 3) {
      const errorMsg = detailData.data.errorMessage ?? `Error code: ${detailData.data.errorCode ?? "unknown"}`
      throw createUpstreamFailureError(`${label} failed: ${errorMsg}`, "Video generation", { requestedAspectRatio, taskCode: detailData.data.errorCode })
    }
  }

  throw createSanitizedError(`${label} timed out after ${MAX_POLL_ATTEMPTS_VIDEO} poll attempts`, "Video generation")
}

/**
 * VEO 3.1 Extend — continue a VEO video with a new prompt.
 * API: POST /api/v1/veo/extend
 * Polls: GET /api/v1/veo/record-info (same as runVeoTask)
 *
 * The tier (`model`) is always sent: Lite, the one the provider still serves.
 * The endpoint's own default is `fast`, retired on 2026-12-09, so a body with
 * no tier would ask for a tier that no longer runs.
 */
/** What a VEO extend sends: its prompt (the clip it continues is a task of the job's own). */
export const VEO_EXTEND_SEND: KieSendCheck = { check: { texts: ["prompt"] } }

/** A VEO extend: its prompt checked once (the content check's request hook), then sent, and sent again as it is on a task KIE timed out. */
export async function runVeoExtendTask(
  taskId: string,
  prompt: string,
  tier: VeoExtendTier = VEO_EXTEND_TIER,
  seeds?: number,
  reconcileOpts?: ReconcileOpts,
): ReturnType<typeof runVeoExtendTaskOnce> {
  const sendPrompt = kieSendInert(VEO_EXTEND_SEND)
    ? prompt
    : (await checkKieSend({ prompt }, VEO_EXTEND_SEND, kieSendContext(reconcileOpts?.modelKey, "veo-extend", { reconcileOpts }))).prompt
  return runVeoExtendTaskResent(taskId, sendPrompt, tier, seeds, reconcileOpts)
}

const runVeoExtendTaskResent = withProviderTimeoutRetry("VEO Extend", runVeoExtendTaskOnce)

/** One VEO extend's send, for a prompt `runVeoExtendTask` checked. */
async function runVeoExtendTaskOnce(
  taskId: string,
  prompt: string,
  tier: VeoExtendTier,
  seeds?: number,
  reconcileOpts?: ReconcileOpts,
): Promise<{
  resultJson: KieResultJson
  taskId: string
  seed?: number
  fallbackFlag?: boolean
  providerMs?: number
}> {
  // Pre-call cancellation guard (see createKieTask).
  await throwIfJobCancelled()

  requireKieKey("This node")
  const apiKey = config.KIE_API_KEY
  if (!apiKey) {
    throw createSanitizedError("KIE_API_KEY is not configured", "Video extend")
  }

  const requestBody: Record<string, unknown> = {
    taskId,
    prompt,
    model: tier,
  }
  if (seeds !== undefined) requestBody.seeds = seeds

  if (DEBUG) {
    console.log(`[KIE.ai VEO Extend] Request body:`, JSON.stringify(requestBody, null, 2))
  }

  const createResponse = await providerFetch(
    {
      provider: "kie",
      operation: "veo.extend",
      modelKey: reconcileOpts?.modelKey ?? null,
      body: requestBody,
      dimensions: reconcileOpts?.dimensions ?? {},
    },
    `${KIE_API_BASE}/api/v1/veo/extend`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: providerDeadline(30_000).signal,
    }
  )

  const responseText = await readProviderAnswer({ provider: "kie", operation: "veo.extend" }, createResponse)
  if (!createResponse.ok) {
    throw createSanitizedError(
      `VEO extend failed: ${createResponse.status} - ${responseText}`,
      "Video extend"
    )
  }

  let createData: { code?: number; msg?: string; data?: { taskId?: string } }
  try {
    createData = JSON.parse(responseText)
  } catch {
    throw createSanitizedError(`VEO extend response is not valid JSON: ${responseText}`, "Video extend")
  }

  if (createData.code !== 200 && createData.code !== 0 && createData.code !== undefined) {
    throw createSanitizedError(
      `VEO extend error (code ${createData.code}): ${createData.msg ?? JSON.stringify(createData)}`,
      "Video extend"
    )
  }

  const extendTaskId = createData.data?.taskId
  if (!extendTaskId) {
    throw createSanitizedError(`VEO extend response missing taskId: ${JSON.stringify(createData)}`, "Video extend")
  }

  console.log(`[KIE.ai VEO Extend] Task created: ${extendTaskId}`)

  await fireOnTaskCreated(reconcileOpts, extendTaskId, "[KIE.ai VEO Extend]")

  const poll = await pollVeoRecordInfo(extendTaskId, "VEO Extend", apiKey)
  return {
    resultJson: { resultUrls: poll.resultUrls },
    taskId: extendTaskId,
    seed: poll.seeds?.[0],
    fallbackFlag: poll.fallbackFlag,
    providerMs: poll.providerMs,
  }
}

/**
 * VEO 3.1 1080p — get 1080p version of a completed VEO video.
 * API: GET /api/v1/veo/get-1080p-video?taskId=&index=0
 * Quasi-synchronous: may need retries while processing (~1-3 min).
 *
 * `reconcileOpts.onTaskCreated` fires immediately with the input `taskId` (the
 * parent VEO video's id, reused by the 1080p endpoint — there is no separate
 * 1080p task). Lets the reconcile cron find + re-call this endpoint if the
 * worker crashes mid-poll.
 */
export async function runVeo1080pTask(
  taskId: string,
  index: number = 0,
  reconcileOpts?: ReconcileOpts,
): Promise<{ url: string }> {
  requireKieKey("This node")
  const apiKey = config.KIE_API_KEY
  if (!apiKey) {
    throw createSanitizedError("KIE_API_KEY is not configured", "Video upscale")
  }

  await fireOnTaskCreated(reconcileOpts, taskId, "[KIE.ai VEO 1080p]")

  console.log(`[KIE.ai VEO 1080p] Requesting 1080p for task ${taskId}, index ${index}`)

  // Retry loop — 1080p takes 1-3 min to process
  let attempts = 0
  const drops = pollDrops()
  while (attempts < MAX_POLL_ATTEMPTS_VIDEO) {
    attempts++
    if (attempts > 1) await sleep(pollDelay(attempts))

    // This endpoint's body is read whatever its status (not ready is a code in the body).
    const responseText = await pollRead(
      drops,
      { provider: "kie", operation: "veo.get1080p" },
      async () => {
        const res = await providerFetch(
          {
            provider: "kie",
            operation: "veo.get1080p",
            modelKey: reconcileOpts?.modelKey ?? null,
            body: undefined,
            dimensions: reconcileOpts?.dimensions ?? {},
          },
          `${KIE_API_BASE}/api/v1/veo/get-1080p-video?taskId=${taskId}&index=${index}`,
          { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(30_000) }
        )
        return res.text()
      },
    )
    if (responseText === POLL_MISSED) continue

    let data: { code?: number; msg?: string; data?: { resultUrl?: string } }
    try {
      data = JSON.parse(responseText)
    } catch { continue }

    if (data.code === 200 && data.data?.resultUrl) {
      console.log(`[KIE.ai VEO 1080p] Complete! URL: ${data.data.resultUrl}`)
      return { url: data.data.resultUrl }
    }

    // Non-200 means still processing — keep polling
    if (DEBUG) {
      console.log(`[KIE.ai VEO 1080p] Not ready yet (code: ${data.code}), attempt ${attempts}`)
    }
  }

  throw createSanitizedError(`VEO 1080p timed out after ${MAX_POLL_ATTEMPTS_VIDEO} attempts`, "Video upscale")
}

/**
 * VEO 3.1 4K — upscale a VEO video to 4K resolution.
 * API: POST /api/v1/veo/get-4k-video
 * Async: polls record-info for completion (~5-10 min).
 */
/** A VEO 4K copy asks for a finished task's video again: nothing new is sent. */
const VEO_UPSCALE_SEND: KieSendCheck = { exempt: "makes a larger copy of a finished video of the job: no text, picture or video is sent" }

export const runVeo4kTask = withProviderTimeoutRetry("VEO 4K", runVeo4kTaskOnce)
async function runVeo4kTaskOnce(
  taskId: string,
  index: number = 0,
  reconcileOpts?: ReconcileOpts,
): Promise<{ resultJson: KieResultJson; taskId: string }> {
  requireKieKey("This node")
  const apiKey = config.KIE_API_KEY
  if (!apiKey) {
    throw createSanitizedError("KIE_API_KEY is not configured", "Video upscale")
  }

  // A 4K copy of a finished video of the job's own: no text, picture or video goes with it.
  const requestBody = kieSendInert(VEO_UPSCALE_SEND) ? { taskId, index } : await checkKieSend({ taskId, index }, VEO_UPSCALE_SEND)

  if (DEBUG) {
    console.log(`[KIE.ai VEO 4K] Request body:`, JSON.stringify(requestBody, null, 2))
  }

  const createResponse = await providerFetch(
    {
      provider: "kie",
      operation: "veo.get4k",
      modelKey: reconcileOpts?.modelKey ?? null,
      body: requestBody,
      dimensions: reconcileOpts?.dimensions ?? {},
    },
    `${KIE_API_BASE}/api/v1/veo/get-4k-video`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: providerDeadline(30_000).signal,
    }
  )

  const responseText = await readProviderAnswer({ provider: "kie", operation: "veo.get4k" }, createResponse)
  if (!createResponse.ok) {
    throw createSanitizedError(
      `VEO 4K failed: ${createResponse.status} - ${responseText}`,
      "Video upscale"
    )
  }

  let createData: { code?: number; msg?: string; data?: { taskId?: string; resultUrls?: string[] } }
  try {
    createData = JSON.parse(responseText)
  } catch {
    throw createSanitizedError(`VEO 4K response is not valid JSON: ${responseText}`, "Video upscale")
  }

  // If already available (code 200 with resultUrls)
  if (createData.code === 200 && createData.data?.resultUrls?.length) {
    console.log(`[KIE.ai VEO 4K] Immediately available: ${createData.data.resultUrls.join(", ")}`)
    return { resultJson: { resultUrls: createData.data.resultUrls }, taskId: createData.data.taskId ?? taskId }
  }

  // Otherwise poll (code 422 = still processing)
  const fourKTaskId = createData.data?.taskId ?? taskId
  console.log(`[KIE.ai VEO 4K] Task processing: ${fourKTaskId}`)

  await fireOnTaskCreated(reconcileOpts, fourKTaskId, "[KIE.ai VEO 4K]")

  const { resultUrls } = await pollVeoRecordInfo(fourKTaskId, "VEO 4K", apiKey)
  return { resultJson: { resultUrls }, taskId: fourKTaskId }
}
