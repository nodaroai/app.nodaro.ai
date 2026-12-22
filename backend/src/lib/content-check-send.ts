/**
 * The content check's request hook at a supplier's send point
 * (docs/design/content-check.md): what a send to a checked supplier calls
 * right before the request goes out.
 *
 * Every send states what it sends ({@link SupplierSendCheck}): the input
 * fields to check (its free texts, its input pictures, its input videos), or
 * that it is exempt and why. The check is built from the request that is
 * really about to go out, and the texts it answers are the texts that go out,
 * in the same fields. A block stops the send with
 * {@link ContentCheckBlockedError}: a final refusal the worker fails and
 * refunds, and never a reason to try another supplier.
 *
 * Inert unless a checker is registered: the first test asks the registry (no
 * I/O). Only when the request hook and the supplier's switch are on is the
 * job's row read for its owner, and the rest of the seam loaded.
 *
 * The default provider (`kie`, decided 2026-12-10) is checked here too, once
 * per request ({@link checkKieSend}): its send skips the check with no
 * `await` when it is inert ({@link kieSendInert}), and a request this
 * process already prepared through a check goes with the texts it was
 * prepared with (`content-check-prepared.ts`).
 */
import { CONTENT_CHECK_BLOCK_REASON, contentCheckerServes, getContentChecker, type ContentCheckActiveMode, type ContentCheckItem, type ContentCheckSettingMode, type ContentCheckSupplier } from "./content-check.js"
import { JobBlockedError } from "./job-policy.js"
import { getJobId, getJobUserId, throwIfJobCancelled } from "./job-cancellation.js"
import { notePreparedRequest, preparedTextsFor } from "./content-check-prepared.js"
import { currentContentCheckSettings, hookModeFor } from "./content-check-settings.js"
import type { ReconcileOpts } from "../providers/provider.interface.js"

/**
 * A request the content check stopped before it was sent. A `JobBlockedError`
 * (final, so a worker fails the job and returns its credits, with a
 * policy-block hint naming the request), carrying the block's own sentence.
 */
export class ContentCheckBlockedError extends JobBlockedError {
  readonly contentCheckBlocked = true as const
  constructor(message: string) {
    super({ code: "job_blocked", policyId: CONTENT_CHECK_BLOCK_REASON, message })
    this.name = "ContentCheckBlockedError"
  }
}

/** Whether `err`, or anything on its `cause` chain, is a content-check block (across a lost prototype too). */
export function isContentCheckBlocked(err: unknown): boolean {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && cur !== null && typeof cur === "object"; depth++) {
    if ((cur as { contentCheckBlocked?: unknown }).contentCheckBlocked === true) return true
    cur = (cur as { cause?: unknown }).cause
  }
  return false
}

/**
 * A routed run's final error for a content-check block: the block itself
 * (final and refunded, with its own sentence), marked as a routed failure so
 * every lane that reads that marker ends the run instead of trying anything
 * else. Never counted toward a route's failure alert: the request's content is
 * not a fault of the route.
 */
export function routedContentCheckBlock(err: unknown): ContentCheckBlockedError & { readonly routedFailure: true } {
  const message = err instanceof Error ? err.message : String(err)
  return Object.assign(new ContentCheckBlockedError(message), { routedFailure: true as const })
}

/**
 * The input fields a send checks, by key. A key that is absent, empty or of
 * another type is skipped. A key `list[].field` reads `field` of each object
 * in the list `list` (a turn's text, a shot's prompt, an element's pictures),
 * and an answered text goes back into the same object, in a copy.
 */
export interface SendCheckFields {
  /** Free text: a string, or a list of strings (each item its own text, answered back into its own place). */
  readonly texts?: readonly string[]
  /** An input picture: an address, or a list of them. */
  readonly images?: readonly string[]
  /** An input video: an address, or a list of them. */
  readonly videos?: readonly string[]
  /**
   * The most characters a text field takes on this send, by its key in
   * `texts`, where no catalog number covers it (a subject's description):
   * an answered text is cut to it. A field inside a list (`list[].field`)
   * with no limit here is cut to the length of the text it replaces.
   */
  readonly maxChars?: Readonly<Record<string, number>>
  /**
   * Keys of `texts` the check reads but never replaces (a subject's or an
   * element's name: the prompt mentions it, and the provider holds it to a
   * pattern). In `enforce` an answer that would replace one refuses the
   * request, before anything is sent; in `record` nothing changes.
   */
  readonly fixedTexts?: readonly string[]
}

