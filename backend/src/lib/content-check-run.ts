/**
 * Running a content check: what each hook calls (`checkSupplierRequest` right
 * before a request is sent to a supplier; `runContentCheck` with
 * `hook: "result"` in the completion step).
 *
 * Inert unless a checker is registered: the first line asks the registry (no
 * I/O), and only then are the settings read. A hook that is off, or a
 * supplier whose switch is off, returns the request's own texts with no record.
 *
 * A check that cannot answer (the checker threw, answered in a shape the
 * platform does not read, or gave no answer within its `maxWaitMs`) is
 * recorded with its `check_error`, and the run stops or goes on as the
 * checker declared (`onFailure`, lib/content-check.ts). A cancelled or
 * stopped job is not the checker's failure: that error goes on to the caller.
 *
 * A replacement text is fitted to the send (`content-check-fit.ts`: the length
 * its model takes), and the texts a request would go out with after one are
 * asked of the content guard: its refusal is recorded with the check and stops
 * the send (final, refunded), and those texts are never kept.
 *
 * A request prepared with its text adjusted (`enforce`, decision `rewritten`)
 * has the texts it was to be sent with kept for admins
 * (`content-check-sent-texts.ts`), after its record and before the send: the
 * job's own input is never changed.
 */
import {
  CONTENT_CHECK_BLOCK_REASON,
  CONTENT_CHECK_REQUEST_MESSAGE,
  CONTENT_CHECK_RESULT_MESSAGE,
  cleanContentCheckRecord,
  decideContentCheck,
  failedCheckVerdict,
  getContentChecker,
  readContentCheckAnswer,
  resolveCheckerSettings,
  textsOf,
  type ContentCheckActiveMode,
  type ContentCheckAnswer,
  type ContentCheckDecision,
  type ContentCheckError,
  type ContentCheckHook,
  type ContentCheckItem,
  type ContentCheckRequest,
  type ContentCheckSupplier,
  type ContentCheckTools,
  type ContentCheckVerdict,
} from "./content-check.js"
import { cacheBustedUrl, isOwnMediaUrl } from "./fetch-own-media.js"
import { JobCancelledError, JobStopRequestedError } from "./job-cancellation.js"
import { redactProviderDetail } from "./provider-error-detail.js"

/** What a send point (or the completion step) hands the check. */
export interface ContentCheckInput {
  readonly hook: ContentCheckHook
  readonly supplier: ContentCheckSupplier
  readonly jobId: string | null
  readonly userId: string | null
  readonly model: string | null
  readonly jobType: string | null
  readonly items: readonly ContentCheckItem[]
  /** What the send makes, where it says (else its model's kind in the catalog): how an answered text is fitted and guarded. */
  readonly kind?: "image" | "video" | "audio" | null
  /** The send's own field of each TEXT item, in order (a request hook's): how an answered text is fitted. */
  readonly textFields?: readonly string[]
}

/** Why a run stops: what its owner is told, and the machine reason. */
export interface ContentCheckBlock {
  readonly message: string
  readonly reason: string
  /** The hook's mode when it stopped the run (a severe answer, or a check that cannot answer, stops it in `record` too). */
  readonly mode: ContentCheckActiveMode
  /** The checker marked its answer severe. */
  readonly severe: boolean
  /** The check gave no usable answer and the checker declared that such a check stops the run (`onFailure`). */
  readonly fromCheckError: boolean
}

export interface ContentCheckOutcome {
  /** What was recorded; null when no check ran (no checker, the hook off, or the supplier's switch off). */
  readonly decision: ContentCheckDecision | null
  /**
   * The TEXT items' texts to send, in the order they were given: the originals,
   * or a replacement the hook's mode applies. A send point sends these, never
   * the texts it passed in.
   */
  readonly texts: readonly string[]
  /** Set when the run must stop. */
  readonly block: ContentCheckBlock | null
  /** The record's id, when one was written. */
  readonly checkId: string | null
}

const BACKSTOP = Symbol("content-check-backstop")

