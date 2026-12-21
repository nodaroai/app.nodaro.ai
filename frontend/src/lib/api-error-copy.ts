import { localeText, tx, type MessageKey } from "@/lib/i18n"
import { useLocaleStore } from "@/lib/locale-store"
import { USE_CASE_RECORDINGS_REASON_KEYS } from "@/lib/use-case-recordings-copy"
import { creditUnits, creditUnitLabel } from "@/lib/credit-units"

/**
 * The text of a failed API call, in the interface language.
 *
 * The server answers `{ error: { code, message } }` with an English
 * `message`, and every client call names its own headline ("Failed to save
 * character") as a dictionary key. English keeps exactly what it always
 * showed: the server's words, else the headline — and so does a stub locale
 * that has no text of its own for the headline. Every other language shows
 * the headline, followed by a reason — translated when the code has a fixed
 * meaning, the server's own text when it carries specifics a code cannot
 * (a validation detail such as "No file provided").
 */

/**
 * Codes whose meaning is fixed, so a translated sentence can stand in for the
 * server's English. A code the server words case by case (`validation_error`,
 * `bad_request`) stays out: its message carries the detail. The `*_failed`
 * codes carry raw internal text (a Postgres error, a stack message), which
 * the translated sentence also keeps off the screen.
 */
const REASON_KEY_BY_CODE: Readonly<Record<string, MessageKey>> = {
  unauthorized: "apiErr.reason.signIn",
  access_blocked: "apiErr.reason.accessBlocked",
  purchase_locked: "apiErr.reason.purchaseLocked",
  spending_paused: "apiErr.reason.spendingPaused",
  forbidden: "apiErr.reason.forbidden",
  // Relight & Switch's own refusals (POST /v1/switchx and its quote): a clip it cannot take, a missing input.
  VIDEO_TOO_MANY_FRAMES: "apiErr.reason.relightTooManyFrames",
  SOURCE_TOO_LARGE: "apiErr.reason.relightSourceTooLarge",
  MISSING_STYLE_INPUT: "apiErr.reason.relightMissingStyle",
  MISSING_ALPHA: "apiErr.reason.relightMissingMask",
  // Edit Video Pro: the span ends past the end of the source.
  span_exceeds_source: "apiErr.reason.spanExceedsSource",
  // The credit guard's 403 for a model an admin switched off (model_pricing.is_enabled).
  model_disabled: "apiErr.reason.modelDisabled",
  // The credit guard's door for a model this deployment does not offer — a
  // switched-off model included (lib/surface-deny.ts).
  model_not_available: "apiErr.reason.modelNotAvailable",
  collection_limit_reached: "apiErr.reason.collectionLimitReached",
  not_found: "apiErr.reason.notFound",
  internal_error: "apiErr.reason.server",
  internal: "apiErr.reason.server",
  server_error: "apiErr.reason.server",
  db_error: "apiErr.reason.server",
  storage_error: "apiErr.reason.server",
  delete_failed: "apiErr.reason.server",
  update_failed: "apiErr.reason.server",
  publish_failed: "apiErr.reason.server",
  restore_failed: "apiErr.reason.server",
  clone_failed: "apiErr.reason.server",
  snapshot_failed: "apiErr.reason.server",
  save_generated_failed: "apiErr.reason.server",
  read_failed: "apiErr.reason.server",
  redact_failed: "apiErr.reason.server",
  // DELETE /v1/admin/apps/:appId/expunge: reading, then erasing, the runs'
  // executions and jobs.
  targets_failed: "apiErr.reason.server",
  linked_redact_failed: "apiErr.reason.server",
  connect_failed: "apiErr.reason.server",
  caption_failed: "apiErr.reason.server",
  r2_upload_failed: "apiErr.reason.server",
  strategy_failed: "apiErr.reason.server",
  session_mint_failed: "apiErr.reason.server",
  credit_check_failed: "apiErr.reason.server",
  credit_reservation_failed: "apiErr.reason.server",
  credit_reservation_unavailable: "apiErr.reason.server",
  reservation_failed: "apiErr.reason.server",
  rate_limit_unavailable: "apiErr.reason.server",
  upstream_error: "apiErr.reason.external",
  proxy_error: "apiErr.reason.external",
  provider_down: "apiErr.reason.external",
  provider_error: "apiErr.reason.external",
  cloud_unreachable: "apiErr.reason.external",
  cloud_error: "apiErr.reason.external",
  cloud_stop_failed: "apiErr.reason.external",
  lookup_error: "apiErr.reason.external",
  llm_error: "apiErr.reason.ai",
  llm_failure: "apiErr.reason.ai",
  llm_empty_response: "apiErr.reason.ai",
  llm_unavailable: "apiErr.reason.ai",
  rate_limited: "apiErr.reason.tooManyRequests",
  rate_limit_exceeded: "apiErr.reason.limitReached",
  daily_limit_reached: "apiErr.reason.limitReached",
  job_blocked: "apiErr.reason.notAllowed",
  edition_required: "apiErr.reason.unavailableHere",
  not_available: "apiErr.reason.unavailableHere",
  feature_disabled: "apiErr.reason.unavailableHere",
  // POST /v1/edit-plan: an unknown mode, or one this server does not plan yet.
  mode_not_available: "apiErr.reason.editPlanModeUnavailable",
  billing_unavailable: "apiErr.reason.billingUnavailable",
  // An app run's Render final (the app runner).
  render_final_not_preview: "apiErr.reason.renderFinalNotPreview",
  render_final_already_rendered: "runContinuation.alreadyRendered",
  // A clip set's Render final whose review dropped every clip.
  use_case_nothing_kept: "runContinuation.nothingKept",
  // A use-case run's recordings that cannot run (decided 2026-10-17): refused before anything is written.
  ...USE_CASE_RECORDINGS_REASON_KEYS,
  // Its run's earlier finals could not be read (transient): try again.
  run_finals_unavailable: "apiErr.reason.server",
  conflict: "apiErr.reason.changedElsewhere",
  concurrent_modification: "apiErr.reason.changedElsewhere",
  revision_conflict: "apiErr.reason.changedElsewhere",
  workflow_conflict: "apiErr.reason.changedElsewhere",
  workflow_stale: "apiErr.reason.changedElsewhere",
  read_only: "apiErr.reason.readOnly",
  duplicate: "apiErr.reason.duplicate",
  insufficient_credits: "apiErr.reason.insufficientCredits",
  free_video_limit: "apiErr.reason.freeVideoLimit",
  insufficient_app_credits: "apiErr.reason.insufficientCredits",
  storage_limit_exceeded: "apiErr.reason.storageFull",
  // An upload refused because the server holds as many uploads in memory as it allows: send it again shortly.
  uploads_busy: "apiErr.reason.uploadsBusy",
  // The same refusal when it is this account's own uploads that fill its share.
  too_many_uploads_in_progress: "apiErr.reason.tooManyUploadsInProgress",
  // One upload larger than this server takes in at once: the server's own text names its setting, this one does not.
  upload_exceeds_server_budget: "apiErr.reason.uploadTooLargeForServer",
  subscription_required: "apiErr.reason.subscriptionRequired",
  // Competitors (the cloud plugin's routes). `invalid_account` stays out: its
  // message names the accounts that could not be read.
  scan_running: "apiErr.reason.scanRunning",
  // DELETE /v1/app/:slug/runs/:runId/permanent on a run that has not settled.
  run_in_progress: "apiErr.reason.runInProgress",
  // An app's run (POST /v1/app/:slug/run), a share link's viewer's (POST /v1/present/:token/run) or
  // a component's (POST /v1/component/execute): a UGC Creator is set to "My photo" and the run gave it none.
  ugc_photo_required: "apiErr.reason.ugcPhotoRequired",
  // The same runs, of a graph that clones a voice (decided 2026-11-13): the runner's own two recordings,
  // the runner's own tick, a clone the runner's recordings cannot reach (inside a sub-workflow or a
  // component), and the recordings themselves (`replica_*`, also on a direct speech run).
  clone_recordings_required: "apiErr.reason.cloneRecordingsRequired",
  clone_consent_required: "apiErr.reason.cloneConsentRequired",
  clone_not_fillable: "apiErr.reason.cloneNotFillable",
  clone_model_unsupported: "apiErr.reason.cloneModelUnsupported",
  replica_unreachable: "apiErr.reason.replicaUnreachable",
  replica_too_large: "apiErr.reason.replicaTooLarge",
  replica_not_wav: "apiErr.reason.replicaNotWav",
  replica_length: "apiErr.reason.replicaLength",
  replica_link_refused: "apiErr.reason.replicaLinkRefused",
  already_tracked: "apiErr.reason.alreadyTracked",
  too_many_competitors: "apiErr.reason.tooManyBrands",
  nothing_to_scan: "apiErr.reason.nothingToScan",
  not_reachable: "apiErr.reason.siteNotReachable",
  card_not_found: "apiErr.reason.cardGone",
  not_measurable: "apiErr.reason.notMeasurable",
  too_many_actions: "apiErr.reason.tooManyMarks",
  short_link: "apiErr.reason.shortLink",
  // A brand with more search terms than the plan allows (none below Standard), and a topic beyond the plan's
  // topics. The server's sentence names the plan's figure; the translated one says the plan is the limit.
  search_terms_limit: "apiErr.reason.searchTermsLimit",
  topic_limit: "apiErr.reason.topicLimit",
  // The plan could not be read just now, so a plan-capped write or scan was not done (never treated as the free plan).
  plan_unavailable: "apiErr.reason.planUnavailable",
}

