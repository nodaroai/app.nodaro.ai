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
 * and for one that carries none of those keys. Never mutates.
 *
 * Only the object's own top-level keys are read: every writer puts them at the
 * top of a job's `output_data`, and a run's node output copies them there (a
 * fan-out's from its first row; its rows' stamps carry no task). For a SERVED
 * copy only: what a run reads (the input resolver, a worker, a recovery) is
 * the stored output, which keeps both keys.
 */
export function providerMetaShown<T>(value: T): T {
  if (!isPlainRecord(value) || !carriesProviderMeta(value) || !providerDetailsHidden()) return value
  const { kieTaskId, fallbackUsed: _fallbackUsed, ...rest } = value
  const kept = Object.fromEntries(
    Object.entries(rest).flatMap(([key, item]): Array<[string, unknown]> => {
      if (PRE_MARKUP_KEYS.includes(key)) return []
      return [[key, key === CHECKPOINT_KEY ? checkpointShown(item) : item]]
    }),
  )
  if (isTaskId(kept[TASK_KEY]) || !isTaskId(kieTaskId)) return kept as T
  return { ...kept, [TASK_KEY]: kieTaskId } as T
}

/** Whether a job's input or output carries a key {@link providerMetaShown} changes. */
function carriesProviderMeta(value: Record<string, unknown>): boolean {
  return [...PROVIDER_NAMED_KEYS, ...PRE_MARKUP_KEYS, CHECKPOINT_KEY].some((key) => key in value)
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
  if (!isPlainRecord(state)) return state
  const changed = NODE_STATE_COPIES.flatMap((key) => {
    if (!(key in state)) return []
    const shown = providerMetaShown(state[key])
    return shown === state[key] ? [] : [[key, shown] as const]
  })
  return changed.length === 0 ? state : ({ ...state, ...Object.fromEntries(changed) } as T)
}

function isTaskId(value: unknown): value is string {
  return typeof value === "string" && value !== ""
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
