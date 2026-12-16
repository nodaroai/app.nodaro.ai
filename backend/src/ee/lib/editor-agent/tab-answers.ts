/**
 * Everything the person's editor tab writes, as an app is handed it: one rule,
 * the one an agent's read of the person's projects already follows
 * (`project-content.ts`, `withoutAddresses`, over the read allowlist of
 * `address-allowlist.ts`). Every string and every key the tab wrote, at every
 * depth, stays only when the allowlist passes it: a string that does not
 * becomes `null`, a key that does not is dropped with its value, and each is
 * counted (`removedAddresses`, the project read's own name). Ids and numbers
 * pass by their shape, so every item, track, marker and media entry keeps what
 * an app edits it by.
 *
 * What the tab writes and an app is handed:
 *  - a command's answer (`tabAnswerForApp`): its result, the editor's words
 *    and the details of a refusal it made (words that do not pass are dropped,
 *    the code and the server's own sentence stay);
 *  - what the panel reports of an Edit with AI run, and what it quoted
 *    (`tabFieldsForApp` over a run's or a quote's view: every field but the
 *    ones this server writes, `RUN_SERVER_FIELDS`).
 * Media states the tab reports reach an app only as codes and checked ids
 * (`media-adds-shown.ts`), a stricter reading of the same kind.
 *
 * The only answer fields that may carry an address are the ones this server
 * builds itself, never shaped: `SERVER_BUILT_ADDRESS_FIELDS`. The panel's own
 * flows never read these answers: they are what the agent's side of a session
 * is answered. `__tests__/tab-answers-guard.test.ts` fails a route of the
 * agent's side that hands on what the tab wrote without these functions.
 *
 * SIZE: the copy of an answer is held to what the relay passes on at all
 * (`MAX_ANSWER_BYTES`): past it, the app is answered `answer_too_large`, as
 * for an answer too large to pass on (a string withheld as `null` can make the
 * copy a little larger than what the tab sent). The allowlist reads each key
 * and string of the answer at most once, so it reads at most the answer's own
 * characters, well inside the walker's read budget
 * (`AGENT_READ_BUDGET_FACTOR` times the cap), which is the project read's.
 */
import { MAX_ANSWER_BYTES } from "./keys.js"
import { mayStay, withoutAddresses } from "./project-content.js"
import { editorWords, refusalOf, tabErrorOf, type Details, type RefusalBody } from "./errors.js"
import type { StoredFrames } from "./frames-store.js"
import type { TabReply } from "./relay.js"

/** The most a tab's answer, as an app is handed it, may hold: its JSON text. */
export const TAB_ANSWER_LIMITS = { maxBytes: MAX_ANSWER_BYTES } as const

/**
 * The answer fields this server builds itself that carry an address, never
 * shaped and the only ones that may: the link a session is opened with (its
 * own answer), and a frames answer's stored images (the frames' addresses, the
 * sheet's, the time they are kept to, and the image the agent sees inline).
 * Held by the guard test: a field added here is reviewed there.
 */
export const SERVER_BUILT_ADDRESS_FIELDS = {
  session: ["link"],
  frames: ["urls", "sheetUrl", "expiresAt", "image"],
} as const satisfies { session: readonly string[]; frames: readonly (keyof StoredFrames)[] }

/** Every field the frames store writes is in the list: a field added there fails to compile until it is listed. */
const framesListed: [Exclude<keyof StoredFrames, (typeof SERVER_BUILT_ADDRESS_FIELDS.frames)[number]>] extends [never] ? true : never = true
void framesListed

/**
 * The fields of a run's or a quote's view this server builds (or keeps as the app sent it: `plan`), set aside
 * unshaped; every other one holds something the tab wrote, and is shaped. Nothing the tab wrote rides inside one:
 *  - `parts` and `unpriced`: each part's code is from the server's own list, and a priced part names only what the
 *    server knows (`run-pricing.ts`: credit ids it has a price for, a model by the LLM catalog's own id, an effort
 *    of the catalog's list); a part the server could not price that way is listed in `unpriced` with the server's
 *    own reason;
 *  - `state`: the server's run state; `tab`: how the server sees the tab; ids, times and amounts: the server's.
 * Not here on purpose: `answered`, whose question id is the panel's, and `reason`, the panel's word.
 */
export const RUN_SERVER_FIELDS: ReadonlySet<string> = new Set([
  "parts",
  "runId",
  "quoteId",
  "state",
  "tab",
  "createdAt",
  "updatedAt",
  "expiresAt",
  "plan",
  "quoted",
  "estimate",
  "total",
  "charged",
  "limit",
  "withinLimit",
  "balance",
  "unpriced",
])

export type ShapedValue = { value: unknown; removed: number } | { overLimit: true }