/**
 * The topic routes answer two refusals with the brand routes' codes; their
 * translated reason names a topic, not a brand.
 */
export const TOPIC_REASON_KEY_BY_CODE: Readonly<Record<string, MessageKey>> = {
  already_tracked: "apiErr.reason.topicAlreadyTracked",
  scan_running: "apiErr.reason.topicScanRunning",
}

/**
 * Saving a designed voice (`POST /v1/voice-clones/from-design`): its refusals,
 * several of which carry a code other routes use for something else
 * (`limit_reached` is also the favorite voices' cap).
 */
export const SAVED_VOICE_REASON_KEY_BY_CODE: Readonly<Record<string, MessageKey>> = {
  limit_reached: "apiErr.reason.savedVoicesLimit",
  preview_expired: "apiErr.reason.voicePreviewExpired",
  preview_not_ready: "apiErr.reason.voicePreviewNotReady",
  saved_voices_full: "apiErr.reason.savedVoicesFull",
  // Kept for paying accounts where the deployment bills; and the account's saves of the last 30 days.
  paid_plan_required: "apiErr.reason.savedVoicesPaidPlan",
  monthly_limit_reached: "apiErr.reason.savedVoicesMonthlyLimit",
  plan_unavailable: "apiErr.reason.planUnavailable",
  job_not_found: "apiErr.reason.voiceResultNotSavable",
  job_not_completed: "apiErr.reason.voiceResultNotSavable",
  preview_missing: "apiErr.reason.voiceResultNotSavable",
  not_a_voice_design_job: "apiErr.reason.voiceResultNotSavable",
  // Withheld by the deployment: Voice Design itself, or any voice it cannot vouch for.
  node_not_available: "apiErr.reason.unavailableHere",
  voice_not_available: "apiErr.reason.unavailableHere",
}