/**
 * What a send declares about its request: the fields to check, or that it is
 * exempt. The reason is public text: neutral, like "makes no picture".
 */
export type SupplierSendCheck =
  | { readonly check: SendCheckFields; readonly model?: string }
  | { readonly exempt: string }

/** The job a provider send names in its options (a routed video's or image's job), else null: the running job's context answers then. */
export function sendJobIdOf(reconcileOpts: ReconcileOpts | undefined): string | null {
  return reconcileOpts?.routeJob?.jobId ?? reconcileOpts?.imageRouteJob?.jobId ?? null
}

/** Who the send is for, where the send point knows. */
export interface SendCheckContext {
  /** The job the send is for. Absent: the running job's (its context), else none. */
  readonly jobId?: string | null
  readonly jobType?: string | null
  readonly model?: string | null
  /** What the send makes, where the send point knows; else its model's kind in the catalog. An answered text is fitted and guarded as that kind's prompts are. */
  readonly kind?: "image" | "video" | "audio" | null
}

/** One text item's place in the request: the field it came from, and its place in a list when the field is `list[].field`. */
interface TextSlot {
  /** The declared key (`prompt`, or `turns[].text`). */
  readonly key: string
  /** For a `list[].field` key: the list's key, the object's index and the field. */
  readonly nested?: { readonly list: string; readonly index: number; readonly field: string }
  /** For a key whose value is a list of strings: the item's index in it. */
  readonly index?: number
}

const isUrl = (v: unknown): v is string => typeof v === "string" && /^https?:\/\//i.test(v.trim())

const NESTED_KEY = /^([A-Za-z0-9_]+)\[\]\.([A-Za-z0-9_]+)$/

/** Each value a declared key reads from `input`, with where it sits: the field itself, or `field` of each object in a list. */
function readKey(input: Readonly<Record<string, unknown>>, key: string): Array<{ value: unknown; nested?: TextSlot["nested"] }> {
  const nested = NESTED_KEY.exec(key)
  if (!nested) return [{ value: input[key] }]
  const [, list, field] = nested as unknown as [string, string, string]
  const entries = input[list]
  if (!Array.isArray(entries)) return []
  return entries.flatMap((entry, index) =>
    typeof entry === "object" && entry !== null && !Array.isArray(entry) ? [{ value: (entry as Record<string, unknown>)[field], nested: { list, index, field } }] : [],
  )
}

/** The items a declaration reads from `input`, and where each text goes back. Addresses are listed once. */
export function sendCheckItems(input: Readonly<Record<string, unknown>>, fields: SendCheckFields): { items: ContentCheckItem[]; slots: TextSlot[] } {
  const items: ContentCheckItem[] = []
  const slots: TextSlot[] = []
  for (const key of fields.texts ?? []) {
    for (const { value: text, nested } of readKey(input, key)) {
      // A list of strings (Nano Banana 3's `layer_prompts`): one text per item.
      if (!nested && Array.isArray(text)) {
        text.forEach((item, index) => {
          if (typeof item !== "string" || item.trim() === "") return
          items.push({ kind: "text", role: key, text: item })
          slots.push({ key, index })
        })
        continue
      }
      if (typeof text !== "string" || text.trim() === "") continue
      items.push({ kind: "text", role: key, text })
      slots.push(nested ? { key, nested } : { key })
    }
  }
  const seen = new Set<string>()
  const addresses = (kind: "image" | "video", keys: readonly string[] | undefined) => {
    for (const key of keys ?? []) {
      for (const { value } of readKey(input, key)) {
        for (const url of Array.isArray(value) ? value : [value]) {
          if (!isUrl(url) || seen.has(url)) continue
          seen.add(url)
          items.push({ kind, role: key, url })
        }
      }
    }
  }
  addresses("image", fields.images)
  addresses("video", fields.videos)
  return { items, slots }
}

