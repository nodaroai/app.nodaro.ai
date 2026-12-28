import { providerDetailsHidden } from "./provider-details.js"

/**
 * The keys of a job's result that name the provider that ran it: the stored
 * copy of its task under the provider's own name, and the flag one provider
 * sets when it served the run from its own backup model (workers/shared.ts
 * `buildProviderMeta`).
 */
const PROVIDER_NAMED_KEYS = ["kieTaskId", "fallbackUsed"] as const

/** The public name of the task a caller hands back to continue a result. */
const TASK_KEY = "providerTaskId"

/**
 * The keys of a job's request or result that tell how its run was made: the
 * provider's task under either name (a run an alternate route made has none,
 * so its presence alone tells the route a job, or the job it continues, took,
 * and its form can tell the provider), and one provider's backup-model flag.
 */
const RUN_META_KEYS: ReadonlySet<string> = new Set([TASK_KEY, ...PROVIDER_NAMED_KEYS])

/**
 * What a run's node output keeps beside its results, one entry for each
 * (`listResults`, `listResultStamps`, `listResultTasks`, …): an entry is served
 * by the rules of a single output, whichever key it is under, so a key added
 * later is too.
 */
const PER_RESULT_KEY = /^listResult/

/** The one of them that is about the tasks alone: served to nobody who is not served a task. */
const RESULT_TASKS_KEY = "listResultTasks"

/** The parts of a job row that hold its request and its result. */
const JOB_ROW_PARTS = ["input_data", "output_data"] as const

/**
 * A job's top-level keys that hold a run's price breakdown before the markup:
 * the long-video engines' (`pricing`) and a run's own copy of it
 * (`proPricing`). What a run is charged is served elsewhere; these say how the
 * price was made, which a markup can be worked out from.
 */
const PRE_MARKUP_KEYS: readonly string[] = ["pricing", "proPricing"]

/**
 * The long-video engines' checkpoint (`output_data.pro`, written whole on every
 * state change and kept on the finished job). Besides what a reader needs to
 * show a run (how far it got, whether it was stopped, its plan), it carries
 * its price breakdown, how a routed run was sent, and each part's provider
 * task and the provider's own link to it.
 */
const CHECKPOINT_KEY = "pro"

/** What a served checkpoint keeps where the details are hidden: what the editor and a client read to show a run and continue it. */
const CHECKPOINT_SHOWN: readonly string[] = [
  "version",
  "plan",
  "segments",
  "deliveredSegments",
  "stopped",
  "stoppedAtSegment",
  "billedSegments",
  "partial",
  "requestedDurationSec",
  "shouldWatermark",
  "currentFinal",
]

/** What each of its parts keeps: how far the part got, how long it is, and its copy in the platform's own storage. */
const CHECKPOINT_PART_SHOWN: readonly string[] = ["status", "duration", "actualSec", "r2Url"]

/** The parts of a run's node state that copy a job's result: what the node made, and what the run handed it. */
const NODE_STATE_COPIES = ["output", "inputs"] as const

/**
 * The provider meta a job's result carries beside it, as an answer serves it.
 * The provider's task, which a caller hands back to continue a result (an
 * Extend Video, a Video Upscale, an edit of a generated image, a music tool),
 * is stored twice: as `providerTaskId`, its public name, and as `kieTaskId`,
 * kept for the readers that key off it (the editor, the input resolver, saved
 * workflows). `fallbackUsed` marks a run one provider served from its own
 * backup model. Those two keys name the provider.
 *
 * Where the deployment hides its provider details (lib/provider-details.ts) a
 * served copy carries neither: the task is served as `providerTaskId` alone
 * (the stored `providerTaskId`, else the value of `kieTaskId`, for an output
 * written before `providerTaskId` existed or by a writer that sets only
 * `kieTaskId`), and `fallbackUsed` is left out. Nor does it carry a run's
 * price breakdown before the markup (`pricing`, `proPricing`), and the
 * long-video engines' checkpoint (`pro`) keeps only what a reader shows (see
 * `checkpointShown`). Every other key stays as it came. The same value
 * otherwise: with the setting off, for anything that is not a plain object,
 * and for one that carries none of those keys. Never mutates. That task is
 * served to the job's owner alone: a read of another person's job (an
 * admin's, a public listing's) then leaves it out too
 * ({@link jobRowRunMetaShownTo}).
 *
 * Only the object's own top-level keys are read, and the entries a run's node
 * output keeps for each of its results ({@link PER_RESULT_KEY}): every writer
 * puts them at the top of a job's `output_data`, a run's node output copies
 * them there from its first result, and `listResultTasks` holds each result's
 * own. An entry keeps its place, and one that is null stays null. For a SERVED
 * copy only: what a run reads (the input resolver, a worker, a recovery) is
 * the stored output, which keeps both keys.
 */
