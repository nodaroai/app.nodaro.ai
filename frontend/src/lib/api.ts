import type { BillingPlansResult } from "@nodaro/sdk/billing"
import type { PricingPage } from "@nodaro/shared/pricing-page"
import { pollClipMeasure, type ClipMeasureAnswer, type MeasuredClipAnswer } from "./clip-measure-poll"
import { usecaseContinuePath, usecaseDescriptor, type SpeakerViewWireSettings, type UgcEstimateInput, type UgcEstimatePart, type UgcReuseClaim, type UseCaseNodeType } from "@nodaro/render-rules"
import { createClient } from "@/lib/supabase"
import { noteStoredImages, setStoredImageSizeFetcher, type StoredImageSizeAnswer } from "@/lib/stored-image-sizes"
import { WORKSPACE_HEADER } from "@nodaro/shared/organizations"
import type { SeedanceDraftFinalizeSize, VideoUpscaleResolution } from "@nodaro/shared/model-catalog"
import {
  DEFAULT_SUNO_MODEL,
  FLUX_LORA_CHARACTER_MODEL_ID,
  isNodaroVideoUpscaleMode,
  type NodaroVideoUpscaleMode,
  type VideoUpscaleProvider,
  type TtsProvider,
  type SunoSeparateType,
  type SunoStemName,
  type DeclaredSeedanceTaskType,
  type TtsOutputFormat,
  type TtsReplica,
  type SunoMashupVocals,
  type SunoMashupLinesPerTurn,
  type VideoSfxProvider,
  type DubbingProvider,
  type SeedAudioOutputFormat,
} from "@nodaro/shared/models"
import { isKineticCaptionStyle, KINETIC_ONLY_CAPTION_LEVER_KEYS } from "@nodaro/shared/captions"
import { ugcFailure } from "@nodaro/shared/ugc"
import { CONTINUATION_SETTLING, CONTINUATION_SUPERSEDED, RENDER_FINAL_ALREADY_RENDERED } from "@nodaro/shared/nodes"
import { clearActiveWorkspaceAfterRefusal, getActiveWorkspaceId } from "@/lib/workspace-context"
import { NODARO_CLIENT_OPTIONS, nodaroClient } from "@/lib/nodaro-client"
import { sessionToken } from "@/lib/session-auth"
import { noteRouteChoiceRefused } from "@/lib/surface-availability"
import type { SubWorkflowRouteSnapshot, SocialConnection, CharacterVoice, JobErrorHint, WorkflowNode, WorkflowEdge } from "@/types/nodes"
import type { PresentationSettings } from "@/hooks/use-workflow-store"
import { VIDEO_UTIL_PRICING } from "@nodaro/shared/credits"
import type { ExpandedVideoOverlayRequest, FrameFit, FrameDelivery, VideoCharacterReference } from "@nodaro/shared/video"
import type { EditPlanMode } from "@nodaro/shared/edl"
import type { CastSwapPromptPartId, ReplaceAudioBody } from "@nodaro/render-rules"
import type {
  VideoDepthProvider,
  VideoDepthModelSize,
  VideoDepthColormap,
  VideoDepthResolution,
  VideoMaskProvider,
  VideoMaskZone,
  MaskCompositeBackgroundFit,
  MaskCompositeAudioSource,
  MaskCompositeFill,
  VideoFaceMeshLayers,
} from "@nodaro/shared/media"
import type { Pro3DRenderQuote, Pro3DRenderSource } from "@nodaro/shared/scene3d"
import type { ReduceMeta, WorkflowExport, WorkflowImportReport } from "@nodaro/shared/workflow"
import type { ImageCriticMode } from "@nodaro/shared/pipeline"
import type { ReferenceSheet, SheetType, SheetSkin, SheetFlavour, EntityKind, CharacterAttachColumn, ObjectAttachColumn, CreatureAttachColumn, LocationAttachColumn } from "@nodaro/shared/entities"
import type { CommunityCard, CommunitySort } from "@nodaro/shared/apps"
import type { WardrobeValue } from "@nodaro/prompts/pickers"
import type { PersonValue } from "@nodaro/prompts/person"
export type { CommunityCard } from "@nodaro/shared/apps"
import type { ReferencePhotoKind } from "@/lib/reference-photo-routing"
import type { BillingSurface, BillingAccount } from "./billing-surface"
import type { CreditAllowance } from "./spendable-credits"
import type { BalanceDisplay } from "@nodaro/sdk/credits"
import { withIdempotencyHeader } from "@/lib/idempotency-key"
import { noteServerDate } from "@/lib/server-clock"
import { runtimeApiUrl } from "@/lib/runtime-config"
import { tx, type MessageKey } from "@/lib/i18n"
import { usecaseBody, usecaseLabelVars, type UseCaseApiParams } from "@/lib/use-case-request-body"
import { SAVED_VOICE_REASON_KEY_BY_CODE, TOPIC_REASON_KEY_BY_CODE, apiErrorMessage, refusalMessage, rewordApiError } from "@/lib/api-error-copy"
import { walletRefusalOfEnvelope } from "@/lib/wallet-refusal-copy"
import { PURCHASE_LOCKED_ERROR } from "@/lib/purchase-refusal"
import { continuationRefusalOf } from "@/lib/run-workflow-errors"
import { dispatchConsentRequired } from "@/lib/consent-required-event"
import { dispatchAccessBlocked } from "@/lib/access-blocked-event"
import { trackEvent } from "@/lib/analytics/site-analytics"
import { queryKeys } from "@/lib/query-keys"
import { MAY_BE_TOO_LARGE_UNCHECKED_BYTES, UploadLaneError, UploadNotSentError, UploadRefusedError, UploadTooLargeError, parseUploadLimits, uploadRouteOf, type UploadKind, type UploadLimits } from "@/lib/upload-limits"

export const API_BASE_URL = ''

/**
 * Get auth headers with the current session's JWT token.
 * Returns { Authorization: 'Bearer ...' } or {} if no session.
 *
 * On a build with organizations, this is also where the active workspace is
 * attached — the single choke point every REST call passes through, so a new
 * call site cannot forget it. The header decides which workspace a list is
 * read from and where a create lands; it never grants access, so sending it
 * on a call that does not care is harmless and omitting it means "my
 * personal space".
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {}
  // From the SDK's session auth (lib/session-auth.ts), so a session that
  // vanished from storage signs this browser out here, and a 401 to a request
  // carrying this token is confirmed with the auth server.
  const token = await sessionToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const workspaceId = getActiveWorkspaceId()
  if (workspaceId) headers[WORKSPACE_HEADER] = workspaceId
  return headers
}

export async function getCurrentUserId(): Promise<string | undefined> {
  try {
    const supabase = createClient()
    const { data: { session } } = await supabase.auth.getSession()
    return session?.user?.id
  } catch {
    return undefined
  }
}

export class StorageExceededError extends Error {
  readonly usedBytes: number
  readonly quotaBytes: number
  readonly remainingBytes: number
  readonly tier: string

  constructor(message: string, usedBytes: number, quotaBytes: number, remainingBytes: number, tier: string) {
    super(message)
    this.name = "StorageExceededError"
    this.usedBytes = usedBytes
    this.quotaBytes = quotaBytes
    this.remainingBytes = remainingBytes
    this.tier = tier
  }
}

export class InsufficientCreditsError extends Error {
  readonly code: string
  readonly appCreditsAllowance: number
  /**
   * The refusal's own figures, RAW credits, as the 402 body carries them beside
   * `error`: what the request needs, and the balance it was compared with.
   * Either is absent when the body names none — a deployment payer's refusal
   * withholds `balance` (the pool is the operator's). Convert with
   * `creditUnits` at render, never before a comparison.
   */
  readonly required?: number
  readonly balance?: number
  /**
   * `required` is the run's estimate, not its price (`estimate: true` beside
   * the figures: a use-case node's refusal). The run is charged what it uses.
   */
  readonly estimate?: true

  constructor(message: string, code: string, appCreditsAllowance: number, figures?: { readonly required?: number; readonly balance?: number; readonly estimate?: true }) {
    super(message)
    this.name = "InsufficientCreditsError"
    this.code = code
    this.appCreditsAllowance = appCreditsAllowance
    if (figures?.required !== undefined) this.required = figures.required
    if (figures?.balance !== undefined) this.balance = figures.balance
    if (figures?.estimate === true) this.estimate = true
  }
}

/**
 * Track A (spec D10) — the requester's own per-user allowance is exhausted on
 * a deployment-payer instance.
 *
 * A SUBCLASS of InsufficientCreditsError on purpose: every existing 402 call
 * site branches on `instanceof InsufficientCreditsError` (the app runner's
 * store among them), and all of them still want to do exactly what they do
 * today — stop the run and say so. Only the copy and the remedy differ, so
 * only the sites that render a remedy need to know the difference.
 *
 * It is NOT the deployment pool running dry. That stays `insufficient_credits`
 * with the payer's balance redacted; this one is the user's slice of it, and
 * the numbers it carries are the requester's alone.
 *
 * `message` is OUR localized copy, never the server's English string: the
 * only person who can refill this allowance is the deployment's billing
 * account, and the stock "contact your administrator" line points at someone
 * who genuinely cannot (an admin has no top-up control anywhere in this
 * product).
 *
 * `required` and `remaining` are RAW credits, matching the body — the same
 * both-or-neither rule the rest of the billing surface follows. Convert with
 * `creditUnits` at render, never before a comparison.
 */
export class UserAllowanceExceededError extends InsufficientCreditsError {
  declare readonly required: number
  readonly remaining: number

  constructor(required: number, remaining: number) {
    super(tx("credits.allowanceExceeded"), "user_allowance_exceeded", 0, { required })
    this.name = "UserAllowanceExceededError"
    this.remaining = remaining
  }
}

/**
 * Thrown when a pay-as-you-go account (credits, no active subscription) tries
 * to spend from a consumer surface. The web studio is a subscription product;
 * payg credits are redeemable via the API/SDK/CLI/MCP.
 */
export class SubscriptionRequiredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SubscriptionRequiredError"
  }
}

export class TutorialCategoryInUseError extends Error {
  readonly videoCount: number
  readonly flowCount: number

  constructor(message: string, videoCount: number, flowCount: number) {
    super(message)
    this.name = "TutorialCategoryInUseError"
    this.videoCount = videoCount
    this.flowCount = flowCount
  }
}

/**
 * Thrown when an UPDATE call to a studio resource (location, character, etc.)
 * fails the optimistic-concurrency check because the row's `updated_at`
 * advanced between the caller's last fetch and this write. Callers should
 * re-fetch the row, merge, and retry. `updatedAt` is the CURRENT row's
 * server-side updated_at so the caller can rebase against it.
 */
export class ConcurrentModificationError extends Error {
  readonly updatedAt: string

  constructor(message: string, updatedAt: string) {
    super(message)
    this.name = "ConcurrentModificationError"
    this.updatedAt = updatedAt
  }
}

/**
 * The install has no nodaro.ai connection but the request needs one (the
 * exclusive nodes' 503). Callers render a Connect CTA — see
 * handleRunSingleNode's toast and the node card's header chip.
 */
export class NodaroConnectionRequiredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "NodaroConnectionRequiredError"
  }
}

/**
 * 403 `consent_required` — the account got its free credits through the
 * Chrome extension and still owes the email consent; every web surface is
 * blocked from creating until it is given. `throwApiError` dispatches the
 * consent-required event before throwing, so the welcome-offer popup opens
 * with the ask wherever the refusal happened.
 */
export class ConsentRequiredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConsentRequiredError"
  }
}

/** An admin blocked this account or its network (`403 access_blocked`). */
export class AccessBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AccessBlockedError"
  }
}

/**
 * Purchases are paused on this account for now (`403 purchase_locked`): a
 * checkout, a credit load, a plan upgrade or the billing portal was refused.
 * It ends by itself, so the message is shown and nothing is retried.
 */
export class PurchaseLockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = PURCHASE_LOCKED_ERROR
  }
}

/**
 * The error for a refused billing call. These routes answer either a bare
 * sentence (`{ error: "…" }`) or a coded refusal (`{ error: { code, message } }`);
 * both become the message on screen, and a paused account its own error type.
 */
function billingRefusalError(body: unknown, fallbackKey: MessageKey): Error {
  const raw = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined
  const envelope = raw && typeof raw === "object" ? (raw as { code?: unknown; message?: unknown }) : null
  const serverMessage = typeof raw === "string" ? raw : typeof envelope?.message === "string" ? envelope.message : undefined
  const code = typeof envelope?.code === "string" ? envelope.code : undefined
  const message = apiErrorMessage({ code, serverMessage, fallbackKey })
  return code === "purchase_locked" ? new PurchaseLockedError(message) : new Error(message)
}

/** One Webhook Output that cannot send in front of strangers — the 409 `credential_unbound` detail row. */
export interface UnboundCredentialUse {
  readonly nodeId: string
  readonly nodeLabel: string
  readonly credentialId: string
  /** The node's current URL — what the one-click lock binds the credential to. */
  readonly nodeUrl: string
  /**
   * `plain`: exists, no lock. `missing`: not the owner's, or gone.
   * `mismatch`: locked, but to an address the node's URL is not under.
   */
  readonly kind: "plain" | "missing" | "mismatch"
  readonly credentialName: string | null
  /** The node's URL comes from another node at run time; `nodeUrl` is empty and no lock can be offered here. */
  readonly urlMapped?: true
}

/**
 * 409 `credential_unbound` — publishing an app or sharing a workflow for run
 * was refused because a Webhook Output sends with a credential that is not
 * locked to an address (or no longer exists). Carries the uses so the gate
 * dialog can offer "Lock to <node URL>" and retry.
 */
export class CredentialUnboundError extends Error {
  readonly details: ReadonlyArray<UnboundCredentialUse>
  constructor(message: string, details: ReadonlyArray<UnboundCredentialUse>) {
    super(message)
    this.name = "CredentialUnboundError"
    this.details = details
  }
}

/**
 * Throws StorageExceededError if the parsed error JSON indicates storage_limit_exceeded.
 * Throws InsufficientCreditsError for credit-related 402 errors.
 * Otherwise throws a plain Error with the message (or the given fallback).
 */
export function throwApiError(errJson: Record<string, unknown> | null, fallback: MessageKey, fallbackVars?: Record<string, string | number>): never {
  const errObj = errJson?.error as Record<string, unknown> | undefined
  const code = typeof errObj?.code === "string" ? errObj.code : undefined
  const serverMessage = errObj?.message as string | undefined
  // The message every typed error below carries: the server's words in
  // English, the headline plus a translated reason elsewhere.
  // A balance refusal names the most the run can hold (`required`, beside
  // `error`): "Needs up to N credits", in the display unit.
  const required = typeof errJson?.required === "number" ? errJson.required : undefined
  const message = apiErrorMessage({ code, serverMessage, fallbackKey: fallback, ...(fallbackVars ? { fallbackVars } : {}), ...(required !== undefined ? { required } : {}) })
  // The server refused the workspace this browser had selected — the caller
  // was removed, suspended, or the organization stopped being active. The
  // selection is a preference, so the remedy is to drop it: the next call
  // runs in the personal space rather than repeating a request that cannot
  // succeed. Every REST call funnels through here, so one place is enough.
  if (errObj?.code === "not_a_member" || errObj?.code === "member_suspended") {
    clearActiveWorkspaceAfterRefusal()
  }
  if (errObj?.code === "storage_limit_exceeded") {
    throw new StorageExceededError(
      message,
      (errObj.usedBytes as number) ?? 0,
      (errObj.quotaBytes as number) ?? 0,
      (errObj.remainingBytes as number) ?? 0,
      (errObj.tier as string) ?? "free",
    )
  }
  if (errObj?.code === "subscription_required") {
    throw new SubscriptionRequiredError(message)
  }
  if (errObj?.code === "run_part_refused") {
    const details = errObj.details as Record<string, unknown> | undefined
    // The server's own sentence for the reason (each reason has its own); the reason itself is what callers branch on.
    throw new RunPartRefusedError(serverMessage ?? message, typeof details?.reason === "string" ? details.reason : "refused")
  }
  // Track A (D10). `required` and `remaining` sit BESIDE `error` in the body,
  // not inside it — the same place the existing `required` has always been.
  if (errObj?.code === "user_allowance_exceeded") {
    throw new UserAllowanceExceededError(
      (errJson?.required as number) ?? 0,
      (errJson?.remaining as number) ?? 0,
    )
  }
  if (errObj?.code === "insufficient_app_credits" || errObj?.code === "insufficient_credits") {
    // `required` and `balance` sit BESIDE `error` in the body, like the
    // allowance refusal's above; only a real number is carried.
    const balance = typeof errJson?.balance === "number" ? errJson.balance : undefined
    // `estimate: true` beside them: `required` is the run's estimate (a use-case node's refusal).
    const estimate = errJson?.estimate === true
    throw new InsufficientCreditsError(
      message,
      errObj.code as string,
      (errObj.appCreditsAllowance as number) ?? 0,
      { ...(required !== undefined ? { required } : {}), ...(balance !== undefined ? { balance } : {}), ...(estimate ? { estimate: true as const } : {}) },
    )
  }
  if (errObj?.code === "name_taken") {
    throw new CharacterNameTakenError(
      refusalMessage(serverMessage, "apiErr.nameTaken"),
      errObj.existingId as string | undefined,
    )
  }
  if (errObj?.code === "portrait_required") {
    throw new PortraitRequiredError(refusalMessage(serverMessage, "apiErr.portraitRequired"))
  }
  if (errObj?.code === "category_in_use") {
    throw new TutorialCategoryInUseError(
      message,
      (errObj.videoCount as number) ?? 0,
      (errObj.flowCount as number) ?? 0,
    )
  }
  if (errObj?.code === "nodaro_connection_required") {
    throw new NodaroConnectionRequiredError(refusalMessage(serverMessage, "apiErr.nodaroConnectionRequired"))
  }
  if (errObj?.code === "consent_required") {
    dispatchConsentRequired()
    throw new ConsentRequiredError(refusalMessage(serverMessage, "apiErr.consentRequired"))
  }
  if (errObj?.code === "access_blocked") {
    dispatchAccessBlocked()
    throw new AccessBlockedError(message)
  }
  if (errObj?.code === "concurrent_modification") {
    throw new ConcurrentModificationError(
      message,
      (errObj.updatedAt as string) ?? "",
    )
  }
  if (errObj?.code === "dedup_race_winner_unresolvable") {
    // Structured signal from the backend: the client should retry the
    // same request (same Idempotency-Key) after a short delay; the
    // canonical job will be found on the next attempt. Surfaced as a
    // typed Error so the call-site auto-retry wrapper can detect it.
    throw new DedupRaceRetryableError(
      message,
      (errObj.retryAfterSeconds as number) ?? 2,
    )
  }
  if (errObj?.code === "credential_unbound") {
    throw new CredentialUnboundError(
      message,
      Array.isArray(errObj.details) ? (errObj.details as UnboundCredentialUse[]) : [],
    )
  }
  if (errObj?.code === "prompt_parts_invalid") {
    throw new PromptPartsInvalidError(
      message,
      Array.isArray(errObj.problems) ? (errObj.problems as PromptPartProblem[]) : [],
    )
  }
  if (errObj?.code === "publish_blocked") {
    throw new TrendPublishBlockedError(
      message,
      Array.isArray(errObj.reasons) ? (errObj.reasons as TrendPublishBlocker[]) : [],
    )
  }
  // A run refused for a choice its model is not offered right now: those choices changed since
  // this page read them, so it reads them again (its controls stop offering the value).
  if (errObj?.reason === "choice_not_offered") noteRouteChoiceRefused()
  // A deployment's external wallet that declined the run may say why and offer
  // a next step (`external_wallet_denied`'s `reason`, `offer`, `actionUrl`):
  // the refusal rides on the error, for the caller that tells the reason and
  // offers the step while the session lasts. The message stays the one a
  // decline that says neither throws, so a node that keeps it keeps nothing
  // of the wallet's (lib/wallet-refusal-copy.ts).
  const walletRefusal = walletRefusalOfEnvelope(errObj)
  // Generic error: attach the machine-readable `code` so callers can branch on
  // it (e.g. classify input-fit codes as user-fixable warnings, not red errors),
  // and the server's own words, which a translated message no longer shows.
  throw Object.assign(
    new Error(message),
    walletRefusal ? { walletRefusal } : {},
    errObj?.code ? { code: errObj.code } : {},
    // A refusal's own reason beside its code (`route_cannot_take_request`'s `reason`), for a caller that names it.
    typeof errObj?.reason === "string" ? { reason: errObj.reason } : {},
    serverMessage !== undefined ? { serverMessage } : {},
    // A 400 `validation_error` names each refused field (`{ path, message }`); kept so a form can say each at its field.
    Array.isArray(errObj?.issues) ? { issues: errObj.issues } : {},
  )
}

/** The fields a refused request named (a 400 `validation_error`'s `issues`), each with a text path and message; [] for any other error. */
export function validationIssuesOf(err: unknown): Array<{ path: string; code?: string; message: string }> {
  const issues = err instanceof Error ? (err as { issues?: unknown }).issues : undefined
  if (!Array.isArray(issues)) return []
  return issues.flatMap((i) => {
    if (typeof i !== "object" || i === null) return []
    const { path, code, message } = i as { path?: unknown; code?: unknown; message?: unknown }
    if (typeof path !== "string" || typeof message !== "string") return []
    return [{ path, message, ...(typeof code === "string" ? { code } : {}) }]
  })
}

/**
 * True when the server answered 404 `not_found`. The owner-scoped DELETE
 * routes say so (instead of a lying 200) when nothing matched — a row another
 * tab already removed, or a click on a list rendered before a refetch. For a
 * delete that IS the desired end state, so a handler treats it as "already
 * gone": refresh the list and move on, never a failure toast for a row that is
 * genuinely gone (#722).
 */
export function isNotFoundError(err: unknown): boolean {
  return err instanceof Error && (err as { code?: unknown }).code === "not_found"
}

/**
 * 503 `not_ready` — the server has the feature but its database does not yet
 * (Topics before their migration reaches the database). A page says the
 * feature is not available yet; asking again soon will not change that.
 */
export function isNotReadyError(err: unknown): boolean {
  return err instanceof Error && (err as { code?: unknown }).code === "not_ready"
}

/** 503 `encryption_key_missing` — this install has no instance encryption key, so a secret cannot be stored. */
export function isEncryptionKeyMissingError(err: unknown): boolean {
  return err instanceof Error && (err as { code?: unknown }).code === "encryption_key_missing"
}

/**
 * Resolve a delete that raced a concurrent removal as success (`undefined`
 * result); every other failure propagates. For React Query mutations: wrap the
 * `mutationFn` so `onSuccess` (the list invalidation) runs for the already-gone
 * case too.
 */
export async function deleteOrAlreadyGone<T>(request: Promise<T>): Promise<T | undefined> {
  try {
    return await request
  } catch (err) {
    if (isNotFoundError(err)) return undefined
    throw err
  }
}

/**
 * Thrown when the backend signals a dedup-race winner-unresolvable
 * condition (HTTP 503 + body code `dedup_race_winner_unresolvable`).
 * The recommended response is to retry the same request with the same
 * Idempotency-Key after `retryAfterSeconds` ± 25% jitter. The
 * `withDedupRaceRetry` wrapper in this module handles this automatically.
 */
export class DedupRaceRetryableError extends Error {
  constructor(
    message: string,
    public readonly retryAfterSeconds: number,
  ) {
    super(message)
    this.name = "DedupRaceRetryableError"
  }
}

/**
 * Wrap an API call so a single `DedupRaceRetryableError` is automatically
 * retried after the backend-advised delay ± 25% jitter. If the retry also
 * throws, the error propagates to the caller. Most generate/run wrappers
 * in api.ts should be wrapped in this helper at their call site (see
 * run-handlers.ts for the workflow Run path).
 */
export async function withDedupRaceRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (!(err instanceof DedupRaceRetryableError)) throw err
    // ±25% jitter on the backend-advised value so concurrent retries
    // from a 503 cluster don't all hit the DB on the same tick.
    const jitterMs = (Math.random() - 0.5) * 0.5 * err.retryAfterSeconds * 1000
    const waitMs = Math.max(0, err.retryAfterSeconds * 1000 + jitterMs)
    await new Promise((r) => setTimeout(r, waitMs))
    return await fn()  // single retry — if this throws, caller handles it
  }
}

// ---------------------------------------------------------------------------
// Workflow context — lets single-node runs tag jobs with a workflowId so they
// appear in the execution history list for that workflow.
// ---------------------------------------------------------------------------

let _currentWorkflowId: string | null = null
let _forcePrivate = false
let _userPromptTemplate: string | undefined = undefined
let _pendingNodeId: string | null = null

/** Call from WorkflowEditor on mount/change to set the active workflow. */
export function setCurrentWorkflowId(id: string | null) {
  _currentWorkflowId = id
}

/** Set forcePrivate flag for the next API call (auto-resets after use). */
export function setForcePrivate(value: boolean) {
  _forcePrivate = value
}

/** Tag the NEXT job-creating API call with the canvas node id (auto-resets after
 *  use, like forcePrivate). Persisted to jobs.node_id so a single-node run's
 *  in-flight progress can be restored after a page reload (Gap 3). */
export function setCurrentNodeId(id: string | null) {
  _pendingNodeId = id
}

/**
 * Set the user-typed prompt template for the next API call (auto-resets).
 * The frontend resolves variables before sending; this captures the
 * unresolved template so it lands in `jobs.input_data.userPrompt` for
 * debugging "what the user typed" vs "what was sent to the AI".
 * Pass `undefined` for executors with no user-typed prompt at this node.
 */
export function setUserPromptTemplate(template: string | undefined) {
  _userPromptTemplate = template
}

/**
 * Headers a run names its own job requests with (an editor agent's Edit with
 * AI run: its panel and its run, `X-Editor-Panel` + `X-Editor-Run`), and the
 * routes they may go to, set only while `withJobHeaders` calls its `start`.
 */
let _jobHeaders: { readonly headers: Readonly<Record<string, string>>; readonly routes: ReadonlySet<string> } | null = null

/**
 * Calls `start` with `headers` on every job request it makes before its first
 * await to one of `routes`, and on nothing else: a job call builds its request
 * as it starts (`apiJson` takes them before it waits for anything), and they
 * are cleared the moment `start` returns, so they never reach a later call,
 * the person's own included. A request to any other route goes without them
 * (the server refuses a run's label on a route that is no part of a run). Null
 * headers: `start` is called as it is.
 */
export function withJobHeaders<T>(headers: Readonly<Record<string, string>> | null | undefined, start: () => T, routes: ReadonlySet<string>): T {
  if (!headers) return start()
  const before = _jobHeaders
  _jobHeaders = { headers, routes }
  try {
    return start()
  } finally {
    _jobHeaders = before
  }
}

/** A job an agent-started editor run asked for that its quote does not cover (`run_part_refused`): nothing was held, and the same job will not fit. */
export class RunPartRefusedError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message)
    this.name = "RunPartRefusedError"
  }
}

/**
 * Spread workflowId / forcePrivate / userPrompt / nodeId into a body object.
 * Call it before the request's first `await`: the one-shot values are the
 * starting node's only until another node's run sets its own, which can happen
 * during any await (two nodes start together). Kept private so
 * `__tests__/api-run-context-order.test.ts` sees every call.
 */
function withWorkflowId<T extends Record<string, unknown>>(body: T): T {
  let result = body
  if (_currentWorkflowId) {
    result = { ...result, workflowId: _currentWorkflowId }
  }
  if (_forcePrivate) {
    result = { ...result, forcePrivate: true }
    _forcePrivate = false // auto-reset after use
  }
  if (_userPromptTemplate !== undefined) {
    result = { ...result, userPrompt: _userPromptTemplate }
    _userPromptTemplate = undefined // auto-reset after use
  }
  if (_pendingNodeId) {
    result = { ...result, nodeId: _pendingNodeId }
    _pendingNodeId = null // auto-reset after use
  }
  return result
}

/**
 * Shared JSON-fetch envelope for the ~150 same-origin REST calls that POST a
 * JSON body (or GET with none), attach auth + `Content-Type`, and on `!res.ok`
 * route the error through `throwApiError`. Collapses the repeated
 * `fetch → !ok → throwApiError → res.json()` boilerplate into one place.
 *
 * - `body` is JSON-stringified; omit it for body-less calls (no `Content-Type`).
 * - `workflowId: true` wraps the body in `withWorkflowId(...)` (workflowId /
 *   forcePrivate / userPrompt injection) — opt-in so non-job calls don't get it.
 *   The body is built as the call starts, before it waits for anything.
 * - `idempotencyKey` adds the `Idempotency-Key` header when present.
 *
 * Behavior is identical to the inline form (pinned by
 * `__tests__/api-{error-dispatch,common-contract,context-injection}.test.ts`).
 * NOT for FormData uploads or SSE/`streamRequest` calls — those stay bespoke.
 * Exported for the node units' own api.ts (frontend/src/nodes/<type>/api.ts).
 */
export async function apiJson<T>(
  path: string,
  opts: {
    method?: string
    body?: Record<string, unknown>
    label: MessageKey
    /** The values `label`'s text names (`{label}`, …). */
    labelVars?: Record<string, string | number>
    workflowId?: boolean
    idempotencyKey?: string
    /** Cuts the request when aborted (a node's Stop). */
    signal?: AbortSignal
  },
): Promise<T> {
  const { method = "POST", body, label, labelVars, workflowId, idempotencyKey, signal } = opts
  const payload = body !== undefined ? JSON.stringify(workflowId ? withWorkflowId(body) : body) : undefined
  // A job request takes its run's headers as it starts, before it waits for anything (`withJobHeaders`).
  const jobHeaders = workflowId && _jobHeaders?.routes.has(path) ? _jobHeaders.headers : null
  const authHeaders = await getAuthHeaders()
  let headers: Record<string, string> = payload !== undefined
    ? { "Content-Type": "application/json", ...authHeaders }
    : authHeaders
  if (jobHeaders) headers = { ...headers, ...jobHeaders }
  if (idempotencyKey) headers = withIdempotencyHeader(headers, idempotencyKey)
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    ...(payload !== undefined ? { body: payload } : {}),
    ...(signal ? { signal } : {}),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, label, labelVars)
  }
  // Guard the success path against a non-JSON 200 body. This happens when the
  // Vite dev proxy serves the SPA index.html while the backend is mid-restart
  // (tsx watch), or a gateway returns an HTML error page — parsing it raw
  // surfaced "Unexpected token '<', <!DOCTYPE …" to the user. Keep using
  // res.json() (so every existing response mock keeps working) but replace the
  // raw parser error with the route's friendly label + a retry hint.
  try {
    return (await res.json()) as T
  } catch {
    throw new Error(tx("apiErr.unexpectedResponse", { context: tx(label, labelVars) }))
  }
}

// --- UGC video (Nodaro Cloud only) ---
//
// Every UGC call goes through `ugcApi`, never `apiJson`: `apiJson` keeps no HTTP
// status, so a deployment without the UGC routes (Fastify's own 404, whose
// `error` is a string) would read as a generic failure instead of the sentence
// both engines show (`ugcFailure`).

/** A failed UGC call: the HTTP status and raw body survive, and the message is the one both engines show (`ugcFailure`). */
export class UgcApiError extends Error {
  readonly status: number
  readonly body: string

  constructor(status: number, body: string) {
    super(ugcFailure(status, body))
    this.name = "UgcApiError"
    this.status = status
    this.body = body
  }

  /** The route's stable `error.code`, when its body names one. */
  get code(): string | undefined {
    try {
      const parsed = JSON.parse(this.body) as { error?: { code?: unknown } } | null
      const code = parsed && typeof parsed === "object" ? parsed.error?.code : undefined
      return typeof code === "string" ? code : undefined
    } catch {
      return undefined
    }
  }
}

/** A UGC call's 402 that names the route's `required` and `balance` (the buy-credits dialog's numbers): still an InsufficientCreditsError. */
export class UgcInsufficientCreditsError extends InsufficientCreditsError {
  declare readonly required: number
  declare readonly balance: number

  constructor(message: string, required: number, balance: number) {
    super(message, "insufficient_credits", 0, { required, balance })
    this.name = "UgcInsufficientCreditsError"
  }
}

/** Codes `throwApiError` turns into the typed errors the editor listens for (buy-credits, allowance, storage, subscription, consent). */
const UGC_TYPED_API_CODES: ReadonlySet<string> = new Set([
  "insufficient_credits",
  "insufficient_app_credits",
  "user_allowance_exceeded",
  "subscription_required",
  "storage_limit_exceeded",
  "consent_required",
])

/** What a UGC call may carry beyond its body. */
export interface UgcCallOptions {
  /** The call's `Idempotency-Key`: a repeat of the same request is answered with the job it already started. */
  readonly idempotencyKey?: string
  /** Gives the call up (a Stop, or a wait that ran too long). */
  readonly signal?: AbortSignal
}

const isPlainObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x)

async function ugcApi<T>(
  path: string,
  opts: { method?: "GET" | "POST"; body?: Record<string, unknown>; workflowId?: boolean; label: MessageKey; idempotencyKey?: string; signal?: AbortSignal },
): Promise<T> {
  const { method = "POST", body, workflowId, label, idempotencyKey, signal } = opts
  const payload = body !== undefined ? JSON.stringify(workflowId ? withWorkflowId(body) : body) : undefined
  const authHeaders = await getAuthHeaders()
  let headers: Record<string, string> = payload !== undefined ? { "Content-Type": "application/json", ...authHeaders } : authHeaders
  if (idempotencyKey) headers = withIdempotencyHeader(headers, idempotencyKey)
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    ...(payload !== undefined ? { body: payload } : {}),
    ...(signal ? { signal } : {}),
  })
  // A result the editor lands after this call is stamped on the server's clock (lib/server-clock.ts).
  noteServerDate(res.headers?.get?.("date"))
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    let json: Record<string, unknown> | null = null
    try {
      const parsed: unknown = JSON.parse(text)
      json = isPlainObject(parsed) ? parsed : null
    } catch {
      /* not JSON: Fastify's text 404, a proxy page */
    }
    const errObj = isPlainObject(json?.error) ? json.error : undefined
    const code = typeof errObj?.code === "string" ? errObj.code : undefined
    // Only a 402 that names both numbers gets the dialog's error. A deployment payer's 402 names
    // `required` and withholds `balance`: it falls through to throwApiError's plain
    // InsufficientCreditsError, so no dialog ever shows a balance of 0.
    if (code === "insufficient_credits" && typeof json?.required === "number" && typeof json?.balance === "number") {
      const serverMessage = typeof errObj?.message === "string" ? errObj.message : undefined
      throw new UgcInsufficientCreditsError(apiErrorMessage({ code, serverMessage, fallbackKey: label }), json.required, json.balance)
    }
    if (code !== undefined && UGC_TYPED_API_CODES.has(code)) throwApiError(json, label)
    // A deployment's wallet that said why it declined (or offered a next step): the error a
    // decline that says neither throws, with the refusal beside its code for the toast and the
    // node to tell while the session lasts.
    const walletRefusal = walletRefusalOfEnvelope(errObj)
    if (walletRefusal !== undefined) throw Object.assign(new UgcApiError(res.status, text), { walletRefusal })
    throw new UgcApiError(res.status, text)
  }
  try {
    return (await res.json()) as T
  } catch {
    throw new Error(tx("apiErr.unexpectedResponse", { context: tx(label) }))
  }
}

/** POST /v1/ugc/creator — the creator builder's answer: the calls that draw (or check) the creator. */
export function ugcCreatorApi(body: Record<string, unknown>, opts: UgcCallOptions = {}): Promise<Record<string, unknown>> {
  return ugcApi("/v1/ugc/creator", { body, workflowId: true, label: "apiErr.startCharacterGeneration", idempotencyKey: opts.idempotencyKey })
}

/** GET /v1/ugc/categories — free; answered only where the UGC routes are served. */
export function ugcCategoriesApi(): Promise<{ categories: unknown[] }> {
  return ugcApi("/v1/ugc/categories", { method: "GET", label: "apiErr.startScriptGeneration" })
}

/** POST /v1/ugc/script — a job; its row holds the plan. */
export function ugcScriptApi(body: Record<string, unknown>, opts: UgcCallOptions = {}): Promise<{ jobId: string; deduped?: boolean }> {
  return ugcApi("/v1/ugc/script", { body, workflowId: true, label: "apiErr.startScriptGeneration", idempotencyKey: opts.idempotencyKey })
}

/** POST /v1/ugc/clips — answered in the call: the tickets, the sized plan, the transcript. */
export function ugcClipsApi(body: Record<string, unknown>, opts: UgcCallOptions = {}): Promise<Record<string, unknown>> {
  return ugcApi("/v1/ugc/clips", { body, workflowId: true, label: "apiErr.startVideoGeneration", idempotencyKey: opts.idempotencyKey })
}

/** What the clips of one run cost: one line per clip, the expected total and what is held while they render. */
/** One line of a UGC quote or estimate: its English label, its credits, and the id the editor names it by (a clip with its number and length). */
export interface UgcQuoteLine {
  readonly label: string
  readonly credits: number
  readonly key?: string
  readonly n?: number
  readonly seconds?: number
}

export interface UgcClipsQuote {
  readonly lines: ReadonlyArray<UgcQuoteLine>
  readonly expected: number
  readonly ceiling: number
}

/** POST /v1/ugc/quote — the canvas UGC Clips quote, priced by this platform. */
export function ugcQuoteApi(body: { readonly tickets: readonly unknown[]; readonly hasCards: boolean; readonly finishes?: boolean }, opts: UgcCallOptions = {}): Promise<UgcClipsQuote> {
  return ugcApi("/v1/ugc/quote", {
    body: { tickets: [...body.tickets], hasCards: body.hasCards, ...(body.finishes ? { finishes: true } : {}) },
    label: "apiErr.startVideoGeneration",
    signal: opts.signal,
  })
}

/**
 * The ticket form of `POST /v1/ugc/quote` for a run's saved clips: the clips it expects handed back
 * (each by place, from 1, with its take's job and the Re-render count the run sends), which the
 * server checks against the caller's own jobs before it prices any at nothing.
 */
export interface UgcTicketQuoteRequest {
  readonly tickets: readonly string[]
  readonly hasCards: boolean
  readonly finishes: boolean
  readonly reusedClips: readonly UgcReuseClaim[]
}

/** That quote's answer, with the expected credits and the hold of each part. */
export interface UgcTicketQuote extends UgcClipsQuote {
  readonly parts: Readonly<Record<UgcEstimatePart, number>>
  readonly holdParts: Readonly<Record<UgcEstimatePart, number>>
  /** The parts whose figure holds a metered LLM call's estimate (charged its actual usage): a figure counting one is `≈`. Absent: none. */
  readonly estimateParts?: readonly UgcEstimatePart[]
}

/** POST /v1/ugc/quote, the ticket form for a run's saved clips: what rendering the ones it does not hand back costs. */
export function ugcTicketQuoteApi(request: UgcTicketQuoteRequest, opts: { readonly signal?: AbortSignal } = {}): Promise<UgcTicketQuote> {
  return ugcApi("/v1/ugc/quote", {
    body: {
      tickets: request.tickets.map((wire) => JSON.parse(wire) as unknown),
      hasCards: request.hasCards,
      ...(request.finishes ? { finishes: true } : {}),
      ...(request.reusedClips.length > 0 ? { reusedClips: request.reusedClips.map(({ clip, jobId, nonce }) => ({ clip, jobId, nonce })) } : {}),
    },
    label: "apiErr.estimateVideoCredits",
    signal: opts.signal,
  })
}

/**
 * The hold check of a video cut from one recorded speech, before its clips render: the clips' quote with
 * `runHold` (`ugcRenderHoldBody` builds the request, `ugcRenderHoldVerdict` reads the answer, @nodaro/shared).
 */
export function ugcRenderHoldApi(request: { readonly path: string; readonly body: Record<string, unknown> }, opts: UgcCallOptions = {}): Promise<unknown> {
  return ugcApi(request.path, { body: request.body, label: "apiErr.startVideoGeneration", signal: opts.signal })
}

/** The estimate form of `POST /v1/ugc/quote`: what a whole UGC video costs, with the expected credits of each part. */
export interface UgcRunEstimate {
  readonly lines: ReadonlyArray<UgcQuoteLine>
  readonly expected: number
  readonly ceiling: number
  readonly range: readonly [number, number]
  readonly worstCase: number
  /** Each part's expected credits at the target length; they add up to `expected`. */
  readonly parts: Readonly<Record<UgcEstimatePart, number>>
  /** What each part holds while the clips render (each clip at the server's multiple of its price, at the longest length); they add up to `worstCase`. */
  readonly holdParts: Readonly<Record<UgcEstimatePart, number>>
  /** The parts whose figure holds a metered LLM call's estimate (charged its actual usage): a figure counting one is `≈`. Absent: none. */
  readonly estimateParts?: readonly UgcEstimatePart[]
  /**
   * The plan's line limits, in characters — the opening line's, a beat line's, the closing
   * line's — from the plugin's own schema. Absent where the server has none to give (an older
   * plugin). Read untrusted (`readUgcPlanLineLimits`).
   */
  readonly limits?: unknown
}

/** What the estimate is asked: the graph's inputs, and whether the run draws every creator option (an editor run does). */
export type UgcEstimateRequest = UgcEstimateInput & { readonly rendersEveryCandidate?: boolean }

/** POST /v1/ugc/quote, the estimate form — a UGC video's price, from this platform's own price rows. */
export function ugcEstimateApi(estimate: UgcEstimateRequest, opts: { readonly signal?: AbortSignal } = {}): Promise<UgcRunEstimate> {
  return ugcApi("/v1/ugc/quote", { body: { estimate: { ...estimate } }, label: "apiErr.estimateVideoCredits", signal: opts.signal })
}

/** POST /v1/ugc/clip — a job; its row holds the clip. */
export function ugcClipApi(body: Record<string, unknown>, opts: UgcCallOptions = {}): Promise<{ jobId: string; deduped?: boolean }> {
  return ugcApi("/v1/ugc/clip", { body, workflowId: true, label: "apiErr.startVideoGeneration", idempotencyKey: opts.idempotencyKey })
}

/** POST /v1/ugc/cards — answered in the call: the layer plan, the caption timing, the Notes. */
export function ugcCardsApi(body: Record<string, unknown>, opts: UgcCallOptions = {}): Promise<Record<string, unknown>> {
  return ugcApi("/v1/ugc/cards", { body, workflowId: true, label: "apiErr.startVideoGeneration", idempotencyKey: opts.idempotencyKey })
}

/** The public routes a UGC node's own steps run as jobs: UGC Creator's images and readings, UGC Cards' timing. */
export type UgcChildJobPath =
  | "/v1/generate-image" | "/v1/image-to-image" | "/v1/image-to-text/describe" | "/v1/forced-alignment" | "/v1/transcribe"
  // A UGC video cut from one recorded speech: UGC Clips' speech and its split, UGC Finish's finish.
  | "/v1/text-to-speech" | "/v1/ugc/segments" | "/v1/ugc/finish"

const UGC_CHILD_LABEL: Readonly<Record<UgcChildJobPath, MessageKey>> = {
  "/v1/generate-image": "apiErr.startImageGeneration",
  "/v1/image-to-image": "apiErr.startImageTransformation",
  "/v1/image-to-text/describe": "apiErr.describeImage",
  "/v1/forced-alignment": "apiErr.startForcedAlignment",
  "/v1/transcribe": "apiErr.startTranscription",
  "/v1/text-to-speech": "apiErr.startTextToSpeechGeneration",
  "/v1/ugc/segments": "apiErr.startTrimAudio",
  "/v1/ugc/finish": "apiErr.startVideoEdit",
}

/**
 * One step of a UGC node as its public job. A reading answers in the call (`generatedText`);
 * every other step, and a reading handed back by its key, is a job to poll. Failures read as
 * the orchestrator's do (`ugcFailure`).
 */
export function startUgcChildJob(path: UgcChildJobPath, body: Record<string, unknown>, opts: UgcCallOptions = {}): Promise<{ jobId: string; generatedText?: string; deduped?: boolean }> {
  return ugcApi(path, { body, workflowId: true, label: UGC_CHILD_LABEL[path], idempotencyKey: opts.idempotencyKey })
}


// --- Generate Image (E2E spike) ---

export async function generateImage(
  prompt: string,
  referenceImageUrls?: string[],
  provider?: string,
  characterDescriptions?: string[],
  aspectRatio?: string,
  userId?: string,
  resolution?: string,
  quality?: string,
  negativePrompt?: string,
  seed?: number,
  renderingSpeed?: string,
  styleType?: string,
  expandPrompt?: boolean,
  identity?: {
    /** When true, the backend appends the character's canonical_description
     *  + identity-preserve suffix to the prompt. Requires attachToCharacterId. */
    injectCharacterContext?: boolean
    /** Character row id (uuid). Looked up by the backend scoped to the caller. */
    attachToCharacterId?: string
  },
  /**
   * Internal-only hint for single-node Run of a generate-image node whose
   * single wired character has a successful LoRA. The backend swaps to
   * `flux-lora-character` (3cr) when this is set; the public SDK never sets
   * it. Pair with `provider = "flux-lora-character"`.
   *
   * Carries the character row id — backend looks up the resolved Replicate
   * version + trigger word server-side scoped by `req.userId`.
   */
  internalLora?: { readonly characterId: string },
  /**
   * Optional Idempotency-Key. When supplied, the backend deduplicates POSTs
   * sharing this key — the safe way to protect against React StrictMode
   * double-fires, network retries, and double-clicks WITHOUT collapsing
   * intentional re-runs (the user clicking Generate twice to get two
   * variations gets two different keys → two jobs). Callers should
   * generate ONE UUID per click via `generateIdempotencyKey()` and pass
   * the same value to all retries of that click.
   */
  idempotencyKey?: string,
  /**
   * Inpaint / i2i levers. `baseImageUrl` + `maskUrl` together turn this into
   * an in-place inpaint (white mask = edit region, black = keep). `strength`
   * and `guidanceScale` are provider-gated on the backend. All four are only
   * placed on the body when present (mirrors negativePrompt/seed).
   */
  inpaint?: {
    baseImageUrl?: string
    maskUrl?: string
    strength?: number
    guidanceScale?: number
    background?: string
    /** The file the run writes, a GIF's frames and speed, an SVG's level (each only when set; the route snaps them per model). */
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    /** A set's images (2 to 10), on a model that makes sets; the route drops it on any other. */
    imageSetCount?: number
    /** Which character each reference came from, so the route can send a character's views as one named subject (Kling Image 4.0). */
    referenceCharacters?: ReadonlyArray<import("@/lib/reference-characters").ReferenceCharacter>
    /** A video the model reads as a reference (Nano Banana 3); the route refuses one a model cannot use, before anything is held. */
    referenceVideoUrls?: readonly string[]
  },
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { prompt }
  if (referenceImageUrls && referenceImageUrls.length > 0) {
    body.referenceImageUrls = referenceImageUrls
  }
  if (characterDescriptions && characterDescriptions.length > 0) {
    body.characterDescriptions = characterDescriptions
  }
  if (provider) {
    body.provider = provider
  }
  if (aspectRatio) {
    body.aspectRatio = aspectRatio
  }
  if (resolution) {
    body.resolution = resolution
  }
  if (quality) {
    body.quality = quality
  }
  if (negativePrompt) {
    body.negativePrompt = negativePrompt
  }
  if (seed != null) {
    body.seed = seed
  }
  if (renderingSpeed) {
    body.renderingSpeed = renderingSpeed
  }
  if (styleType) {
    body.styleType = styleType
  }
  if (expandPrompt != null) {
    body.expandPrompt = expandPrompt
  }
  if (userId) {
    body.userId = userId
  }
  if (identity?.injectCharacterContext) {
    body.injectCharacterContext = true
  }
  if (identity?.attachToCharacterId) {
    body.attachToCharacterId = identity.attachToCharacterId
  }
  if (internalLora) {
    body._internalLora = internalLora
    body.provider = FLUX_LORA_CHARACTER_MODEL_ID
  }
  if (inpaint?.baseImageUrl) {
    body.baseImageUrl = inpaint.baseImageUrl
  }
  if (inpaint?.maskUrl) {
    body.maskUrl = inpaint.maskUrl
  }
  if (inpaint?.strength != null) {
    body.strength = inpaint.strength
  }
  if (inpaint?.guidanceScale != null) {
    body.guidanceScale = inpaint.guidanceScale
  }
  if (inpaint?.background) {
    body.background = inpaint.background
  }
  if (inpaint?.outputFormat) body.outputFormat = inpaint.outputFormat
  if (inpaint?.gifFrames != null) body.gifFrames = inpaint.gifFrames
  if (inpaint?.gifFrameDurationMs != null) body.gifFrameDurationMs = inpaint.gifFrameDurationMs
  if (inpaint?.svgLevel) body.svgLevel = inpaint.svgLevel
  if (inpaint?.imageSetCount != null && inpaint.imageSetCount > 1) body.imageSetCount = inpaint.imageSetCount
  if (inpaint?.referenceCharacters && inpaint.referenceCharacters.length > 0) body.referenceCharacters = inpaint.referenceCharacters
  if (inpaint?.referenceVideoUrls && inpaint.referenceVideoUrls.length > 0) body.referenceVideoUrls = [...inpaint.referenceVideoUrls]
  return apiJson("/v1/generate-image", {
    body,
    workflowId: true,
    idempotencyKey,
    label: "apiErr.startImageGeneration",
  })
}

// --- Reference Board ---

export async function createReferenceBoard(body: {
  provider: string
  boardTemplate: string
  prompt?: string
  negativePrompt?: string
  aspectRatio?: string
  resolution?: string
  quality?: string
  seed?: number
  referenceImageUrls?: string[]
  entityName?: string
  entityDescription?: string
  idempotencyKey?: string
}): Promise<{ jobId: string }> {
  const { idempotencyKey, ...rest } = body
  return apiJson("/v1/reference-board", {
    body: rest,
    workflowId: true,
    idempotencyKey,
    label: "apiErr.startReferenceBoardGeneration",
  })
}

// --- Edit Image (KIE.ai only) ---

export async function editImage(
  imageUrl: string,
  prompt?: string,
  provider?: string,
  userId?: string,
  options?: {
    upscaleFactor?: string
    targetResolution?: string
    aspectRatio?: string
    negativePrompt?: string
    style?: string
    seed?: number
    referenceImageUrls?: string[]
    maskUrl?: string
  }
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { imageUrl }
  if (prompt) {
    body.prompt = prompt
  }
  if (provider) {
    body.provider = provider
  }
  if (userId) {
    body.userId = userId
  }
  if (options?.upscaleFactor) {
    body.upscaleFactor = options.upscaleFactor
  }
  if (options?.targetResolution) {
    body.targetResolution = options.targetResolution
  }
  if (options?.aspectRatio) {
    body.aspectRatio = options.aspectRatio
  }
  if (options?.negativePrompt) {
    body.negativePrompt = options.negativePrompt
  }
  if (options?.style) {
    body.style = options.style
  }
  if (options?.seed != null) {
    body.seed = options.seed
  }
  if (options?.referenceImageUrls?.length) {
    body.referenceImageUrls = options.referenceImageUrls
  }
  if (options?.maskUrl) {
    body.maskUrl = options.maskUrl
  }
  return apiJson("/v1/edit-image", {
    body,
    workflowId: true,
    label: "apiErr.startImageEditing",
  })
}

// --- Grok 2 task-chained ops (free segment map + region edit) ---
// Both reference a PRIOR grok-2 generation via its KIE task id (the
// generation result's `kieTaskId`) instead of an image URL.

/** Start a FREE grok-2 segment-map job. The job's output images are the
 *  region cutouts; `output_data.segments` carries order-aligned
 *  {index, name, bbox?}. Passing the source image URL lets the worker
 *  recover each region's on-image placement (bbox) by template matching —
 *  omit it and segments come back without geometry. */
export async function grokSegmentMap(taskId: string, imageUrl?: string): Promise<{ jobId: string }> {
  return apiJson("/v1/edit-image", {
    body: { provider: "grok-2-segment", taskId, ...(imageUrl ? { imageUrl } : {}) },
    workflowId: true,
    label: "apiErr.startRegionDetection",
  })
}

/** Prompt edit of a prior grok-2 generation — whole-image, or restricted to
 *  the named regions whose 1-based segment indexes are passed. */
export async function grokRegionEdit(
  taskId: string,
  prompt: string,
  maskIndexes?: readonly number[],
): Promise<{ jobId: string }> {
  return apiJson("/v1/edit-image", {
    body: {
      provider: "grok-2-edit",
      taskId,
      prompt,
      ...(maskIndexes?.length ? { maskIndexes: [...maskIndexes] } : {}),
    },
    workflowId: true,
    label: "apiErr.startRegionEdit",
  })
}

// --- Image to Image (transform image with prompt) ---

export async function imageToImage(
  imageUrl: string,
  prompt: string,
  provider?: string,
  userId?: string,
  referenceImageUrls?: string[],
  options?: {
    strength?: number
    aspectRatio?: string
    resolution?: string
    quality?: string
    background?: string
    /** The file the edit writes, a GIF's frames and speed, an SVG's level (each only when set; the route snaps them per model). */
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    negativePrompt?: string
    seed?: number
    renderingSpeed?: string
    guidanceScale?: number
    maskUrl?: string
    /** Character Studio auto-attach (optional). */
    attachToCharacterId?: string
    attachToColumn?: "expressions" | "poses" | "angles" | "body_angles" | "lighting_variations"
    attachName?: string
    /** When true, the backend appends the character's canonical_description
     *  + identity-preserve suffix to the prompt (non-studio path; studio
     *  path is unaffected — see backend route). Requires attachToCharacterId. */
    injectCharacterContext?: boolean
    /** A video the model reads as a reference (Nano Banana 3); the route refuses one a model cannot use, before anything is held. */
    referenceVideoUrls?: readonly string[]
  }
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { imageUrl, prompt }
  if (provider) {
    body.provider = provider
  }
  if (userId) {
    body.userId = userId
  }
  if (referenceImageUrls && referenceImageUrls.length > 0) {
    body.referenceImageUrls = referenceImageUrls
  }
  if (options?.strength != null) body.strength = options.strength
  if (options?.aspectRatio) body.aspectRatio = options.aspectRatio
  if (options?.resolution) body.resolution = options.resolution
  if (options?.quality) body.quality = options.quality
  if (options?.background) body.background = options.background
  if (options?.outputFormat) body.outputFormat = options.outputFormat
  if (options?.gifFrames != null) body.gifFrames = options.gifFrames
  if (options?.gifFrameDurationMs != null) body.gifFrameDurationMs = options.gifFrameDurationMs
  if (options?.svgLevel) body.svgLevel = options.svgLevel
  if (options?.negativePrompt) body.negativePrompt = options.negativePrompt
  if (options?.seed != null) body.seed = options.seed
  if (options?.renderingSpeed) body.renderingSpeed = options.renderingSpeed
  if (options?.guidanceScale != null) body.guidanceScale = options.guidanceScale
  if (options?.maskUrl) body.maskUrl = options.maskUrl
  if (options?.attachToCharacterId) body.attachToCharacterId = options.attachToCharacterId
  if (options?.attachToColumn) body.attachToColumn = options.attachToColumn
  if (options?.attachName) body.attachName = options.attachName
  if (options?.injectCharacterContext) body.injectCharacterContext = true
  if (options?.referenceVideoUrls && options.referenceVideoUrls.length > 0) body.referenceVideoUrls = [...options.referenceVideoUrls]
  return apiJson("/v1/image-to-image", {
    body,
    workflowId: true,
    label: "apiErr.startImageTransformation",
  })
}

// --- Modify Image (delegates to edit-image or image-to-image backend routes) ---

export async function modifyImage(
  imageUrl: string,
  prompt: string,
  provider?: string,
  userId?: string,
  referenceImageUrls?: string[],
  options?: {
    strength?: number
    aspectRatio?: string
    resolution?: string
    quality?: string
    background?: string
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    negativePrompt?: string
    seed?: number
    renderingSpeed?: string
    guidanceScale?: number
    maskUrl?: string
    style?: string
    /** Character Studio auto-attach (only honored on the /v1/image-to-image path —
     *  /v1/edit-image / nano-banana-edit doesn't currently auto-attach). */
    attachToCharacterId?: string
    attachToColumn?: "expressions" | "poses" | "angles" | "body_angles" | "lighting_variations"
    attachName?: string
    /** A video the model reads as a reference (Nano Banana 3, on /v1/image-to-image). */
    referenceVideoUrls?: readonly string[]
  }
): Promise<{ jobId: string }> {
  // nano-banana-edit routes through /v1/edit-image
  if (provider === "nano-banana-edit") {
    return editImage(imageUrl, prompt, provider, userId, {
      aspectRatio: options?.aspectRatio,
      negativePrompt: options?.negativePrompt,
      style: options?.style,
      seed: options?.seed,
      referenceImageUrls,
    })
  }
  // All other providers route through /v1/image-to-image
  return imageToImage(imageUrl, prompt, provider, userId, referenceImageUrls, options)
}

// --- Upscale Image (delegates to edit-image backend route) ---

export async function upscaleImage(
  imageUrl: string,
  provider?: string,
  options?: { upscaleFactor?: string; targetResolution?: string }
): Promise<{ jobId: string }> {
  return editImage(imageUrl, undefined, provider ?? "recraft-upscale", undefined, options)
}

// --- Remove Background (delegates to edit-image backend route) ---

export async function removeBackground(
  imageUrl: string,
): Promise<{ jobId: string }> {
  return editImage(imageUrl, undefined, "recraft-remove-bg")
}

// --- Upload-time image moderation (G3) -------------------------------------
// Calls the deployment's moderation plugin route (POST /v1/moderate-image,
// provided via @nodaroai/cloud-plugins registerRoutes — NOT a core route).
// Advisory + fail-OPEN: this throws on a non-200 / network error and the
// caller (upload-image-node) swallows it, clearing status rather than
// blocking the upload. The upload-image node only calls this when
// runtimeUploadModerationEnabled() is true, so mainline (no plugin) never
// reaches it.
export async function moderateImage(url: string): Promise<{ ok: boolean; reason?: string }> {
  const res = await fetch(`${API_BASE_URL}/v1/moderate-image`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify({ url }),
  })
  if (!res.ok) throw new Error(`moderate-image failed: ${res.status}`)
  return (await res.json()) as { ok: boolean; reason?: string }
}

export async function generateCharacter(data: {
  name: string
  description?: string
  gender?: string
  style?: string
  baseOutfit?: string
  sourceImageUrl?: string
  provider?: string
  userId?: string
  /** Character Studio: worker writes the resulting URL to this character's source_image_url after generation. */
  attachToCharacterId?: string
  /** Character Studio (Task 6): N-portrait batch (1, 2, or 4). Defaults to 1 server-side. */
  count?: 1 | 2 | 4
  /** Character Studio (Task 6): seed prompt for variant diversification. */
  seedPrompt?: string
  /** Character Studio (Task 6): reference photos tagged by camera angle/kind. */
  referencePhotos?: Array<{
    url: string
    kind: "frontFace" | "sideLeft" | "sideRight" | "threeQuarterLeft" | "threeQuarterRight" | "frontBody" | "other"
  }>
  /** Explicit aspect ratio — wins against everything else. */
  aspectRatio?: "1:1" | "3:4" | "16:9" | "9:16"
  /** Character node toggle — wins against the per-asset default (portrait = 3:4),
   *  loses to `aspectRatio`. Driven by the character node's 4-pill UI. */
  characterNodeAspectRatio?: "1:1" | "3:4" | "16:9" | "9:16"
  /** Element/asset injection: composed text from nodes wired into the character
   *  node's Assets handle, resolved by the editor at generate time. Woven into
   *  the portrait prompt server-side; never mutates the stored description. */
  injectedAssets?: string
  /** Element/asset injection (P2): identity/character sources wired to the
   *  Assets handle, each with a chosen facet. The backend extracts the facet
   *  from `sourceText` (e.g. just the hair) and weaves it into the portrait
   *  prompt — the character→character facet case. */
  facetInjections?: Array<{ sourceText: string; facet: string }>
}): Promise<{ jobId: string; jobIds: string[] }> {
  return apiJson("/v1/generate-character", {
    body: data,
    workflowId: true,
    label: "apiErr.startCharacterGeneration",
  })
}

export async function generateCharacterAsset(data: {
  assetType:
    | "expressions"
    | "poses"
    | "lighting"
    | "angles"
    | "headAngles"
    | "bodyAngles"
    | "custom"
  variant: string
  name: string
  description?: string
  gender?: string
  style?: string
  baseOutfit?: string
  sourceImageUrl?: string
  provider?: string
  userPrompt?: string
  userId?: string
  /** Character Studio auto-attach: when all three are set, the worker appends
   *  {name: attachName, url: <result>} to this column on the user's character row. */
  attachToCharacterId?: string
  // Shared single-source-of-truth union (includes the reference-sheet buckets
  // sheets/detail_closeups/outfit_variations) — kept in lockstep with the
  // backend route + RPC via CHARACTER_ATTACH_COLUMNS in @nodaro/shared.
  attachToColumn?: CharacterAttachColumn
  attachName?: string
  /** Per-asset extras (Identity Foundation v2). When `description` is omitted
   *  the backend asks Claude Sonnet for a draft scoped to the character's
   *  canonical description + assetType/variant. `realLifeRefs` (up to 5) are
   *  passed to the worker to bias the generation. */
  realLifeRefs?: ReadonlyArray<string>
  /** Explicit aspect ratio — wins against everything else. */
  aspectRatio?: "1:1" | "3:4" | "16:9" | "9:16"
  /** Character node toggle — wins against the per-asset-type default
   *  (expressions=1:1, poses=9:16, headAngles=3:4, bodyAngles=9:16,
   *  lighting=3:4, angles=3:4, custom=3:4), loses to `aspectRatio`. */
  characterNodeAspectRatio?: "1:1" | "3:4" | "16:9" | "9:16"
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-character-asset", {
    body: data,
    workflowId: true,
    label: "apiErr.startCharacterAssetGeneration",
  })
}

/**
 * Kicks off a reference-sheet generation (composited turnaround / variation /
 * detail / full-reference board). Backend route: `POST /v1/reference-sheet`
 * (Zod schema in `backend/src/routes/reference-sheet.ts`). When `entityKind`
 * + `entityDbId` are set the worker attaches the finished sheet to the entity
 * row's `sheets` JSONB column; pass `imageUrl` for an ad-hoc (node) source
 * instead. Returns `{ jobId }` for polling.
 */
export async function generateReferenceSheet(data: {
  type: SheetType
  skin: SheetSkin
  flavour: SheetFlavour
  entityKind?: EntityKind
  entityDbId?: string
  imageUrl?: string
  userId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/reference-sheet", {
    body: data,
    workflowId: true,
    label: "apiErr.startReferenceSheetGeneration",
  })
}

export async function generateCharacterMotion(params: {
  motionPrompt: string
  /** Optional in the studio path: when `attachToCharacterId` is set the
   *  backend resolves the source frame from the character row (prefers the
   *  `front` body angle, falls back to other body angles, then the anchor
   *  portrait). Required when there is no `attachToCharacterId`. */
  sourceImageUrl?: string
  provider?: string
  name: string
  description?: string
  gender?: string
  style?: string
  baseOutfit?: string
  /** Character Studio auto-attach: target column is implicit ("motions"). */
  attachToCharacterId?: string
  attachName?: string
  /** Per-asset extras (Identity Foundation v2). When `description` and
   *  `motionDescription` are both omitted the backend asks Claude Sonnet for a
   *  combined draft. `realLifeRefs` (up to 5) are passed to the worker to bias
   *  the generation. */
  motionDescription?: string
  realLifeRefs?: ReadonlyArray<string>
  /** Explicit aspect ratio — wins against everything else. */
  aspectRatio?: "1:1" | "3:4" | "16:9" | "9:16"
  /** Character node toggle — wins against the motions default (9:16), loses
   *  to `aspectRatio`. */
  characterNodeAspectRatio?: "1:1" | "3:4" | "16:9" | "9:16"
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-character-motion", {
    body: params,
    workflowId: true,
    label: "apiErr.generateCharacterMotion",
  })
}

export async function saveCharacter(data: {
  id?: string
  userId?: string
  nodeId: string
  workflowId?: string
  projectId?: string
  name: string
  description?: string
  gender?: string
  style?: string
  baseOutfit?: string
  sourceImageUrl?: string
  expressions?: { name: string; url: string }[]
  poses?: { name: string; url: string }[]
  lightingVariations?: { name: string; url: string }[]
  angles?:      { name: string; url: string }[]
  bodyAngles?:  { name: string; url: string }[]
  motions?:     { name: string; url: string }[]
  boards?: { name: string; url: string; type?: "looks" | "identity"; sourceImages?: string[] }[]
  voice?:       { voiceId: string; voiceName: string; traits: string; voiceType?: "premade" | "library" | "custom"; previewUrl?: string; ttsProvider?: string } | null
  person?:      PersonValue | null
  wardrobe?:    WardrobeValue | null
  personality?: { mood: string; speechStyle: string; movementStyle: string; behavioralNotes: string } | null
  referencePhotos?: ReadonlyArray<{ url: string; kind: ReferencePhotoKind }>
  seedPrompt?: string
  canonicalDescription?: string
  realLifeRefsByVariant?: Readonly<Record<string, ReadonlyArray<string>>>
  /** Identity-lock strength for Studio asset generation (default 'strict'). */
  identityLock?: "off" | "soft" | "strict"
}): Promise<{ id: string }> {
  return apiJson("/v1/characters", {
    body: data,
    workflowId: true,
    label: "apiErr.saveCharacter",
  })
}

/**
 * Fetch a single character row by ID. Used by the Character Studio to refresh
 * staged state with backend-attached assets (results of in-flight generations
 * that landed on the row directly while the studio was closed).
 *
 * `pendingJobs` is a snapshot of in-flight generation jobs still targeting
 * this character — used to re-mount spinners after the studio was closed
 * during generation. Empty for fresh characters with no jobs running.
 */
export async function getCharacter(id: string): Promise<{
  id: string
  name: string
  description: string | null
  gender: string | null
  style: string | null
  baseOutfit: string | null
  sourceImageUrl: string | null
  expressions: { name: string; url: string }[] | null
  poses: { name: string; url: string }[] | null
  lightingVariations: { name: string; url: string }[] | null
  angles: { name: string; url: string }[] | null
  bodyAngles: { name: string; url: string }[] | null
  motions: { name: string; url: string }[] | null
  // Reference-sheet buckets (migration 200) — emitted by the GET routes via
  // `toCamel`. `sheets` holds composited reference sheets; `detailCloseups`
  // holds macro close-up panels; `outfitVariations` holds wardrobe panels.
  sheets?: ReferenceSheet[]
  detailCloseups?: unknown[]
  outfitVariations?: unknown[]
  // Uploaded reference videos keyed by emotion/variant (Record<variant, urls[]>).
  referenceVideosByVariant?: Record<string, string[]>
  // Named composite reference boards (the `boards` JSONB column, migration 212).
  boards?: { name: string; url: string; type?: "looks" | "identity"; sourceImages?: string[] }[]
  // Per-variant selection map — also the LEGACY home of boards born before the
  // `boards` column (reserved `studioBoard` / `studioBoard:<name>` keys). Needed
  // to surface those shim boards (studio merges column + shim on read).
  selectedAssetByVariant?: Record<string, string>
  voice: { voiceId: string; voiceName: string; traits: string; voiceType?: "premade" | "library" | "custom"; previewUrl?: string; ttsProvider?: string } | null
  person?: Record<string, unknown> | null
  wardrobe?: Record<string, unknown> | null
  personality: { mood: string; speechStyle: string; movementStyle: string; behavioralNotes: string } | null
  referencePhotos?: ReadonlyArray<{ url: string; kind: ReferencePhotoKind }>
  seedPrompt?: string
  canonicalDescription?: string
  realLifeRefsByVariant?: Readonly<Record<string, ReadonlyArray<string>>>
  identityLock?: "off" | "soft" | "strict"
  pendingJobs: { jobId: string; assetType: "expressions" | "poses" | "angles" | "bodyAngles" | "lighting" | "motions" | "boards"; name: string }[]
  readonly portraitCandidates?: ReadonlyArray<{
    readonly jobId: string
    readonly status: string
    readonly progress: number
    readonly url?: string
  }>
  readonly previousCandidates?: ReadonlyArray<{
    readonly jobId: string
    readonly url: string
    readonly createdAt: string
  }>
}> {
  return apiJson(`/v1/characters/${encodeURIComponent(id)}`, {
    method: "GET",
    label: "apiErr.loadCharacter",
  })
}

// ---------------------------------------------------------------------------
// Character Studio PR 2 — LLM suggest, portrait approval, LLM caption.
// Wrappers for the backend routes introduced in the PR 1 backend:
//   - POST /v1/llm-suggest-description
//   - POST /v1/characters/:id/approve-portrait
//   - POST /v1/characters/:id/llm-caption
// ---------------------------------------------------------------------------

export type LlmSuggestKind = "seed-prompt" | "asset-description" | "motion-description"

export interface LlmSuggestContext {
  // seed-prompt
  readonly personPicker?: Record<string, unknown>
  readonly referencePhotos?: ReadonlyArray<{ readonly url: string; readonly kind: string }>
  readonly gender?: string
  readonly style?: string
  readonly baseOutfit?: string
  // asset-description / motion-description
  readonly assetType?: string
  readonly variant?: string
  readonly userPrompt?: string
  readonly canonicalDescription?: string
  readonly motionPrompt?: string
}

/**
 * Ask the backend's LLM to suggest a description string for a Character Studio
 * field (seed prompt, asset description, or motion description). The shape of
 * `context` depends on `kind` — see `LlmSuggestContext` for the union of
 * permitted fields.
 */
export async function llmSuggestDescription(body: {
  readonly kind: LlmSuggestKind
  readonly context: LlmSuggestContext
}): Promise<{ readonly text: string }> {
  return apiJson("/v1/llm-suggest-description", {
    body,
    label: "apiErr.suggestDescription",
  })
}

/**
 * Approves a portrait candidate (a finished generate-character job) as the
 * character's canonical source image. The backend copies the job's image URL
 * to `characters.source_image_url` and, if no `canonical_description` is set
 * yet, also auto-captions the portrait.
 */
export async function approvePortrait(
  characterId: string,
  candidateJobId: string,
): Promise<{ readonly portraitUrl: string; readonly canonicalDescription: string | null }> {
  return apiJson(
    `/v1/characters/${encodeURIComponent(characterId)}/approve-portrait`,
    { body: { candidateJobId }, label: "apiErr.approvePortrait" },
  )
}

/**
 * Re-runs the LLM caption pipeline on the character's existing
 * `source_image_url` to refresh `canonical_description`. Used when the user
 * wants a fresh caption without re-generating the portrait.
 */
export async function llmCaptionPortrait(
  characterId: string,
): Promise<{ readonly canonicalDescription: string }> {
  return apiJson(
    `/v1/characters/${encodeURIComponent(characterId)}/llm-caption`,
    { label: "apiErr.captionPortrait" },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Character LoRA training (Cloud edition only)
// ─────────────────────────────────────────────────────────────────────────────

export interface TrainingStatus {
  readonly status: "untrained" | "queued" | "training" | "succeeded" | "failed" | "cancelled"
  readonly trainingId: string | null
  readonly error: string | null
  readonly trainedAt: string | null
  readonly version: string | null
  readonly triggerWord: string | null
  readonly imageCount: number | null
}

/**
 * Submit a training. Reserves 150cr; webhook refunds on failure/cancel.
 * Returns 202 with `{ jobId, trainingId, triggerWord }` on success.
 * 409 `already_training_or_not_found` if a training is already in flight.
 * 400 `insufficient_training_images` if < 4 photos.
 *
 * `selectedImageUrls` (optional): curate which candidate images the trainer
 * uses. Omitted/empty → train on every eligible image (backward-compatible).
 */
export async function startCharacterTraining(
  characterId: string,
  selectedImageUrls?: readonly string[],
): Promise<{ readonly jobId: string; readonly trainingId: string; readonly triggerWord: string }> {
  const body =
    selectedImageUrls && selectedImageUrls.length > 0
      ? { selectedImageUrls: [...selectedImageUrls] }
      : {}
  return apiJson(
    `/v1/characters/${encodeURIComponent(characterId)}/train`,
    { body, label: "apiErr.startCharacterTraining" },
  )
}

export async function getCharacterTraining(
  characterId: string,
): Promise<TrainingStatus> {
  return apiJson(
    `/v1/characters/${encodeURIComponent(characterId)}/training`,
    { method: "GET", label: "apiErr.fetchTrainingStatus" },
  )
}

/**
 * Tear down the trained LoRA: stops a training still in flight (already sent
 * to the provider, so it is charged, not refunded), deletes the Replicate
 * model, nulls out the LoRA columns.
 */
export async function deleteCharacterLora(
  characterId: string,
): Promise<{ readonly ok: true }> {
  return apiJson(
    `/v1/characters/${encodeURIComponent(characterId)}/lora`,
    { method: "DELETE", label: "apiErr.removeTrainedModel" },
  )
}

// Face DB API functions
export async function saveFace(data: {
  id?: string
  userId?: string
  nodeId: string
  workflowId?: string
  projectId?: string
  name: string
  description?: string
  style?: string
  sourceImageUrl?: string
  expressions?: { name: string; url: string }[]
}): Promise<{ id: string }> {
  return apiJson("/v1/faces", {
    body: data,
    workflowId: true,
    label: "apiErr.saveFace",
  })
}

export interface DbFace {
  id: string
  userId: string | null
  nodeId: string
  projectId: string | null
  name: string
  description: string | null
  style: string | null
  sourceImageUrl: string | null
  expressions: { name: string; url: string }[]
  createdAt: string
  updatedAt: string
}

export async function getFaces(projectId?: string, userId?: string): Promise<{ faces: DbFace[] }> {
  const params = new URLSearchParams()
  if (projectId) params.set("projectId", projectId)
  if (userId) params.set("userId", userId)
  return drainEntityPages("/v1/faces", "faces", params, "apiErr.fetchFaces")
}

export async function deleteFace(faceId: string): Promise<{ success: boolean }> {
  return apiJson(`/v1/faces/${encodeURIComponent(faceId)}`, {
    method: "DELETE",
    label: "apiErr.deleteFace",
  })
}

export async function generateFace(data: {
  name: string
  description?: string
  style?: string
  prompt?: string
  sourceImageUrl?: string
  provider?: string
  userId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-face", {
    body: data,
    workflowId: true,
    label: "apiErr.startFaceHeadshotGeneration",
  })
}

/**
 * Archives the character (soft delete). The row stays in the DB and any
 * canvas node pointing at it keeps loading; the library list hides it.
 * Restore via `restoreCharacter(id)`.
 */
export async function deleteCharacter(characterId: string): Promise<{ success: boolean; archived?: boolean }> {
  return apiJson(`/v1/characters/${encodeURIComponent(characterId)}`, {
    method: "DELETE",
    label: "apiErr.archiveCharacter",
  })
}

export async function restoreCharacter(characterId: string): Promise<{ id: string; name: string }> {
  return apiJson(`/v1/characters/${encodeURIComponent(characterId)}/restore`, {
    label: "apiErr.restoreCharacter",
  })
}

/**
 * Forks the character into a new row with a " (copy)" suffix. Asset URLs are
 * shared (same R2 references); regenerate to diverge. Pass `nodeId` to bind
 * the new row to the spawning canvas node.
 */
export async function duplicateCharacter(
  characterId: string,
  opts: { nodeId?: string; projectId?: string } = {},
): Promise<{ id: string; name: string }> {
  return apiJson(`/v1/characters/${encodeURIComponent(characterId)}/duplicate`, {
    body: opts,
    label: "apiErr.duplicateCharacter",
  })
}

export async function getCharacterUsage(
  characterId: string,
): Promise<{ workflowCount: number; workflows: { id: string; name: string }[] }> {
  return apiJson(`/v1/characters/${encodeURIComponent(characterId)}/usage`, {
    method: "GET",
    label: "apiErr.loadCharacterUsage",
  })
}

/** List of archived characters for the library's "Archive" tab. */
export async function listArchivedCharacters(projectId?: string): Promise<{ characters: DbCharacter[] }> {
  const params = new URLSearchParams({ archived: "true" })
  if (projectId) params.set("projectId", projectId)
  // Drained like the active list: the archive of a long-lived account is
  // BIGGER than its live library, not smaller.
  return drainEntityPages("/v1/characters", "characters", params, "entity.loadArchivedFailed")
}

/**
 * Thrown by saveCharacter when the backend returns 409 (name conflict —
 * unique-per-user constraint). Callers should show a toast and let the user
 * rename. Subclasses Error so it can be caught with `e instanceof CharacterNameTakenError`.
 */
export class CharacterNameTakenError extends Error {
  /** The caller's EXISTING active character id with this name (unique per user),
   *  when the backend could resolve it — lets the studio adopt it instead of
   *  forcing a rename. Undefined on the rename path / lookup miss. */
  readonly existingId?: string
  constructor(message: string, existingId?: string) {
    super(message)
    this.name = "CharacterNameTakenError"
    this.existingId = existingId
  }
}

/**
 * Thrown when a character-studio API (generate-character-asset / -motion /
 * image-to-image) returns 400 with code "portrait_required" — the character
 * has no source portrait yet, so downstream variants/motions/edits can't run.
 * Callers can catch this specifically to trigger a UX action (e.g., switch
 * to the Appearance tab); the default behavior is to surface a toast.
 */
export class PortraitRequiredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PortraitRequiredError"
  }
}

export interface DbCharacter {
  id: string
  userId: string | null
  nodeId: string
  projectId: string | null
  name: string
  description: string | null
  gender: string | null
  style: string | null
  baseOutfit: string | null
  sourceImageUrl: string | null
  expressions: { name: string; url: string }[]
  poses: { name: string; url: string }[]
  lightingVariations: { name: string; url: string }[]
  angles?: { name: string; url: string }[]
  motions?: { name: string; url: string }[]
  // The list endpoint runs the SAME full `toCamel` mapper as the detail route,
  // so it actually returns these too — declare them (optional) so callers can
  // hydrate without an `as any` cast.
  bodyAngles?: { name: string; url: string }[]
  boards?: { name: string; url: string }[]
  sheets?: ReferenceSheet[]
  detailCloseups?: { name: string; url: string }[]
  outfitVariations?: { name: string; url: string }[]
  referenceVideosByVariant?: Record<string, string[]>
  selectedAssetByVariant?: Record<string, string>
  person?: Record<string, unknown> | null
  wardrobe?: Record<string, unknown> | null
  canonicalDescription?: string | null
  voice?: { voiceId: string; voiceName: string; traits: string } | null
  personality?: { mood: string; speechStyle: string; movementStyle: string; behavioralNotes: string } | null
  /** Set when a successful LoRA training exists. Drives the `<TrainedPill>` on gallery + autocomplete. */
  loraTrainingStatus?: "queued" | "training" | "succeeded" | "failed" | "cancelled" | null
  loraReplicateVersion?: string | null
  loraTriggerWord?: string | null
  loraTrainedAt?: string | null
  deletedAt?: string | null
  createdAt: string
  updatedAt: string
}

/**
 * One page fetched at the server's cap, cursor followed until the server says
 * done. Every entity list fn below drains through this.
 *
 * WHY DRAIN AND NOT ONE PAGE: /v1/characters defaults to 100 rows, and every
 * consumer of these fns — My Library, the copilot's @ picker, the galleries,
 * the asset modal — filters and searches CLIENT-side over what it got. A page
 * is a silent lie to all of them: the owner sat at exactly 100 characters
 * shown and could not know whether that was everything (it was the cap). The
 * objects/creatures/locations routes were worse — unpaginated, truncating at
 * the database gateway's row ceiling instead.
 *
 * The page cap exists for ONE reason: a server bug that returns a
 * non-advancing cursor must not loop forever. It is far above any real
 * library (20 pages × 500 = 10,000 entities); hitting it is reported, not
 * swallowed, because a drain that quietly stops draining is the bug this
 * helper replaces.
 */
const ENTITY_PAGE_LIMIT = 500
const ENTITY_MAX_PAGES = 20

async function drainEntityPages<K extends string, T>(
  path: string,
  key: K,
  baseParams: URLSearchParams,
  label: MessageKey,
): Promise<Record<K, T[]>> {
  const all: T[] = []
  let cursor: string | null = null
  for (let page = 0; page < ENTITY_MAX_PAGES; page++) {
    const params = new URLSearchParams(baseParams)
    params.set("limit", String(ENTITY_PAGE_LIMIT))
    if (cursor) params.set("cursor", cursor)
    const res = await apiJson<Record<K, T[]> & { nextCursor?: string | null }>(
      `${path}?${params.toString()}`,
      { method: "GET", label },
    )
    all.push(...(res[key] ?? []))
    cursor = res.nextCursor ?? null
    if (!cursor) return { [key]: all } as Record<K, T[]>
  }
  console.warn(`[api] ${path}: stopped after ${ENTITY_MAX_PAGES} pages (${all.length} rows) — cursor still advancing`)
  return { [key]: all } as Record<K, T[]>
}

export async function getCharacters(projectId?: string, userId?: string): Promise<{ characters: DbCharacter[] }> {
  const params = new URLSearchParams()
  if (projectId) params.set("projectId", projectId)
  if (userId) params.set("userId", userId)
  return drainEntityPages("/v1/characters", "characters", params, "apiErr.fetchCharacters")
}

export async function getCharacterById(characterId: string): Promise<DbCharacter | null> {
  const res = await fetch(`${API_BASE_URL}/v1/characters/${encodeURIComponent(characterId)}`, {
    method: "GET",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
  })
  if (res.status === 404) {
    return null
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.fetchCharacter")
  }
  return res.json()
}

// ---- Node presets ----

export interface NodePreset {
  id: string
  nodeType: string
  name: string
  description?: string
  data: Record<string, unknown>
  groupId?: string
  tags: string[]
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface NodePresetGroup {
  id: string
  nodeType: string
  name: string
  kind: "folder" | "section"
  sortOrder: number
}

/** Thrown on 409 from create/update so the UI can show a friendly "name taken" message. */
export class NodePresetNameTakenError extends Error {
  constructor() {
    super("name_taken")
    this.name = "NodePresetNameTakenError"
  }
}

export async function listNodePresets(nodeType?: string): Promise<NodePreset[]> {
  const qs = nodeType ? `?nodeType=${encodeURIComponent(nodeType)}` : ""
  const res = await apiJson<{ data: NodePreset[] }>(`/v1/node-presets${qs}`, {
    method: "GET",
    label: "apiErr.loadPresets",
  })
  return res.data
}

/** One preset of the deployment's factory catalog, as the preset menu uses it. */
export interface FactoryNodePreset {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly group?: string
  readonly groupKind?: "folder" | "section"
  readonly data: Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * The entries of `GET /v1/node-presets/factory` the menu can show, in the
 * order served: an entry without an id, a name or an object `data` is left
 * out, and only the fields the menu reads are kept.
 */
export function toFactoryNodePresets(body: unknown): FactoryNodePreset[] {
  const entries = isRecord(body) && Array.isArray(body.data) ? body.data : []
  return entries.flatMap((entry): FactoryNodePreset[] => {
    if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string" || !isRecord(entry.data)) return []
    const groupKind = entry.groupKind === "folder" || entry.groupKind === "section" ? entry.groupKind : undefined
    return [{
      id: entry.id,
      name: entry.name,
      ...(typeof entry.description === "string" ? { description: entry.description } : {}),
      ...(typeof entry.group === "string" ? { group: entry.group } : {}),
      ...(groupKind ? { groupKind } : {}),
      data: entry.data,
    }]
  })
}

/**
 * The deployment's factory catalog for `nodeType` (`GET /v1/node-presets/factory`):
 * the bundled presets, unless the deployment switched them off, then any
 * presets the deployment registered of its own.
 */
export async function listFactoryNodePresets(nodeType: string): Promise<FactoryNodePreset[]> {
  const res = await apiJson<unknown>(`/v1/node-presets/factory?nodeType=${encodeURIComponent(nodeType)}`, {
    method: "GET",
    label: "apiErr.loadPresets",
  })
  return toFactoryNodePresets(res)
}

// ---- Node preset favorites (per-user; powers the dropdown's Favorites band) ----
// `presetId` is a factory id ("generate-image/character-board") OR a user-preset uuid.

/** The caller's favorited preset ids for a node type, most-recent first. */
export async function listNodePresetFavorites(nodeType: string): Promise<string[]> {
  const res = await apiJson<{ data: string[] }>(
    `/v1/node-presets/favorites?nodeType=${encodeURIComponent(nodeType)}`,
    { method: "GET", label: "apiErr.loadFavorites" },
  )
  return res.data
}

export async function addNodePresetFavorite(nodeType: string, presetId: string): Promise<void> {
  await apiJson(`/v1/node-presets/favorites`, {
    method: "POST",
    body: { nodeType, presetId },
    label: "apiErr.favoritePreset",
  })
}

export async function removeNodePresetFavorite(nodeType: string, presetId: string): Promise<void> {
  await apiJson(
    `/v1/node-presets/favorites?nodeType=${encodeURIComponent(nodeType)}&presetId=${encodeURIComponent(presetId)}`,
    { method: "DELETE", label: "apiErr.unfavoritePreset" },
  )
}

export async function createNodePreset(input: {
  nodeType: string
  name: string
  description?: string
  data: Record<string, unknown>
  groupId?: string | null
  tags?: string[]
  sortOrder?: number
}): Promise<NodePreset> {
  const res = await fetch(`${API_BASE_URL}/v1/node-presets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify(input),
  })
  if (res.status === 409) throw new NodePresetNameTakenError()
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.savePreset")
  }
  return (await res.json()).data
}

export async function updateNodePreset(
  id: string,
  patch: {
    name?: string
    description?: string
    data?: Record<string, unknown>
    groupId?: string | null
    tags?: string[]
    sortOrder?: number
  },
): Promise<NodePreset> {
  const res = await fetch(`${API_BASE_URL}/v1/node-presets/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify(patch),
  })
  if (res.status === 409) throw new NodePresetNameTakenError()
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.updatePreset")
  }
  return (await res.json()).data
}

export async function deleteNodePreset(id: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/node-presets/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.deletePreset")
  }
}

export async function importNodePresets(
  presets: { nodeType: string; name: string; description?: string; data: Record<string, unknown> }[],
): Promise<number> {
  const res = await apiJson<{ data: { imported: number } }>("/v1/node-presets/import", {
    method: "POST",
    body: { presets },
    label: "apiErr.importPresets",
  })
  return res.data.imported
}

/** Bulk-apply positions (and preset group membership) after a drag in the Manage dialog. */
export async function reorderNodePresets(input: {
  groups?: { id: string; sortOrder: number }[]
  presets?: { id: string; groupId?: string | null; sortOrder: number }[]
}): Promise<void> {
  await apiJson<{ data: { ok: boolean } }>("/v1/node-presets/reorder", {
    method: "POST",
    body: input,
    label: "apiErr.reorderPresets",
  })
}

// ---- Node preset groups (folders / sections) ----

export async function listNodePresetGroups(nodeType?: string): Promise<NodePresetGroup[]> {
  const qs = nodeType ? `?nodeType=${encodeURIComponent(nodeType)}` : ""
  const res = await apiJson<{ data: NodePresetGroup[] }>(`/v1/node-preset-groups${qs}`, {
    method: "GET",
    label: "apiErr.loadPresetFolders",
  })
  return res.data
}

export async function createNodePresetGroup(input: {
  nodeType: string
  name: string
  kind: "folder" | "section"
  sortOrder?: number
}): Promise<NodePresetGroup> {
  const res = await apiJson<{ data: NodePresetGroup }>("/v1/node-preset-groups", {
    method: "POST",
    body: input,
    label: "apiErr.createFolder",
  })
  return res.data
}

export async function updateNodePresetGroup(
  id: string,
  patch: { name?: string; sortOrder?: number },
): Promise<NodePresetGroup> {
  const res = await apiJson<{ data: NodePresetGroup }>(`/v1/node-preset-groups/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
    label: "apiErr.updateFolder",
  })
  return res.data
}

export async function deleteNodePresetGroup(id: string): Promise<void> {
  await apiJson<{ data: { success: boolean } }>(`/v1/node-preset-groups/${encodeURIComponent(id)}`, {
    method: "DELETE",
    label: "apiErr.deleteFolder",
  })
}

// ---- Prompt snippets (reusable inline prompt fragments; see docs/design/prompt-snippets.md) ----

export interface PromptSnippet {
  id: string
  name: string
  description?: string
  text: string
  target: "prompt" | "negative"
  media: string[]
  category?: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

/** Thrown on 409 from create/update so the UI shows a friendly "name taken". */
export class PromptSnippetNameTakenError extends Error {
  constructor() {
    super("name_taken")
    this.name = "PromptSnippetNameTakenError"
  }
}

export async function listPromptSnippets(): Promise<PromptSnippet[]> {
  const res = await apiJson<{ data: PromptSnippet[] }>(`/v1/prompt-snippets`, {
    method: "GET",
    label: "apiErr.loadSnippets",
  })
  return res.data
}

export async function createPromptSnippet(input: {
  name: string
  description?: string
  text: string
  target: "prompt" | "negative"
  media: string[]
  category?: string
  sortOrder?: number
}): Promise<PromptSnippet> {
  const res = await fetch(`${API_BASE_URL}/v1/prompt-snippets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify(input),
  })
  if (res.status === 409) throw new PromptSnippetNameTakenError()
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.saveSnippet")
  }
  return (await res.json()).data
}

export async function updatePromptSnippet(
  id: string,
  patch: {
    name?: string
    description?: string | null
    text?: string
    target?: "prompt" | "negative"
    media?: string[]
    category?: string | null
    sortOrder?: number
  },
): Promise<PromptSnippet> {
  const res = await fetch(`${API_BASE_URL}/v1/prompt-snippets/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify(patch),
  })
  if (res.status === 409) throw new PromptSnippetNameTakenError()
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.updateSnippet")
  }
  return (await res.json()).data
}

export async function deletePromptSnippet(id: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/prompt-snippets/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.deleteSnippet")
  }
}

// Object API functions
export async function generateObject(data: {
  name: string
  description?: string
  category?: string
  style?: string
  sourceImageUrl?: string
  provider?: string
  userId?: string
  // Phase A (Object Studio) — multi-candidate generation + studio auto-
  // attach + seed-prompt context. Backend returns `{ jobIds: string[] }`
  // when count > 1, `{ jobId }` otherwise.
  count?: 1 | 2 | 4
  attachToObjectId?: string
  attachName?: string
  seedPromptHint?: string
  expectedUpdatedAt?: string
}): Promise<{ jobId: string } | { jobIds: string[] }> {
  return apiJson("/v1/generate-object", {
    body: data,
    workflowId: true,
    label: "apiErr.startObjectGeneration",
  })
}

export async function generateObjectAsset(data: {
  assetType: "angles" | "materials" | "variations" | "custom"
  variant: string
  name: string
  description?: string
  // Free-form override prompt for assetType === "custom" — backend builds
  // its prompt from `userPrompt` when set, otherwise falls back to a
  // template seeded by `variant`. Mirrors the location route's contract
  // (see backend/src/routes/generate-object-asset.ts schema). Required
  // when the Material catalog browser fires a pick (the variant becomes
  // the catalog label and userPrompt carries the descriptive override).
  userPrompt?: string
  category?: string
  style?: string
  // Optional: only sent when style-lock is on. Backend `safeUrlSchema.optional()`
  // rejects "", so the studio passes `undefined` for text-only generation
  // (matches generateLocationAsset / generateCreatureAsset).
  sourceImageUrl?: string
  provider?: string
  userId?: string
  // Phase A (Object Studio) — studio auto-attach + seed-prompt context.
  // Worker payload pass-through: when set, the worker appends the
  // generated `{name, url}` to the matching JSONB column on the object
  // row via `append_object_asset` RPC.
  attachToObjectId?: string
  // Shared single-source-of-truth union (includes the reference-sheet buckets
  // sheets/detail_closeups) — kept in lockstep with the backend route + RPC via
  // OBJECT_ATTACH_COLUMNS in @nodaro/shared.
  attachToColumn?: ObjectAttachColumn
  attachName?: string
  seedPromptHint?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-object-asset", {
    body: data,
    workflowId: true,
    label: "apiErr.startObjectAssetGeneration",
  })
}

/**
 * Kicks off the Object Studio motion (image-to-video) generation. Mirrors
 * `generateLocationMotion` but for the object motion tab. `sourceImageUrl`
 * is REQUIRED — image-to-video needs a source frame.
 *
 * Backend route: `POST /v1/generate-object-motion` — Zod schema in
 * `backend/src/routes/generate-object-motion.ts`. `provider` defaults to
 * `"kling-turbo"` server-side. When `attachToObjectId` is set the worker
 * appends to the object row's `motion_clips` JSONB column (single attach
 * column; the route sets it implicitly so callers don't supply it). Default
 * aspect-ratio is `1:1` (product-showcase) — resolved server-side via
 * `resolveObjectAspectRatio({ assetType: "motion" })`.
 */
export async function generateObjectMotion(data: {
  motionPrompt: string
  sourceImageUrl: string
  provider?: string
  name: string
  category?: string
  style?: string
  canonicalDescription?: string
  seedPromptHint?: string
  userId?: string
  attachToObjectId?: string
  attachName?: string
  aspectRatio?: "1:1" | "3:4" | "16:9" | "9:16"
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-object-motion", {
    body: data,
    workflowId: true,
    label: "apiErr.startObjectMotionGeneration",
  })
}

export async function saveObject(data: {
  id?: string
  userId?: string
  nodeId: string
  projectId?: string
  name: string
  description?: string
  category?: string
  style?: string
  sourceImageUrl?: string
  angles?: { name: string; url: string }[]
  materials?: { name: string; url: string }[]
  variations?: { name: string; url: string }[]
  // Phase A (Object Studio) additions — per spec Pass 13 F-100, frontend
  // stays a dumb pass-through; the backend route owns the INSERT-vs-UPDATE
  // distinction (silently ignores worker-owned async-write columns on
  // UPDATE so a stale studio snapshot can't clobber atomic append-RPC
  // writes).
  motionClips?: { name: string; url: string }[]
  referencePhotos?: { kind: string; url: string }[]
  canonicalDescription?: string
  styleLock?: boolean
  /**
   * Optimistic-concurrency token. When present, the backend gates the
   * UPDATE on the row's current `updated_at` and returns 409 on mismatch
   * → surfaced here as `ConcurrentModificationError` (via the central
   * `throwApiError` helper, which inspects `error.code === "concurrent_modification"`).
   * Mirrors the saveLocation pattern.
   */
  expectedUpdatedAt?: string
}): Promise<{ id: string; updatedAt?: string }> {
  return apiJson("/v1/objects", {
    body: data,
    workflowId: true,
    label: "apiErr.saveObject",
  })
}

/**
 * Approve a candidate-generation job as the object's permanent
 * `source_image_url`. Also fires the Claude Sonnet vision caption inline
 * to populate `canonical_description`. Returns 200 with
 * `canonicalDescription: ""` on caption sub-failure (frontend retries
 * via `recaptionObject`).
 *
 * `expectedUpdatedAt` is the studio's optimistic-concurrency token. When
 * passed, the backend gates the UPDATE on the row's current `updated_at`
 * and returns 409 on mismatch — surfaced here as
 * `ConcurrentModificationError` via the central `throwApiError` helper
 * (matches the location precedent at api.ts:1395).
 *
 * Per spec Pass 10 F-90b, the object route uses a uniform `"not_found"`
 * 404 code for missing/cross-user/archived rows.
 */
export async function approveObjectMainImage(
  objectId: string,
  candidateJobId: string,
  expectedUpdatedAt?: string,
): Promise<{ readonly sourceImageUrl: string; readonly canonicalDescription: string }> {
  const body: Record<string, unknown> = { candidateJobId }
  if (expectedUpdatedAt) body.expectedUpdatedAt = expectedUpdatedAt
  return apiJson(
    `/v1/objects/${encodeURIComponent(objectId)}/approve-main-image`,
    { body, label: "apiErr.approveObjectMainImage" },
  )
}

/**
 * Re-runs the Claude Sonnet vision caption against the object's existing
 * `source_image_url` and persists the result. Used by the studio's "retry
 * caption" affordance when `approveObjectMainImage` returned an empty
 * canonicalDescription. Mirrors `recaptionLocation` at api.ts:1424.
 *
 * Backend route does NOT accept `expectedUpdatedAt` — it's a pure
 * idempotent retry against the current row state. Throws on 502
 * `caption_failed` so the caller can surface a retry.
 */
export async function recaptionObject(
  objectId: string,
): Promise<{ readonly canonicalDescription: string }> {
  return apiJson(
    `/v1/objects/${encodeURIComponent(objectId)}/llm-caption`,
    { label: "apiErr.captionObject" },
  )
}

/**
 * Atomically removes a single worker-owned asset (by `url`) from one of the
 * object's JSONB bucket columns. The studio tabs deliberately exclude these
 * worker-owned columns from their UPDATE, so a local-only delete never
 * persisted — this route (backed by an RPC) is the authoritative removal.
 * Returns 404 when nothing matched (wrong owner / url absent).
 */
export async function removeObjectAsset(
  objectId: string,
  body: { column: string; url: string },
): Promise<void> {
  await apiJson(
    `/v1/objects/${encodeURIComponent(objectId)}/remove-asset`,
    { body, label: "apiErr.removeObjectAsset" },
  )
}

/**
 * Archives the object (soft delete). The row stays in the DB and any canvas
 * node pointing at it keeps loading; the library list hides it. Restore via
 * `restoreObject(id)`.
 *
 * `opts.permanent === true` flips the route into hard-delete mode. The row
 * MUST already be archived — active rows return 400 `not_archived` (per
 * Phase C2b — guards against curl/SDK callers bypassing the UI archive-
 * first flow). Permanent-delete is intentionally NOT mirrored on the SDK
 * (`@nodaro/sdk`) so programmatic callers can only soft-delete.
 */
export async function deleteObject(
  objectId: string,
  opts?: { permanent?: boolean },
): Promise<{ success: boolean; archived?: boolean; permanent?: boolean }> {
  const path = opts?.permanent
    ? `/v1/objects/${encodeURIComponent(objectId)}?permanent=true`
    : `/v1/objects/${encodeURIComponent(objectId)}`
  return apiJson(path, {
    method: "DELETE",
    label: opts?.permanent ? "apiErr.permanentlyDeleteObject" : "apiErr.archiveObject",
  })
}

/**
 * Un-archive a soft-deleted object (mirror of `restoreLocation` at
 * api.ts:1446). On name collision with an active row, the backend
 * auto-suffixes "(restored)" so the returned name may differ from the
 * original.
 *
 * Per spec Pass 10 F-90b, all failure paths return uniform `"not_found"`
 * 404 (object deliberately diverges from location's per-path codes /
 * idempotent-200-on-already-active so the failure surface doesn't leak
 * which IDs are already-active vs which don't exist).
 */
export async function restoreObject(objectId: string): Promise<{ id: string; name: string }> {
  return apiJson(
    `/v1/objects/${encodeURIComponent(objectId)}/restore`,
    { label: "apiErr.restoreObject" },
  )
}

/**
 * Permanent (hard) delete a soft-deleted object row. UI-only — backed by
 * the existing DELETE route with `?permanent=true`. Mirrors
 * `permanentDeleteLocation` at api.ts:1513.
 *
 * Intentionally NOT mirrored on the SDK surface (`@nodaro/sdk`) — the
 * SDK's `delete()` always soft-deletes so programmatic callers cannot
 * accidentally destroy data. Permanent-delete is reachable only from the
 * `/library/objects` archive view.
 */
export async function permanentDeleteObject(
  objectId: string,
): Promise<{ success: boolean; permanent: boolean }> {
  const res = (await deleteObject(objectId, { permanent: true })) as {
    success: boolean
    permanent: boolean
  }
  return res
}

export interface DbObject {
  id: string
  userId: string | null
  nodeId: string
  projectId: string | null
  name: string
  description: string | null
  category: string | null
  style: string | null
  sourceImageUrl: string | null
  angles: { name: string; url: string }[]
  materials: { name: string; url: string }[]
  variations: { name: string; url: string }[]
  // Phase A (Object Studio) additions — populated by the backend's
  // mapDbObject helper. JSONB columns are non-null in the DB layer
  // (defaults to `[]`/`""`); the frontend type matches.
  motionClips: { name: string; url: string }[]
  referencePhotos: { kind: string; url: string }[]
  canonicalDescription: string
  styleLock: boolean
  // Reference-sheet buckets (migration 200) — emitted by both the list and
  // GET-by-id routes via `toCamel`. `sheets` holds composited reference sheets;
  // `detailCloseups` holds macro close-up panels. Objects have no
  // `outfitVariations` (character-only dimension).
  sheets?: ReferenceSheet[]
  detailCloseups?: unknown[]
  // Named composite reference boards (the `boards` JSONB column, migration 212).
  boards?: { name: string; url: string }[]
  deletedAt?: string | null
  createdAt: string
  updatedAt: string
  // Only populated by `getObjectById` (the GET single-row route); the
  // list route omits this. In-flight generation jobs targeting this object
  // so the Studio can re-attach spinners on reopen + the canvas can clear
  // stale running-status badges when no jobs remain.
  pendingJobs?: { jobId: string; assetType: string; name: string; status: string }[]
}

export async function getObjects(
  projectId?: string,
  userId?: string,
  opts?: { archived?: boolean },
): Promise<{ objects: DbObject[] }> {
  const params = new URLSearchParams()
  if (projectId) params.set("projectId", projectId)
  if (userId) params.set("userId", userId)
  if (opts?.archived) params.set("archived", "true")
  return drainEntityPages("/v1/objects", "objects", params, "apiErr.fetchObjects")
}

/**
 * List of archived (soft-deleted) objects for the library's "Archived"
 * tab. Backed by `GET /v1/objects?archived=true` (extended in Phase C2b).
 * Mirrors `listArchivedLocations` at api.ts:1535.
 */
export async function listArchivedObjects(
  projectId?: string,
  userId?: string,
): Promise<{ objects: DbObject[] }> {
  return getObjects(projectId, userId, { archived: true })
}

export async function getObjectById(objectId: string): Promise<DbObject | null> {
  const res = await fetch(`${API_BASE_URL}/v1/objects/${encodeURIComponent(objectId)}`, {
    method: "GET",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
  })
  if (res.status === 404) {
    return null
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.fetchObject")
  }
  return res.json()
}

// --- Animal/Creature API functions ---
//
// Mirrors the Object API surface (generateObject / generateCreatureAsset /
// generateCreatureMotion / saveCreature / approve / recaption / delete /
// restore / list / get-by-id) with the creature DELTA:
//   objectName → creatureName, attachToObjectId → attachToCreatureId,
//   materials  → poses, + species (free-text). The reference-sheet *Sheet tab*
//   (sheets / detail_closeups buckets) is the only piece still deferred — the
//   asset (Angles/Poses/Variations) and motion clients below are live and back
//   the Creature Studio tabs (routes: POST /v1/generate-creature-asset and
//   /v1/generate-creature-motion). Auth-header + error handling go through the
//   shared `apiJson` helper / `throwApiError`, identical to object.

export async function generateCreature(data: {
  name: string
  description?: string
  // Creature delta vs object — free-text species/type (e.g. "red fox",
  // "griffin"). Nullable server-side; omitted when blank.
  species?: string
  category?: string
  style?: string
  sourceImageUrl?: string
  provider?: string
  userId?: string
  // Multi-candidate generation + studio auto-attach + seed-prompt context.
  // Backend returns `{ jobIds: string[] }` when count > 1, `{ jobId }`
  // otherwise (matches generate-object).
  count?: 1 | 2 | 4
  attachToCreatureId?: string
  attachName?: string
  seedPromptHint?: string
  expectedUpdatedAt?: string
}): Promise<{ jobId: string } | { jobIds: string[] }> {
  return apiJson("/v1/generate-creature", {
    body: data,
    workflowId: true,
    label: "apiErr.startCreatureGeneration",
  })
}

/**
 * Kicks off a Creature Studio per-asset (angles / poses / variations / custom)
 * image-to-image generation. Mirrors `generateObjectAsset` with object →
 * creature substitution (`materials`→`poses`, `attachToObjectId`→
 * `attachToCreatureId`). Worker payload pass-through: when the studio attach
 * fields are set, the worker appends the generated `{name, url}` to the
 * matching JSONB column on the creature row via `append_creature_asset` RPC.
 *
 * Backend route: `POST /v1/generate-creature-asset` — Zod schema in
 * `backend/src/routes/generate-creature-asset.ts`. `provider` defaults to
 * `"nano-banana"` server-side. These are what the Studio Angles / Poses /
 * Variations tabs call.
 */
export async function generateCreatureAsset(data: {
  assetType: "angles" | "poses" | "variations" | "custom"
  variant: string
  name: string
  description?: string
  // Free-form override prompt for assetType === "custom" — backend builds its
  // prompt from `userPrompt` when set, otherwise falls back to a template
  // seeded by `variant`. Mirrors the object route's contract.
  userPrompt?: string
  category?: string
  style?: string
  // Optional — backend Zod is `safeUrlSchema.optional()`. Studio passes the
  // approved main image only when style-lock is on; otherwise omit it
  // (undefined) for text-only generation. Do NOT send "" — an empty string
  // fails URL validation (HTTP 400).
  sourceImageUrl?: string
  provider?: string
  userId?: string
  attachToCreatureId?: string
  // Shared single-source-of-truth union (includes the reference-sheet buckets
  // sheets/detail_closeups) — kept in lockstep with the backend route + RPC
  // via CREATURE_ATTACH_COLUMNS in @nodaro/shared.
  attachToColumn?: CreatureAttachColumn
  attachName?: string
  seedPromptHint?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-creature-asset", {
    body: data,
    workflowId: true,
    label: "apiErr.startCreatureAssetGeneration",
  })
}

/**
 * Kicks off the Creature Studio motion (image-to-video) generation. Mirrors
 * `generateObjectMotion` but for the creature motion tab. `sourceImageUrl` is
 * REQUIRED — image-to-video needs a source frame.
 *
 * Backend route: `POST /v1/generate-creature-motion` — Zod schema in
 * `backend/src/routes/generate-creature-motion.ts`. `provider` defaults to
 * `"kling-turbo"` server-side. When `attachToCreatureId` is set the worker
 * appends to the creature row's `motion_clips` JSONB column (single attach
 * column; the route sets it implicitly so callers don't supply it). Default
 * aspect-ratio is `1:1` — resolved server-side via
 * `resolveObjectAspectRatio({ assetType: "motion" })`.
 */
export async function generateCreatureMotion(data: {
  motionPrompt: string
  sourceImageUrl: string
  provider?: string
  name: string
  category?: string
  style?: string
  canonicalDescription?: string
  seedPromptHint?: string
  userId?: string
  attachToCreatureId?: string
  attachName?: string
  aspectRatio?: "1:1" | "3:4" | "16:9" | "9:16" | "4:3"
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-creature-motion", {
    body: data,
    workflowId: true,
    label: "apiErr.startCreatureMotionGeneration",
  })
}

export async function saveCreature(data: {
  id?: string
  userId?: string
  nodeId: string
  projectId?: string
  name: string
  description?: string
  // Creature delta vs object — free-text species/type.
  species?: string
  category?: string
  style?: string
  sourceImageUrl?: string
  angles?: { name: string; url: string }[]
  // Creature delta vs object — `poses` replaces object's `materials`.
  poses?: { name: string; url: string }[]
  variations?: { name: string; url: string }[]
  // Mirrors saveObject — frontend stays a dumb pass-through; the backend route
  // owns the INSERT-vs-UPDATE distinction (silently ignores worker-owned
  // async-write columns on UPDATE so a stale studio snapshot can't clobber
  // atomic append-RPC writes).
  motionClips?: { name: string; url: string }[]
  referencePhotos?: { kind: string; url: string }[]
  // Creature voice (migration 220) — user-owned, flows through INSERT + UPDATE
  // exactly like characters.voice. `null` explicitly clears the voice. Backend
  // Zod + column already accept it.
  voice?: CharacterVoice | null
  canonicalDescription?: string
  styleLock?: boolean
  /**
   * Optimistic-concurrency token. When present, the backend gates the UPDATE
   * on the row's current `updated_at` and returns 409 on mismatch → surfaced
   * here as `ConcurrentModificationError` (via the central `throwApiError`
   * helper). Mirrors the saveObject pattern.
   */
  expectedUpdatedAt?: string
}): Promise<{ id: string; updatedAt?: string }> {
  return apiJson("/v1/creatures", {
    body: data,
    workflowId: true,
    label: "apiErr.saveCreature",
  })
}

/**
 * Approve a candidate-generation job as the creature's permanent
 * `source_image_url`. Also fires the vision caption inline to populate
 * `canonical_description`. Returns 200 with `canonicalDescription: ""` on
 * caption sub-failure (frontend retries via `recaptionCreature`). Mirrors
 * `approveObjectMainImage`.
 */
export async function approveCreatureMainImage(
  creatureId: string,
  candidateJobId: string,
  expectedUpdatedAt?: string,
): Promise<{ readonly sourceImageUrl: string; readonly canonicalDescription: string }> {
  const body: Record<string, unknown> = { candidateJobId }
  if (expectedUpdatedAt) body.expectedUpdatedAt = expectedUpdatedAt
  return apiJson(
    `/v1/creatures/${encodeURIComponent(creatureId)}/approve-main-image`,
    { body, label: "apiErr.approveCreatureMainImage" },
  )
}

/**
 * Re-runs the vision caption against the creature's existing
 * `source_image_url` and persists the result. Mirrors `recaptionObject`.
 */
export async function recaptionCreature(
  creatureId: string,
): Promise<{ readonly canonicalDescription: string }> {
  return apiJson(
    `/v1/creatures/${encodeURIComponent(creatureId)}/llm-caption`,
    { label: "apiErr.captionCreature" },
  )
}

/**
 * Atomically removes a single worker-owned asset (by `url`) from one of the
 * creature's JSONB bucket columns. Mirrors `removeObjectAsset` — the studio
 * tabs exclude these columns from their UPDATE, so this RPC-backed route is
 * the authoritative removal. Returns 404 when nothing matched.
 */
export async function removeCreatureAsset(
  creatureId: string,
  body: { column: string; url: string },
): Promise<void> {
  await apiJson(
    `/v1/creatures/${encodeURIComponent(creatureId)}/remove-asset`,
    { body, label: "apiErr.removeCreatureAsset" },
  )
}

/**
 * Archives the creature (soft delete). `opts.permanent === true` flips the
 * route into hard-delete mode (the row MUST already be archived). Mirrors
 * `deleteObject`.
 */
export async function deleteCreature(
  creatureId: string,
  opts?: { permanent?: boolean },
): Promise<{ success: boolean; archived?: boolean; permanent?: boolean }> {
  const path = opts?.permanent
    ? `/v1/creatures/${encodeURIComponent(creatureId)}?permanent=true`
    : `/v1/creatures/${encodeURIComponent(creatureId)}`
  return apiJson(path, {
    method: "DELETE",
    label: opts?.permanent ? "apiErr.permanentlyDeleteCreature" : "apiErr.archiveCreature",
  })
}

/**
 * Un-archive a soft-deleted creature (mirror of `restoreObject`). On name
 * collision with an active row, the backend auto-suffixes "(restored)" so the
 * returned name may differ from the original.
 */
export async function restoreCreature(creatureId: string): Promise<{ id: string; name: string }> {
  return apiJson(
    `/v1/creatures/${encodeURIComponent(creatureId)}/restore`,
    { label: "apiErr.restoreCreature" },
  )
}

/**
 * Permanent (hard) delete a soft-deleted creature row. UI-only — backed by the
 * DELETE route with `?permanent=true`. Mirrors `permanentDeleteObject`.
 */
export async function permanentDeleteCreature(
  creatureId: string,
): Promise<{ success: boolean; permanent: boolean }> {
  const res = (await deleteCreature(creatureId, { permanent: true })) as {
    success: boolean
    permanent: boolean
  }
  return res
}

export interface DbCreature {
  id: string
  userId: string | null
  nodeId: string
  projectId: string | null
  name: string
  description: string | null
  // Creature delta vs object — free-text species/type (nullable in DB).
  species: string | null
  category: string | null
  style: string | null
  sourceImageUrl: string | null
  angles: { name: string; url: string }[]
  // Creature delta vs object — `poses` replaces object's `materials`.
  poses: { name: string; url: string }[]
  variations: { name: string; url: string }[]
  motionClips: { name: string; url: string }[]
  referencePhotos: { kind: string; url: string }[]
  canonicalDescription: string
  styleLock: boolean
  // Creature voice (migration 220) — IDENTICAL shape to characters.voice. The
  // GET route's toCamel returns it; the studio surfaces it via VoiceResource.
  voice: CharacterVoice | null
  // Reference-sheet buckets — carried for forward-compat with the GET routes'
  // shape (Sheet tab DEFERRED this phase). Mirrors DbObject.
  sheets?: ReferenceSheet[]
  detailCloseups?: unknown[]
  // Named composite reference boards (the `boards` JSONB column, migration 212).
  boards?: { name: string; url: string }[]
  deletedAt?: string | null
  createdAt: string
  updatedAt: string
  // Only populated by `getCreatureById` (the GET single-row route); the list
  // route omits this. In-flight generation jobs targeting this creature.
  pendingJobs?: { jobId: string; assetType: string; name: string; status: string }[]
}

export async function getCreatures(
  projectId?: string,
  userId?: string,
  opts?: { archived?: boolean },
): Promise<{ creatures: DbCreature[] }> {
  const params = new URLSearchParams()
  if (projectId) params.set("projectId", projectId)
  if (userId) params.set("userId", userId)
  if (opts?.archived) params.set("archived", "true")
  return drainEntityPages("/v1/creatures", "creatures", params, "apiErr.fetchCreatures")
}

/**
 * List of archived (soft-deleted) creatures for the library's "Archived" tab.
 * Backed by `GET /v1/creatures?archived=true`. Mirrors `listArchivedObjects`.
 */
export async function listArchivedCreatures(
  projectId?: string,
  userId?: string,
): Promise<{ creatures: DbCreature[] }> {
  return getCreatures(projectId, userId, { archived: true })
}

export async function getCreatureById(creatureId: string): Promise<DbCreature | null> {
  const res = await fetch(`${API_BASE_URL}/v1/creatures/${encodeURIComponent(creatureId)}`, {
    method: "GET",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
  })
  if (res.status === 404) {
    return null
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.fetchCreature")
  }
  return res.json()
}

// Location API functions
export async function generateLocation(data: {
  name: string
  description?: string
  category?: string
  style?: string
  sourceImageUrl?: string
  provider?: string
  userId?: string
  /** 1 | 2 | 4 — request multi-candidate batch. count=1 keeps the legacy
   *  `{ jobId }` response shape for backward compat; count>1 returns
   *  `{ jobIds: string[] }`. The studio reads `jobIds ?? [jobId]`. */
  count?: 1 | 2 | 4
  /** Auto-attach the resulting URL to this location row on worker completion.
   *  ⚠️ Only honored by the backend when count === 1. For multi-candidate
   *  batches, the studio approves a candidate explicitly via
   *  `approveLocationMainImage`. */
  attachToLocationId?: string
}): Promise<{ jobId?: string; jobIds?: readonly string[] }> {
  return apiJson("/v1/generate-location", {
    body: data,
    workflowId: true,
    label: "apiErr.startLocationGeneration",
  })
}

export async function generateLocationAsset(data: {
  assetType: "timeOfDay" | "weather" | "seasons" | "angles" | "lighting" | "custom"
  variant: string
  name: string
  description?: string
  userPrompt?: string
  category?: string
  style?: string
  sourceImageUrl?: string
  provider?: string
  userId?: string
  // Location Studio auto-attach (PR-2): when all three are set, the worker
  // appends `{name: attachName, url: <result>}` to the named JSONB array column
  // on the user's location row after generation. `attachToColumn` is required
  // when `assetType === "custom"` (the worker can't infer the bucket).
  attachToLocationId?: string
  // Shared single-source-of-truth union (includes the reference-sheet buckets
  // sheets/detail_closeups) — kept in lockstep with the backend route + RPC via
  // LOCATION_ATTACH_COLUMNS in @nodaro/shared.
  attachToColumn?: LocationAttachColumn
  attachName?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-location-asset", {
    body: data,
    workflowId: true,
    label: "apiErr.startLocationAssetGeneration",
  })
}

/**
 * Kicks off the Location Studio atmosphere-motion (image-to-video) generation.
 * Mirrors `generateLocationAsset` but for the video tab — `sourceImageUrl` is
 * REQUIRED (motion needs a source frame) and the worker writes back to the
 * fixed `atmosphere_motions` JSONB column on the locations row when the auto-
 * attach trio is set.
 *
 * Backend route: `POST /v1/generate-location-motion` — Zod schema in
 * `backend/src/routes/generate-location-motion.ts`. `provider` defaults to
 * `"kling"` server-side when omitted.
 */
export async function generateLocationMotion(data: {
  motionPrompt: string
  sourceImageUrl: string
  provider?: string
  name: string
  category?: string
  style?: string
  canonicalDescription?: string
  userId?: string
  attachToLocationId?: string
  attachToColumn?: "atmosphere_motions"
  attachName?: string
  aspectRatio?: "1:1" | "3:4" | "16:9" | "9:16"
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-location-motion", {
    body: data,
    workflowId: true,
    label: "apiErr.startLocationMotionGeneration",
  })
}

export async function saveLocation(data: {
  id?: string
  userId?: string
  nodeId: string
  projectId?: string
  name: string
  description?: string
  category?: string
  style?: string
  sourceImageUrl?: string
  timeOfDay?: { name: string; url: string }[]
  weather?: { name: string; url: string }[]
  angles?: { name: string; url: string }[]
  // Phase 2 — Location Studio additions
  lighting?: { name: string; url: string }[]
  seasons?: { name: string; url: string }[]
  atmosphereMotions?: { name: string; url: string }[]
  referencePhotos?: { kind: string; url: string }[]
  canonicalDescription?: string
  styleLock?: boolean
  /**
   * PII consent timestamp (Phase 2 #7). The studio sends `new Date().toISOString()`
   * when the user adds the first reference photo with the consent checkbox
   * ticked. The backend writes it to `locations.pii_consent_at`; subsequent
   * reads return it so the studio knows when consent was given.
   */
  piiConsentAt?: string
  /**
   * Optimistic-concurrency token. When present, the backend only UPDATEs the
   * row if `updated_at` still matches. On mismatch the API returns 409 and
   * this client throws `ConcurrentModificationError` so the caller can
   * re-fetch + merge instead of overwriting a concurrent worker write.
   */
  expectedUpdatedAt?: string
}): Promise<{ id: string; updatedAt?: string }> {
  return apiJson("/v1/locations", {
    body: data,
    workflowId: true,
    label: "apiErr.saveLocation",
  })
}

/**
 * Approve a candidate-generation job as the location's permanent
 * source_image_url. Also fires the Claude Sonnet vision caption inline to
 * populate `canonical_description`. Returns 200 with `canonicalDescription:
 * ""` on caption sub-failure. The studio shows the caption read-only and
 * offers no retry; `recaptionLocation` writes it again (no studio caller yet).
 *
 * `expectedUpdatedAt` is the studio's optimistic-concurrency token. When
 * passed, the backend gates the UPDATE on the row's current `updated_at`
 * and returns 409 on mismatch — surfaced here as `ConcurrentModificationError`
 * so callers can refetch + re-stage (same shape as the 409 recovery on
 * `saveLocation`).
 */
export async function approveLocationMainImage(
  locationId: string,
  candidateJobId: string,
  expectedUpdatedAt?: string,
): Promise<{ readonly sourceImageUrl: string; readonly canonicalDescription: string }> {
  const body: Record<string, unknown> = { candidateJobId }
  if (expectedUpdatedAt) body.expectedUpdatedAt = expectedUpdatedAt
  return apiJson(
    `/v1/locations/${encodeURIComponent(locationId)}/approve-main-image`,
    { body, label: "apiErr.approveLocationMainImage" },
  )
}

/**
 * Re-runs the Claude Sonnet vision caption against the location's existing
 * `source_image_url` and persists the result. Used by the studio's "retry
 * caption" affordance when `approveLocationMainImage` returned an empty
 * canonicalDescription. Throws on 502 caption_failed (caller should surface
 * a retry).
 */
export async function recaptionLocation(
  locationId: string,
): Promise<{ readonly canonicalDescription: string }> {
  return apiJson(
    `/v1/locations/${encodeURIComponent(locationId)}/llm-caption`,
    { label: "apiErr.captionLocation" },
  )
}

/**
 * Atomically removes a single worker-owned asset (by `url`) from one of the
 * location's JSONB bucket columns. Mirrors `removeObjectAsset` — the studio
 * tabs exclude these columns from their UPDATE, so this RPC-backed route is
 * the authoritative removal. Returns 404 when nothing matched.
 */
export async function removeLocationAsset(
  locationId: string,
  body: { column: string; url: string },
): Promise<void> {
  await apiJson(
    `/v1/locations/${encodeURIComponent(locationId)}/remove-asset`,
    { body, label: "apiErr.removeLocationAsset" },
  )
}

/**
 * Un-archive a soft-deleted location (mirror of restoreCharacter). On name
 * collision with an active row, the backend auto-suffixes "(restored)" so
 * the returned name may differ from the original.
 */
export async function restoreLocation(
  locationId: string,
): Promise<{ id: string; name: string }> {
  return apiJson(
    `/v1/locations/${encodeURIComponent(locationId)}/restore`,
    { label: "apiErr.restoreLocation" },
  )
}

/**
 * Light batch-status poll for studio UIs (called every ~2s while assets are
 * generating). Returns at most 100 jobs — cross-user / non-existent ids are
 * silently omitted by the backend. Empty input short-circuits to no fetch.
 *
 * Distinct from `getBatchJobStatus`: this hits the GET /v1/jobs/status
 * endpoint (capped at 100, returns `{ jobs: [...] }`) and is the canonical
 * surface for studio batch polling.
 */
export async function getJobStatusBatch(
  jobIds: readonly string[],
): Promise<{
  jobs: ReadonlyArray<{ id: string; status: string; output_data: unknown; error_message?: string | null; error_hint?: unknown }>
}> {
  if (jobIds.length === 0) return { jobs: [] }
  const ids = encodeURIComponent(jobIds.join(","))
  return apiJson(`/v1/jobs/status?ids=${ids}`, {
    method: "GET",
    label: "apiErr.fetchBatchJobStatus",
  })
}

export async function deleteLocation(locationId: string): Promise<{ success: boolean; archived?: boolean }> {
  return apiJson(`/v1/locations/${encodeURIComponent(locationId)}`, {
    method: "DELETE",
    label: "apiErr.archiveLocation",
  })
}

/**
 * Permanent (hard) delete a soft-deleted location row. UI-only — the backend
 * route (`DELETE /v1/locations/:id?permanent=true`) is wired by Task 15 of the
 * Location Studio PR-2 plan and removes the DB row + R2-hosted assets.
 *
 * Intentionally NOT mirrored on the SDK surface (`@nodaro/sdk`) — the SDK's
 * `delete()` always soft-deletes so programmatic callers cannot accidentally
 * destroy data. Permanent-delete is reachable only from the `/library/locations`
 * archive view.
 */
export async function permanentDeleteLocation(
  locationId: string,
): Promise<{ success: boolean; permanent: boolean }> {
  return apiJson(
    `/v1/locations/${encodeURIComponent(locationId)}?permanent=true`,
    { method: "DELETE", label: "apiErr.permanentlyDeleteLocation" },
  )
}

/**
 * List of archived (soft-deleted) locations for the library's "Archived" tab.
 * Backed by `GET /v1/locations?archived=true` (extended in PR-1).
 */
export async function listArchivedLocations(
  projectId?: string,
): Promise<{ locations: DbLocation[] }> {
  const params = new URLSearchParams({ archived: "true" })
  if (projectId) params.set("projectId", projectId)
  return drainEntityPages("/v1/locations", "locations", params, "lib.loadArchivedFailed")
}

export interface DbLocation {
  id: string
  userId: string | null
  nodeId: string
  projectId: string | null
  name: string
  description: string | null
  category: string | null
  style: string | null
  sourceImageUrl: string | null
  timeOfDay: { name: string; url: string }[]
  weather: { name: string; url: string }[]
  angles: { name: string; url: string }[]
  // Phase 2 — Location Studio additions
  lighting: { name: string; url: string }[]
  seasons: { name: string; url: string }[]
  atmosphereMotions: { name: string; url: string }[]
  referencePhotos: { kind: string; url: string }[]
  canonicalDescription: string
  styleLock: boolean
  // Reference-sheet buckets (migration 200) — emitted by both the list and
  // GET-by-id routes via `toCamel`. `sheets` holds composited reference sheets;
  // `detailCloseups` holds macro close-up panels. Locations have no
  // `outfitVariations` (character-only dimension).
  sheets?: ReferenceSheet[]
  detailCloseups?: unknown[]
  // Named composite reference boards (the `boards` JSONB column, migration 212).
  boards?: { name: string; url: string }[]
  /** Phase 2 #7 — timestamp the user consented that reference photos don't
   *  include PII without rights. NULL = no consent recorded yet (UI shows
   *  the consent checkbox); non-NULL = consent given (UI hides checkbox). */
  piiConsentAt?: string | null
  deletedAt?: string | null
  createdAt: string
  updatedAt: string
  // Only populated by `getLocationById` (the GET single-row route); the list
  // route omits this. In-flight generation jobs targeting this location so the
  // Studio can re-attach spinners on reopen + the canvas can clear stale
  // running-status badges when no jobs remain.
  pendingJobs?: { jobId: string; assetType: string; name: string; status: string }[]
  // Only populated by `getLocationById`. Completed candidate main images whose
  // URL differs from the current `sourceImageUrl`, newest first (max 5) - the
  // studio renders these as a "pick from N" strip and promotes a winner via
  // approve-main-image. Mirrors the character previousCandidates bucket.
  previousCandidates?: { jobId: string; url: string; createdAt: string }[]
}

export async function getLocations(projectId?: string, userId?: string): Promise<{ locations: DbLocation[] }> {
  const params = new URLSearchParams()
  if (projectId) params.set("projectId", projectId)
  if (userId) params.set("userId", userId)
  return drainEntityPages("/v1/locations", "locations", params, "apiErr.fetchLocations")
}

export async function getLocationById(locationId: string): Promise<DbLocation | null> {
  const res = await fetch(`${API_BASE_URL}/v1/locations/${encodeURIComponent(locationId)}`, {
    method: "GET",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
  })
  if (res.status === 404) {
    return null
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.fetchLocation")
  }
  return res.json()
}

export async function splitImage(data: {
  imageUrl: string
  gridCols: number
  gridRows: number
  names: string[]
}): Promise<{ images: { name: string; url: string }[] }> {
  return apiJson("/v1/split-image", {
    body: data,
    workflowId: true,
    label: "apiErr.splitImage",
  })
}

export interface GenerateVideoOptions {
  startFrameUrl: string
  endFrameUrl?: string     // Optional end frame (for providers that support it)
  audioUrl?: string        // Optional audio track to merge
  prompt?: string
  provider?: string
  generateAudio?: boolean
  duration?: number
  mode?: string            // Kling 3.0 quality mode (pro/std)
  sound?: boolean          // Kling 2.6 / 3.0 sound effects
  negativePrompt?: string  // Kling Turbo / Kling Master negative prompt
  cfgScale?: number        // Kling Turbo / Kling Master cfg_scale (0-1)
  aspectRatio?: string     // Kling 3.0 / Seedance aspect ratio
  multiShot?: boolean      // Kling 3.0 multi-shot mode
  shots?: Array<{ prompt: string; duration: number }>     // Kling 3.0 shot list
  elements?: Array<{ name: string; description: string; type: "image" | "video"; urls: string[] }>  // Kling 3.0 elements
  resolution?: string      // Video resolution (various providers)
  /** Frame rate, for a model with a frame-rate setting (LTX 2.5: 24, 25, 48,
   *  50), as the node stores it (a number or a numeric string); the server
   *  reads it once and ignores it for every other model. */
  fps?: number | string
  /** Seedance Draft (draft-capable models only): a 480p draft the
   *  `seedance-2-5-hd` Video Upscale can finalize as the same take at 1080p or 4K. */
  draft?: boolean
  /** Seedance 2.5: what the reference media is for (`reference` / `edit` /
   *  `extend`). Absent = Auto: nothing is sent and the model reads the prompt.
   *  The server resolves it and coerces the ratio and length it decides. */
  referenceTaskType?: DeclaredSeedanceTaskType
  grokMode?: string        // Grok I2V mode: fun/normal/spicy
  videoSize?: string       // Video size/quality setting
  seed?: number            // Seed (Wan Turbo, Bytedance)
  cameraFixed?: boolean    // Camera fixed (Bytedance, Seedance)
  referenceImageUrls?: string[]  // Grok I2V (up to 6) / VEO reference mode (up to 3) / Seedance 2 (up to 9)
  referenceVideoUrls?: string[]  // Seedance 2 (up to 3 reference videos)
  /** Rail captions, INDEX-ALIGNED with `referenceVideoUrls` — the route renders
   *  each as `@video_N: <caption>.`. The canvas fills it for a Scene3D clay
   *  reference (the layout-scoping line); an API caller fills the same field. */
  referenceVideoCaptions?: string[]
  referenceAudioUrls?: string[]  // Seedance 2 (up to 3 reference audio files)
  /** Characters as named subjects (Kling 4.0: wired Character nodes, built by
   *  `characterReferencesFromWired` — the same grouping the orchestrator sends). */
  characterReferences?: VideoCharacterReference[]
  /** Kling 4.0: keep the reference videos' own sound. */
  keepOriginalSound?: boolean
  /** Kling 4.0: "hdr" renders HDR at 1080p / 4K (refused at 720p before anything is charged). */
  dynamicRange?: "sdr" | "hdr"
  /** Kling 4.0: play the first audio clip as the soundtrack (unset = on). */
  audioSoundtrack?: boolean
  webSearch?: boolean            // Seedance 2 (required field)
  nsfwChecker?: boolean          // Seedance 2 (optional content filter toggle)
  generationType?: string        // VEO: REFERENCE_2_VIDEO
  seedance2InputMode?: "frames" | "references"
  // VEO 3.x: opt out of KIE's auto-translate-to-English (default true).
  enableTranslation?: boolean
  // Smart-loop-cut post-process. Worker runs PSNR-based loop search after
  // generation and trims clip at the best loop point. Replaces legacy
  // `autoLoopTrim` boolean (VEO-3.1-only, fixed 8 frames).
  loopTrim?: {
    enabled: boolean
    framesToTest?: number
    quality?: "lossless" | "precise"
  }
  /** Start/end frame handling — reshape the frame to the model's measured
   *  output canvas, and choose frame vs bound-reference delivery. Omit for the
   *  platform defaults (`resolution` / `auto`). */
  frameFit?: FrameFit
  frameDelivery?: FrameDelivery
  /** Gemini V2V: trim start/end seconds applied to the reference video before
   *  it is sent to the model. Forwarded to backend POST /v1/generate-video. */
  videoTrimStart?: number
  videoTrimEnd?: number
  /** When true, the backend appends the character's canonical_description +
   *  identity-preserve suffix to the prompt. Requires attachToCharacterId. */
  injectCharacterContext?: boolean
  attachToCharacterId?: string
  /** When set (a non-empty variant label) alongside attachToCharacterId, the
   *  backend appends the completed clip to the character's
   *  reference_videos_by_variant[<label>] on job completion (job-finalize).
   *  Independent of injectCharacterContext — saving the result and injecting
   *  identity are separate opt-ins. */
  attachReferenceVideoVariant?: string
  userId?: string
  /** Per-click idempotency key. Same UUID across retries of one click;
   *  fresh UUID for the next click. See generateIdempotencyKey(). */
  idempotencyKey?: string
}

export async function generateVideo(options: GenerateVideoOptions): Promise<{ jobId: string }>
export async function generateVideo(imageUrl: string, prompt?: string, provider?: string, generateAudio?: boolean, duration?: number, userId?: string): Promise<{ jobId: string }>
export async function generateVideo(
  imageUrlOrOptions: string | GenerateVideoOptions,
  prompt?: string,
  provider?: string,
  generateAudio?: boolean,
  duration?: number,
  userId?: string
): Promise<{ jobId: string }> {
  let body: Record<string, unknown>

  // Handle both old and new API signatures
  if (typeof imageUrlOrOptions === "object") {
    const opts = imageUrlOrOptions
    body = {
      imageUrl: opts.startFrameUrl || undefined,
      endFrameUrl: opts.endFrameUrl || undefined,
      audioUrl: opts.audioUrl || undefined,
      prompt: opts.prompt,
      provider: opts.provider,
      generateAudio: opts.generateAudio,
      duration: opts.duration,
      mode: opts.mode,
      sound: opts.sound,
      negativePrompt: opts.negativePrompt,
      cfgScale: opts.cfgScale,
      aspectRatio: opts.aspectRatio,
      multiShot: opts.multiShot,
      shots: opts.shots,
      elements: opts.elements,
      resolution: opts.resolution,
      ...(opts.fps !== undefined ? { fps: opts.fps } : {}),
      draft: opts.draft || undefined,
      ...(opts.referenceTaskType ? { referenceTaskType: opts.referenceTaskType } : {}),
      grokMode: opts.grokMode,
      videoSize: opts.videoSize,
      seed: opts.seed,
      cameraFixed: opts.cameraFixed,
      referenceImageUrls: opts.referenceImageUrls,
      referenceVideoUrls: opts.referenceVideoUrls,
      referenceVideoCaptions: opts.referenceVideoCaptions,
      referenceAudioUrls: opts.referenceAudioUrls,
      characterReferences: opts.characterReferences?.length ? opts.characterReferences : undefined,
      keepOriginalSound: opts.keepOriginalSound,
      ...(opts.dynamicRange ? { dynamicRange: opts.dynamicRange } : {}),
      audioSoundtrack: opts.audioSoundtrack,
      webSearch: opts.webSearch,
      nsfwChecker: opts.nsfwChecker,
      generationType: opts.generationType,
      seedance2InputMode: opts.seedance2InputMode,
      enableTranslation: opts.enableTranslation,
      loopTrim: opts.loopTrim,
      frameFit: opts.frameFit,
      frameDelivery: opts.frameDelivery,
      videoTrimStart: opts.videoTrimStart,
      videoTrimEnd: opts.videoTrimEnd,
    }
    if (opts.injectCharacterContext) {
      body.injectCharacterContext = true
    }
    if (opts.attachToCharacterId) {
      body.attachToCharacterId = opts.attachToCharacterId
    }
    if (opts.attachReferenceVideoVariant) {
      body.attachReferenceVideoVariant = opts.attachReferenceVideoVariant
    }
    if (opts.userId) {
      body.userId = opts.userId
    }
  } else {
    // Legacy signature for backward compatibility
    body = { imageUrl: imageUrlOrOptions, prompt, provider, generateAudio, duration }
    if (userId) {
      body.userId = userId
    }
  }

  const idempotencyKey =
    typeof imageUrlOrOptions === "string" ? undefined : imageUrlOrOptions.idempotencyKey
  return apiJson("/v1/generate-video", {
    body,
    workflowId: true,
    idempotencyKey,
    label: "apiErr.startVideoGeneration",
  })
}

// --- Generate Video Pro (Seedance-2-family multi-segment stitch) ---
//
// Trimmed sibling of generateVideo: startFrame(optional) + imageReferences +
// prompt in, ONE video out (the backend splits/stitches internally when
// duration exceeds a single segment's cap — see
// backend/src/ee/billing/generate-video-pro-credits.ts). Body shape mirrors
// payload-builder.ts's "generate-video-pro" DAG dispatch case exactly, so a
// single-node Run produces the same request shape an orchestrated run does.

export async function generateVideoPro(body: {
  prompt: string
  provider: string
  duration: number
  aspectRatio?: string
  resolution: string
  generateAudio?: boolean
  noBackgroundMusic?: boolean
  startFrameUrl?: string
  referenceImageUrls?: string[]
  /** Appended to every segment prompt as an "Avoid:" suffix (Seedance 2 has
   *  no native negative param). */
  negativePrompt?: string
  /** The video's closing frame — applied to the FINAL segment only. */
  endFrameUrl?: string
  /** The Extend Source: the pro run continues from this clip (segment 1
   *  rides the anchored continuation transport off its 2s tail). */
  extendVideoUrl?: string
  /** Post-gen soundtrack overlay — merged onto the final stitched
   *  deliverable (voiceover 100% / generated audio 30%). */
  audioUrl?: string
  /** Seedance-2 r2v reference audio (max 3) — rides every segment. */
  referenceAudioUrls?: string[]
  /** Planner LLM override (shared-registry model id). */
  plannerModel?: string
  /** PLAN-ONLY: return the planned configuration, generate no video. */
  planOnly?: boolean
  /** Continuation-tail seconds per join (2-5; default 2). */
  contextTailSec?: number
  /** AUTO-CAST analysis reference frames (default on). */
  autoCastFromAnalysis?: boolean
  plannerMode?: "auto" | "fidelity" | "condense" | "anchored" | "hybrid" | "hybrid-plus" | "hybrid-max"
  rollingRefs?: boolean
  wordCut?: boolean
  shotTimestamps?: boolean
  audioTail?: boolean
  overlapAnchor?: boolean
  overlapAnchorMode?: "keyframe" | "last-frame"
  smartCutMode?: "legacy-8x8" | "preroll-keep-prev" | "preroll-keep-next"
  smartCutAudio?: boolean
  /** Best-pair PSNR search windows (frames from prev end / next start).
   *  Omitted → the engine's 8/8 default. */
  smartCutFramesPrev?: number
  smartCutFramesNext?: number
  /** Recommended segment length in seconds (4-15) — was shipping untyped
   *  before 2026-08-03 (the runtime const dodged excess-property checks). */
  /** Natural action packing, or provider-cap packing. */
  segmentMode?: "short" | "long" | "max"
  sourceSegmentDurations?: number[]
  preferredSegmentSec?: number
  /** EXPLICIT per-segment durations (scene-aligned split) — ints 4-15 summing
   *  to ceil(duration + 0.3×(n−1)), ≤24; mutually exclusive with
   *  preferredSegmentSec. */
  segmentDurations?: number[]
  /** Scene-anchored rendering instead of the extend chain. Required on any
   *  provider without a reference-video transport (the pricing helper refuses
   *  to quote `extend` for those) — callers coerce it rather than omitting it. */
  renderMethod?: "keyframes"
  /** Keyframes chain mode — how much each shot is pinned to pre-generated
   *  stills: "upfront" (start + engine-policy closing stills), "progressive"
   *  (start stills chained off each previous render's real last frame, no
   *  closing pin) or "none" (no frame conditioning; references carry the
   *  shot). Absent leaves the engine's own default in charge. */
  anchorMode?: "upfront" | "progressive" | "none"
  idempotencyKey?: string
}): Promise<{ jobId: string }> {
  const { idempotencyKey, ...rest } = body
  return apiJson("/v1/generate-video-pro", {
    body: rest,
    workflowId: true,
    idempotencyKey,
    label: "apiErr.startVideoGeneration",
  })
}

/**
 * Gracefully STOP a running generate-video-pro job — keep + deliver the
 * segments rendered so far as the job's final video, refund the untouched
 * remainder (the in-flight segment is still billed). A not-yet-started job is
 * cancelled with a full refund instead. Poll the job as usual: it completes
 * with `output_data.pro.stopped === true`. (`POST /v1/generate-video-pro/:id/stop`.)
 */
export async function stopGenerateVideoPro(jobId: string): Promise<{
  jobId: string
  stopping?: boolean
  success?: boolean
  cancelled?: number
}> {
  return apiJson(`/v1/generate-video-pro/${encodeURIComponent(jobId)}/stop`, {
    method: "POST",
    label: "apiErr.stopVideoGeneration",
  })
}

/**
 * CONTINUE a stopped / failed / completed generate-video-pro run as a NEW job —
 * reuses the delivered segments and regenerates from `fromSegment` on (1-based;
 * omitted → the first not-yet-delivered segment), billed only for the
 * regenerated segments. Returns the new job id to track.
 * (`POST /v1/generate-video-pro/continue`.)
 */
export async function continueGenerateVideoPro(
  fromJobId: string,
  fromSegment?: number,
): Promise<{ jobId: string; continuedFromJobId?: string; fromSegment?: number; segmentCount?: number; deduped?: boolean }> {
  return apiJson("/v1/generate-video-pro/continue", {
    body: { fromJobId, ...(fromSegment !== undefined ? { fromSegment } : {}) },
    workflowId: true,
    label: "apiErr.continueVideoGeneration",
  })
}

// --- Edit Video Pro (Seedance-2-family span replace) ---
//
// Sibling of runVideoRetake: `videoUrl` (the source clip) + spanStart/spanEnd
// (the window to replace) + prompt in, ONE video out. `mode` is hardcoded to
// "replace" — EditVideoProNodeData reserves "edit" for v2 and never renders
// it in the v1 UI (see types/nodes.ts). Body shape mirrors payload-builder.ts's
// "edit-video-pro" DAG dispatch case, so a single-node Run produces the same
// request shape an orchestrated run does.

export async function runEditVideoPro(params: {
  videoUrl: string
  spanStart: number
  spanEnd: number
  prompt: string
  provider?: string
  generateAudio?: boolean
  referenceImageUrls?: string[]
}): Promise<{ jobId: string }> {
  return apiJson("/v1/edit-video-pro", {
    body: { mode: "replace", ...params },
    workflowId: true,
    label: "apiErr.startVideoEdit",
  })
}

export async function videoToVideo(videoUrl: string, prompt?: string, provider?: string, userId?: string, options?: {
  duration?: string
  resolution?: string
  audio?: boolean
  multiShots?: boolean
  aspectRatio?: string
  seed?: number
  referenceImageUrl?: string
  // Wan video edit (wan-videoedit) params
  negativePrompt?: string
  videoEditDuration?: string
  audioSetting?: string
  promptExtend?: boolean
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, prompt, provider, ...options }
  if (userId) body.userId = userId
  return apiJson("/v1/video-to-video", {
    body,
    workflowId: true,
    label: "apiErr.startVideoToVideoGeneration",
  })
}

export async function switchXApi(
  videoUrl: string,
  options: {
    alphaMode: "auto" | "fill" | "select" | "custom"
    referenceImageUrl?: string
    prompt?: string
    maskUrl?: string
    alphaKeyframeIndex?: number
    maxResolution?: 720 | 1080
    seed?: number
    userId?: string
  },
): Promise<{ jobId: string }> {
  const { userId, ...rest } = options
  const body: Record<string, unknown> = { videoUrl, ...rest }
  if (userId) body.userId = userId
  return apiJson("/v1/switchx", {
    body,
    workflowId: true,
    label: "apiErr.startRelightSwitchGeneration",
  })
}

export async function textToVideo(prompt: string, provider?: string, userId?: string, options?: {
  duration?: number
  mode?: string
  sound?: boolean
  negativePrompt?: string
  cfgScale?: number
  aspectRatio?: string
  multiShot?: boolean
  shots?: Array<{ prompt: string; duration: number }>
  elements?: Array<{ name: string; description: string; type: "image" | "video"; urls: string[] }>
  seed?: number
  // Seedance 2.0 options
  resolution?: string
  /** Frame rate — see GenerateVideoOptions.fps. */
  fps?: number | string
  /** Seedance Draft — see GenerateVideoOptions.draft. */
  draft?: boolean
  /** Seedance 2.5 — see GenerateVideoOptions.referenceTaskType. */
  referenceTaskType?: DeclaredSeedanceTaskType
  generateAudio?: boolean
  referenceImageUrls?: string[]
  referenceVideoUrls?: string[]
  /** Rail captions, INDEX-ALIGNED with `referenceVideoUrls` — the route renders
   *  each as `@video_N: <caption>.`. The canvas fills it for a Scene3D clay
   *  reference (the layout-scoping line); an API caller fills the same field. */
  referenceVideoCaptions?: string[]
  referenceAudioUrls?: string[]
  /** Kling 4.0: wired characters as named subjects — see GenerateVideoOptions. */
  characterReferences?: VideoCharacterReference[]
  /** Kling 4.0: keep the reference videos' own sound. */
  keepOriginalSound?: boolean
  /** Kling 4.0: "hdr" renders HDR at 1080p / 4K (refused at 720p before anything is charged). */
  dynamicRange?: "sdr" | "hdr"
  /** Kling 4.0: play the first audio clip as the soundtrack (unset = on). */
  audioSoundtrack?: boolean
  webSearch?: boolean
  nsfwChecker?: boolean
  // VEO 3.x: opt out of KIE's auto-translate-to-English (default true).
  enableTranslation?: boolean
  /** Per-click idempotency key. See generateIdempotencyKey(). */
  idempotencyKey?: string
}): Promise<{ jobId: string }> {
  const { idempotencyKey, ...bodyOptions } = options ?? {}
  const body: Record<string, unknown> = { prompt, provider, ...bodyOptions }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/text-to-video", {
    body,
    workflowId: true,
    idempotencyKey,
    label: "apiErr.startTextToVideoGeneration",
  })
}

export async function textToSpeech(
  text: string,
  voice?: string,
  provider?: string,
  userId?: string,
  options?: {
    stability?: number
    similarityBoost?: number
    style?: number
    speed?: number
    languageCode?: string
    voiceType?: "premade" | "custom" | "library"
    /** Continuity across clips: the lines spoken just before / after this one (context, not spoken). */
    previousText?: string
    nextText?: string
    /** Style direction, on a model whose sheet takes it (Gemini) — already filtered by `ttsDirectionFor`. */
    styleDirection?: string
    pace?: string
    accent?: string
    audioProfile?: string
    /** A one-off clone of a person's voice, on a model that clones (`ttsTakesReplica`; decided 2026-11-13). */
    replica?: TtsReplica & { readonly consent?: true }
    /** The file (`TTS_OUTPUT_FORMATS`); absent ⇒ the default MP3. */
    outputFormat?: TtsOutputFormat
  }
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { text, voice, provider }
  if (userId) body.userId = userId
  if (options?.stability != null) body.stability = options.stability
  if (options?.similarityBoost != null) body.similarityBoost = options.similarityBoost
  if (options?.style != null) body.style = options.style
  if (options?.speed != null) body.speed = options.speed
  if (options?.languageCode) body.languageCode = options.languageCode
  if (options?.voiceType) body.voiceType = options.voiceType
  if (options?.previousText) body.previousText = options.previousText
  if (options?.nextText) body.nextText = options.nextText
  if (options?.styleDirection) body.styleDirection = options.styleDirection
  if (options?.pace) body.pace = options.pace
  if (options?.accent) body.accent = options.accent
  if (options?.audioProfile) body.audioProfile = options.audioProfile
  if (options?.replica) body.replica = options.replica
  if (options?.outputFormat) body.outputFormat = options.outputFormat
  return apiJson("/v1/text-to-speech", {
    body,
    workflowId: true,
    label: "apiErr.startTextToSpeechGeneration",
  })
}

export async function generateScriptApi(params: {
  prompt: string
  sceneCount?: number
  tone?: string
  targetDuration?: number
  styleGuide?: string
  provider?: string
  llmModel?: string
  reasoningEffort?: string
  /** Advanced mode + its sampling levers. Without these the config panel's
   *  toggle is dead on single-node Run: the badge shows the bumped price while
   *  the request omits the flag, so the run bills the lower tier and never
   *  pins the lane. */
  advancedMode?: boolean
  temperature?: number
  maxTokens?: number
  userId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-script", {
    body: params,
    workflowId: true,
    label: "apiErr.startScriptGeneration",
  })
}

export async function combineVideos(
  videoUrls: string[],
  transition: string = "cut",
  transitionDuration: number = 0.5,
  audioMode: "keep" | "crossfade" | "remove" = "crossfade",
  userId?: string,
  trimStartFrames?: number,
  trimEndFrames?: number,
  /** Same length and order as videoUrls; sent when at least one is known, an unknown one at the fallback length. */
  upstreamDurations?: ReadonlyArray<number | undefined>,
  audioCrossfadeCurve?: string,
  /** Audio-only crossfade length (seconds); never affects the video stream.
   *  Omitted -> backend follows transitionDuration (pre-split workflows). */
  audioCrossfadeDuration?: number,
  /** Smart cut: PSNR boundary matching; replaces fixed trims when enabled. */
  smartCutEnabled?: boolean,
  smartCutFramesPrev?: number,
  smartCutFramesNext?: number,
  /** Cut-point algorithm; only consulted when smartCutEnabled. */
  smartCutMode?: "best-pair" | "preroll-keep-prev" | "preroll-keep-next",
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrls, transition, transitionDuration, audioMode }
  if (userId) {
    body.userId = userId
  }
  if (trimStartFrames && trimStartFrames > 0) body.trimStartFrames = trimStartFrames
  if (trimEndFrames && trimEndFrames > 0) body.trimEndFrames = trimEndFrames
  if (audioCrossfadeCurve) body.audioCrossfadeCurve = audioCrossfadeCurve
  if (typeof audioCrossfadeDuration === "number") body.audioCrossfadeDuration = audioCrossfadeDuration
  if (smartCutEnabled) {
    body.smartCutEnabled = true
    if (typeof smartCutFramesPrev === "number") body.smartCutFramesPrev = smartCutFramesPrev
    if (typeof smartCutFramesNext === "number") body.smartCutFramesNext = smartCutFramesNext
    if (smartCutMode) body.smartCutMode = smartCutMode
  }
  // A clip whose length the run does not know is sent at the fallback length
  // the route would price it at anyway, so the known clips still count at
  // their own: the server's run prices the same list position by position.
  const knownLength = (d: number | undefined): d is number => typeof d === "number" && Number.isFinite(d) && d > 0
  if (upstreamDurations && upstreamDurations.length === videoUrls.length && upstreamDurations.some(knownLength)) {
    body.upstreamDurations = upstreamDurations.map((d) => (knownLength(d) ? d : VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS))
  }
  return apiJson("/v1/combine-videos", {
    body,
    workflowId: true,
    label: "apiErr.startVideoCombination",
  })
}

/**
 * apply-edl: render an EDL into ONE media file (video OR audio) plus, when a
 * transcript is provided, the transcript remapped through the cut on the job's
 * `json` output. The EDL is validated at the route (a bad/unresolvable source
 * is a 400 naming it, never a mid-render failure). Sources resolve from each
 * `EdlSource.url`; `sources` positionally overrides those URLs.
 */
export async function applyEdl(params: {
  edl: unknown
  output?: "video" | "audio"
  quality?: "proxy" | "final"
  crossfadeMs?: number
  sources?: string[]
  transcript?: unknown
  /** The plan clip this render cuts (`edlSpanKey`), stamped on the result. */
  clipKey?: string
  /** The plan value this render cuts (`renderReadBasis`), stamped on the result
   *  as `planBasis`. The route stamps the render's own `renderBasis`. */
  planBasis?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { edl: params.edl }
  if (params.output) body.output = params.output
  if (params.quality) body.quality = params.quality
  if (typeof params.crossfadeMs === "number") body.crossfadeMs = params.crossfadeMs
  if (params.sources && params.sources.length > 0) body.sources = params.sources
  if (params.transcript !== undefined) body.transcript = params.transcript
  if (params.clipKey) body.clipKey = params.clipKey
  if (params.planBasis) body.planBasis = params.planBasis
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/apply-edl", {
    body,
    workflowId: true,
    label: "apiErr.startEDLRender",
  })
}

export type { UseCaseApiParams } from "@/lib/use-case-request-body"

/** Start a run of a use-case node (any type): the type's route, the recording, the node's settings. */
export async function runUseCase(nodeType: UseCaseNodeType, params: UseCaseApiParams, idempotencyKey?: string): Promise<{ jobId: string }> {
  return apiJson(usecaseDescriptor(nodeType).route, { body: usecaseBody(params), workflowId: true, label: "apiErr.startUseCase", labelVars: usecaseLabelVars(nodeType), idempotencyKey })
}

/** What a run of a use-case node on this recording is estimated at: its steps and its fee. */
export async function estimateUseCase(
  nodeType: UseCaseNodeType,
  params: UseCaseApiParams,
): Promise<{ totalCredits: number; stepsCredits: number; feeCredits: number; durationSec: number | null }> {
  const res = await apiJson<{ data: { totalCredits: number; stepsCredits: number; feeCredits: number; durationSec: number | null } }>(
    `${usecaseDescriptor(nodeType).route}/estimate`,
    { body: usecaseBody(params), label: "apiErr.estimateUseCase", labelVars: usecaseLabelVars(nodeType) },
  )
  return res.data
}

/** The continue route's code for a continuation of the run already under way or done (its job named beside it). */
const CONTINUATION_ALREADY_RUNNING = "already_running"

/**
 * The continue route's answer: a new run started; a continuation of the same
 * run already under way or done (wait on it); a newer generation of the run
 * that failed too (continue that one); or the run not settled yet (ask again
 * in a moment). Every other refusal throws, as every API call does.
 */
export type UseCaseContinueAnswer =
  | { readonly kind: "started"; readonly jobId: string }
  | { readonly kind: "running"; readonly jobId: string }
  | { readonly kind: "superseded"; readonly jobId: string; readonly message: string }
  | { readonly kind: "settling"; readonly message: string }

/**
 * Continue a use-case run: from where it failed (completed steps handed on,
 * never run or billed again), or its Render final after a review, with the
 * reviewer's edit. Bespoke rather than `apiJson`: the job a 409 names sits
 * BESIDE `error` in the body, which the shared error path does not keep.
 */
export async function continueUseCase(params: {
  /** The run's own type: its continue route. Never sent. */
  nodeType: UseCaseNodeType
  jobId: string
  mode: "from-failed" | "render-final"
  editedEdl?: unknown
  userId?: string
  /** The node the run lands on, sent on every ask (a retry no longer has the
   *  one-shot pending node id the first ask consumed). */
  nodeId?: string
}, idempotencyKey?: string): Promise<UseCaseContinueAnswer> {
  const label: MessageKey = "apiErr.continueUseCase"
  const { nodeType, ...ask } = params
  // An explicit nodeId wins over (and outlives) the one-shot pending one.
  const payload = JSON.stringify({ ...withWorkflowId({ ...ask }), ...(ask.nodeId ? { nodeId: ask.nodeId } : {}) })
  const res = await fetch(`${API_BASE_URL}${usecaseContinuePath(nodeType)}`, {
    method: "POST",
    headers: withIdempotencyHeader({ "Content-Type": "application/json", ...(await getAuthHeaders()) }, idempotencyKey),
    body: payload,
  })
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (res.ok) {
    const jobId = typeof body?.jobId === "string" ? body.jobId : undefined
    if (!jobId) throw new Error(tx("apiErr.unexpectedResponse", { context: tx(label) }))
    return { kind: "started", jobId }
  }
  const err = body?.error as { code?: unknown; message?: unknown } | undefined
  const named = typeof body?.jobId === "string" ? body.jobId : undefined
  // A Render final refused because a final of the same preview is under way,
  // or was already made with this very edit, FAILS (decided 2026-10-13): the
  // earlier final is never handed on as this run's result. The error names it.
  if (params.mode === "render-final" && (err?.code === CONTINUATION_ALREADY_RUNNING || err?.code === RENDER_FINAL_ALREADY_RENDERED)) {
    throw Object.assign(new Error(typeof err.message === "string" ? err.message : String(err.code)), { code: err.code, ...(named ? { jobId: named } : {}) })
  }
  // A continue-from-failed that another request already continues: wait on that one.
  if (err?.code === CONTINUATION_ALREADY_RUNNING && named) return { kind: "running", jobId: named }
  if (err?.code === CONTINUATION_SUPERSEDED && named) {
    return { kind: "superseded", jobId: named, message: typeof err.message === "string" ? err.message : "" }
  }
  if (err?.code === CONTINUATION_SETTLING) return { kind: "settling", message: typeof err.message === "string" ? err.message : "" }
  throwApiError(body, label)
}

/**
 * speaker-view (Track C): render an EDL with its speakers framed — a layout, a
 * switch at each speaker change and an emphasis on who is speaking. Nodaro-
 * EXCLUSIVE: the cloud plugin renders it, and a self-host's route relays it.
 * `edl` and `transcript` go as OBJECTS (the plugin coerces an object, never a
 * string); the settings are the route's wire shape (`SpeakerViewWireSettings`),
 * already normalized by the caller. Refused before anything is reserved while
 * Speaker View has no price.
 */
export async function speakerView(params: {
  edl: unknown
  transcript?: unknown
  quality?: "proxy" | "final"
  settings?: SpeakerViewWireSettings
  /** The plan clip this render cuts, and the plan value it cuts, stamped on the result. */
  clipKey?: string
  planBasis?: string
  /** The render's own settings and sources, stamped on the result. */
  renderBasis?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { edl: params.edl, ...(params.settings ?? {}) }
  if (params.transcript !== undefined) body.transcript = params.transcript
  if (params.quality) body.quality = params.quality
  if (params.clipKey) body.clipKey = params.clipKey
  if (params.planBasis) body.planBasis = params.planBasis
  if (params.renderBasis) body.renderBasis = params.renderBasis
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/speaker-view", {
    body,
    workflowId: true,
    label: "apiErr.startSpeakerView",
  })
}

/**
 * How long a video really runs, its pixels and whether it shows a face
 * (decided 2026-10-11, D16; background job decided 2026-10-12, R4): the server
 * measures the picture track's real end ONCE and both engines cut the clip by
 * that number. The measurement runs in the background on the server, so this
 * asks, and asks again after the pause the server names until it is answered
 * (`pollClipMeasure`); a second run of the same address is answered at once.
 * No credits, no job row.
 */
export async function measureClipLength(params: {
  videoUrl: string
  /** Called once, the first time the server says it is still measuring. */
  onWaiting?: () => void
  /** Stop pressed: the wait ends at once. */
  signal?: AbortSignal
  /** True once a newer run has replaced this one: the wait ends. */
  isStale?: () => boolean
}): Promise<MeasuredClipAnswer> {
  return pollClipMeasure({
    ask: () =>
      apiJson<ClipMeasureAnswer>("/v1/media/clip-length", {
        body: { videoUrl: params.videoUrl },
        label: "apiErr.measureClip",
        ...(params.signal ? { signal: params.signal } : {}),
      }),
    ...(params.onWaiting ? { onWaiting: params.onWaiting } : {}),
    ...(params.signal ? { signal: params.signal } : {}),
    ...(params.isStale ? { isStale: params.isStale } : {}),
  })
}

/**
 * edit-plan (podcast editing): turn a timed transcript into an EDL plan
 * (tighten / clips / chapters / trailer). Cloud-EXCLUSIVE + relayed — on a self-host the
 * route relays to nodaro.ai. `transcript` is sent as an OBJECT (the plugin
 * coerces an object, never a string); `sources` carries {id,url,kind,role,…}.
 */
export async function editPlan(params: {
  /** A known mode, or a saved one this app does not know — sent as is, so the
   *  server refuses it (it is never planned as tighten). */
  mode: EditPlanMode | (string & {})
  planTier?: "economy" | "standard" | "premium"
  transcript: unknown
  silence?: unknown
  sources: Array<Record<string, unknown>>
  instructions?: string
  styleGuide?: string
  count?: number
  targetDurationSec?: number
  targetAspect?: string
  platform?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {
    mode: params.mode,
    transcript: params.transcript,
    sources: params.sources,
  }
  if (params.planTier) body.planTier = params.planTier
  if (params.silence !== undefined) body.silence = params.silence
  if (params.instructions) body.instructions = params.instructions
  if (params.styleGuide) body.styleGuide = params.styleGuide
  if (typeof params.count === "number") body.count = params.count
  if (typeof params.targetDurationSec === "number") body.targetDurationSec = params.targetDurationSec
  if (params.targetAspect) body.targetAspect = params.targetAspect
  if (params.platform) body.platform = params.platform
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/edit-plan", {
    body,
    workflowId: true,
    label: "apiErr.startEditPlan",
  })
}

/**
 * camera-switch (podcast B5): an edit + a diarized transcript → the edit with
 * each cut on the speaker's camera (and the renamed transcript). Cloud-exclusive;
 * flat price. Refused before charging when the transcript has no speaker labels.
 */
export async function cameraSwitch(params: {
  edl: unknown
  transcript: unknown
  speakerMap?: Record<string, string>
  speakerNames?: Record<string, string>
  minShotMs?: number
  leadMs?: number
  maxShotMs?: number
  wideEvery?: number
  layoutHints?: boolean
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { edl: params.edl, transcript: params.transcript }
  if (params.speakerMap && Object.keys(params.speakerMap).length > 0) body.speakerMap = params.speakerMap
  if (params.speakerNames && Object.keys(params.speakerNames).length > 0) body.speakerNames = params.speakerNames
  for (const key of ["minShotMs", "leadMs", "maxShotMs", "wideEvery"] as const) {
    if (typeof params[key] === "number") body[key] = params[key]
  }
  if (params.layoutHints) body.layoutHints = true
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/camera-switch", {
    body,
    workflowId: true,
    label: "apiErr.startCameraSwitch",
  })
}

/**
 * Speaker Frames (P3.6): where each speaker's face is, per camera. An edit (one,
 * or a clip pack's edits — ONE run over their union, P3-24 (a)) or a bare
 * video, the renamed transcript as given (its `speakerNames` map included),
 * and the untick list. The route reserves per started block of 1,000 frames
 * it counts itself (P3.7).
 */
export async function speakerFrames(params: {
  edl?: unknown
  videoUrl?: string
  transcript?: unknown
  excludeSourceIds?: string[]
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {}
  if (params.edl !== undefined) body.edl = params.edl
  if (params.videoUrl) body.videoUrl = params.videoUrl
  if (params.transcript !== undefined) body.transcript = params.transcript
  if (params.excludeSourceIds) body.excludeSourceIds = params.excludeSourceIds
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/speaker-frames", {
    body,
    workflowId: true,
    label: "apiErr.startSpeakerFrames",
  })
}

/**
 * Image Overlay: base image + 1–12 layers → one composited image (local sharp).
 * Every layer position/size is in % of the base image; see ImageOverlayData.
 */
export async function imageOverlayApi(params: {
  imageUrl: string
  layers: Array<Record<string, unknown> & { imageUrl?: string }>
  canvas?: { width: number; height: number; backgroundColor: string }
  baseFit?: "contain" | "cover"
  outputFormat?: "png" | "jpg" | "webp"
  variants?: string[]
  /** Text from the node's QR link handle — fills QR layers with `qr.fromInput`. */
  qrText?: string
  /** The mask the job also emits (white = may change). Mirrors payload-builder. */
  maskMode?: "none" | "layers" | "around" | "outside"
  maskSpread?: number
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { imageUrl: params.imageUrl, layers: params.layers }
  if (params.variants?.length) body.variants = params.variants
  if (params.qrText) body.qrText = params.qrText
  if (params.maskMode) body.maskMode = params.maskMode
  if (typeof params.maskSpread === "number") body.maskSpread = params.maskSpread
  if (params.canvas) body.canvas = params.canvas
  if (params.baseFit) body.baseFit = params.baseFit
  if (params.outputFormat) body.outputFormat = params.outputFormat
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/image-overlay", {
    body,
    workflowId: true,
    label: "apiErr.startImageOverlay",
  })
}

/**
 * Video Overlay: a base video + 1–20 timed image layers → one MP4 (local
 * FFmpeg). The body is the shared wire contract — the canvas builds it with
 * `assembleVideoOverlayRequest` (@nodaro/shared), the same assembly the DAG
 * engine runs — so `slot` rides on every layer and worker messages name it.
 */
export async function videoOverlayApi(
  params: ExpandedVideoOverlayRequest & {
    userId?: string
    /** The canvas's freshness key — echoed into the job's output_data (a result restored after a reload reads fresh). */
    resultCompositionKey?: string
  },
): Promise<{ jobId: string }> {
  const { userId, ...request } = params
  return apiJson("/v1/video-overlay", {
    body: { ...request, ...(userId ? { userId } : {}) },
    workflowId: true,
    label: "apiErr.startVideoOverlay",
  })
}

/** Ask a vision model where one layer should go on the base (billed as one image-to-text call). */
export async function suggestOverlayPlacement(params: {
  imageUrl: string
  layerAspect?: number
  intent?: string
  safeArea?: { x: number; y: number; w: number; h: number }
}): Promise<{ jobId: string; placement: { anchor: string; x: number; y: number; width: number; reason: string } }> {
  return apiJson("/v1/image-overlay/suggest-placement", {
    body: params,
    workflowId: true,
    label: "overlayAi.suggestFailed",
  })
}

export async function imageCollageApi(
  imageUrls: string[],
  opts: {
    /** Per-image size hints aligned with imageUrls: 0 auto / 1 big / 2 medium
     *  / 3 small. Relative — smart layout only. */
    imageSizes?: number[]
    /** Stamp a 1-based sequence number at each image's top-right (storyboard). */
    numbered?: boolean
    /** Per-image captions aligned with imageUrls, shown after the number; null = none. */
    imageLabels?: (string | null)[]
    /** Corner the badges sit in; the route defaults to "top-left". */
    badgePosition?: "top-left" | "top-right"
    layout?: "smart" | "grid"
    resolution?: "2K" | "4K"
    aspectRatio?: string
    gap?: number
    backgroundColor?: string
    userId?: string
    /** Character Studio boards auto-attach (see backend image-collage route). */
    attachToCharacterId?: string
    attachToColumn?: "boards"
    attachName?: string
    attachBoardType?: "looks" | "identity"
  } = {},
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { imageUrls }
  if (opts.imageSizes?.length) body.imageSizes = opts.imageSizes
  if (opts.numbered) body.numbered = true
  if (opts.imageLabels?.length) body.imageLabels = opts.imageLabels
  if (opts.badgePosition) body.badgePosition = opts.badgePosition
  if (opts.layout) body.layout = opts.layout
  if (opts.resolution) body.resolution = opts.resolution
  if (opts.aspectRatio) body.aspectRatio = opts.aspectRatio
  if (typeof opts.gap === "number") body.gap = opts.gap
  if (opts.backgroundColor) body.backgroundColor = opts.backgroundColor
  if (opts.userId) body.userId = opts.userId
  if (opts.attachToCharacterId) body.attachToCharacterId = opts.attachToCharacterId
  if (opts.attachToColumn) body.attachToColumn = opts.attachToColumn
  if (opts.attachName) body.attachName = opts.attachName
  if (opts.attachBoardType) body.attachBoardType = opts.attachBoardType
  return apiJson("/v1/image-collage", {
    body,
    workflowId: true,
    label: "apiErr.startImageCollage",
  })
}

/**
 * Audio-led narrated-video assembler: index-pairs `blocks[i].videoUrl` with an
 * optional `blocks[i].audioUrl` (trailing video-only blocks are valid — see
 * node-input-resolver.ts pairing). `workflowId: true` picks up the same
 * withWorkflowId() injection (workflowId/nodeId/forcePrivate/userPrompt) as
 * combineVideos/imageCollageApi, so single-node Run history keeps working.
 */
export async function assembleNarratedVideo(params: {
  blocks: { videoUrl: string; audioUrl?: string }[]
  voiceVolume?: number
  clipAudioVolume?: number
  maxSlowdown?: number
  trimStartFrames?: number
  trimEndFrames?: number
  userId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/assemble-narrated-video", {
    body: params,
    workflowId: true,
    label: "apiErr.startNarratedVideoAssembly",
  })
}

export async function mergeVideoAudioApi(
  videoUrl: string,
  audioTracks: { url: string; startTime: number; volume?: number; sourceType?: "audio" | "video" }[],
  backgroundVolume?: number,
  keepOriginalAudio?: boolean,
  userId?: string,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, audioTracks, backgroundVolume, keepOriginalAudio }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/merge-video-audio", {
    body,
    workflowId: true,
    label: "apiErr.startMergeVideoAudio",
  })
}

/**
 * Replace Audio (Nodaro Cloud): starts the run a private plugin serves at
 * `POST /v1/replace-audio` and answers its job (`202 { jobId }`). The body is
 * the shared one (`replaceAudioNodeBody`, @nodaro/render-rules) plus the run's
 * workflow fields. Not `apiJson`, which keeps no HTTP status: a deployment
 * without the plugin answers Fastify's own 404 (no `error.code`), said here as
 * "runs on Nodaro Cloud" rather than a bare failure. Every other refusal is
 * the route's own (`error.message`, through `throwApiError`, which also keeps
 * its code — an over-long or over-large video reads as a warning).
 */
export async function replaceAudio(body: ReplaceAudioBody): Promise<{ jobId: string }> {
  const payload = JSON.stringify(withWorkflowId({ ...body }))
  const res = await fetch(`${API_BASE_URL}/v1/replace-audio`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: payload,
  })
  if (!res.ok) {
    const err: unknown = await res.json().catch(() => null)
    const errJson = err && typeof err === "object" && !Array.isArray(err) ? (err as Record<string, unknown>) : null
    const errObj = errJson?.error && typeof errJson.error === "object" ? (errJson.error as Record<string, unknown>) : undefined
    if (res.status === 404 && typeof errObj?.code !== "string") throw new Error(tx("apiErr.replaceAudioNotServed"))
    throwApiError(errJson, "apiErr.startReplaceAudio")
  }
  try {
    return (await res.json()) as { jobId: string }
  } catch {
    throw new Error(tx("apiErr.unexpectedResponse", { context: tx("apiErr.startReplaceAudio") }))
  }
}

export async function trimAudioApi(videoUrl: string, audioFormat?: string, userId?: string, startTime?: number, endTime?: number): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, audioFormat, startTime, endTime }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/trim-audio", {
    body,
    workflowId: true,
    label: "apiErr.startTrimAudio",
  })
}

export async function splitMediaApi(opts: { videoUrl?: string; audioUrl?: string; mode?: "shots"; chunkDuration?: number; minPartDuration?: number; audioFormat?: string; userId?: string }): Promise<{ jobId: string }> {
  const { userId, ...rest } = opts
  const body: Record<string, unknown> = { ...rest }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/split-media", {
    body,
    workflowId: true,
    label: "apiErr.startSplitMedia",
  })
}

export async function extractAudioApi(videoUrl: string, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/extract-audio", {
    body,
    workflowId: true,
    label: "apiErr.startExtractAudio",
  })
}

export async function silenceDetectApi(
  params: { audioUrl: string; thresholdDb?: number; minSilenceMs?: number; padMs?: number; allRangesMinMs?: number; userId?: string },
): Promise<{ jobId: string }> {
  const { audioUrl, thresholdDb, minSilenceMs, padMs, allRangesMinMs, userId } = params
  const body: Record<string, unknown> = { audioUrl }
  if (thresholdDb !== undefined) body.thresholdDb = thresholdDb
  if (minSilenceMs !== undefined) body.minSilenceMs = minSilenceMs
  if (padMs !== undefined) body.padMs = padMs
  if (allRangesMinMs !== undefined) body.allRangesMinMs = allRangesMinMs
  if (userId) body.userId = userId
  return apiJson("/v1/silence-detect", {
    body,
    workflowId: true,
    label: "apiErr.startSilenceDetect",
  })
}

/** POST /v1/audio-sync — measure 2–6 recordings' clock offsets against
 *  `reference` (default: the first source). Each source's `id` comes back as
 *  its offset's `sourceId`; on the canvas it is the upstream node id. */
export async function audioSyncApi(
  params: { sources: ReadonlyArray<{ id: string; url: string }>; reference?: string; userId?: string },
): Promise<{ jobId: string }> {
  const { sources, reference, userId } = params
  const body: Record<string, unknown> = { sources: sources.map((s) => ({ id: s.id, url: s.url })) }
  if (reference !== undefined) body.reference = reference
  if (userId) body.userId = userId
  return apiJson("/v1/audio-sync", {
    body,
    workflowId: true,
    label: "apiErr.startAudioSync",
  })
}

export async function trimVideoApi(
  videoUrl: string,
  startTime: number,
  endTime?: number,
  userId?: string,
  outputSilentVideo?: boolean,
  extras?: {
    /** Frame-based trim. When set, overrides startTime/endTime. */
    trimStartFrames?: number
    trimEndFrames?: number
    /** Seconds-mirror of trim*Frames. When set, overrides startTime/endTime. */
    trimStartSeconds?: number
    trimEndSeconds?: number
    /** Keep only the first/last N seconds (overrides start/end). */
    keepFirstSeconds?: number
    keepLastSeconds?: number
    /** Smart loop cut: worker picks the trailing frame closest to frame 0. */
    smartLoopCut?: boolean
    smartLoopCutLookback?: number
    /** Trim mode for credit estimator (worker dispatches based on which
     *  fields are set, not this). */
    trimMode?: "time" | "seconds" | "keep-first-seconds" | "keep-last-seconds" | "frames" | "smart-loop-cut"
    /** Upstream video duration (seconds) for credit estimator. */
    upstreamDuration?: number
    /** Lossless keyframe snap: stream-copy cut starting at the nearest keyframe back. */
    losslessKeyframe?: boolean
  },
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, startTime, endTime, outputSilentVideo }
  if (extras?.trimStartFrames != null) body.trimStartFrames = extras.trimStartFrames
  if (extras?.trimEndFrames != null) body.trimEndFrames = extras.trimEndFrames
  if (extras?.trimStartSeconds != null) body.trimStartSeconds = extras.trimStartSeconds
  if (extras?.trimEndSeconds != null) body.trimEndSeconds = extras.trimEndSeconds
  if (extras?.keepFirstSeconds != null) body.keepFirstSeconds = extras.keepFirstSeconds
  if (extras?.keepLastSeconds != null) body.keepLastSeconds = extras.keepLastSeconds
  if (extras?.smartLoopCut) body.smartLoopCut = true
  if (extras?.smartLoopCutLookback != null) body.smartLoopCutLookback = extras.smartLoopCutLookback
  if (extras?.losslessKeyframe) body.losslessKeyframe = true
  if (extras?.trimMode) body.trimMode = extras.trimMode
  if (extras?.upstreamDuration != null && extras.upstreamDuration > 0) {
    body.upstreamDuration = extras.upstreamDuration
  }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/trim-video", {
    body,
    workflowId: true,
    label: "apiErr.startTrimVideo",
  })
}

export async function extractFrameApi(
  videoUrl: string,
  mode: "first" | "last" | "timestamp" | "frame-index" | "frame-from-end" | "keyframe" = "first",
  timestamp?: number,
  userId?: string,
  extras?: {
    frameIndex?: number
    framesFromEnd?: number
  },
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, mode }
  if (timestamp !== undefined) body.timestamp = timestamp
  if (extras?.frameIndex != null) body.frameIndex = extras.frameIndex
  if (extras?.framesFromEnd != null) body.framesFromEnd = extras.framesFromEnd
  if (userId) body.userId = userId
  return apiJson("/v1/extract-frame", {
    body,
    workflowId: true,
    label: "apiErr.extractFrame",
  })
}

export async function transcodeVideoApi(videoUrl: string, codec?: string, crf?: number, resolution?: string, audioBitrate?: string, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, codec, crf, resolution, audioBitrate }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/transcode-video", {
    body,
    workflowId: true,
    label: "apiErr.startTranscodeVideo",
  })
}

export async function speedRampApi(
  videoUrl: string,
  speed: number,
  adjustAudio?: boolean,
  userId?: string,
  extras?: {
    reverse?: boolean
    audioMode?: "pitch-preserve" | "pitch-shift" | "drop"
    quality?: "fast" | "smooth"
    ramps?: ReadonlyArray<{ start: number; end: number; speed: number }>
  },
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, speed }
  if (adjustAudio !== undefined) body.adjustAudio = adjustAudio
  if (extras?.reverse !== undefined) body.reverse = extras.reverse
  if (extras?.audioMode !== undefined) body.audioMode = extras.audioMode
  if (extras?.quality !== undefined) body.quality = extras.quality
  if (extras?.ramps && extras.ramps.length > 0) body.ramps = extras.ramps
  if (userId) body.userId = userId
  return apiJson("/v1/speed-ramp", {
    body,
    workflowId: true,
    label: "apiErr.startSpeedRamp",
  })
}

export async function loopVideoApi(
  videoUrl: string,
  mode: "repeat" | "duration",
  repeatCount?: number,
  targetDuration?: number,
  userId?: string,
  extras?: {
    /** Smart-cut preprocess: trim source to its cleanest loop boundary
     *  before concatenating N copies. */
    smartLoopCutBeforeRepeat?: boolean
    smartLoopCutLookback?: number
    /** Upstream video duration (seconds) for credit estimator. */
    upstreamDuration?: number
  },
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, mode, repeatCount, targetDuration }
  if (extras?.smartLoopCutBeforeRepeat) body.smartLoopCutBeforeRepeat = true
  if (extras?.smartLoopCutLookback != null) body.smartLoopCutLookback = extras.smartLoopCutLookback
  if (extras?.upstreamDuration != null && extras.upstreamDuration > 0) {
    body.upstreamDuration = extras.upstreamDuration
  }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/loop-video", {
    body,
    workflowId: true,
    label: "apiErr.startLoopVideo",
  })
}

export async function fadeVideoApi(videoUrl: string, fadeIn: boolean, fadeInDuration: number, fadeOut: boolean, fadeOutDuration: number, color: "black" | "white", userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, fadeIn, fadeInDuration, fadeOut, fadeOutDuration, color }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/fade-video", {
    body,
    workflowId: true,
    label: "apiErr.startFadeVideo",
  })
}

/** Mask Composite — POST /v1/mask-composite. A foreground video over a
 *  background video through a mask video (white = foreground). Settings are the
 *  normalised `resolveMaskCompositeSettings` output (bounds in @nodaro/shared). */
export async function maskCompositeApi(params: {
  /** Required by the video fill; pixelate / blur / solid take none. */
  foregroundUrl?: string
  backgroundUrl: string
  maskUrl: string
  invertMask?: boolean
  feather?: number
  grow?: number
  opacity?: number
  fill?: MaskCompositeFill
  pixelSizePct?: number
  blurStrengthPct?: number
  backgroundFit?: MaskCompositeBackgroundFit
  audioSource?: MaskCompositeAudioSource
  userId?: string
}): Promise<{ jobId: string }> {
  const { userId, ...rest } = params
  const body: Record<string, unknown> = { ...rest }
  if (userId) body.userId = userId
  return apiJson("/v1/mask-composite", {
    body,
    workflowId: true,
    label: "apiErr.startMaskComposite",
  })
}

export async function stillToVideoApi(
  imageUrl: string,
  audioUrl: string,
  motion: string,
  intensity: number,
  resolution: string,
  aspectRatio: string,
  fps: number,
  fit: string,
  padColor: string,
  userId?: string,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { imageUrl, audioUrl, motion, intensity, resolution, aspectRatio, fps, fit, padColor }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/still-to-video", {
    body,
    workflowId: true,
    label: "apiErr.startStillToVideo",
  })
}

export async function slideshowApi(
  imageUrls: string[],
  audioUrl: string | undefined,
  perImageDuration: number,
  transition: string,
  transitionDuration: number,
  motion: string,
  intensity: number,
  resolution: string,
  aspectRatio: string,
  fps: number,
  fit: string,
  padColor: string,
  userId?: string,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { imageUrls, perImageDuration, transition, transitionDuration, motion, intensity, resolution, aspectRatio, fps, fit, padColor }
  if (audioUrl) {
    body.audioUrl = audioUrl
  }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/slideshow", {
    body,
    workflowId: true,
    label: "apiErr.startSlideshow",
  })
}

export async function resizeVideoApi(videoUrl: string, targetAspect: string, method: string, padColor?: string, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl, targetAspect, method, padColor }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/resize-video", {
    body,
    workflowId: true,
    label: "apiErr.startResizeVideo",
  })
}

export async function socialMediaFormatApi(
  mediaUrl: string,
  mediaType: "image" | "video",
  specKey: string,
  width: number,
  height: number,
  method: string,
  padColor?: string,
  userId?: string,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { mediaUrl, mediaType, specKey, width, height, method, padColor }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/social-media-format", {
    body,
    workflowId: true,
    label: "apiErr.startSocialMediaFormat",
  })
}

export async function adjustVolumeApi(inputUrl: string, inputType: "audio" | "video", volume?: number, normalize?: boolean, fadeIn?: number, fadeOut?: number, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { volume, normalize, fadeIn, fadeOut }
  if (inputType === "video") {
    body.videoUrl = inputUrl
  } else {
    body.audioUrl = inputUrl
  }
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/adjust-volume", {
    body,
    workflowId: true,
    label: "apiErr.startAdjustVolume",
  })
}

/** Pitch & Tempo — one media source; the run decides audio vs video from the file itself. */
export async function pitchTempoApi(params: {
  inputUrl: string
  inputType: "audio" | "video"
  semitones?: number
  tempo?: number
  preserveFormants?: boolean
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {
    [params.inputType === "video" ? "videoUrl" : "audioUrl"]: params.inputUrl,
  }
  if (params.semitones != null) body.semitones = params.semitones
  if (params.tempo != null) body.tempo = params.tempo
  if (params.preserveFormants != null) body.preserveFormants = params.preserveFormants
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/pitch-tempo", {
    body,
    workflowId: true,
    label: "apiErr.startPitchTempo",
  })
}

export async function audioFxApi(params: {
  audioUrl: string
  preset?: string
  mix?: number
  delayMs?: number
  decay?: number
  eqLow?: number
  eqHigh?: number
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { audioUrl: params.audioUrl }
  if (params.preset) body.preset = params.preset
  if (params.mix != null) body.mix = params.mix
  if (params.delayMs != null) body.delayMs = params.delayMs
  if (params.decay != null) body.decay = params.decay
  if (params.eqLow != null) body.eqLow = params.eqLow
  if (params.eqHigh != null) body.eqHigh = params.eqHigh
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/audio-fx", {
    body,
    workflowId: true,
    label: "apiErr.startAudioFX",
  })
}

export async function addCaptionsApi(videoUrl: string, text: string, style?: string, position?: string, fontSize?: number, color?: string, backgroundColor?: string, userId?: string, opts?: {
  autoTranscribe?: boolean; transcribeProvider?: string; transcript?: unknown; wordLevel?: boolean;
  // Caption look levers (see AddCaptionsData). The styling levers apply to EVERY
  // style; only highlightColor + animate are kinetic-only (see the strip below).
  look?: string; fontFamily?: string; fontWeight?: number; strokeColor?: string; strokeWidth?: number; highlightColor?: string; uppercase?: boolean; positionY?: number; animate?: boolean;
  maxWordsPerLine?: number;
  /** Timed segments built from a wired caption plan (styleCaptionPlan). When set the request
   *  is exactly { videoUrl, segments, userId } — no text, style or lever may ride along. */
  segments?: Record<string, unknown>[];
}): Promise<{ jobId: string }> {
  if (opts?.segments) {
    const planBody: Record<string, unknown> = { videoUrl, segments: opts.segments }
    if (userId) planBody.userId = userId
    return apiJson("/v1/add-captions", { body: planBody, workflowId: true, label: "apiErr.startAddCaptions" })
  }
  // text is OMITTED when empty — the route's schema is `min(1).optional()`,
  // so sending `text: ""` fails validation even though absent-text is the
  // normal auto-transcribe request (#759's second half: with the guard fixed,
  // the empty string still 400'd every run).
  const body: Record<string, unknown> = { videoUrl, ...(text ? { text } : {}), style, position, fontSize, color, backgroundColor }
  if (userId) {
    body.userId = userId
  }
  // Route schema uses snake_case (auto_transcribe / transcribe_provider). Sending
  // these lets a single-node Run auto-transcribe kinetic styles (factory presets
  // set autoTranscribe:true with no manual text) — matching workflow/DAG runs.
  if (opts?.autoTranscribe !== undefined) {
    body.auto_transcribe = opts.autoTranscribe
  }
  if (opts?.transcribeProvider) {
    body.transcribe_provider = opts.transcribeProvider
  }
  // A Transcript wired into the node's `transcript` handle (resolved by the
  // input-resolver) — the caption source for a single-node Run, matching DAG
  // runs. wordLevel picks word-level captions vs grouped lines.
  if (opts?.transcript !== undefined && opts.transcript !== null) {
    body.transcript = opts.transcript
  }
  if (opts?.wordLevel !== undefined) {
    body.wordLevel = opts.wordLevel
  }
  // Caption look levers. The STYLING levers (look/font/weight/stroke/uppercase/
  // positionY) apply to every style — a static `subtitle` carrying one now routes
  // to the Remotion renderer — so they're sent for every style. Only the members
  // of KINETIC_ONLY_CAPTION_LEVER_KEYS (highlightColor + animate) are dropped for
  // a static subtitle: it has no per-word cursor to colour and no motion to switch
  // off, and the route Zod REJECTS those two on the static style (a stale value —
  // e.g. left over from a node that was once kinetic — would otherwise 400 the run).
  if (opts) {
    const kinetic = isKineticCaptionStyle(style)
    const kineticOnly = new Set<string>(KINETIC_ONLY_CAPTION_LEVER_KEYS)
    const leverVals: Record<string, unknown> = {
      look: opts.look,
      fontFamily: opts.fontFamily,
      fontWeight: opts.fontWeight,
      strokeColor: opts.strokeColor,
      strokeWidth: opts.strokeWidth,
      highlightColor: opts.highlightColor,
      uppercase: opts.uppercase,
      positionY: opts.positionY,
      animate: opts.animate,
      // Line grouping is a STYLING lever, not a kinetic one — a subtitle keeps it
      // (it renders through the Remotion SubtitleOverlay, which groups lines).
      maxWordsPerLine: opts.maxWordsPerLine,
    }
    for (const k of Object.keys(leverVals)) {
      if (leverVals[k] !== undefined && (kinetic || !kineticOnly.has(k))) {
        body[k] = leverVals[k]
      }
    }
  }
  return apiJson("/v1/add-captions", {
    body,
    workflowId: true,
    label: "apiErr.startAddCaptions",
  })
}

export async function mixAudioApi(
  audioUrls: string[],
  trackVolumes?: number[],
  userId?: string,
  /** Duck every other track under track `under` (an index into `audioUrls`). */
  duck?: { under: number; amount?: number },
  /** `"voice"` ends the mix when the voice (the `duck.under` track) ends (needs `duck`); default: the longest track. */
  endAt?: "longest" | "voice",
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { audioUrls }
  if (trackVolumes?.length) {
    body.trackVolumes = trackVolumes
  }
  if (duck) {
    body.duck = duck
  }
  if (endAt === "voice") body.endAt = endAt
  if (userId) {
    body.userId = userId
  }
  return apiJson("/v1/mix-audio", {
    body,
    workflowId: true,
    label: "apiErr.startMixAudio",
  })
}

export async function combineAudioApi(params: {
  segments: Array<{ url: string; startTime?: number; endTime?: number }>
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { segments: params.segments }
  if (params.userId) {
    body.userId = params.userId
  }
  return apiJson("/v1/combine-audio", {
    body,
    workflowId: true,
    label: "apiErr.startCombineAudio",
  })
}

export function getImageProxyUrl(url: string): string {
  return `${API_BASE_URL}/v1/image-proxy?url=${encodeURIComponent(url)}`
}

/** Stream an external video (e.g. a Meta Ad Library creative) through our proxy — the CDN blocks direct cross-origin loads, and the proxy forwards Range requests so the player can seek. */
export function getVideoProxyUrl(url: string): string {
  return `${API_BASE_URL}/v1/image-proxy?url=${encodeURIComponent(url)}&media=video`
}

export async function uploadImage(file: File | Blob, userId?: string, filename?: string): Promise<{ url: string }> {
  const asFile = file instanceof File
    ? file
    : new File([file], filename ?? "crop.png", { type: file.type || "image/png" })
  const result = await uploadFile(asFile, userId)
  return { url: result.url }
}

/** The deployment withholds one-off voice clones (`node_not_available` on the consent route). */
export class VoiceCloneUnavailableError extends Error {}

/**
 * Record the session's user's consent to a one-off clone of the voice in these two recordings
 * (`POST /v1/voice-clone/consent`; decided 2026-11-13). The server signs the record for that user over
 * exactly these links; a workflow run accepts it only from them. Throws `VoiceCloneUnavailableError` where
 * the deployment withholds clones, and the route's refusal otherwise.
 */
export async function voiceCloneConsentApi(replica: { readonly sourceAudioUrl: string; readonly consentAudioUrl: string }): Promise<{ userId: string; signature: string }> {
  const authHeaders = await getAuthHeaders()
  const res = await fetch(`${API_BASE_URL}/v1/voice-clone/consent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders },
    body: JSON.stringify({ sourceAudioUrl: replica.sourceAudioUrl, consentAudioUrl: replica.consentAudioUrl }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    // `apiJson` keeps no error code; this one decides what the person is told.
    if (err?.error?.code === "node_not_available") throw new VoiceCloneUnavailableError(tx("audiocfg.cloneUnavailable"))
    throwApiError(err, "apiErr.voiceCloneConsent")
  }
  const json = (await res.json().catch(() => null)) as { userId?: unknown; signature?: unknown } | null
  if (!json || typeof json.userId !== "string" || typeof json.signature !== "string") throw new Error(tx("apiErr.voiceCloneConsent"))
  return { userId: json.userId, signature: json.signature }
}

export async function uploadAudio(file: File, userId?: string): Promise<{ url: string }> {
  const result = await uploadFile(file, userId)
  return { url: result.url }
}

export interface UploadResult {
  readonly url: string
  readonly thumbnailUrl: string | null
  readonly assetId: string | null
  readonly category: "image" | "video" | "audio" | "data" | "document"
  readonly filename: string
  readonly mimeType: string
  readonly sizeBytes: number
  readonly metadata: {
    readonly width?: number
    readonly height?: number
    readonly format?: string
    readonly durationSeconds?: number
    readonly codec?: string
    readonly sampleRate?: number
  } | null
  readonly r2Key: string
  /** An image: the stored file's own pixel size, tied to `url` (the server's measurement of the stored bytes). */
  readonly storedImage?: import("@nodaro/shared/workflow").StoredImageSize
}

/** How long the editor keeps the server's upload limits: the server's own `Cache-Control` (5 minutes). */
const UPLOAD_LIMITS_FRESH_MS = 5 * 60_000
/** How long an upload waits for the limits before it is sent unchecked. */
const UPLOAD_LIMITS_WAIT_MS = 4_000
/**
 * How long a failed or hung limits request is remembered: meanwhile uploads
 * go unchecked at once instead of each waiting out the request again.
 */
export const UPLOAD_LIMITS_FAILURE_MEMORY_MS = 30_000

async function fetchUploadLimits(): Promise<UploadLimits> {
  const res = await fetch(`${API_BASE_URL}/v1/uploads/limits`, {
    headers: await getAuthHeaders(),
    signal: AbortSignal.timeout(UPLOAD_LIMITS_WAIT_MS),
  })
  if (!res.ok) throw new Error(`upload limits: HTTP ${res.status}`)
  const limits = parseUploadLimits(await res.json())
  if (!limits) throw new Error("upload limits: unexpected answer")
  return limits
}

/**
 * The server's upload limits (`GET /v1/uploads/limits`), kept for a few
 * minutes and asked once however many uploads start together. Null when they
 * cannot be read (an older server, a failed or hung request): the upload is
 * then sent and the server decides. A failure is remembered for
 * {@link UPLOAD_LIMITS_FAILURE_MEMORY_MS}, then asked again.
 */
export async function getUploadLimits(): Promise<UploadLimits | null> {
  // Loaded when first asked: this module is imported almost everywhere, the
  // query client only by what uses it.
  const queryClient = await import("@/lib/query-client").then((m) => m.queryClient).catch(() => null)
  if (!queryClient) return null
  const failedAt = queryClient.getQueryData<number>(queryKeys.uploads.limitsFailedAt())
  if (failedAt !== undefined && Date.now() - failedAt < UPLOAD_LIMITS_FAILURE_MEMORY_MS) return null
  try {
    return await queryClient.fetchQuery({
      queryKey: queryKeys.uploads.limits(),
      queryFn: fetchUploadLimits,
      staleTime: UPLOAD_LIMITS_FRESH_MS,
      retry: false,
    })
  } catch {
    queryClient.setQueryData(queryKeys.uploads.limitsFailedAt(), Date.now())
    return null
  }
}

export interface UploadOptions {
  /** The bytes are the picked file after editing in the browser (cropped, converted): said so if refused. */
  readonly edited?: boolean
  /**
   * The file's bytes sent so far, and its size, as a large upload goes up
   * (never goes down). A file sent in one request reports nothing.
   */
  readonly onProgress?: (loaded: number, total: number) => void
  /** Cancels the upload: `uploadFile` rejects with the signal's reason. */
  readonly signal?: AbortSignal
}

export type UploadPlan =
  | {
      readonly route: "direct"
      /** Whether the file was checked against known limits (false: sent unchecked, the server decides). */
      readonly checked: boolean
    }
  /** Through the large-upload lane: only when the deployment turned automatic lane use on (`uploadRouteOf`). */
  | { readonly route: "lane"; readonly directTakes: boolean; readonly kind: UploadKind; readonly directLimitBytes: number }
  | { readonly route: "refused"; readonly error: UploadTooLargeError }

/**
 * How `uploadFile` sends `file`, decided before a byte of it is sent: in one
 * request, through the large-upload lane (a video or audio file over the
 * deployment's threshold, only when it turned automatic lane use on), or not
 * at all when it is larger than it could go up by. The one place the route is
 * chosen; the rule is `uploadRouteOf`'s.
 */
export async function planUpload(file: File, options: UploadOptions = {}): Promise<UploadPlan> {
  const limits = await getUploadLimits()
  const route = uploadRouteOf(file, limits)
  if (route.route === "direct") return { route: "direct", checked: limits !== null }
  if (route.route === "lane") return { route: "lane", directTakes: route.directTakes, kind: route.kind, directLimitBytes: route.directLimitBytes }
  return {
    route: "refused",
    error: new UploadTooLargeError({ fileName: file.name, sizeBytes: route.sizeBytes, limitBytes: route.limitBytes, kind: route.kind, edited: options.edited }),
  }
}

/**
 * What to tell the person about a failed upload when the caller would
 * otherwise show its own fixed sentence: the sentence of a refusal already
 * worded for the person (a file too large, a full storage, one that never
 * reached the server, the server's own refusal). Undefined for anything else.
 */
export function uploadRefusalText(err: unknown): string | undefined {
  return err instanceof UploadTooLargeError ||
    err instanceof StorageExceededError ||
    err instanceof UploadLaneError ||
    err instanceof UploadNotSentError ||
    err instanceof UploadRefusedError
    ? err.message
    : undefined
}

/** Failures already written to the console: one failure is worded several times (its status, then its caller's message). */
const warnedUploadFailures = new WeakSet<object>()

/**
 * A failed upload's message for a place that shows no error of its own: a
 * worded refusal's sentence, else "{name} could not be uploaded." (or without
 * a name). Any other error's text is technical (a canvas or a processing step
 * that failed on the way) and goes to the console, not the screen.
 */
export function uploadFailureText(err: unknown, fileName?: string): string {
  const refusal = uploadRefusalText(err)
  if (refusal !== undefined) return refusal
  if (typeof err !== "object" || err === null || !warnedUploadFailures.has(err)) {
    if (typeof err === "object" && err !== null) warnedUploadFailures.add(err)
    console.warn("[upload] failed:", err)
  }
  return fileName ? tx("apiErr.uploadFailedNamed", { name: fileName }) : tx("apiErr.uploadFailedUnnamed")
}

export async function uploadFile(
  file: File,
  // The server stores the file for the signed-in account (its sign-in token); kept for the callers that pass it.
  _userId?: string,
  options: UploadOptions = {},
): Promise<UploadResult> {
  const plan = await planUpload(file, options)
  if (plan.route === "refused") throw plan.error
  return sendFile(file, options, plan)
}

/** Lane failures that trying again soon can change: the connection, or the lane busy for a moment. */
const RETRYABLE_LANE_REASONS: ReadonlySet<UploadLaneError["reason"]> = new Set<UploadLaneError["reason"]>(["interrupted", "interruptedRetry", "busy", "inProgress"])

/**
 * Whether trying an upload again can change its failure, so it is offered a
 * Retry: no answer came back, the upload was interrupted, or the server was
 * busy or failed (408, 429, 5xx). A refusal the server worded about the file
 * or the request (a type it does not take, a policy, sign-in or access), a
 * file too large and a full storage are final: told at once, as before.
 */
export function isRetryableUploadFailure(err: unknown): boolean {
  if (err instanceof UploadNotSentError) return true
  if (err instanceof UploadLaneError) return RETRYABLE_LANE_REASONS.has(err.reason)
  if (err instanceof UploadRefusedError) return err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500
  return false
}

/** Whether trying an upload again cannot change its failure (see {@link isRetryableUploadFailure}). */
export function isFinalUploadFailure(err: unknown): boolean {
  return !isRetryableUploadFailure(err)
}

/** Whether a later pick of the same file continues the failed upload where it stopped (a large one). */
export function isResumableUploadFailure(err: unknown): boolean {
  return err instanceof UploadLaneError && err.reason === "interrupted"
}

/**
 * A file `planUpload` let through, sent by the SDK's own upload code
 * (`lib/sdk-upload.ts`, loaded on demand) in this workspace, on the route the
 * plan chose: its bytes counted as they go up, with a retry key kept in the
 * tab's `sessionStorage` (a retry never stores the file twice; a large upload
 * continues where it stopped). Its failures become the editor's own errors,
 * worded for the person; the SDK's (which carry the retry key) never leave
 * here.
 */
async function sendFile(file: File, options: UploadOptions, plan: Exclude<UploadPlan, { route: "refused" }>): Promise<UploadResult> {
  // The upload code is loaded on demand: failing to load it (a dropped connection, a new release) is an
  // interruption trying again can change, worded as one, never a refusal.
  let sdk: typeof import("@/lib/sdk-upload")
  try {
    sdk = await import("@/lib/sdk-upload")
  } catch {
    throw new UploadLaneError("interruptedRetry", file.name)
  }
  const { uploadWithSdk, SdkUploadFailed } = sdk
  try {
    const result = await uploadWithSdk(file, {
      client: NODARO_CLIENT_OPTIONS,
      workspaceId: getActiveWorkspaceId(),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      plan:
        plan.route === "lane"
          ? { route: "lane", directTakes: plan.directTakes, kind: plan.kind, directLimitBytes: plan.directLimitBytes }
          : // No answer at all, for a large file sent unchecked: it may have met a size cap on the way.
            { route: "direct", mayBeTooLarge: !plan.checked && file.size > MAY_BE_TOO_LARGE_UNCHECKED_BYTES },
    })
    // The stored file's size, as the server answered it: kept for this session's estimates (lib/stored-image-sizes.ts).
    noteStoredImages((result as UploadResult).storedImage)
    return result as UploadResult
  } catch (err) {
    if (!(err instanceof SdkUploadFailed)) throw err
    const failure = err.failure
    switch (failure.kind) {
      case "tooLarge":
        throw new UploadTooLargeError({ fileName: file.name, sizeBytes: file.size, limitBytes: failure.limitBytes, kind: failure.uploadKind, edited: options.edited })
      case "storageFull":
        throw new StorageExceededError(
          refusalMessage(failure.serverMessage, "apiErr.storageLimitExceeded"),
          failure.usedBytes,
          failure.quotaBytes,
          failure.remainingBytes,
          failure.tier,
        )
      case "lane":
        throw new UploadLaneError(failure.reason, file.name)
      case "notSent":
        throw new UploadNotSentError(file.name, { mayBeTooLarge: failure.mayBeTooLarge })
      case "refused":
        throw new UploadRefusedError(apiErrorMessage({ code: failure.code, serverMessage: failure.serverMessage, fallbackKey: "pipe.uploadFailed" }), failure.status)
    }
  }
}

// ---------- Media Editor ----------

export interface MediaProcessParams {
  sourceUrl: string
  type: "video" | "audio"
  crop?: { x: number; y: number; width: number; height: number }
  trim?: { startTime: number; endTime: number }
  format?: string
}

export interface MediaProcessResult {
  url: string
  thumbnailUrl: string | null
  assetId: string | null
  metadata: Record<string, unknown>
  sizeBytes: number
  mimeType: string
}

export async function processMedia(params: MediaProcessParams, signal?: AbortSignal): Promise<MediaProcessResult> {
  const authHeaders = await getAuthHeaders()
  const res = await fetch(`${API_BASE_URL}/v1/media/process`, {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify(params),
    ...(signal ? { signal } : {}),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throw new Error(err?.error?.message ?? "Media processing failed")
  }
  const json = await res.json()
  return json.data
}

export interface MediaImportOptions {
  /** The content rights confirmation this import is made under (`nodaroClient.contentRights.confirm`, for this link). */
  readonly confirmationId?: string
}

/** A link copied into the person's storage by `POST /v1/media/import-url`. */
export interface ImportedMedia {
  readonly url: string
  readonly thumbnailUrl: string | null
  readonly assetId: string | null
  readonly mimeType: string
  readonly sizeBytes: number
  readonly filename: string
  readonly width: number
  readonly height: number
}

/**
 * A refusal of `POST /v1/media/import-url`: its status and the platform's
 * code, never the server's text (which can quote the remote host's own
 * error). A `403` is the import gate's: the site's policy, the account's
 * measures, or a confirmation it did not accept.
 */
export class MediaImportError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`media import refused: ${status} ${code}`)
    this.name = "MediaImportError"
  }
}

/**
 * Copy the picture at a link into the person's storage (`POST
 * /v1/media/import-url`), so it can be read and cropped like an upload. An
 * import of the link, so it carries the content rights confirmation made for
 * it (`options.confirmationId`). A refusal throws `MediaImportError`; a
 * network failure throws as it is.
 */
export async function importMediaUrl(url: string, options: MediaImportOptions = {}): Promise<ImportedMedia> {
  const authHeaders = await getAuthHeaders()
  const res = await fetch(`${API_BASE_URL}/v1/media/import-url`, {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ url, ...(options.confirmationId ? { confirmationId: options.confirmationId } : {}) }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throw new MediaImportError(res.status, err?.error?.code ?? "unknown")
  }
  const json = await res.json()
  return json.data
}

/** How long a discard may take before it is given up (it is best effort). */
export const DISCARD_TIMEOUT_MS = 5000

/**
 * Throw away a file this app just made and no longer needs (`POST
 * /v1/media/discard`): an imported link's copy, right after it is read back
 * into the browser for the editor. Best effort: the platform refuses a file
 * that is still in use, a request still unanswered after
 * {@link DISCARD_TIMEOUT_MS} is abandoned, and any failure is ignored, so a
 * discard never holds up what follows.
 */
export async function discardMedia(url: string): Promise<void> {
  try {
    const authHeaders = await getAuthHeaders()
    await fetch(`${API_BASE_URL}/v1/media/discard`, {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(DISCARD_TIMEOUT_MS),
    })
  } catch {
    // best effort
  }
}

export interface DownloadAudioOptions {
  /** The content rights confirmation this import is made under (`nodaroClient.contentRights.confirm`, for this link). */
  readonly confirmationId?: string
}

/** The sound of a video link, stored (`POST /v1/youtube-audio`). An import of the link, so it carries a confirmation like the video download. */
export async function downloadYouTubeAudio(url: string, options: DownloadAudioOptions = {}): Promise<{ url: string; thumbnailUrl: string | null }> {
  return apiJson("/v1/youtube-audio", {
    body: { url, ...(options.confirmationId !== undefined ? { confirmationId: options.confirmationId } : {}) },
    label: "apiErr.extractAudioFromVideo",
  })
}

/** A sub-span of the source, in seconds (both or neither, 0 <= start < end). The
 *  server pads it ±3s and cuts on keyframes, so the file may run a little wider. */
export interface VideoDownloadSection {
  readonly startSec: number
  readonly endSec: number
}

export interface StartVideoDownloadOptions {
  /** Quality cap, "up to N rows". YouTube only — other hosts have no ladder. */
  readonly maxHeight?: number
  readonly section?: VideoDownloadSection
  /** `true` = cut the part exactly, with no ±3s pad. For a caller that does not
   *  trim the result itself; absent keeps the padded fetch. Needs `section`. */
  readonly exactSection?: boolean
  /** `false` = accept a download with no sound. Absent keeps the server's default
   *  (a silent result fails, and is retried through the proxy pool first). */
  readonly requireAudio?: boolean
  /** The content rights confirmation this import is made under
   *  (`nodaroClient.contentRights.confirm`); the server requires one once
   *  `content_rights_required` is on. */
  readonly confirmationId?: string
}

/**
 * Start a server-side download of a social video link (or a direct video file).
 * Answers at once with a `downloadId`; follow it with `followVideoDownload`
 * (`video-download-stream.ts`). Every option rides along only when present.
 */
export async function startVideoDownload(
  url: string,
  options: StartVideoDownloadOptions = {},
): Promise<{ downloadId: string }> {
  const { maxHeight, section, exactSection, requireAudio, confirmationId } = options
  return apiJson("/v1/download-video", {
    body: {
      url,
      ...(maxHeight !== undefined ? { maxHeight } : {}),
      ...(section ? { sectionStartSec: section.startSec, sectionEndSec: section.endSec } : {}),
      ...(section && exactSection !== undefined ? { exactSection } : {}),
      ...(requireAudio !== undefined ? { requireAudio } : {}),
      ...(confirmationId !== undefined ? { confirmationId } : {}),
    },
    label: "apiErr.startDownloadTheVideoMayBePrivate",
  })
}

/** What a pre-download probe knows about a link. Every field may be unknown. */
export interface VideoLinkMetadata {
  readonly durationSec: number | null
  readonly title: string | null
  readonly isLive: boolean
}

const UNKNOWN_VIDEO_METADATA: VideoLinkMetadata = { durationSec: null, title: null, isLive: false }

/**
 * Probe a link's length / title / live-ness BEFORE downloading it
 * (`POST /v1/video-metadata`, YouTube only — other hosts answer all-unknown).
 * NEVER throws: a failed, slow or malformed probe resolves to "unknown", so it
 * can only ever DEGRADE what happens next, never block an import.
 */
export async function fetchVideoMetadata(url: string): Promise<VideoLinkMetadata> {
  try {
    const raw = await apiJson<unknown>("/v1/video-metadata", { body: { url }, label: "apiErr.readVideoInfo" })
    if (typeof raw !== "object" || raw === null) return UNKNOWN_VIDEO_METADATA
    const obj = raw as Record<string, unknown>
    return {
      durationSec: typeof obj.durationSec === "number" && Number.isFinite(obj.durationSec) ? obj.durationSec : null,
      title: typeof obj.title === "string" && obj.title.trim() !== "" ? obj.title : null,
      isLive: obj.isLive === true,
    }
  } catch {
    return UNKNOWN_VIDEO_METADATA
  }
}

export async function textToAudioApi(prompt: string, provider?: string, duration?: number, userId?: string, options?: { loop?: boolean; promptInfluence?: number }): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { prompt }
  if (provider) body.provider = provider
  if (duration !== undefined) body.duration = duration
  if (userId) body.userId = userId
  if (options?.loop != null) body.loop = options.loop
  if (options?.promptInfluence != null) body.promptInfluence = options.promptInfluence
  return apiJson("/v1/text-to-audio", {
    body,
    workflowId: true,
    label: "apiErr.startAudioGeneration",
  })
}

export async function audioIsolationApi(audioUrl: string, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { audioUrl }
  if (userId) body.userId = userId
  return apiJson("/v1/audio-isolation", {
    body,
    workflowId: true,
    label: "apiErr.startAudioIsolation",
  })
}

/** One speaker's direction on a dialogue model that takes it per speaker (Gemini 3.1 / 2.5), keyed by its voice. */
export interface DialogueSpeakerDirectionWire {
  voice: string
  styleDirection?: string
  pace?: string
  accent?: string
  audioProfile?: string
  /** This speaker in a person's own voice, cloned for the request (Gemini 3.8 Flash); `voice` is the label its lines use. */
  replica?: TtsReplica & { readonly consent?: true }
}

/** The dialogue options a model with a direction of its own takes (Gemini, decided 2026-11-12). Each is sent only when given. */
export interface TextToDialogueExtras {
  /** Each speaker's style, pace, accent and audio profile (3.1 / 2.5). */
  speakers?: DialogueSpeakerDirectionWire[]
  /** Filler words between the two speakers (3.8). */
  fillerWords?: boolean
  /** The file to deliver, one the model offers (`dialogueOutputFormats`; decided 2026-11-13). None = MP3 128 kbps. */
  outputFormat?: TtsOutputFormat
}

export async function textToDialogueApi(
  /** Each line; `styleDirection` is the line's style on a model whose lines take one (Gemini 3.8). */
  dialogue: Array<{ text: string; voice: string; styleDirection?: string }>,
  userId?: string,
  stability?: number,
  languageCode?: string,
  seed?: number,
  applyTextNormalization?: "auto" | "on" | "off",
  /** The dialogue model (`DIALOGUE_PROVIDERS`); omitted = the route's default (v3 dialogue). */
  provider?: string,
  /** 0–1; the funnel sends it only to a model that honours similarity (v4 dialogue). */
  similarityBoost?: number,
  extras?: TextToDialogueExtras,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { dialogue }
  if (provider) body.provider = provider
  if (userId) body.userId = userId
  if (stability != null) body.stability = stability
  if (similarityBoost != null) body.similarityBoost = similarityBoost
  if (languageCode) body.languageCode = languageCode
  if (seed != null) body.seed = seed
  if (applyTextNormalization) body.applyTextNormalization = applyTextNormalization
  if (extras?.speakers && extras.speakers.length > 0) body.speakers = extras.speakers
  if (extras?.fillerWords !== undefined) body.fillerWords = extras.fillerWords
  if (extras?.outputFormat !== undefined) body.outputFormat = extras.outputFormat
  return apiJson("/v1/text-to-dialogue", {
    body,
    workflowId: true,
    label: "apiErr.startDialogueGeneration",
  })
}

export async function voiceChangerApi(audioUrl: string | undefined, voiceId: string, userId?: string, stability?: number, similarityBoost?: number, style?: number, removeBackgroundNoise?: boolean, videoUrl?: string, model?: string): Promise<{ jobId: string }> {
  // Audio mode (audioUrl) or video mode (videoUrl → revoiced video + audio).
  // Video wins server-side when both are sent; the caller only sends one.
  const body: Record<string, unknown> = { voiceId }
  if (audioUrl) body.audioUrl = audioUrl
  if (videoUrl) body.videoUrl = videoUrl
  if (model) body.model = model
  if (userId) body.userId = userId
  if (stability != null) body.stability = stability
  if (similarityBoost != null) body.similarityBoost = similarityBoost
  if (style != null) body.style = style
  if (removeBackgroundNoise != null) body.removeBackgroundNoise = removeBackgroundNoise
  return apiJson("/v1/voice-changer", {
    body,
    workflowId: true,
    label: "apiErr.startVoiceChanger",
  })
}

export async function voiceChangerProApi(
  audioUrl: string | undefined,
  // A null entry means "keep this speaker's original voice" (cloud-plugins
  // orderedVoices keep-slot contract) — forwarded positionally as-is.
  orderedVoices: Array<{
    voiceId: string
    /** "sts" (default recast) | "v3" | "v4" (Re-speak — regenerate from the
     *  transcript; v3 takes stability 0/0.5/1 only, v4 any 0–1 plus
     *  similarityBoost). */
    engine?: "sts" | "v3" | "v4"
    stability?: number
    similarityBoost?: number
    style?: number
    useSpeakerBoost?: boolean
    volumeMode?: "match" | "normalize" | "manual"
    volume?: number
    seed?: number
  } | null>,
  userId?: string,
  model?: string,
  preserveBackground?: boolean,
  removeBackgroundNoise?: boolean,
  videoUrl?: string,
  separationQuality?: "fast" | "best",
  voiceFx?: { preset: string; wetDryMix?: number; delayMs?: number; decay?: number },
  musicVolumeMode?: "match" | "normalize" | "manual",
  musicVolume?: number,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { orderedVoices }
  if (audioUrl) body.audioUrl = audioUrl
  if (videoUrl) body.videoUrl = videoUrl
  if (model) body.model = model
  if (userId) body.userId = userId
  if (preserveBackground != null) body.preserveBackground = preserveBackground
  if (removeBackgroundNoise != null) body.removeBackgroundNoise = removeBackgroundNoise
  if (separationQuality != null) body.separationQuality = separationQuality
  if (voiceFx != null) body.voiceFx = voiceFx
  if (musicVolumeMode != null) body.musicVolumeMode = musicVolumeMode
  if (musicVolume != null) body.musicVolume = musicVolume
  return apiJson("/v1/voice-changer-pro", {
    body,
    workflowId: true,
    label: "apiErr.startVoiceRecast",
  })
}

export interface DubbingApiOptions {
  disableVoiceCloning?: boolean
  dropBackgroundAudio?: boolean
  startTime?: number
  endTime?: number
  highestResolution?: boolean
  useProfanityFilter?: boolean
  targetAccent?: string
  watermark?: boolean
  /** The content rights confirmation for `source.sourceUrl` (the dubbing service fetches that link). */
  confirmationId?: string
  /** Omitted: ElevenLabs. Seed Audio 1.5 dubs a video only and takes its own output format. */
  provider?: DubbingProvider
  outputFormat?: SeedAudioOutputFormat
}

/** Exactly one of source.audioUrl / source.videoUrl / source.sourceUrl. */
export async function dubbingApi(
  source: { audioUrl?: string; videoUrl?: string; sourceUrl?: string },
  targetLanguage: string,
  userId?: string,
  sourceLanguage?: string,
  numSpeakers?: number,
  options?: DubbingApiOptions,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { targetLanguage }
  if (source.audioUrl) body.audioUrl = source.audioUrl
  if (source.videoUrl) body.videoUrl = source.videoUrl
  if (source.sourceUrl) body.sourceUrl = source.sourceUrl
  if (userId) body.userId = userId
  if (sourceLanguage) body.sourceLanguage = sourceLanguage
  if (numSpeakers != null) body.numSpeakers = numSpeakers
  if (options?.disableVoiceCloning != null) body.disableVoiceCloning = options.disableVoiceCloning
  if (options?.dropBackgroundAudio != null) body.dropBackgroundAudio = options.dropBackgroundAudio
  if (options?.startTime != null) body.startTime = options.startTime
  if (options?.endTime != null) body.endTime = options.endTime
  if (options?.highestResolution != null) body.highestResolution = options.highestResolution
  if (options?.useProfanityFilter != null) body.useProfanityFilter = options.useProfanityFilter
  if (options?.targetAccent) body.targetAccent = options.targetAccent
  if (options?.watermark != null) body.watermark = options.watermark
  if (source.sourceUrl && options?.confirmationId) body.confirmationId = options.confirmationId
  if (options?.provider === "seed-audio-1-5-dubbing") {
    // Seed Audio 1.5 takes the video, the language and the format, nothing else.
    const seed: Record<string, unknown> = { provider: options.provider, videoUrl: source.videoUrl, targetLanguage }
    if (options.outputFormat) seed.outputFormat = options.outputFormat
    if (userId) seed.userId = userId
    return apiJson("/v1/dubbing", { body: seed, workflowId: true, label: "apiErr.startDubbing" })
  }
  return apiJson("/v1/dubbing", {
    body,
    workflowId: true,
    label: "apiErr.startDubbing",
  })
}

export async function voiceRemixApi(text: string, voiceDescription: string, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { text, voiceDescription }
  if (userId) body.userId = userId
  return apiJson("/v1/voice-remix", {
    body,
    workflowId: true,
    label: "apiErr.startVoiceRemix",
  })
}

export async function voiceDesignApi(
  text: string,
  voiceDescription: string,
  options?: {
    model?: string
    loudness?: number
    guidanceScale?: number
    seed?: number
    quality?: number
    shouldEnhance?: boolean
  },
  userId?: string,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { text, voiceDescription, ...options }
  if (userId) body.userId = userId
  return apiJson("/v1/voice-design", {
    body,
    workflowId: true,
    label: "apiErr.startVoiceDesign",
  })
}

export async function forcedAlignmentApi(audioUrl: string, transcript: string, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { audioUrl, transcript }
  if (userId) body.userId = userId
  return apiJson("/v1/forced-alignment", {
    body,
    workflowId: true,
    label: "apiErr.startForcedAlignment",
  })
}

export async function startVideoAnalysis(params: {
  videoUrl?: string
  youtubeUrl?: string
  llmModel?: string
  selectionMode?: "choose" | "combine"
  variations?: boolean
  translateSpeechToEnglish?: boolean
  translateOnScreenTextToEnglish?: boolean
  analysisFocus?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {}
  if (params.videoUrl) body.videoUrl = params.videoUrl
  if (params.youtubeUrl) body.youtubeUrl = params.youtubeUrl
  if (params.llmModel) body.llmModel = params.llmModel
  // best-of-N strategy — omitted (or any non-"combine" value upstream) means the
  // worker's default "choose". Without this line the panel's Combine selection
  // saved to node data but never reached a single-node Run (the combine
  // no-op bug: output always == the judge's raw winner).
  if (params.selectionMode) body.selectionMode = params.selectionMode
  // Cast-variations opt-in — only sent when ON (omitted = the plugin's
  // pre-variations shape), matching the translate levers' idiom below.
  if (params.variations) body.variations = true
  // Only sent when ON, per lever. Omitted means the plugin's default (keep the
  // footage's language), so a node with both off produces the exact request body
  // it did before the feature existed.
  if (params.translateSpeechToEnglish) body.translateSpeechToEnglish = true
  if (params.translateOnScreenTextToEnglish) body.translateOnScreenTextToEnglish = true
  if (params.analysisFocus) body.analysisFocus = params.analysisFocus
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/video-analysis", {
    body,
    workflowId: true,
    label: "apiErr.startVideoAnalysis",
  })
}

/**
 * Content Recipe (cloud) — one post's material in (a Video Analysis result, a
 * scraped post, a caption or transcript), a queued recipe job out. Poll the
 * job; its output_data is { json: recipe, text, model, warnings? }.
 */
export async function startContentRecipe(params: {
  source: string
  sourceUrl?: string
  focus?: string
  llmModel?: string
  reasoningEffort?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { source: params.source }
  if (params.sourceUrl) body.sourceUrl = params.sourceUrl
  if (params.focus) body.focus = params.focus
  if (params.llmModel) body.llmModel = params.llmModel
  if (params.reasoningEffort) body.reasoningEffort = params.reasoningEffort
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/content-recipe", {
    body,
    workflowId: true,
    label: "apiErr.startContentRecipe",
  })
}

/**
 * Content Ideas (cloud) — recipes + a brand profile in, a queued ideas job
 * out. Poll the job; its output_data is { json: ideas, text, listResults:
 * one brief per idea, model, warnings? }.
 */
export async function startContentIdeas(params: {
  recipes: string[]
  brand?: string
  count?: number
  language?: string
  llmModel?: string
  reasoningEffort?: string
  /** False turns off leaning on the user's own brand's results (on by default). */
  useBrandLessons?: boolean
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { recipes: params.recipes }
  if (params.useBrandLessons === false) body.useBrandLessons = false
  if (params.brand) body.brand = params.brand
  if (params.count !== undefined) body.count = params.count
  if (params.language) body.language = params.language
  if (params.llmModel) body.llmModel = params.llmModel
  if (params.reasoningEffort) body.reasoningEffort = params.reasoningEffort
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/content-ideas", {
    body,
    workflowId: true,
    label: "apiErr.startContentIdeas",
  })
}

/**
 * AI Audit (`video-audit`) — re-watches a clip against a finished analysis and
 * returns the corrected analysis plus a disclosure report.
 *
 * `analysis` is the CREDIT-FAMILY lever, not a convenience: sending it prices
 * the run under `video-audit:<bucket>s`; OMITTING it (never `null` — the route
 * rejects a literal null so a client can't buy the pricier family by accident)
 * makes the node run its own fast analysis first, under `video-audit:auto:*`.
 * The payload is passed through verbatim; the plugin validates it against the
 * canonical analysis schema before spending anything.
 */
export async function runVideoAudit(params: {
  videoUrl: string
  analysis?: unknown
  /** Container hint for the watcher's video block; defaults to video/mp4. */
  mimeType?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl: params.videoUrl }
  // Strict `!== undefined`: the route's own family switch keys off presence, so
  // the wire shape must mean exactly what the caller meant.
  if (params.analysis !== undefined) body.analysis = params.analysis
  if (params.mimeType) body.mimeType = params.mimeType
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/video-audit", {
    body,
    workflowId: true,
    label: "apiErr.startAIAudit",
  })
}

/** Pre-flight duration/title probe for a YouTube URL — no credits, no job row.
 *  The editor uses the returned duration to bucket the pre-run credit estimate
 *  and to surface an early "video too long / unavailable" error. */
export async function probeVideoAnalysis(params: { youtubeUrl: string }): Promise<{ durationSec: number; title: string | null }> {
  return apiJson("/v1/video-analysis/probe", {
    body: { youtubeUrl: params.youtubeUrl },
    label: "apiErr.readVideoDetails",
  })
}

export async function sendWebhookOutput(data: { url: string; payload: Record<string, unknown>; credentialId?: string }): Promise<{ jobId: string; success: boolean; statusCode: number; responseBody: string }> {
  return apiJson("/v1/webhook-output/send", {
    body: data,
    workflowId: true,
    label: "apiErr.sendWebhookOutput",
  })
}

export async function webScrape(params: {
  actor: import("@nodaro/shared/social").ScraperActorId
  url?: string
  mode?: "page" | "site"
  query?: string
  maxResults?: number
  countryCode?: string
  target?: string
  resultsLimit?: number
  workflowId?: string
}): Promise<{ jobId: string }> {
  // `respondAsync`: answer with the job id and finish server-side. Held open, a
  // site crawl outlasts the ~100 s edge timeout — the request died with a 524
  // ("Web scrape failed", this label) while the job completed and was charged.
  // The caller polls the job (pollScrapeJobOutput).
  return apiJson("/v1/web-scrape", {
    body: { ...params, respondAsync: true },
    workflowId: true,
    label: "apiErr.webScrapeFailed",
  })
}

/**
 * Site Capture: a web page captured the way a phone shows it. The route always
 * answers `{ jobId, status: "pending" }` at once (a capture runs past the edge
 * timeout); the caller polls the job (pollScrapeJobOutput).
 */
export async function siteCapture(params: { url: string; maxStills?: number }): Promise<{ jobId: string }> {
  return apiJson("/v1/site-capture", {
    body: params,
    workflowId: true,
    label: "apiErr.siteCaptureFailed",
  })
}

/** Advertiser lookup for the Meta Ads node's advertiser mode — a name → the Facebook Pages that match it (no credits, rate-limited). */
export async function metaAdsAdvertisers(query: string): Promise<{ advertisers: import("@nodaro/shared/social").MetaAdsAdvertiser[] }> {
  return apiJson("/v1/meta-ads-scrape/advertisers", { body: { query }, label: "apiErr.metaAdsAdvertiserLookup" })
}

export async function metaAdsScrape(params: {
  mode: import("@nodaro/shared/social").MetaAdsScrapeMode
  query?: string
  pageUrls?: string[]
  /** Advertiser names to resolve to Page urls server-side (advertiser mode driven by `in`). */
  advertiserNames?: string[]
  count?: number
  period?: import("@nodaro/shared/social").MetaAdsScrapePeriod
  activeStatus?: import("@nodaro/shared/social").MetaAdsScrapeStatus
  countryCode?: string
  platforms?: string[]
  formats?: string[]
  featuredIndex?: number
  /** Copy the featured ad's video into the library too — set only when the node's video output is wired. */
  ingestVideo?: boolean
  /** Copy every returned ad's video into the library (opt-in). */
  ingestAllVideos?: boolean
  /** Per-ad AI analysis. */
  analyze?: boolean
  analysisModel?: string
  analysisFocus?: string
  workflowId?: string
}): Promise<{ jobId: string }> {
  // `respondAsync`: answer with the job id and finish server-side. A run that
  // copies every video and analyses every ad outlasts the ~100 s edge timeout;
  // held open, the request died with a 524 ("Meta Ads scrape failed", this
  // label) while the job completed and was charged. The caller polls the job
  // (pollScrapeJobOutput) — same contract as web-scrape and instagram-scrape.
  return apiJson("/v1/meta-ads-scrape", {
    body: { ...params, respondAsync: true },
    workflowId: true,
    label: "apiErr.metaAdsScrapeFailed",
  })
}

export async function instagramScrape(params: {
  mode: import("@nodaro/shared/social").InstagramScrapeMode
  targets: string[]
  count?: number
  period?: import("@nodaro/shared/social").InstagramScrapePeriod
  formats?: string[]
  featuredIndex?: number
  ingestVideo?: boolean
  ingestAllVideos?: boolean
  analyze?: boolean
  analysisModel?: string
  analysisFocus?: string
  workflowId?: string
}): Promise<{ jobId: string; json: unknown; text?: string; imageUrl?: string; videoUrl?: string; mediaStorage?: unknown; analysis?: unknown }> {
  return apiJson("/v1/instagram-scrape", { body: params, workflowId: true, label: "apiErr.instagramScrapeFailed" })
}

/**
 * Social Search (Cloud): one platform, one keyword or account. Answers with a
 * job id at once; the search runs in a worker (an X search can take two
 * minutes), so poll the job for `output_data.json`, every post found.
 */
export async function socialSearch(
  params: import("@nodaro/shared/social").SocialSearchParams,
): Promise<{ jobId: string }> {
  return apiJson("/v1/social-search", { body: { ...params }, workflowId: true, label: "apiErr.socialSearchFailed" })
}

// ---- Saved posts (the inspiration wall) ----

type SavedPost = import("@nodaro/shared/social").SavedPost

export async function listSavedPosts(
  params: import("@nodaro/shared/social").ListSavedPostsParams = {},
): Promise<import("@nodaro/shared/social").ListSavedPostsResult> {
  const qs = new URLSearchParams()
  if (params.platform) qs.set("platform", params.platform)
  if (params.tag) qs.set("tag", params.tag)
  if (params.q) qs.set("q", params.q)
  if (params.cursor) qs.set("cursor", params.cursor)
  if (params.limit) qs.set("limit", String(params.limit))
  const query = qs.toString()
  return apiJson(`/v1/saved-posts${query ? `?${query}` : ""}`, { method: "GET", label: "apiErr.loadSavedPosts" })
}

/** Which of these posts (`SocialPost.id`) the caller saved, as postId -> save id. */
export async function lookupSavedPosts(postIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (postIds.length === 0) return new Map()
  const res = await apiJson<import("@nodaro/shared/social").SavedPostsLookupResult>("/v1/saved-posts/lookup", {
    body: { postIds: [...postIds] },
    label: "apiErr.loadSavedPosts",
  })
  return new Map(res.saved.map((s) => [s.postId, s.id]))
}

export async function savePost(input: import("@nodaro/shared/social").SavePostInput): Promise<SavedPost> {
  return apiJson("/v1/saved-posts", { body: { ...input }, label: "apiErr.savePost" })
}

export async function updateSavedPost(id: string, input: import("@nodaro/shared/social").UpdateSavedPostInput): Promise<SavedPost> {
  return apiJson(`/v1/saved-posts/${encodeURIComponent(id)}`, { method: "PATCH", body: { ...input }, label: "apiErr.updateSavedPost" })
}

export async function deleteSavedPost(id: string): Promise<void> {
  await apiJson(`/v1/saved-posts/${encodeURIComponent(id)}`, { method: "DELETE", label: "apiErr.deleteSavedPost" })
}

// ---- Collections (where a workflow's records live) ----

type Collection = import("@nodaro/shared/nodes").Collection

export async function listCollections(): Promise<import("@nodaro/shared/nodes").ListCollectionsResult> {
  return apiJson("/v1/collections", { method: "GET", label: "apiErr.loadCollections" })
}

export async function getCollection(id: string): Promise<Collection> {
  return apiJson(`/v1/collections/${encodeURIComponent(id)}`, { method: "GET", label: "apiErr.loadCollections" })
}

export async function createCollection(input: import("@nodaro/shared/nodes").CreateCollectionInput): Promise<Collection> {
  return apiJson("/v1/collections", { body: { ...input }, label: "apiErr.createCollection" })
}

export async function updateCollection(id: string, input: import("@nodaro/shared/nodes").UpdateCollectionInput): Promise<Collection> {
  return apiJson(`/v1/collections/${encodeURIComponent(id)}`, { method: "PATCH", body: { ...input }, label: "apiErr.updateCollection" })
}

export async function deleteCollection(id: string): Promise<void> {
  await apiJson(`/v1/collections/${encodeURIComponent(id)}`, { method: "DELETE", label: "apiErr.deleteCollection" })
}

export async function listCollectionRecords(
  id: string,
  params: import("@nodaro/shared/nodes").ListCollectionRecordsParams = {},
): Promise<import("@nodaro/shared/nodes").ListCollectionRecordsResult> {
  const qs = new URLSearchParams()
  if (params.q) qs.set("q", params.q)
  if (params.since) qs.set("since", params.since)
  if (params.until) qs.set("until", params.until)
  if (params.usage && params.usage !== "all") qs.set("usage", params.usage)
  if (params.status && params.status !== "active") qs.set("status", params.status)
  if (params.order && params.order !== "newest") qs.set("order", params.order)
  if (params.cursor) qs.set("cursor", params.cursor)
  if (params.offset !== undefined) qs.set("offset", String(params.offset))
  if (params.limit) qs.set("limit", String(params.limit))
  const query = qs.toString()
  return apiJson(`/v1/collections/${encodeURIComponent(id)}/records${query ? `?${query}` : ""}`, { method: "GET", label: "apiErr.loadCollectionRecords" })
}

/** Mark a record used (or not used again) from the page: `PATCH /v1/collections/:id/records/:recordId`. */
export async function setCollectionRecordUsed(id: string, recordId: string, used: boolean): Promise<import("@nodaro/shared/nodes").CollectionRecord> {
  return apiJson(`/v1/collections/${encodeURIComponent(id)}/records/${encodeURIComponent(recordId)}`, {
    method: "PATCH",
    body: { used, source: { via: "ui" } },
    label: "apiErr.updateCollectionRecord",
  })
}

export async function addCollectionRecord(
  id: string,
  input: import("@nodaro/shared/nodes").AddCollectionRecordInput,
): Promise<import("@nodaro/shared/nodes").AddCollectionRecordResult> {
  return apiJson(`/v1/collections/${encodeURIComponent(id)}/records`, { body: { ...input, source: { via: "ui", ...input.source } }, label: "apiErr.addCollectionRecord" })
}

/** Move a record to the collection's Trash. */
export async function deleteCollectionRecord(id: string, recordId: string): Promise<void> {
  await apiJson(`/v1/collections/${encodeURIComponent(id)}/records/${encodeURIComponent(recordId)}`, { method: "DELETE", label: "apiErr.deleteCollectionRecord" })
}
/** Delete a record that is already in the Trash, for good. */
export async function deleteCollectionRecordForever(id: string, recordId: string): Promise<void> {
  await apiJson(`/v1/collections/${encodeURIComponent(id)}/records/${encodeURIComponent(recordId)}/permanent`, { method: "DELETE", label: "apiErr.deleteCollectionRecord" })
}
/** Bring a record back from the Trash. */
export async function restoreCollectionRecord(id: string, recordId: string): Promise<import("@nodaro/shared/nodes").CollectionRecord> {
  return apiJson(`/v1/collections/${encodeURIComponent(id)}/records/${encodeURIComponent(recordId)}/restore`, { method: "POST", label: "apiErr.restoreCollectionRecord" })
}
/** Move many records to the Trash, or bring them back, in one call. */
export async function bulkCollectionRecords(
  id: string,
  input: import("@nodaro/shared/nodes").BulkCollectionRecordsInput,
): Promise<import("@nodaro/shared/nodes").BulkCollectionRecordsResult> {
  return apiJson(`/v1/collections/${encodeURIComponent(id)}/records/bulk`, { method: "POST", body: input, label: "apiErr.updateCollectionRecords" })
}

/** The whole collection as a file (CSV or JSON), with the server's file name. */
export async function exportCollection(
  id: string,
  format: import("@nodaro/shared/nodes").CollectionExportFormat,
): Promise<{ blob: Blob; filename: string }> {
  const headers = await getAuthHeaders()
  const res = await fetch(`${API_BASE_URL}/v1/collections/${encodeURIComponent(id)}/export?format=${format}`, { headers })
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null
    throwApiError(payload, "apiErr.exportCollection")
  }
  const blob = await res.blob()
  return { blob, filename: exportFilenameOf(res.headers.get("Content-Disposition"), `collection.${format}`) }
}

/** The file name a `Content-Disposition` carries: the collection's own name (`filename*`, RFC 6266) when given, else the ASCII one. */
export function exportFilenameOf(disposition: string | null, fallback: string): string {
  const own = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? "")
  if (own?.[1]) {
    try {
      return decodeURIComponent(own[1])
    } catch {
      // A malformed encoding: the ASCII name below.
    }
  }
  const ascii = /filename="?([^";]+)"?/.exec(disposition ?? "")
  return ascii?.[1] ?? fallback
}

// ---- Competitors (Cloud: tracked brands, scans, action cards) ----

type TrackedCompetitor = import("@nodaro/shared/social").TrackedCompetitor

export async function listCompetitors(): Promise<TrackedCompetitor[]> {
  const res = await apiJson<{ data: TrackedCompetitor[] }>("/v1/competitors", { method: "GET", label: "apiErr.loadCompetitors" })
  return res.data
}

/** The brand as of its latest scan, or of the scan asked for. */
export async function getCompetitor(id: string, scanId?: string): Promise<import("@nodaro/shared/social").CompetitorDetail> {
  const query = scanId ? `?scan=${encodeURIComponent(scanId)}` : ""
  return apiJson(`/v1/competitors/${encodeURIComponent(id)}${query}`, { method: "GET", label: "apiErr.loadCompetitors" })
}

/** The list with how many months of scans the plan keeps. */
export async function competitorList(): Promise<import("@nodaro/shared/social").CompetitorListResult> {
  return apiJson("/v1/competitors", { method: "GET", label: "apiErr.loadCompetitors" })
}

export async function competitorHistory(id: string): Promise<import("@nodaro/shared/social").CompetitorHistory> {
  return apiJson(`/v1/competitors/${encodeURIComponent(id)}/history`, { method: "GET", label: "apiErr.loadCompetitorHistory" })
}

export async function competitorCompare(id: string, input: import("@nodaro/shared/social").CompetitorCompareInput): Promise<import("@nodaro/shared/social").CompetitorCompareResult> {
  const params = new URLSearchParams({ from: input.from, to: input.to })
  if (input.vsFrom !== undefined && input.vsTo !== undefined) {
    params.set("vsFrom", input.vsFrom)
    params.set("vsTo", input.vsTo)
  }
  return apiJson(`/v1/competitors/${encodeURIComponent(id)}/compare?${params.toString()}`, { method: "GET", label: "apiErr.loadCompetitorCompare" })
}

export async function createCompetitor(input: import("@nodaro/shared/social").CreateCompetitorInput): Promise<TrackedCompetitor> {
  return apiJson("/v1/competitors", { body: { ...input }, label: "apiErr.saveCompetitor" })
}

export async function updateCompetitor(id: string, input: import("@nodaro/shared/social").UpdateCompetitorInput): Promise<TrackedCompetitor> {
  return apiJson(`/v1/competitors/${encodeURIComponent(id)}`, { method: "PATCH", body: { ...input }, label: "apiErr.saveCompetitor" })
}

export async function deleteCompetitor(id: string): Promise<void> {
  await apiJson(`/v1/competitors/${encodeURIComponent(id)}`, { method: "DELETE", label: "apiErr.deleteCompetitor" })
}

/** What works for a tracked brand: lessons from its own posts (free). */
export async function competitorLessons(id: string): Promise<import("@nodaro/shared/social").CompetitorLessonsResult> {
  return apiJson(`/v1/competitors/${encodeURIComponent(id)}/lessons`, { method: "GET", label: "apiErr.loadCompetitorLessons" })
}

export async function competitorCards(): Promise<import("@nodaro/shared/social").CompetitorCardsResult> {
  return apiJson("/v1/competitors/cards", { method: "GET", label: "apiErr.loadCompetitorCards" })
}

/** The cards the person marked "I did this", and how each went (free). */
export async function competitorCardActions(): Promise<import("@nodaro/shared/social").CompetitorActionsResult> {
  return apiJson("/v1/competitors/actions", { method: "GET", label: "apiErr.loadCardMarks" })
}

/** "I did this" on a card on the wall, optionally with the post that came of it. */
export async function markCardDone(input: import("@nodaro/shared/social").MarkCardInput): Promise<import("@nodaro/shared/social").CardActionResult> {
  return apiJson("/v1/competitors/actions", { body: { ...input }, label: "apiErr.markCard" })
}

/** Link (or unlink with null) the post that came of a marked card, or mark its verdict seen. */
export async function updateCardMark(id: string, input: import("@nodaro/shared/social").UpdateCardActionInput): Promise<import("@nodaro/shared/social").CardActionResult> {
  return apiJson(`/v1/competitors/actions/${encodeURIComponent(id)}`, { method: "PATCH", body: { ...input }, label: "apiErr.updateCardMark" })
}

export async function deleteCardMark(id: string): Promise<void> {
  await apiJson(`/v1/competitors/actions/${encodeURIComponent(id)}`, { method: "DELETE", label: "apiErr.undoCardMark" })
}

export async function discoverCompetitor(website: string): Promise<import("@nodaro/shared/social").CompetitorDiscovery> {
  return apiJson("/v1/competitor-discover", { body: { website }, label: "apiErr.discoverCompetitor" })
}

/** Starts a paid scan; answers with the job id at once. */
export async function scanCompetitor(id: string): Promise<{ jobId: string }> {
  return apiJson("/v1/competitor-scan", { body: { competitorId: id }, label: "apiErr.scanCompetitor" })
}

// ---- Topics (Cloud: a hashtag or phrase followed on chosen platforms) ----

type TrackedTopic = import("@nodaro/shared/social").TrackedTopic

/** A topic route's call: its refusals that share a brand route's code are worded for a topic. */
async function topicJson<T>(path: string, opts: Parameters<typeof apiJson>[1]): Promise<T> {
  try {
    return await apiJson<T>(path, opts)
  } catch (err) {
    throw rewordApiError(err, opts.label, TOPIC_REASON_KEY_BY_CODE)
  }
}

/** A failed topic call's response, thrown the way `topicJson` throws it. */
async function throwTopicError(res: Response, label: MessageKey): Promise<never> {
  const body = await res.json().catch(() => null)
  try {
    throwApiError(body, label)
  } catch (err) {
    throw rewordApiError(err, label, TOPIC_REASON_KEY_BY_CODE)
  }
}

/**
 * The person's topics and their plan's caps; null when this server has no
 * topic routes (an older server, or an edition without them). A server whose
 * database is not ready for topics throws `not_ready` (`isNotReadyError`).
 */
export async function listTopics(): Promise<import("@nodaro/shared/social").TopicListResult | null> {
  const res = await fetch(`${API_BASE_URL}/v1/topics`, { method: "GET", headers: await getAuthHeaders() })
  if (res.status === 404) return null
  if (!res.ok) return throwTopicError(res, "apiErr.loadTopics")
  // A non-JSON 200 (the dev proxy serving the page while the API restarts): the headline, as apiJson words it.
  try {
    return (await res.json()) as import("@nodaro/shared/social").TopicListResult
  } catch {
    throw new Error(tx("apiErr.unexpectedResponse", { context: tx("apiErr.loadTopics") }))
  }
}

/** A topic with its latest scan and its scans, newest first. */
export async function getTopic(id: string): Promise<import("@nodaro/shared/social").TopicDetail> {
  return topicJson(`/v1/topics/${encodeURIComponent(id)}`, { method: "GET", label: "apiErr.loadTopic" })
}

/** A topic's scans as a series, oldest first. */
export async function topicHistory(id: string): Promise<import("@nodaro/shared/social").TopicHistory> {
  return topicJson(`/v1/topics/${encodeURIComponent(id)}/history`, { method: "GET", label: "apiErr.loadTopicHistory" })
}

/** The cards of every topic's latest scan, most urgent first, and the posts they rest on. */
export async function topicCards(): Promise<import("@nodaro/shared/social").TopicCardsResult> {
  return topicJson("/v1/topics/cards", { method: "GET", label: "apiErr.loadTopicCards" })
}

/** Follows a topic. Refused with 403 `topic_limit` past the plan's topics, 409 `already_tracked` for a name already followed. */
export async function createTopic(input: import("@nodaro/shared/social").CreateTopicInput): Promise<TrackedTopic> {
  return topicJson("/v1/topics", { body: { ...input }, label: "apiErr.saveTopic" })
}

/** Changes a topic: only the fields given (an unchanged schedule is best left out, it restarts the schedule). */
export async function updateTopic(id: string, input: import("@nodaro/shared/social").UpdateTopicInput): Promise<TrackedTopic> {
  return topicJson(`/v1/topics/${encodeURIComponent(id)}`, { method: "PATCH", body: { ...input }, label: "apiErr.saveTopic" })
}

/** Stops following a topic. The server answers 204 with no body, so this reads no JSON on success. */
export async function deleteTopic(id: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/topics/${encodeURIComponent(id)}`, { method: "DELETE", headers: await getAuthHeaders() })
  if (!res.ok) await throwTopicError(res, "apiErr.deleteTopic")
}

/** Starts a paid scan of a topic; answers with the job id at once. */
export async function scanTopic(id: string): Promise<{ jobId: string }> {
  return topicJson("/v1/topic-scan", { body: { topicId: id }, label: "apiErr.scanTopic" })
}


export async function sunoGenerateApi(params: {
  midiUrl?: string
  maxMode?: boolean
  prompt: string
  model?: string
  lyrics?: string
  style?: string
  title?: string
  negativeStyle?: string
  vocalGender?: string
  styleWeight?: number
  weirdnessConstraint?: number
  audioWeight?: number
  customMode?: boolean
  instrumental?: boolean
  duration?: number
  personaId?: string
  personaModel?: "voice_persona" | "style_persona"
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { prompt: params.prompt }
  if (params.midiUrl) body.midiUrl = params.midiUrl
  if (params.model) body.model = params.model
  if (params.lyrics) body.lyrics = params.lyrics
  if (params.style) body.style = params.style
  if (params.title) body.title = params.title
  if (params.negativeStyle) body.negativeStyle = params.negativeStyle
  if (params.vocalGender) body.vocalGender = params.vocalGender
  if (params.styleWeight != null) body.styleWeight = params.styleWeight
  if (params.weirdnessConstraint != null) body.weirdnessConstraint = params.weirdnessConstraint
  if (params.audioWeight != null) body.audioWeight = params.audioWeight
  if (params.duration != null) body.duration = params.duration
  body.customMode = params.customMode ?? false
  body.instrumental = params.instrumental ?? false
  if (params.personaId) {
    body.personaId = params.personaId
    body.personaModel = params.personaModel ?? "voice_persona"
  }
  if (params.maxMode) body.maxMode = true
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/generate", {
    body,
    workflowId: true,
    label: "apiErr.startSunoGeneration",
  })
}

export async function sunoCoverApi(params: {
  maxMode?: boolean
  prompt: string
  /** Any audio by URL. With a Suno track's ids beside it the server still covers this URL (a cover by id is for ids sent alone, until the server's gate is lifted). */
  uploadUrl?: string
  /** A Suno track made here, by its task and track ids (both or neither). */
  taskId?: string
  audioId?: string
  model?: string
  lyrics?: string
  style?: string
  title?: string
  negativeStyle?: string
  vocalGender?: string
  customMode?: boolean
  instrumental?: boolean
  personaId?: string
  personaModel?: "voice_persona" | "style_persona"
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { prompt: params.prompt }
  if (params.uploadUrl) body.uploadUrl = params.uploadUrl
  if (params.taskId && params.audioId) {
    body.taskId = params.taskId
    body.audioId = params.audioId
  }
  if (params.model) body.model = params.model
  if (params.lyrics) body.lyrics = params.lyrics
  if (params.style) body.style = params.style
  if (params.title) body.title = params.title
  if (params.negativeStyle) body.negativeStyle = params.negativeStyle
  if (params.vocalGender) body.vocalGender = params.vocalGender
  body.customMode = params.customMode ?? false
  body.instrumental = params.instrumental ?? false
  if (params.personaId) {
    body.personaId = params.personaId
    body.personaModel = params.personaModel ?? "voice_persona"
  }
  if (params.maxMode) body.maxMode = true
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/cover", {
    body,
    workflowId: true,
    label: "apiErr.startSunoCover",
  })
}

export async function sunoExtendApi(params: {
  maxMode?: boolean
  audioId: string
  defaultParamFlag?: boolean
  prompt?: string
  model?: string
  style?: string
  title?: string
  continueAt?: number
  negativeStyle?: string
  vocalGender?: string
  styleWeight?: number
  weirdnessConstraint?: number
  audioWeight?: number
  personaId?: string
  personaModel?: "voice_persona" | "style_persona"
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {
    audioId: params.audioId,
    defaultParamFlag: params.defaultParamFlag ?? true,
    model: params.model || DEFAULT_SUNO_MODEL,
  }
  if (params.prompt) body.prompt = params.prompt
  if (params.style) body.style = params.style
  if (params.title) body.title = params.title
  if (params.continueAt != null) body.continueAt = params.continueAt
  if (params.negativeStyle) body.negativeStyle = params.negativeStyle
  if (params.vocalGender) body.vocalGender = params.vocalGender
  if (params.styleWeight != null) body.styleWeight = params.styleWeight
  if (params.weirdnessConstraint != null) body.weirdnessConstraint = params.weirdnessConstraint
  if (params.audioWeight != null) body.audioWeight = params.audioWeight
  if (params.personaId) {
    body.personaId = params.personaId
    body.personaModel = params.personaModel ?? "voice_persona"
  }
  if (params.maxMode) body.maxMode = true
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/extend", {
    body,
    workflowId: true,
    label: "apiErr.startSunoExtend",
  })
}

export async function sunoLyricsApi(params: {
  prompt: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { prompt: params.prompt }
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/lyrics", {
    body,
    workflowId: true,
    label: "apiErr.startSunoLyricsGeneration",
  })
}

/**
 * Separate a Suno track (`taskId` + `audioId`) or any audio (`audioUrl`).
 * `stemName` is the instrument "one instrument" mode isolates;
 * `fallbackToDemucs` runs a refused vocals / stems split on Demucs instead.
 */
export async function sunoSeparateApi(params: {
  taskId?: string
  audioId?: string
  audioUrl?: string
  type?: SunoSeparateType
  stemName?: SunoStemName
  fallbackToDemucs?: boolean
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {}
  if (params.taskId) body.taskId = params.taskId
  if (params.audioId) body.audioId = params.audioId
  if (params.audioUrl) body.audioUrl = params.audioUrl
  if (params.type) body.type = params.type
  if (params.stemName) body.stemName = params.stemName
  if (params.fallbackToDemucs !== undefined) body.fallbackToDemucs = params.fallbackToDemucs
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/separate", {
    body,
    workflowId: true,
    label: "apiErr.startSunoSeparate",
  })
}

export async function audioSeparationApi(params: {
  audioUrl: string
  /** Absent: Demucs. */
  provider?: "demucs" | "seed-audio-1-5-separation"
  mode?: "vocal_instrumental" | "stems"
  quality?: "auto" | "fast" | "best"
  /** Seed Audio 1.5: the tracks wanted. */
  prompt?: string
  outputFormat?: "mp3" | "wav"
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { audioUrl: params.audioUrl }
  if (params.provider === "seed-audio-1-5-separation") {
    body.provider = params.provider
    if (params.prompt?.trim()) body.prompt = params.prompt
    if (params.outputFormat) body.outputFormat = params.outputFormat
  } else {
    if (params.mode) body.mode = params.mode
    if (params.quality) body.quality = params.quality
  }
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/audio-separation", {
    body,
    workflowId: true,
    label: "apiErr.startAudioSeparation",
  })
}

export async function sunoMusicVideoApi(params: {
  taskId: string
  audioId: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { taskId: params.taskId, audioId: params.audioId }
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/music-video", {
    body,
    workflowId: true,
    label: "apiErr.startSunoMusicVideo",
  })
}

export async function sunoMashupApi(params: {
  maxMode?: boolean
  uploadUrlList: [string, string]
  model?: string
  style?: string
  title?: string
  vocalGender?: string
  /** What the mashup sings: both songs' words (default), one song's, none, or `lyrics`. */
  vocals?: SunoMashupVocals
  /** Lines each song sings before the other where its words have no sections of their own (2, 4 or 8). */
  linesPerTurn?: SunoMashupLinesPerTurn
  /** The words to sing, with vocals "lyrics". */
  lyrics?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { uploadUrlList: params.uploadUrlList }
  if (params.model) body.model = params.model
  if (params.style) body.style = params.style
  if (params.title) body.title = params.title
  if (params.vocalGender) body.vocalGender = params.vocalGender
  if (params.vocals) body.vocals = params.vocals
  if (params.linesPerTurn) body.linesPerTurn = params.linesPerTurn
  if (params.lyrics) body.lyrics = params.lyrics
  if (params.maxMode) body.maxMode = true
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/mashup", {
    body,
    workflowId: true,
    label: "apiErr.startSunoMashup",
  })
}

export async function sunoReplaceSectionApi(params: {
  maxMode?: boolean
  model?: string
  taskId: string
  audioId: string
  infillStartS: number
  infillEndS: number
  prompt: string
  tags: string
  title?: string
  fullLyrics?: string
  negativeTags?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { taskId: params.taskId, audioId: params.audioId, infillStartS: params.infillStartS, infillEndS: params.infillEndS, prompt: params.prompt, tags: params.tags }
  if (params.title) body.title = params.title
  if (params.fullLyrics) body.fullLyrics = params.fullLyrics
  if (params.negativeTags) body.negativeTags = params.negativeTags
  if (params.model) body.model = params.model
  if (params.maxMode) body.maxMode = true
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/replace-section", {
    body,
    workflowId: true,
    label: "apiErr.startSunoReplaceSection",
  })
}

export async function sunoStyleBoostApi(params: {
  content: string
  userId?: string
}): Promise<{ text: string }> {
  const body: Record<string, unknown> = { content: params.content }
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/style-boost", {
    body,
    workflowId: true,
    label: "apiErr.startSunoStyleBoost",
  })
}

/** What Add Instrumental and Add Vocals both take: the song (a link to its
 *  file, a Suno track's ids, or both) and the direction shared by the two. */
export interface SunoAddTrackParams {
  maxMode?: boolean
  uploadUrl?: string
  taskId?: string
  audioId?: string
  model?: string
  style?: string
  title?: string
  negativeTags?: string
  vocalGender?: "male" | "female"
  styleWeight?: number
  weirdnessConstraint?: number
  audioWeight?: number
  userId?: string
}

function sunoAddTrackBody(params: SunoAddTrackParams): Record<string, unknown> {
  return {
    ...(params.maxMode ? { maxMode: true } : {}),
    ...(params.uploadUrl ? { uploadUrl: params.uploadUrl } : {}),
    ...(params.taskId && params.audioId ? { taskId: params.taskId, audioId: params.audioId } : {}),
    ...(params.model ? { model: params.model } : {}),
    ...(params.style ? { style: params.style } : {}),
    ...(params.title ? { title: params.title } : {}),
    ...(params.negativeTags ? { negativeTags: params.negativeTags } : {}),
    ...(params.vocalGender ? { vocalGender: params.vocalGender } : {}),
    ...(params.styleWeight != null ? { styleWeight: params.styleWeight } : {}),
    ...(params.weirdnessConstraint != null ? { weirdnessConstraint: params.weirdnessConstraint } : {}),
    ...(params.audioWeight != null ? { audioWeight: params.audioWeight } : {}),
    ...(params.userId ? { userId: params.userId } : {}),
  }
}

export async function sunoAddInstrumentalApi(params: SunoAddTrackParams): Promise<{ jobId: string }> {
  return apiJson("/v1/suno/add-instrumental", {
    body: sunoAddTrackBody(params),
    workflowId: true,
    label: "apiErr.startSunoAddInstrumental",
  })
}

export async function sunoAddVocalsApi(params: SunoAddTrackParams & {
  /** The lyrics to sing, or the direction for the voice. */
  prompt?: string
}): Promise<{ jobId: string }> {
  // The typed template travels as `userPrompt` through `setUserPromptTemplate`, like every run's.
  const body = {
    ...sunoAddTrackBody(params),
    ...(params.prompt ? { prompt: params.prompt } : {}),
  }
  return apiJson("/v1/suno/add-vocals", {
    body,
    workflowId: true,
    label: "apiErr.startSunoAddVocals",
  })
}

export async function sunoConvertWavApi(params: {
  taskId: string
  audioId: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { taskId: params.taskId, audioId: params.audioId }
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/convert-wav", {
    body,
    workflowId: true,
    label: "apiErr.startSunoWAVConversion",
  })
}

export async function sunoUploadExtendApi(params: {
  maxMode?: boolean
  uploadUrl: string
  continueAt: number
  prompt?: string
  model?: string
  style?: string
  title?: string
  negativeStyle?: string
  vocalGender?: string
  defaultParamFlag?: boolean
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {
    uploadUrl: params.uploadUrl,
    continueAt: params.continueAt,
    defaultParamFlag: params.defaultParamFlag ?? true,
    model: params.model || DEFAULT_SUNO_MODEL,
  }
  if (params.prompt) body.prompt = params.prompt
  if (params.style) body.style = params.style
  if (params.title) body.title = params.title
  if (params.negativeStyle) body.negativeStyle = params.negativeStyle
  if (params.vocalGender) body.vocalGender = params.vocalGender
  if (params.maxMode) body.maxMode = true
  if (params.userId) body.userId = params.userId
  return apiJson("/v1/suno/upload-extend", {
    body,
    workflowId: true,
    label: "apiErr.startSunoUploadExtend",
  })
}

// ───────────────────────────────────────────────────────────────────────────
// Suno Voice Persona — 2-stage human-in-the-loop API
// ───────────────────────────────────────────────────────────────────────────

export type SunoVoiceValidateStatus =
  | "wait_processing"
  | "processing_validate"
  | "processing_validate_fail"
  | "wait_validating"
  | "success"
  | "fail"

export type SunoVoiceRecordStatus = SunoVoiceValidateStatus

export interface SunoVoiceValidateInfo {
  taskId: string
  validateInfo: string | null
  status: SunoVoiceValidateStatus
  errorCode: number | null
  errorMessage: string
}

export interface SunoVoiceRecordInfo {
  taskId: string
  voiceId: string | null
  status: SunoVoiceRecordStatus
  errorCode: number | null
  errorMessage: string
}

export async function sunoVoiceValidateApi(params: {
  voiceUrl: string
  vocalStartS: number
  vocalEndS: number
  language?: "en"|"zh"|"es"|"fr"|"pt"|"de"|"ja"|"ko"|"hi"|"ru"
}): Promise<{ taskId: string }> {
  return apiJson("/v1/suno/voice/validate", {
    body: params,
    label: "apiErr.startVoiceValidation",
  })
}

export async function sunoVoiceValidateInfoApi(taskId: string): Promise<SunoVoiceValidateInfo> {
  return apiJson(`/v1/suno/voice/validate-info?taskId=${encodeURIComponent(taskId)}`, {
    method: "GET",
    label: "apiErr.fetchValidationInfo",
  })
}

export async function sunoVoiceRegenerateApi(taskId: string): Promise<{ taskId: string }> {
  return apiJson("/v1/suno/voice/regenerate", {
    body: { taskId },
    label: "apiErr.regenerateValidationPhrase",
  })
}

export async function sunoVoiceGenerateApi(params: {
  taskId: string                       // validate taskId from stage 1
  verifyUrl: string                    // user's reading of the validation phrase
  voiceName?: string
  description?: string
  style?: string
  singerSkillLevel?: "beginner"|"intermediate"|"advanced"|"professional"
}): Promise<{ jobId: string; providerTaskId?: string; kieTaskId?: string }> {
  // The task the record-info poll asks about, under either of its names
  // (`providerTaskId` alone where the deployment hides its provider details):
  // read it with `outputTaskIdOf` (lib/job-output-task.ts).
  return apiJson("/v1/suno/voice/generate", {
    body: params,
    label: "apiErr.startVoiceGeneration",
  })
}

export async function sunoVoiceRecordInfoApi(taskId: string): Promise<SunoVoiceRecordInfo> {
  return apiJson(`/v1/suno/voice/record-info?taskId=${encodeURIComponent(taskId)}`, {
    method: "GET",
    label: "apiErr.fetchVoiceRecordInfo",
  })
}

export async function transcribeApi(audioUrl: string, provider?: string, language?: string, userId?: string, diarize?: boolean, tagAudioEvents?: boolean, wordTimestamps?: boolean, targetLanguage?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { audioUrl }
  if (provider) body.provider = provider
  // Nemotron 3.5 Transcribe detects the language itself and takes none.
  if (language && provider !== "nemotron-3-5-transcribe") body.language = language
  if (userId) body.userId = userId
  if (diarize != null) body.diarize = diarize
  if (tagAudioEvents != null) body.tagAudioEvents = tagAudioEvents
  // Word timings feed the `json` (Transcript) handle; the two whisper providers
  // omit them unless asked. Only sent when the json handle is wired.
  if (wordTimestamps) body.wordTimestamps = wordTimestamps
  // Translate instead of transcribe (Nemotron 3.5 Transcribe only).
  if (targetLanguage) body.targetLanguage = targetLanguage
  return apiJson("/v1/transcribe", {
    body,
    workflowId: true,
    label: "apiErr.startTranscription",
  })
}

export async function imageToTextApi(
  imageUrl: string,
  detailLevel?: "brief" | "detailed" | "structured",
  customPrompt?: string,
  userId?: string,
  llmModel?: string,
  reasoningEffort?: string,
): Promise<{ jobId: string; generatedText: string }> {
  const body: Record<string, unknown> = { imageUrl }
  if (detailLevel) body.detailLevel = detailLevel
  if (customPrompt) body.customPrompt = customPrompt
  if (userId) body.userId = userId
  if (llmModel) body.llmModel = llmModel
  if (reasoningEffort) body.reasoningEffort = reasoningEffort
  return apiJson("/v1/image-to-text/describe", {
    body,
    workflowId: true,
    label: "apiErr.describeImage",
  })
}

export async function describeToPickerApi(
  imageUrl: string,
  targetPickers: string[],
  userId?: string,
  llmModel?: string,
  instructions?: string,
  reasoningEffort?: string,
): Promise<{ jobId: string; pickerJson: Record<string, unknown>; gaps?: import("@nodaro/prompts/picker-catalogs").PickerGaps }> {
  const body: Record<string, unknown> = { imageUrl, targetPickers }
  if (userId) body.userId = userId
  if (llmModel) body.llmModel = llmModel
  if (instructions) body.instructions = instructions
  if (reasoningEffort) body.reasoningEffort = reasoningEffort
  return apiJson("/v1/describe-to-picker", {
    body,
    workflowId: true,
    label: "apiErr.analyzeImage",
  })
}

export async function speechToVideoApi(opts: {
  imageUrl: string
  audioUrl: string
  prompt: string
  resolution?: string
  negativePrompt?: string
  seed?: number
  numFrames?: number
  fps?: number
  inferenceSteps?: number
  guidanceScale?: number
  shift?: number
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {
    imageUrl: opts.imageUrl,
    audioUrl: opts.audioUrl,
    prompt: opts.prompt,
  }
  if (opts.resolution) body.resolution = opts.resolution
  if (opts.negativePrompt) body.negativePrompt = opts.negativePrompt
  if (opts.seed !== undefined) body.seed = opts.seed
  if (opts.numFrames !== undefined) body.numFrames = opts.numFrames
  if (opts.fps !== undefined) body.fps = opts.fps
  if (opts.inferenceSteps !== undefined) body.inferenceSteps = opts.inferenceSteps
  if (opts.guidanceScale !== undefined) body.guidanceScale = opts.guidanceScale
  if (opts.shift !== undefined) body.shift = opts.shift
  if (opts.userId) body.userId = opts.userId
  return apiJson("/v1/speech-to-video", {
    body,
    workflowId: true,
    label: "apiErr.startSpeechToVideoGeneration",
  })
}

/** TTS engine override as stored on the node (camelCase value fields). */
type AiAvatarTtsEngine =
  | {
      engine_type: "elevenlabs"
      model?: "eleven_multilingual_v2" | "eleven_turbo_v2_5" | "eleven_flash_v2_5" | "eleven_v3"
      stability?: number
      similarityBoost?: number
      style?: number
      useSpeakerBoost?: boolean
    }
  | { engine_type: "fish"; model?: "s1" | "s2-pro"; stability?: number; similarity?: number }
  | { engine_type: "starfish" }

export async function runAiAvatar(input: {
  avatarSource?: "avatar" | "image"
  engine?: "avatar-v" | "avatar-iv"
  avatarId?: string
  imageUrl?: string
  speechMode: "text" | "audio"
  script?: string
  voiceId?: string
  voiceSpeed?: number
  pitch?: number
  volume?: number
  locale?: string
  ttsEngine?: AiAvatarTtsEngine
  audioUrl?: string
  resolution?: "720p" | "1080p" | "4k"
  aspectRatio?: "16:9" | "9:16"
  background?: { type: "color" | "image"; value?: string; url?: string }
  removeBackground?: boolean
  motionPrompt?: string
  expressiveness?: "high" | "medium" | "low"
  fit?: "cover" | "contain"
  outputFormat?: "mp4" | "webm"
  caption?: boolean
  captionStyle?: "default"
  workflowId?: string
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {
    speechMode: input.speechMode,
  }
  if (input.avatarSource !== undefined) body.avatarSource = input.avatarSource
  if (input.avatarId !== undefined) body.avatarId = input.avatarId
  if (input.imageUrl !== undefined) body.imageUrl = input.imageUrl
  if (input.engine !== undefined) body.engine = input.engine
  if (input.script !== undefined) body.script = input.script
  if (input.voiceId !== undefined) body.voiceId = input.voiceId
  if (input.voiceSpeed !== undefined) body.voiceSpeed = input.voiceSpeed
  if (input.pitch !== undefined) body.pitch = input.pitch
  if (input.volume !== undefined) body.volume = input.volume
  if (input.locale !== undefined) body.locale = input.locale
  if (input.ttsEngine !== undefined) {
    // Map the node's camelCase value fields → the backend's snake_case body.
    const e = input.ttsEngine
    if (e.engine_type === "elevenlabs") {
      const settings: Record<string, unknown> = { engine_type: "elevenlabs" }
      if (e.model !== undefined) settings.model = e.model
      if (e.stability !== undefined) settings.stability = e.stability
      if (e.similarityBoost !== undefined) settings.similarity_boost = e.similarityBoost
      if (e.style !== undefined) settings.style = e.style
      if (e.useSpeakerBoost !== undefined) settings.use_speaker_boost = e.useSpeakerBoost
      body.ttsEngine = settings
    } else if (e.engine_type === "fish") {
      const settings: Record<string, unknown> = { engine_type: "fish" }
      if (e.model !== undefined) settings.model = e.model
      if (e.stability !== undefined) settings.stability = e.stability
      if (e.similarity !== undefined) settings.similarity = e.similarity
      body.ttsEngine = settings
    } else {
      body.ttsEngine = { engine_type: "starfish" }
    }
  }
  if (input.audioUrl !== undefined) body.audioUrl = input.audioUrl
  if (input.resolution !== undefined) body.resolution = input.resolution
  if (input.aspectRatio !== undefined) body.aspectRatio = input.aspectRatio
  if (input.background !== undefined) body.background = input.background
  if (input.removeBackground !== undefined) body.removeBackground = input.removeBackground
  if (input.motionPrompt !== undefined) body.motionPrompt = input.motionPrompt
  if (input.expressiveness !== undefined) body.expressiveness = input.expressiveness
  if (input.fit !== undefined) body.fit = input.fit
  if (input.outputFormat !== undefined) body.outputFormat = input.outputFormat
  if (input.caption !== undefined) body.caption = input.caption
  if (input.captionStyle !== undefined) body.captionStyle = input.captionStyle
  if (input.userId !== undefined) body.userId = input.userId
  return apiJson("/v1/ai-avatar", {
    body,
    workflowId: true,
    label: "apiErr.startAIAvatarGeneration",
  })
}

export async function runCinematicAvatar(input: {
  prompt: string
  avatarLooks: string[]
  duration?: number
  autoDuration?: boolean
  aspectRatio?: "16:9" | "9:16" | "1:1"
  resolution?: "720p" | "1080p"
  enhancePrompt?: boolean
  /** Optional reference assets (images/videos/audio) guiding generation. The
   *  `type` is the internal media kind — the backend maps it to HeyGen's
   *  AssetUrl shape. Combined HeyGen caps (enforced backend-side): ≤3 videos,
   *  ≤9 images across avatar looks + image references. */
  references?: Array<{ type: "video" | "image" | "audio"; url: string }>
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {
    prompt: input.prompt,
    avatarLooks: input.avatarLooks,
  }
  if (input.duration !== undefined) body.duration = input.duration
  if (input.autoDuration !== undefined) body.autoDuration = input.autoDuration
  if (input.aspectRatio !== undefined) body.aspectRatio = input.aspectRatio
  if (input.resolution !== undefined) body.resolution = input.resolution
  if (input.enhancePrompt !== undefined) body.enhancePrompt = input.enhancePrompt
  if (input.references !== undefined && input.references.length > 0) body.references = input.references
  if (input.userId !== undefined) body.userId = input.userId
  return apiJson("/v1/cinematic-avatar", {
    body,
    workflowId: true,
    label: "apiErr.startCinematicAvatarGeneration",
  })
}

export async function lipSyncApi(
  imageUrl: string | undefined,
  audioUrl: string,
  prompt?: string,
  provider?: string,
  resolution?: string,
  userId?: string,
  opts: {
    videoUrl?: string
    audioDurationSec?: number
    guidanceScale?: number
    inferenceSteps?: number
    seed?: number
    fastMode?: boolean
    pads?: string
    smooth?: boolean
    fps?: number
    resizeFactor?: number
    enhancer?: string
    preprocess?: string
    still?: boolean
    poseStyle?: number
    expressionScale?: number
    enableDynamicDuration?: boolean
    disableMusicTrack?: boolean
    enableSpeechEnhancement?: boolean
    syncMode?: string
    temperature?: number
    activeSpeaker?: boolean
    // Volcengine video-to-video dubbing
    mode?: string
    separateVocal?: boolean
    openScenedet?: boolean
    alignAudio?: boolean
    alignAudioReverse?: boolean
    templStartSeconds?: number
  } = {},
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { audioUrl }
  if (imageUrl) body.imageUrl = imageUrl
  if (opts.videoUrl) body.videoUrl = opts.videoUrl
  if (prompt) body.prompt = prompt
  if (provider) body.provider = provider
  if (resolution) body.resolution = resolution
  if (userId) body.userId = userId
  if (opts.audioDurationSec !== undefined) body.audioDurationSec = opts.audioDurationSec
  if (opts.guidanceScale !== undefined) body.guidanceScale = opts.guidanceScale
  if (opts.inferenceSteps !== undefined) body.inferenceSteps = opts.inferenceSteps
  if (opts.seed !== undefined) body.seed = opts.seed
  if (opts.fastMode !== undefined) body.fastMode = opts.fastMode
  if (opts.pads !== undefined) body.pads = opts.pads
  if (opts.smooth !== undefined) body.smooth = opts.smooth
  if (opts.fps !== undefined) body.fps = opts.fps
  if (opts.resizeFactor !== undefined) body.resizeFactor = opts.resizeFactor
  if (opts.enhancer) body.enhancer = opts.enhancer
  if (opts.preprocess) body.preprocess = opts.preprocess
  if (opts.still !== undefined) body.still = opts.still
  if (opts.poseStyle !== undefined) body.poseStyle = opts.poseStyle
  if (opts.expressionScale !== undefined) body.expressionScale = opts.expressionScale
  if (opts.enableDynamicDuration !== undefined) body.enableDynamicDuration = opts.enableDynamicDuration
  if (opts.disableMusicTrack !== undefined) body.disableMusicTrack = opts.disableMusicTrack
  if (opts.enableSpeechEnhancement !== undefined) body.enableSpeechEnhancement = opts.enableSpeechEnhancement
  if (opts.syncMode !== undefined) body.syncMode = opts.syncMode
  if (opts.temperature !== undefined) body.temperature = opts.temperature
  if (opts.activeSpeaker !== undefined) body.activeSpeaker = opts.activeSpeaker
  if (opts.mode !== undefined) body.mode = opts.mode
  if (opts.separateVocal !== undefined) body.separateVocal = opts.separateVocal
  if (opts.openScenedet !== undefined) body.openScenedet = opts.openScenedet
  if (opts.alignAudio !== undefined) body.alignAudio = opts.alignAudio
  if (opts.alignAudioReverse !== undefined) body.alignAudioReverse = opts.alignAudioReverse
  if (opts.templStartSeconds !== undefined) body.templStartSeconds = opts.templStartSeconds
  return apiJson("/v1/lip-sync", {
    body,
    workflowId: true,
    label: "apiErr.startLipSyncGeneration",
  })
}

export async function generateMusicApi(prompt: string, provider?: string, duration?: number, genre?: string, mood?: string, instrumental?: boolean, lyrics?: string, referenceAudioUrl?: string, userId?: string, modelVersion?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { prompt }
  if (provider) body.provider = provider
  if (duration !== undefined) body.duration = duration
  if (genre) body.genre = genre
  if (mood) body.mood = mood
  if (instrumental !== undefined) body.instrumental = instrumental
  if (lyrics) body.lyrics = lyrics
  if (referenceAudioUrl) body.referenceAudioUrl = referenceAudioUrl
  if (userId) body.userId = userId
  if (modelVersion) body.modelVersion = modelVersion
  return apiJson("/v1/generate-music", {
    body,
    workflowId: true,
    label: "apiErr.startMusicGeneration",
  })
}

/** The sound of a video link, extracted by a job (`POST /v1/extract-youtube-audio`). An import of the link, so it carries a confirmation like the video download. */
export async function extractYouTubeAudioApi(youtubeUrl: string, options: DownloadAudioOptions = {}): Promise<{ jobId: string }> {
  return apiJson("/v1/extract-youtube-audio", {
    body: { youtubeUrl, ...(options.confirmationId !== undefined ? { confirmationId: options.confirmationId } : {}) },
    workflowId: true,
    label: "apiErr.startYouTubeAudioExtraction",
  })
}

export interface YouTubeOEmbedData {
  title: string
  thumbnail_url: string
  author_name: string
}

export async function fetchYouTubeOEmbed(url: string): Promise<YouTubeOEmbedData> {
  const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`)
  if (!res.ok) throw new Error(tx("apiErr.fetchYouTubeMetadata"))
  return res.json()
}

export interface Job {
  id: string
  status: string
  progress: number
  input_data: {
    type?: string
    prompt?: string
    provider?: string
    referenceImageUrls?: string[]
    imageUrl?: string
    videoUrl?: string
    audioUrl?: string
    text?: string
    [key: string]: unknown
  }
  output_data?: {
    imageUrl?: string
    videoUrl?: string
    audioUrl?: string
    script?: unknown
    // Non-fatal, user-facing notice on an otherwise-successful job (e.g. AI
    // Avatar audio auto-trimmed to the 600s cap). Read by the executor's
    // `extraOutputFields` extractor and surfaced as a banner on the node.
    warningMessage?: string
    [key: string]: unknown
  }
  error_message?: string
  /** The provider's own words for the failure (links cut to their host,
   *  secrets removed); null when the failure had none. Display only. */
  error_detail?: string | null
  /** Structured detail for a blocked job — a PROVIDER safety-filter block
   *  (after the backend's automatic retry) or a NODARO job-policy block.
   *  Discriminated on `kind`; see `JobErrorHint`. */
  error_hint?: JobErrorHint | null
  created_at: string
  started_at?: string
  completed_at?: string
  user_id?: string
  // Cost fields - returned differently based on user role:
  // Admin: provider, provider_cost, display_cost
  // Regular user: only cost (= display_cost)
  provider?: string              // Which provider was used (admin only)
  provider_cost?: number         // Actual cost from API response (admin only)
  display_cost?: number          // provider_cost with markup (admin only)
  cost?: number                  // What user pays (regular users)
  credits?: number | null        // Credits HELD when the job was accepted (all users); never changes — the job's own hold
  /** Credits actually charged once the hold settled (all users), the run's
   *  steps (child jobs) included — can be below `credits_held`. 0 when the
   *  run's own hold was refunded, plus any settled steps (a refunded Video
   *  Remake run whose reference and mask steps committed reads 165). null
   *  while the job's own hold is open (even with steps settled), with no
   *  reservation in the run, or when its steps could not be read (unknown). */
  credits_charged?: number | null
  /** The run's hold: the job's own plus its steps' (equals `credits` for a job with no steps). */
  credits_held?: number | null
  /** What went back from `credits_held` once every hold in the run settled; null until then. */
  credits_released?: number | null
  /** The hold's lifecycle: still held, charged, or refunded. */
  credit_status?: "reserved" | "committed" | "refunded" | null
  credits_actual?: number | null // Credits actually charged after anomaly correction (admin only)
  job_type?: string | null        // Job type (e.g. "generate-image")
  /** The surface that created the job ("mcp", "web", "cli", …). */
  source?: string | null
  /** Narrows `source`: for "mcp", the MCP client's name ("Claude", "ChatGPT"). */
  source_detail?: string | null
}

import type { JobQueueInfo } from "@nodaro/sdk/jobs"
export type { JobQueueInfo }

/**
 * Lean status shape returned by `GET /v1/jobs/:id/status`. Only the fields a
 * poll loop needs — skips `input_data` JSONB + cost/timestamp columns + the
 * public sanitize pass on the backend.
 */
export type JobStatusLean = {
  id: string
  /** `Job["status"]` is `string`, so `pending_review` needs no widening here.
   *  Treat it as IN-FLIGHT: a poll loop must keep polling (the job completes
   *  normally once a reviewer approves it) and must NOT read it as terminal. */
  status: Job["status"]
  progress?: number
  /** True while the reconcile system is self-healing this job (worker
   *  abandoned it post-provider; the cron will complete or refund it). */
  recovering?: boolean
  // Same shape as the full `Job.output_data` so existing poll-loop call sites
  // (`job.output_data?.imageUrl`, etc.) keep their precise field types.
  output_data?: Job["output_data"]
  error_message?: string
  /** See `Job.error_detail`. */
  error_detail?: string | null
  /** See `Job.error_hint`. */
  error_hint?: JobErrorHint | null
  /** When the job finished, on the server's clock (null until it has): a result the editor lands from it is stamped with it. */
  completed_at?: string | null
  /** Where the job stands in line, present only while its status is `queued`
   *  (waiting for a free concurrency slot). The node-owning poll funnel keeps
   *  it on the node as `queueInfo`, which the queue badge reads. */
  queue?: JobQueueInfo
}

/**
 * Poll-loop friendly status fetch. Use this (not `getJobStatus`) for in-flight
 * node polling — it hits the lean endpoint and returns far less wire/CPU cost.
 * Delegates to `nodaroClient.jobs.getStatus`.
 */
export async function getJobStatusLean(jobId: string): Promise<JobStatusLean> {
  const { data } = await nodaroClient.jobs.getStatus(jobId)
  return data as unknown as JobStatusLean
}

/** Delegates to `nodaroClient.jobs.get` (Phase 3 SDK dogfooding). */
export async function getJobStatus(jobId: string): Promise<Job> {
  const { data } = await nodaroClient.jobs.get(jobId)
  return data as Job
}

export async function getJobs(userId?: string, cursor?: string, limit?: number, filters?: { readonly source?: string }): Promise<{
  data: Job[]
  next: string | null
  previous: string | null
}> {
  const params = new URLSearchParams()
  if (userId) params.set("userId", userId)
  if (cursor) params.set("cursor", cursor)
  if (limit) params.set("limit", String(limit))
  if (filters?.source) params.set("source", filters.source)
  const url = params.toString() ? `/v1/jobs?${params.toString()}` : "/v1/jobs"
  return apiJson(url, {
    method: "GET",
    label: "apiErr.fetchJobs",
  })
}

export async function deleteJob(jobId: string): Promise<{ success: boolean }> {
  const authHeaders = await getAuthHeaders()
  const res = await fetch(`${API_BASE_URL}/v1/jobs/${jobId}`, {
    method: "DELETE",
    headers: authHeaders,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "exec.deleteJobFailed")
  }
  return { success: true }
}

export interface BatchJobStatus {
  id: string
  status: string
  /** `contentPolicyRewrites`: a Generate Video Pro job's disclosed prompt rewrites (`ContentPolicyRewriteEntry[]`), as the job stored them. */
  output_data: { imageUrl?: string; videoUrl?: string; audioUrl?: string; script?: unknown; contentPolicyRewrites?: unknown } | null
  error_message: string | null
  /** See `Job.error_detail`. */
  error_detail?: string | null
  /** See `Job.error_hint`. */
  error_hint?: JobErrorHint | null
}

export async function getBatchJobStatus(jobIds: string[]): Promise<BatchJobStatus[]> {
  if (jobIds.length === 0) return []

  let res: Response
  try {
    const authHeaders = await getAuthHeaders()
    res = await fetch(`${API_BASE_URL}/v1/jobs/batch-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ jobIds }),
    })
  } catch {
    // Network error (backend not running) - return empty silently
    return []
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.fetchBatchJobStatus")
  }
  const body = await res.json()
  return body.data
}

// --- Generic helpers ---

export interface WorkflowCharacterInfo {
  readonly workflowId: string
  readonly workflowName: string
  readonly characters: readonly CharacterDefinitionRaw[]
}

export interface CharacterDefinitionRaw {
  readonly id: string
  readonly name: string
  readonly type: "reference" | "description"
  readonly referenceImageUrl?: string
  readonly description?: string
}


export async function motionTransferApi(
  imageUrl: string,
  videoUrl: string,
  prompt?: string,
  characterOrientation?: "image" | "video",
  resolution?: "720p" | "1080p" | "480p" | "580p",
  userId?: string,
  provider?: "kling" | "kling-3.0" | "wan-animate-move" | "wan-animate-replace",
  backgroundSource?: "input_video" | "input_image",
  videoDuration?: number,
  negativePrompt?: string,
): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { imageUrl, videoUrl }
  if (prompt) body.prompt = prompt
  if (negativePrompt) body.negativePrompt = negativePrompt
  if (characterOrientation) body.characterOrientation = characterOrientation
  if (resolution) body.resolution = resolution
  if (userId) body.userId = userId
  if (provider) body.provider = provider
  if (backgroundSource) body.backgroundSource = backgroundSource
  if (videoDuration) body.videoDuration = videoDuration
  return apiJson("/v1/motion-transfer", {
    body,
    workflowId: true,
    label: "apiErr.startMotionTransfer",
  })
}

export async function videoUpscaleApi(opts: {
  videoUrl?: string
  /** Topaz: the output resolution (the frame's short side); Nodaro Video
   *  Upscale: the output box (1080p, 2k or 4k); Seedance 2.5 HD: "4k" for a
   *  4K finish (absent = 1080p, the request it always was). */
  targetResolution?: VideoUpscaleResolution
  /** Topaz: the output frame rate (15–60); absent = the source's own rate. */
  targetFps?: number
  /** Nodaro Video Upscale only: the mode the node is EXPLICITLY set to. Absent
   *  (a node that names none) is sent as absent, so the server picks the mode
   *  (Transparent, else Sharp where Transparent cannot serve the clip); an
   *  explicit mode is sent and honoured or refused, never swapped. */
  mode?: NodaroVideoUpscaleMode
  /** Legacy Topaz lever — sent only by a saved node that has no `targetResolution`. */
  upscaleFactor?: "1" | "2" | "4"
  userId?: string
  provider?: VideoUpscaleProvider
  /** VEO / Seedance 2.5 HD: the source generation's provider task id. */
  kieTaskId?: string
  /** Seedance 2.5 HD only: the draft's job id (alternative to kieTaskId). */
  sourceJobId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = {}
  if (opts.videoUrl) body.videoUrl = opts.videoUrl
  if (opts.targetResolution) body.targetResolution = opts.targetResolution
  else if (opts.upscaleFactor) body.upscaleFactor = opts.upscaleFactor
  if (typeof opts.targetFps === "number" && Number.isFinite(opts.targetFps)) body.targetFps = opts.targetFps
  if (isNodaroVideoUpscaleMode(opts.mode)) body.mode = opts.mode
  if (opts.userId) body.userId = opts.userId
  if (opts.provider) body.provider = opts.provider
  if (opts.kieTaskId) body.kieTaskId = opts.kieTaskId
  if (opts.sourceJobId) body.sourceJobId = opts.sourceJobId
  return apiJson("/v1/video-upscale", {
    body,
    workflowId: true,
    label: "apiErr.startVideoUpscale",
  })
}

// --- Video Depth ---

/** Start a Video Depth job. Levers are passed as the node holds them; the
 *  route coerces each to what the provider accepts (an unsupported one is
 *  dropped, never sent). */
export async function videoDepthApi(opts: {
  videoUrl: string
  provider?: VideoDepthProvider
  modelSize?: VideoDepthModelSize
  colormap?: VideoDepthColormap
  resolution?: VideoDepthResolution
  sideBySide?: boolean
  userId?: string
}): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { videoUrl: opts.videoUrl }
  for (const k of ["provider", "modelSize", "colormap", "resolution", "sideBySide", "userId"] as const) {
    if (opts[k] !== undefined) body[k] = opts[k]
  }
  return apiJson("/v1/video-depth", { body, workflowId: true, label: "apiErr.startVideoDepth" })
}

// --- Extend Video ---

export async function extendVideo(params: {
  // KIE-based providers (veo-extend, runway-extend) require kieTaskId + prompt; grok-extend
  // takes the upstream Grok task too (the server refuses a run without one) and its duration
  kieTaskId?: string
  prompt?: string
  negativePrompt?: string
  // LTX 2.3 Pro, the tail-recipe providers (seedance-2-5-extend, seedance-2-5-flash-extend, seedance-2-0-extend, kling-4-extend, gemini-omni-flash-1-2-extend) and pixverse-v6-extend require videoUrl; extendMode is LTX-only
  videoUrl?: string
  extendMode?: "start" | "end"
  duration?: number
  provider: string
  model?: string
  seeds?: number
  quality?: string
  // Catalog extend providers only (Seedance 2.5 Flash: 480p / 720p; Kling 4: 720p / 1080p; Gemini Omni Flash 1.2: 360p / 720p / 1080p / 4k; PixVerse V6: 360p / 540p / 720p / 1080p); generateAudio is Seedance's and PixVerse V6's
  resolution?: "360p" | "480p" | "540p" | "720p" | "1080p" | "4k"
  generateAudio?: boolean
  userId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/extend-video", {
    body: params,
    workflowId: true,
    label: "apiErr.startExtendVideo",
  })
}

// --- Video Retake (LTX 2.3 Pro) ---

export async function runVideoRetake(params: {
  videoUrl: string
  prompt?: string
  retakeStartTime: number
  retakeDuration: number
  retakeMode: "replace_audio" | "replace_video" | "replace_audio_and_video"
  aspectRatio: "16:9" | "9:16"
  fps: number
  generateAudio: boolean
  cameraMotion?: string
  userId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/video-retake", {
    body: params,
    workflowId: true,
    label: "apiErr.startVideoRetake",
  })
}

export async function faceSwapApi(params: {
  faceImageUrl: string
  videoUrl: string
  provider?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/face-swap", {
    body: params,
    workflowId: true,
    label: "apiErr.startFaceSwap",
  })
}

/** Text to Dialogue on Seed Audio 1.5 — POST /v1/text-to-dialogue with `provider: "seed-audio-1-5"`: one prompt for the scene. */
export async function seedAudioDialogueApi(params: {
  prompt: string
  referenceAudioUrls?: string[]
  referenceImageUrl?: string
  outputFormat?: SeedAudioOutputFormat
}): Promise<{ jobId: string }> {
  return apiJson("/v1/text-to-dialogue", {
    body: { provider: "seed-audio-1-5", ...params },
    workflowId: true,
    label: "apiErr.startDialogueGeneration",
  })
}

// --- Video SFX (Replicate MMAudio) ---

/**
 * Start a Video SFX generation (MMAudio via Replicate). The route generates
 * `versions` (1-4) synchronized SFX takes for the supplied video clip; each
 * take becomes its own `jobs` row so the user can audition them independently.
 *
 * Response shape (load-bearing — see `backend/src/routes/video-sfx.ts`):
 *
 *   versions === 1                   → { jobId: string }
 *   versions  >  1                   → { jobIds: string[] }
 *   a repeat of either               → the same, with `deduped: true`
 *
 * A repeat is a POST under an Idempotency-Key that already started a job:
 * it is answered with what that key started (one take by the core
 * `creditGuard` preHandler, `backend/src/middleware/credit-guard.ts`; several
 * by `backend/src/lib/keyed-batch-replay.ts`). The route NEVER reaches its own
 * handler in that case, so credits are not reserved twice and the worker is
 * not enqueued. Callers MUST treat this as success and attach polling to the
 * returned id(s) — showing an error here would be wrong: the user's original
 * click already succeeded.
 */
export async function videoSfx(payload: {
  videoUrl: string
  prompt?: string
  negativePrompt?: string
  cfgStrength?: number
  numSteps?: number
  seed?: number
  versions?: number
  /** Omitted: MMAudio. Seed Audio 1.5 also takes reference voices and the output format. */
  provider?: VideoSfxProvider
  referenceAudioUrls?: string[]
  outputFormat?: SeedAudioOutputFormat
}): Promise<{ jobId: string; jobIds?: string[]; deduped?: boolean }> {
  return apiJson("/v1/video-sfx", {
    body: payload,
    workflowId: true,
    label: "apiErr.startVideoSFX",
  })
}

// --- Generate Mask (Grounded SAM segmentation) ---

export async function generateMask(params: {
  imageUrl: string
  prompt: string
  threshold?: number
}): Promise<{ jobId: string }> {
  return apiJson("/v1/generate-mask", {
    body: params,
    workflowId: true,
    label: "apiErr.startMaskGeneration",
  })
}

/** Video Mask — POST /v1/video-mask. SAM 3 tracks the described subject
 *  through the clip; the job completes with a black-and-white mask video
 *  (`output_data.videoUrl`). Priced per clip length (the route measures it). */
export async function videoMaskApi(params: {
  videoUrl: string
  prompt: string
  threshold?: number
  provider?: VideoMaskProvider
  /** Hold the last mask where the subject is lost (default false). */
  holdLastMask?: boolean
  /** Ignore subjects smaller than this % of the frame height (default 0 = off). */
  minSubjectHeightPct?: number
  /** Ignore subjects larger than this % of the frame height (default 0 = off). */
  maxSubjectHeightPct?: number
  /** Keep only subjects whose bounding-box centre is inside these margins (% of the frame, 0–49 each; null = off). */
  zone?: VideoMaskZone | null
  /** Detect the subjects again in every shot (scene cuts found first; default false). */
  perShot?: boolean
  /** Also detect the subjects again every this many seconds (0 = off, the default, or 1–10). */
  redetectEverySec?: number
  userId?: string
}): Promise<{ jobId: string }> {
  const { userId, ...rest } = params
  const body: Record<string, unknown> = { ...rest }
  if (userId) body.userId = userId
  return apiJson("/v1/video-mask", {
    body,
    workflowId: true,
    label: "apiErr.startVideoMask",
  })
}

// --- Render Video (Remotion) ---

export async function renderVideoWithSceneGraph(params: {
  sceneGraph: Record<string, unknown>
  userId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/render-video/scene-graph", {
    body: params,
    workflowId: true,
    label: "apiErr.startSceneGraphVideoRender",
  })
}

export async function generateSceneGraph(params: {
  prompt: string
  assets: Array<{ id: string; type: "image" | "video" | "audio"; url: string; label?: string; durationSeconds?: number }>
  fps: number
  aspectRatio: string
  durationSeconds: number
  userId: string
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
}): Promise<{ jobId: string; sceneGraph: Record<string, unknown> }> {
  return apiJson("/v1/scene-graph/generate", {
    body: params,
    workflowId: true,
    label: "apiErr.sceneGraphGenerationFailed",
  })
}

// --- After Effects ---

export async function generateAfterEffects(params: {
  prompt: string
  inputVideoUrl: string
  fps: number
  width: number
  height: number
  durationSeconds: number
  userId: string
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
}): Promise<{ jobId: string; effectPlan: Record<string, unknown> }> {
  return apiJson("/v1/after-effects/generate", {
    body: params,
    workflowId: true,
    label: "apiErr.afterEffectsGenerationFailed",
  })
}

export async function renderVideoWithPlan(params: {
  planType: string
  plan: Record<string, unknown>
  userId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/render-video/plan", {
    body: params,
    workflowId: true,
    label: "apiErr.startPlanBasedVideoRender",
  })
}

// --- Lottie Overlay ---

export async function generateLottieOverlay(params: {
  prompt: string
  inputVideoUrl: string
  fps: number
  durationSeconds: number
  width?: number
  height?: number
  lottieAssets?: Array<{ id: string; url: string; name: string; durationSeconds?: number }>
  userId: string
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
}): Promise<{ jobId: string; overlayPlan: Record<string, unknown> }> {
  return apiJson("/v1/lottie-overlay/generate", {
    body: params,
    workflowId: true,
    label: "apiErr.lottieOverlayGenerationFailed",
  })
}

// --- 3D Title ---

export async function generate3DTitle(params: {
  prompt: string
  fps: number
  aspectRatio?: string
  width?: number
  height?: number
  durationSeconds: number
  backgroundColor?: string
  backgroundMediaUrl?: string
  userId: string
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
}): Promise<{ jobId: string; titlePlan: Record<string, unknown> }> {
  return apiJson("/v1/3d-title/generate", {
    body: params,
    workflowId: true,
    label: "apiErr.3dTitleGenerationFailed",
  })
}

// --- 3D Scene (previz) ---

/** One image/video reference forwarded to the 3D-scene authoring LLM. */
export interface Scene3DReferenceInput {
  id: string
  url: string
  kind: "image" | "video"
  role: "appearance" | "layout" | "motion"
  objectId?: string
  startSeconds?: number
  endSeconds?: number
}

/**
 * `POST /v1/3d-scene/generate` — queues an LLM job that authors a validated
 * scene revision. Returns only the job id; the plan arrives in the job's
 * `output_data.scenePlan` (see `pollScene3DJob`).
 */
export async function generate3DScene(params: {
  inputAssets?: readonly import("@nodaro/shared/scene3d").Scene3DInputAsset[]
  prompt: string
  durationSeconds?: number
  fps?: number
  aspectRatio?: string
  references?: readonly Scene3DReferenceInput[]
  /** Advanced lane selection — omitted or `"basic"` keeps the v1 LLM lane.
   *  Built by `resolveScene3DAuthoringEngine`, never hand-assembled. */
  engine?: "blender-cloud" | "blender-local"
  /** Scene schema versions this caller can read back (advanced lane only). */
  acceptedSceneSchemaVersions?: number[]
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  temperature?: number
  maxTokens?: number
  userId?: string
  nodeId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/3d-scene/generate", {
    body: params,
    workflowId: true,
    label: "apiErr.3dSceneGenerationFailed",
  })
}

/**
 * `POST /v1/3d-scene/edit` — derives a NEW revision from an existing one.
 *
 * Supply `prompt` for an instruction-driven edit (LLM) or `operations` for a
 * deterministic one (no LLM, no LLM credits) — never both. `expectedRevisionId`
 * is the stale-revision guard: the call is rejected when the scene has moved on.
 */
export async function edit3DScene(params: {
  scenePlan: Record<string, unknown>
  expectedRevisionId: string
  replaceReferences?: boolean
  /** Advanced lane selection — omitted or `"basic"` keeps the v1 LLM lane.
   *  Built by `resolveScene3DAuthoringEngine`, never hand-assembled. */
  engine?: "blender-cloud" | "blender-local"
  /** Scene schema versions this caller can read back (advanced lane only). */
  acceptedSceneSchemaVersions?: number[]
  prompt?: string
  operations?: readonly Record<string, unknown>[]
  references?: readonly Scene3DReferenceInput[]
  lockedObjectIds?: readonly string[]
  selectedObjectIds?: readonly string[]
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  temperature?: number
  maxTokens?: number
  userId?: string
  nodeId?: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/3d-scene/edit", {
    body: params,
    workflowId: true,
    label: "apiErr.3dSceneEditFailed",
  })
}

/**
 * The body both 3D Render Pro endpoints take.
 *
 * `source` is the strict union from the wire contract; the canvas builds it
 * with the SHARED builder so an in-browser run and a headless one mean the
 * same thing. Timing fields are omitted (not `undefined`) for a scene source
 * the user did not ask to re-time.
 */
export interface Pro3DRenderRequest {
  source: Pro3DRenderSource
  engine?: "blender-cloud" | "blender-local"
  durationSeconds?: number
  fps?: number
  aspectRatio?: string
  quality?: string
  style?: string
  maxRepairPasses?: number
  acceptedSceneSchemaVersions?: readonly number[]
  userId?: string
  nodeId?: string
}

/**
 * Quote a 3D Render Pro run, then start it: `POST /v1/pro-3d-render/quote`,
 * then `POST /v1/pro-3d-render` with the `quoteId` it answered.
 *
 * The run is admitted only when it is the request its quote priced, so both
 * requests send ONE body. The run settings (workflow, node, private, prompt
 * template) are taken once, here, before anything is awaited: taken per
 * request, the quote would use up the one-shot ones and the run would go out
 * without them — a different request, which the server refuses as a stale
 * quote (and which would otherwise have started a private run as a public one).
 *
 * `onQuote` gets the ceiling before the run is sent, so the node can show what
 * the run may cost. Quoting reserves nothing; the run answers with a job id
 * only, and its completed job's `output_data` carries both `scenePlan` and
 * `videoUrl`. The idempotency key is required: a retried submit of this
 * operation must not become a second paid run.
 */
export function startPro3DRender(
  params: Pro3DRenderRequest,
  idempotencyKey: string,
  onQuote?: (quote: Pro3DRenderQuote) => void,
): Promise<{ jobId: string }> {
  const body = withWorkflowId(params as unknown as Record<string, unknown>)
  return (async () => {
    const quote = await apiJson<Pro3DRenderQuote>("/v1/pro-3d-render/quote", {
      body,
      label: "apiErr.3dRenderProQuoteFailed",
    })
    onQuote?.(quote)
    return apiJson<{ jobId: string }>("/v1/pro-3d-render", {
      body: { ...body, quoteId: quote.quoteId },
      idempotencyKey,
      label: "apiErr.3dRenderProFailed",
    })
  })()
}

// --- Motion Graphics ---

export async function generateMotionGraphics(params: {
  prompt: string
  fps: number
  aspectRatio?: string
  width?: number
  height?: number
  durationSeconds: number
  backgroundColor?: string
  userId: string
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
  engine?: "elements" | "lottie"
  previousSids?: string[]
}): Promise<{
  jobId: string
  motionPlan?: Record<string, unknown>
  validationErrors?: string[]
  autoFixes?: string[]
}> {
  return apiJson("/v1/motion-graphics/generate", {
    body: params,
    workflowId: true,
    label: "apiErr.motionGraphicsGenerationFailed",
  })
}

// --- Prompt Helper ---

export async function wizardAnalyze(params: {
  nodeType: string
  prompt?: string
  provider?: string
  style?: string
  aspectRatio?: string
  duration?: number
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
  nodeContext?: {
    connectedInputTypes?: string[]
    referenceImageCount?: number
    referenceImageUrls?: string[]
    hasSourceVideo?: boolean
  }
  userPreference?: string
}): Promise<{
  jobId: string
  questions: Array<{
    category: string
    label: string
    options: Array<{ value: string; label: string; description?: string }>
    selected: string | string[] | null
    allowCustom: boolean
    multi?: boolean
  }>
}> {
  return apiJson("/v1/prompt-helper/wizard", {
    body: { action: "analyze" as const, ...params },
    workflowId: true,
    label: "apiErr.promptAnalysisFailed",
  })
}

export async function wizardGenerate(params: {
  nodeType: string
  provider?: string
  style?: string
  aspectRatio?: string
  duration?: number
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
  selections: Array<{ category: string; value: string; isCustom: boolean }>
  originalPrompt?: string
  nodeContext?: {
    connectedInputTypes?: string[]
    referenceImageCount?: number
    referenceImageUrls?: string[]
    hasSourceVideo?: boolean
  }
  userPreference?: string
}): Promise<{
  jobId: string
  prompt: string
  recommendedModel?: { provider: string; field: string; label: string; reason: string }
}> {
  return apiJson("/v1/prompt-helper/wizard", {
    body: { action: "generate" as const, ...params },
    workflowId: true,
    label: "apiErr.promptGenerationFailed",
  })
}

// --- LLM SSE Streaming (shared by AI Writer + LLM Chat) ---

async function llmStreamGeneric(
  endpoint: string,
  body: Record<string, unknown>,
  onToken: (token: string) => void,
  signal?: AbortSignal,
): Promise<{ jobId: string; generatedText: string }> {
  let collectedText = ""
  let jobId = ""

  // SSE streaming must bypass the Vite rewrite proxy (which buffers the
  // response body) and call the backend directly so tokens arrive in real-time.
  const sseBaseUrl = runtimeApiUrl()
  const payload = withWorkflowId(body)

  try {
    const { streamRequest } = await import("@/lib/sse-client")
    const authHeaders = await getAuthHeaders()

    for await (const event of streamRequest(endpoint, {
      body: payload,
      signal,
      baseUrl: sseBaseUrl || undefined,
      headers: authHeaders,
    })) {
      switch (event.type) {
        case "metadata":
          jobId = (event.data as Record<string, unknown>).jobId as string
          break
        case "token":
          collectedText += event.data as string
          onToken(event.data as string)
          break
        case "done": {
          const done = event.data as Record<string, unknown>
          return {
            jobId: (done.jobId as string) ?? jobId,
            generatedText: (done.generatedText as string) ?? collectedText,
          }
        }
        case "error": {
          const err = event.data as { code: string; message: string }
          throw new Error(err.message)
        }
      }
    }
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { jobId, generatedText: collectedText }
    }
    // A refusal before the stream opened (a 402 balance refusal: "Needs up to
    // N credits") is the API's own error body: worded like every other call's.
    if (err instanceof Error && err.name === "SseHttpError" && (err as { status?: number }).status === 402) {
      let json: Record<string, unknown> | null = null
      try {
        json = JSON.parse((err as { body?: string }).body ?? "") as Record<string, unknown>
      } catch {
        json = null
      }
      if (json && typeof json.error === "object") throwApiError(json, "apiErr.generateText")
    }
    throw err
  }

  throw new Error(tx("apiErr.streamEndedWithoutCompletion"))
}

/**
 * One schema-forced LLM call (`POST /v1/llm/structured`): the caller's own
 * system prompt and JSON Schema in, the validated object out. Billed under the
 * `llm-structured` feature at the chosen model and effort.
 */
export async function llmStructuredApi<T = unknown>(params: {
  system: string
  input: string
  jsonSchema: Record<string, unknown>
  schemaName?: string
  llmModel?: string
  reasoningEffort?: string
  signal?: AbortSignal
}): Promise<{ jobId: string; output: T }> {
  const body: Record<string, unknown> = { system: params.system, input: params.input, jsonSchema: params.jsonSchema }
  if (params.schemaName) body.schemaName = params.schemaName
  if (params.llmModel) body.llmModel = params.llmModel
  if (params.reasoningEffort) body.reasoningEffort = params.reasoningEffort
  return apiJson("/v1/llm/structured", { body, workflowId: true, label: "apiErr.structuredLlm", signal: params.signal })
}

/** One tool a podcast pack started: its own run, followed by its own job. */
export interface PodcastPackToolRun {
  readonly tool: string
  readonly jobId: string
  readonly executionId: string | null
}

/**
 * A podcast pack (`POST /v1/podcast-pack`): several podcast tools on one
 * recording, for one price by its length, each tool with its own settings
 * (`{}` for its defaults). Answers the pack's job and each tool's run.
 */
export async function podcastPack(params: { mediaUrls: string[]; tools: Record<string, Record<string, unknown>> }): Promise<{
  jobId: string
  tools?: PodcastPackToolRun[]
  notStarted?: Array<{ tool: string; error: { code: string; message: string } }>
}> {
  return apiJson("/v1/podcast-pack", { body: { mediaUrls: params.mediaUrls, tools: params.tools }, workflowId: true, label: "apiErr.podcastPack" })
}

export async function generateAIWriterStream(params: {
  systemPrompt: string
  userInput: string
  temperature: number
  maxTokens: number
  userId: string
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  onToken: (token: string) => void
  signal?: AbortSignal
}): Promise<{ jobId: string; generatedText: string }> {
  const { onToken, signal, ...body } = params
  return llmStreamGeneric("/v1/ai-writer/generate-stream", body, onToken, signal)
}

export async function llmChatStream(params: {
  systemPrompt: string
  userInput: string
  referenceImageUrls?: string[]
  referenceVideoUrls?: string[]
  referenceAudioUrls?: string[]
  /** Document links (PDF) — read only by a model whose caps say `file`. */
  referenceFileUrls?: readonly string[]
  temperature: number
  maxTokens: number
  userId: string
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  onToken: (token: string) => void
  signal?: AbortSignal
}): Promise<{ jobId: string; generatedText: string }> {
  const { onToken, signal, ...body } = params
  return llmStreamGeneric("/v1/llm-chat/generate-stream", body, onToken, signal)
}

// Stats types
export interface StatsResponse {
  totalExecutions: number
  successful: number
  failed: number
  cancelled: number
  pending: number
  processing: number
  failureRate: number
  avgImageTime: number | null
  avgVideoTime: number | null
}

export async function getStats(scope: "user" | "platform" = "user", userId?: string): Promise<{ data: StatsResponse }> {
  const params = new URLSearchParams()
  params.set("scope", scope)
  if (userId) params.set("userId", userId)

  return apiJson(`/v1/stats?${params.toString()}`, {
    method: "GET",
    label: "dash.failedFetchStats",
  })
}

// Cost summary types.
//
// `total_cost_usd` is OPTIONAL: the route emits it for admins only (USD is
// admin-only across api/sdk/mcp, key absent for everyone else). `null`
// keeps its own meaning, "the authority could not price this". `unit` is the
// registered provider's display unit and rides WITH the figures (H13): render
// a credit figure from this object next to THIS unit, never next to a label
// derived elsewhere.
export interface CostBreakdownItem {
  readonly node_type: string
  readonly model: string
  readonly runs: number
  readonly successful: number
  readonly failed: number
  readonly total_credits: number | null
  readonly total_cost_usd?: number | null
  readonly avg_credits_per_run: number | null
  readonly unavailable: number
}

export interface CostSummary {
  readonly total_credits: number | null
  readonly total_cost_usd?: number | null
  readonly unit?: string
  readonly total_jobs: number
  readonly unavailable: number
  readonly breakdown: readonly CostBreakdownItem[]
}

// Route cap per request (z.array(...).max(500)); ids are batched, never truncated.
export const COST_SUMMARY_BATCH_SIZE = 500

function roundUsd(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000
}

/** Combine per-batch summaries with the route's own (node_type, model) aggregation.
 *  Money is null-aware: a total stays null unless at least one summand was known —
 *  an unanswered lookup is never coalesced to 0 (§5.2 rule 1); `unavailable` is
 *  additive across batches. */
export function mergeCostSummaries(summaries: readonly CostSummary[]): CostSummary {
  const groups = new Map<string, CostBreakdownItem>()
  let creditsSum = 0, creditsKnown = false
  let usdSum = 0, usdKnown = false
  let total_jobs = 0, unavailable = 0
  // One authority answers every batch, so the first unit seen is the unit.
  let unit: string | undefined
  for (const s of summaries) {
    unit ??= s.unit
    if (s.total_credits != null) { creditsSum += s.total_credits; creditsKnown = true }
    if (s.total_cost_usd != null) { usdSum += s.total_cost_usd; usdKnown = true }
    total_jobs += s.total_jobs
    unavailable += s.unavailable
    for (const item of s.breakdown) {
      const key = `${item.node_type}::${item.model}`
      const acc = groups.get(key) ?? { ...item, runs: 0, successful: 0, failed: 0, total_credits: null as number | null, total_cost_usd: null as number | null, unavailable: 0 }
      groups.set(key, {
        ...acc,
        runs: acc.runs + item.runs,
        successful: acc.successful + item.successful,
        failed: acc.failed + item.failed,
        total_credits: item.total_credits != null ? (acc.total_credits ?? 0) + item.total_credits : acc.total_credits,
        total_cost_usd: item.total_cost_usd != null ? (acc.total_cost_usd ?? 0) + item.total_cost_usd : acc.total_cost_usd,
        unavailable: acc.unavailable + item.unavailable,
      })
    }
  }
  const breakdown = [...groups.values()]
    .map((e) => ({
      ...e,
      total_cost_usd: e.total_cost_usd != null ? roundUsd(e.total_cost_usd) : null,
      avg_credits_per_run: e.total_credits != null && e.runs > 0 ? Math.round(e.total_credits / e.runs) : null,
    }))
    .sort((a, b) => (b.total_credits ?? -1) - (a.total_credits ?? -1))
  return {
    total_credits: creditsKnown ? creditsSum : null,
    total_cost_usd: usdKnown ? roundUsd(usdSum) : null,
    ...(unit !== undefined ? { unit } : {}),
    total_jobs, unavailable, breakdown,
  }
}

export async function getBillingSurface(): Promise<BillingSurface> {
  const res = await apiJson<{ data: BillingSurface }>("/v1/billing/surface", {
    method: "GET",
    label: "apiErr.loadBillingSurface",
  })
  return res.data
}

/**
 * A failed `GET /v1/billing/plans` (or `GET /v1/billing/pricing-page`, which
 * answers by the same rule), its HTTP status kept (a refusal, 4xx, is an
 * answer, never retried) with the server's code and words, which a purchase it
 * refuses shows as they are.
 */
export class BillingPlansError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly serverMessage: string | undefined

  constructor(status: number, code?: string, serverMessage?: string, path = "/v1/billing/plans") {
    super(`GET ${path} answered ${status}`)
    this.name = "BillingPlansError"
    this.status = status
    this.code = code
    this.serverMessage = serverMessage
  }
}

/**
 * The pricing page's answer could not be used: it did not come in time, or it
 * came on another contract or in another shape. Not retried (a second wait
 * would only hold the page longer); the page shows the plans list's figures.
 */
export class PricingPageUnreadableError extends Error {
  readonly reason: "timeout" | "shape"

  constructor(reason: "timeout" | "shape") {
    super(reason === "timeout" ? "GET /v1/billing/pricing-page did not answer in time" : "GET /v1/billing/pricing-page answered in another shape")
    this.name = "PricingPageUnreadableError"
    this.reason = reason
  }
}

/**
 * How long the pricing page's answer is waited for (decided on 6 December
 * 2026, the time the hosted header's pricing block gives the same read).
 */
export const PRICING_PAGE_TIMEOUT_MS = 8_000

/** A public billing read: its answer, or a {@link BillingPlansError} with the server's code and words. */
async function readBillingList<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, { method: "GET", headers: await getAuthHeaders(), signal })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown } } | null
    const code = typeof body?.error?.code === "string" ? body.error.code : undefined
    const message = typeof body?.error?.message === "string" ? body.error.message : undefined
    throw new BillingPlansError(res.status, code, message, path)
  }
  return (await res.json()) as T
}

/**
 * `GET /v1/billing/plans`: the plans and packs this deployment sells, with their
 * Stripe price ids (public; the same for every caller). A checkout sends only
 * these ids (ee/lib/plan-price-ids.ts); without the list, a purchase says it is
 * unavailable.
 */
export async function getBillingPlans(): Promise<BillingPlansResult> {
  return readBillingList<BillingPlansResult>("/v1/billing/plans")
}

/**
 * `GET /v1/billing/pricing-page`: everything a pricing page shows (the plans
 * with their prices, credits and what each includes, the free plan, the packs
 * and the custom amount), read on the server from what charges and grants it.
 * Public, Cloud only, answered by the same rule as the plans list. Waited for
 * {@link PRICING_PAGE_TIMEOUT_MS}, and used only on its contract and in its
 * shape (`lib/pricing-page-schema.ts`): otherwise a {@link PricingPageUnreadableError}.
 */
export async function getPricingPage(): Promise<PricingPage> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PRICING_PAGE_TIMEOUT_MS)
  try {
    // The shape check (and zod with it) loads with the one page that asks, never with this module.
    const [body, { readPricingPage }] = await Promise.all([readBillingList<unknown>("/v1/billing/pricing-page", controller.signal), import("./pricing-page-schema")])
    const page = readPricingPage(body)
    if (!page) throw new PricingPageUnreadableError("shape")
    return page
  } catch (err) {
    if (controller.signal.aborted) throw new PricingPageUnreadableError("timeout")
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export async function getBillingAccount(): Promise<BillingAccount | null> {
  const res = await apiJson<{ data: BillingAccount | null }>("/v1/billing/account", {
    method: "GET",
    label: "apiErr.loadBillingAccount",
  })
  return res.data
}

export async function getWorkflowCostSummary(jobIds: readonly string[]): Promise<{ data: CostSummary }> {
  if (jobIds.length === 0) {
    return { data: { total_credits: null, total_cost_usd: null, total_jobs: 0, unavailable: 0, breakdown: [] } }
  }
  const batchCount = Math.ceil(jobIds.length / COST_SUMMARY_BATCH_SIZE)
  // Promise.all: one failed batch fails the call — never a partial total.
  const results = await Promise.all(
    Array.from({ length: batchCount }, (_, i) =>
      apiJson<{ data: CostSummary }>("/v1/jobs/cost-summary", {
        body: { jobIds: jobIds.slice(i * COST_SUMMARY_BATCH_SIZE, (i + 1) * COST_SUMMARY_BATCH_SIZE) },
        label: "cost.loadError",
      }),
    ),
  )
  return { data: mergeCostSummaries(results.map((r) => r.data)) }
}

/**
 * Delegates to `nodaroClient.jobs.cancel` (Phase 3 SDK dogfooding).
 * The legacy `userId` parameter is unused — the backend derives ownership
 * from the auth token; left for back-compat with existing callers.
 */
export async function cancelJob(
  jobId: string,
  _userId?: string,
): Promise<{ success: boolean; cancelled: number; inFlight?: boolean }> {
  // `inFlight: true` means the external provider call already went out and the
  // job can't be killed — it runs to completion and lands in My Library, while
  // the canvas detaches the result (see Discard run / shouldAbandonNode).
  return nodaroClient.jobs.cancel(jobId) as Promise<{ success: boolean; cancelled: number; inFlight?: boolean }>
}

export async function cancelAllJobs(userId: string): Promise<{ success: boolean; cancelled: number }> {
  return apiJson("/v1/jobs/cancel-all", {
    body: { userId },
    label: "dash.failedCancelJobs",
  })
}

// ============================================================
// Media Library
// ============================================================

export interface LibraryAsset {
  id: string
  /** `model3d` (decided 2026-12-27): a 3D model file, a download with no picture or preview. */
  type: "image" | "video" | "audio" | "model3d"
  filename: string
  mimeType: string
  sizeBytes: number
  url: string
  thumbnailUrl: string | null
  metadata: Record<string, unknown>
  isLibraryItem: boolean
  uploadSource: string
  /** The job that made the file, when known (null for an upload). */
  jobId?: string | null
  createdAt: string
}

export async function getLibraryAssets(params: {
  userId: string
  type?: string
  search?: string
  limit?: number
  cursor?: string
  owned?: boolean
}): Promise<{ data: LibraryAsset[]; nextCursor: string | null; totalCount?: number }> {
  const qs = new URLSearchParams({ userId: params.userId })
  if (params.type && params.type !== "all") qs.set("type", params.type)
  if (params.search) qs.set("search", params.search)
  if (params.limit) qs.set("limit", String(params.limit))
  if (params.cursor) qs.set("cursor", params.cursor)
  if (params.owned) qs.set("owned", "true")

  return apiJson<{ data: LibraryAsset[]; nextCursor: string | null; totalCount?: number }>(`/v1/library?${qs.toString()}`, {
    method: "GET",
    label: "apiErr.fetchLibraryAssets",
  })
}

/**
 * Asks the server the pixel size of stored pictures by address (`POST /v1/uploads/image-sizes`): the one way
 * the session's size registry asks. Answers nothing when the request fails; an address is then asked again later.
 */
async function fetchStoredImageSizes(urls: readonly string[], signal?: AbortSignal): Promise<readonly StoredImageSizeAnswer[]> {
  const res = await fetch(`${API_BASE_URL}/v1/uploads/image-sizes`, {
    method: "POST",
    // The registry ends a lookup that takes too long (lib/stored-image-sizes.ts).
    signal,
    headers: { ...(await getAuthHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify({ urls }),
  })
  if (!res.ok) throw new Error(`image sizes: HTTP ${res.status}`)
  const json = (await res.json()) as { data?: unknown }
  return Array.isArray(json.data) ? (json.data as StoredImageSizeAnswer[]) : []
}
setStoredImageSizeFetcher(fetchStoredImageSizes)

export async function deleteLibraryAsset(
  assetId: string,
  userId: string,
): Promise<{ success: boolean }> {
  return apiJson(
    `/v1/library/${assetId}?userId=${encodeURIComponent(userId)}&permanent=true`,
    { method: "DELETE", label: "apiErr.deleteAsset" },
  )
}

export async function removeLibraryAsset(
  assetId: string,
  userId: string,
): Promise<{ success: boolean }> {
  return apiJson(
    `/v1/library/${assetId}?userId=${encodeURIComponent(userId)}`,
    { method: "DELETE", label: "assetlib.removeFailed" },
  )
}

export async function promoteToLibrary(
  assetId: string,
  userId: string,
): Promise<{ success: boolean }> {
  return apiJson(`/v1/library/${assetId}/promote`, {
    body: { userId },
    label: "apiErr.promoteAsset",
  })
}

export async function demoteFromLibrary(
  assetId: string,
  userId: string,
): Promise<{ success: boolean }> {
  return apiJson(
    `/v1/library/${assetId}/demote`,
    { body: { userId }, label: "apiErr.demoteAsset" },
  )
}

export async function saveGeneratedToLibrary(params: {
  userId: string
  url: string
  type: "image" | "video" | "audio"
  filename?: string
  metadata?: Record<string, unknown>
  isLibraryItem?: boolean
}): Promise<{ data: { id: string; isLibraryItem: boolean } }> {
  return apiJson("/v1/library/save-generated", {
    body: params,
    workflowId: true,
    label: "assetlib.saveFailed",
  })
}

// ============================================================
// Credits API
// ============================================================

export interface UserBalance {
  smartAnalysis?: boolean
  analysisOffers?: { smartCeiling: number | null; freePrompt: boolean }
  /** Present only when the free-credit video limits apply (the account never
   *  paid): the editor locks the video options the server would refuse. */
  freeVideoLimits?: { enabled: boolean; maxSeconds: number }
  total: number
  subscription: number
  topup: number
  dailySpent: number
  dailyLimit: number | null
  monthlyAllocation: number
  /** Stored billing tier. Display should prefer `effectiveTier`. */
  tier: string
  /** Derived entitlement tier: "payg" when stored-free with purchased credits. */
  effectiveTier: string
  features: Record<string, unknown>
  periodEnd: string | null
  /** Credits earned for app usage (free tier only — earned by running flows) */
  appCreditsAllowance: number
  /**
   * Free signup grant state. 'withheld' = the account works but the grant did
   * not land; the activation banner shows. Absent on builds/deploys that
   * predate the gate.
   */
  freeGrantState?: "unclaimed" | "granted" | "withheld" | "revoked"
  /** Withheld only because the browser could not be measured: a reload in a regular browser judges the account again. */
  freeGrantNotice?: "browser_unmeasured"
  /**
   * Welcome credits opt-in. PRESENT only while the offer is switched on —
   * absent means no popup, no banner, no block. `popupDue`: the popup should
   * open by itself now (decided by the server; absent from a server before
   * it, which sent `popupSeen` alone). `popupSeen`: `!popupDue`, for clients
   * released before `popupDue`. `consentPending`: granted through the Chrome
   * extension, email consent still owed; creation is blocked until given.
   * `credits`: what a claim grants — the figure the popup and banner show.
   */
  welcomeOffer?: { popupDue?: boolean; popupSeen: boolean; consentPending: boolean; credits: number }
  /**
   * When the account's first generation completed (its earliest completed
   * job), ISO-8601 UTC. `null`: none yet. Absent: not known (the read failed,
   * or an older server) — never read absent as `null`.
   */
  firstGenerationAt?: string | null
  /**
   * Track A — the requester's per-user allowance on a deployment-payer
   * instance, in RAW Nodaro credits. `total` is deliberately NOT overloaded
   * to carry it: three unrelated surfaces read that field and mean the
   * personal wallet by it.
   *
   * ABSENT on mainline (the key never travels). PRESENT and `null` under a
   * payer when no allowance applies — the caller IS the payer (D13: it holds
   * the real credits, not an allocation), or the figure was unavailable. It is
   * NOT null merely because enforcement is off: under ruling R-A the allowance
   * is VISIBLE from the moment a payer exists and only BINDS once the
   * deployment flips `billing.allowances`, which `allowance.enforced` reports.
   * On null a gate uses `total` — for the payer that IS a live wallet, and
   * reading null as "remaining 0" would refuse the runs of the account that
   * owns the pool. On a PRESENT but unenforced allowance no client gate runs at
   * all: `total` there is the frozen grant, so the server is the only refuser.
   *
   * Never branch on this field by hand — `spendableCredits()` is the one place
   * that turns it into a gate figure or a displayed one.
   */
  allowance?: CreditAllowance | null
  externalWallet?: { available: number | null }
  /**
   * The same figures in the deployment's own unit, converted by the server;
   * absent where no unit is configured (and on the billing account's own read
   * under a single payer). Render these as they are, never `creditUnits` them
   * again: `lib/spendable-credits.ts :: spendableDisplayFigure` picks the
   * headline, `lib/credit-units.ts :: displayUnitLabel` words its unit.
   */
  display?: BalanceDisplay
}

export interface CreditCheckResult {
  allowed: boolean
  error?: string
  balance?: number
  required?: number
  creditCost?: number
  dailyLimit?: number
  dailySpent?: number
}

export async function getUserCredits(userId: string): Promise<{ data: UserBalance }> {
  return apiJson(`/v1/user/credits?userId=${encodeURIComponent(userId)}`, {
    method: "GET",
    label: "apiErr.getCredits",
  })
}

export async function checkCredits(userId: string, model: string): Promise<{ data: CreditCheckResult }> {
  const authHeaders = await getAuthHeaders()
  const res = await fetch(`${API_BASE_URL}/v1/credits/check?userId=${encodeURIComponent(userId)}&model=${encodeURIComponent(model)}`, {
    headers: authHeaders,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.checkCredits")
  }
  return res.json()
}

export async function getModelCreditCost(model: string): Promise<{ data: { model: string; creditCost: number; estimate?: true } }> {
  const authHeaders = await getAuthHeaders()
  const res = await fetch(`${API_BASE_URL}/v1/credits/model-cost?model=${encodeURIComponent(model)}`, {
    headers: authHeaders,
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.getModelCost")
  }
  return res.json()
}

export interface BatchModelCreditCosts {
  /** The charged price of every id the server prices. */
  data: Record<string, number>
  /** Ids priced nowhere on this instance — a speech model's unit row while
   *  length pricing is off, an unseeded admin row. A client that sees an id
   *  here quotes without it (the flat row) and need not ask again. */
  missing: string[]
  /** The ids whose figure is an ESTIMATE — a metered LLM call's price key
   *  (`llmPriceKey`), charged its actual usage after the run. Shown with a
   *  leading `≈`. Absent when the server sent none (no metered key asked, or
   *  metered pricing rolled back — then those keys are in `missing`). */
  estimates?: string[]
  /** Why a metered key cannot be priced (`llm_model_unpriced`): the run would
   *  be refused, so no price is shown for it. */
  errorCodes?: Record<string, { code: string; message: string }>
}

export async function getBatchModelCreditCosts(models: string[]): Promise<Record<string, number>> {
  return (await fetchBatchModelCreditCosts(models)).data
}

export async function fetchBatchModelCreditCosts(models: string[]): Promise<BatchModelCreditCosts> {
  const res = await fetch(`${API_BASE_URL}/v1/credits/model-costs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ models }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.getModelCosts")
  }
  const body = await res.json() as {
    data: Record<string, number>
    // Per-model fault isolation: identifiers with no pricing row in
    // model_pricing AND no STATIC_CREDIT_COSTS entry are reported here
    // instead of 503'ing the batch. Anything in `missing` is undisplayable
    // until an operator seeds it; the credit-guard hard-fail still triggers
    // at Run time. Surface to devtools so it's not silent.
    missing?: string[]
    errors?: string[]
    estimates?: string[]
    errorCodes?: Record<string, { code: string; message: string }>
  }
  if (body.missing?.length) {
    console.warn(
      `[credits] model-costs: ${body.missing.length} unpriced identifier(s) — operator must seed: ${body.missing.join(", ")}`,
    )
  }
  if (body.errors?.length) {
    console.error(
      `[credits] model-costs: lookup failed for ${body.errors.length} identifier(s): ${body.errors.join(", ")}`,
    )
  }
  return {
    data: body.data,
    missing: body.missing ?? [],
    ...(body.estimates?.length ? { estimates: body.estimates } : {}),
    ...(body.errorCodes && Object.keys(body.errorCodes).length > 0 ? { errorCodes: body.errorCodes } : {}),
  }
}

// ============================================================
// Billing API
// ============================================================

export interface SubscriptionInfo {
  id: string
  stripe_subscription_id: string
  tier: string
  status: string
  stripe_price_id: string
  current_period_start: string | null
  current_period_end: string | null
  // Scheduled-cancellation state (synced from Stripe by the webhook). Status
  // stays "active" until the period ends; newer Stripe API versions express a
  // portal cancel as `cancel_at` with `cancel_at_period_end` still false —
  // derive "scheduled" via getScheduledCancelDate() in @/ee/lib/subscription.
  cancel_at_period_end: boolean | null
  cancel_at: string | null
  canceled_at: string | null
}

export interface TransactionRecord {
  id: string
  stripe_transaction_id: string
  type: "subscription" | "topup"
  amount_usd: number
  credits_granted: number
  tier: string | null
  created_at: string
  /** Stripe hosted receipt link (captured at provisioning; null for older
   *  rows and non-Stripe entries like admin comps). */
  receipt_url?: string | null
}

export async function getSubscription(userId: string): Promise<SubscriptionInfo | null> {
  const authHeaders = await getAuthHeaders()
  const res = await fetch(
    `${API_BASE_URL}/v1/billing/subscription?userId=${encodeURIComponent(userId)}`,
    { headers: authHeaders }
  )
  if (!res.ok) return null
  const json = await res.json()
  // An account with no subscription is answered `{ data: null, effectiveTier }`.
  // That is "none": the answer itself is never a subscription.
  return json.data ?? null
}

/**
 * Whether the server says a first month's price is this account's to take
 * (`firstMonthEligible`). False on any answer that does not say so: a price a
 * checkout would not honour is never shown.
 */
export async function getFirstMonthEligible(userId: string): Promise<boolean> {
  const res = await fetch(`${API_BASE_URL}/v1/billing/subscription?userId=${encodeURIComponent(userId)}`, { headers: await getAuthHeaders() })
  if (!res.ok) return false
  return ((await res.json()) as { firstMonthEligible?: unknown }).firstMonthEligible === true
}

export async function getTransactions(userId: string): Promise<TransactionRecord[]> {
  const authHeaders = await getAuthHeaders()
  const res = await fetch(
    `${API_BASE_URL}/v1/billing/transactions?userId=${encodeURIComponent(userId)}`,
    { headers: authHeaders }
  )
  if (!res.ok) return []
  const json = await res.json()
  return json.data ?? json ?? []
}

export async function getManageSubscriptionUrl(userId: string): Promise<string | null> {
  const res = await fetch(`${API_BASE_URL}/v1/billing/manage-subscription`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify({ userId }),
  })
  if (!res.ok) {
    // A paused account is told so in its own words; any other refusal stays "no portal".
    const refusal = billingRefusalError(await res.json().catch(() => null), "billing.portalFailed")
    if (refusal instanceof PurchaseLockedError) throw refusal
    return null
  }
  const json = await res.json()
  return json.data?.url ?? json.url ?? null
}

/**
 * An upgrade that waits on its payment (`plan_change_payment_required`): the
 * plan changes once the invoice at `invoiceUrl` is paid.
 */
export class PlanChangePaymentRequiredError extends Error {
  constructor(message: string, readonly invoiceUrl: string | null) {
    super(message)
    this.name = "PlanChangePaymentRequiredError"
  }
}

export async function changePlan(
  userId: string,
  newPriceId: string
): Promise<{ subscriptionId: string; tier: string }> {
  const res = await fetch(`${API_BASE_URL}/v1/billing/change-plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify({ userId, newPriceId }),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: unknown }
    const raw = body.error
    const envelope = raw && typeof raw === "object" ? (raw as { code?: unknown; message?: unknown; invoiceUrl?: unknown }) : null
    const serverMessage = typeof raw === "string" ? raw : typeof envelope?.message === "string" ? envelope.message : undefined
    const code = typeof envelope?.code === "string" ? envelope.code : undefined
    const message = apiErrorMessage({ code, serverMessage, fallbackKey: "apiErr.changePlan" })
    if (code === "plan_change_payment_required") {
      throw new PlanChangePaymentRequiredError(message, typeof envelope?.invoiceUrl === "string" ? envelope.invoiceUrl : null)
    }
    if (code === "purchase_locked") throw new PurchaseLockedError(message)
    throw new Error(message)
  }
  const json = await res.json()
  return (json as Record<string, unknown>).data as { subscriptionId: string; tier: string }
}

export async function createCheckoutSession(params: {
  priceId: string
  mode?: "subscription" | "payment"
  /** Opened from an embedded iframe → return to the no-auth /checkout-complete page. */
  embedded?: boolean
  /** The visit's Google Analytics ids (lib/analytics), kept on the payment so its completion is reported against this visit. */
  gaClientId?: string
  gaSessionId?: string
}): Promise<string> {
  const res = await fetch(`${API_BASE_URL}/v1/billing/create-checkout-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(params),
  })
  if (!res.ok) throw billingRefusalError(await res.json().catch(() => null), "apiErr.createCheckoutSession")
  const json = await res.json()
  return (json as Record<string, unknown>).data
    ? ((json as Record<string, unknown>).data as { url: string }).url
    : (json as { url: string }).url
}

export async function createLoadSession(params: {
  amountUsd: number
  /** Opened from an embedded iframe → return to the no-auth /checkout-complete page. */
  embedded?: boolean
  /** The visit's Google Analytics ids, as createCheckoutSession. */
  gaClientId?: string
  gaSessionId?: string
}): Promise<{ url: string; credits: number }> {
  const res = await fetch(`${API_BASE_URL}/v1/billing/create-load-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(params),
  })
  if (!res.ok) throw billingRefusalError(await res.json().catch(() => null), "apiErr.createLoadSession")
  const json = await res.json()
  return (json as { data: { url: string; credits: number } }).data
}

export interface AutoRechargeConfig {
  enabled: boolean
  thresholdCredits: number | null
  amountUsd: number | null
  failureCount: number
  lastAttemptAt: string | null
  hasSavedCard: boolean
}

export async function getAutoRecharge(): Promise<AutoRechargeConfig> {
  const res = await fetch(`${API_BASE_URL}/v1/billing/auto-recharge`, {
    headers: await getAuthHeaders(),
  })
  if (!res.ok) throw new Error(tx("apiErr.loadAutoRechargeSettings"))
  return ((await res.json()) as { data: AutoRechargeConfig }).data
}

export async function updateAutoRecharge(params: {
  enabled: boolean
  thresholdCredits?: number
  amountUsd?: number
}): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/billing/auto-recharge`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(params),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(apiErrorMessage({ serverMessage: (err as Record<string, string>).error, fallbackKey: "apiErr.updateAutoRechargeSettings" }))
  }
}

// ============================================================
// Voices (ElevenLabs)
// ============================================================

export interface ElevenLabsVoice {
  voice_id: string
  name: string
  preview_url: string
  gender: string
  accent: string
  age: string
  description: string
  use_case: string
  category: string
}

export interface VoicesResponse {
  voices: ElevenLabsVoice[]
  /** True when the server has no ELEVENLABS_API_KEY — the list is the static
   *  built-in set (no previews, no personal voices) and `hint` says so. */
  keyMissing?: boolean
  hint?: string
}

/**
 * `GET /v1/voices/account`: the voices of the ElevenLabs account the
 * deployment's key belongs to (cloned, generated, professional). Listed only
 * where the key is the operator's own (a self-hosted install, by default);
 * elsewhere `enabled` is false and the list empty.
 */
export interface AccountVoicesResponse {
  enabled: boolean
  voices: ElevenLabsVoice[]
}

export async function getAccountVoices(): Promise<AccountVoicesResponse> {
  const res = await fetch(`${API_BASE_URL}/v1/voices/account`, {
    headers: await getAuthHeaders(),
  })
  // A server that predates the route, or a read that failed: no such voices.
  if (!res.ok) return { enabled: false, voices: [] }
  const body = (await res.json()) as Partial<AccountVoicesResponse>
  return { enabled: body.enabled === true, voices: body.voices ?? [] }
}

export async function getVoices(): Promise<VoicesResponse> {
  const res = await fetch(`${API_BASE_URL}/v1/voices`)
  if (!res.ok) {
    throw new Error(tx("apiErr.fetchVoices"))
  }
  return (await res.json()) as VoicesResponse
}

// ---------------------------------------------------------------------------
// HeyGen catalog — avatar looks + voices (public endpoints)
// ---------------------------------------------------------------------------

/** A single photo-avatar look from /v3/avatars/looks (photo_avatar type only). */
export interface HeygenAvatar {
  avatarId: string
  groupId?: string
  name: string
  gender: string
  previewImageUrl: string
  defaultVoiceId?: string
  preferredOrientation?: string
  /** Engine IDs this avatar supports, e.g. ["avatar_v", "avatar_iv"].
   *  Absent / empty means the backend didn't return engine metadata — treat as
   *  IV-only for filtering purposes (stock avatars often lack the field). */
  supportedEngines?: string[]
  /** "public" = HeyGen's preset library; "private" = the account's own looks
   *  (listed first, and what the picker's "Custom" filter means). Absent from
   *  servers that predate the split. */
  ownership?: "public" | "private"
  /** Only the account's own looks have a lifecycle: absent = ready to use;
   *  "processing" = HeyGen is still building it; "failed" = it never will be. */
  status?: "processing" | "failed"
}

/** A single voice from HeyGen's public voice library (the server reads
 *  GET /v3/models/audio/voices; /v2/voices was retired). */
export interface HeygenVoice {
  voiceId: string
  name: string
  /** English display name of the language ("English"); "" when unknown. */
  language: string
  gender: string
  previewAudio: string
  /** HeyGen's v3 voice list no longer reports these three; a current server
   *  sends them as false. */
  supportPause: boolean
  emotionSupport: boolean
  supportLocale: boolean
}

/**
 * What the client already holds of a catalog generation — the server answers
 * with only the items AFTER `offset` when the generation still matches.
 */
export interface HeygenCatalogSince {
  offset: number
  generation: string
}

/**
 * One answer from a HeyGen catalog route. The server fills its catalog
 * progressively (HeyGen pages it — ≈140 pages for the ≈7,000 photo avatars;
 * a cold fill takes about a minute and a half), so an answer may be PARTIAL:
 * `complete:false` means "here is what has arrived so far — ask again".
 * Answers are DELTAS: `items` starts at `offset` within `generation`; a
 * client sends back its `{ offset, generation }` and appends what it gets
 * (see heygen-catalog.ts). A generation change (server refresh / restart)
 * comes back at offset 0. `limit` bounds one answer so a warm list streams
 * in chunks — `total` says how far the server's list goes.
 */
export interface HeygenCatalogPage<T> {
  items: T[]
  offset: number
  total: number
  complete: boolean
  generation: string
}

async function fetchHeygenCatalog<T>(
  path: string,
  field: "avatars" | "voices",
  since?: HeygenCatalogSince,
  limit?: number,
  signal?: AbortSignal,
): Promise<HeygenCatalogPage<T>> {
  const params = new URLSearchParams()
  if (since) {
    params.set("offset", String(since.offset))
    params.set("generation", since.generation)
  }
  if (limit && limit > 0) params.set("limit", String(limit))
  const qs = params.toString()
  const res = await fetch(`${API_BASE_URL}${path}${qs ? `?${qs}` : ""}`, { signal })
  if (!res.ok) {
    throw new Error(tx(field === "avatars" ? "apiErr.heygenAvatars" : "apiErr.heygenVoices"))
  }
  const body = (await res.json()) as Record<string, unknown>
  const raw = body[field]
  const items = Array.isArray(raw) ? (raw as T[]) : []
  const offset = typeof body.offset === "number" && body.offset >= 0 ? body.offset : 0
  return {
    items,
    offset,
    total: typeof body.total === "number" ? body.total : offset + items.length,
    // A server that predates progressive answers sends whole lists only.
    complete: body.complete !== false,
    generation: typeof body.generation === "string" ? body.generation : "",
  }
}

/**
 * Fetches the HeyGen photo-avatar looks known to the server right now (from
 * `since.offset` on when the generation matches). Public endpoint — no auth
 * required. `items` is [] when HEYGEN_API_KEY is not configured on the server
 * (with `complete:true` — nothing more will come).
 */
export function getHeygenAvatarCatalog(
  since?: HeygenCatalogSince,
  limit?: number,
  signal?: AbortSignal,
): Promise<HeygenCatalogPage<HeygenAvatar>> {
  return fetchHeygenCatalog<HeygenAvatar>("/v1/heygen/avatars", "avatars", since, limit, signal)
}

/**
 * The account's OWN (private) HeyGen looks — a small list, always whole, that
 * the server refreshes every couple of minutes. Public endpoint — no auth
 * required. `[]` on a keyless install, and `[]` (never an error) on a server
 * that predates the split — it answers 401/404 for the unknown route and
 * includes private looks in the main list instead.
 */
export async function getHeygenPrivateAvatars(): Promise<HeygenAvatar[]> {
  const res = await fetch(`${API_BASE_URL}/v1/heygen/avatars/private`)
  if (!res.ok) return []
  const body = (await res.json().catch(() => null)) as { avatars?: unknown } | null
  return Array.isArray(body?.avatars) ? (body.avatars as HeygenAvatar[]) : []
}

/** What one catalog did on a manual refresh (see `refreshHeygenCatalog`). */
export type HeygenCatalogRefreshOutcome =
  | "started"          // a fill is running in the background; pickers pick it up on their next poll
  | "already-running"  // this server is already refreshing it
  | "locked-elsewhere" // another server of this environment is refreshing it
  | "adopted"          // a newer shared snapshot already existed — taken as-is
  | "unconfigured"     // no HeyGen key on this install
  | "relay-reset"      // connected install: the relayed copy was forgotten, the next request re-pulls

export interface HeygenCatalogRefreshResponse {
  /** "local" = this install's own catalog; "connection" = served through nodaro.ai. */
  mode: "local" | "connection"
  avatars: HeygenCatalogRefreshOutcome
  privateAvatars: HeygenCatalogRefreshOutcome
  voices: HeygenCatalogRefreshOutcome
}

/**
 * Operator action: refetch the HeyGen catalogs from HeyGen now (the shared
 * lists otherwise refresh once a day). Signed-in first-party session; where
 * the edition has admins, admins only — a 403 means "not you".
 */
export async function refreshHeygenCatalog(): Promise<HeygenCatalogRefreshResponse> {
  const res = await fetch(`${API_BASE_URL}/v1/heygen/catalog/refresh`, {
    method: "POST",
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as Record<string, unknown> | null
    throwApiError(errJson, "integ.heygenRefreshFailed")
  }
  return (await res.json()) as HeygenCatalogRefreshResponse
}

/**
 * Fetches the HeyGen voices known to the server right now.
 * Public endpoint — no auth required. See `getHeygenAvatarCatalog`.
 */
export function getHeygenVoiceCatalog(
  since?: HeygenCatalogSince,
  limit?: number,
  signal?: AbortSignal,
): Promise<HeygenCatalogPage<HeygenVoice>> {
  return fetchHeygenCatalog<HeygenVoice>("/v1/heygen/voices", "voices", since, limit, signal)
}

/** The avatar looks in one array — whatever the server has right now. */
export async function getHeygenAvatars(): Promise<HeygenAvatar[]> {
  return (await getHeygenAvatarCatalog()).items
}

/** The voices in one array — whatever the server has right now. */
export async function getHeygenVoices(): Promise<HeygenVoice[]> {
  return (await getHeygenVoiceCatalog()).items
}

// Voice Library (shared/community voices)

export interface SharedVoice {
  voice_id: string
  name: string
  preview_url: string
  gender: string
  accent: string
  age: string
  description: string
  use_case: string
  category: string
  /** Best TTS provider the voice is verified on (v4 preferred when verified, then v3, else cheapest v2). */
  recommendedProvider?: TtsProvider
  /** All TTS providers the voice is verified on; snap only when the current pick isn't in here. */
  verifiedProviders?: TtsProvider[]
}

export interface VoiceLibraryParams {
  search?: string
  gender?: string
  age?: string
  accent?: string
  language?: string
  category?: string
  use_cases?: string
  descriptives?: string
  featured?: string
  sort?: string
  page?: number
  page_size?: number
}

export interface VoiceLibraryResponse {
  voices: SharedVoice[]
  hasMore: boolean
}

export async function searchVoiceLibrary(params: VoiceLibraryParams): Promise<VoiceLibraryResponse> {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") qs.set(k, String(v))
  }
  const res = await fetch(`${API_BASE_URL}/v1/voices/library?${qs.toString()}`)
  if (!res.ok) {
    return { voices: [], hasMore: false }
  }
  return res.json()
}

// ─── The account's own voices (saved designed voices, and earlier clones) ───

export interface VoiceClone {
  id: string
  name: string
  description?: string
  elevenlabsVoiceId: string
  sampleAudioUrl?: string
  previewUrl?: string
  gender?: string
  accent?: string
  /** What the voice is: a saved Voice Design result, or a voice cloned before cloning was retired. */
  source?: "clone" | "design"
  createdAt: string
  updatedAt?: string
}

/** Whether a designed voice can be saved on this deployment, and how much of the account's room is taken. */
export interface SavedVoicesStatus {
  enabled: boolean
  /** The account has no subscription where saving is kept for subscriptions: offer an upgrade, not a name. */
  upgradeRequired?: boolean
  limit: number
  used: number
}

/** `GET /v1/voice-clones`: the account's own voices, and whether a designed voice can be saved here. */
export interface VoiceCloneList {
  voiceClones: VoiceClone[]
  savedVoices: SavedVoicesStatus
}

/** What a server that predates saved voices, or a read that failed, answers as: nothing can be saved. */
const SAVED_VOICES_OFF: SavedVoicesStatus = { enabled: false, limit: 0, used: 0 }

export async function getVoiceCloneList(): Promise<VoiceCloneList> {
  const res = await fetch(`${API_BASE_URL}/v1/voice-clones`, {
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    return { voiceClones: [], savedVoices: SAVED_VOICES_OFF }
  }
  const body = (await res.json()) as { voiceClones?: VoiceClone[]; savedVoices?: SavedVoicesStatus }
  return { voiceClones: body.voiceClones ?? [], savedVoices: body.savedVoices ?? SAVED_VOICES_OFF }
}

/**
 * Save the result of a Voice Design run (`jobId`, the caller's own) as a voice
 * the account can use again, under `name` (`POST /v1/voice-clones/from-design`).
 * The answer's `elevenlabsVoiceId` is the saved voice's id. No credits.
 */
export async function saveDesignedVoice(jobId: string, name: string): Promise<VoiceClone> {
  try {
    return await apiJson<VoiceClone>("/v1/voice-clones/from-design", {
      body: { jobId, name },
      label: "apiErr.saveDesignedVoice",
    })
  } catch (err) {
    throw rewordApiError(err, "apiErr.saveDesignedVoice", SAVED_VOICE_REASON_KEY_BY_CODE)
  }
}

export async function deleteVoiceClone(id: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/voice-clones/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.deleteVoiceClone")
  }
}

export async function renameVoiceClone(id: string, name: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/voice-clones/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.renameVoiceClone")
  }
}

// --- Sub-Workflow APIs ---

interface CallableWorkflow {
  id: string
  name: string
  projectId: string
  projectName: string
  routes: SubWorkflowRouteSnapshot[]
}

export async function getCallableWorkflows(projectId?: string): Promise<CallableWorkflow[]> {
  const params = new URLSearchParams()
  if (projectId) params.set("projectId", projectId)
  const url = `${API_BASE_URL}/v1/workflows/callable${params.toString() ? `?${params}` : ""}`
  const res = await fetch(url, {
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.fetchCallableWorkflows")
  }
  const json = await res.json()
  return json.data
}

export async function getWorkflowInterface(workflowId: string): Promise<{ routes: SubWorkflowRouteSnapshot[] }> {
  const res = await fetch(`${API_BASE_URL}/v1/workflows/${encodeURIComponent(workflowId)}/interface`, {
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.fetchWorkflowInterface")
  }
  const json = await res.json()
  return json.data
}

// ---------------------------------------------------------------------------
// Workflow export / import — delegate the heavy lifting (asset fetch on export,
// asset re-creation + entity-id remapping on import) to the backend instead of
// running DB queries in the browser.
// ---------------------------------------------------------------------------

/** Fetch a portable JSON bundle for a workflow. `assets` includes bundled characters/objects/locations. */
export async function exportWorkflow(
  workflowId: string,
  opts?: { assets?: boolean },
): Promise<WorkflowExport> {
  const assets = opts?.assets ?? false
  return apiJson<WorkflowExport>(
    `/v1/workflows/${encodeURIComponent(workflowId)}/export?assets=${assets}`,
    { method: "GET", label: "apiErr.exportWorkflow" },
  )
}

/** Shape returned by `POST /v1/workflows/import` (camelCase, mirrors the backend `WorkflowFull` serializer). */
export interface ImportedWorkflow {
  id: string
  projectId: string
  userId: string
  name: string
  nodes: unknown[]
  edges: unknown[]
  settings: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

/**
 * Import a workflow bundle into a project — re-creates bundled assets and
 * returns the new workflow. `importReport` (#866) says what happened to the
 * bundle's media: copied onto this instance, unreachable, or skipped.
 */
export async function importWorkflow(
  input: WorkflowExport & { projectId: string },
): Promise<ImportedWorkflow & { importReport?: WorkflowImportReport }> {
  const { projectId, ...workflow_json } = input
  const json = await apiRequest<{ data: ImportedWorkflow; importReport?: WorkflowImportReport }>(
    `/v1/workflows/import`,
    "apiErr.importWorkflow",
    { method: "POST", body: { projectId, workflow_json } },
  )
  return { ...json.data, importReport: json.importReport }
}

// ---------------------------------------------------------------------------
// Workflow execution API
// ---------------------------------------------------------------------------

export interface WorkflowExecution {
  id: string
  /** An orchestrator run, or a single-node job listed beside the runs. Absent on an older cached row (= a run). */
  kind?: 'execution' | 'job'
  workflowId: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'timed_out' | 'stopping' | 'discarded'
  /**
   * How a completed run ended: "nothing_new" when a node was skipped for want
   * of input (its nodeStates entry carries skipReason "empty_input"),
   * "succeeded" otherwise; absent until it completes. Derived by the server
   * (executionOutcome, @nodaro/shared) — never stored.
   */
  outcome?: 'succeeded' | 'nothing_new'
  triggerType: 'manual' | 'webhook' | 'schedule' | 'telegram' | 'telegram_account' | 'api' | 'single-node' | 'app_run' | 'mcp'
  /** MCP client name (e.g. "Claude", "Cursor") when the execution was triggered via the MCP server. */
  mcpClient?: string | null
  /** A schedule's retry of a failed run (Retry on failure): which attempt of how many, and the run it retries. */
  retry?: { attempt: number; maxAttempts: number; retryOf: string }
  triggerData?: Record<string, unknown>
  nodeStates?: Record<string, unknown>
  /**
   * What a continue-from-failed of this run sent no nodeIds considers, besides
   * what it left failed or held back: the nodes the first run of its chain was
   * started on. null: every node. Absent from an older server (= every node).
   */
  nodeScope?: string[] | null
  totalNodes: number
  completedNodes: number
  failedNodes: number
  totalCreditsUsed: number
  errorMessage?: string
  startedAt?: string
  completedAt?: string
  createdAt: string
}

export interface WorkflowTrigger {
  id: string
  workflowId: string
  type: 'webhook' | 'schedule'
  config: Record<string, unknown>
  isActive: boolean
  webhookToken?: string
  webhookUrl?: string
  lastTriggeredAt?: string
  createdAt: string
}

/**
 * Internal helper for simple API requests that follow the standard
 * fetch -> check ok -> throwApiError -> return json pattern.
 *
 * `body` is the value itself: the helper encodes it. Its type is `object` so
 * that an already-encoded string does not compile. Encoded a second time, it
 * reaches the route as a JSON string, which the route's schema refuses
 * ("expected object, received string").
 */
async function apiRequest<T>(
  path: string,
  errorMessage: MessageKey,
  opts?: { method?: string; body?: object; skipAuth?: boolean; signal?: AbortSignal },
): Promise<T> {
  const headers: Record<string, string> = opts?.skipAuth ? {} : { ...(await getAuthHeaders()) }
  if (opts?.body !== undefined) headers["Content-Type"] = "application/json"

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: opts?.method ?? "GET",
    headers,
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
    ...(opts?.signal ? { signal: opts.signal } : {}),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, errorMessage)
  }
  return res.json() as Promise<T>
}

export class WorkflowAlreadyRunningError extends Error {
  executionId: string
  constructor(executionId: string) {
    super("This workflow already has an active execution")
    this.name = "WorkflowAlreadyRunningError"
    this.executionId = executionId
  }
}

/** Run a workflow (creates execution, enqueues orchestrator). Optionally pass nodeIds for partial execution. */
export async function runWorkflow(
  workflowId: string,
  nodeIds?: string[],
  /** Per-click idempotency key. One UUID per click of the Run button —
   *  the same key on React StrictMode re-fires / network retries collapses
   *  into one execution. A new key on the next click creates a new
   *  execution (intentional re-run). */
  idempotencyKey?: string,
  /** Per-node field overrides the server merges over the saved graph for this
   *  run only (nested `{ nodeId: { field: value } }`; the server clears the
   *  overridden node's saved results). Render final sends
   *  `{ [renderId]: { quality: "final" } }`. */
  opts?: {
    readonly inputOverrides?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    /** Continue an earlier execution of this workflow: with `nodeIds` (no mode), a run of
     *  those nodes that hands on that execution's output for every other node (the
     *  editor's Render final continues the run whose Preview it renders); with
     *  `continueMode: "from-failed"`, the run that failed, from where it stopped. */
    readonly continueFromExecutionId?: string
    readonly continueMode?: "from-failed"
  },
): Promise<{ executionId: string; continuedFrom?: string }> {
  let headers: Record<string, string> = { ...(await getAuthHeaders()), "Content-Type": "application/json" }
  // `reviewer: "editor"` marks this as the editor's run: a person is here to
  // review a Preview render and press Render final. The server refuses a
  // Preview run without it (a session JWT alone is not a reviewer — the SDK
  // and the thin product clients send one too).
  const inputOverrides = opts?.inputOverrides && Object.keys(opts.inputOverrides).length > 0 ? opts.inputOverrides : undefined
  const body = JSON.stringify({
    ...(nodeIds ? { nodeIds } : {}),
    ...(inputOverrides ? { inputOverrides } : {}),
    ...(opts?.continueFromExecutionId ? { continueFromExecutionId: opts.continueFromExecutionId } : {}),
    ...(opts?.continueFromExecutionId && opts.continueMode ? { continueMode: opts.continueMode } : {}),
    reviewer: "editor",
  })
  headers = withIdempotencyHeader(headers, idempotencyKey)
  const res = await fetch(`${API_BASE_URL}/v1/workflows/${encodeURIComponent(workflowId)}/run`, {
    method: "POST",
    headers,
    body,
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as Record<string, unknown> | null
    // A 409 is "already running" only when its code says so: a superseded
    // continuation names an execution too, and following it would attach the
    // editor to a run that ended long ago.
    const code = (err?.error as Record<string, unknown> | undefined)?.code
    const execId = err?.executionId
    if (res.status === 409 && code === "already_running" && typeof execId === "string" && execId) {
      throw new WorkflowAlreadyRunningError(execId)
    }
    const refusal = continuationRefusalOf(err, (c, serverMessage) => apiErrorMessage({ code: c, serverMessage, fallbackKey: "apiErr.runWorkflow" }))
    if (refusal) throw refusal
    throwApiError(err, "apiErr.runWorkflow")
  }
  // Every run the editor starts on the server passes here (Run, Run from
  // here / up to here / selected, Render final, Continue): one per click.
  trackEvent("workflow_run", {
    run_scope: opts?.continueFromExecutionId
      ? opts.continueMode === "from-failed" ? "continue_failed" : "continue"
      : nodeIds ? "nodes" : "all",
  })
  return res.json() as Promise<{ executionId: string; continuedFrom?: string }>
}

export interface CreatedSubWorkflow {
  readonly id: string
  readonly parentWorkflowId: string
  readonly projectId: string
  readonly name: string
  readonly nodes: readonly unknown[]
  readonly edges: readonly unknown[]
}

/** Create a child sub-workflow under the given parent workflow. */
export async function createChildSubWorkflow(
  parentWorkflowId: string,
  opts: { readonly name?: string } = {},
): Promise<CreatedSubWorkflow> {
  const res = await fetch(`${API_BASE_URL}/v1/workflows/${encodeURIComponent(parentWorkflowId)}/sub-workflows`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify({ name: opts.name ?? "Sub-workflow" }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "cfgext.subwfCreateFailed")
  }
  const json = await res.json()
  return json.data as CreatedSubWorkflow
}

/**
 * Get execution status + node states.
 *
 * Delegates to `nodaroClient.executions.get` (Phase 3 SDK dogfooding).
 * The SDK's `WorkflowExecution` type is structurally compatible — the only
 * differences are stricter `errorMessage`/`nodeStates` nullability and an
 * extra `userId`/`updatedAt` — neither of which matters for current call
 * sites. Cast keeps the local `WorkflowExecution` contract stable.
 */
export async function getWorkflowExecution(executionId: string): Promise<WorkflowExecution> {
  const { data } = await nodaroClient.executions.get(executionId)
  return data as unknown as WorkflowExecution
}

/**
 * Cancel an active execution immediately.
 * Delegates to `nodaroClient.executions.cancel` (Phase 3 SDK dogfooding).
 */
export async function cancelWorkflowExecution(executionId: string): Promise<void> {
  await nodaroClient.executions.cancel(executionId)
}

/**
 * Stop after the current node finishes (sets status to "stopping").
 * Delegates to `nodaroClient.executions.cancel` with `mode: "after_current"`.
 */
export async function stopWorkflowExecution(executionId: string): Promise<void> {
  await nodaroClient.executions.cancel(executionId, { mode: "after_current" })
}

/** Discard a run: in-flight jobs finish into My Library; the canvas detaches.
 *  Unlike cancel, this does NOT kill jobs. */
export async function discardWorkflowExecution(executionId: string): Promise<void> {
  await nodaroClient.executions.cancel(executionId, { mode: "discard" })
}

/** Node execution state from the backend orchestrator. */
interface ExecutionNodeState {
  status: "pending" | "running" | "completed" | "failed" | "skipped"
  output?: {
    imageUrl?: string
    videoUrl?: string
    audioUrl?: string
    text?: string
    script?: unknown
    generatedVoiceId?: string
    alignment?: unknown
    vocalUrl?: string
    instrumentalUrl?: string
    splitResults?: string[]
    combinedText?: string
    listResults?: string[]
    /** Row-aligned twin of listResults (Extract Field, List output) — read only by the fan-out. */
    alignedListResults?: string[]
  }
  error?: string
}

export interface StreamExecutionCallbacks {
  onNodeStatesChanged: (
    nodeStates: Record<string, ExecutionNodeState>,
    meta: { completedNodes?: number; failedNodes?: number; totalNodes?: number; totalCreditsUsed?: number },
  ) => void
  onCompleted: (data: Record<string, unknown>) => void
  onFailed: (data: Record<string, unknown>) => void
  onCancelled: (data: Record<string, unknown>) => void
  onDiscarded?: (data: Record<string, unknown>) => void
}

/**
 * Stream workflow execution updates via SSE.
 * Bypasses Vite proxy (which buffers responses) and calls backend directly.
 */
export async function streamWorkflowExecution(
  executionId: string,
  callbacks: StreamExecutionCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const sseBaseUrl = runtimeApiUrl()
  const authHeaders = await getAuthHeaders()

  const { streamGet } = await import("@/lib/sse-client")

  for await (const event of streamGet(
    `/v1/workflow-executions/${encodeURIComponent(executionId)}/stream`,
    {
      signal,
      baseUrl: sseBaseUrl || undefined,
      headers: authHeaders,
    },
  )) {
    if (event.type === "metadata" || event.type === "execution") {
      const d = event.data as Record<string, unknown>
      const nodeStates = (d.nodeStates ?? {}) as Record<string, ExecutionNodeState>
      callbacks.onNodeStatesChanged(nodeStates, {
        completedNodes: d.completedNodes as number | undefined,
        failedNodes: d.failedNodes as number | undefined,
        totalNodes: d.totalNodes as number | undefined,
        totalCreditsUsed: d.totalCreditsUsed as number | undefined,
      })
    } else if (event.type === "done") {
      const d = event.data as Record<string, unknown>
      const nodeStates = (d.nodeStates ?? {}) as Record<string, ExecutionNodeState>
      const eventType = d.eventType as string | undefined
      // A discarded run's final nodeStates must NEVER paint the canvas — the
      // user stopped the run, so its results land in My Library off-canvas.
      // Short-circuit before onNodeStatesChanged so the discarded states are
      // never applied, and route to onDiscarded (not onCompleted).
      // A stream that joined a run already over hears a bare "done" carrying
      // only the row's status: a discarded one is still never painted.
      if (eventType === "execution:discarded" || (eventType === undefined && d.status === "discarded")) {
        callbacks.onDiscarded?.(d)
        return
      }
      // Always send the final nodeStates update first
      callbacks.onNodeStatesChanged(nodeStates, {
        completedNodes: d.completedNodes as number | undefined,
        failedNodes: d.failedNodes as number | undefined,
        totalNodes: d.totalNodes as number | undefined,
        totalCreditsUsed: d.totalCreditsUsed as number | undefined,
      })
      if (eventType === "execution:failed") {
        callbacks.onFailed(d)
      } else if (eventType === "execution:cancelled") {
        callbacks.onCancelled(d)
      } else {
        callbacks.onCompleted(d)
      }
      return
    } else if (event.type === "error") {
      const err = event.data as { code: string; message: string }
      throw new Error(err.message)
    }
  }
}

/**
 * List executions for a workflow.
 *
 * Delegates to `nodaroClient.executions.listForWorkflow` (Phase 3 SDK
 * dogfooding). The SDK returns `WorkflowExecutionSummary[]` which is a
 * structural subset of the local `WorkflowExecution[]` shape — the cast
 * preserves the existing return contract for callers.
 */
export async function listWorkflowExecutions(
  workflowId: string,
  opts?: { limit?: number; cursor?: string; status?: string; source?: "editor" | "all" },
): Promise<{ data: WorkflowExecution[]; nextCursor?: string }> {
  const page = await nodaroClient.executions.listForWorkflow(workflowId, opts ?? {})
  return page as unknown as { data: WorkflowExecution[]; nextCursor?: string }
}

// --- Global Executions ---

export interface GlobalExecution extends WorkflowExecution {
  workflowName: string | null
  projectId: string | null
  ownerEmail?: string | null
}

/** List executions across all workflows. */
export function listAllExecutions(
  opts?: { limit?: number; cursor?: string; status?: string; viewAll?: boolean },
): Promise<{ data: GlobalExecution[]; nextCursor?: string }> {
  const params = new URLSearchParams()
  if (opts?.limit) params.set("limit", String(opts.limit))
  if (opts?.cursor) params.set("cursor", opts.cursor)
  if (opts?.status) params.set("status", opts.status)
  if (opts?.viewAll) params.set("viewAll", "true")

  return apiRequest(
    `/v1/executions?${params}`,
    "apiErr.listExecutions",
  )
}

/** Create a workflow trigger (webhook or schedule). */
export async function createWorkflowTrigger(
  workflowId: string,
  type: "webhook" | "schedule",
  config?: Record<string, unknown>,
): Promise<WorkflowTrigger> {
  const json = await apiRequest<{ data: WorkflowTrigger }>(
    `/v1/workflow-triggers`,
    "apiErr.createTrigger",
    { method: "POST", body: { workflowId, type, config } },
  )
  return json.data
}

/** List triggers for a workflow. */
export async function listWorkflowTriggers(workflowId: string): Promise<WorkflowTrigger[]> {
  const json = await apiRequest<{ data: WorkflowTrigger[] }>(
    `/v1/workflows/${encodeURIComponent(workflowId)}/triggers`,
    "apiErr.listTriggers",
  )
  return json.data
}

/**
 * Re-project the STORED graph's trigger nodes onto real trigger rows. The
 * editor calls this after a save that changed a Schedule / Webhook Trigger
 * node (its saves go through PostgREST, which never projects them — #1566).
 * `vouchNodeIds`: the trigger nodes this save ADDED — the only rows an
 * owner's session gets stamped as the owner's own (a narrowing filter).
 */
export async function syncWorkflowTriggers(
  workflowId: string,
  vouchNodeIds: ReadonlyArray<string> = [],
  /** Account triggers this editor session changed, each with the listening settings it set. */
  accountNodes: ReadonlyArray<{ readonly id: string; readonly settings: string }> = [],
): Promise<{ data: { synced: boolean; created: number; updated: number; removed: number; reason?: string } }> {
  return apiRequest(`/v1/workflows/${encodeURIComponent(workflowId)}/sync-triggers`, "apiErr.syncTriggers", {
    method: "POST",
    body: { vouchNodeIds: [...vouchNodeIds], accountNodes: accountNodes.map((n) => ({ id: n.id, settings: n.settings })) },
  })
}

/** Update a workflow trigger. */
export async function updateWorkflowTrigger(
  triggerId: string,
  updates: { isActive?: boolean; config?: Record<string, unknown> },
): Promise<WorkflowTrigger> {
  const json = await apiRequest<{ data: WorkflowTrigger }>(
    `/v1/workflow-triggers/${encodeURIComponent(triggerId)}`,
    "apiErr.updateTrigger",
    { method: "PATCH", body: updates },
  )
  return json.data
}

/** Delete a workflow trigger. */
export function deleteWorkflowTrigger(triggerId: string): Promise<void> {
  return apiRequest(
    `/v1/workflow-triggers/${encodeURIComponent(triggerId)}`,
    "apiErr.deleteTrigger",
    { method: "DELETE" },
  )
}

// ---------------------------------------------------------------------------
// Sharing one workflow with named people
//
// The counterpart to presentation links below, and a different thing: a link
// is for anyone who has it, a grant is for one person and can be taken back.
// ---------------------------------------------------------------------------

/** Ordered weakest to strongest — the same order the server uses. */
export type WorkflowAccessLevel = "none" | "view" | "edit" | "own"
export type CollaboratorRole = "viewer" | "editor"

export interface WorkflowAccessInfo {
  /** What this caller may do with this workflow. */
  access: WorkflowAccessLevel
  /** The workspace it belongs to, or null when it is personal work. */
  workspaceId: string | null
  visibility: "private" | "workspace"
  /** Whether THIS caller may change who else can reach it. */
  canChangeVisibility: boolean
  /**
   * Whether they may hand access to another person. WIDER than
   * `canChangeVisibility` — a team workspace can let ordinary editors invite
   * people while reserving the class-wide switch for its admins — so the two
   * must never be guessed from each other.
   */
  canShare: boolean
  /**
   * Whether they may RUN it. The only one of these that can be false while the
   * caller may still edit: running spends the workspace's credits, so it also
   * asks for active membership.
   */
  canRun: boolean
}

export interface WorkflowCollaborator {
  userId: string
  name: string | null
  avatarUrl: string | null
  role: CollaboratorRole
  createdAt: string
}

export interface SharedWorkflow {
  id: string
  name: string
  projectId: string | null
  userId: string
  workspaceId: string | null
  visibility: string
  thumbnailUrl: string | null
  updatedAt: string
  /** The grant that reaches it — not the same as the access it resolves to. */
  grantedRole: CollaboratorRole
}

/**
 * What this caller may do with one workflow.
 *
 * Asked of the server rather than worked out here. The rule reads memberships,
 * a workspace's inherited settings and the caller's grant, and it already
 * exists twice — in the server and in the row policies, with a test proving
 * they agree. A third answer computed in the browser would be the one nobody
 * remembers to change.
 *
 * `signal` aborts the request: the open canvas asks this again and again
 * (T97), and gives each ask a deadline (`applyWorkflowAccess`).
 */
export function getWorkflowAccess(
  workflowId: string,
  opts?: { readonly signal?: AbortSignal },
): Promise<{ data: WorkflowAccessInfo }> {
  return apiRequest<{ data: WorkflowAccessInfo }>(
    `/v1/workflows/${encodeURIComponent(workflowId)}/access`,
    "apiErr.readWorkflowAccess",
    opts?.signal ? { signal: opts.signal } : undefined,
  )
}

/**
 * One workflow as `GET /v1/workflows/:id` hands it to THIS caller: the backend's
 * `WorkflowFull` serializer (camelCase) plus the access it was judged at.
 *
 * Not always the stored row. A `view` reader receives the studio's reader
 * projection — the owner's empty media slots, runs in flight and take voice
 * records already removed, server-side (`stripStudioDraftWorkflow`, studio
 * rulings T11 / T21 / T42); `edit` and `own` receive the row as stored.
 */
export interface WorkflowDocument {
  id: string
  projectId: string | null
  userId: string
  folderId: string | null
  name: string
  version: number | null
  nodes: unknown
  edges: unknown
  settings: unknown
  createdAt: string
  updatedAt: string
  access: Exclude<WorkflowAccessLevel, "none">
}

/**
 * Read one workflow through the server's access door. Null when the caller
 * cannot reach it — the server answers "not found" and "not yours" alike, on
 * purpose.
 *
 * Call `readWorkflowContent` (`lib/workflow-content.ts`), not this: that is the
 * one place that decides which readers may hold the stored row.
 */
export async function getWorkflowDocument(workflowId: string): Promise<WorkflowDocument | null> {
  const res = await fetch(`${API_BASE_URL}/v1/workflows/${encodeURIComponent(workflowId)}`, {
    method: "GET",
    headers: { ...(await getAuthHeaders()) },
  })
  if (res.status === 404) return null
  if (!res.ok) {
    const err = await res.json().catch(() => null)
    throwApiError(err, "apiErr.loadWorkflow")
  }
  const json = (await res.json()) as { data: WorkflowDocument }
  return json.data
}

/** Everyone individually granted access to this workflow. Never emails. */
export function listWorkflowCollaborators(
  workflowId: string,
): Promise<{ data: WorkflowCollaborator[] }> {
  return apiRequest<{ data: WorkflowCollaborator[] }>(
    `/v1/workflows/${encodeURIComponent(workflowId)}/collaborators`,
    "apiErr.loadThePeopleWithAccess",
  )
}

/** Grant access to one person, by account id or by email address. */
export function addWorkflowCollaborator(
  workflowId: string,
  target: { userId: string } | { email: string },
  role: CollaboratorRole,
): Promise<{ data: WorkflowCollaborator }> {
  return apiRequest<{ data: WorkflowCollaborator }>(
    `/v1/workflows/${encodeURIComponent(workflowId)}/collaborators`,
    "apiErr.shareTheWorkflow",
    { method: "POST", body: { ...target, role } },
  )
}

export function updateWorkflowCollaborator(
  workflowId: string,
  userId: string,
  role: CollaboratorRole,
): Promise<{ data: WorkflowCollaborator }> {
  return apiRequest<{ data: WorkflowCollaborator }>(
    `/v1/workflows/${encodeURIComponent(workflowId)}/collaborators/${encodeURIComponent(userId)}`,
    "apiErr.changeTheRole",
    { method: "PATCH", body: { role } },
  )
}

export function removeWorkflowCollaborator(workflowId: string, userId: string): Promise<void> {
  return apiRequest(
    `/v1/workflows/${encodeURIComponent(workflowId)}/collaborators/${encodeURIComponent(userId)}`,
    "apiErr.removeAccess",
    { method: "DELETE" },
  )
}

/**
 * Who else in the workspace can reach this workflow.
 *
 * A different power from editing, refused by the server for anyone but the
 * creator or a workspace admin — the dialog hides the control for everyone
 * else rather than offering a switch that answers 403.
 */
export function setWorkflowVisibility(
  workflowId: string,
  visibility: "private" | "workspace",
): Promise<unknown> {
  return apiRequest(
    `/v1/workflows/${encodeURIComponent(workflowId)}`,
    "apiErr.changeWhoCanSeeThis",
    { method: "PATCH", body: { visibility } },
  )
}

/** Work other people shared with me, one workflow at a time. */
export function getSharedWithMe(): Promise<{ data: SharedWorkflow[] }> {
  return apiRequest<{ data: SharedWorkflow[] }>(
    "/v1/workflows/shared-with-me",
    "apiErr.loadSharedWork",
  )
}

// ---------------------------------------------------------------------------
// Presentation mode
// ---------------------------------------------------------------------------

/** Enable sharing and get the share token. */
export async function shareWorkflow(workflowId: string): Promise<{ shareToken: string }> {
  const json = await apiRequest<{ shareToken: string }>(
    `/v1/workflows/${encodeURIComponent(workflowId)}/share`,
    "apiErr.shareWorkflow",
    { method: "POST" },
  )
  return json
}

/** Disable sharing / revoke share token. */
export function unshareWorkflow(workflowId: string): Promise<void> {
  return apiRequest(
    `/v1/workflows/${encodeURIComponent(workflowId)}/share`,
    "apiErr.unshareWorkflow",
    { method: "DELETE" },
  )
}

/** Why a shared workflow's page carries no price (`GET /v1/present/:token`'s `estimatedCostUnpriced`). */
export type SharedWorkflowUnpriced =
  | { reason: "llm_model_unpriced"; modelId: string; message: string }
  | { reason: "route_cannot_take_request"; refusal: string; identifier: string; message: string }

/** Get shared workflow data by token. */
export async function getSharedWorkflow(token: string): Promise<{
  workflowId: string
  name: string
  nodes: unknown[]
  edges: unknown[]
  isOwner: boolean
  estimatedCost?: number
  /** `estimatedCost` holds a metered LLM estimate (show it `≈`); absent for a fixed figure. */
  estimatedCostIsEstimate?: boolean
  /**
   * The run cannot be priced because it would be refused: the page renders with `estimatedCost` absent,
   * and a run is refused with this same message — a metered LLM model with no price (R51,
   * `400 llm_model_unpriced`), or a routed video node its model's route cannot take
   * (`route_cannot_take_request`; `refusal` is that refusal's `error.reason`, `identifier` its price id).
   */
  estimatedCostUnpriced?: SharedWorkflowUnpriced
  presentationSettings?: PresentationSettings
}> {
  return apiRequest(
    `/v1/present/${encodeURIComponent(token)}`,
    "apiErr.loadSharedWorkflow",
  )
}

/** Run a shared workflow with input overrides (viewer pays credits). */
export async function runSharedWorkflow(
  token: string,
  inputOverrides?: Record<string, Record<string, unknown>>,
  presentationSettings?: PresentationSettings,
): Promise<{ executionId: string; status: string }> {
  return apiRequest(
    `/v1/present/${encodeURIComponent(token)}/run`,
    "apiErr.runSharedWorkflow",
    { method: "POST", body: { inputOverrides, runTarget: presentationSettings?.runTarget, subWorkflowNodeId: presentationSettings?.subWorkflowNodeId, selectedRouteId: presentationSettings?.selectedRouteId } },
  )
}

/** Poll shared workflow execution status. */
export async function getSharedExecutionStatus(
  token: string,
  execId: string,
): Promise<{
  id: string
  status: string
  node_states: Record<string, unknown>
  total_nodes: number
  completed_nodes: number
  failed_nodes: number
  total_credits_used: number
  error_message: string | null
  /** See WorkflowExecution.outcome. */
  outcome?: 'succeeded' | 'nothing_new'
}> {
  return apiRequest(
    `/v1/present/${encodeURIComponent(token)}/status/${encodeURIComponent(execId)}`,
    "apiErr.getExecutionStatus",
  )
}

// ---------------------------------------------------------------------------
// Workflow view link (a read-only canvas anyone with the link can open)
// ---------------------------------------------------------------------------

/** The frozen copy of the workflow a view link offers for download. */
export interface WorkflowViewExport {
  readonly exportedAt: string
  readonly includesAssets: boolean
}

/** What `/view/:token` and `/embed/view/:token` render (`GET /v1/workflow-views/:token`). */
export interface WorkflowView {
  readonly name: string
  readonly nodes: WorkflowNode[]
  readonly edges: WorkflowEdge[]
  readonly indexable: boolean
  readonly export: WorkflowViewExport | null
}

/** The owner's view of the link (`/v1/workflows/:id/view-link`). */
export type WorkflowViewLinkState =
  | { readonly enabled: false }
  | {
      readonly enabled: true
      readonly token: string
      readonly indexable: boolean
      readonly export: WorkflowViewExport | null
      readonly createdAt: string
    }

/**
 * 503 `not_available` — the server knows the view link but its database does
 * not yet. Also accepts the older `not_ready` spelling of the same answer.
 */
export function isNotAvailableError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const code = (err as { code?: unknown }).code
  return code === "not_available" || code === "not_ready"
}

/** Read a published view. Public: sent without the session, so a signed-out visitor and a signed-in one get the same answer. */
export function getWorkflowView(token: string, signal?: AbortSignal): Promise<WorkflowView> {
  return apiRequest<WorkflowView>(
    `/v1/workflow-views/${encodeURIComponent(token)}`,
    "apiErr.loadWorkflowView",
    { skipAuth: true, ...(signal ? { signal } : {}) },
  )
}

/** Where a view's saved workflow file downloads from (a plain link, no session). */
export function workflowViewExportPath(token: string): string {
  return `${API_BASE_URL}/v1/workflow-views/${encodeURIComponent(token)}/export`
}

function viewLinkPath(workflowId: string, suffix = ""): string {
  return `/v1/workflows/${encodeURIComponent(workflowId)}/view-link${suffix}`
}

/** The owner's current view-link state. */
export function getWorkflowViewLink(workflowId: string): Promise<WorkflowViewLinkState> {
  return apiRequest(viewLinkPath(workflowId), "apiErr.workflowViewLink")
}

/** Turn the view link on (idempotent). `locale` is the owner's UI language. */
export function enableWorkflowViewLink(workflowId: string, locale?: string): Promise<WorkflowViewLinkState> {
  return apiRequest(viewLinkPath(workflowId), "apiErr.workflowViewLink", {
    method: "POST",
    body: locale ? { locale } : {},
  })
}

/** Let search engines index the view page, or not. */
export function setWorkflowViewIndexable(workflowId: string, indexable: boolean): Promise<WorkflowViewLinkState> {
  return apiRequest(viewLinkPath(workflowId), "apiErr.workflowViewLink", {
    method: "PATCH",
    body: { indexable },
  })
}

/** Save (or replace) the downloadable copy of the workflow as it is now. */
export function exportWorkflowViewFile(workflowId: string, includeAssets: boolean): Promise<WorkflowViewLinkState> {
  return apiRequest(viewLinkPath(workflowId, "/export"), "apiErr.workflowViewLink", {
    method: "POST",
    body: { includeAssets },
  })
}

/** Remove the downloadable copy. */
export function removeWorkflowViewFile(workflowId: string): Promise<WorkflowViewLinkState> {
  return apiRequest(viewLinkPath(workflowId, "/export"), "apiErr.workflowViewLink", { method: "DELETE" })
}

/** Turn the view link off: the link and every embed stop working. */
export function revokeWorkflowViewLink(workflowId: string): Promise<WorkflowViewLinkState> {
  return apiRequest(viewLinkPath(workflowId), "apiErr.workflowViewLink", { method: "DELETE" })
}

// ---------------------------------------------------------------------------
// API Tokens
// ---------------------------------------------------------------------------

/** An app the user let into their account through OAuth (`GET /v1/me/connected-apps`). */
export interface ConnectedApp {
  authorizationId: string
  /** The app's name. An MCP client that registered itself (`dynamic_mcp`) chose it. */
  name: string | null
  kind: "user" | "first_party_mcp" | "dynamic_mcp" | "community_instance" | (string & {})
  homepageUrl: string | null
  scopes: string[]
  connectedAt: string
  lastUsedAt: string | null
  /** Present when the app obtained the grant through the MCP assertion exchange: from the deployment's sign-in, with no consent screen. */
  grantedBy?: "assertion_exchange"
}

/** Every app with access to the user's account. Browser sessions only. */
export async function listConnectedApps(): Promise<{ apps: ConnectedApp[] }> {
  return apiRequest("/v1/me/connected-apps", "apiErr.listConnectedApps")
}

/** End an app's access: its grant and every token issued under it. */
export async function revokeConnectedApp(authorizationId: string): Promise<{ ok: true }> {
  return apiRequest(`/v1/me/connected-apps/${encodeURIComponent(authorizationId)}/revoke`, "apiErr.revokeConnectedApp", {
    method: "POST",
  })
}

/** A counter-notification sent for one of my restrictions (backend lib/my-restrictions.ts). */
export interface MyCounterNotice {
  reference: string
  receivedAt: string
  /** The New York dates within which the content may be restored. */
  opensOn: string
  closesOn: string
  forwarded: boolean
  /** The person who complained went to court: the content stays restricted while it lasts. */
  courtAction: boolean
  courtActionEnded: boolean
  /** Declined as not a valid counter-notification, and why. */
  declined: boolean
  declinedReason: string | null
  restored: boolean
}

/** Content of mine a complaint led to restricting; the kind of complaint says why (never the complainant, never the administrator's note). */
export interface MyRestriction {
  id: string
  caseReference: string
  caseKind: "copyright" | "other"
  restrictedAt: string
  liftedAt: string | null
  item: { kind: "file" | "result"; name: string | null; type: string | null }
  counterNotice: MyCounterNotice | null
  canSendCounterNotice: boolean
}

/** The restrictions a complaint led to on my content. Browser sessions only. */
export async function listMyRestrictions(): Promise<{ data: MyRestriction[] }> {
  return apiRequest("/v1/content-restrictions/mine", "apiErr.listMyRestrictions")
}

/** The counter-notification's declaration, verbatim, and the hash a submission sends back. */
export async function getCounterNoticeDeclaration(): Promise<{ data: { paragraphs: string[]; hash: string } }> {
  return apiRequest("/v1/counter-notices/declaration", "apiErr.counterNoticeDeclaration")
}

/** A measure on my account under the repeat-infringer policy, as I am told it (backend lib/account-measures.ts). */
export interface MyAccountMeasure {
  kind: "warning" | "imports_blocked" | "suspended" | "closed"
  /** What the administrator told me. */
  reason: string
  appliedAt: string
  /** When it ends; null: no end of its own. */
  endsAt: string | null
}

/** Where my account stands: the measures in force, and the warnings and infringements within the policy's window. Never an administrator's note. */
export interface MyAccountStanding {
  inForce: MyAccountMeasure[]
  warnings: MyAccountMeasure[]
  infringements: Array<{ caseReference: string | null; recordedAt: string }>
  windowMonths: number
}

/** Where my account stands under the repeat-infringer policy. Browser sessions only. */
export async function getMyAccountStanding(): Promise<{ data: MyAccountStanding }> {
  return apiRequest("/v1/account-measures/mine", "apiErr.myAccountStanding")
}

export interface CounterNoticeInput {
  name: string
  email: string
  address: string
  phone: string
  signature: string
  contentIdentification: string
  locationBefore: string
  declarationHash: string
  perjury: true
  jurisdiction: true
}

/** Sends my counter-notification for one restriction; answers its reference and restore window. */
export async function sendCounterNotice(
  restrictionId: string,
  input: CounterNoticeInput,
): Promise<{ data: { reference: string; receivedAt: string; opensOn: string; closesOn: string } }> {
  return apiRequest(`/v1/content-restrictions/${encodeURIComponent(restrictionId)}/counter-notice`, "apiErr.sendCounterNotice", {
    method: "POST",
    body: input,
  })
}

export interface ApiToken {
  id: string
  name: string
  prefix: string
  workflowIds: string[]
  rateLimit: number
  isActive: boolean
  lastUsedAt: string | null
  createdAt: string
}

export interface CreateApiTokenResult extends ApiToken {
  /** Plaintext token — shown only once at creation time */
  token: string
}

export async function listApiTokens(): Promise<{ data: ApiToken[] }> {
  return apiRequest("/v1/api-tokens", "apiErr.listAPITokens")
}

export async function createApiToken(params: {
  name: string
  workflowIds?: string[]
  rateLimit?: number
}): Promise<{ data: CreateApiTokenResult }> {
  return apiRequest("/v1/api-tokens", "apiErr.createAPIToken", {
    method: "POST",
    body: params,
  })
}

export async function updateApiToken(
  id: string,
  params: {
    name?: string
    workflowIds?: string[]
    rateLimit?: number
    isActive?: boolean
  },
): Promise<{ data: ApiToken }> {
  return apiRequest(`/v1/api-tokens/${encodeURIComponent(id)}`, "apiErr.updateAPIToken", {
    method: "PATCH",
    body: params,
  })
}

export async function deleteApiToken(id: string): Promise<{ success: boolean }> {
  return apiRequest(`/v1/api-tokens/${encodeURIComponent(id)}`, "apiErr.deleteAPIToken", {
    method: "DELETE",
  })
}

// ---------------------------------------------------------------------------
// Developer Apps (OAuth) — delegates to @nodaro/sdk SDK
// ---------------------------------------------------------------------------

import type { DeveloperAppKind } from "@nodaro/sdk/developer-apps"

export type {
  DeveloperApp,
  DeveloperAppStatus,
  DeveloperAppScope,
  DeveloperAppKind,
  CreateDeveloperAppInput,
  UpdateDeveloperAppInput,
  CreateDeveloperAppResult,
} from "@nodaro/sdk/developer-apps"

export function listDeveloperApps() {
  return nodaroClient.developerApps.list()
}

export function getDeveloperApp(id: string) {
  return nodaroClient.developerApps.get(id)
}

export function createDeveloperApp(
  input: import("@nodaro/sdk/developer-apps").CreateDeveloperAppInput,
) {
  return nodaroClient.developerApps.create(input)
}

export function updateDeveloperApp(
  id: string,
  input: import("@nodaro/sdk/developer-apps").UpdateDeveloperAppInput,
) {
  return nodaroClient.developerApps.update(id, input)
}

export function deleteDeveloperApp(id: string) {
  return nodaroClient.developerApps.delete(id)
}

export function rotateDeveloperAppSecret(id: string) {
  return nodaroClient.developerApps.rotateSecret(id)
}

// ---------- OAuth Consent Screen ----------

/** Public-safe app metadata returned by GET /v1/oauth/app-info — no secrets, no owner info. */
export interface OAuthAppInfo {
  name: string
  description: string | null
  logoUrl: string | null
  homepageUrl: string | null
  scopesRequested: string[]
  /**
   * How the app was registered. Defaults to "user" for legacy/dashboard-registered apps.
   * "dynamic_mcp" = registered via RFC 7591 Dynamic Client Registration — the consent
   * UI warns the user that the displayed name is self-reported.
   *
   * `& {}` on the fallback string preserves autocomplete for known kinds while
   * allowing forward-compat with future values.
   */
  kind?: DeveloperAppKind | (string & {})
  /**
   * Whether the `redirectUri` passed to `getOAuthAppInfo` is registered for
   * this app (exact match). `null` when none was passed; missing on servers
   * that predate the check. The consent screen refuses to send the browser to
   * an unregistered URI, on Cancel as much as on Allow.
   */
  redirectUriRegistered?: boolean | null
}

/**
 * Fetch public app metadata for the OAuth consent screen.
 * No auth required — client_id is public by OAuth design.
 */
export async function getOAuthAppInfo(clientId: string, redirectUri?: string, resources: readonly string[] = []): Promise<OAuthAppInfo> {
  const query = new URLSearchParams({ client_id: clientId })
  if (redirectUri) query.set("redirect_uri", redirectUri)
  // RFC 8707 `resource`, forwarded as the client sent it: a deployment that
  // lists its MCP clients refuses an unlisted one asking for MCP here, before
  // the consent screen renders.
  for (const resource of resources) query.append("resource", resource)
  return apiRequest(`/v1/oauth/app-info?${query.toString()}`, "oauth.failedLoadAppInfo", { skipAuth: true })
}

export interface OAuthAuthorizeInput {
  clientId: string
  redirectUri: string
  scopes: string[]
  state?: string
  /** PKCE code_challenge (RFC 7636), forwarded verbatim from the OAuth client. */
  codeChallenge?: string
  /** PKCE code_challenge_method — only "S256" is accepted server-side. */
  codeChallengeMethod?: "S256"
  /** RFC 8707 `resource`, forwarded verbatim from the OAuth client (one value or several). */
  resource?: string | string[]
}

export interface OAuthAuthorizeResult {
  code: string
  state: string | null
  redirectUri: string
}

/**
 * Issue an authorization code after the user clicks "Allow" on the consent screen.
 * Requires the user's Supabase JWT (the user must be logged in).
 */
export async function oauthAuthorize(input: OAuthAuthorizeInput): Promise<OAuthAuthorizeResult> {
  return apiRequest(
    "/v1/oauth/authorize",
    "oauth.authorizationFailed",
    { method: "POST", body: input },
  )
}

// ---------- Social Media ----------

export interface TelegramChannelPost {
  id: number
  text: string
  imageUrl?: string
  date?: string
  url: string
}

/** Where the feed stands after a fetch (the route owns it — node_cursors). */
export interface TelegramFeedCursor {
  /** The position now; null for a peek, a call with no saved workflow, or an empty channel. */
  lastSeenId: number | null
  advanced: boolean
  mode: "poll" | "peek"
  stateful: boolean
}

/**
 * Read a public Telegram channel's new posts (Channel Feed node). With a saved
 * workflow (`workflowId: true`) and a `nodeId` the fetch is stateful: the route
 * reads the node's position and advances it to the highest post emitted.
 * `mode: "peek"` reads the newest posts without moving the position.
 */
export async function telegramChannelFetchApi(params: {
  channel: string
  /** The editor's legacy cursor — a one-shot seed for a node that never ran statefully. */
  sinceId?: number
  limit?: number
  mode?: "poll" | "peek"
  nodeId?: string
}): Promise<{ jobId: string; posts: TelegramChannelPost[]; latestId: number | null; text: string; generatedText: string; count: number; cursor: TelegramFeedCursor }> {
  const body: Record<string, unknown> = { channel: params.channel }
  if (params.sinceId !== undefined) body.sinceId = params.sinceId
  if (params.limit !== undefined) body.limit = params.limit
  if (params.mode) body.mode = params.mode
  if (params.nodeId) body.nodeId = params.nodeId
  return apiJson("/v1/telegram-channel/fetch", { body, workflowId: true, label: "apiErr.readTelegramChannel" })
}

// ---- Collection nodes (Read Collection / Save to Collection) ----

/** What the Read Collection node's route answers: the window's records, their digest, the collection. */
export async function collectionReadApi(params: {
  collectionId: string
  windowAmount?: number
  windowUnit?: import("@nodaro/shared/nodes").CollectionReadWindowUnit
  limit?: number
  order?: import("@nodaro/shared/nodes").CollectionReadOrder
  textFormat?: import("@nodaro/shared/nodes").CollectionDigestFormat
  usage?: import("@nodaro/shared/nodes").CollectionUsage
  nodeId?: string
}): Promise<{ jobId: string; records: import("@nodaro/shared/nodes").CollectionRecord[]; text: string; count: number; since: string; collection: { id: string; name: string } }> {
  const body: Record<string, unknown> = { collectionId: params.collectionId }
  if (params.windowAmount !== undefined) body.windowAmount = params.windowAmount
  if (params.windowUnit) body.windowUnit = params.windowUnit
  if (params.limit !== undefined) body.limit = params.limit
  if (params.order) body.order = params.order
  if (params.textFormat) body.textFormat = params.textFormat
  if (params.usage) body.usage = params.usage
  if (params.nodeId) body.nodeId = params.nodeId
  return apiJson("/v1/collection-read", { body, workflowId: true, label: "apiErr.collectionRead" })
}

/**
 * What a post reader's route answers: the posts of the period (the Social
 * Search shape), their digest, the range read — or the job alone when the
 * read did not complete (cancelled, or held by a result policy).
 */
export interface SocialReadResponse {
  readonly jobId: string
  readonly posts?: import("@nodaro/shared/social").SocialPost[]
  readonly text?: string
  readonly count?: number
  readonly from?: string
  readonly to?: string
}

/** The period fields both post readers send; a day only in day mode, with the timezone it was picked in. */
function socialReadPeriodBody(params: {
  period?: import("@nodaro/shared/social").SocialReadPeriod
  windowAmount?: number
  windowUnit?: import("@nodaro/shared/nodes").CollectionReadWindowUnit
  day?: string
  timezone?: string
  limit?: number
  order?: import("@nodaro/shared/nodes").CollectionReadOrder
  platform?: string
  nodeId?: string
}): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  if (params.period) body.period = params.period
  if (params.windowAmount !== undefined) body.windowAmount = params.windowAmount
  if (params.windowUnit) body.windowUnit = params.windowUnit
  if (params.period === "day") {
    if (params.day) body.day = params.day
    if (params.timezone) body.timezone = params.timezone
  }
  if (params.limit !== undefined) body.limit = params.limit
  if (params.order) body.order = params.order
  if (params.platform) body.platform = params.platform
  if (params.nodeId) body.nodeId = params.nodeId
  return body
}

/** Read Inspiration: the person's saved posts of the period, optionally one platform and one tag. */
export async function inspirationReadApi(params: Parameters<typeof socialReadPeriodBody>[0] & { tag?: string }): Promise<SocialReadResponse> {
  const body = socialReadPeriodBody(params)
  if (params.tag && params.tag.trim()) body.tag = params.tag.trim()
  return apiJson("/v1/inspiration-read", { body, workflowId: true, label: "apiErr.inspirationRead" })
}

/** Read Competitor: a tracked brand's posts of the period as its scans found them. */
export async function competitorReadApi(params: Parameters<typeof socialReadPeriodBody>[0] & { competitorId: string; role?: import("@nodaro/shared/social").CompetitorReadRole }): Promise<SocialReadResponse> {
  const body = { ...socialReadPeriodBody(params), competitorId: params.competitorId, ...(params.role ? { role: params.role } : {}) }
  return apiJson("/v1/competitor-read", { body, workflowId: true, label: "apiErr.competitorRead" })
}

/** What the Save to Collection node's route answers: the record saved (or already there), the outcome, the collection. */
export async function collectionWriteApi(params: {
  collectionId: string
  item?: unknown
  title?: string
  text?: string
  link?: string
  dedupeKey?: string
  media?: ReadonlyArray<{ type: "image" | "video"; url: string }>
  markSourceUsed?: boolean
  nodeId?: string
}): Promise<{
  jobId: string
  record: import("@nodaro/shared/nodes").CollectionRecord
  outcome: import("@nodaro/shared/nodes").CollectionWriteOutcome
  evicted: number
  markedUsed?: boolean
  collection: { id: string; name: string }
}> {
  const body: Record<string, unknown> = { collectionId: params.collectionId }
  if (params.item !== undefined) body.item = params.item
  if (params.title) body.title = params.title
  if (params.text) body.text = params.text
  if (params.link) body.link = params.link
  if (params.dedupeKey) body.dedupeKey = params.dedupeKey
  if (params.media && params.media.length > 0) body.media = params.media
  if (params.markSourceUsed) body.markSourceUsed = true
  if (params.nodeId) body.nodeId = params.nodeId
  return apiJson("/v1/collection-write", { body, workflowId: true, label: "apiErr.collectionWrite" })
}

/** The feed's stored position for a node of a saved workflow (null when it has none). */
export async function getTelegramFeedCursor(workflowId: string, nodeId: string, channel?: string): Promise<{ lastSeenId: number | null; updatedAt: string | null }> {
  const query = new URLSearchParams({ workflowId, nodeId, ...(channel?.trim() ? { channel: channel.trim() } : {}) })
  const res = await apiRequest<{ data: { lastSeenId: number | null; updatedAt: string | null } }>(
    `/v1/telegram-channel/cursor?${query.toString()}`,
    "apiErr.loadFeedCursor",
  )
  return res.data
}

/** Forget the feed's position (for this channel): the next run reads the newest posts again. */
export async function resetTelegramFeedCursor(workflowId: string, nodeId: string, channel?: string): Promise<{ ok: boolean; deleted: boolean }> {
  const res = await apiJson<{ data: { ok: boolean; deleted: boolean } }>("/v1/telegram-channel/cursor/reset", {
    body: { workflowId, nodeId, ...(channel?.trim() ? { channel: channel.trim() } : {}) },
    label: "apiErr.resetFeedCursor",
  })
  return res.data
}

export async function socialPublishApi(params: {
  platform: string
  action: string
  connectionId?: string
  mediaUrl?: string
  mediaItems?: Array<{ type: "photo" | "video"; url: string }>
  caption?: string
  title?: string
  description?: string
  tags?: string[]
  privacy?: string
  tiktok?: import("@/lib/tiktok-post").TiktokPostSettings
  aiGenerated?: boolean
  paidPromotion?: boolean
  madeForKids?: boolean
  categoryId?: string
  thumbnailUrl?: string
  collaborators?: readonly string[]
  replySettings?: string
  linkUrl?: string
  firstComment?: string
  firstCommentDelayMinutes?: number
  chatId?: string
  parseMode?: string
}): Promise<{ jobId: string; success: boolean; platformPostId?: string; platformPostUrl?: string; warning?: string }> {
  const body: Record<string, unknown> = { platform: params.platform, action: params.action }
  if (params.connectionId) body.connectionId = params.connectionId
  if (params.mediaUrl) body.mediaUrl = params.mediaUrl
  if (params.mediaItems && params.mediaItems.length > 0) body.mediaItems = params.mediaItems
  if (params.caption) body.caption = params.caption
  if (params.title) body.title = params.title
  if (params.description) body.description = params.description
  if (params.tags && params.tags.length > 0) body.tags = params.tags
  if (params.privacy) body.privacy = params.privacy
  if (params.tiktok) body.tiktok = params.tiktok
  if (params.aiGenerated !== undefined) body.aiGenerated = params.aiGenerated
  if (params.paidPromotion) body.paidPromotion = true
  if (params.madeForKids !== undefined) body.madeForKids = params.madeForKids
  if (params.categoryId) body.categoryId = params.categoryId
  if (params.thumbnailUrl) body.thumbnailUrl = params.thumbnailUrl
  if (params.collaborators?.length) body.collaborators = params.collaborators
  if (params.replySettings) body.replySettings = params.replySettings
  if (params.linkUrl) body.linkUrl = params.linkUrl
  if (params.firstComment) body.firstComment = params.firstComment
  if (params.firstCommentDelayMinutes) body.firstCommentDelayMinutes = params.firstCommentDelayMinutes
  if (params.chatId) body.chatId = params.chatId
  if (params.parseMode) body.parseMode = params.parseMode

  return apiJson("/v1/social/publish", {
    body,
    workflowId: true,
    label: "apiErr.publishToSocialMedia",
  })
}

/** What a connected TikTok account may post right now: its name, visibility options and limits. */
export async function getTiktokCreatorInfo(connectionId: string): Promise<import("@/lib/tiktok-post").TiktokCreatorInfo> {
  const res = await apiJson<{ creatorInfo: import("@/lib/tiktok-post").TiktokCreatorInfo }>(
    `/v1/social/connections/${encodeURIComponent(connectionId)}/creator-info`,
    { method: "GET", label: "apiErr.fetchTiktokCreatorInfo" },
  )
  return res.creatorInfo
}

export async function getSocialConnections(): Promise<{ connections: Array<SocialConnection & { created_at: string }> }> {
  return apiJson("/v1/social/connections", {
    method: "GET",
    label: "apiErr.fetchSocialConnections",
  })
}

export async function getSocialAuthUrl(platform: string): Promise<{ url: string }> {
  return apiJson(`/v1/social/auth-url?platform=${encodeURIComponent(platform)}`, {
    method: "GET",
    label: "apiErr.getAuthURL",
  })
}

export interface SocialProviderField {
  key: string
  label: string
  type: "text" | "password"
  hint?: string
  defaultValue?: string
  validation?: string
}

export interface SocialProviderInfo {
  id: string
  label: string
  connectKind:
    | "oauth2"
    | "oauth2_between_steps"
    | "custom_fields"
    | "self_hosted_oauth"
    | "bot_token"
    | "web3"
    | "extension"
  editor: "none" | "normal" | "markdown" | "html"
  /**
   * Which tab the Integrations grid files this network under. Declared by the
   * backend registry so the frontend keeps no network list of its own — and
   * NOT derivable from `editor`, which describes the composer: Discord and
   * Reddit take markdown but are feeds, WordPress takes html but is a site.
   */
  category: "social" | "publishing"
  capabilities: {
    schedule: boolean
    comment: boolean
    media: string[]
    refresh: "real" | "reconnect" | "none"
  }
  available: boolean
  missingEnv?: string[]
  setupHint?: string
  customFields?: SocialProviderField[]
}

/** Registry metadata + per-deployment availability — drives the Integrations grid. */
export async function getSocialProviders(): Promise<{ providers: SocialProviderInfo[] }> {
  return apiJson("/v1/social/providers", {
    method: "GET",
    label: "apiErr.fetchSocialProviders",
  })
}

/** Connect a custom_fields network (API key / app password / instance login). */
export async function connectSocialCustom(
  platform: string,
  fields: Record<string, string>,
): Promise<{ success: boolean; platform: string; username?: string }> {
  return apiJson("/v1/social/connect/custom", {
    body: { platform, fields },
    label: "apiErr.connect",
  })
}

/**
 * Publish here by default, for this platform.
 *
 * Which account a publish node uses when it names none — the normal case for
 * anything the Copilot builds, since it is forbidden to write a destination.
 */
export async function setDefaultSocialConnection(connectionId: string): Promise<void> {
  const res = await fetch(`/v1/social/connections/${encodeURIComponent(connectionId)}/default`, {
    method: "PUT",
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    throwApiError(body, "integ.toastDefaultFailed")
  }
}

export async function disconnectSocial(connectionId: string): Promise<{ success: boolean }> {
  return apiJson(`/v1/social/connections/${encodeURIComponent(connectionId)}`, {
    method: "DELETE",
    label: "integ.toastDisconnectFailed",
  })
}

export async function connectTelegram(botToken: string) {
  return apiJson<{ success: boolean; botName: string; botUsername: string }>(
    "/v1/social/telegram/connect",
    { body: { botToken }, label: "apiErr.connectTelegramBot" },
  )
}

export async function activateTelegramTrigger(params: {
  workflowId: string
  connectionId: string
  chatIdFilter?: string
  messageTypeFilters?: string[]
}) {
  return apiJson<{ triggerId: string; webhookToken: string }>(
    "/v1/telegram/triggers",
    { body: params, label: "apiErr.activateTelegramTrigger" },
  )
}

export async function deactivateTelegramTrigger(triggerId: string) {
  return apiJson<{ success: boolean }>(
    `/v1/telegram/triggers/${encodeURIComponent(triggerId)}`,
    { method: "DELETE", label: "apiErr.deactivateTelegramTrigger" },
  )
}

// ---------------------------------------------------------------------------
// Published Apps (Mini-Apps)
// ---------------------------------------------------------------------------

export interface AppVersion {
  version: number
  id: string
  createdAt: string
}

export interface PublishedApp {
  id: string
  workflowId: string
  projectId: string | null
  creatorId: string
  version: number
  slug: string
  name: string
  description: string
  iconUrl: string | null
  snapshotNodes: unknown[]
  snapshotEdges: unknown[]
  snapshotSettings: Record<string, unknown>
  isActive: boolean
  isListed: boolean
  isEmbeddable: boolean
  allowedOrigins: string[]
  estimatedCredits: number
  /** `estimatedCredits` holds a metered LLM call's ESTIMATE (charged its actual usage): shown `≈N`. Absent: a fixed price. */
  estimatedCreditsIsEstimate?: boolean
  /** Credits per minute of the recording the app is given (decided 2026-10-07):
   *  the price is `estimatedCredits` plus this per minute. 0 or absent: none. */
  perMinuteCredits?: number
  /** The preview part's per minute before the creator's fee (its percentage applies per minute). */
  basePerMinuteCredits?: number
  /** The Render finals' per minute, which the fee never marks up. */
  finalPerMinuteCredits?: number
  /** The part of the price the creator's fee applies to: the app run (its preview). */
  baseEstimatedCredits?: number
  /** The Render finals' part of the price: never marked up by the creator's fee (decided 2026-10-06). */
  finalEstimatedCredits?: number
  /** The app run alone, from the runner payload (GET /v1/app/:slug): the listed
   *  price less its Render final part. The Run button's listing (review round F4). */
  runEstimatedCredits?: number
  /** The app run's own per-minute part, as `runEstimatedCredits`. */
  runPerMinuteCredits?: number
  /** Does this server charge Edit Plan per started minute (review round F1,
   *  decided 2026-10-07)? Seeds the runner's estimate, which then prices Edit
   *  Plan the way the run reserves it. Absent (an older server): the steps. */
  editPlanPerMinute?: boolean
  /** Credits per item beyond the saved count of a List the app user fills
   *  (decided 2026-10-07), or per line of a text that fills one; 0 or absent: none. */
  perItemCredits?: number
  /** "Up to" (decided 2026-10-14): the most a run can cost over the choices the app's user has; present only when above the "from" figures. */
  maxEstimatedCredits?: number
  maxPerMinuteCredits?: number
  maxPerItemCredits?: number
  /** The preview part's per item before the creator's fee. */
  basePerItemCredits?: number
  /** The Render finals' per item, which the fee never marks up. */
  finalPerItemCredits?: number
  /** The app run's own per-item part, as `runEstimatedCredits`. */
  runPerItemCredits?: number
  thumbnailNodeId: string | null
  category: string
  outputTypes: string[]
  tags: string[]
  previewMediaUrl: string | null
  previewMediaType: string | null
  supportsRemix: boolean
  creatorDisplayName: string | null
  totalRunCount: number
  favoriteCount: number
  createdAt: string
  runCount?: number
  versions?: AppVersion[]
  monetizationEnabled?: boolean
  monetizationFlatFee?: number
  monetizationPercent?: number
  publishType?: "app" | "component"
  componentMetadata?: Record<string, unknown> | null
  deletedAt: string | null
}

/** Slim card type returned by /v1/apps/browse (no snapshot data) */
export interface AppBrowseCard {
  id: string
  slug: string
  name: string
  description: string
  iconUrl: string | null
  estimatedCredits: number
  /** `estimatedCredits` holds a metered LLM call's ESTIMATE (charged its actual
   *  usage after the run): the card shows it `≈N` (spec §8.5). Supplied by the
   *  listing's price (Task 12); absent: a fixed price, shown as before. */
  estimatedCreditsIsEstimate?: boolean
  /** Credits per minute of the recording the app is given; 0 or absent: none. */
  perMinuteCredits?: number
  /** Credits per item beyond the saved count of a List the app user fills, or per line of a text that fills one; 0 or absent: none. */
  perItemCredits?: number
  /** "Up to" (decided 2026-10-14): the most a run can cost over the choices the app's user has; present only when above the "from" figures. */
  maxEstimatedCredits?: number
  maxPerMinuteCredits?: number
  maxPerItemCredits?: number
  category: string
  outputTypes: string[]
  tags: string[]
  previewMediaUrl: string | null
  previewMediaType: string | null
  supportsRemix: boolean
  creatorId: string
  creatorDisplayName: string | null
  totalRunCount: number
  favoriteCount: number
  createdAt: string
  publishType?: "app" | "component"
  componentMetadata?: Record<string, unknown> | null
}

/** An app run's Render final, as the run views carry it. */
export interface AppRunFinalExecution {
  id: string
  status: string
  completedNodes: number | null
  totalNodes: number | null
  errorMessage: string | null
  completedAt: string | null
  creditsUsed: number | null
  /**
   * A failed final a deployment's external wallet declined: what the wallet
   * said (`reason`, `offer`, `actionUrl`), absent otherwise. Read again by
   * the shared rules before it is shown (`walletRefusalCarried`).
   */
  walletRefusal?: unknown
}

export interface AppRun {
  id: string
  appId: string
  executionId: string | null
  runnerId: string
  creditsUsed: number
  name: string | null
  inputValues: Record<string, Record<string, unknown>> | null
  status: string
  createdAt: string
  version?: number | null
  thumbnailUrl?: string | null
  // Flat fields from list endpoint
  nodeStates?: Record<string, unknown> | null
  completedNodes?: number
  totalNodes?: number
  completedAt?: string | null
  hiddenNodes?: string[] | null
  /** The runner's own edits alone (`app_runs.node_states`) — what a PATCH of `nodeStates` replaces. */
  nodeStateEdits?: Record<string, unknown> | null
  /** The run's Render final: a continuation outside the run (its results are merged into the node states). */
  finalExecution?: AppRunFinalExecution | null
  // Nested execution from detail endpoint
  execution?: {
    status: string
    /** See WorkflowExecution.outcome. */
    outcome?: 'succeeded' | 'nothing_new'
    nodeStates: Record<string, unknown>
    totalNodes: number
    completedNodes: number
    failedNodes: number
    totalCreditsUsed: number | null
    completedAt: string | null
    errorMessage: string | null
  }
}

/** Publish a workflow as a mini-app or component. */
export async function publishApp(data: {
  workflowId: string
  name: string
  slug?: string
  description?: string
  iconUrl?: string
  thumbnailNodeId?: string | null
  category?: string
  outputTypes?: string[]
  tags?: string[]
  previewMediaUrl?: string
  previewMediaType?: string
  supportsRemix?: boolean
  isListed?: boolean
  publishType?: "app" | "component"
  componentMetadata?: Record<string, unknown>
}): Promise<PublishedApp> {
  return apiRequest<PublishedApp>(
    "/v1/apps/publish",
    "apiErr.publishMiniApp",
    { method: "POST", body: data },
  )
}

/** Get latest published app for a workflow (owner only). Returns null if none. */
export async function getAppByWorkflow(workflowId: string): Promise<PublishedApp | null> {
  try {
    return await apiRequest<PublishedApp>(
      `/v1/apps/by-workflow/${encodeURIComponent(workflowId)}`,
      "apiErr.loadApp",
    )
  } catch {
    return null
  }
}

/** Get the latest version info for a component by slug. */
export async function getLatestComponentVersion(slug: string): Promise<{
  latestVersion: number
  latestVersionId: string
}> {
  return apiRequest(
    `/v1/apps/by-slug/${encodeURIComponent(slug)}/latest-version`,
    "apiErr.fetchLatestComponentVersion",
  )
}

/** List creator's published apps. */
export async function getMyApps(): Promise<PublishedApp[]> {
  return apiRequest<PublishedApp[]>(
    "/v1/apps/mine",
    "apiErr.loadApps",
  )
}

/** Update published app metadata. */
export async function updateApp(appId: string, data: {
  name?: string
  description?: string
  isActive?: boolean
  isListed?: boolean
  isEmbeddable?: boolean
  allowedOrigins?: string[]
  thumbnailNodeId?: string | null
  category?: string
  outputTypes?: string[]
  tags?: string[]
  previewMediaUrl?: string | null
  previewMediaType?: string | null
  supportsRemix?: boolean
  monetizationEnabled?: boolean
  monetizationFlatFee?: number
  monetizationPercent?: number
}): Promise<PublishedApp> {
  return apiRequest<PublishedApp>(
    `/v1/apps/${encodeURIComponent(appId)}`,
    "devApp.failedUpdate",
    { method: "PATCH", body: data },
  )
}

/** Soft-delete a published app (sets deleted_at + is_active=false; restorable via /restore). */
export async function deactivateApp(appId: string): Promise<void> {
  return apiRequest(
    `/v1/apps/${encodeURIComponent(appId)}`,
    "devApps.failedDelete",
    { method: "DELETE" },
  )
}

/** Restore a soft-deleted app (clears deleted_at, leaves is_active=false). */
export async function restoreApp(appId: string): Promise<{ success: boolean; restored: boolean }> {
  return apiRequest(
    `/v1/apps/${encodeURIComponent(appId)}/restore`,
    "apiErr.restoreApp",
    { method: "POST" },
  )
}

/** Admin-only: hard-delete a soft-deleted app for legal compliance. */
export async function expungeApp(appId: string, reason: string): Promise<{
  success: boolean
  expungedAt: string
  r2KeysCollected: number
  r2KeysDeleted: number
  r2Errors: number
  /** The app's own runs' workflow executions whose content was erased. */
  executionsRedacted: number
  /** Those executions' jobs whose content was erased. */
  jobsRedacted: number
  /** Component inner runs' own app runs (on the component's app) whose content was erased. */
  innerRunsRedacted: number
  /** Diagnostic reports filed for those executions and jobs whose title and payload were cleared (the rows stay). */
  reportsRedacted: number
  /** The runs whose content was erased. */
  runsErased: number
  /** The runs left as they were because something of theirs is still in flight. */
  runsSkipped: number
  /** False while runs were skipped: the app stays soft-deleted for another expunge. */
  appDeleted: boolean
  /**
   * Erased runs whose own execution predates run tagging: an earlier execution
   * of such a run, if it was re-run back then, was not found and keeps its
   * content. A lower bound.
   */
  runsBeforeRunTag: number
  auditWarning?: string
}> {
  return apiRequest(
    `/v1/admin/apps/${encodeURIComponent(appId)}/expunge`,
    "apiErr.expungeApp",
    { method: "DELETE", body: { reason } },
  )
}

/** Browse marketplace apps (public). */
export async function browseApps(params: {
  cursor?: string
  limit?: number
  category?: string
  outputType?: string
  tag?: string
  search?: string
  sort?: "popular" | "newest" | "most-favorited"
  creatorId?: string
  favoritesOnly?: boolean
  publishType?: "app" | "component"
}): Promise<{ data: AppBrowseCard[]; nextCursor: string | null }> {
  const qs = new URLSearchParams()
  if (params.cursor) qs.set("cursor", params.cursor)
  if (params.limit) qs.set("limit", String(params.limit))
  if (params.category) qs.set("category", params.category)
  if (params.outputType) qs.set("outputType", params.outputType)
  if (params.tag) qs.set("tag", params.tag)
  if (params.search) qs.set("search", params.search)
  if (params.sort) qs.set("sort", params.sort)
  if (params.creatorId) qs.set("creatorId", params.creatorId)
  if (params.favoritesOnly) qs.set("favoritesOnly", "true")
  if (params.publishType) qs.set("publishType", params.publishType)
  const qsStr = qs.toString()
  const headers: Record<string, string> = params.favoritesOnly ? await getAuthHeaders() : {}
  const res = await fetch(`/v1/apps/browse${qsStr ? `?${qsStr}` : ""}`, { headers })
  if (!res.ok) throw new Error(tx("apiErr.browseApps"))
  return res.json()
}

/** Toggle favorite on a marketplace app. */
export async function toggleAppFavorite(appId: string): Promise<{ favorited: boolean }> {
  return apiRequest<{ favorited: boolean }>(
    "/v1/apps/favorite",
    "apiErr.toggleFavorite",
    { method: "POST", body: { appId } },
  )
}

/** Get user's favorited app IDs. */
export async function getAppFavorites(): Promise<string[]> {
  const json = await apiRequest<{ data: string[] }>(
    "/v1/apps/favorites",
    "apiErr.fetchFavorites",
  )
  return json.data
}

/** Load a published app by slug (public). Optionally load a specific version. */
/**
 * The route is public, but on a deployment that does not allow public work it
 * serves an app's page to its creator alone (an admin keeps a preview), so the
 * token goes along when there is one — as `getTemplateBySlug` does. Anonymous
 * callers still work: `getAuthHeaders()` returns `{}` with no session, and an
 * embed's frame has none.
 */
export async function getPublishedApp(slug: string, version?: number): Promise<PublishedApp> {
  const params = new URLSearchParams()
  if (version) params.set("version", String(version))
  const qs = params.toString()
  return apiRequest<PublishedApp>(
    `/v1/app/${encodeURIComponent(slug)}${qs ? `?${qs}` : ""}`,
    "apiErr.loadApp",
  )
}

/** Run a published app (runner pays credits). */
export async function runPublishedApp(
  slug: string,
  inputOverrides?: Record<string, Record<string, unknown>>,
  runId?: string,
  version?: number,
  headless?: boolean,
): Promise<{ executionId: string; runId: string; status: string }> {
  return apiRequest(
    `/v1/app/${encodeURIComponent(slug)}/run`,
    "apiErr.runApp",
    {
      method: "POST",
      // `reviewer: "app"` marks the app runner's own run: a person is here to
      // review a Preview render and press Render final on its card. A headless
      // call has nobody there, so it never carries the mark.
      body: { inputOverrides, runId, version, headless, ...(headless ? {} : { reviewer: "app" }) },
    },
  )
}

/**
 * Render final of an app run whose render made a Preview: the render at
 * Final and the nodes after it, as a continuation outside the run (charged to
 * the runner, no creator markup). The server decides what runs.
 */
export async function renderAppRunFinal(
  slug: string,
  runId: string,
  renderNodeId: string,
  /** One key per click: a retry of the same click starts one final. */
  idempotencyKey?: string,
): Promise<{ executionId: string; runId: string; status: string }> {
  const headers = withIdempotencyHeader({ ...(await getAuthHeaders()), "Content-Type": "application/json" }, idempotencyKey)
  const res = await fetch(
    `${API_BASE_URL}/v1/app/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/render-final`,
    { method: "POST", headers, body: JSON.stringify({ renderNodeId, reviewer: "app" }) },
  )
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  // A final of this run already rendering: follow it.
  if (res.status === 409 && typeof json?.executionId === "string") throw new WorkflowAlreadyRunningError(json.executionId)
  if (!res.ok) throwApiError(json, "apiErr.renderFinal")
  return json as { executionId: string; runId: string; status: string }
}

/** One step an app run's Retry runs again: a node the failed run did not complete. */
export interface AppRunResumeStep {
  readonly nodeId: string
  readonly type: string
  /** The node's own label in the app, when it has one. */
  readonly label: string | null
}

/** What an app run's Retry would run and charge (`dryRun`); nothing is created. */
export interface AppRunResumePlan {
  readonly runId: string
  readonly continuesExecutionId: string
  /** The app version the run ran, which the Retry continues. */
  readonly appVersion: number | null
  readonly nodeIds: readonly string[]
  readonly steps: readonly AppRunResumeStep[]
  /** What it is expected to charge, the creator's markup included; null without credits. */
  readonly estimatedCredits: number | null
  /** Clips the failed run finished that the Retry hands back at no cost. */
  readonly reusedClips: number
  /** Whether the balance and the runner's app credits cover it; null without credits. */
  readonly sufficient: boolean | null
  readonly available: number | null
  /** Present only when the runner's app credits are what stops it. */
  readonly appCreditsAllowance?: number
}

/**
 * POST /v1/app/:slug/runs/:runId/resume — Retry of a failed app run: what it did not complete
 * runs again, everything it completed is reused. `dryRun` answers the plan and creates nothing.
 * A refusal throws with its `code` (`app_run_version_changed`, `app_run_version_unavailable`,
 * `continuation_not_failed`, …).
 */
export async function planAppRunResume(
  slug: string,
  runId: string,
  /** The app version the runner is on (what starting over would run); absent: the app's latest. */
  version?: number,
): Promise<AppRunResumePlan> {
  const res = await fetch(`${API_BASE_URL}/v1/app/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/resume`, {
    method: "POST",
    headers: { ...(await getAuthHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify({ dryRun: true, reviewer: "app", ...(version ? { version } : {}) }),
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) throwApiError(json, "apiErr.retryRun")
  return (json as { data: AppRunResumePlan }).data
}

/** Start the Retry `planAppRunResume` described: the run's execution moves to the new one. */
export async function resumeAppRun(slug: string, runId: string, version?: number): Promise<{ executionId: string; runId: string; status: string }> {
  const res = await fetch(`${API_BASE_URL}/v1/app/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/resume`, {
    method: "POST",
    headers: { ...(await getAuthHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify({ reviewer: "app", ...(version ? { version } : {}) }),
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  // Still running (a Retry another tab started): follow it.
  if (res.status === 409 && typeof json?.executionId === "string") throw new WorkflowAlreadyRunningError(json.executionId)
  if (!res.ok) throwApiError(json, "apiErr.retryRun")
  return json as { executionId: string; runId: string; status: string }
}

/** Execute a component node — creates a wrapper job and runs the inner workflow. */
export async function executeComponent(params: {
  appSlug: string
  inputOverrides?: Record<string, Record<string, unknown>>
  pinnedVersion?: number
  workflowId?: string
}): Promise<{ jobId: string }> {
  return apiRequest(
    "/v1/component/execute",
    "apiErr.executeComponent",
    { method: "POST", body: params },
  )
}

/** How long the SERVER waits on a component run: its base wait plus the
 *  budget excess of the long renders the run's inner execution dispatched
 *  (podcast Track 0.11). `budgetExcessMs` 0 = nothing budgeted dispatched
 *  yet; `pendingBudgetedNodes` = the run may still dispatch one (absent from
 *  an older server — read as false). */
export interface ComponentWaitLimit {
  budgetExcessMs: number
  waitLimitMs: number
  pendingBudgetedNodes?: boolean
}

export async function getComponentWaitLimit(jobId: string): Promise<ComponentWaitLimit> {
  const { data } = await apiRequest<{ data: ComponentWaitLimit }>(
    `/v1/component/execute/${encodeURIComponent(jobId)}/wait-limit`,
    "apiErr.readTheComponentSWaitLimit",
  )
  return data
}

/** How many jobs of each kind a concurrency line runs at once. */
export interface LaneSizes {
  provider: number
  llm: number
  local: number
  run: number
}

/**
 * `GET /v1/me/lanes`: whether concurrency lanes are enforced, and the caller's
 * lines — the personal one, and the one the request is billed to when that is
 * another (a workspace's, or the deployment payer's). Exactly one line is
 * `current`: the billed one. With `workflowId`, the line that workflow's jobs
 * count in (its workspace wins over the selected one).
 */
export interface MyLanes {
  enforced: boolean
  lines: Array<{ payer: string; current: boolean; sizes: LaneSizes }>
}

export async function getMyLanes(opts: { workflowId?: string; signal?: AbortSignal } = {}): Promise<MyLanes> {
  const query = opts.workflowId ? `?workflowId=${encodeURIComponent(opts.workflowId)}` : ""
  const { data } = await apiRequest<{ data: MyLanes }>(`/v1/me/lanes${query}`, "apiErr.loadConcurrencyLimits", opts.signal ? { signal: opts.signal } : undefined)
  return data
}

/** What a component's run costs at the given settings. */
export interface ComponentEstimate {
  /** With each of its inputs given: the texts in `exposedSettings` as they are, any other as one line. */
  estimatedCredits: number
  /** With `emptyInputs` left empty; present only when that costs more. */
  estimatedCreditsWithoutPictures?: number
  estimatedCreditsIsEstimate?: boolean
  /** The price grows with the length of a recording the run is given, which neither figure knows. */
  estimatedCreditsGrowWithLength?: boolean
  /** What this caller's run pays the creator on top, in neither figure; absent when it pays nothing. */
  creatorFee?: { flatFee: number; percent: number }
}

/** Estimate component credits with setting overrides: the server's answer as it comes. The price a run is charged is `componentRunPrice`'s (lib/component-credits.ts). */
export async function estimateComponentCredits(
  params: {
    appSlug: string
    pinnedVersion?: number
    /** What is set on its nodes, and the texts its inputs are known to be given. */
    exposedSettings?: Record<string, unknown>
    /** The inputs the run leaves empty, by id; absent, all of them that no setting fills. */
    emptyInputs?: string[]
  },
  opts: { readonly signal?: AbortSignal } = {},
): Promise<ComponentEstimate> {
  return apiRequest(
    "/v1/component/estimate-credits",
    "apiErr.estimateCredits",
    { method: "POST", body: params, signal: opts.signal },
  )
}

/** Create a draft run (before execution). */
export async function createAppRun(
  slug: string,
  inputValues?: Record<string, Record<string, unknown>>,
  version?: number,
): Promise<{ id: string; createdAt: string; inputValues: Record<string, Record<string, unknown>> | null; status: string }> {
  return apiRequest(
    `/v1/app/${encodeURIComponent(slug)}/runs`,
    "apiErr.createRun",
    { method: "POST", body: { inputValues, version } },
  )
}

/** Update a draft run's input values, name, hidden nodes, and/or edited node states. */
export async function updateAppRunInputs(
  slug: string,
  runId: string,
  inputValues?: Record<string, Record<string, unknown>>,
  name?: string | null,
  hiddenNodes?: string[],
  nodeStates?: Record<string, unknown>,
): Promise<{ id: string; inputValues: Record<string, Record<string, unknown>> }> {
  const body: Record<string, unknown> = {}
  if (inputValues !== undefined) body.inputValues = inputValues
  if (name !== undefined) body.name = name
  if (hiddenNodes !== undefined) body.hiddenNodes = hiddenNodes
  if (nodeStates !== undefined) body.nodeStates = nodeStates
  return apiRequest(
    `/v1/app/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}`,
    "apiErr.updateRun",
    { method: "PATCH", body },
  )
}

/** List runner's past runs for a published app. */
export async function getAppRuns(
  slug: string,
  cursor?: string,
  options?: { archived?: boolean },
): Promise<{ data: AppRun[]; nextCursor: string | null }> {
  const params = new URLSearchParams()
  if (cursor) params.set("cursor", cursor)
  if (options?.archived) params.set("archived", "true")
  const qs = params.toString()
  return apiRequest(
    `/v1/app/${encodeURIComponent(slug)}/runs${qs ? `?${qs}` : ""}`,
    "apiErr.loadRuns",
  )
}

/** Get a specific run's details. */
export async function getAppRun(slug: string, runId: string): Promise<AppRun> {
  return apiRequest<AppRun>(
    `/v1/app/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}`,
    "apiErr.loadRun",
  )
}

/** Soft-delete a run (move to archive). The run can be restored from the archive view. */
export async function deleteAppRun(slug: string, runId: string): Promise<void> {
  return apiRequest(
    `/v1/app/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}`,
    "apiErr.archiveRun",
    { method: "DELETE" },
  )
}

/** Restore a soft-deleted run from the archive. */
export async function restoreAppRun(slug: string, runId: string): Promise<void> {
  return apiRequest(
    `/v1/app/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/restore`,
    "archive.failedRestore",
    { method: "POST", body: {} },
  )
}

/** Permanently delete an archived run. Run must already be soft-deleted. */
export async function permanentlyDeleteAppRun(slug: string, runId: string): Promise<void> {
  return apiRequest(
    `/v1/app/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/permanent`,
    "apiErr.permanentlyDeleteRun",
    { method: "DELETE" },
  )
}

export interface ArchivedAppRun {
  id: string
  appSlug: string | null
  appName: string | null
  appIconUrl: string | null
  createdAt: string
  deletedAt: string
  name: string | null
  status: string
  creditsUsed: number
  thumbnailUrl: string | null
  completedAt: string | null
}

/** List all archived runs across all apps for the authenticated user. */
export async function getArchivedRuns(cursor?: string): Promise<{ data: ArchivedAppRun[]; nextCursor: string | null }> {
  const params = new URLSearchParams()
  if (cursor) params.set("cursor", cursor)
  const qs = params.toString()
  return apiRequest(
    `/v1/me/archived-runs${qs ? `?${qs}` : ""}`,
    "apiErr.loadArchivedRuns",
  )
}

/** Poll execution status for an app run (reuses presentation status endpoint pattern). */
export async function getAppExecutionStatus(execId: string): Promise<{
  status: string
  node_states: Record<string, unknown>
  total_nodes: number
  completed_nodes: number
  failed_nodes: number
  error_message: string | null
  /** See WorkflowExecution.outcome. */
  outcome?: 'succeeded' | 'nothing_new'
}> {
  const res = await apiRequest<{ data: Record<string, unknown> }>(
    `/v1/workflow-executions/${encodeURIComponent(execId)}`,
    "apiErr.getExecutionStatus",
  )
  const d = res.data
  return {
    status: d.status as string,
    node_states: (d.nodeStates ?? {}) as Record<string, unknown>,
    total_nodes: (d.totalNodes ?? 0) as number,
    completed_nodes: (d.completedNodes ?? 0) as number,
    failed_nodes: (d.failedNodes ?? 0) as number,
    error_message: (d.errorMessage ?? null) as string | null,
    outcome: d.outcome as 'succeeded' | 'nothing_new' | undefined,
  }
}

// ---------------------------------------------------------------------------
// App Analytics (Creator)
// ---------------------------------------------------------------------------

export interface AnalyticsPeriod {
  totalRuns: number
  uniqueRunners: number
  totalCredits: number
  successfulRuns: number
  failedRuns: number
}

export interface DailyAnalytics {
  date: string
  totalRuns: number
  uniqueRunners: number
  totalCredits: number
  successfulRuns: number
  failedRuns: number
}

export interface AppAnalytics {
  today: AnalyticsPeriod
  last7Days: AnalyticsPeriod
  last30Days: AnalyticsPeriod
  allTime: AnalyticsPeriod
  daily: DailyAnalytics[]
}

/** Get aggregated analytics for a published app. */
export async function getAppAnalytics(appId: string): Promise<AppAnalytics> {
  return apiRequest<AppAnalytics>(
    `/v1/apps/${encodeURIComponent(appId)}/analytics`,
    "apiErr.loadAnalytics",
  )
}

export interface AnalyticsRun {
  id: string
  runnerId: string
  creditsUsed: number
  createdAt: string
  status: string
  completedNodes: number
  totalNodes: number
  completedAt: string | null
}

/** Get paginated run list for creator analytics. */
export async function getAppAnalyticsRuns(appId: string, cursor?: string): Promise<{ data: AnalyticsRun[]; nextCursor: string | null }> {
  const params = new URLSearchParams()
  if (cursor) params.set("cursor", cursor)
  const qs = params.toString()
  return apiRequest(
    `/v1/apps/${encodeURIComponent(appId)}/analytics/runs${qs ? `?${qs}` : ""}`,
    "apiErr.loadAnalyticsRuns",
  )
}

// ---------------------------------------------------------------------------
// Monetization Defaults & Earnings
// ---------------------------------------------------------------------------

/** Get user's default monetization fees. */
export async function getMonetizationDefaults(): Promise<{ flatFee: number; percent: number }> {
  return apiRequest("/v1/user/monetization-defaults", "apiErr.getMonetizationDefaults")
}

/** Update user's default monetization fees. */
export async function updateMonetizationDefaults(data: { flatFee: number; percent: number }): Promise<{ flatFee: number; percent: number }> {
  return apiRequest("/v1/user/monetization-defaults", "apiErr.updateMonetizationDefaults", {
    method: "PUT",
    body: data,
  })
}

/** Get paginated earnings for the current user. */
export async function getUserEarnings(params?: { cursor?: string; limit?: number }): Promise<{
  totalLifetime: number
  thisMonth: number
  last30Days: number
  items: Array<{
    id: string
    appId: string
    appName: string
    runId: string
    runnerId: string
    baseCost: number
    flatFee: number
    percentFee: number
    totalEarned: number
    totalCharged: number
    createdAt: string
  }>
  nextCursor: string | null
}> {
  const query = new URLSearchParams()
  if (params?.cursor) query.set("cursor", params.cursor)
  if (params?.limit) query.set("limit", String(params.limit))
  const qs = query.toString()
  return apiRequest(`/v1/user/earnings${qs ? `?${qs}` : ""}`, "apiErr.getEarnings")
}

/** Get earnings summary for a specific published app. */
export async function getAppEarnings(appId: string): Promise<{
  totalEarned: number
  paidRuns: number
  thisMonth: number
}> {
  return apiRequest(`/v1/apps/${encodeURIComponent(appId)}/earnings`, "apiErr.getAppEarnings")
}

// ---------- QA Check ----------

export function qaCheckApi(params: {
  content: string
  checkType?: "content" | "quality" | "consistency" | "safety"
  provider?: "claude" | "gpt"
  threshold?: number
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
}): Promise<{ jobId: string; score: number; approved: boolean; reason: string }> {
  return apiRequest("/v1/qa-check", "apiErr.qACheckFailed", {
    method: "POST",
    body: withWorkflowId(params),
  })
}

export function imageCriticApi(params: {
  imageUrl: string
  referenceImageUrl?: string
  prompt?: string
  mode: ImageCriticMode
  threshold?: number
  llmModel?: string
  reasoningEffort?: string
  advancedMode?: boolean
  maxTokens?: number
}): Promise<{
  jobId: string
  score: number
  approved: boolean
  feedback: string
  details: {
    perMode?: Partial<Record<Exclude<ImageCriticMode, "all">, { score: number; feedback: string }>>
    issues?: Array<{ category: string; severity: "blocking" | "warning" | "info"; description: string }>
  }
  deduped?: true
}> {
  return apiRequest("/v1/image-critic", "apiErr.imageCriticFailed", {
    method: "POST",
    body: withWorkflowId(params),
  })
}

// ---------- Save to Storage ----------

export function saveToStorageApi(params: {
  mediaUrl: string
  filename?: string
  mediaType?: "image" | "video" | "audio"
}): Promise<{ jobId: string; url: string }> {
  return apiRequest("/v1/save-to-storage", "apiErr.saveToStorage", {
    method: "POST",
    body: withWorkflowId(params),
  })
}

// ---------- Reduce (fan-in) ----------

/**
 * Execute a Reduce-strategy job. Aggregates a list of upstream iteration
 * outputs into a single value via the named strategy (concat, vote,
 * pick-best-llm, first-non-empty, merge-json, count, …).
 */
export function executeReduce(input: {
  strategyId: string
  strategyConfig: Record<string, unknown>
  inputs: string[]
}): Promise<{
  jobId: string
  output: string
  meta: ReduceMeta
}> {
  return apiRequest("/v1/reduce", "apiErr.reduceFailed", {
    method: "POST",
    body: withWorkflowId(input),
  })
}

// ---------------------------------------------------------------------------
// Workflow Template Marketplace
// ---------------------------------------------------------------------------

/** Full template with snapshot data */
export interface WorkflowTemplate {
  id: string
  workflowId: string
  creatorId: string
  slug: string
  name: string
  description: string | null
  markdownDescription: string | null
  snapshotNodes: unknown[]
  snapshotEdges: unknown[]
  snapshotSettings: Record<string, unknown>
  nodeTypesUsed: string[]
  providersUsed: string[]
  nodeCount: number
  estimatedCredits: number
  /** `estimatedCredits` holds a metered LLM call's ESTIMATE (charged its actual usage): shown `≈N`. Absent: a fixed price. */
  estimatedCreditsIsEstimate?: boolean
  /** Credits per minute of the recording the template is given (decided 2026-10-07); 0 or absent: none. */
  estimatedPerMinuteCredits?: number
  /** "Up to" (decided 2026-10-14): the most a run can cost over the template's exposed fields; present only when above the "from" figures. */
  maxEstimatedCredits?: number
  maxEstimatedPerMinuteCredits?: number
  complexity: "simple" | "intermediate" | "advanced"
  category: string
  outputTypes: string[]
  tags: string[]
  previewMediaUrl: string | null
  previewMediaType: string | null
  creatorDisplayName: string | null
  cloneCount: number
  favoriteCount: number
  isActive: boolean
  isListed: boolean
  createdAt: string
  updatedAt: string
}

/** Slim card type returned by /v1/templates/browse (no snapshot data) */
export interface TemplateBrowseCard {
  id: string
  slug: string
  name: string
  description: string | null
  nodeTypesUsed: string[]
  providersUsed: string[]
  nodeCount: number
  estimatedCredits: number
  /** `estimatedCredits` holds a metered LLM call's ESTIMATE (charged its actual usage): shown `≈N`. Absent: a fixed price. */
  estimatedCreditsIsEstimate?: boolean
  /** Credits per minute of the recording the template is given (decided 2026-10-07); 0 or absent: none. */
  estimatedPerMinuteCredits?: number
  /** "Up to" (decided 2026-10-14): the most a run can cost over the template's exposed fields; present only when above the "from" figures. */
  maxEstimatedCredits?: number
  maxEstimatedPerMinuteCredits?: number
  complexity: "simple" | "intermediate" | "advanced"
  category: string
  outputTypes: string[]
  tags: string[]
  previewMediaUrl: string | null
  previewMediaType: string | null
  creatorId: string
  creatorDisplayName: string | null
  cloneCount: number
  favoriteCount: number
  createdAt: string
}

export async function browseTemplates(params: {
  cursor?: string
  limit?: number
  category?: string
  outputType?: string
  tag?: string
  search?: string
  sort?: "popular" | "newest" | "most-favorited" | "cheapest"
  nodeType?: string
  provider?: string
  complexity?: string
  favoritesOnly?: boolean
}): Promise<{ data: TemplateBrowseCard[]; nextCursor: string | null }> {
  const qs = new URLSearchParams()
  if (params.cursor) qs.set("cursor", params.cursor)
  if (params.limit) qs.set("limit", String(params.limit))
  if (params.category) qs.set("category", params.category)
  if (params.outputType) qs.set("outputType", params.outputType)
  if (params.tag) qs.set("tag", params.tag)
  if (params.search) qs.set("search", params.search)
  if (params.sort) qs.set("sort", params.sort)
  if (params.nodeType) qs.set("nodeType", params.nodeType)
  if (params.provider) qs.set("provider", params.provider)
  if (params.complexity) qs.set("complexity", params.complexity)
  if (params.favoritesOnly) qs.set("favoritesOnly", "true")
  const query = qs.toString()
  return apiRequest<{ data: TemplateBrowseCard[]; nextCursor: string | null }>(
    `/v1/templates/browse${query ? `?${query}` : ""}`,
    "apiErr.browseTemplates",
    { skipAuth: !params.favoritesOnly },
  )
}

/**
 * The route is public, but it ALSO serves a creator their own not-yet-listed
 * template. Sending the token when there is one is what makes that path
 * reachable — with `skipAuth` the owner branch was dead code from the client
 * and an unlisted template 404'd even for the person who made it. Anonymous
 * callers still work: `getAuthHeaders()` returns `{}` with no session.
 */
export async function getTemplateBySlug(slug: string): Promise<WorkflowTemplate> {
  return apiRequest<WorkflowTemplate>(
    `/v1/templates/${encodeURIComponent(slug)}`,
    "apiErr.loadTemplate",
  )
}

export async function publishTemplate(data: {
  workflowId: string
  name: string
  description?: string
  markdownDescription?: string
  slug?: string
  category?: string
  outputTypes?: string[]
  tags?: string[]
  previewMediaUrl?: string
  previewMediaType?: string
  isListed?: boolean
  /** A UGC video's run as an example (only one the server proves was made with an AI creator ships). */
  includeRunResults?: boolean
}): Promise<WorkflowTemplate & { keptResults?: TemplateKeptResults }> {
  return apiRequest<WorkflowTemplate & { keptResults?: TemplateKeptResults }>(
    "/v1/templates/publish",
    "pubTemplate.publishFailed",
    { method: "POST", body: data },
  )
}

/** Why a UGC video's run cannot ship as a template's example. */
export type TemplateKeepReason = "not_requested" | "no_ugc_video" | "no_results" | "photo_run" | "unverified"

/** What a template publish did with the run. */
export interface TemplateKeptResults {
  readonly included: boolean
  readonly reason?: TemplateKeepReason
}

/** The publish dialog's dry run of "include this run's results": whether to show it, whether it can, and the last choice. */
export interface TemplateKeepCheck {
  readonly shown: boolean
  readonly eligible: boolean
  readonly current: boolean
  readonly reason?: TemplateKeepReason
}

export async function checkTemplateKeepRun(workflowId: string): Promise<TemplateKeepCheck> {
  return apiRequest<TemplateKeepCheck>(
    "/v1/templates/keep-check",
    "pubTemplate.publishFailed",
    { method: "POST", body: { workflowId } },
  )
}

export async function getMyTemplates(): Promise<WorkflowTemplate[]> {
  return apiRequest<WorkflowTemplate[]>(
    "/v1/templates/mine",
    "apiErr.fetchTemplates",
  )
}

export async function updateTemplate(id: string, data: Record<string, unknown>): Promise<WorkflowTemplate> {
  return apiRequest<WorkflowTemplate>(
    `/v1/templates/${encodeURIComponent(id)}`,
    "templates.failedUpdate",
    { method: "PATCH", body: data },
  )
}

export async function deleteTemplate(id: string): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>(
    `/v1/templates/${encodeURIComponent(id)}`,
    "templates.failedDelete",
    { method: "DELETE" },
  )
}

export async function cloneTemplate(slug: string, projectId: string, name?: string): Promise<{ workflowId: string; projectId: string }> {
  return apiRequest<{ workflowId: string; projectId: string }>(
    `/v1/templates/${encodeURIComponent(slug)}/clone`,
    "templates.cloneFailed",
    { method: "POST", body: { projectId, ...(name ? { name } : {}) } },
  )
}

export async function toggleTemplateFavorite(templateId: string): Promise<{ favorited: boolean }> {
  return apiRequest<{ favorited: boolean }>(
    "/v1/templates/favorite",
    "apiErr.toggleFavorite",
    { method: "POST", body: { templateId } },
  )
}

export async function getTemplateFavorites(): Promise<string[]> {
  const res = await apiRequest<{ data: string[] }>(
    "/v1/templates/favorites",
    "apiErr.fetchFavorites",
  )
  return res.data
}

// --- Community Sharing ---

// Listing shape is the single source of truth in `@nodaro/shared`; re-export so
// existing `@/lib/api` importers of `CommunityCard` keep working.

export async function browseCommunity(params: {
  entityType?: string; q?: string; category?: string
  sort?: CommunitySort; cursor?: string; limit?: number
}): Promise<{ data: CommunityCard[]; nextCursor: string | null }> {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "") qs.set(k, String(v))
  const query = qs.toString()
  return apiRequest(`/v1/community/browse${query ? `?${query}` : ""}`, "apiErr.browseCommunity")
}

export async function getCommunityListing(slug: string): Promise<{ data: CommunityCard }> {
  return apiRequest(`/v1/community/detail/${encodeURIComponent(slug)}`, "apiErr.loadListing")
}

export async function cloneCommunityListing(id: string, entityType: string): Promise<{ entityType: string; id: string }> {
  return apiRequest(`/v1/community/listings/${encodeURIComponent(id)}/clone`, "community.cloneFailed", { method: "POST", body: { entityType } })
}

/** The caller's existing (non-archived) library copies of a community listing —
 *  so the picker can offer "use my copy" instead of cloning a duplicate. */
export async function getMyClonesOfListing(
  id: string,
  entityType: string,
): Promise<{ clones: { id: string; name: string; sourceImageUrl: string | null }[] }> {
  return apiRequest(
    `/v1/community/listings/${encodeURIComponent(id)}/clones?entityType=${encodeURIComponent(entityType)}`,
    "apiErr.checkExistingCopies",
  )
}

export async function toggleCommunityFavorite(id: string): Promise<{ favorited: boolean }> {
  return apiRequest(`/v1/community/listings/${encodeURIComponent(id)}/favorite`, "apiErr.favorite", { method: "POST", body: {} })
}

export async function getCommunityFavorites(): Promise<{ data: CommunityCard[] }> {
  return apiRequest(`/v1/community/favorites`, "apiErr.loadFavorites")
}

export async function reportCommunityListing(id: string, reason: string): Promise<{ ok: boolean }> {
  return apiRequest(`/v1/community/listings/${encodeURIComponent(id)}/report`, "apiErr.report", { method: "POST", body: { reason } })
}

export async function publishToCommunity(entityType: string, id: string, body: {
  title: string; description?: string; category?: string; style?: string; tags?: string[]
  attestation: true; likenessAttestation?: boolean
}): Promise<{ slug: string; id: string }> {
  return apiRequest(`/v1/admin/community/${encodeURIComponent(entityType)}/${encodeURIComponent(id)}/publish`, "pubDialog.publishFailed", { method: "POST", body })
}

export async function getCommunityReports(): Promise<{ data: Array<Record<string, unknown>> }> {
  return apiRequest(`/v1/admin/community/reports`, "apiErr.loadReports")
}

// --- Nodaro Keepers (the shared shelf) ---

/** The four kinds an admin can put on the shelf — the entity studios' kinds. */
export type KeeperKind = "character" | "creature" | "location" | "object"

/** Each kind's own routes' prefix — the item read and the shelf write hang off it. */
export const KEEPER_KIND_PATH: Record<KeeperKind, string> = {
  character: "/v1/characters",
  creature: "/v1/creatures",
  location: "/v1/locations",
  object: "/v1/objects",
}

/** An item's shelf state, as the item's own GET reports it. */
export interface KeeperShelfState {
  catalog: boolean
  sort: number
  category: string | null
}

/**
 * The shelf state of one of the caller's items: reads the item's own by-id
 * route (the kind's prefix + the id) and keeps only the three shelf fields.
 * Any user may read their own item; the state is only ever on for an admin's
 * shelved row.
 */
export async function readKeeperShelf(kind: KeeperKind, id: string): Promise<KeeperShelfState> {
  const row = await apiRequest<{ catalog?: boolean; catalogSort?: number; catalogCategory?: string | null }>(
    `${KEEPER_KIND_PATH[kind]}/${encodeURIComponent(id)}`,
    "apiErr.readKeeperShelf",
  )
  return { catalog: row.catalog ?? false, sort: row.catalogSort ?? 0, category: row.catalogCategory ?? null }
}

/**
 * Admin only: puts one of the admin's own items on the shelf or takes it off
 * (a PUT on the kind's prefix + the id + "catalog"). `sort` within ±1,000,000;
 * `category` up to 80 characters, `null` clears it; both kept when omitted.
 */
export async function setKeeperCatalog(
  kind: KeeperKind,
  id: string,
  body: { catalog: boolean; sort?: number; category?: string | null },
): Promise<{ id: string; kind: KeeperKind; catalog: boolean; sort: number; category: string | null }> {
  return apiRequest(`${KEEPER_KIND_PATH[kind]}/${encodeURIComponent(id)}/catalog`, "apiErr.setKeeperCatalog", {
    method: "PUT",
    body,
  })
}

export async function takedownCommunityListing(id: string): Promise<{ ok: boolean }> {
  return apiRequest(`/v1/admin/community/listings/${encodeURIComponent(id)}/takedown`, "apiErr.takeDown", { method: "POST", body: {} })
}

// --- Tutorials ---
// After migration 114 the system supports two tutorial flavors sharing one
// taxonomy: video tutorials (table `tutorials`) and flow tutorials
// (workflow_templates with 'tutorial' in listed_in[]). The public endpoint
// returns both grouped by category; admin endpoints manage them separately.

/** Shared taxonomy row used by both tutorial flavors. */
export interface TutorialCategory {
  id: string
  name: string
  slug: string
  description: string | null
  sortOrder: number
  isEnabled: boolean
  createdAt: string
  updatedAt: string
}

/** Embedded category shape returned alongside admin tutorial rows. */
export interface TutorialCategoryEmbed {
  id: string
  name: string
  slug: string
  sortOrder: number
}

/** Full tutorial row as returned by /v1/admin/tutorials (CRUD endpoints). */
export interface AdminTutorial {
  id: string
  type: "video"
  title: string
  description: string | null
  videoUrl: string
  thumbnailUrl: string | null
  categoryId: string
  category: TutorialCategoryEmbed | null
  sortOrder: number
  isEnabled: boolean
  createdAt: string
  updatedAt: string
}

/** Video tutorial inside a grouped category bucket (public GET /v1/tutorials). */
export interface VideoTutorialItem {
  id: string
  type: "video"
  title: string
  description: string | null
  videoUrl: string
  thumbnailUrl: string | null
  categoryId: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

/** Flow tutorial inside a grouped category bucket — a workflow_template
 *  flagged 'tutorial'. Mirrors the backend's toFlowResponse mapping. */
export interface FlowTutorialItem {
  id: string
  type: "flow"
  templateId: string
  slug: string | null
  title: string
  description: string | null
  markdownDescription: string | null
  previewMediaUrl: string | null
  previewMediaType: "image" | "video" | null
  complexity: "simple" | "intermediate" | "advanced"
  estimatedCredits: number
  /** `estimatedCredits` holds a metered LLM call's ESTIMATE (charged its actual usage): shown `≈N`. Absent: a fixed price. */
  estimatedCreditsIsEstimate?: boolean
  /** Credits per minute of the recording the template is given; 0 or absent: none. */
  estimatedPerMinuteCredits?: number
  nodeTypesUsed: string[]
  providersUsed: string[]
  creatorDisplayName: string | null
  nodeCount: number
  categoryId: string
  tutorialSortOrder: number
  workflowId: string
  createdAt: string
}

/** Grouped bucket: one per enabled tutorial_category. */
export interface TutorialCategoryWithItems {
  id: string
  name: string
  slug: string
  sortOrder: number
  videos: VideoTutorialItem[]
  flows: FlowTutorialItem[]
}

/** Slim template row returned by the admin cross-user list endpoint. */
export interface AdminWorkflowTemplateRow {
  id: string
  slug: string | null
  name: string
  description: string | null
  listedIn: string[]
  isListed: boolean
  isTutorial: boolean
  tutorialCategoryId: string | null
  tutorialSortOrder: number
  isActive: boolean
  category: string
  nodeCount: number
  complexity: "simple" | "intermediate" | "advanced"
  previewMediaUrl: string | null
  previewMediaType: "image" | "video" | null
  creatorId: string
  creatorDisplayName: string | null
  cloneCount: number
  favoriteCount: number
  createdAt: string
}

// ---- Public ----

/** GET /v1/tutorials — grouped video + flow tutorials by category. */
export async function fetchTutorialsGrouped(): Promise<{
  categories: TutorialCategoryWithItems[]
}> {
  return apiRequest<{ categories: TutorialCategoryWithItems[] }>(
    "/v1/tutorials",
    "apiErr.fetchTutorials",
    { skipAuth: true },
  )
}

// ---- Admin: video tutorials CRUD ----

export async function fetchAdminTutorials(): Promise<AdminTutorial[]> {
  const res = await apiRequest<{ data: AdminTutorial[] }>(
    "/v1/admin/tutorials",
    "apiErr.fetchTutorials",
  )
  return res.data
}

export async function createTutorial(data: {
  title: string
  video_url: string
  description?: string
  thumbnail_url?: string
  category_id: string
  sort_order?: number
  is_enabled?: boolean
}): Promise<AdminTutorial> {
  const res = await apiRequest<{ data: AdminTutorial }>(
    "/v1/admin/tutorials",
    "apiErr.createTutorial",
    { method: "POST", body: data },
  )
  return res.data
}

export async function updateTutorial(id: string, data: {
  title?: string
  video_url?: string
  description?: string | null
  thumbnail_url?: string | null
  category_id?: string
  sort_order?: number
  is_enabled?: boolean
}): Promise<AdminTutorial> {
  const res = await apiRequest<{ data: AdminTutorial }>(
    `/v1/admin/tutorials/${encodeURIComponent(id)}`,
    "apiErr.updateTutorial",
    { method: "PATCH", body: data },
  )
  return res.data
}

export async function deleteTutorial(id: string): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>(
    `/v1/admin/tutorials/${encodeURIComponent(id)}`,
    "apiErr.deleteTutorial",
    { method: "DELETE" },
  )
}

// ---- Admin: tutorial categories CRUD ----

export async function fetchAdminTutorialCategories(): Promise<TutorialCategory[]> {
  const res = await apiRequest<{ data: TutorialCategory[] }>(
    "/v1/admin/tutorial-categories",
    "apiErr.fetchTutorialCategories",
  )
  return res.data
}

export async function createTutorialCategory(data: {
  name: string
  slug: string
  description?: string
  sort_order?: number
  is_enabled?: boolean
}): Promise<TutorialCategory> {
  const res = await apiRequest<{ data: TutorialCategory }>(
    "/v1/admin/tutorial-categories",
    "apiErr.createCategory",
    { method: "POST", body: data },
  )
  return res.data
}

export async function updateTutorialCategory(
  id: string,
  data: {
    name?: string
    slug?: string
    description?: string | null
    sort_order?: number
    is_enabled?: boolean
  },
): Promise<TutorialCategory> {
  const res = await apiRequest<{ data: TutorialCategory }>(
    `/v1/admin/tutorial-categories/${encodeURIComponent(id)}`,
    "apiErr.updateCategory",
    { method: "PATCH", body: data },
  )
  return res.data
}

/** Throws `TutorialCategoryInUseError` (with videoCount + flowCount) on 409. */
export async function deleteTutorialCategory(id: string): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>(
    `/v1/admin/tutorial-categories/${encodeURIComponent(id)}`,
    "apiErr.deleteCategory",
    { method: "DELETE" },
  )
}

// ---- Admin: cross-user template list + tutorial flag ----

export async function listAdminWorkflowTemplates(params?: {
  cursor?: string
  limit?: number
  search?: string
  listed?: "marketplace" | "tutorial" | "unlisted"
}): Promise<{ data: AdminWorkflowTemplateRow[]; nextCursor: string | null }> {
  const qs = new URLSearchParams()
  if (params?.cursor) qs.set("cursor", params.cursor)
  if (params?.limit) qs.set("limit", String(params.limit))
  if (params?.search) qs.set("search", params.search)
  if (params?.listed) qs.set("listed", params.listed)
  const query = qs.toString()
  return apiRequest<{ data: AdminWorkflowTemplateRow[]; nextCursor: string | null }>(
    `/v1/admin/workflow-templates${query ? `?${query}` : ""}`,
    "apiErr.listTemplates",
  )
}

export async function toggleTemplateTutorialFlag(
  templateId: string,
  data: {
    isTutorial: boolean
    tutorialCategoryId?: string
    tutorialSortOrder?: number
  },
): Promise<AdminWorkflowTemplateRow> {
  const body: Record<string, unknown> = { is_tutorial: data.isTutorial }
  if (data.tutorialCategoryId !== undefined) body.tutorial_category_id = data.tutorialCategoryId
  if (data.tutorialSortOrder !== undefined) body.tutorial_sort_order = data.tutorialSortOrder
  return apiRequest<AdminWorkflowTemplateRow>(
    `/v1/admin/workflow-templates/${encodeURIComponent(templateId)}/tutorial-flag`,
    "apiErr.updateTutorialFlag",
    { method: "PATCH", body },
  )
}

/**
 * PATCH /v1/admin/workflow-templates/:id/listing — an admin's switches for ANY
 * template, whoever made it. `isActive: false` turns it off everywhere (the
 * gallery, its page, cloning, the tutorials); `isListed` takes it in or out of
 * the gallery and leaves the tutorial tag alone.
 */
export async function setAdminTemplateListing(
  templateId: string,
  change: { isActive?: boolean; isListed?: boolean },
): Promise<AdminWorkflowTemplateRow> {
  return apiRequest<AdminWorkflowTemplateRow>(
    `/v1/admin/workflow-templates/${encodeURIComponent(templateId)}/listing`,
    "apiErr.updateTemplateListing",
    { method: "PATCH", body: change },
  )
}

// --- Execution stats (progress bar estimation) ---

export interface ExecutionEstimate {
  estimatedMs: number
  confidence: "exact" | "partial" | "model" | "default"
  sampleCount: number
}

const DEFAULT_ESTIMATE: ExecutionEstimate = {
  estimatedMs: 30000, confidence: "default", sampleCount: 0
}

export async function getExecutionEstimate(
  model: string,
  aspectRatio?: string,
  quality?: string,
  duration?: number,
): Promise<ExecutionEstimate> {
  const params = new URLSearchParams({ model })
  if (aspectRatio) params.set("aspectRatio", aspectRatio)
  if (quality) params.set("quality", quality)
  if (duration) params.set("duration", String(duration))
  const res = await fetch(`${API_BASE_URL}/v1/execution-stats/estimate?${params}`, {
    headers: await getAuthHeaders(),
  })
  if (!res.ok) {
    return DEFAULT_ESTIMATE
  }
  return res.json()
}

export async function batchExecutionEstimates(
  nodes: { nodeId: string; model: string; aspectRatio?: string; quality?: string; duration?: number }[],
): Promise<Record<string, ExecutionEstimate>> {
  if (nodes.length === 0) return {}
  const res = await fetch(`${API_BASE_URL}/v1/execution-stats/batch-estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify({ nodes }),
  })
  if (!res.ok) {
    const defaults: Record<string, ExecutionEstimate> = {}
    for (const n of nodes) {
      defaults[n.nodeId] = DEFAULT_ESTIMATE
    }
    return defaults
  }
  const { estimates } = await res.json()
  return estimates
}

// ──────────────────────────────────────────────────────────────────────────
// Node defaults (admin)
// ──────────────────────────────────────────────────────────────────────────

import type { AdminDefault } from "@/lib/node-defaults"

export async function fetchNodeDefaults(): Promise<AdminDefault[]> {
  const res = await fetch(`${API_BASE_URL}/v1/node-defaults`, {
    headers: { ...(await getAuthHeaders()) },
  })
  if (!res.ok) return []
  const { defaults } = await res.json()
  return defaults ?? []
}

export async function fetchAdminNodeDefaults(): Promise<AdminDefault[]> {
  const res = await fetch(`${API_BASE_URL}/v1/admin/node-defaults`, {
    headers: { ...(await getAuthHeaders()) },
  })
  if (!res.ok) throw new Error(`fetchAdminNodeDefaults failed: ${res.status}`)
  const { defaults } = await res.json()
  return defaults ?? []
}

export async function updateAdminNodeDefault(
  nodeType: string,
  body: { provider: string; qualityLevel?: string | null; aspectRatio?: string | null },
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/admin/node-defaults/${nodeType}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(text || `updateAdminNodeDefault failed: ${res.status}`)
  }
}

export async function deleteAdminNodeDefault(nodeType: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/v1/admin/node-defaults/${nodeType}`, {
    method: "DELETE",
    headers: { ...(await getAuthHeaders()) },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(text || `deleteAdminNodeDefault failed: ${res.status}`)
  }
}

// ============================================================
// Video Director
// ============================================================

export async function runVideoDirector(params: {
  genre: "explainer" | "product-launch"
  brief: string
}): Promise<{ jobId: string }> {
  return apiJson("/v1/video-director/run", {
    body: params as unknown as Record<string, unknown>,
    label: "vd.failedStart",
  })
}

export interface VideoProEstimateInput {
  hasOpeningVideo?: boolean
  provider:string; resolution:string; duration:number; aspectRatio?:string
  segmentMode?:"short"|"long"|"max"; preferredSegmentSec?:number; segmentDurations?:number[]; sourceSegmentDurations?:number[]
  renderMethod?:"extend"|"keyframes"; anchorMode?:"upfront"|"progressive"|"none"; contextTailSec?:number; planOnly?:boolean
  /** The run's audio, priced where the model's price follows it (PixVerse V6 Max). */
  generateAudio?:boolean
  /** The run is a workflow's: Execute, a published app, the API. Left out: the node's own Run. */
  workflowRun?:boolean
}
export async function estimateVideoProCredits(input:VideoProEstimateInput):Promise<{credits:number;upperBound:boolean}> {
  const result=await apiJson<{data:{credits:number;upperBound:boolean}}>("/v1/credits/video-pro-estimate",{body:{...input},label:"apiErr.estimateVideoCredits"})
  return result.data
}

/**
 * The request of a Seedance 2.5 draft not made yet — its own reference-video
 * quote request (`seedanceRefQuoteRequest`), which the HD estimate prices the
 * finalize of (`plannedDraft`).
 */
export type SeedancePlannedDraftRequest = Pick<
  SeedanceRefEstimateRequest,
  "provider" | "resolution" | "duration" | "draft" | "referenceTaskType" | "referenceVideoUrls" | "unknownReferenceVideos"
>

/**
 * Credits to finalize a Seedance 2.5 draft (Video Upscale → Seedance 2.5 HD)
 * at 1080p, or at 4K with `targetResolution: "4k"` (decided 2026-12-19). Name
 * the draft (`taskId` — what the run sends — or `sourceJobId`) for the exact
 * price its run reserves; with none named, a `plannedDraft` (a draft this run
 * makes) for the finalize at the length that draft's run reserves for; with
 * neither, the lowest price any draft can finalize for (`minimum: true`). A
 * draft the run would refuse throws with the run's own error code. The size is
 * sent only at 4K, so a 1080p request is the one it always was.
 */
export async function estimateSeedanceHdCredits(
  draft: {
    readonly minimumProvider?: "kling-4-5-preview-hd"
    readonly taskId?: string
    readonly sourceJobId?: string
    readonly plannedDraft?: SeedancePlannedDraftRequest
    readonly targetResolution?: SeedanceDraftFinalizeSize
  } = {},
): Promise<{ credits: number; minimum: boolean }> {
  const { targetResolution, ...named } = draft
  const result = await apiJson<{ data: { credits: number; minimum: boolean } }>("/v1/credits/seedance-hd-estimate", {
    body: { ...named, ...(targetResolution === "4k" ? { targetResolution: "4k" } : {}) },
    label: "apiErr.estimateVideoCredits",
  })
  return result.data
}

/** What `POST /v1/credits/seedance-ref-estimate` is asked to price. */
export interface SeedanceRefEstimateRequest {
  readonly generateAudio?: boolean
  readonly unsupportedSettings?: boolean
  readonly routeService?: "text-to-video" | "image-to-video" | "voiced-video"
  readonly seed?: number
  readonly runQuote?: { type: "generate-video" | "text-to-video" | "video-to-video" | "lip-sync" | "extend-video" | "edit-video-pro"; params: Record<string, unknown> }
  readonly provider: string
  readonly resolution?: string
  readonly duration?: number | string
  readonly draft?: boolean
  /** Seedance 2.5: the node's reference task type, when the model takes it —
   *  the server resolves it by the run's own rule before it prices. */
  readonly referenceTaskType?: DeclaredSeedanceTaskType
  readonly referenceVideoUrls: readonly string[]
  readonly unknownReferenceVideos?: number
  /** Kling 4.0: the audio clip the run plays as its soundtrack (one more reference video). */
  readonly soundtrackAudioUrl?: string
  /** A soundtrack clip whose audio is not produced yet. */
  readonly unknownSoundtrack?: boolean
  /** The Gemini Omni models: the node's trim of its source clip, in seconds. */
  readonly videoTrimStart?: number
  readonly videoTrimEnd?: number
  /** Kling 4.0: "hdr" adds the HDR add-on on the output seconds. */
  readonly dynamicRange?: "hdr"
}

/**
 * The credits a Seedance 2 run with reference video(s) reserves — the server
 * probes the clips and prices them as the reservation does (input + output
 * seconds). Clips not produced yet (`unknownReferenceVideos`) are quoted at the
 * worst case (`exact: false`, `min` = the shortest clip). A clip the run would
 * refuse throws with the run's own error code.
 */
export async function estimateSeedanceRefCredits(
  request: SeedanceRefEstimateRequest,
): Promise<{ credits: number; min: number; exact: boolean }> {
  if (request.runQuote) {
    const result = await apiJson<{ data: { reserve: number } }>("/v1/quote", { body: request.runQuote, label: "apiErr.estimateVideoCredits" })
    return { credits: result.data.reserve, min: result.data.reserve, exact: true }
  }
  const result = await apiJson<{ data: { credits: number; min: number; exact: boolean } }>("/v1/credits/seedance-ref-estimate", {
    body: { ...request, referenceVideoUrls: [...request.referenceVideoUrls] },
    label: "apiErr.estimateVideoCredits",
  })
  return result.data
}

// ---------------------------------------------------------------------------
// Stored HTTP credentials (Integrations → Credentials; Webhook Output sends
// with one). Browser-session-only routes: the secret is written once and never
// read back — every response is a summary.
// ---------------------------------------------------------------------------

export interface HttpCredentialSummary {
  readonly id: string
  readonly name: string
  readonly authKind: "header"
  readonly headerName: string
  /** `null` = plain (works on the owner's own runs only); otherwise the locked https address. */
  readonly boundUrl: string | null
  readonly boundMatch: "exact" | "prefix"
  readonly createdAt: string
  readonly updatedAt: string
}

export interface CreateHttpCredentialInput {
  readonly name: string
  readonly headerName: string
  readonly secret: string
  readonly boundUrl?: string | null
  readonly boundMatch?: "exact" | "prefix"
}

export interface UpdateHttpCredentialInput {
  readonly name?: string
  readonly headerName?: string
  readonly secret?: string
  /** Set or move the lock. Clearing it is refused by the server (409 `binding_required`). */
  readonly boundUrl?: string | null
  readonly boundMatch?: "exact" | "prefix"
}

export async function listHttpCredentials(): Promise<{ data: HttpCredentialSummary[] }> {
  return apiRequest("/v1/http-credentials", "apiErr.loadCredentials")
}

export async function createHttpCredential(input: CreateHttpCredentialInput): Promise<{ data: HttpCredentialSummary }> {
  return apiRequest("/v1/http-credentials", "apiErr.saveTheCredential", { method: "POST", body: input })
}

export async function updateHttpCredential(id: string, patch: UpdateHttpCredentialInput): Promise<{ data: HttpCredentialSummary }> {
  return apiRequest(`/v1/http-credentials/${encodeURIComponent(id)}`, "apiErr.updateTheCredential", { method: "PATCH", body: patch })
}

export async function deleteHttpCredential(id: string): Promise<{ deleted: boolean }> {
  return apiRequest(`/v1/http-credentials/${encodeURIComponent(id)}`, "apiErr.deleteTheCredential", { method: "DELETE" })
}

/** The gate's one-click lock: bind the credential to exactly this address. */
export function lockHttpCredential(id: string, url: string): Promise<{ data: HttpCredentialSummary }> {
  return updateHttpCredential(id, { boundUrl: url, boundMatch: "exact" })
}

// ---------------------------------------------------------------------------
// Telegram accounts (Integrations → Telegram account). Cloud-only; the routes
// are served by a private plugin, browser-session only, and — until general
// availability — answer 404 to anyone the server does not offer them to, which
// is how the card knows to stay hidden.
// ---------------------------------------------------------------------------

export type TelegramAccountStatus = "active" | "paused" | "revoked" | "disabled"

export interface TelegramAccountSummary {
  readonly id: string
  readonly label: string | null
  readonly status: TelegramAccountStatus | string
  readonly statusReason: string | null
  readonly firstName?: string
  readonly username?: string
  readonly connectedAt?: string
  readonly updatedAt: string
}

/**
 * The terms shown before connecting; `version` is sent back with the start.
 * `locale` is the language the server actually served (it falls back to
 * English for a language the terms are not written in).
 */
export interface TelegramConsent {
  readonly version: string
  readonly locale?: string
  readonly points: readonly string[]
}

export type TelegramLoginFailure =
  | "expired"
  | "cancelled"
  | "account_disabled"
  | "too_many_accounts"
  | "too_many_tries"
  | "flood_wait"
  | "rate_limited"
  | "phone_invalid"
  | "code_expired"
  | "login_unavailable"
  | "api_credentials_invalid"
  | "network"
  | "internal"

export type TelegramLoginState =
  | { readonly status: "pending"; readonly loginUrl: string; readonly expiresAt: number }
  | {
      readonly status: "code_sent"
      readonly delivery: string
      readonly nextDelivery?: string
      readonly codeLength?: number
      readonly timeoutSeconds?: number
      readonly error?: "code_invalid"
    }
  | { readonly status: "needs_password"; readonly hint?: string; readonly error?: "password_invalid" }
  | { readonly status: "done"; readonly account: { readonly id: string; readonly label: string | null } }
  | { readonly status: "failed"; readonly reason: TelegramLoginFailure; readonly retryAfterSeconds?: number }

export interface StartTelegramLoginInput {
  readonly method: "qr" | "phone"
  readonly apiId: string
  readonly apiHash: string
  readonly phone?: string
  readonly consentVersion: string
}

export function listTelegramAccounts(): Promise<{ accounts: TelegramAccountSummary[] }> {
  return apiRequest("/v1/telegram-accounts", "apiErr.loadTelegramAccounts")
}

/** The terms in `locale` (the app's chosen language) when the server has them, else English. */
export function getTelegramConsent(locale: string): Promise<TelegramConsent> {
  return apiRequest(
    `/v1/telegram-accounts/consent?locale=${encodeURIComponent(locale)}`,
    "apiErr.loadTheTelegramTerms",
  )
}

export function startTelegramLogin(
  input: StartTelegramLoginInput,
): Promise<{ attemptId?: string; state: TelegramLoginState }> {
  return apiRequest("/v1/telegram-accounts/login", "apiErr.startConnecting", {
    method: "POST",
    body: { ...input, consent: true },
  })
}

export function pollTelegramLogin(attemptId: string): Promise<{ state: TelegramLoginState }> {
  return apiRequest(`/v1/telegram-accounts/login/${encodeURIComponent(attemptId)}`, "apiErr.checkTheConnection")
}

export function submitTelegramLoginCode(attemptId: string, code: string): Promise<{ state: TelegramLoginState }> {
  return apiRequest(`/v1/telegram-accounts/login/${encodeURIComponent(attemptId)}/code`, "apiErr.sendTheCode", {
    method: "POST",
    body: { code },
  })
}

export function submitTelegramLoginPassword(attemptId: string, password: string): Promise<{ state: TelegramLoginState }> {
  return apiRequest(`/v1/telegram-accounts/login/${encodeURIComponent(attemptId)}/password`, "apiErr.sendThePassword", {
    method: "POST",
    body: { password },
  })
}

export async function cancelTelegramLogin(attemptId: string): Promise<void> {
  const headers = await getAuthHeaders()
  // Best effort: an attempt that already ended answers 404, which is the goal.
  await fetch(`${API_BASE_URL}/v1/telegram-accounts/login/${encodeURIComponent(attemptId)}`, { method: "DELETE", headers })
}

/** `loggedOut: false` means the row is gone but Telegram could not be told — the owner ends it from Devices. */
/** One of a connected account's chats, as the trigger's chat picker lists them. */
export interface TelegramChatSummary {
  readonly chatId: string
  readonly type: "private" | "group" | "supergroup" | "channel"
  readonly title: string
  readonly username?: string
  readonly lastMessageAt?: string
  /** No message in 30+ days. */
  readonly dormant: boolean
  /** The account's own Saved Messages (the panel shows its name in the interface language). */
  readonly isSelf?: boolean
}

export function listTelegramAccountChats(accountId: string): Promise<{ chats: TelegramChatSummary[] }> {
  return apiRequest(`/v1/telegram-accounts/${encodeURIComponent(accountId)}/chats`, "apiErr.loadTheAccountSChats")
}

export function disconnectTelegramAccount(id: string): Promise<{ deleted: boolean; loggedOut: boolean }> {
  return apiRequest(`/v1/telegram-accounts/${encodeURIComponent(id)}`, "apiErr.disconnectTheAccount", { method: "DELETE" })
}

export function pauseTelegramAccount(id: string): Promise<{ id: string; status: "paused" }> {
  return apiRequest(`/v1/telegram-accounts/${encodeURIComponent(id)}/pause`, "apiErr.pauseTheAccount", { method: "POST" })
}

export function resumeTelegramAccount(id: string): Promise<{ id: string; status: "active" }> {
  return apiRequest(`/v1/telegram-accounts/${encodeURIComponent(id)}/resume`, "apiErr.resumeTheAccount", { method: "POST" })
}

// ---- Admin: trends (EE; /v1/admin/trends, backend/src/ee/routes/admin-trends.ts) ----
//
// A trend is a ready-made Cast Swap recipe. Admins see its hidden parts (the
// source clip, each slot's roleName, the fixed references, the trend prompt);
// these types mirror the admin routes' replies and never reach a user screen.

/** Text shown to users: English always, any other platform language optionally. */
export type TrendLocalizedText = { en: string } & Partial<Record<string, string>>

export type TrendSlotKind = "person" | "location" | "product" | "pet"
export type TrendChoice = "new" | "original"
export type TrendChipKey = "body" | "outfit" | "hair" | "face" | "coat" | "shape" | "finish"
export type TrendResolution = "480p" | "720p" | "1080p"

/** A size a trend's test run may ask for: an engine size, and "4k" where this environment's engine delivers trend sizes. */
export type TrendRunSize = TrendResolution | "4k"

export interface AdminTrendSlot {
  /** `^[a-z0-9_]{1,32}$`, unique, stable across versions. */
  key: string
  label: TrendLocalizedText
  kind: TrendSlotKind
  required: boolean
  hint?: TrendLocalizedText
  /** A picture of who (or what) this slot replaces, in trend storage (`/media` kind `hint`). Shown with the slot; never sent with a run. */
  hintImageUrl?: string
  /**
   * An OPTIONAL slot's default pictures (1–3), in trend storage (`/media` kind
   * `default`): what a Full depth run sends for the slot when the person leaves
   * it empty (else none: kept as in the clip). Never on a required slot (the
   * server refuses it); read only in Full depth.
   */
  defaultImages?: string[]
  /** Who this is in the source clip (hidden from users). */
  roleName: string
  /** Who this is in the 4 s preview (hidden; ≤ 200). Empty or absent = `roleName`; only a preview run reads it. */
  previewRoleName?: string
  /** The kind's own chips (person body/outfit/hair/face, pet body/coat, product shape/finish); none on a location. */
  defaults?: Partial<Record<TrendChipKey, TrendChoice>>
  /**
   * The chips shown to people (only the kind's own, each once). Absent = all
   * of them but the Face chip (shown only when listed); `[]` = none. A chip
   * not shown is fixed at its default (else "new"; a Face chip with no
   * default is not sent): a user's run cannot set it; an admin test run can.
   */
  chips?: TrendChipKey[]
}

export interface AdminTrendReference {
  images: string[]
  line: string
  /** The line a 4 s preview run sends instead (hidden; ≤ 500). Empty or absent = `line`. */
  previewLine?: string
}

export interface AdminTrendExample {
  videoUrl: string
  posterUrl?: string
  width: number
  height: number
  durationSec: number
  /** Slot key → the pictures this example used; an optional slot it kept as in the original has no key. */
  slots: Record<string, string[]>
  sourceJobId: string
}

/**
 * The source clip as users see it: a browser-safe MP4 re-encoded from the
 * upload into its own file, with a poster (made by `/media` kind `source`).
 * Width, height and length are the copy's. Runs never read it.
 */
export interface AdminTrendSourceDisplay {
  videoUrl: string
  posterUrl: string
  width: number
  height: number
  durationSec: number
}

export interface AdminTrendSource {
  videoUrl: string
  durationSec: number
  width?: number
  height?: number
  /** Absent on a clip stored before display copies existed: such a draft cannot publish (`source_display_missing`). */
  display?: AdminTrendSourceDisplay
  /** SHA-256 of the stored clip, as the media route reported it (absent on a clip stored before it was recorded). */
  sha256?: string
}

export type AdminTrendFaceMaskingMode = "off" | "always" | "auto"
/**
 * How Faces hidden covers the faces it finds: "blur" (the default), "depth"
 * (depth colours), "none" (Admin → Video Remake's Precise column only, never a
 * trend's: the faces found but kept as filmed, only the face mesh drawn on
 * them, so it needs `faceMesh: true`), or "solid" (the Precise column's only
 * too: the faces covered with one flat mid grey).
 */
export type AdminTrendFaceMaskingFill = "blur" | "depth" | "none" | "solid"
/**
 * What a mask covers: "head" (the default; hair and people seen from behind
 * too), "face" (the face only), or "body" (the whole person: Keep people only,
 * and its default).
 */
export type AdminTrendFaceMaskingTarget = "face" | "head" | "body"
/**
 * How a trend's clip is prepared (absent = "faces"): the faces hidden, the
 * whole clip as one depth video ("full-depth"), or the people kept as filmed
 * and the rest depth ("keep-people"). The depth modes need mode "always".
 */
export type AdminTrendFaceMaskingSource = "faces" | "full-depth" | "keep-people"
/**
 * Full depth only: where a run's scene comes from (absent = "description"):
 * a description the engine writes per run, the original clip as a second
 * video (clips up to 27.5 s), or none (the admin writes it).
 */
export type AdminTrendFullDepthScene = "description" | "original" | "none" | "description-and-original"
/** How the engine words a run's prompt. */
export type CastSwapPromptStyleId = "precise" | "flexible"
/** How the engine words a FLEXIBLE prompt (absent = "current"; a Precise prompt ignores it). */
export type CastSwapPromptWordingId = "current" | "new"

/** Frame margins (0–49 % each); a face centred in one is not masked. */
export interface AdminTrendFaceMaskingZone {
  leftPct?: number
  rightPct?: number
  topPct?: number
  bottomPct?: number
}

/**
 * Cast Swap's face masking for every run of a trend (hidden from users). A key
 * left out takes the engine's default.
 */
export interface AdminTrendFaceMasking {
  mode: AdminTrendFaceMaskingMode
  /** A trend's clip preparation; left out = "faces". Admin → Video Remake never sets it. */
  source?: AdminTrendFaceMaskingSource
  /** Full depth only: where the scene comes from (left out = "description"). */
  scene?: AdminTrendFullDepthScene
  /** Left out = "head" (the engine's default); in Keep people, "body". */
  target?: AdminTrendFaceMaskingTarget
  fill?: AdminTrendFaceMaskingFill
  /** 0–100 % of the frame's height; default 15. */
  minFaceHeightPct?: number
  /** 0–100; 0 (default) = no limit; above 0 it must be at least the minimum. */
  maxFaceHeightPct?: number
  /**
   * Left out = 10 % at the left and right (the engine's default); a margin left
   * out of a given zone = 0; null = no margins.
   */
  zone?: AdminTrendFaceMaskingZone | null
  /** 0.1–5 % of the frame's width (Admin → Video Remake's Precise column: up to 20); default 2. */
  blurStrengthPct?: number
  /** 0.05–0.95; default 0.5. Lower finds more faces. */
  threshold?: number
  /**
   * The face mesh: thin face lines drawn on the masked heads (Faces hidden) or
   * on the depth clip (Full depth); never with Keep people. Saved only as
   * `true` (off = no key), and offered only where the engine declares
   * `castSwap.faceMesh`.
   */
  faceMesh?: boolean
  /**
   * Role outlines (Faces hidden only): the stored face mask rings each person
   * role's masked region in that role's colour (by its place among the
   * person slots), the region told by that role's slot marks, so a run can
   * say who is who in every shot. While on, a slot mark may name any person
   * slot (a required one too), and a depth fill is drawn gray. Saved only as
   * `true` (off = no key), offered only where the engine declares
   * `castSwap.roleOutlines`.
   */
  roleOutlines?: boolean
  /**
   * The depth map's colormap wherever the setting draws depth (Full depth,
   * Keep people, a Faces hidden depth fill). Left out = the source's default
   * (grayscale; turbo for a depth fill), saved only when it differs from it,
   * never under role outlines (they draw a depth fill gray), and offered only
   * where the engine lists the map in `castSwap.depthColormaps`.
   */
  depthColormap?: VideoDepthColormap
  /**
   * The depth model's size wherever the setting draws depth (Full depth,
   * Keep people, a Faces hidden depth fill, under role outlines too; never the
   * fill "none", which draws no depth). Left out = large (the default), saved
   * only when it is small or base, and offered only where the engine lists
   * the size in `castSwap.depthModelSizes`.
   */
  depthModelSize?: VideoDepthModelSize
  /**
   * Admin → Video Remake only (a trend's setting does not take it yet): the
   * depth map blurred before it is coloured and before the face mesh is drawn
   * on it, the blur's sigma at 1080 px tall, whole steps 0–40 — Full depth's
   * (the Motion setting), or a Faces hidden depth fill's (the Precise
   * setting). 0 is off and saved as no key; offered only where the engine
   * declares `castSwap.depthBlur` (Full depth) or `castSwap.depthFillBlur`
   * (a depth fill).
   */
  depthBlur?: number
  /**
   * What the face mesh draws (Admin → Video Remake's Motion setting, as
   * `depthBlur`): left out = the full mesh; `"features"` the eye and lip
   * outlines only; `"mouth"` the lip outline only. Saved only when the face
   * mesh is on and it is not `"full"`, offered only where the engine lists it
   * in `castSwap.faceMeshParts`.
   */
  faceMeshParts?: AdminFaceMeshParts
  /**
   * The Motion setting's alone: what the face mesh draws, layer by layer
   * (`VideoFaceMeshLayers`), in place of `faceMeshParts` (never both). A set
   * a parts value names is saved as that value; any other only once every
   * environment's engine declares `castSwap.faceMeshLayers` and its platform
   * takes it.
   */
  faceMeshLayers?: VideoFaceMeshLayers
  /**
   * Full depth's face mesh (Admin → Video Remake's Motion setting and a
   * trend's): the smallest face it draws lines on, the face box's height as a
   * % of the frame's, 0–100 (0 = no size minimum; the side margins still
   * apply). Left out = the engine's default (10). Saved only with Full depth
   * and the face mesh on, and only when set (any value, 10 included); the
   * server refuses it anywhere else. Offered only where every environment's
   * engine declares `castSwap.faceMeshMinFaceHeightPct` and its platform
   * records it takes it (`supports.platform`); the server holds a save that
   * carries it otherwise (422 `platform_unsupported`).
   */
  faceMeshMinFaceHeightPct?: number
  /**
   * The mask step's model (Admin → Video Remake's Precise setting alone):
   * which Video Mask model the engine's direct runs find the faces with. Left
   * out = the default (`DEFAULT_VIDEO_MASK_PROVIDER`), which is never saved as
   * a key. Offered only where every environment's engine lists it in
   * `castSwap.maskModels` (else 409 `engine_unsupported`) and its platform
   * records it takes the key (`supports.platform.preciseMaskModel`, else 422
   * `platform_unsupported`). Never a trend's: a trend run uses the default.
   */
  maskModel?: VideoMaskProvider
  /**
   * The mask model chosen by the run (Admin → Video Remake's Precise setting
   * alone, never beside `maskModel`): a direct run with fewer person roles
   * than this count masks with SAM 3, one with at least that many with the
   * default (SAM 3.1). A whole number within
   * `CAST_SWAP_MASK_MODEL_AUTO_MIN_ROLES_BOUNDS`. Offered only where every
   * environment's engine declares `castSwap.maskModelAuto` (with SAM 3 in
   * `castSwap.maskModels`; else 409 `engine_unsupported`) and its platform
   * records it takes the key (`supports.platform.preciseMaskModelAuto`, else
   * 422 `platform_unsupported`). Never a trend's.
   */
  maskModelAutoMinRoles?: number
  /**
   * How a covered head is covered (Admin → Video Remake's Precise setting
   * alone). Absent: the head as the mask found it. `"wide"`: for a person
   * whose hair comes from their photo, a plain rounded shape sized from the
   * face (above the head, down to about the shoulders) in place of the
   * filmed hair's outline. Only with target "head" and the blur or solid fill
   * (else 400). Offered only where every environment's engine lists `"wide"`
   * in `castSwap.headCovers` (else 409 `engine_unsupported`) and its platform
   * records it takes the key (`supports.platform.preciseHeadCover`, else 422
   * `platform_unsupported`). Never a trend's.
   */
  headCover?: "wide"
  /**
   * Boxes on the trend's stored face mask (at most 50). `"erased"`: the faces
   * centred in the box, on its frames, are left unmasked. Only the stored mask
   * is made with them: a trend with erased marks runs on its approved mask
   * only. `{ slot }`: the faces are that optional person's, left unmasked only
   * in the person masks made for runs that leave the person empty.
   */
  marks?: AdminTrendFaceMaskMark[]
}

/** What a setting's face mesh draws: the full mesh, the eye and lip outlines only, or the lip outline only. */
export type AdminFaceMeshParts = "full" | "features" | "mouth"

/**
 * What a face mask mark says about the faces in its box: `"erased"` (left
 * unmasked on every run), `"main"` (Keep people only: the main character, the
 * only one kept as filmed), or `{ slot }` (an optional person slot's key: left
 * unmasked only when a run leaves that person empty).
 */
export type AdminTrendFaceMaskMarkLabel = "erased" | "main" | { slot: string }

/** A box on the face mask over a range of frames: frames 0-based and inclusive, edges in % of the frame from its left / top. */
export interface AdminTrendFaceMaskMark {
  label: AdminTrendFaceMaskMarkLabel
  fromFrame: number
  toFrame: number
  leftPct: number
  topPct: number
  rightPct: number
  bottomPct: number
}

/** A trend's approved face mask: its whole source clip, masked once and stored in trend storage. */
export interface AdminTrendFaceMask {
  url: string
  frames: number
  recipe: { core: string | null; plugin: string }
  settingsKey: string
  jobId: string
  stats: AdminTrendFaceMaskStats
  approvedAt: string
  approvedBy: string
  /** The faces its make drew the face mesh on (0 = none: its runs carry no lines); absent without the mesh. */
  facesDrawn?: number
  /** The face mesh's recipe its make drew the lines by; absent without the mesh, or recorded before it was kept. */
  meshRecipe?: string
  /** Role outlines: what each role's ring went round (the regions, summed over the frames); absent without outlines. */
  outlines?: AdminTrendFaceMaskOutline[]
  /** The mask before any mark (the base the next edit of the marks is made from), when kept. Absent: the first edit makes the mask whole. */
  rawMaskUrl?: string
  depthUrl?: string
  baseKey?: string
  baseStats?: Omit<AdminTrendFaceMaskStats, "erasedRegions">
  /** The masked clip's video frame rate, when it was read: marks count frames on it. */
  fps?: number
  /** The person masks: this mask with some optional people's faces left out (approved as they finish). */
  variants?: AdminTrendFaceMaskVariant[]
  /** The person masks in the making. */
  variantJobs?: AdminTrendFaceMaskVariantJob[]
  /** Full depth: the make's description of the whole original clip (each run rewrites it for its cast). Absent: made before descriptions. */
  sceneDescription?: string
  /** Unused since 2026-11-01: an older make's text for the 4 s preview window (a preview run cuts `sceneDescription`); never shown. */
  previewSceneDescription?: string
  /** Unused since 2026-11-01: the `previewStart` that older preview text was made for. */
  previewSceneDescriptionStart?: number
  /**
   * A hash of the scene description step (`steps.sceneDescription`) the
   * stored texts were made with; absent when it was unset. A draft whose step
   * differs keeps sending the stored text (the panel offers a remake).
   */
  sceneStepKey?: string
}

/** One role's outline as a stored face mask recorded it. */
export interface AdminTrendFaceMaskOutline {
  slot: string
  /** `#RRGGBB`. */
  colour: string
  regionsDrawn: number
}

/** One person mask: the face mask for runs that leave exactly the people `emptySlots` empty. */
export interface AdminTrendFaceMaskVariant {
  emptySlots: string[]
  key: string
  /** The masked clip; absent: nothing is left to cover (such a run goes unmasked). */
  url?: string
  frames: number
  jobId: string
  stats: { coverage: number; erasedRegions: number }
  approvedAt: string
  /** Role outlines: what its fill ringed (the people it still covers). */
  outlines?: AdminTrendFaceMaskOutline[]
}

export interface AdminTrendFaceMaskVariantJob {
  emptySlots: string[]
  key: string
  jobId: string
  eraseJobId: string
  makeJobId?: string
  startedAt: string
  error?: { message: string; at: string }
}

/** A person mask's state: approved, being made, failed, not made yet, or made from older marks. */
export type AdminTrendFaceMaskVariantStatus = "approved" | "making" | "failed" | "missing" | "out_of_date"

/** The draft's person masks, as the server judges them. */
export interface AdminTrendFaceMaskVariantsState {
  /** Runs can leave a marked person empty (the trend has no examples). */
  applies: boolean
  /** The optional people with face marks (slot keys). */
  people: string[]
  /** Those of them a run can leave empty (none an original look fills). Absent from an older server: `people`. */
  emptiable?: string[]
  /** More than 3 of them can be left empty by a run: the trend cannot be published. */
  overCap: boolean
  /** Why no person mask can be made from the approved face mask, or null. */
  baseProblem: "no_base" | "base_out_of_date" | "no_raw_mask" | null
  variants: Array<{
    emptySlots: string[]
    status: AdminTrendFaceMaskVariantStatus
    variant?: AdminTrendFaceMaskVariant
    job?: AdminTrendFaceMaskVariantJob
  }>
}

export interface AdminTrendFaceMaskStats {
  shots: number
  heldFrames: number
  /** The share of the picture covered, 0–1. */
  coverage: number
  droppedRegions: number
  /** The faces the "erased" marks left out (absent = 0). */
  erasedRegions?: number
}

/** Why a stored face mask is out of date. */
export type AdminTrendFaceMaskOutOfDate = { why: "settings" } | { why: "core_recipe" } | { why: "plugin_recipe"; env: string }

/**
 * Why a stored face mask is worth making again although nothing makes it out
 * of date (a flag, never a reason: it holds back no approval, publish or run):
 * its face mesh was drawn before the stray-face fix.
 */
export type AdminTrendFaceMaskFlag = { why: "face_mesh_before_stray_fix" }

/** The draft's face mask, as the server judges it: none, approved and up to date, or out of date (with why). */
export interface AdminTrendFaceMaskState {
  status: "none" | "approved" | "out_of_date"
  reasons: AdminTrendFaceMaskOutOfDate[]
  /** The person masks, when some optional person has face marks. */
  variants?: AdminTrendFaceMaskVariantsState
  /**
   * The optional people (slot keys, marked or not) a run can leave empty: never
   * one the trend's original look fills, and with examples only those some
   * example has no pictures for. Absent: every optional person can be.
   */
  emptiablePeople?: string[]
  /**
   * The approved mask's stored scene texts were made with another scene
   * description step than the draft's (`sceneStepKey`). The texts are still
   * sent: the panel says so and offers a remake. Never makes it out of date.
   */
  sceneStepChanged?: boolean
  /** What the panel flags to make again (`AdminTrendFaceMaskFlag`); absent = nothing. Never makes it out of date. */
  flags?: AdminTrendFaceMaskFlag[]
}

export interface AdminTrendData {
  name: TrendLocalizedText
  description?: TrendLocalizedText
  source: AdminTrendSource | null
  /** Where the 4 s preview starts; null = no preview offered. */
  previewStart: number | null
  slots: AdminTrendSlot[]
  references: AdminTrendReference[]
  trendPrompt?: string
  /** Placed at the start of every run's prompt (hidden from users). */
  prePrompt?: string
  /** The trend prompt a 4 s preview run sends instead (hidden). Empty or absent = `trendPrompt`; kept while the trend offers no preview. */
  previewTrendPrompt?: string
  /** The pre prompt a 4 s preview run sends instead (hidden). Empty or absent = `prePrompt`. */
  previewPrePrompt?: string
  faceMasking?: AdminTrendFaceMasking
  /** The approved face mask (hidden; written only by the face mask routes, kept by a draft save). */
  faceMask?: AdminTrendFaceMask
  /** The face mask job started last and not approved yet (hidden; written only by the face mask routes). */
  faceMaskJob?: { jobId: string; settingsKey: string; startedAt: string }
  /** The upscales to 1080p in the making (hidden; written only by the upscale routes, kept by a draft save). */
  upscaleJobs?: Array<{
    jobId: string
    target: "source" | "example"
    fromUrl: string
    startedAt: string
    applying?: { startedAt: string; by: string }
    error?: { code: string; message: string; at: string }
  }>
  /** The source crop in the making or failed (hidden; written only by the crop routes, kept by a draft save). */
  sourceCrop?: { aspect: AdminTrendCropAspect; position: number; fromUrl: string; startedAt: string; by: string; error?: { code: string; message: string; at: string } }
  /** The video engine every run uses (hidden choice, public result). Absent = `"seedance-2-5"`. */
  engine?: AdminTrendModel
  /** The trend runs on its engine's Flash choice (Nodaro Prism Flash, Nodaro Pulse Flash). Absent = the engine itself. */
  flash?: true
  /** Kling 4 only: how a run fits the clip to whole seconds (hidden). Absent = `"cut-end"`. */
  klingLength?: AdminTrendKlingLength
  /** Kling 4 only: what sound a run delivers (hidden). Absent = `"original"`. */
  pulseAudio?: CastSwapPulseAudioId
  /**
   * Prism only: what audio the reference video sent to the video model
   * carries, per output resolution (hidden): a mode and a pitch shift, stored
   * as today's id where one says it. Absent, or a resolution left out, = the
   * full mix at +4. A draft saved before the per-resolution setting may hold a
   * plain id, meaning that id at every resolution
   * (`prismReferenceAudioByResolutionOf`, trends/prism-reference-audio.ts).
   */
  prismReferenceAudio?: CastSwapPrismReferenceAudioByResolution | CastSwapPrismReferenceAudioId
  /**
   * Kling 4 only: what audio the clip sent to the video model carries, per
   * output resolution (hidden): a mode and a pitch shift. Absent, or a
   * resolution left out, = the default of the trend's Pulse audio (the full
   * mix at +4 with the original audio, at 0 with Kling's audio). Stored only
   * off that default (trends/pulse-reference-audio.ts).
   */
  pulseReferenceAudio?: CastSwapPulseReferenceAudioByResolution
  /**
   * The engine prompt's overrides (hidden; written only by the prompt parts
   * route, kept by a draft save): per part, its text and the hash of the
   * default it replaced.
   */
  promptParts?: AdminTrendPromptPartOverrides
  /** How the engine words the prompt (hidden). Absent = Flexible for full depth, Precise otherwise. */
  promptStyle?: CastSwapPromptStyleId
  /** How the engine words a Flexible prompt (hidden). Absent = "current"; read only when the prompt style is Flexible. */
  promptWording?: CastSwapPromptWordingId
  /**
   * The 4 s preview's input clip (hidden; server-owned: made on a draft save,
   * an upscale or crop applied, a face mask approved or cleared, and on
   * publish). Never in a draft body (`TrendDraftBody`); the server ignores it if sent.
   */
  previewClip?: AdminTrendPreviewClip
  /**
   * The original clip is never shown to visitors: the trend's card and page
   * show Example 1 as its original and list the examples from Example 2.
   * Absent or false = the original is shown. Publishing it needs an example
   * (`hide_original_needs_example`).
   */
  hideOriginal?: boolean
  /**
   * With no person to replace, the first try sends the source clip (hidden).
   * Absent = off. Read only on a Precise trend that hides faces or does not
   * mask, with no person slot (`noPersonSourceClipOffered`).
   */
  noPersonSourceClip?: true
  /** The preparation steps (hidden). Absent = today's run. Sent only to an engine that takes them. */
  steps?: CastSwapSteps
  examples: AdminTrendExample[]
}

/** What a draft save sends: the draft without its examples (the example routes write them) and its server-owned preview clip. */
export type TrendDraftBody = Omit<AdminTrendData, "examples" | "previewClip">

/**
 * The 4 s preview's input clip: the preview window (plus up to 1 s of real
 * footage after it) cut once from the source into its own file, so every
 * preview run of a published version edits the same bytes. It is pinned to
 * what it was cut from (`sourceVideoUrl`, `startSec`): a draft whose source
 * or preview start differs has an out-of-date clip, remade on the next save.
 */
export interface AdminTrendPreviewClip {
  videoUrl: string
  durationSec: number
  width: number
  height: number
  frames: number
  /** SHA-256 (hex) of the stored file: what a preview run's job records as its input. */
  sha256: string
  /** The hidden source URL it was cut from (changes on every upload, upscale and crop). */
  sourceVideoUrl: string
  /** The `previewStart` it was cut at. */
  startSec: number
  madeAt: string
  /** The approved face mask cut to the same window, when the trend had one. */
  faceMask?: { url: string; frames: number }
}

/** Why a stored preview clip is out of date (`preview_clip_out_of_date`). */
export type AdminTrendPreviewClipOutOfDate = "source" | "start" | "recipe" | "face_mask"

/** Which end of the clip a Kling 4 run cuts to whole seconds: the end (default) or the start. */
export type AdminTrendKlingLength = "cut-end" | "cut-start"

/**
 * What sound a Nodaro Pulse (Kling 4) run delivers (admin only): the
 * original audio back on the result, exactly (the default), or Kling's own
 * track as is.
 */
export type CastSwapPulseAudioId = "original" | "generated"

/**
 * The ids the Prism reference audio of a resolution held before it was a mode
 * and a pitch shift (admin only), each read as the value it always sounded
 * like: `"full"` the full mix at +4, `"voice"` the vocals at +4, `"one-tone"`
 * the full mix flattened to one steady tone at 0, `"octave"` the full mix at
 * +12, `"none"` silent. A value one of them says is stored and saved as it.
 */
export type CastSwapPrismReferenceAudioId = "full" | "voice" | "none" | "one-tone" | "octave"

/**
 * What a Nodaro Prism run's reference video carries (admin only): no
 * audio, the clip's whole mix, only the vocals split from the music, or either
 * flattened to one steady tone. The original audio always goes back on the
 * result.
 */
export type CastSwapPrismReferenceAudioMode = "none" | "full" | "voice" | "full-one-tone" | "voice-one-tone"

/**
 * One resolution's Prism reference audio as a mode and a pitch shift in
 * semitones (-24 to 24 in steps of 0.5; absent = 0, where the pitch step does
 * not run; never on `"none"`). One no id says is what older code cannot read:
 * saving a resolution changed to one waits until every environment's platform
 * claims it (`supports.platform`; else 422 `platform_unsupported`) and its
 * engine declares `castSwap.prismReferenceAudioPitch` (else 409
 * `engine_unsupported`).
 */
export interface CastSwapPrismReferenceAudioValue {
  mode: CastSwapPrismReferenceAudioMode
  semitones?: number
}

/** A resolution as stored and saved: the id where one says the value, else the value. */
export type CastSwapPrismReferenceAudioStored = CastSwapPrismReferenceAudioId | CastSwapPrismReferenceAudioValue

/** The Prism reference audio per output resolution (admin only); a resolution left out is the default, the full mix at +4. */
export type CastSwapPrismReferenceAudioByResolution = Partial<Record<TrendResolution, CastSwapPrismReferenceAudioStored>>

/** The output resolutions a Nodaro Pulse (Kling 4) run renders. */
export type CastSwapPulseResolution = "720p" | "1080p"

/**
 * One resolution's Pulse reference audio (admin only): what the clip sent to
 * the video model carries, as Prism's modes and pitch shift (-24 to 24 in
 * steps of 0.5; never on `"none"`). Always this object, never an id.
 */
export interface CastSwapPulseReferenceAudioValue {
  mode: CastSwapPrismReferenceAudioMode
  semitones?: number
}

/**
 * The Pulse reference audio per output resolution (admin only). A resolution
 * left out is the default of the Pulse audio in effect: the full mix at +4
 * with the original audio, at 0 with Kling's audio. Saving a resolution
 * changed off that default waits until every environment's platform claims it
 * (`supports.platform.pulseReferenceAudio`; else 422 `platform_unsupported`)
 * and its engine declares `castSwap.pulseReferenceAudio` (else 409
 * `engine_unsupported`).
 */
export type CastSwapPulseReferenceAudioByResolution = Partial<Record<CastSwapPulseResolution, CastSwapPulseReferenceAudioValue>>

/**
 * An engine by its INTERNAL id (admin only), the shared list's
 * (`CAST_SWAP_ENGINES`): Seedance 2.5 (Nodaro Prism: 480p draft, 720p, 1080p),
 * Kling 4 (Nodaro Pulse: 720p, 1080p; no draft) or `happywan` (Nodaro Wave:
 * 480p, 720p, 1080p; no draft). The `internal` of each engine an admin view lists. People see the public ids
 * (`NodaroMotionEngine`).
 */
export type AdminTrendEngine = import("@nodaro/shared/models").CastSwapEngine

/** Trends distinguish Wave Prime from Wave even though both use the same engine defaults. */
export type AdminTrendModel = AdminTrendEngine | "nodaro-wave" | "nodaro-wave-prime"

/** Video Remake's public engine ids, as every user-facing response names them: the shared list's (`NODARO_MOTION_ENGINES`). */
export type NodaroMotionEngine = import("@nodaro/shared/models").NodaroMotionEngine

/** The public ids the engines had before; an older server may still answer one. */
export type NodaroMotionLegacyEngine = "motion-prism" | "motion-pulse" | "motion-pro" | "motion-lite"

/** `archived`: put away by an admin — off the catalog, kept with its runs. */
export type TrendStatus = "draft" | "published" | "unpublished" | "archived"
export type TrendBadge = "trending" | "new"

export interface AdminTrendRow {
  id: string
  slug: string
  status: TrendStatus
  tags: string[]
  badges: TrendBadge[]
  sortOrder: number
  draftVersion: number
  publishedVersion: number | null
  createdAt: string
  updatedAt: string
}

export interface AdminTrendListItem {
  id: string
  slug: string
  status: TrendStatus
  name: string
  coverUrl?: string
  slotCount: number
  draftVersion: number
  publishedVersion: number | null
  tags: string[]
  badges: TrendBadge[]
  sortOrder: number
  updatedAt: string
}

export interface AdminTrendDetail {
  trend: AdminTrendRow
  draft: AdminTrendData
  published: AdminTrendData | null
  /** The draft's revision: sent back on every draft write; a stale one is a 409 `draft_conflict`. */
  revision: string
  /** The draft's face mask state (absent from an older server). */
  faceMaskState?: AdminTrendFaceMaskState
  /** The face mask being made; `current` = started for the draft's current source and settings. */
  faceMaskJob?: AdminTrendPendingFaceMaskJob | null
  /** The upscales to 1080p in the making (absent from an older server). */
  upscaleJobs?: AdminTrendPendingUpscale[]
  /** Whether this environment's Cast Swap engine makes a face mask with marks (the marks editor is offered only then). */
  faceMaskMarksSupported?: boolean
  /** The source crop in the making or failed, or null (absent from an older server). */
  sourceCrop?: AdminTrendPendingSourceCrop | null
  /**
   * The sizes a test run of the SAVED draft may ask for, its default first, where this environment's engine reads
   * trend runs by the size delivered (e.g. `["720p", "1080p", "4k"]`). Absent: the sizes the draft's engine makes.
   */
  runSizes?: { resolutions: TrendRunSize[]; delivered: true }
}

/** The shapes a trend's source clip can be cropped to. */
export type AdminTrendCropAspect = "16:9" | "9:16"

/**
 * A crop of the source clip to 16:9 or 9:16, run by the server in the
 * background: `position` (0–1) is the share of the cut taken from the left
 * (16:9) or the top (9:16); `current` = it was made from the source the draft
 * holds now; `running` = it is running (`stale`: it stopped answering, and may
 * be started again); `error` = it failed (dismiss it, or crop again).
 */
export interface AdminTrendPendingSourceCrop {
  aspect: AdminTrendCropAspect
  position: number
  fromUrl: string
  startedAt: string
  current: boolean
  running: boolean
  stale: boolean
  error?: { code: string; message: string }
}

/**
 * An upscale to 720p or 1080p in the making, named by the video it was made
 * from: `resolution` = the target it was asked for; `current` = that video is still the source's (or an example's: `index` is
 * where that example is now), so it can be used. `applying`: "Use it" is
 * running on the server (`stale`: for so long it may be tried again);
 * `error`: the last "Use it" failed, and why.
 */
export interface AdminTrendPendingUpscale {
  jobId: string
  target: "source" | "example"
  /** The target Topaz was asked for (the short side): what the upscale is stored at. */
  resolution: AdminTrendUpscaleResolution
  fromUrl: string
  startedAt: string
  current: boolean
  index?: number
  applying?: { startedAt: string; stale: boolean }
  error?: { code: string; message: string }
}

export interface AdminTrendPendingFaceMaskJob {
  jobId: string
  startedAt: string
  current: boolean
}

/** What a draft write returns. */
export interface TrendDraftWrite {
  version: number
  revision: string
  /** A draft save: the face mask's state after it (the server's reading). */
  faceMaskState?: AdminTrendFaceMaskState
  /** A draft save with a new source clip: the face mask's marks were cleared (they were drawn on the old clip). */
  marksCleared?: true
  /** A draft save whose preview input clip could not be cut: saved without it (publish is blocked until it can be), and why. */
  previewClipError?: string
}

export interface AdminTrendRunSlot {
  key: string
  label: string
  kind: TrendSlotKind
  images: string[]
  fromExample: boolean
  /** Only when the slot was left empty and its original look filled it (`defaultImages`; on a trend that hides its original, stored Example 1's pictures). */
  fromDefault?: true
  body?: TrendChoice
  outfit?: TrendChoice
  hair?: TrendChoice
  face?: TrendChoice
  coat?: TrendChoice
  shape?: TrendChoice
  finish?: TrendChoice
}

export interface AdminTrendRun {
  jobId: string
  status: string
  progress: number | null
  error: { code?: string; message: string; refused?: true } | null
  createdAt: string
  completedAt: string | null
  trend: { id: string; slug: string; version: number; name: string }
  example: number
  slots: AdminTrendRunSlot[]
  details?: string
  preview: boolean
  resolution: string
  draft: boolean
  /**
   * The engine it was made on, by its PUBLIC id (Nodaro Prism for every
   * run before the choice); an older server answered the internal id or an
   * earlier public id.
   */
  engine?: NodaroMotionEngine | NodaroMotionLegacyEngine | AdminTrendModel
  /** The saved choice’s name, including Wave Prime (absent from an older server). */
  engineName?: string
  videoUrl: string | null
  posterUrl: string | null
  /** What the run was charged once settled, every step it ran included. */
  creditsCharged: number | null
  /** The run's hold: its own plus its steps'. */
  creditsHeld?: number | null
  /** What went back from `creditsHeld` once every hold in the run settled; null until then. */
  creditsReleased?: number | null
  /** A Full Quality version: the draft run it was made from. Listed as its own run. */
  fullQualityOf: string | null
  /** A draft's Full Quality version: a pointer only; its result is on its own run. */
  fullQuality: { jobId: string; status: string; refused?: true } | null
  fullQualityUntil: string | null
  /** A completed run whose video came back unchanged (not charged), with the sentence to show; absent otherwise. */
  unchanged?: { message: string }
  ownerIsAdmin: boolean
}

export interface TrendTestRunRequest {
  slots: Record<string, { images?: string[] } & Partial<Record<TrendChipKey, TrendChoice>>>
  example?: number
  details?: string
  preview?: boolean
  resolution?: TrendRunSize
  draft?: boolean
}

export interface TrendEngineEnvironment {
  env: string
  pluginBuildId: string | null
  supports: {
    castSwap?: {
      roleKinds?: TrendSlotKind[]
      fixedReferences?: boolean
      fullQuality?: boolean
      resolutions?: TrendResolution[]
      trendRun?: boolean
      storedFaceMask?: boolean
      faceMaskRecipe?: string
      faceMaskTargets?: AdminTrendFaceMaskingTarget[]
      /** What a Faces hidden setting may hide ("body": the whole person); absent = `faceMaskTargets` without "body". */
      faceMaskHideTargets?: AdminTrendFaceMaskingTarget[]
      faceMaskErase?: boolean
      storedFaceMaskRequired?: boolean
      /** The clip preparations a trend may use (absent = faces only). */
      sourceModes?: AdminTrendFaceMaskingSource[]
      /** The mark labels a stored clip's make takes (absent = "erased" only). */
      faceMaskMarkLabels?: Array<"erased" | "main">
      /** The engine shows and checks its prompt parts, and a trend run takes overrides of them. */
      promptParts?: boolean
      /** What a direct run's `style` may name. */
      styles?: Array<"precise" | "motion">
      /** What a trend's `promptStyle` may name (absent: the clip preparation picks it). */
      promptStyles?: CastSwapPromptStyleId[]
      /** What full depth's `scene` may name (absent: the original only). */
      fullDepthScenes?: AdminTrendFullDepthScene[]
      /** The engine draws the face mesh (`faceMasking.faceMesh`); absent = it cannot. */
      faceMesh?: boolean
      /** The engine draws role outlines on a stored face mask (`faceMasking.roleOutlines`); absent = it cannot. */
      roleOutlines?: boolean
      /** The colormaps the engine draws depth with on request (`faceMasking.depthColormap`); absent = none (the defaults only). */
      depthColormaps?: VideoDepthColormap[]
      /** The model sizes the engine draws depth with on request (`faceMasking.depthModelSize`); absent = none (large only). */
      depthModelSizes?: VideoDepthModelSize[]
      /** The Prism reference audio ids (and, with the pitch shift, one-tone modes) the engine takes; absent = "full", "voice" and "none" only. */
      prismReferenceAudioModes?: Array<CastSwapPrismReferenceAudioId | "full-one-tone" | "voice-one-tone">
      /** The engine takes the Prism reference audio as a mode and a pitch shift per resolution; absent = only the ids above. */
      prismReferenceAudioPitch?: boolean
      /** The engine takes the Pulse reference audio, a mode and a pitch shift per resolution (`pulseReferenceAudio`); absent = it cannot. */
      pulseReferenceAudio?: boolean
      /** The engine takes the preparation steps (`steps`); absent = it cannot. */
      steps?: boolean
      /** With `steps`, the engine takes "Body from the clip" (`steps.clipBody`); absent = it cannot. */
      clipBodySheet?: boolean
      /** With `steps`, the engine takes the shot list (`steps.shotList`) and runs Flex as Full depth with a shot list; absent = it cannot. */
      shotList?: boolean
      /** With `steps`, the engine takes "Style the role pictures" (`steps.styleRefs`); absent = it cannot. */
      styleRefs?: boolean
      /** The engine enforces the admin's Style choice on direct runs (`nodaro_motion_style`); absent = it takes the request's style. */
      styleChoice?: boolean
      /** The engine blurs a full-depth map (`faceMasking.depthBlur`); absent = it cannot. */
      depthBlur?: boolean
      /** The face mesh parts the engine draws (`faceMasking.faceMeshParts`); absent = the full mesh only. */
      faceMeshParts?: AdminFaceMeshParts[]
      /** The engine draws the face mesh layer by layer (`faceMasking.faceMeshLayers`); absent = it cannot. */
      faceMeshLayers?: boolean
      trendDepthFillBlur?: boolean
      trendFaceMeshLayers?: boolean
      /** The engine keeps the faces as filmed with only the face mesh (`faceMasking.fill: "none"`); absent = it cannot. */
      maskFillNone?: boolean
      /** The faces hidden fills the engine draws; read for "solid" (`faceMasking.fill: "solid"`); absent = blur and depth only. */
      maskFills?: AdminTrendFaceMaskingFill[]
      /** The heaviest blur the engine takes (`faceMasking.blurStrengthPct`, % of the width); absent = 5. */
      blurStrengthPctMax?: number
      /** The mask step's models the engine masks with (`faceMasking.maskModel`); absent = the default model only. */
      maskModels?: VideoMaskProvider[]
      /** The engine chooses the mask model by the run's person roles (`faceMasking.maskModelAutoMinRoles`); absent = it cannot. */
      maskModelAuto?: boolean
      /** How the engine may cover a head (`faceMasking.headCover`): "wide" = a plain shape from the face; absent = only as found. */
      headCovers?: "wide"[]
      /** The engine blurs a Faces hidden depth fill (`faceMasking.depthBlur` with `fill: "depth"`); absent = it cannot. */
      depthFillBlur?: boolean
      /** Full depth's face mesh takes a smallest face (`faceMasking.faceMeshMinFaceHeightPct`); absent = it draws every face. */
      faceMeshMinFaceHeightPct?: boolean
      /** How the engine may word a Flexible prompt (`promptWording`); absent = the current wording only. */
      promptWordings?: CastSwapPromptWordingId[]
      /** The engine runs style-only runs (a Prism Flex run with an art style and nothing to swap); absent = it refuses them. */
      styleOnly?: boolean
      /** The engine takes an art style on a direct Precise run (Prism); absent = it refuses one there. */
      preciseArtStyle?: boolean
      /** The engine reads the no-person setting (`nodaro_motion_no_person`) and can send a run's clip as it is; absent = it never does. */
      noPersonSourceClip?: boolean
      /** The engine runs a direct Prism Precise run with an art style as Flex while the admin's switch is on; absent = it runs it as Precise. */
      preciseStyleRoute?: boolean
      /** The engine keeps a run whose art style is photographic Precise when the route's setting says so; absent = it routes every style. */
      preciseStyleRoutePhotographic?: boolean
      /** The engine reads the route's per-style map (`styleRoutes`); absent = it is answered no map: it routes every style as Flex, except that one with `preciseStyleRoutePhotographic` keeps photographic styles Precise on `photographicStyles: "precise"`, stored or answered in the map's place when every Filmed style is "precise" in it. */
      preciseStyleRoutePerStyle?: boolean
      /** With the shot list, the engine writes who speaks into it (`steps.shotList.<style>.speech`); absent = it cannot. */
      shotListSpeech?: boolean
      /** A person role takes `face` (the Face chip: "original" keeps the person's own face); absent = the engine ignores it. */
      roleFace?: boolean
      /** A trend run on a stored face mask may mix kept and new faces (the engine remakes the mask for it); absent = it cannot. */
      roleFaceStoredMask?: boolean
      /** The engine grows a face mask onto the face's own skin (`faceMasking.growPct`); absent = it cannot. */
      faceGrow?: boolean
    }
    /**
     * What that environment's platform (the app itself, apart from its engine)
     * records it takes of the data every environment shares; absent = a
     * platform from before the record, which takes none of it.
     */
    platform?: {
      /** Full depth's smallest face with mesh lines (`faceMasking.faceMeshMinFaceHeightPct`). */
      faceMeshMinFaceHeightPct?: boolean
      /** Prism's reference audio as a mode and a pitch shift (`prismReferenceAudio`'s `{ mode, semitones }` no id says). */
      prismReferenceAudioPitch?: boolean
      /** Pulse's reference audio (`pulseReferenceAudio`): it keeps the key and sends it to its engine. */
      pulseReferenceAudio?: boolean
      /** The Motion setting's face mesh layers (`faceMasking.faceMeshLayers`). */
      faceMeshLayers?: boolean
      /** The Precise setting's face mesh layers (`faceMasking.faceMeshLayers`): its Precise schema takes the key. */
      preciseFaceMeshLayers?: boolean
      trendMaskEffects?: boolean
      /** The Precise art-style route's photographic path (`photographicStyles`): it keeps the key and answers it to its engine. */
      preciseStyleRoutePhotographic?: boolean
      /** The Precise art-style route's per-style map (`styleRoutes`): it keeps the map and answers it to its engine. */
      preciseStyleRoutePerStyle?: boolean
      /** The Precise art-style route's Filmed fallback: to an engine that cannot read the per-style map it answers `photographicStyles: "precise"` when every Filmed style is "precise" in the map. */
      preciseStyleRouteFilmedFallback?: boolean
      /** The shot list's speech (`steps.shotList.<style>.speech`): its steps schemas take the key. */
      shotListSpeech?: boolean
      /** The Face chip on a trend's person slot (`defaults.face`, `chips` with "face"): its trend schemas take the key. */
      roleFace?: boolean
      /** The Precise setting's face grow (`faceMasking.growPct`): its Precise schema takes the key. */
      faceGrow?: boolean
      /** The Precise setting's fill "solid" (`faceMasking.fill`): its Precise schema takes the value. */
      preciseFillSolid?: boolean
      /** The Precise setting's blur above 5 % (`faceMasking.blurStrengthPct` up to 20): its Precise schema takes it. */
      preciseBlurStrength20?: boolean
      /** The Precise setting's mask step's model (`faceMasking.maskModel`): its Precise schema takes the key. */
      preciseMaskModel?: boolean
      /** The Precise setting's mask model chosen by person roles (`faceMasking.maskModelAutoMinRoles`): its Precise schema takes the key. */
      preciseMaskModelAuto?: boolean
      /** The Precise setting's wide head cover (`faceMasking.headCover`): its Precise schema takes the key and its Mask Composite draws it. */
      preciseHeadCover?: boolean
    }
  } & Record<string, unknown>
  updatedAt: string
}

/**
 * One reason a trend cannot be published (`409 publish_blocked`). Among the
 * codes: `preview_clip_missing` / `preview_clip_out_of_date` (the 4 s
 * preview's input clip is not stored, or not cut from this draft's source
 * and window; the server remakes it on save and on publish).
 */
export interface TrendPublishBlocker {
  code: string
  env?: string
  need?: string
  example?: number
  slots?: string[]
  message?: string
  /** `face_mask_out_of_date` / `preview_clip_out_of_date`: why. */
  why?: AdminTrendFaceMaskOutOfDate["why"] | AdminTrendPreviewClipOutOfDate
  /** `prompt_parts_invalid`: what the engine finds wrong with the engine prompt changes (`mode: "preview"` = the 4 s preview's only). */
  problems?: Array<{ part?: string; code: string; message: string; mode?: "full" | "preview" }>
}

/** `POST /v1/admin/trends/:id/publish` refused: every reason, to list on the screen. */
export class TrendPublishBlockedError extends Error {
  readonly code = "publish_blocked"
  constructor(
    message: string,
    readonly reasons: TrendPublishBlocker[],
  ) {
    super(message)
    this.name = "TrendPublishBlockedError"
  }
}

// ---- Admin: Video Remake (EE; /v1/admin/video-remake, backend/src/ee/routes/admin-nodaro-motion.ts) ----

/** Video Remake's face masking per engine, keyed by public id; an engine left out masks nothing. */
export type NodaroMotionMasking = Partial<Record<NodaroMotionEngine, AdminTrendFaceMasking>>

export interface NodaroMotionMaskingView {
  /** null = never saved: no engine masks a direct run. */
  masking: NodaroMotionMasking | null
  updatedAt: string | null
  /** The engines, by public id and name, with the internal engine each runs on. */
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
}

const ADMIN_NODARO_MOTION_MASKING = "/v1/admin/video-remake/masking"

export async function fetchNodaroMotionMasking(): Promise<NodaroMotionMaskingView> {
  return (await apiRequest<{ data: NodaroMotionMaskingView }>(ADMIN_NODARO_MOTION_MASKING, "apiErr.loadNodaroMotion")).data
}

export async function saveNodaroMotionMasking(masking: NodaroMotionMasking): Promise<NodaroMotionMaskingView> {
  return (
    await apiRequest<{ data: NodaroMotionMaskingView }>(ADMIN_NODARO_MOTION_MASKING, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { masking },
    })
  ).data
}

// ---- Admin: Video Remake preparation steps (EE; mirrors backend/src/lib/cast-swap-steps.ts, no texts) ----

export const SHEET_KINDS = ["person", "pet", "product", "location"] as const
export type SheetKind = (typeof SHEET_KINDS)[number]
/** What a role's photos cover, from the labels. */
export const SHEET_CONDITIONS = ["head-body", "body-only", "head-only", "unclear"] as const
export type SheetCondition = (typeof SHEET_CONDITIONS)[number]
/** The layouts per kind, in the design's numbering (index 0 = layout 1), then "none" (raw photos). */
export const SHEET_LAYOUTS = {
  person: ["collage", "head-body", "head-body-cut", "head-3q-body-cut", "head-3q-front-back-cut", "none"],
  pet: ["collage", "head-body", "head-body-side", "head-3q-body", "head-3q-side-back", "none"],
  product: ["collage", "front-3q", "turnaround", "none"],
  location: ["collage", "wide-detail", "none"],
} as const
export type SheetLayout<K extends SheetKind = SheetKind> = (typeof SHEET_LAYOUTS)[K][number]
/** What an LLM step may be shown. */
export const LLM_INPUTS = ["clip", "rolePhotos", "references", "extraPrompt"] as const
export type LlmInput = (typeof LLM_INPUTS)[number]
/** The steps a run may go on without (`skippedSteps[].step`). */
export const SKIPPABLE_STEPS = ["face-mesh", "photo-labels", "head-crop", "reference-sheet", "engine-prompt", "scene-description", "clip-body", "style-refs", "worn-items"] as const
export type SkippableStep = (typeof SKIPPABLE_STEPS)[number]
export const SKIP_REASONS = ["failed", "timed_out", "frame_count_mismatch", "invalid_output", "too_long", "unavailable", "no_face", "no_frame"] as const
export type SkipReason = (typeof SKIP_REASONS)[number]
/** One step a run went on without; `role` is its index in the run's roles. */
export interface SkippedStep {
  step: SkippableStep
  reason: SkipReason
  role?: number
}

export interface LlmStepSetting {
  model: string
  /** The system prompt; absent = the engine's default. */
  instructions?: string
  inputs: LlmInput[]
  /** The longest text it may write (200–20,000; the run caps it further). */
  maxChars: number
}
export type TextStepSetting = { mode: "template" } | { mode: "llm"; llm: LlmStepSetting }
export type SheetRules = { [K in SheetKind]: Record<SheetCondition, SheetLayout<K>> }
/** The longest image prompt "Body from the clip" may be given. */
export const CLIP_BODY_PROMPT_MAX = 4000
/** The placeholders its image prompt may name (the engine fills them per role); no other `{word}`. */
export const CLIP_BODY_PLACEHOLDERS = ["subject", "body", "hair"] as const
/**
 * "Body from the clip": a person role whose Outfit is new and whose Body or
 * Hair is from the clip gets its reference redrawn from a frame of the clip.
 * Left out = ON with the engine's default prompt; `prompt` replaces it.
 */
export interface ClipBodySetting {
  mode: "on" | "off"
  prompt?: string
}
/** What a shot list says of the speech heard: nothing, who speaks and when, or that and the words (decided 2026-11-18). */
export type ShotListSpeech = "off" | "who" | "words"
/** What the speech rule says of the other mouths: "spoken" (the default, never stored), "all" or "none" (decided 2026-11-18). */
export type ShotListSpeechMouth = "spoken" | "all" | "none"
/** The shot list's step for one style: on or off, its LLM (left out: the engine's default), its speech (left out: "off"). */
export interface ShotListStyleSetting {
  mode: "on" | "off"
  llm?: LlmStepSetting
  speech?: ShotListSpeech
  /** Read only while `speech` is "who" or "words"; left out: "spoken". */
  speechMouth?: ShotListSpeechMouth
}
/** The styles a shot list is set per ("flex" is the person's name for the "motion" style). */
export type ShotListStyle = "precise" | "flex"
/**
 * The shot list (the scene description written shot by shot), per style. Left
 * out = Precise off, Flex on, with the engine's defaults; Flex cannot be
 * turned off (`shot_list_flex_always_on`).
 */
export type ShotListSetting = Partial<Record<ShotListStyle, ShotListStyleSetting>>
/** What a role sends once its picture is styled: the styled picture and the original beside it, or the styled one only. */
export const STYLE_REFS_SENDS = ["styled-and-original", "styled"] as const
export type StyleRefsSend = (typeof STYLE_REFS_SENDS)[number]
/** What a role sends when `send` is left out. */
export const STYLE_REFS_DEFAULT_SEND: StyleRefsSend = "styled-and-original"
/** The longest image instruction "Style the role pictures" may be given. */
export const STYLE_REFS_PROMPT_MAX = 4000
/**
 * "Style the role pictures": for a run that chose an art style (Flex only),
 * each role's reference picture is first redrawn in that style. Left out =
 * OFF; `send` left out = "styled-and-original"; `prompt` replaces the
 * engine's image instruction.
 */
export interface StyleRefsSetting {
  mode: "on" | "off"
  send?: StyleRefsSend
  prompt?: string
}
/** A trend's, or one engine's, preparation steps. Absent (or `{}`) = today's run. */
export interface CastSwapSteps {
  sheets?: { labeller?: LlmStepSetting; rules: SheetRules }
  enginePrompt?: TextStepSetting
  sceneDescription?: TextStepSetting
  clipBody?: ClipBodySetting
  shotList?: ShotListSetting
  styleRefs?: StyleRefsSetting
}

export interface PhotoLabel {
  index: number
  subject: "person" | "animal" | "product" | "place" | "other"
  framing: "head" | "body"
  angle: "front" | "three-quarter" | "side" | "back"
  quality: "ok" | "low"
}
/** What "Body from the clip" recorded for one role. */
export interface ClipBodyOutput {
  /** The frame of the clip picked for the role (a picture). */
  frameUrl?: string
  /** Where that frame is in the clip (seconds). */
  frameSec?: number
  /** The reference sheet redrawn from the frame and the role's reference. */
  sheetUrl?: string
  /** The image prompt it was drawn with. */
  prompt?: string
}
/** What a run with steps recorded of each step (server-only on the job; read by the admin). */
export interface StepOutputs {
  v: 1
  roles: Array<{
    role: number
    kind: SheetKind
    labels?: PhotoLabel[]
    condition?: SheetCondition
    layout?: SheetLayout
    sheetUrl?: string
    kept?: boolean
    clipBody?: ClipBodyOutput
  }>
  enginePrompt?: { mode: "template" | "llm"; text?: string }
  /** `shotList`: the run made its shot list; `cuts`: the cut times (s) it was told (absent: none measured). */
  scene?: { mode: "template" | "llm"; shotList?: true; cuts?: number[] }
  /** "Style the role pictures": each role's styled picture and what it sent; the roles it went on without. */
  styleRefs?: {
    roles: Array<{ role: number; styledUrl: string; sent: StyleRefsSend }>
    skipped?: Array<{ role: number; reason: SkipReason }>
  }
  /** A style-only run: its path, and `grayscale` when its delivered video was made black and white. */
  styleOnly?: { path: NodaroMotionStyleOnlyPath; grayscale?: true }
}

/** A refusal of a steps setting: where, the code, and why. */
export interface CastSwapStepsProblem {
  path: string
  code: string
  message: string
}

/** The engine's vocabulary and defaults for the step editors (read from the engine at run time). */
export interface CastSwapStepDefaults {
  conditions: SheetCondition[]
  layouts: { [K in SheetKind]: SheetLayout<K>[] }
  todayLayout: { [K in SheetKind]: SheetLayout<K> }
  defaultRules: SheetRules
  defaults: {
    labeller: LlmStepSetting & { instructions: string }
    enginePrompt: LlmStepSetting & { instructions: string }
    sceneDescription: LlmStepSetting & { instructions: string }
    /**
     * "Body from the clip"'s default image prompt and mode (what an unset step does; an earlier engine answers no
     * mode, and runs it); absent from an engine without the step.
     */
    clipBody?: { prompt: string; mode?: "on" | "off" }
    /** The shot list's defaults per style (Precise off, Flex on); absent from an engine without the step. */
    shotList?: { [S in ShotListStyle]: { mode: "on" | "off"; llm: LlmStepSetting & { instructions: string } } }
    /** "Style the role pictures"'s defaults (Off, "styled-and-original", its image instruction); absent from an engine without the step. */
    styleRefs?: { mode?: "on" | "off"; send?: StyleRefsSend; prompt: string }
  }
  /** Each layout's prompt per kind (null: the collage and "none" have none). */
  layoutPrompts: { [K in SheetKind]: Partial<Record<SheetLayout<K>, string | null>> }
  /** Whether each step fails the run (every step here: false, skipped when it fails). */
  critical: Partial<Record<SkippableStep, boolean>>
  problems: CastSwapStepsProblem[]
}

/** Video Remake's preparation steps per engine, keyed by public id; an engine left out runs as today. */
export type NodaroMotionSteps = Partial<Record<NodaroMotionEngine, CastSwapSteps>>

export interface NodaroMotionStepsView {
  /** null = never saved: every direct run is today's. */
  steps: NodaroMotionSteps | null
  updatedAt: string | null
  /** The engines, by public id and name, with the internal engine each runs on. */
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
}

/** What the admin reads of one Cast Swap run's steps (`GET /v1/admin/jobs/:jobId/cast-swap-steps`). */
export interface JobCastSwapSteps {
  stepOutputs: StepOutputs | null
  sceneText: string | null
  skippedSteps: SkippedStep[]
  /** A style-only run's path (a Full Quality version's included, which records no steps); null for any other run. */
  styleOnly: NodaroMotionStyleOnlyPath | null
  /** It resolved to Precise with an art style, and the Precise art-style route ran it as Flex; absent otherwise. */
  preciseStyleRouted?: true
  /** The Precise art-style route kept it Precise and sent its clip in black and white; absent otherwise. */
  preciseStyleSentGray?: true
  /** What the run recorded going wrong (or nearly), worst first; absent when it recorded none. */
  faults?: CastSwapFault[]
}

/** How bad a Video Remake fault was: stopped the run, worked around, or only noted. */
export type CastSwapFaultSeverity = "blocked" | "recovered" | "warning"

/**
 * One fault a Video Remake run recorded (admin only). `kind` is an open
 * vocabulary (`blur_left`, `unblurred_refused`, `face_check_unsure`,
 * `face_check_error`, `intent_override` — whose `detail.code` names the intent).
 */
export interface CastSwapFault {
  kind: string
  severity: CastSwapFaultSeverity
  /** When it was recorded (ISO). */
  at?: string
  detail?: Record<string, unknown>
}

const ADMIN_NODARO_MOTION_STEPS = "/v1/admin/video-remake/steps"

export async function fetchNodaroMotionSteps(): Promise<NodaroMotionStepsView> {
  return (await apiRequest<{ data: NodaroMotionStepsView }>(ADMIN_NODARO_MOTION_STEPS, "apiErr.loadNodaroMotion")).data
}

/** Saves every engine's steps; refused (409 `engine_unsupported`) while an environment's engine cannot take them. */
export async function saveNodaroMotionSteps(steps: NodaroMotionSteps): Promise<NodaroMotionStepsView> {
  return (
    await apiRequest<{ data: NodaroMotionStepsView }>(ADMIN_NODARO_MOTION_STEPS, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { steps },
    })
  ).data
}

/**
 * The engine's vocabulary, default texts and layout prompts for `engine` (a
 * public or internal engine id). null when this environment's engine does
 * not take steps.
 */
export async function fetchStepDefaults(engine: NodaroMotionEngine | AdminTrendEngine): Promise<CastSwapStepDefaults | null> {
  return (
    await apiRequest<{ data: CastSwapStepDefaults | null }>(
      `${ADMIN_NODARO_MOTION_STEPS}/defaults?engine=${encodeURIComponent(engine)}`,
      "apiErr.loadNodaroMotion",
    )
  ).data
}

/** What the platform and the engine find wrong with `steps` (empty = nothing). Nothing is saved. */
export async function checkSteps(engine: NodaroMotionEngine | AdminTrendEngine, steps: CastSwapSteps): Promise<CastSwapStepsProblem[]> {
  return (
    await apiRequest<{ data: { problems: CastSwapStepsProblem[] } }>(`${ADMIN_NODARO_MOTION_STEPS}/check`, "apiErr.loadNodaroMotion", {
      method: "POST",
      body: { engine, steps },
    })
  ).data.problems
}

/** One Cast Swap run's step outputs, stored scene text and skipped steps (admin only). */
export async function fetchJobCastSwapSteps(jobId: string): Promise<JobCastSwapSteps> {
  return (
    await apiRequest<{ data: JobCastSwapSteps }>(`/v1/admin/jobs/${encodeURIComponent(jobId)}/cast-swap-steps`, "apiErr.loadTrends")
  ).data
}

const ADMIN_TRENDS = "/v1/admin/trends"
const trendPath = (id: string) => `${ADMIN_TRENDS}/${encodeURIComponent(id)}`

export async function fetchAdminTrends(): Promise<AdminTrendListItem[]> {
  return (await apiRequest<{ data: AdminTrendListItem[] }>(ADMIN_TRENDS, "apiErr.loadTrends")).data
}

export async function createAdminTrend(input: { slug: string; name: TrendLocalizedText }): Promise<{ id: string }> {
  return (await apiRequest<{ data: { id: string } }>(ADMIN_TRENDS, "apiErr.saveTrend", { method: "POST", body: input })).data
}

/** A tag in use on any trend (or one with labels): its labels by language and how many trends carry it. */
export interface AdminTrendTag {
  tag: string
  labels: Partial<TrendLocalizedText>
  trends: number
  published: number
}

export async function fetchAdminTrendTags(): Promise<AdminTrendTag[]> {
  return (await apiRequest<{ data: AdminTrendTag[] }>(`${ADMIN_TRENDS}/tags`, "apiErr.loadTrends")).data
}

/** Save one tag's labels; none (or only empty ones) clears them, and the tag reads as itself. */
export async function saveAdminTrendTagLabels(
  tag: string,
  labels: Partial<TrendLocalizedText>,
): Promise<{ tag: string; labels: Partial<TrendLocalizedText> }> {
  return (
    await apiRequest<{ data: { tag: string; labels: Partial<TrendLocalizedText> } }>(`${ADMIN_TRENDS}/tags`, "apiErr.saveTrend", {
      method: "PUT",
      body: { tag, labels },
    })
  ).data
}

export async function fetchAdminTrend(id: string): Promise<AdminTrendDetail> {
  return (await apiRequest<{ data: AdminTrendDetail }>(trendPath(id), "apiErr.loadTrends")).data
}

export async function patchAdminTrend(
  id: string,
  patch: { slug?: string; tags?: string[]; badges?: TrendBadge[]; sortOrder?: number },
): Promise<AdminTrendRow> {
  return (await apiRequest<{ data: AdminTrendRow }>(trendPath(id), "apiErr.saveTrend", { method: "PATCH", body: patch })).data
}

/** Save the draft (its examples are kept server-side; only the example routes write them). */
export async function saveAdminTrendDraft(
  id: string,
  data: TrendDraftBody,
  revision: string,
): Promise<TrendDraftWrite> {
  return (
    await apiRequest<{ data: TrendDraftWrite }>(`${trendPath(id)}/draft`, "apiErr.saveTrend", {
      method: "PUT",
      body: { data, revision },
    })
  ).data
}

export type AdminTrendMediaKind = "source" | "reference" | "hint" | "default"

/** What `/media` stored: a source clip also has its length, size and display copy. */
export interface AdminTrendStoredMedia {
  url: string
  durationSec?: number
  width?: number
  height?: number
  display?: AdminTrendSourceDisplay
  /** The stored source clip's SHA-256 (a source only). */
  sha256?: string
}

/** Copy a URL (an upload, a library asset) into the trend's own storage: the source clip, a reference, a slot's hint or default picture. */
export async function storeAdminTrendMedia(
  id: string,
  input: { url: string; kind: AdminTrendMediaKind },
): Promise<AdminTrendStoredMedia> {
  return (
    await apiRequest<{ data: AdminTrendStoredMedia }>(
      `${trendPath(id)}/media`,
      "apiErr.saveTrend",
      { method: "POST", body: input },
    )
  ).data
}

export async function fetchAdminTrendTestRuns(id: string): Promise<AdminTrendRun[]> {
  return (await apiRequest<{ data: AdminTrendRun[] }>(`${trendPath(id)}/test-runs`, "apiErr.loadTrends")).data
}

/** Run the saved DRAFT as the admin (billed to the admin's own account). */
export async function startAdminTrendTestRun(id: string, body: TrendTestRunRequest): Promise<{ jobId: string }> {
  return (
    await apiRequest<{ data: { jobId: string } }>(`${trendPath(id)}/test-runs`, "apiErr.saveTrend", { method: "POST", body })
  ).data
}

/** Which run's prompt parts: the full clip's, or the 4 s preview's. */
export type AdminTrendPromptMode = "full" | "preview"

/** One prompt part as a run in a mode sends it; `fromFullRun`: the preview has no text of its own for it. */
export interface AdminTrendPromptPart {
  text: string
  fromFullRun: boolean
}

/** A trend's hidden prompt parts as a run in `mode` sends them (admins only). */
export interface AdminTrendPromptParts {
  mode: AdminTrendPromptMode
  prePrompt: AdminTrendPromptPart | null
  roles: Array<{ key: string; label: string; kind: TrendSlotKind; roleName: AdminTrendPromptPart }>
  references: Array<{ line: AdminTrendPromptPart }>
  trendPrompt: AdminTrendPromptPart | null
}

/**
 * "Show prompt" for one run, as a Full or 4 s preview run. `prompt`: what the
 * engine was sent, only in the mode the run ran in (`runMode`), null before
 * the engine has it. `parts`: the trend's prompt parts for `mode`, from the
 * version the run used as it is saved now (null when that version is gone).
 */
export interface AdminTrendRunPrompt {
  mode: AdminTrendPromptMode
  runMode: AdminTrendPromptMode
  prompt: string | null
  previewOffered: boolean
  parts: AdminTrendPromptParts | null
}

/** `mode` left out = the mode the run ran in. */
export async function fetchAdminTrendRunPrompt(jobId: string, mode?: AdminTrendPromptMode): Promise<AdminTrendRunPrompt> {
  const query = mode ? `?mode=${mode}` : ""
  return (
    await apiRequest<{ data: AdminTrendRunPrompt }>(
      `${ADMIN_TRENDS}/test-runs/${encodeURIComponent(jobId)}/prompt${query}`,
      "apiErr.loadTrends",
    )
  ).data
}

export async function promoteAdminTrendExample(
  id: string,
  jobId: string,
): Promise<TrendDraftWrite & { index: number; example: AdminTrendExample }> {
  return (
    await apiRequest<{ data: TrendDraftWrite & { index: number; example: AdminTrendExample } }>(
      `${trendPath(id)}/examples`,
      "apiErr.saveTrend",
      { method: "POST", body: { jobId } },
    )
  ).data
}

/** `order` lists the current 0-based example indexes in their new order. */
export async function reorderAdminTrendExamples(id: string, order: number[], revision: string): Promise<TrendDraftWrite> {
  return (
    await apiRequest<{ data: TrendDraftWrite }>(`${trendPath(id)}/examples/order`, "apiErr.saveTrend", {
      method: "PUT",
      body: { order, revision },
    })
  ).data
}

export async function removeAdminTrendExample(id: string, index: number, revision: string): Promise<TrendDraftWrite> {
  return (
    await apiRequest<{ data: TrendDraftWrite }>(
      `${trendPath(id)}/examples/${index}?revision=${encodeURIComponent(revision)}`,
      "apiErr.saveTrend",
      { method: "DELETE" },
    )
  ).data
}

/** Publish the draft at `revision`; refused with `TrendPublishBlockedError` (every reason) when it can't be. */
export async function publishAdminTrend(id: string, revision?: string): Promise<AdminTrendRow> {
  return (
    await apiRequest<{ data: AdminTrendRow }>(`${trendPath(id)}/publish`, "apiErr.saveTrend", {
      method: "POST",
      body: revision ? { revision } : {},
    })
  ).data
}

export async function unpublishAdminTrend(id: string): Promise<AdminTrendRow> {
  return (await apiRequest<{ data: AdminTrendRow }>(`${trendPath(id)}/unpublish`, "apiErr.saveTrend", { method: "POST" })).data
}

/** Put a trend away: off the catalog, kept with its versions and runs. */
export async function archiveAdminTrend(id: string): Promise<AdminTrendRow> {
  return (await apiRequest<{ data: AdminTrendRow }>(`${trendPath(id)}/archive`, "apiErr.saveTrend", { method: "POST" })).data
}

/** Bring an archived trend back, unpublished (a draft when it was never published). */
export async function restoreAdminTrend(id: string): Promise<AdminTrendRow> {
  return (await apiRequest<{ data: AdminTrendRow }>(`${trendPath(id)}/restore`, "apiErr.saveTrend", { method: "POST" })).data
}

/** Drop every kept copy of the guest catalog (ours and, when configured, the edge's): guests see it as stored now. */
export async function refreshAdminTrendCatalog(): Promise<{ refreshedAt: string }> {
  return (await apiRequest<{ data: { refreshedAt: string } }>(`${ADMIN_TRENDS}/catalog/refresh`, "apiErr.saveTrend", { method: "POST" })).data
}

/** What deleting a test run removed. */
export interface AdminTrendRunDeleteResult {
  deleted: boolean
  libraryRows: number
  filesDeleted: number
  filesKept: number
}

/** Delete an admin's test run of trend `id`, with its media. 409 `run_in_progress` while it runs. */
export async function deleteAdminTrendTestRun(id: string, jobId: string): Promise<AdminTrendRunDeleteResult> {
  return (
    await apiRequest<{ data: AdminTrendRunDeleteResult }>(
      `${trendPath(id)}/test-runs/${encodeURIComponent(jobId)}`,
      "apiErr.deleteTrendRun",
      { method: "DELETE" },
    )
  ).data
}

/**
 * Mask the saved draft's whole source clip once (billed to the admin), at `revision`. Follow the job,
 * then approve it. It returns the job and the draft's new revision (the job is recorded on the draft;
 * `recorded: false` when it could not be, and the job is still approvable); `draftMoved`: another
 * write landed meanwhile, so the screen reloads the trend. (The return type is
 * spelt out: a paid call is one whose declared return type names `jobId`, paid-run-mark-guard.)
 */
export async function startAdminTrendFaceMask(
  id: string,
  revision: string,
): Promise<{ jobId: string; version?: number; revision?: string; recorded: boolean; draftMoved: boolean }> {
  return (
    await apiRequest<{ data: { jobId: string; version?: number; revision?: string; recorded: boolean; draftMoved: boolean } }>(
      `${trendPath(id)}/face-mask`,
      "apiErr.saveTrend",
      { method: "POST", body: { revision } },
    )
  ).data
}

/** What approving or clearing the face mask returns: the draft's new revision and its face mask state. */
export interface TrendFaceMaskWrite extends TrendDraftWrite {
  faceMask?: AdminTrendFaceMask
  faceMaskState: AdminTrendFaceMaskState
}

/** Store a finished face mask job's clip on the draft at `revision`. */
export async function approveAdminTrendFaceMask(id: string, jobId: string, revision: string): Promise<TrendFaceMaskWrite> {
  return (
    await apiRequest<{ data: TrendFaceMaskWrite }>(`${trendPath(id)}/face-mask/approve`, "apiErr.saveTrend", {
      method: "POST",
      body: { jobId, revision },
    })
  ).data
}

/** Clear the draft's face mask at `revision`. */
export async function clearAdminTrendFaceMask(id: string, revision: string): Promise<TrendFaceMaskWrite> {
  return (
    await apiRequest<{ data: TrendFaceMaskWrite }>(
      `${trendPath(id)}/face-mask?revision=${encodeURIComponent(revision)}`,
      "apiErr.saveTrend",
      { method: "DELETE" },
    )
  ).data
}

/** Which stored scene description: the whole clip's, the one every run sends (a preview run cut to its 4 s window). */
export type AdminTrendSceneDescriptionWhich = "full"

/** Save a full-depth clip's stored scene description `which` on the draft at `revision` (never puts the clip out of date). */
export async function saveAdminTrendSceneDescription(
  id: string,
  which: AdminTrendSceneDescriptionWhich,
  text: string,
  revision: string,
): Promise<TrendFaceMaskWrite> {
  return (
    await apiRequest<{ data: TrendFaceMaskWrite }>(`${trendPath(id)}/face-mask/scene-description`, "apiErr.saveTrend", {
      method: "PUT",
      body: { which, text, revision },
    })
  ).data
}

/**
 * Make every person mask not made yet (billed to the admin), at `revision`: one per combination of
 * marked optional people a run can leave empty, each approved as it finishes. Move them on with
 * `advanceAdminTrendFaceMaskVariants` while any is being made.
 */
export async function startAdminTrendFaceMaskVariants(
  id: string,
  revision: string,
): Promise<{ started: number; recorded?: boolean; version?: number; revision?: string; faceMaskState?: AdminTrendFaceMaskState }> {
  return (
    await apiRequest<{ data: { started: number; recorded?: boolean; version?: number; revision?: string; faceMaskState?: AdminTrendFaceMaskState } }>(
      `${trendPath(id)}/face-mask/variants`,
      "apiErr.saveTrend",
      { method: "POST", body: { revision } },
    )
  ).data
}

/** Move each person mask being made on (its next step, or store it once done). `changed`: the draft moved. */
export async function advanceAdminTrendFaceMaskVariants(
  id: string,
  revision: string,
): Promise<{ changed: boolean; revision: string; faceMaskState: AdminTrendFaceMaskState }> {
  return (
    await apiRequest<{ data: { changed: boolean; revision: string; faceMaskState: AdminTrendFaceMaskState } }>(
      `${trendPath(id)}/face-mask/variants/advance`,
      "apiErr.saveTrend",
      { method: "POST", body: { revision } },
    )
  ).data
}

/** A face mask job as the trend screen follows it (`GET /v1/jobs/:id`, the admin's own job). */
export interface AdminTrendFaceMaskJob {
  id: string
  status: string
  progress?: number | null
  error_message?: string | null
  output_data?: {
    maskedUrl?: string | null
    reason?: string
    frames?: number
    stats?: Partial<AdminTrendFaceMaskStats>
    /**
     * The face mesh drawn on the mask (a setting with `faceMasking.faceMesh`):
     * `facesDrawn` 0 = no face got lines, so a run with this mask has none. A
     * make whose face mesh step failed fails as a whole (its `error_message`
     * says why), never storing a clip without the lines its setting promises.
     */
    faceMesh?: { frames?: number; framesWithFaces?: number; facesDrawn?: number; recipe?: string }
    /** Role outlines (a setting with `faceMasking.roleOutlines`): per outline sent, what its ring went round. */
    outlines?: Array<{ slot?: string; colour?: string; framesDrawn?: number; regionsDrawn?: number }>
    /** The regions two outlines claimed (left without a ring). */
    outlinesAmbiguous?: number
    [key: string]: unknown
  } | null
}

export async function fetchAdminTrendFaceMaskJob(jobId: string): Promise<AdminTrendFaceMaskJob> {
  return (await apiRequest<{ data: AdminTrendFaceMaskJob }>(`/v1/jobs/${encodeURIComponent(jobId)}`, "apiErr.loadTrends")).data
}

/** What an upscale is for: the source clip, or the example at `index`. */
export type AdminTrendUpscaleTarget = { target: "source" } | { target: "example"; index: number }

/** The target an upscale is asked for: the short side. 720p on a 720p clip enhances it at the same size. */
export type AdminTrendUpscaleResolution = "720p" | "1080p"

/**
 * Upscale the saved draft's source clip or one example to `resolution` (Topaz, billed to the admin), at
 * `revision`. Follow the job, then use it. It returns the job and the draft's new revision (the job is
 * recorded on the draft; `recorded: false` when it could not be, and it can still be used);
 * `draftMoved`: another write landed meanwhile, so the screen reloads the trend. (The return type is
 * spelt out: a paid call is one whose declared return type names `jobId`, paid-run-mark-guard.)
 */
export async function startAdminTrendUpscale(
  id: string,
  target: AdminTrendUpscaleTarget,
  resolution: AdminTrendUpscaleResolution,
  revision: string,
  /** One per click: a repeat of the same click is never paid for twice. */
  idempotencyKey: string,
): Promise<{ jobId: string; version?: number; revision?: string; recorded: boolean; draftMoved: boolean }> {
  return (
    await apiJson<{ data: { jobId: string; version?: number; revision?: string; recorded: boolean; draftMoved: boolean } }>(`${trendPath(id)}/upscale`, {
      label: "apiErr.saveTrend",
      body: { ...target, resolution, revision },
      idempotencyKey,
    })
  ).data
}

/**
 * What "Use it" answers: at once (202) with the draft's new revision and the
 * upscale marked `applying` (the server puts it in the draft in the
 * background; read the trend until its record is gone or carries an error),
 * or (`applied: true`) when it was in the draft already.
 */
export interface TrendUpscaleWrite extends TrendDraftWrite {
  jobId?: string
  applying?: boolean
  applied?: boolean
  target?: "source" | "example"
  index?: number
  upscaleJobs: AdminTrendPendingUpscale[]
}

/** Use a finished upscale: its video, at the target it was made at, replaces the source clip's or the example's on the draft (in the background). */
export async function applyAdminTrendUpscale(id: string, jobId: string, revision: string): Promise<TrendUpscaleWrite> {
  return (
    await apiRequest<{ data: TrendUpscaleWrite }>(`${trendPath(id)}/upscale/apply`, "apiErr.saveTrend", {
      method: "POST",
      body: { jobId, revision },
    })
  ).data
}

/** Discard an upscale in the making at `revision` (the job itself stays in the admin's library). */
export async function discardAdminTrendUpscale(id: string, jobId: string, revision: string): Promise<TrendDraftWrite & { upscaleJobs: AdminTrendPendingUpscale[] }> {
  return (
    await apiRequest<{ data: TrendDraftWrite & { upscaleJobs: AdminTrendPendingUpscale[] } }>(
      `${trendPath(id)}/upscale/${encodeURIComponent(jobId)}?revision=${encodeURIComponent(revision)}`,
      "apiErr.saveTrend",
      { method: "DELETE" },
    )
  ).data
}

/**
 * Crop the SAVED source clip to `aspect` at `position` (0–1 of the cut from
 * the left / top), keeping its quality. Answers at once (202) with the draft's
 * new revision and the crop `running`; the server puts the cropped clip in
 * the draft in the background (read the trend until the record is gone or
 * carries an error).
 */
/**
 * Upscale one of a trend's default pictures with Topaz (`topaz-image-upscale`,
 * 2x or 4x) through the platform's own image upscale (`POST /v1/edit-image`):
 * the admin's own job, billed as any upscale. Follow it with
 * `fetchAdminTrendUpscaleJob`; its `output_data.imageUrl` is the result. Sent
 * without the editor's workflow id (it belongs to no workflow).
 */
export async function startAdminTrendImageUpscale(imageUrl: string, factor: "2" | "4"): Promise<{ jobId: string }> {
  return apiJson("/v1/edit-image", {
    body: { imageUrl, provider: "topaz-image-upscale", upscaleFactor: factor },
    label: "apiErr.startImageEditing",
  })
}

/** One frame of the original, as "Take from the original" crops it: the time, and the box in pixels of the frame as shown. */
export interface AdminTrendFrameCrop {
  timeSec: number
  box: { x: number; y: number; w: number; h: number }
}

/** Crop one frame of the SAVED draft's original into a picture in trend storage; the draft is not written. */
export async function cropAdminTrendFrame(id: string, body: AdminTrendFrameCrop): Promise<{ url: string; width?: number; height?: number }> {
  return (
    await apiRequest<{ data: { url: string; width?: number; height?: number } }>(`${trendPath(id)}/frame-crop`, "apiErr.saveTrend", {
      method: "POST",
      body,
    })
  ).data
}

export async function startAdminTrendCrop(
  id: string,
  aspect: AdminTrendCropAspect,
  position: number,
  revision: string,
): Promise<TrendDraftWrite & { sourceCrop: AdminTrendPendingSourceCrop | null }> {
  return (
    await apiRequest<{ data: TrendDraftWrite & { sourceCrop: AdminTrendPendingSourceCrop | null } }>(`${trendPath(id)}/crop`, "apiErr.saveTrend", {
      method: "POST",
      body: { aspect, position, revision },
    })
  ).data
}

/** Dismiss a failed (or stale) source crop at `revision`. */
export async function dismissAdminTrendCrop(id: string, revision: string): Promise<TrendDraftWrite & { sourceCrop: null }> {
  return (
    await apiRequest<{ data: TrendDraftWrite & { sourceCrop: null } }>(
      `${trendPath(id)}/crop?revision=${encodeURIComponent(revision)}`,
      "apiErr.saveTrend",
      { method: "DELETE" },
    )
  ).data
}

/** An upscale job as the trend screen follows it (`GET /v1/jobs/:id`, the admin's own job). */
export interface AdminTrendUpscaleJob {
  id: string
  status: string
  progress?: number | null
  error_message?: string | null
  output_data?: { videoUrl?: string | null; thumbnailUrl?: string | null; [key: string]: unknown } | null
}

export async function fetchAdminTrendUpscaleJob(jobId: string): Promise<AdminTrendUpscaleJob> {
  return (await apiRequest<{ data: AdminTrendUpscaleJob }>(`/v1/jobs/${encodeURIComponent(jobId)}`, "apiErr.loadTrends")).data
}

export async function fetchTrendEngineEnvironments(): Promise<TrendEngineEnvironment[]> {
  return (await apiRequest<{ data: TrendEngineEnvironment[] }>(`${ADMIN_TRENDS}/engine-environments`, "apiErr.loadTrends")).data
}

// ---- Admin: the Cast Swap engine's prompt parts (EE; a trend's, admin-trends-prompt-parts.ts, and direct runs', admin-nodaro-motion-prompt-parts.ts) ----

export type { CastSwapPromptPartId }

/** One part of the engine's prompt, as the engine answers it. */
export interface PromptPart {
  id: CastSwapPromptPartId
  /** The engine's own text for it. */
  default: string
  /** The first 16 hex of the default's sha256: an override that names another one was made against an older default. */
  defaultHash: string
  /** The placeholders the part may use. */
  placeholders: string[]
  /** The placeholders it must keep. */
  required: string[]
  /** False: this clip preparation or style does not use the part. */
  applies: boolean
}

/** What the engine finds wrong with an override (or with the whole prompt, when `part` is absent). */
export interface PromptPartProblem {
  part?: CastSwapPromptPartId
  code: string
  message: string
  /** Admin → Video Remake's save: the engine and key (a style, or `styleOnly`) it is about. */
  engine?: NodaroMotionEngine
  style?: NodaroMotionPromptPartsKey
}

/** The engine's answer: every part, the prompt it assembles (with its length and limit) and its problems. */
export interface PromptPartsAnswer {
  /** The engine's name for the set of defaults it used (shown as it comes: an engine may name new ones). */
  set: string
  parts: PromptPart[]
  assembled: string
  length: number
  max: number
  problems: PromptPartProblem[]
}

/** Override texts per part: empty = the default, `"-"` removes the part. */
export type PromptPartTexts = Partial<Record<CastSwapPromptPartId, string>>

/** A trend's stored overrides: per part, its text and the hash of the default it replaced. */
export type AdminTrendPromptPartOverrides = Partial<Record<CastSwapPromptPartId, { text: string; defaultHash: string }>>

/** `PUT …/prompt-parts` refused (422 `prompt_parts_invalid`): nothing was saved; every problem the engine found. */
export class PromptPartsInvalidError extends Error {
  readonly code = "prompt_parts_invalid"
  constructor(
    message: string,
    readonly problems: PromptPartProblem[],
  ) {
    super(message)
    this.name = "PromptPartsInvalidError"
  }
}

/** The engine cannot show or check its prompt parts (503 `engine_unsupported`, or 502 `engine_error`: an answer off the contract). */
export function isPromptPartsEngineOutOfDate(err: unknown): boolean {
  const code = err instanceof Error ? (err as { code?: unknown }).code : undefined
  return code === "engine_unsupported" || code === "engine_error"
}

/** A trend's engine prompt: the engine's answer for the saved draft, the stored overrides and the draft's revision. */
export interface AdminTrendEnginePrompt extends PromptPartsAnswer {
  overrides: AdminTrendPromptPartOverrides
  revision: string
}

export async function fetchAdminTrendEnginePrompt(id: string): Promise<AdminTrendEnginePrompt> {
  return (await apiRequest<{ data: AdminTrendEnginePrompt }>(`${trendPath(id)}/prompt-parts`, "apiErr.loadTrends")).data
}

/** Save the trend's overrides at `revision` (empty texts = the defaults); the engine checks them first. */
export async function saveAdminTrendEnginePrompt(
  id: string,
  parts: PromptPartTexts,
  revision: string,
): Promise<TrendDraftWrite & Partial<PromptPartsAnswer> & { overrides: AdminTrendPromptPartOverrides }> {
  return (
    await apiRequest<{ data: TrendDraftWrite & Partial<PromptPartsAnswer> & { overrides: AdminTrendPromptPartOverrides } }>(
      `${trendPath(id)}/prompt-parts`,
      "apiErr.saveTrend",
      { method: "PUT", body: { parts, revision } },
    )
  ).data
}

/** How a direct run follows its clip. */
export type CastSwapStyleId = "precise" | "motion"

/**
 * One key of an engine's prompt-parts entry: a run style (`precise`, `motion`), `styleOnly` — a style-only run's
 * own parts (a direct Prism Flex run with an art style and nothing to swap, on the original clip) — or `previz`, a 3D
 * previz clip's own parts (a direct Prism run whose clip is rendered into its look instead of edited).
 */
export type NodaroMotionPromptPartsKey = CastSwapStyleId | "styleOnly" | "previz"

/** Video Remake's direct-run overrides: per engine (public id), per key, the text per part. */
export type NodaroMotionPromptParts = Partial<Record<NodaroMotionEngine, Partial<Record<NodaroMotionPromptPartsKey, PromptPartTexts>>>>

export interface NodaroMotionPromptPartsView {
  /** null = never saved: every run uses the engine's defaults. */
  promptParts: NodaroMotionPromptParts | null
  updatedAt: string | null
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
  /** The keys this environment's engine shows: the styles, `styleOnly` while it runs style-only runs, and `previz` while it takes a 3D previz clip. */
  styles: NodaroMotionPromptPartsKey[]
  /** The engines whose previz prompt can be shown and saved here; absent from an older server: Nodaro Prism alone. */
  previzEngines?: NodaroMotionEngine[]
}

const ADMIN_NODARO_MOTION_PROMPT_PARTS = "/v1/admin/video-remake/prompt-parts"

export async function fetchNodaroMotionPromptParts(): Promise<NodaroMotionPromptPartsView> {
  return (await apiRequest<{ data: NodaroMotionPromptPartsView }>(ADMIN_NODARO_MOTION_PROMPT_PARTS, "apiErr.loadNodaroMotion")).data
}

/** Save the WHOLE setting (a key left out is deleted); every engine and key with overrides is checked by the engine first. */
export async function saveNodaroMotionPromptParts(promptParts: NodaroMotionPromptParts): Promise<NodaroMotionPromptPartsView> {
  return (
    await apiRequest<{ data: NodaroMotionPromptPartsView }>(ADMIN_NODARO_MOTION_PROMPT_PARTS, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { promptParts },
    })
  ).data
}

/** The engine's parts and assembled prompt for a sample direct run of `engine` and `style`; `overrides` left out = the saved ones. */
export async function previewNodaroMotionPromptParts(input: {
  engine: NodaroMotionEngine
  style: NodaroMotionPromptPartsKey
  overrides?: PromptPartTexts
  /** The Flex wording to preview (left out: the engine's saved one). Read only for a Flex run worded Flexible. */
  promptWording?: CastSwapPromptWordingId
  /** The shot lock to preview (left out: the engine's saved one). Read only for a Precise or a Motion run. */
  shotLock?: NodaroMotionShotLockValue
}): Promise<PromptPartsAnswer> {
  return (
    await apiRequest<{ data: PromptPartsAnswer }>(`${ADMIN_NODARO_MOTION_PROMPT_PARTS}/preview`, "apiErr.loadNodaroMotion", {
      method: "POST",
      body: input,
    })
  ).data
}

// ---- Admin: Video Remake's Motion setting (/v1/admin/video-remake/motion, admin-nodaro-motion-motion.ts) ----

/** One engine's Motion setting: its masking (a face mask, or full depth) and prompt style; each left out takes its default. */
export interface NodaroMotionMotionEntry {
  /** Left out = Full depth, the scene from a description (a Flex run is always Full depth; a masking other than Full depth is ignored). Never Keep people. */
  masking?: AdminTrendFaceMasking
  /** Left out = "flexible". */
  promptStyle?: CastSwapPromptStyleId
}

export type NodaroMotionMotion = Partial<Record<NodaroMotionEngine, NodaroMotionMotionEntry>>

export interface NodaroMotionMotionView {
  /** null = never saved: every engine runs Flex as Full depth, the scene from a description, with the Flexible prompt. */
  motion: NodaroMotionMotion | null
  updatedAt: string | null
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
  promptStyles: CastSwapPromptStyleId[]
  /** What this environment's Cast Swap engine declares of what the setting uses (each absent = an engine from before it). */
  supports?: NodaroMotionEngineSupports
}

/** This environment's Cast Swap engine, as far as the Motion setting needs it. */
export interface NodaroMotionEngineSupports {
  styles?: Array<"precise" | "motion">
  sourceModes?: AdminTrendFaceMaskingSource[]
  promptStyles?: CastSwapPromptStyleId[]
  fullDepthScenes?: AdminTrendFullDepthScene[]
}

const ADMIN_NODARO_MOTION_MOTION = "/v1/admin/video-remake/motion"

export async function fetchNodaroMotionMotion(): Promise<NodaroMotionMotionView> {
  return (await apiRequest<{ data: NodaroMotionMotionView }>(ADMIN_NODARO_MOTION_MOTION, "apiErr.loadNodaroMotion")).data
}

/** Save the whole setting. */
export async function saveNodaroMotionMotion(motion: NodaroMotionMotion): Promise<NodaroMotionMotionView> {
  return (
    await apiRequest<{ data: NodaroMotionMotionView }>(ADMIN_NODARO_MOTION_MOTION, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { motion },
    })
  ).data
}

// ---- Admin: Video Remake's Style choice for direct runs (/v1/admin/video-remake/style, admin-nodaro-motion-style.ts) ----

/** Who decides a direct run's style on an engine: people (the default), or Precise in Video Remake (`"precise"`) / always Flex (`"flex"`). */
export type NodaroMotionStyleChoice = "user" | "precise" | "flex"

type VideoRemakeDefaultResolution = "480p" | "720p" | "1080p" | "4k"

export type VideoRemakeDefaults = Partial<Record<NodaroMotionEngine, {
  style?: "precise" | "motion"
  quality?: "economy" | "full"
  resolution?: VideoRemakeDefaultResolution
}>>

export interface VideoRemakeFormStart {
  engine: NodaroMotionEngine
  style: "precise" | "motion"
}

export interface VideoRemakeDefaultsView {
  formStart?: VideoRemakeFormStart
  apiStart?: VideoRemakeFormStart
  mcpStart?: VideoRemakeFormStart
  defaults: VideoRemakeDefaults
  engines: { id: NodaroMotionEngine; name: string }[]
  /** The styles accepted by the running engine package. */
  styles: Partial<Record<NodaroMotionEngine, ("precise" | "motion")[]>>
  resolutions: Partial<Record<NodaroMotionEngine, VideoRemakeDefaultResolution[]>>
  quality: Partial<Record<NodaroMotionEngine, VideoRemakeDefaultResolution[]>>
}

export async function fetchVideoRemakeDefaults(): Promise<VideoRemakeDefaultsView> {
  return (await apiRequest<{ data: VideoRemakeDefaultsView }>("/v1/admin/video-remake/defaults", "apiErr.loadNodaroMotion")).data
}

export async function saveVideoRemakeFormStart(formStart: VideoRemakeFormStart, surface: "browser" | "mcp" | "api"): Promise<VideoRemakeFormStart> {
  return (await apiRequest<{ data: { formStart: VideoRemakeFormStart } }>("/v1/admin/video-remake/form-start", "apiErr.saveNodaroMotion", {
    method: "PUT",
    body: { formStart, ...(surface === "browser" ? {} : { surface }) },
  })).data.formStart
}

export async function saveVideoRemakeDefaults(defaults: VideoRemakeDefaults): Promise<VideoRemakeDefaultsView> {
  return (await apiRequest<{ data: VideoRemakeDefaultsView }>("/v1/admin/video-remake/defaults", "apiErr.saveNodaroMotion", {
    method: "PUT",
    body: { defaults },
  })).data
}

/** The Style choice per engine, keyed by public id; an engine left out (or "user") lets people choose. */
export type NodaroMotionStyle = Partial<Record<NodaroMotionEngine, NodaroMotionStyleChoice>>

export interface NodaroMotionStyleView {
  /** null = never saved: people choose on every engine. Only the forced engines are listed. */
  style: NodaroMotionStyle | null
  updatedAt: string | null
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
  /** Whether this environment's Cast Swap engine enforces the setting (`castSwap.styleChoice`). */
  supported: boolean
}

const ADMIN_NODARO_MOTION_STYLE = "/v1/admin/video-remake/style"

export async function fetchNodaroMotionStyle(): Promise<NodaroMotionStyleView> {
  return (await apiRequest<{ data: NodaroMotionStyleView }>(ADMIN_NODARO_MOTION_STYLE, "apiErr.loadNodaroMotion")).data
}

/** Saves every engine's choice; a forced one is refused (409 `engine_unsupported`) while an environment's engine cannot enforce it. */
export async function saveNodaroMotionStyle(style: NodaroMotionStyle): Promise<NodaroMotionStyleView> {
  return (
    await apiRequest<{ data: NodaroMotionStyleView }>(ADMIN_NODARO_MOTION_STYLE, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { style },
    })
  ).data
}

// ---- Admin: Video Remake's Flex prompt wording for direct runs (/v1/admin/video-remake/prompt-wording, admin-nodaro-motion-prompt-wording.ts) ----

/** The Flex prompt wording per engine, keyed by public id; an engine left out (or "current") is on today's wording. */
export type NodaroMotionPromptWording = Partial<Record<NodaroMotionEngine, CastSwapPromptWordingId>>

export interface NodaroMotionPromptWordingView {
  /** null = never saved: every engine on the current wording. Only the engines on "new" are listed. */
  promptWording: NodaroMotionPromptWording | null
  updatedAt: string | null
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
  /** Whether this environment's Cast Swap engine words a Flex prompt the new way (`castSwap.promptWordings`). */
  supported: boolean
}

const ADMIN_NODARO_MOTION_PROMPT_WORDING = "/v1/admin/video-remake/prompt-wording"

export async function fetchNodaroMotionPromptWording(): Promise<NodaroMotionPromptWordingView> {
  return (await apiRequest<{ data: NodaroMotionPromptWordingView }>(ADMIN_NODARO_MOTION_PROMPT_WORDING, "apiErr.loadNodaroMotion")).data
}

/** Saves every engine's wording; "new" is refused (409 `engine_unsupported`) while an environment's engine cannot word it. */
export async function saveNodaroMotionPromptWording(promptWording: NodaroMotionPromptWording): Promise<NodaroMotionPromptWordingView> {
  return (
    await apiRequest<{ data: NodaroMotionPromptWordingView }>(ADMIN_NODARO_MOTION_PROMPT_WORDING, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { promptWording },
    })
  ).data
}

// ---- Admin: Video Remake's shot lock for direct runs (/v1/admin/video-remake/shot-lock, admin-nodaro-motion-shot-lock.ts) ----

/** One switch of the shot lock: whether a run's prompt carries the line that keeps the shot order. */
export type NodaroMotionShotLockValue = "off" | "on"

/**
 * One engine's shot lock by run type: a run with no art style (`ordinary`), an art style with roles
 * (`styleWithRoles`), an art style alone (`styleAlone`), and the art styles whose own value wins over them (`styles`:
 * a style's id, or "custom" for a custom style). A switch left out is off.
 */
export interface NodaroMotionShotLockByRunType {
  ordinary?: NodaroMotionShotLockValue
  styleWithRoles?: NodaroMotionShotLockValue
  styleAlone?: NodaroMotionShotLockValue
  styles?: Record<string, NodaroMotionShotLockValue>
}

/** One engine's entry: by run type, or the value of before run types ("on" = `ordinary` and `styleWithRoles`). */
export type NodaroMotionShotLockEntry = NodaroMotionShotLockValue | NodaroMotionShotLockByRunType

/** The shot lock per engine, keyed by public id; an engine left out (or "off") writes no such line. */
export type NodaroMotionShotLock = Partial<Record<NodaroMotionEngine, NodaroMotionShotLockEntry>>

/** What a draft of the shot lock changes for the engine prompt's previews, per engine: the run types a preview shows. */
export type NodaroMotionShotLockUnsaved = Partial<Record<NodaroMotionEngine, { ordinary?: NodaroMotionShotLockValue; styleAlone?: NodaroMotionShotLockValue }>>

export interface NodaroMotionShotLockView {
  /** null = never saved: off for every engine. Only the engines that turn something on are listed, each as it is stored. */
  shotLock: NodaroMotionShotLock | null
  updatedAt: string | null
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
  /** Whether this environment's Cast Swap engine writes the shot lock's line. */
  supported: boolean
  /** The entry by run type: whether one may be saved (some environment's engine reads it), and the environments whose engine does not read one. */
  runTypes?: { offered: boolean; missingIn: string[] }
}

const ADMIN_NODARO_MOTION_SHOT_LOCK = "/v1/admin/video-remake/shot-lock"

export async function fetchNodaroMotionShotLock(): Promise<NodaroMotionShotLockView> {
  return (await apiRequest<{ data: NodaroMotionShotLockView }>(ADMIN_NODARO_MOTION_SHOT_LOCK, "apiErr.loadNodaroMotion")).data
}

/** Saves every engine's shot lock; "on" is refused (409 `engine_unsupported`) while no environment's engine writes the line, an entry by run type while none reads one. */
export async function saveNodaroMotionShotLock(shotLock: NodaroMotionShotLock): Promise<NodaroMotionShotLockView> {
  return (
    await apiRequest<{ data: NodaroMotionShotLockView }>(ADMIN_NODARO_MOTION_SHOT_LOCK, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { shotLock },
    })
  ).data
}

// ---- Admin: Video Remake's Offer Flash (/v1/admin/video-remake/flash-offer, admin-nodaro-motion-flash-offer.ts) ----

/** One engine's Offer Flash: whether every user may pick its Flash choice (Nodaro Prism Flash, Nodaro Pulse Flash). */
export type NodaroMotionFlashOfferValue = "off" | "on"

/** Offer Flash per engine, keyed by public id; an engine left out (or "off") offers no Flash choice. */
export type NodaroMotionFlashOffer = Partial<Record<NodaroMotionEngine, NodaroMotionFlashOfferValue>>

export interface NodaroMotionFlashOfferView {
  /** null = never saved: off for every engine. Only the engines that are on are listed. */
  flashOffer: NodaroMotionFlashOffer | null
  updatedAt: string | null
  /** Each engine, with the name of its Flash choice ("Nodaro Prism Flash", "Nodaro Pulse Flash"). */
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine; flashName: string }>
  /** Whether this environment's Cast Swap engine runs the Flash choices. */
  supported: boolean
  /** Every environment whose engine reads the setting: where "on" offers Flash to every user. */
  environments: string[]
}

const ADMIN_NODARO_MOTION_FLASH_OFFER = "/v1/admin/video-remake/flash-offer"

export async function fetchNodaroMotionFlashOffer(): Promise<NodaroMotionFlashOfferView> {
  return (await apiRequest<{ data: NodaroMotionFlashOfferView }>(ADMIN_NODARO_MOTION_FLASH_OFFER, "apiErr.loadNodaroMotion")).data
}

/** Saves every engine's Offer Flash; "on" is refused (409 `engine_unsupported`) while no environment's engine runs the Flash choices. */
export async function saveNodaroMotionFlashOffer(flashOffer: NodaroMotionFlashOffer): Promise<NodaroMotionFlashOfferView> {
  return (
    await apiRequest<{ data: NodaroMotionFlashOfferView }>(ADMIN_NODARO_MOTION_FLASH_OFFER, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { flashOffer },
    })
  ).data
}

// ---- Admin: where Video Remake offers its listed engines and choices (/v1/admin/video-remake/offer) ----

/**
 * The `video_remake_offer` setting: for each LISTED engine or choice id (Nodaro
 * Wave, Nodaro Wave Prime), the environments that offer it. An id left out is
 * offered nowhere; an environment offers it only where its engine package
 * also runs it. Not one of the stored settings sets' sections.
 */
export type VideoRemakeOffer = Partial<Record<string, { environments: string[] }>>

export interface VideoRemakeOfferView {
  offer: VideoRemakeOffer
  /** The listed ids, in order. */
  ids: Array<{ id: string; name: string; type: "engine" | "choice" }>
  /** Each environment, and whether its engine package runs each engine and choice id (every one, not only the listed). */
  environments: Array<{ id: string; runs: Record<string, boolean> }>
}

const ADMIN_VIDEO_REMAKE_OFFER = "/v1/admin/video-remake/offer"

export async function fetchVideoRemakeOffer(): Promise<VideoRemakeOfferView> {
  return (await apiRequest<{ data: VideoRemakeOfferView }>(ADMIN_VIDEO_REMAKE_OFFER, "apiErr.loadNodaroMotion")).data
}

/** Saves the whole setting (it replaces the row). */
export async function saveVideoRemakeOffer(offer: VideoRemakeOffer): Promise<VideoRemakeOfferView> {
  return (
    await apiRequest<{ data: VideoRemakeOfferView }>(ADMIN_VIDEO_REMAKE_OFFER, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { offer },
    })
  ).data
}

/** What Nodaro Tools shows, per environment: the ids. */
export type VideoRemakeToolsShown = Record<string, string[]>

export interface VideoRemakeToolsShownView {
  /** Every engine and choice, in order. */
  ids: Array<{ id: string; name: string; type: "engine" | "choice" }>
  /** Each environment: the ids Tools shows there, and whether each id is offered there. */
  environments: Array<{ id: string; shown: string[]; offered: Record<string, boolean> }>
}

const ADMIN_VIDEO_REMAKE_TOOLS_SHOWN = "/v1/admin/video-remake/tools-shown"

export async function fetchVideoRemakeToolsShown(): Promise<VideoRemakeToolsShownView> {
  return (await apiRequest<{ data: VideoRemakeToolsShownView }>(ADMIN_VIDEO_REMAKE_TOOLS_SHOWN, "apiErr.loadNodaroMotion")).data
}

/** Saves the whole setting (it replaces the row). Never changes what the API or the MCP tools offer. */
export async function saveVideoRemakeToolsShown(shown: VideoRemakeToolsShown): Promise<VideoRemakeToolsShownView> {
  return (
    await apiRequest<{ data: VideoRemakeToolsShownView }>(ADMIN_VIDEO_REMAKE_TOOLS_SHOWN, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { shown },
    })
  ).data
}

// ---- Admin: Video Remake's 3D previz clips (/v1/admin/video-remake/previz, admin-nodaro-motion-previz.ts) ----

/** The saved setting. `enabled` left out: the deployment's default. */
export interface NodaroMotionPreviz {
  enabled?: boolean
}

export interface NodaroMotionPrevizView {
  /** null = never saved. Only what an admin set is listed. */
  previz: NodaroMotionPreviz | null
  /** Whether this deployment accepts a 3D previz clip: the saved choice, else `enabledByDefault`. */
  enabled: boolean
  /** What this deployment answers while no choice is saved (off on a white-label deployment). */
  enabledByDefault: boolean
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine takes a 3D previz clip. */
  supported: boolean
}

const ADMIN_NODARO_MOTION_PREVIZ = "/v1/admin/video-remake/previz"

export async function fetchNodaroMotionPreviz(): Promise<NodaroMotionPrevizView> {
  return (await apiRequest<{ data: NodaroMotionPrevizView }>(ADMIN_NODARO_MOTION_PREVIZ, "apiErr.loadNodaroMotion")).data
}

/** Saves the whole setting, whatever the engines (one that takes no 3D previz clip never reads it). */
export async function saveNodaroMotionPreviz(previz: NodaroMotionPreviz): Promise<NodaroMotionPrevizView> {
  return (
    await apiRequest<{ data: NodaroMotionPrevizView }>(ADMIN_NODARO_MOTION_PREVIZ, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { previz },
    })
  ).data
}

// ---- Admin: Video Remake's face grow (/v1/admin/video-remake/face-grow, admin-nodaro-motion-face-grow.ts) ----

/** The saved setting: per engine, the face grow (whole % of each face's height, 1–40); an engine left out does not grow. */
export type NodaroMotionFaceGrow = Partial<Record<NodaroMotionEngine, number>>

export interface NodaroMotionFaceGrowView {
  /** null = never saved: no engine grows. */
  faceGrow: NodaroMotionFaceGrow | null
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine grows a face mask. */
  supported: boolean
}

const ADMIN_NODARO_MOTION_FACE_GROW = "/v1/admin/video-remake/face-grow"

export async function fetchNodaroMotionFaceGrow(): Promise<NodaroMotionFaceGrowView> {
  return (await apiRequest<{ data: NodaroMotionFaceGrowView }>(ADMIN_NODARO_MOTION_FACE_GROW, "apiErr.loadNodaroMotion")).data
}

/** Saves the whole setting; a grow is refused while an environment's engine or platform cannot apply it. */
export async function saveNodaroMotionFaceGrow(faceGrow: NodaroMotionFaceGrow): Promise<NodaroMotionFaceGrowView> {
  return (
    await apiRequest<{ data: NodaroMotionFaceGrowView }>(ADMIN_NODARO_MOTION_FACE_GROW, "apiErr.saveNodaroMotion", { method: "PUT", body: { faceGrow } })
  ).data
}

// ---- Admin: Video Remake's shot-list frame rate (/v1/admin/video-remake/shot-list-fps, admin-nodaro-motion-shot-list-fps.ts) ----

/** The saved setting. `fps` left out: the engine's own default (the recommended rate). */
export interface NodaroMotionShotListFps {
  fps?: number
}

export interface NodaroMotionShotListFpsView {
  /** null = never saved. Only what an admin set is listed. */
  shotListFps: NodaroMotionShotListFps | null
  /** The rate in effect, frames a second: the saved choice, else `defaultFps`. */
  fps: number
  /** What the engine applies while no choice is saved: the recommended rate. */
  defaultFps: number
  /** The rates an admin may choose. */
  options: number[]
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine reads its shot list's clip at a frame rate. */
  supported: boolean
  /** Whether this deployment can serve a call that carries a frame rate; false: clips are read at 1 whatever is saved. */
  rateCarried: boolean
}

const ADMIN_NODARO_MOTION_SHOT_LIST_FPS = "/v1/admin/video-remake/shot-list-fps"

export async function fetchNodaroMotionShotListFps(): Promise<NodaroMotionShotListFpsView> {
  return (await apiRequest<{ data: NodaroMotionShotListFpsView }>(ADMIN_NODARO_MOTION_SHOT_LIST_FPS, "apiErr.loadNodaroMotion")).data
}

/** Saves the whole setting, whatever the engines (one that reads no frame rate never reads it). */
export async function saveNodaroMotionShotListFps(shotListFps: NodaroMotionShotListFps): Promise<NodaroMotionShotListFpsView> {
  return (
    await apiRequest<{ data: NodaroMotionShotListFpsView }>(ADMIN_NODARO_MOTION_SHOT_LIST_FPS, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { shotListFps },
    })
  ).data
}

// ---- Admin: Video Remake's style-only setting (/v1/admin/video-remake/style-only, admin-nodaro-motion-style-only.ts) ----

/** What a style-only run sends: the original clip restyled, with no depth (the default), or the depth path of any art-style Flex run. */
export type NodaroMotionStyleOnlyPath = "original" | "flex"

/** One engine's style-only setting; each key left out takes its default ("original", the template). Never null. */
export interface NodaroMotionStyleOnlyEntry {
  path?: NodaroMotionStyleOnlyPath
  /** The style-only run's own engine prompt step; left out = the template. */
  enginePrompt?: TextStepSetting
}

/** The style-only setting per engine, keyed by public id; only what differs from the defaults is listed. */
export type NodaroMotionStyleOnly = Partial<Record<NodaroMotionEngine, NodaroMotionStyleOnlyEntry>>

export interface NodaroMotionStyleOnlyView {
  /** null = never saved: every engine on the defaults. */
  styleOnly: NodaroMotionStyleOnly | null
  updatedAt: string | null
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
  /** Whether this environment's Cast Swap engine runs style-only runs (`castSwap.styleOnly`). */
  supported: boolean
}

const ADMIN_NODARO_MOTION_STYLE_ONLY = "/v1/admin/video-remake/style-only"

export async function fetchNodaroMotionStyleOnly(): Promise<NodaroMotionStyleOnlyView> {
  return (await apiRequest<{ data: NodaroMotionStyleOnlyView }>(ADMIN_NODARO_MOTION_STYLE_ONLY, "apiErr.loadNodaroMotion")).data
}

/**
 * Saves the whole setting. A change is refused (409 `engine_unsupported`) while no environment's engine runs
 * style-only runs; a Pulse entry is refused (400 `style_only_engine`): Pulse takes no art style.
 */
export async function saveNodaroMotionStyleOnly(styleOnly: NodaroMotionStyleOnly): Promise<NodaroMotionStyleOnlyView> {
  return (
    await apiRequest<{ data: NodaroMotionStyleOnlyView }>(ADMIN_NODARO_MOTION_STYLE_ONLY, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { styleOnly },
    })
  ).data
}

// ---- Admin: Video Remake's Precise art-style setting (/v1/admin/video-remake/precise-art-style, admin-nodaro-motion-precise-art-style.ts) ----

/** How a Precise run with an art style opens its prompt: "restyle {video:1} as follows:" (the default) or the edit opener of before. */
export type NodaroMotionPreciseOpener = "edit" | "restyle"

/** One engine's Precise art-style setting; a key left out takes its default ("restyle"; no picture styled). Never null. */
export interface NodaroMotionPreciseArtStyleEntry {
  opener?: NodaroMotionPreciseOpener
  /** These runs' own "Style the role pictures" (Off by default); never the preparation steps' switch, which is Flex's. */
  styleRefs?: StyleRefsSetting
}

/** The Precise art-style setting per engine, keyed by public id; only what differs from the default is listed. */
export type NodaroMotionPreciseArtStyle = Partial<Record<NodaroMotionEngine, NodaroMotionPreciseArtStyleEntry>>

export interface NodaroMotionPreciseArtStyleView {
  /** null = never saved: every engine on the default. */
  preciseArtStyle: NodaroMotionPreciseArtStyle | null
  updatedAt: string | null
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
  /** Whether this environment's Cast Swap engine takes an art style on a Precise run (`castSwap.preciseArtStyle`). */
  supported: boolean
}

const ADMIN_NODARO_MOTION_PRECISE_ART_STYLE = "/v1/admin/video-remake/precise-art-style"

export async function fetchNodaroMotionPreciseArtStyle(): Promise<NodaroMotionPreciseArtStyleView> {
  return (await apiRequest<{ data: NodaroMotionPreciseArtStyleView }>(ADMIN_NODARO_MOTION_PRECISE_ART_STYLE, "apiErr.loadNodaroMotion")).data
}

/**
 * Saves the whole setting. A change (Edit, or the style-refs step On) is refused (409 `engine_unsupported`) while no
 * environment's engine takes an art style on a Precise run; a Pulse entry is refused (400 `precise_art_style_engine`):
 * Pulse takes no art style; an unusable image instruction is a 400 `validation_error` with `issues`.
 */
export async function saveNodaroMotionPreciseArtStyle(preciseArtStyle: NodaroMotionPreciseArtStyle): Promise<NodaroMotionPreciseArtStyleView> {
  return (
    await apiRequest<{ data: NodaroMotionPreciseArtStyleView }>(ADMIN_NODARO_MOTION_PRECISE_ART_STYLE, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { preciseArtStyle },
    })
  ).data
}

// ---- Admin: Video Remake's no-person setting (/v1/admin/video-remake/no-person, admin-nodaro-motion-no-person.ts) ----

/** One engine's no-person setting. Absent `sourceClip` means on (the default); `false` is the only value stored. */
export interface NodaroMotionNoPersonEntry {
  sourceClip?: false
}

/** The no-person setting per engine, keyed by public id; only an engine switched off is listed. */
export type NodaroMotionNoPerson = Partial<Record<NodaroMotionEngine, NodaroMotionNoPersonEntry>>

export interface NodaroMotionNoPersonView {
  /** null = never saved: every engine on the default. */
  noPerson: NodaroMotionNoPerson | null
  updatedAt: string | null
  engines: Array<{ id: NodaroMotionEngine; name: string; internal: AdminTrendEngine }>
  /** Whether this environment's Cast Swap engine reads the setting (`castSwap.noPersonSourceClip`). */
  supported: boolean
}

const ADMIN_NODARO_MOTION_NO_PERSON = "/v1/admin/video-remake/no-person"

export async function fetchNodaroMotionNoPerson(): Promise<NodaroMotionNoPersonView> {
  return (await apiRequest<{ data: NodaroMotionNoPersonView }>(ADMIN_NODARO_MOTION_NO_PERSON, "apiErr.loadNodaroMotion")).data
}

/** Saves the whole setting. A change is refused (409 `engine_unsupported`) while no environment's engine reads it; the default always saves. */
export async function saveNodaroMotionNoPerson(noPerson: NodaroMotionNoPerson): Promise<NodaroMotionNoPersonView> {
  return (
    await apiRequest<{ data: NodaroMotionNoPersonView }>(ADMIN_NODARO_MOTION_NO_PERSON, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { noPerson },
    })
  ).data
}

// ---- Admin: Video Remake's Precise art-style route (/v1/admin/video-remake/precise-style-route, admin-nodaro-motion-precise-style-route.ts) ----

/** Whether a direct Prism Precise run with an art style runs as Flex, and the accounts that skip it. A key left out takes its default (on; nobody). */
export interface NodaroMotionPreciseStyleRoute {
  routing?: "on" | "off"
  bypassEmails?: string[]
  /** Which path a run whose art style is photographic takes: routed as Flex ("flex", absent) or kept Precise ("precise"). */
  photographicStyles?: "flex" | "precise"
  /** Which path a run takes, art style by art style: kept Precise ("precise") or Precise with its sent clip in black and white ("precise-gray"); a style left out is routed as Flex (the default, never saved). */
  styleRoutes?: Record<string, "precise" | "precise-gray">
  /** A routed run's own depth blur, 0–40 (the Motion masking's bounds); absent or 0: none. */
  routedDepthBlur?: number
  /** A routed run's shot list writer is told to describe the colours from the video; absent: on. */
  describeColours?: boolean
  /** A routed run's depth map carries the face mesh; absent: off. */
  faceMesh?: boolean
  /** What that mesh draws; absent: as the Motion masking's. */
  faceMeshParts?: "full" | "features" | "mouth" | "contours"
  /** What a routed run's mesh draws, layer by layer, in place of `faceMeshParts` (a set a parts value names is saved as it). */
  faceMeshLayers?: VideoFaceMeshLayers
  /** How the prompt words that mesh's line; absent: "motion". */
  faceMeshWording?: "motion" | "shape"
}

export interface NodaroMotionPreciseStyleRouteView {
  /** null = never saved: routing on, nobody bypassed. */
  preciseStyleRoute: NodaroMotionPreciseStyleRoute | null
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine runs such a run as Flex (`castSwap.preciseStyleRoute`). */
  supported: boolean
}

const ADMIN_NODARO_MOTION_PRECISE_STYLE_ROUTE = "/v1/admin/video-remake/precise-style-route"

export async function fetchNodaroMotionPreciseStyleRoute(): Promise<NodaroMotionPreciseStyleRouteView> {
  return (await apiRequest<{ data: NodaroMotionPreciseStyleRouteView }>(ADMIN_NODARO_MOTION_PRECISE_STYLE_ROUTE, "apiErr.loadNodaroMotion")).data
}

/** Saves the whole setting, whatever the engines. Something that is not an email, a blur outside 0–40, or a per-style route of "flex" or to a key that is not a style id, is a 400 `validation_error`. */
export async function saveNodaroMotionPreciseStyleRoute(preciseStyleRoute: NodaroMotionPreciseStyleRoute): Promise<NodaroMotionPreciseStyleRouteView> {
  return (
    await apiRequest<{ data: NodaroMotionPreciseStyleRouteView }>(ADMIN_NODARO_MOTION_PRECISE_STYLE_ROUTE, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { preciseStyleRoute },
    })
  ).data
}

// ---- Admin: Video Remake's Precise upscale (/v1/admin/video-remake/precise-upscale, admin-nodaro-motion-precise-upscale.ts) ----

/** Per output resolution, "off" or the Topaz target a direct Prism Precise run's take is upscaled to; a resolution left out takes its default. */
export interface NodaroMotionPreciseUpscale {
  "480p"?: "off" | "720p" | "1080p" | "4k"
  "720p"?: "off" | "720p" | "1080p" | "4k"
  "1080p"?: "off" | "1080p" | "4k"
  /** Nodaro Prism Flash's rows (no 1080p): what a Nodaro Prism Flash Precise run takes; a row left out takes its default. */
  flash?: { "480p"?: "off" | "720p" | "1080p" | "4k"; "720p"?: "off" | "720p" | "1080p" | "4k" }
}

export type NodaroMotionPreciseUpscaleEffective = Required<Omit<NodaroMotionPreciseUpscale, "flash">> & {
  flash: Required<NonNullable<NodaroMotionPreciseUpscale["flash"]>>
}

export interface NodaroMotionPreciseUpscaleView {
  /** The effective setting: each resolution's stored choice, else its default. */
  value: NodaroMotionPreciseUpscaleEffective
  /** What was saved; null = never saved (every default). */
  stored: NodaroMotionPreciseUpscale | null
  /** Each resolution's default. */
  defaults: NodaroMotionPreciseUpscaleEffective
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine runs the step (`castSwap.preciseUpscale`). */
  supported: boolean
  /** Whether this deployment withholds Topaz video upscale: every run is then answered "off", whatever is saved. Absent from an older server: false. */
  topazDisabled?: boolean
  /** Whether this environment's engine takes Video Remake's upscale choice: each row then turns that choice on or off at its size. Absent from an older server: false. */
  upscaleChoice?: boolean
}

const ADMIN_NODARO_MOTION_PRECISE_UPSCALE = "/v1/admin/video-remake/precise-upscale"

export async function fetchNodaroMotionPreciseUpscale(): Promise<NodaroMotionPreciseUpscaleView> {
  return (await apiRequest<{ data: NodaroMotionPreciseUpscaleView }>(ADMIN_NODARO_MOTION_PRECISE_UPSCALE, "apiErr.loadNodaroMotion")).data
}

/** Saves the whole setting, whatever the engines. A choice a resolution does not take is a 400 `validation_error`. */
export async function saveNodaroMotionPreciseUpscale(preciseUpscale: NodaroMotionPreciseUpscale): Promise<NodaroMotionPreciseUpscaleView> {
  return (
    await apiRequest<{ data: NodaroMotionPreciseUpscaleView }>(ADMIN_NODARO_MOTION_PRECISE_UPSCALE, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { preciseUpscale },
    })
  ).data
}

// ---- Admin: whether the Video Remake page shows its Advanced options (/v1/admin/video-remake/advanced, admin-nodaro-motion-advanced.ts) ----

export interface NodaroMotionAdvancedView {
  /** Whether the Video Remake page shows its Advanced chip (Prepare references and the pre-prompt); false until an admin turns it on. */
  show: boolean
  /** null = never saved (hidden). */
  updatedAt: string | null
}

const ADMIN_NODARO_MOTION_ADVANCED = "/v1/admin/video-remake/advanced"

export async function fetchNodaroMotionAdvanced(): Promise<NodaroMotionAdvancedView> {
  return (await apiRequest<{ data: NodaroMotionAdvancedView }>(ADMIN_NODARO_MOTION_ADVANCED, "apiErr.loadNodaroMotion")).data
}

/** Saves the switch, one for the whole page: a page option only (no run or quote reads it). */
export async function saveNodaroMotionAdvanced(show: boolean): Promise<NodaroMotionAdvancedView> {
  return (
    await apiRequest<{ data: NodaroMotionAdvancedView }>(ADMIN_NODARO_MOTION_ADVANCED, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { show },
    })
  ).data
}

// ---- Admin: Video Remake's custom style (/v1/admin/video-remake/custom-style, admin-nodaro-motion-custom-style.ts) ----

/** One of the engine's custom-style LLM steps: the admin's own instructions and model; a field left out is the engine's default. */
export interface NodaroMotionCustomStyleStep {
  instructions?: string
  model?: string
}

/** The saved setting. `enabled` left out: the deployment's default. A step left out: the engine's defaults. */
export interface NodaroMotionCustomStyle {
  enabled?: boolean
  /** The step that reads a run's words and decides the style's medium and tones. */
  medium?: NodaroMotionCustomStyleStep
  /** The step that puts an image's visual style into words. */
  describe?: NodaroMotionCustomStyleStep
}

export type NodaroMotionCustomStyleStepName = "medium" | "describe"

export interface NodaroMotionCustomStyleView {
  /** null = never saved. Only what an admin set is listed. */
  customStyle: NodaroMotionCustomStyle | null
  /** Whether this deployment offers a custom style: the saved choice, else `enabledByDefault`. */
  enabled: boolean
  /** What this deployment answers while no choice is saved (off on a white-label deployment). */
  enabledByDefault: boolean
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine takes a custom style. */
  supported: boolean
}

/** The engine's own answer for the custom style: each step's default, and the limits it applies (read at run time). */
export interface NodaroMotionCustomStyleDefaults {
  maxChars?: number
  noteMaxChars?: number
  mediums?: unknown
  tones?: unknown
  fallback?: unknown
  describeRateLimit?: unknown
  defaults: Record<NodaroMotionCustomStyleStepName, { model: string; instructions: string }>
}

/** A problem the engine found in a step, at its path in the PUT's body (`customStyle.medium.model`). */
export interface NodaroMotionCustomStyleProblem {
  path: string
  code: string
  message: string
}

const ADMIN_NODARO_MOTION_CUSTOM_STYLE = "/v1/admin/video-remake/custom-style"

export async function fetchNodaroMotionCustomStyle(): Promise<NodaroMotionCustomStyleView> {
  return (await apiRequest<{ data: NodaroMotionCustomStyleView }>(ADMIN_NODARO_MOTION_CUSTOM_STYLE, "apiErr.loadNodaroMotion")).data
}

/**
 * Saves the whole setting. A step this environment's engine finds wrong is a 400 `validation_error` whose `issues`
 * name each field (`validationIssuesOf`); 502 `engine_error` when the engine answered unexpectedly.
 */
export async function saveNodaroMotionCustomStyle(customStyle: NodaroMotionCustomStyle): Promise<NodaroMotionCustomStyleView> {
  return (
    await apiRequest<{ data: NodaroMotionCustomStyleView }>(ADMIN_NODARO_MOTION_CUSTOM_STYLE, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { customStyle },
    })
  ).data
}

/** The engine's defaults and limits for the custom style; null where this environment's engine has no custom style yet. */
export async function fetchNodaroMotionCustomStyleDefaults(): Promise<NodaroMotionCustomStyleDefaults | null> {
  return (await apiRequest<{ data: NodaroMotionCustomStyleDefaults | null }>(`${ADMIN_NODARO_MOTION_CUSTOM_STYLE}/defaults`, "apiErr.loadNodaroMotion")).data
}

/** What this environment's engine finds wrong with the setting's steps (empty = nothing). Nothing is saved. */
export async function checkNodaroMotionCustomStyle(customStyle: NodaroMotionCustomStyle): Promise<NodaroMotionCustomStyleProblem[]> {
  return (
    await apiRequest<{ data: { problems: NodaroMotionCustomStyleProblem[] } }>(`${ADMIN_NODARO_MOTION_CUSTOM_STYLE}/check`, "apiErr.loadNodaroMotion", {
      method: "POST",
      body: { customStyle },
    })
  ).data.problems
}

// ---- Admin: Video Remake's roles from the prompt (/v1/admin/video-remake/plan-roles, admin-nodaro-motion-plan-roles.ts) ----

/** How the engine checks a plan after it is answered: narrow checks where they apply ("targeted", the engine's default), or one more call that corrects the whole plan ("full"). */
export type NodaroMotionPlanRolesReview = "targeted" | "full"

/** The engine's planning step: the admin's own instructions, model and review mode; a field left out is the engine's default. */
export interface NodaroMotionPlanRolesStep {
  instructions?: string
  model?: string
  review?: NodaroMotionPlanRolesReview
}

/** The saved setting. `enabled` left out: the deployment's default. The step left out: the engine's defaults. */
export interface NodaroMotionPlanRoles {
  enabled?: boolean
  /** The step that says which subject of the video each of a person's reference images replaces. */
  plan?: NodaroMotionPlanRolesStep
}

export interface NodaroMotionPlanRolesView {
  /** null = never saved. Only what an admin set is listed. */
  planRoles: NodaroMotionPlanRoles | null
  /** Whether this deployment offers roles planned from the prompt: the saved choice, else `enabledByDefault`. */
  enabled: boolean
  /** What this deployment answers while no choice is saved (off on a white-label deployment). */
  enabledByDefault: boolean
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine plans roles from the prompt. */
  supported: boolean
  /** Whether a review mode may be saved: some environment's engine reads it (absent on an older server: no). */
  reviewSupported?: boolean
  /** The environments whose engine does not read a review mode yet (there it is the engine's own default). */
  reviewMissingIn?: string[]
}

/** The engine's own answer for the planning step: its default, the template of its instructions and the limits it applies (read at run time). */
export interface NodaroMotionPlanRolesDefaults {
  promptMaxChars?: number
  maxImages?: number
  maxFrames?: number
  timeoutMs?: number
  limits?: unknown
  roleKinds?: unknown
  traits?: unknown
  /** How a planned role can have been decided (`"request"`, `"inferred"`), and how sure an inferred one is (`"clear"`, `"guess"`). */
  bases?: string[]
  confidences?: string[]
  reasons?: unknown
  rateLimit?: { max?: number; timeWindow?: unknown }
  defaults: { plan: { model: string; instructions: string }; review?: string }
  /** The review modes the engine reads (absent from an engine that has none). */
  reviewModes?: string[]
  /** The default instructions with their `<max…>` placeholders, which the engine fills (an admin's own text may carry them too). */
  instructionsTemplate?: string
}

/** A problem the engine found in the step, at its path in the PUT's body (`planRoles.plan.model`). */
export interface NodaroMotionPlanRolesProblem {
  path: string
  code: string
  message: string
}

const ADMIN_NODARO_MOTION_PLAN_ROLES = "/v1/admin/video-remake/plan-roles"

export async function fetchNodaroMotionPlanRoles(): Promise<NodaroMotionPlanRolesView> {
  return (await apiRequest<{ data: NodaroMotionPlanRolesView }>(ADMIN_NODARO_MOTION_PLAN_ROLES, "apiErr.loadNodaroMotion")).data
}

/**
 * Saves the whole setting. A step this environment's engine finds wrong is a 400 `validation_error` whose `issues`
 * name each field (`validationIssuesOf`); 502 `engine_error` when the engine answered unexpectedly.
 */
export async function saveNodaroMotionPlanRoles(planRoles: NodaroMotionPlanRoles): Promise<NodaroMotionPlanRolesView> {
  return (
    await apiRequest<{ data: NodaroMotionPlanRolesView }>(ADMIN_NODARO_MOTION_PLAN_ROLES, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { planRoles },
    })
  ).data
}

/** The engine's defaults and limits for the planning step; null where this environment's engine plans no roles. */
export async function fetchNodaroMotionPlanRolesDefaults(): Promise<NodaroMotionPlanRolesDefaults | null> {
  return (await apiRequest<{ data: NodaroMotionPlanRolesDefaults | null }>(`${ADMIN_NODARO_MOTION_PLAN_ROLES}/defaults`, "apiErr.loadNodaroMotion")).data
}

/** What this environment's engine finds wrong with the setting's step (empty = nothing). Nothing is saved. */
export async function checkNodaroMotionPlanRoles(planRoles: NodaroMotionPlanRoles): Promise<NodaroMotionPlanRolesProblem[]> {
  return (
    await apiRequest<{ data: { problems: NodaroMotionPlanRolesProblem[] } }>(`${ADMIN_NODARO_MOTION_PLAN_ROLES}/check`, "apiErr.loadNodaroMotion", {
      method: "POST",
      body: { planRoles },
    })
  ).data.problems
}

// ---- Admin: Video Remake's Pulse audio for direct runs (/v1/admin/video-remake/pulse-audio, admin-nodaro-motion-pulse-audio.ts) ----

export interface NodaroMotionPulseAudioView {
  /** null = never saved: every direct Pulse run delivers the original audio. */
  pulseAudio: CastSwapPulseAudioId | null
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine takes the setting (`castSwap.pulseAudio`); without it every run is the original audio. */
  supported: boolean
}

const ADMIN_NODARO_MOTION_PULSE_AUDIO = "/v1/admin/video-remake/pulse-audio"

export async function fetchNodaroMotionPulseAudio(): Promise<NodaroMotionPulseAudioView> {
  return (await apiRequest<{ data: NodaroMotionPulseAudioView }>(ADMIN_NODARO_MOTION_PULSE_AUDIO, "apiErr.loadNodaroMotion")).data
}

export async function saveNodaroMotionPulseAudio(pulseAudio: CastSwapPulseAudioId): Promise<NodaroMotionPulseAudioView> {
  return (
    await apiRequest<{ data: NodaroMotionPulseAudioView }>(ADMIN_NODARO_MOTION_PULSE_AUDIO, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { pulseAudio },
    })
  ).data
}

// ---- Admin: Video Remake's Prism reference audio for direct runs (/v1/admin/video-remake/prism-reference-audio, admin-nodaro-motion-prism-reference-audio.ts) ----

export interface NodaroMotionPrismReferenceAudioView {
  /** Per output resolution, a resolution left out being the full audio. null = never saved: every direct Prism run sends the clip's full audio. */
  prismReferenceAudio: CastSwapPrismReferenceAudioByResolution | null
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine takes the setting in either shape; without it every run sends the full audio. */
  supported: boolean
  /** Whether it takes a mode per resolution (`castSwap.prismReferenceAudioPerResolution`); else it is sent the run's own resolution's mode. */
  perResolution?: boolean
  /** Whether it takes a mode and a pitch shift per resolution (`castSwap.prismReferenceAudioPitch`); else only today's ids. */
  pitch?: boolean
  /** The modes this environment's engine takes at some pitch shift ("full" always). */
  modes?: CastSwapPrismReferenceAudioMode[]
}

const ADMIN_NODARO_MOTION_PRISM_REFERENCE_AUDIO = "/v1/admin/video-remake/prism-reference-audio"

export async function fetchNodaroMotionPrismReferenceAudio(): Promise<NodaroMotionPrismReferenceAudioView> {
  return (
    await apiRequest<{ data: NodaroMotionPrismReferenceAudioView }>(ADMIN_NODARO_MOTION_PRISM_REFERENCE_AUDIO, "apiErr.loadNodaroMotion")
  ).data
}

export async function saveNodaroMotionPrismReferenceAudio(
  prismReferenceAudio: CastSwapPrismReferenceAudioByResolution,
): Promise<NodaroMotionPrismReferenceAudioView> {
  return (
    await apiRequest<{ data: NodaroMotionPrismReferenceAudioView }>(ADMIN_NODARO_MOTION_PRISM_REFERENCE_AUDIO, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { prismReferenceAudio },
    })
  ).data
}

// ---- Admin: Video Remake's Pulse reference audio for direct runs (/v1/admin/video-remake/pulse-reference-audio, admin-nodaro-motion-pulse-reference-audio.ts) ----

export interface NodaroMotionPulseReferenceAudioView {
  /** Only the resolutions off the default of the Pulse audio in effect. null = never saved: every direct Pulse run follows its Pulse audio. */
  pulseReferenceAudio: CastSwapPulseReferenceAudioByResolution | null
  updatedAt: string | null
  /** Whether this environment's Cast Swap engine takes the setting (`castSwap.pulseReferenceAudio`); without it every run follows its Pulse audio. */
  supported: boolean
}

const ADMIN_NODARO_MOTION_PULSE_REFERENCE_AUDIO = "/v1/admin/video-remake/pulse-reference-audio"

export async function fetchNodaroMotionPulseReferenceAudio(): Promise<NodaroMotionPulseReferenceAudioView> {
  return (
    await apiRequest<{ data: NodaroMotionPulseReferenceAudioView }>(ADMIN_NODARO_MOTION_PULSE_REFERENCE_AUDIO, "apiErr.loadNodaroMotion")
  ).data
}

export async function saveNodaroMotionPulseReferenceAudio(
  pulseReferenceAudio: CastSwapPulseReferenceAudioByResolution,
): Promise<NodaroMotionPulseReferenceAudioView> {
  return (
    await apiRequest<{ data: NodaroMotionPulseReferenceAudioView }>(ADMIN_NODARO_MOTION_PULSE_REFERENCE_AUDIO, "apiErr.saveNodaroMotion", {
      method: "PUT",
      body: { pulseReferenceAudio },
    })
  ).data
}
