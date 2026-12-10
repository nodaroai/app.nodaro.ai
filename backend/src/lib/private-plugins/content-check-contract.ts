/**
 * The content check: a checker a plugin offers (`PluginServices.contentChecker`)
 * that the platform asks about a generation's request, before it is sent to a
 * supplier, and about its result, before the job completes.
 *
 * Kept in its own file (the `daemon-contract.ts` pattern) and re-exported from
 * `types.ts`, so the contract's hand-synced mirror in the plugin repo can carry
 * it as one file too. ADDITIVE-OPTIONAL — no CONTRACT_VERSION bump: an older
 * host never asks a checker, and an older plugin simply offers none. The
 * members a checker MUST carry (`onFailure`, `maxWaitMs`) are required with no
 * default and a checker without them is refused at load: no published plugin
 * offers a checker yet, so nothing that loads today is refused by them.
 *
 * Content-free on purpose: nothing below says what a checker looks for, how it
 * reads what it is handed, or what any of its settings mean. The checker owns
 * all of that and declares its settings as data (`settingFields`); the
 * platform owns the hooks, the modes, the record and the words a person is
 * shown. The host side is `lib/content-check.ts`.
 */

/** Where the platform asks: before a request is sent, or before a result is delivered. */
export type ContentCheckHook = "request" | "result"

/**
 * Which supplier the request goes to (or the result came from). `kie`, the
 * default provider, is asked at the request hook only: its results are never
 * checked. A checker reads a supplier it does not know as one it does not
 * judge (answer `skipped`), never as one of the others.
 */
export type ContentCheckSupplier = "alternate-route" | "fal" | "replicate" | "kie"

/**
 * The mode the hook runs in when the checker is asked. `record`: the platform
 * records what the answer would have done and the run goes on (only a
 * `severe` answer stops it, or a check that cannot answer when the checker's
 * `onFailure` is `block`). `enforce`: a `fail` stops the run (a request before
 * it is sent, a result before it is delivered), and the replacement texts of
 * a `pass` are sent in place of the request's own. The platform, not the
 * checker, decides what a mode does with an answer: a checker may answer both
 * modes the same way.
 */
export type ContentCheckMode = "record" | "enforce"

/**
 * One thing to check. `role` is the send point's own label for it (a prompt,
 * a start frame, a reference, a stored output…): for the checker's record and
 * its own choices, never read by the platform.
 */
export type ContentCheckItem =
  | { readonly kind: "text"; readonly role: string; readonly text: string }
  | { readonly kind: "image"; readonly role: string; readonly url: string }
  | { readonly kind: "video"; readonly role: string; readonly url: string }

/** What the checker is asked. */
export interface ContentCheckRequest {
  readonly hook: ContentCheckHook
  readonly supplier: ContentCheckSupplier
  readonly mode: ContentCheckMode
  /** The job the check is for; null where a send point has none. */
  readonly jobId: string | null
  readonly userId: string | null
  /** The supplier's model the request names, as the send point knows it. */
  readonly model: string | null
  readonly jobType: string | null
  readonly items: readonly ContentCheckItem[]
  /**
   * The checker's own settings as an admin saved them, one value per field the
   * checker declared, each read against its field: a value that is missing or
   * does not fit its field is the field's default. Nothing else is passed.
   */
  readonly settings: Readonly<Record<string, unknown>>
  /** Aborted when the platform stops waiting for the answer. The tools stop with it. */
  readonly signal: AbortSignal
}

/**
 * A word the record keeps: 1 to 64 characters of `a-z`, `0-9`, `_`, `.`, `:`
 * and `-` (a slug, like `low`, `v2.1` or `cat:other`). A value that is not one
 * is DROPPED, never cut or lowered to fit: the record holds labels and
 * figures, never a sentence, a text or an address.
 */
export type ContentCheckRecordWord = string