/** The translated reason for a server error code, if the code has a fixed meaning. */
export function apiErrorReasonKey(code: string | undefined): MessageKey | undefined {
  return code !== undefined && Object.hasOwn(REASON_KEY_BY_CODE, code) ? REASON_KEY_BY_CODE[code] : undefined
}

/**
 * Whether the interface language has its own text for `key`. English, and a
 * stub locale that falls back to English, keep the server's own words — they
 * are already in the language on screen, and more specific than a headline.
 */
function speaksOwnLanguage(key: MessageKey): boolean {
  const locale = useLocaleStore.getState().locale
  return locale !== "en" && localeText(locale, key) !== undefined
}

export interface ApiErrorCopyInput {
  /** The server's machine-readable `error.code`, when it sent one. */
  readonly code?: string
  /** The server's English `error.message`, when it sent one. */
  readonly serverMessage?: string
  /** The calling action's headline ("Failed to save character"). */
  readonly fallbackKey: MessageKey
  /** The values the headline names (`{label}`, …). */
  readonly fallbackVars?: Record<string, string | number>
  /** A 402's `required` (raw credits, beside `error`): the most the refused run can hold. */
  readonly required?: number
  /** The translated reason, when the caller's routes mean `code` their own way (a topic, not a brand). */
  readonly reasonKey?: MessageKey
}