/** A value the tab wrote, every address withheld (the module's header). */
export function shapedTabValue(value: unknown): ShapedValue {
  const stripped = withoutAddresses(value, { maxBytes: TAB_ANSWER_LIMITS.maxBytes })
  return "overLimit" in stripped ? stripped : { value: stripped.value, removed: stripped.removed }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** `fields` of `value` set aside as they are; the rest of it shaped. */
function shapedBut(value: unknown, fields: ReadonlySet<string>): ShapedValue {
  if (!isRecord(value)) return shapedTabValue(value)
  const kept = Object.entries(value).filter(([key]) => fields.has(key))
  const shaped = shapedTabValue(Object.fromEntries(Object.entries(value).filter(([key]) => !fields.has(key))))
  if ("overLimit" in shaped) return shaped
  return { value: { ...(shaped.value as Record<string, unknown>), ...Object.fromEntries(kept) }, removed: shaped.removed }
}

/**
 * The count's name, as the server writes it and as the tools spell it: a key of either name the tab wrote at the top
 * of its value is never passed on, so the only count an app reads is the server's.
 */
const COUNT_KEYS: ReadonlySet<string> = new Set(["removedAddresses", "removed_addresses"])

/**
 * An object the tab wrote, with the server's count of what was withheld from it: `removedAddresses`, as a project
 * read says it, present only when anything was withheld (absent when nothing was). Any count the tab wrote itself is
 * dropped first.
 */
function counted(value: Record<string, unknown>, removed: number): Record<string, unknown> {
  const own = Object.fromEntries(Object.entries(value).filter(([key]) => !COUNT_KEYS.has(key)))
  return removed > 0 ? { ...own, removedAddresses: removed } : own
}

/**
 * What an app is answered for a command: the tab's result, or a refusal. An object result carries the count of what
 * was withheld from it inside it (`counted`); a result that is not an object (a text, a list, nothing) cannot, so its
 * count is `removedAddresses` beside it, which the route sends beside `result` (present only when anything was).
 */
export type AppAnswer = { ok: true; result: unknown; removedAddresses?: number } | { ok: false; status: number; body: RefusalBody }

/** An answer past the limits: refused as one too large to pass on, with the command's kind and ids. */
const tooLarge = (command: Details): AppAnswer => {
  const { status, body } = refusalOf("answer_too_large", { ...command, limitBytes: TAB_ANSWER_LIMITS.maxBytes })
  return { ok: false, status, body }
}

/**
 * A command's answer from the tab, as an app is handed it (the module's
 * header): its result shaped (a frames answer's stored images set aside), or
 * its refusal: this server's own as it is, the tab's with its words and
 * details shaped (words that do not pass are dropped; the code and the
 * server's sentence stay).
 */
export function tabAnswerForApp(kind: string, answer: TabReply, command: Details): AppAnswer {
  if (answer.ok) {
    const shaped = kind === "frames" ? shapedBut(answer.result ?? null, new Set(SERVER_BUILT_ADDRESS_FIELDS.frames)) : shapedTabValue(answer.result ?? null)
    if ("overLimit" in shaped) return tooLarge(command)
    if (isRecord(shaped.value)) return { ok: true, result: counted(shaped.value, shaped.removed) }
    return { ok: true, result: shaped.value, ...(shaped.removed > 0 ? { removedAddresses: shaped.removed } : {}) }
  }
  if ("refusal" in answer) {
    const { status, body } = refusalOf(answer.refusal.code, answer.refusal.details)
    return { ok: false, status, body }
  }
  const details = shapedTabValue(answer.error.details ?? {})
  if ("overLimit" in details) return tooLarge(command)
  // The words as the refusal would say them (cut to their length), read after the cut: a part of a text kept
  // whole may read as an address on its own ("the end . Nowhere" cut to "the end . Now").
  const words = editorWords(answer.error.message)
  const message = words !== null && mayStay(words) ? words : ""
  const removed = details.removed + (words !== null && message === "" ? 1 : 0)
  // Details that are not an object (a text, a list) are passed on as none: what was withheld from them still counts.
  const shapedDetails = counted(isRecord(details.value) ? details.value : {}, removed)
  const { status, body } = tabErrorOf({ code: answer.error.code, message, details: shapedDetails }, command)
  return { ok: false, status, body }
}

/** A run's or a quote's view as an app is handed it: every field the tab wrote shaped (`RUN_SERVER_FIELDS` aside), past the limits withheld whole. */
export function tabFieldsForApp<T extends Record<string, unknown>>(view: T): Record<string, unknown> {
  const shaped = shapedBut(view, RUN_SERVER_FIELDS)
  if ("overLimit" in shaped) {
    // Too much the tab wrote to read: the server's own fields stay, every one of the tab's is withheld. Not met in
    // practice: a run's report is at most 128 KB and its quote is held to the strict shape `tabQuoteOf` reads.
    const own = Object.fromEntries(Object.entries(view).filter(([key]) => RUN_SERVER_FIELDS.has(key)))
    return { ...own, tabFieldsWithheld: true }
  }
  return counted(shaped.value as Record<string, unknown>, shaped.removed)
}