/** What a checker may write to the check's record. Every field is optional. */
export interface ContentCheckRecord {
  /** The checker's own level for the run (a {@link ContentCheckRecordWord}). */
  readonly level?: ContentCheckRecordWord | null
  /**
   * The checker's own verdict for the run, independent of the outcome it
   * answers. The admin report compares it with the platform's decision. Any
   * other value is dropped.
   */
  readonly checkerVerdict?: "pass" | "block" | null
  /** The checker's labels for the run, each a {@link ContentCheckRecordWord} (a label that is not one is dropped; at most 32 kept). */
  readonly categories?: readonly ContentCheckRecordWord[] | null
  /**
   * The checker's own named figures and labels for the run: at most 16 kept,
   * each key a {@link ContentCheckRecordWord}, each value a finite number or a
   * {@link ContentCheckRecordWord}. An entry that is neither is dropped on its own.
   */
  readonly signals?: Readonly<Record<string, number | ContentCheckRecordWord>> | null
  readonly itemsChecked?: number | null
  /** The index, in `items`, of the item that decided the answer. */
  readonly worstItem?: number | null
  /** The checker's version (a {@link ContentCheckRecordWord}). */
  readonly checkerVersion?: ContentCheckRecordWord | null
  /** What the check itself cost upstream, in the supplier's own unit. */
  readonly providerCredits?: number | null
  /** Why the checker did not judge the request: a {@link ContentCheckRecordWord}, `/` allowed too. */
  readonly skipReason?: string | null
}

/** The checker's answer. */
export interface ContentCheckAnswer {
  /**
   * `pass`: nothing to act on. `fail`: what the hook's mode decides (recorded
   * as a block that would have happened in `record`). `skipped`: the checker
   * did not judge this request (say why in `record.skipReason`).
   */
  readonly outcome: "pass" | "fail" | "skipped"
  /** Stop the run now, whatever the outcome and in every mode. */
  readonly severe?: boolean
  /**
   * The checker may replace the text that is sent. One entry per TEXT item of
   * the request, in the same order; `null` or `undefined` keeps that text.
   * Read only with `outcome: "pass"`, and applied only in a mode that applies
   * replacements (`enforce` does; `record` does not: it records that one would
   * have been made).
   */
  readonly replacementTexts?: readonly (string | null | undefined)[]
  /** The checker would replace text but sends none (in a mode that does not apply a replacement). */
  readonly wouldReplaceText?: boolean
  readonly record?: ContentCheckRecord
}

/** A setting the checker declares, drawn by the admin page and read for it by the platform. */
interface ContentCheckSettingFieldBase {
  /** The setting's key in `ContentCheckRequest.settings`. */
  readonly key: string
  readonly label: string
  readonly help?: string
}

export type ContentCheckSettingField =
  | (ContentCheckSettingFieldBase & {
      readonly kind: "number"
      readonly min?: number
      readonly max?: number
      readonly integer?: boolean
      readonly default: number
    })
  | (ContentCheckSettingFieldBase & {
      readonly kind: "select"
      readonly options: readonly { readonly value: string; readonly label: string }[]
      readonly default: string
    })
  | (ContentCheckSettingFieldBase & {
      readonly kind: "boolean"
      readonly default: boolean
    })

/**
 * How frames are taken from a video, in one download and one pass:
 * - `count`: that many frames, spread over the clip from its first frame to its last;
 * - `every`: one every `everySec` from the start while the whole clip fits in
 *   `maxFrames` that way; a longer clip gets `maxFrames` frames spread over the
 *   clip, its end included, never only its first stretch.
 */
export type ContentCheckFrameSampling =
  | { readonly kind: "count"; readonly count: number }
  | { readonly kind: "every"; readonly everySec: number; readonly maxFrames: number }

export interface ContentCheckSampleFramesOptions {
  readonly videoUrl: string
  readonly sampling: ContentCheckFrameSampling
  readonly signal?: AbortSignal
}

export interface ContentCheckSampledFrame {
  /** A public address of the frame (a JPEG in the job's scratch folder). */
  readonly url: string
  /** Where in the video the frame was taken. */
  readonly atSec: number
}