/** `input` with `texts` (one per slot, in order) in their fields: `input` itself when none differs, else a copy (a list and its objects copied where a text changes). */
export function withSlotTexts<T extends Record<string, unknown>>(input: T, slots: readonly TextSlot[], texts: readonly string[]): T {
  let sent: T = input
  slots.forEach((slot, i) => {
    const text = texts[i]
    if (typeof text !== "string") return
    if (slot.index !== undefined) {
      const list = sent[slot.key]
      if (!Array.isArray(list) || list[slot.index] === text) return
      const copy = [...list]
      copy[slot.index] = text
      sent = { ...sent, [slot.key]: copy }
      return
    }
    if (!slot.nested) {
      if (text !== sent[slot.key]) sent = { ...sent, [slot.key]: text }
      return
    }
    const { list, index, field } = slot.nested
    const entries = sent[list]
    if (!Array.isArray(entries)) return
    const entry = entries[index] as Record<string, unknown> | undefined
    if (!entry || entry[field] === text) return
    const copy = [...entries]
    copy[index] = { ...entry, [field]: text }
    sent = { ...sent, [list]: copy }
  })
  return sent
}

/** The job's owner and type: the running job's context first, else its row. Null when neither is known. */
async function jobIdentity(jobId: string | null, known: { jobType?: string | null }): Promise<{ userId: string | null; jobType: string | null }> {
  const contextUser = jobId !== null && getJobId() === jobId ? getJobUserId() ?? null : null
  if (!jobId || (contextUser && known.jobType)) return { userId: contextUser, jobType: known.jobType ?? null }
  try {
    const { supabase } = await import("./supabase.js")
    // trash-read: the job a send is for, deleted or not.
    const { data } = await supabase.from("jobs").select("user_id, job_type").eq("id", jobId).maybeSingle()
    const row = (data as { user_id?: unknown; job_type?: unknown } | null) ?? null
    return {
      userId: contextUser ?? (typeof row?.user_id === "string" ? row.user_id : null),
      jobType: known.jobType ?? (typeof row?.job_type === "string" ? row.job_type : null),
    }
  } catch {
    return { userId: contextUser, jobType: known.jobType ?? null }
  }
}

/**
 * Whether a send's check is inert here: it is exempt, or no checker is
 * registered. Synchronous, with no I/O, so a send point can skip the check
 * without an `await` of its own: with no checker installed, its hot path is
 * as it was (the default provider's sends test {@link kieSendInert}).
 */
export function supplierSendInert(declared: SupplierSendCheck): boolean {
  return "exempt" in declared || getContentChecker() === null
}

/**
 * {@link supplierSendInert} for a send to the default provider (decided
 * 2026-12-10), synchronous too: also inert when the installed checker does
 * not judge it (its `suppliers` leave it out), and while the settings this
 * process holds as current (read or confirmed within the settings version's
 * window) have the provider's own request mode off. Otherwise the send asks
 * the settings as every check does.
 */
export function kieSendInert(declared: SupplierSendCheck): boolean {
  if (supplierSendInert(declared) || !contentCheckerServes("kie")) return true
  const settings = currentContentCheckSettings()
  return settings !== null && hookModeFor(settings, "request", "kie") === "off"
}

/**
 * The default provider's own request mode now (decided 2026-12-10): `off` with
 * no checker installed (no `await`), else as the settings this process holds
 * current say, else as the cached settings say. What a cache of the provider's
 * own objects made from checked requests is keyed by (`omni-character.ts`):
 * an object made while the check was off, or in another mode, is never reused
 * under this one.
 */
export async function kieRequestMode(): Promise<ContentCheckSettingMode> {
  if (!contentCheckerServes("kie")) return "off"
  const current = currentContentCheckSettings()
  if (current !== null) return hookModeFor(current, "request", "kie")
  const { contentCheckRequestModes } = await import("./content-check-run.js")
  return (await contentCheckRequestModes("kie")).kie
}

/** What a checked send answers: the request to send, and whether a check was asked about it here (a decision recorded). */
export interface CheckedSend<T> {
  readonly request: T
  readonly checked: boolean
  /** The mode that check ran in, when one was asked (a kept request: the mode of the send it stands for). */
  readonly mode?: ContentCheckActiveMode
}