/**
 * The server's balance refusal of a run that can hold more than the balance
 * (`insufficient_credits`, e.g. a metered LLM call's hold): "Needs up to N
 * credits", N raw credits, with `required` beside the error carrying N.
 */
const NEEDS_UP_TO = /^Needs up to \d+ credits$/

/**
 * That refusal in the interface language and the deployment's display unit
 * ("Needs up to N CR."), or undefined for any other message.
 */
function needsUpToReason(code: string | undefined, serverMessage: string | undefined, required: number | undefined): string | undefined {
  if (code !== "insufficient_credits" || required === undefined || !serverMessage || !NEEDS_UP_TO.test(serverMessage)) return undefined
  return tx("apiErr.reason.needsUpTo", { n: creditUnits(required), u: creditUnitLabel(tx("credits.unitShort")) })
}

/** The message for a failed API call — see the module comment. */
export function apiErrorMessage({ code, serverMessage, fallbackKey, fallbackVars, required, reasonKey: ownReasonKey }: ApiErrorCopyInput): string {
  const context = tx(fallbackKey, fallbackVars)
  const needsUpTo = needsUpToReason(code, serverMessage, required)
  if (!speaksOwnLanguage(fallbackKey)) {
    // English keeps the server's words — unless the deployment shows another
    // unit, whose figure the server's raw "N credits" would misstate.
    const relabelled = needsUpTo !== undefined && (creditUnitLabel() !== "CR" || creditUnits(required) !== required)
    return relabelled ? needsUpTo : (serverMessage ?? context)
  }
  const reasonKey = ownReasonKey ?? apiErrorReasonKey(code)
  const reason = needsUpTo ?? (reasonKey ? tx(reasonKey) : serverMessage)
  return reason ? tx("apiErr.withReason", { context, reason }) : context
}

/**
 * A failed call's error worded with the caller's own reason for its code
 * (`reasons`, e.g. {@link TOPIC_REASON_KEY_BY_CODE}); any other error, a typed
 * one (credits, storage) included, is returned as it is. The code and the
 * server's words stay on the new error, as `throwApiError` leaves them.
 */
export function rewordApiError(err: unknown, fallbackKey: MessageKey, reasons: Readonly<Record<string, MessageKey>>): unknown {
  if (!(err instanceof Error) || err.constructor !== Error) return err
  const { code, serverMessage } = err as { code?: unknown; serverMessage?: unknown }
  if (typeof code !== "string" || !Object.hasOwn(reasons, code)) return err
  const server = typeof serverMessage === "string" ? serverMessage : undefined
  const message = apiErrorMessage({ code, serverMessage: server, fallbackKey, reasonKey: reasons[code] })
  return Object.assign(new Error(message), { code }, server !== undefined ? { serverMessage: server } : {})
}

/**
 * The message for a refusal that has its own dictionary sentence (a taken
 * name, a missing portrait): the server's words in English, the dictionary's
 * everywhere else.
 */
export function refusalMessage(serverMessage: string | undefined, key: MessageKey): string {
  return speaksOwnLanguage(key) ? tx(key) : (serverMessage ?? tx(key))
}