export interface ContentCheckSampledFrames {
  readonly frames: readonly ContentCheckSampledFrame[]
  readonly durationSec: number
  /** Deletes the frames. Never throws; safe to call more than once. */
  dispose(): Promise<void>
}

/** A task on KIE's market API (`jobs/createTask`), waited for until it ends or `deadlineMs` passes. */
export interface ContentCheckKieTask {
  readonly model: string
  readonly input: Readonly<Record<string, unknown>>
  /**
   * How long to wait for the task, from the call: a positive whole number of
   * milliseconds (anything else is refused), at most the platform's backstop
   * (a longer one is cut to it). The create itself is given what is left.
   */
  readonly deadlineMs: number
  readonly signal?: AbortSignal
}

export interface ContentCheckKieTaskResult {
  readonly taskId: string
  /** The task's `resultJson`, parsed. */
  readonly result: unknown
  /** The task's record as KIE answered it (its `data`), for anything else the checker reads. */
  readonly record: Readonly<Record<string, unknown>>
}

/** Host functions a checker may use. Bound to the request: the job they write for and its signal. */
export interface ContentCheckTools {
  /**
   * Frames of a video, as JPEGs in the job's scratch folder: one download and
   * one ffmpeg pass. Throws when the request names no job (there is no folder
   * to write to). Call `dispose()` when done; the job's end also empties the folder.
   */
  sampleVideoFrames(options: ContentCheckSampleFramesOptions): Promise<ContentCheckSampledFrames>
  /**
   * Runs a KIE market task and answers its parsed result. Throws on a failed
   * task or the deadline; the error says what failed in a short sentence of
   * the platform's own (a failed task's code, never the supplier's words).
   */
  runKieMarketTask(task: ContentCheckKieTask): Promise<ContentCheckKieTaskResult>
  /**
   * A copy of one of our own media addresses that is fetched past the CDN's
   * cached copy (a throwaway query), so a fetch for a check never warms the
   * real address. Any other address is returned as it is.
   */
  cacheSafeUrl(url: string): string
}

/**
 * What a check that cannot answer does to the run (the checker threw, gave no
 * answer within `maxWaitMs`, or answered in a shape the platform does not
 * read): `block` stops the run, recorded as `blocked`; `continue` lets it go
 * on with the request's own texts, recorded as `skipped`. Either way the
 * record names what went wrong (`check_error`). A job's own end (cancelled,
 * stopped) is never the check's failure: it goes on to the caller.
 */
export type ContentCheckFailureEffect = "block" | "continue"

/** A content checker. At most one is registered; a later plugin's replaces an earlier one's. */
export interface ContentChecker {
  /** A short id for the record and the logs (`/^[a-z0-9][a-z0-9-]{0,63}$/`). */
  readonly id: string
  /** The checker's settings. A malformed field is dropped with a log, never a load failure. */
  readonly settingFields: readonly ContentCheckSettingField[]
  /** What a check that cannot answer does to the run. Required: a checker without it is refused at load. */
  readonly onFailure: ContentCheckFailureEffect
  /**
   * How long the platform waits for an answer, in whole milliseconds; then the
   * request's `signal` is aborted and the check counts as one that cannot
   * answer. Required (a checker without a whole number here is refused at
   * load); the platform keeps it between 1 000 and its backstop.
   */
  readonly maxWaitMs: number
  /**
   * The suppliers this checker judges. The platform never asks it about a
   * supplier it does not list. Absent: the three it has always been asked
   * about (`alternate-route`, `fal`, `replicate`), never `kie`. A supplier this
   * build does not know is dropped with a log.
   */
  readonly suppliers?: readonly ContentCheckSupplier[]
  /** Judge one request. What a throw, a late answer or an unreadable one does is `onFailure`'s. */
  check(request: ContentCheckRequest, tools: ContentCheckTools): Promise<ContentCheckAnswer>
}