/** The checker's answer, or BACKSTOP once `waitMs` (the checker's own wait, kept in range at registration) has passed. The timer is always cleared. */
async function withBackstop(answer: Promise<unknown>, waitMs: number, onBackstop: () => void): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      answer,
      new Promise<typeof BACKSTOP>((resolve) => {
        timer = setTimeout(() => {
          onBackstop()
          resolve(BACKSTOP)
        }, waitMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** The most of an error's words a log line keeps: a short reason, never a request's text. */
const LOG_REASON_MAX = 120

/** A short reason for a log line: the error's kind and its first words, redacted. */
export function shortFailureReason(err: unknown): string {
  const name = err instanceof Error && err.name && err.name !== "Error" ? `${err.name}: ` : ""
  const words = redactProviderDetail(err instanceof Error ? err.message : String(err)) ?? "(no words)"
  return `${name}${words.length > LOG_REASON_MAX ? `${words.slice(0, LOG_REASON_MAX)}…` : words}`
}

/** The job's own end, as itself or as the cause of what a checker threw. */
const jobEndOf = (err: unknown): Error | null => {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    if (e instanceof JobCancelledError || e instanceof JobStopRequestedError) return e
  }
  return null
}

/** A copy of one of our own media addresses fetched past the CDN's cached copy (a throwaway query); any other address as it is. */
export function cacheSafeUrl(url: string): string {
  return isOwnMediaUrl(url) ? cacheBustedUrl(url, 0) : url
}

/** The tools for one request: the heavy ones load their module only when a checker calls one. */
function lazyTools(bound: { readonly jobId: string | null; readonly signal: AbortSignal }): ContentCheckTools {
  const load = async () => (await import("./content-check-tools.js")).buildContentCheckTools(bound)
  return {
    sampleVideoFrames: async (options) => (await load()).sampleVideoFrames(options),
    runKieMarketTask: async (task) => (await load()).runKieMarketTask(task),
    cacheSafeUrl,
  }
}

/**
 * Whether `hook` runs here: a checker is registered, the hook is not off and,
 * when a supplier is named, that supplier's switch is on. No I/O without a
 * checker; with one, the cached settings are read and nothing else. A caller
 * asks this before any work of its own (a row read, building items).
 */
export async function contentCheckActive(hook: ContentCheckHook, supplier?: ContentCheckSupplier): Promise<boolean> {
  if (!getContentChecker()) return false
  const [{ getAppSettings }, { supplierChecked }] = await Promise.all([import("./app-settings.js"), import("./content-check-settings.js")])
  const settings = (await getAppSettings()).content_check_settings
  if (settings[hook] === "off") return false
  return supplier === undefined || supplierChecked(settings, supplier)
}

/**
 * The jobs whose request this process checked, newest last, at most
 * {@link CHECKED_SENDS_KEPT}: the result step says so when it finds no record
 * of one (its record could not be written). Memory only, never stored.
 */
const checkedSends = new Set<string>()
const CHECKED_SENDS_KEPT = 2_000

function noteCheckedSend(jobId: string | null): void {
  if (!jobId) return
  checkedSends.delete(jobId)
  checkedSends.add(jobId)
  if (checkedSends.size > CHECKED_SENDS_KEPT) checkedSends.delete(checkedSends.values().next().value as string)
}

/** Whether this process checked a request of `jobId` (see {@link checkedSends}). */
export function requestCheckedHere(jobId: string): boolean {
  return checkedSends.has(jobId)
}

/** Runs the hook's check, records it, and answers what the caller does next. */
export async function runContentCheck(input: ContentCheckInput): Promise<ContentCheckOutcome> {
  const originals = textsOf(input.items)
  const checker = getContentChecker()
  // Nothing to look at (a request that sends no text, picture or video): no check and no record.
  if (!checker || input.items.length === 0) return { decision: null, texts: originals, block: null, checkId: null }

  const [{ getAppSettings }, { supplierChecked }] = await Promise.all([import("./app-settings.js"), import("./content-check-settings.js")])
  const settings = (await getAppSettings()).content_check_settings
  const mode = settings[input.hook]
  if (mode === "off" || !supplierChecked(settings, input.supplier)) return { decision: null, texts: originals, block: null, checkId: null }

  const controller = new AbortController()
  const request: ContentCheckRequest = {
    hook: input.hook,
    supplier: input.supplier,
    mode,
    jobId: input.jobId,
    userId: input.userId,
    model: input.model,
    jobType: input.jobType,
    items: input.items,
    settings: resolveCheckerSettings(checker.settingFields, settings.checker),
    signal: controller.signal,
  }
  const startedAt = Date.now()
  let answer: ContentCheckAnswer | null = null
  let checkError: ContentCheckError | null = null
  try {
    const raw = await withBackstop(
      Promise.resolve().then(() => checker.check(request, lazyTools({ jobId: input.jobId, signal: controller.signal }))),
      checker.maxWaitMs,
      () => controller.abort(new Error("the content check did not answer in time")),
    )
    if (raw === BACKSTOP) checkError = "timed_out"
    else {
      answer = readContentCheckAnswer(raw, originals.length, mode)
      if (!answer) checkError = "malformed"
    }
  } catch (err) {
    const jobEnd = jobEndOf(err)
    if (jobEnd) throw jobEnd
    checkError = "threw"
    console.error(`[content-check] checker "${checker.id}" threw on the ${input.hook} check of job ${input.jobId ?? "(none)"}: ${shortFailureReason(err)}`)
  } finally {
    controller.abort(new Error("the content check is over"))
  }
  if (checkError === "timed_out") console.error(`[content-check] checker "${checker.id}" did not answer the ${input.hook} check of job ${input.jobId ?? "(none)"} in time`)
  if (checkError === "malformed") console.error(`[content-check] checker "${checker.id}" answered the ${input.hook} check of job ${input.jobId ?? "(none)"} in a shape the platform does not read`)

  // A replacement is fitted to the send as the request's own text is (the length its model takes).
  const fitting = input.hook === "request" && answer?.replacementTexts?.some((t) => typeof t === "string") ? await import("./content-check-fit.js") : null
  const kind = fitting?.sendKindOf(input.kind, input.model)
  const verdict: ContentCheckVerdict = answer
    ? decideContentCheck(mode, answer, originals, fitting?.replacementFitter(input.textFields ?? [], kind, input.model))
    : failedCheckVerdict(checker.onFailure, originals)
  if (input.hook === "request") noteCheckedSend(input.jobId)
  // The texts a request would go out with after a replacement are asked of the content guard, as every
  // final prompt is. A refusal is recorded with the check, stops the send, and its texts are never kept.
  const refused = verdict.textReplaced === true && fitting ? await fitting.guardAnsweredTexts(verdict.texts, kind, input.supplier) : null
  // A refused request was never sent with the answered texts: it is recorded as what happened to it, a block.
  const recorded: ContentCheckVerdict = refused ? { ...verdict, decision: "blocked", block: true, textReplaced: false } : verdict
  const checkId = await record(input, mode, recorded, answer, checkError, Date.now() - startedAt)
  // A request prepared with its text adjusted: what it was to be sent with is kept for admins (the job keeps its owner's own).
  if (input.hook === "request" && verdict.textReplaced === true && !refused) {
    const { sentTextsOf, storeSentTexts } = await import("./content-check-sent-texts.js")
    await storeSentTexts({ checkId, jobId: input.jobId, texts: sentTextsOf(input.items, verdict.texts) })
  }
  if (refused) throw refused
  return {
    decision: verdict.decision,
    texts: verdict.texts,
    block: verdict.block
      ? {
          message: input.hook === "request" ? CONTENT_CHECK_REQUEST_MESSAGE : CONTENT_CHECK_RESULT_MESSAGE,
          reason: CONTENT_CHECK_BLOCK_REASON,
          mode,
          severe: answer?.severe === true,
          fromCheckError: answer === null,
        }
      : null,
    checkId,
  }
}

async function record(
  input: ContentCheckInput,
  mode: ContentCheckActiveMode,
  verdict: ContentCheckVerdict,
  answer: ContentCheckAnswer | null,
  checkError: ContentCheckError | null,
  latencyMs: number,
): Promise<string | null> {
  const { recordContentCheck } = await import("./content-check-audit.js")
  return recordContentCheck({
    jobId: input.jobId,
    userId: input.userId,
    hook: input.hook,
    supplier: input.supplier,
    model: input.model,
    jobType: input.jobType,
    mode,
    decision: verdict.decision,
    severe: answer?.severe === true,
    textReplaced: verdict.textReplaced,
    checkError,
    latencyMs,
    record: answer?.record ? cleanContentCheckRecord(answer.record) : null,
  })
}

/**
 * The request hook: called by a send point right before it sends a request to
 * a supplier. The send point sends `texts` (one per TEXT item it passed, in
 * order) and stops the run with `block` when it is set.
 */
export function checkSupplierRequest(input: Omit<ContentCheckInput, "hook">): Promise<ContentCheckOutcome> {
  return runContentCheck({ ...input, hook: "request" })
}