/**
 * Checks a request about to be sent to `supplier` and answers the request to
 * send: `input` itself when nothing changes (exempt, the check off, or the
 * same texts), else a copy with the answered texts in their own fields, each
 * fitted to the send as its own text is. Throws
 * {@link ContentCheckBlockedError} when the check blocks the request, and the
 * content guard's `JobBlockedError` when it refuses the answered texts.
 * Every items-and-texts send point (the supplier clients, the alternate
 * route's checked send) runs through here.
 */
export async function checkSupplierSend<T extends Record<string, unknown>>(
  supplier: ContentCheckSupplier,
  input: T,
  declared: SupplierSendCheck,
  context: SendCheckContext = {},
): Promise<T> {
  return (await checkSupplierSendOutcome(supplier, input, declared, context)).request
}

/** {@link checkSupplierSend}, saying whether a check was asked about the request here (`checked`). */
export async function checkSupplierSendOutcome<T extends Record<string, unknown>>(
  supplier: ContentCheckSupplier,
  input: T,
  declared: SupplierSendCheck,
  context: SendCheckContext = {},
): Promise<CheckedSend<T>> {
  const unchecked = { request: input, checked: false }
  if ("exempt" in declared || !getContentChecker()) return unchecked
  const { contentCheckRequestModes, checkSupplierRequest } = await import("./content-check-run.js")
  const modes = await contentCheckRequestModes(supplier)
  if (modes.mode === "off") return unchecked
  const { items, slots } = sendCheckItems(input, declared.check)
  if (items.length === 0) return unchecked
  const jobId = context.jobId ?? getJobId() ?? null
  // The default provider's send of a request this process already prepared in a mode that covers its
  // own (a resend, the route's request going to the default provider): no second check.
  if (supplier === "kie" && jobId) {
    const prepared = preparedTextsFor(jobId, items, modes.mode)
    if (prepared) return { request: withSlotTexts(input, slots, prepared), checked: true, mode: modes.mode }
  }
  const { userId, jobType } = await jobIdentity(jobId, { jobType: context.jobType ?? null })
  const model = declared.model ?? context.model ?? null
  // Keep the actual request intact for cache identity and the supplier. Only
  // a proven derivative is omitted from the items asked of the checker.
  let checkItems = items
  if (supplier === "kie" && jobId && userId && model && items.some(item => item.kind === "video" && item.role === "reference_video_urls")) {
    const { waveSendItems } = await import("./video-remake-depth-check.js")
    checkItems = await waveSendItems(items, jobId, userId, model, modes.mode)
  }
  const caps = declared.check.maxChars
  const outcome = await checkSupplierRequest({
    supplier,
    jobId,
    userId,
    model,
    jobType,
    items: checkItems,
    kind: context.kind ?? null,
    textFields: slots.map((slot) => slot.key),
    ...(caps ? { textCaps: slots.map((slot) => caps[slot.key]) } : {}),
    ...(declared.check.fixedTexts?.length ? { fixedTexts: slots.map((slot) => declared.check.fixedTexts!.includes(slot.key)) } : {}),
  })
  if (outcome.block) throw new ContentCheckBlockedError(outcome.block.message)
  // A job that ended while its request was checked is not sent.
  await throwIfJobCancelled()
  const checked = outcome.decision !== null
  // Kept only while the default provider is checked: nothing else reads it.
  if (checked && jobId && outcome.mode && modes.kie !== "off" && (supplier === "kie" || supplier === "alternate-route")) {
    notePreparedRequest(jobId, supplier === "alternate-route" ? "route" : "send", outcome.mode, items, outcome.texts)
  }
  return { request: withSlotTexts(input, slots, outcome.texts), checked, ...(checked && outcome.mode ? { mode: outcome.mode } : {}) }
}

/**
 * The default provider's request hook (decided 2026-12-10): a request about
 * to be sent to `kie`, checked as {@link checkSupplierSend} checks any
 * supplier's, once per request. A request this process already prepared
 * through a check (the alternate route's, or an earlier send of the same
 * request) goes with the texts it was prepared with and is not asked again
 * (`content-check-prepared.ts`). Its results are never checked.
 *
 * Call it only past {@link kieSendInert}: a send that is exempt, with no
 * checker registered, or with the check known off, sends its input as it is,
 * with no `await`.
 */
export async function checkKieSend<T extends Record<string, unknown>>(input: T, declared: SupplierSendCheck, context: SendCheckContext = {}): Promise<T> {
  return checkSupplierSend("kie", input, declared, context)
}