export function providerMetaShown<T>(value: T): T {
  if (!isPlainRecord(value) || !carriesProviderMeta(value) || !providerDetailsHidden()) return value
  const { kieTaskId, fallbackUsed: _fallbackUsed, ...rest } = value
  const kept = Object.fromEntries(
    Object.entries(rest).flatMap(([key, item]): Array<[string, unknown]> => {
      if (PRE_MARKUP_KEYS.includes(key)) return []
      if (key === CHECKPOINT_KEY) return [[key, checkpointShown(item)]]
      return [[key, isPerResult(key, item) ? entriesShown(item, providerMetaShown) : item]]
    }),
  )
  if (isTaskId(kept[TASK_KEY]) || !isTaskId(kieTaskId)) return kept as T
  return { ...kept, [TASK_KEY]: kieTaskId } as T
}

/** Whether a job's input or output carries a key {@link providerMetaShown} changes. */
function carriesProviderMeta(value: Record<string, unknown>): boolean {
  if ([...PROVIDER_NAMED_KEYS, ...PRE_MARKUP_KEYS, CHECKPOINT_KEY].some((key) => key in value)) return true
  return Object.entries(value).some(([key, item]) => isPerResult(key, item) && item.some((entry) => isPlainRecord(entry) && carriesProviderMeta(entry)))
}

/** The entries with `shown` applied to each, in their places: the same list when none changes. */
function entriesShown(entries: readonly unknown[], shown: (entry: unknown) => unknown): readonly unknown[] {
  const out = entries.map((entry) => shown(entry))
  return out.some((entry, i) => entry !== entries[i]) ? out : entries
}

/** Whether a key of an output holds an entry for each of its results. */
function isPerResult(key: string, item: unknown): item is unknown[] {
  return PER_RESULT_KEY.test(key) && Array.isArray(item)
}

/**
 * The long-video engines' checkpoint as a served job shows it where the
 * details are hidden: only what a reader needs to show the run and continue
 * it ({@link CHECKPOINT_SHOWN}), and of each part only how far it got, how long
 * it is and its copy in the platform's own storage. A list of what is kept, so
 * a field the checkpoint gains later stays out. Anything that is not a plain
 * object is served as it is.
 */
function checkpointShown(checkpoint: unknown): unknown {
  if (!isPlainRecord(checkpoint)) return checkpoint
  const kept = Object.entries(checkpoint).flatMap(([key, item]): Array<[string, unknown]> => {
    if (!CHECKPOINT_SHOWN.includes(key)) return []
    return [[key, key === "segments" && Array.isArray(item) ? item.map(checkpointPartShown) : item]]
  })
  return Object.fromEntries(kept)
}

function checkpointPartShown(part: unknown): unknown {
  if (!isPlainRecord(part)) return part
  return Object.fromEntries(Object.entries(part).filter(([key]) => CHECKPOINT_PART_SHOWN.includes(key)))
}

/**
 * A run's node state as a served run shows it: its `output` (what the node
 * made, its task among it) and its `inputs` (what the run handed it, an
 * upstream node's task among them) each through {@link providerMetaShown}.
 * The same state when neither changes, and for anything that is not a plain
 * object. Never mutates.
 */
export function nodeStateProviderMetaShown<T>(state: T): T {
  return isPlainRecord(state) ? (partsShown(state, NODE_STATE_COPIES, providerMetaShown) as T) : state
}

/**
 * A job's request or result without the keys that tell how its run was made
 * ({@link RUN_META_KEYS}: `providerTaskId`, `kieTaskId`, `fallbackUsed`), nor
 * the tasks of a run's results (`listResultTasks`, whole), every other key as it
 * came, in its place, an entry it keeps for each result by the same rule. The same value when it carries none, and
 * for anything that is not a plain object. Never mutates, and asks nothing: the
 * caller decides when the task is withheld (the admin Jobs page where the
 * details are hidden, ee/routes/admin-job-provider-details.ts; a read of
 * another person's job, {@link jobRowRunMetaShownTo}).
 */
export function withoutRunMeta<T>(value: T): T {
  if (!isPlainRecord(value) || !carriesRunMeta(value)) return value
  const kept = Object.entries(value).filter(([key]) => !isRunMetaKey(key))
  return Object.fromEntries(kept.map(([key, item]) => [key, isPerResult(key, item) ? entriesShown(item, withoutRunMeta) : item])) as T
}

const isRunMetaKey = (key: string): boolean => RUN_META_KEYS.has(key) || key === RESULT_TASKS_KEY

function carriesRunMeta(value: Record<string, unknown>): boolean {
  return Object.entries(value).some(([key, item]) => isRunMetaKey(key) || (isPerResult(key, item) && item.some((entry) => isPlainRecord(entry) && carriesRunMeta(entry))))
}

/**
 * A job row (or the part of one a read answers) as served to `readerUserId`,
 * after the served view above: where the deployment hides its provider details
 * and the reader is not the job's owner (`ownerUserId`, the row's `user_id`) —
 * an admin reading another person's job — its `input_data` and `output_data`
 * without the task ({@link withoutRunMeta}), the keys the admin Jobs page
 * withholds too. Its owner keeps `providerTaskId`, to continue a result with.
 * The same row otherwise (the setting off, the owner reading, no part carrying
 * the task). Never mutates.
 */
export function jobRowRunMetaShownTo<T>(row: T, ownerUserId: unknown, readerUserId: unknown): T {
  if (!isPlainRecord(row) || taskReaches(ownerUserId, readerUserId)) return row
  return partsShown(row, JOB_ROW_PARTS, withoutRunMeta) as T
}

/**
 * A run's node states as served to `readerUserId`, after the served view
 * ({@link nodeStateProviderMetaShown}): where the deployment hides its provider
 * details and the reader is not the run's owner (`ownerUserId`, the run's
 * `user_id`) — an admin reading another person's run — each state's `output`
 * and `inputs` without the task ({@link withoutRunMeta}). The same map
 * otherwise, when no state changes, and for anything that is not a plain
 * object. Never mutates.
 */
export function nodeStatesRunMetaShownTo<T>(states: T, ownerUserId: unknown, readerUserId: unknown): T {
  if (!isPlainRecord(states) || taskReaches(ownerUserId, readerUserId)) return states
  const entries = Object.entries(states)
  const shown = entries.map(([nodeId, state]) => [nodeId, isPlainRecord(state) ? partsShown(state, NODE_STATE_COPIES, withoutRunMeta) : state] as const)
  return shown.some(([, state], i) => state !== entries[i]![1]) ? (Object.fromEntries(shown) as T) : states
}

/**
 * Whether a job's task reaches this reader: its owner always (they hand it
 * back to continue a result), anyone else only where the deployment shows its
 * provider details. A job whose owner is not known is no reader's own.
 */
function taskReaches(ownerUserId: unknown, readerUserId: unknown): boolean {
  const owns = typeof ownerUserId === "string" && ownerUserId !== "" && ownerUserId === readerUserId
  return owns || !providerDetailsHidden()
}

/** `record` with `shown` applied to each of `keys` it holds: the same record when none changes. Never mutates. */
function partsShown(record: Record<string, unknown>, keys: readonly string[], shown: (part: unknown) => unknown): Record<string, unknown> {
  const changed = keys.flatMap((key) => {
    if (!(key in record)) return []
    const part = shown(record[key])
    return part === record[key] ? [] : [[key, part] as const]
  })
  return changed.length === 0 ? record : { ...record, ...Object.fromEntries(changed) }
}

function isTaskId(value: unknown): value is string {
  return typeof value === "string" && value !== ""
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
