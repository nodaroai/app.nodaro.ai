/**
 * Video Remake's input limits, and what a trend built on it may put in its
 * prompts. One definition read by the server (which enforces them) and by
 * every screen that edits them (which holds Save before a refusal), so the two
 * cannot drift apart.
 */

/** The longest `postPrompt` Video Remake takes. */
export const CAST_SWAP_POST_PROMPT_MAX = 4000

/**
 * A trend's prompt limits.
 *
 * - `trendPromptMax` / `prePromptMax`: the longest prompt a trend version may
 *   store.
 * - `detailsMax`: the longest details a user may add to a run. They follow the
 *   trend prompt in the run's `postPrompt`, after a blank line, so a new
 *   trend prompt is held to `CAST_SWAP_POST_PROMPT_MAX − 2 − detailsMax`.
 * - `engineTextReserve`: room kept for the engine's own text beside a trend's
 *   prompts.
 */
export const TREND_PROMPT_LIMITS = {
  trendPromptMax: 3000,
  prePromptMax: 3000,
  detailsMax: 1000,
  engineTextReserve: 17_000,
} as const

/** The `faceMasking` setting's bounds, each `[min, max]` inclusive. */
export const CAST_SWAP_FACE_MASKING_BOUNDS = {
  faceHeightPct: [0, 100],
  zonePct: [0, 49],
  blurStrengthPct: [0.1, 5],
  threshold: [0.05, 0.95],
} as const satisfies Record<string, readonly [number, number]>

/** The values of the `faceMasking.target` setting. */
export const CAST_SWAP_FACE_MASK_TARGETS = ["face", "head", "body"] as const

export type CastSwapFaceMaskTarget = (typeof CAST_SWAP_FACE_MASK_TARGETS)[number]

/**
 * How a direct Video Remake run follows its clip (`style`, a public run
 * field): `"precise"` (the default) follows the clip exactly; `"motion"`
 * follows only the clip's movement and takes every look from the photos. A
 * trend run ignores it (its trend decides).
 */
export const CAST_SWAP_STYLES = ["precise", "motion"] as const

export type CastSwapStyle = (typeof CAST_SWAP_STYLES)[number]

/** The `faceMasking` setting's defaults. */
export const CAST_SWAP_FACE_MASKING_DEFAULTS = {
  target: "head",
  fill: "blur",
  minFaceHeightPct: 15,
  maxFaceHeightPct: 0,
  zone: { leftPct: 10, rightPct: 10, topPct: 0, bottomPct: 0 },
  zonePct: 0,
  blurStrengthPct: 2,
  threshold: 0.5,
} as const

/**
 * The internal engine ids. A run or estimate that leaves `engine` out runs on `CAST_SWAP_ENGINE_WHEN_OMITTED`, so callers that predate the
 * choice keep what they had.
 *
 * Every per-engine table below is typed over this list (and over
 * `NODARO_MOTION_ENGINES`), so a new engine does not compile until it states
 * its own value in each: no engine silently takes another's.
 */
export const CAST_SWAP_ENGINES = ["seedance-2-5", "kling-4", "happywan"] as const

export type CastSwapEngine = (typeof CAST_SWAP_ENGINES)[number]

/** The engine of a run, estimate or trend that names none. */
export const CAST_SWAP_ENGINE_WHEN_OMITTED: CastSwapEngine = "seedance-2-5"

/**
 * Video Remake's engines' PUBLIC ids,
 * the only ones documented and returned (a trend's `engine`, a run record, a
 * quote): `"nodaro-prism"` (Nodaro Prism), `"nodaro-pulse"` (Nodaro Pulse) and
 * `"nodaro-wave"` (Nodaro Wave). A deployment offers only some of them; which
 * is its own to answer (`GET /v1/video-remake/style-choice`).
 *
 * `CAST_SWAP_ENGINES` stays the internal vocabulary. A public id is mapped to it at every boundary that
 * reads one (`castSwapEngineFrom`), and back at every boundary a person reads
 * (`nodaroMotionEngineOf`). The engines' earlier public ids
 * (`NODARO_MOTION_LEGACY_ENGINES`) are read the same way and never returned.
 */
export const NODARO_MOTION_ENGINES = ["nodaro-prism", "nodaro-pulse", "nodaro-wave"] as const

export type NodaroMotionEngine = (typeof NODARO_MOTION_ENGINES)[number]

/**
 * The public ids the engines had before, each with the id it became:
 * `"motion-prism"` / `"motion-pulse"` (until 2026-11-17) and, before them,
 * `"motion-pro"` / `"motion-lite"` (until 2026-10-26). Still read wherever an
 * engine is read — a request, a stored run — and never returned or
 * documented.
 */
export const NODARO_MOTION_LEGACY_ENGINES = {
  "motion-prism": "nodaro-prism",
  "motion-pulse": "nodaro-pulse",
  "motion-pro": "nodaro-prism",
  "motion-lite": "nodaro-pulse",
} as const satisfies Record<string, NodaroMotionEngine>

export type NodaroMotionLegacyEngine = keyof typeof NODARO_MOTION_LEGACY_ENGINES

/**
 * Each public id's previous id (`"nodaro-prism"` → `"motion-prism"`), for the
 * engines that had one: Nodaro Wave never had another id, so it has no key
 * here, and a reader that goes over every engine must skip it rather than
 * read `undefined`. Every earlier id, newest first, is in
 * `NODARO_MOTION_EARLIER_ENGINES_OF`.
 */
export const NODARO_MOTION_LEGACY_ENGINE_OF = {
  "nodaro-prism": "motion-prism",
  "nodaro-pulse": "motion-pulse",
} as const satisfies Partial<Record<NodaroMotionEngine, NodaroMotionLegacyEngine>>

/** Each public id's earlier ids, newest first (the inverse of `NODARO_MOTION_LEGACY_ENGINES`); none for an engine that never had another id. */
export const NODARO_MOTION_EARLIER_ENGINES_OF = {
  "nodaro-prism": ["motion-prism", "motion-pro"],
  "nodaro-pulse": ["motion-pulse", "motion-lite"],
  "nodaro-wave": [],
} as const satisfies Record<NodaroMotionEngine, readonly NodaroMotionLegacyEngine[]>

/**
 * Each public engine's name, as people read it. The earlier ids are keys too,
 * each answering the name of the engine it became, so code written against
 * them keeps reading a name (never undefined); iterate `NODARO_MOTION_ENGINES`,
 * not these keys.
 */
export const NODARO_MOTION_ENGINE_NAMES = {
  "nodaro-prism": "Nodaro Prism",
  "nodaro-pulse": "Nodaro Pulse",
  "nodaro-wave": "Nodaro Wave",
  "motion-prism": "Nodaro Prism",
  "motion-pulse": "Nodaro Pulse",
  "motion-pro": "Nodaro Prism",
  "motion-lite": "Nodaro Pulse",
} as const satisfies Record<NodaroMotionEngine | NodaroMotionLegacyEngine, string>

/**
 * The internal engine each public id runs on (and the inverse, below). The
 * earlier ids are keys too, as in `NODARO_MOTION_ENGINE_NAMES`.
 */
export const CAST_SWAP_ENGINE_OF_NODARO_MOTION = {
  "nodaro-prism": "seedance-2-5",
  "nodaro-pulse": "kling-4",
  "nodaro-wave": "happywan",
  "motion-prism": "seedance-2-5",
  "motion-pulse": "kling-4",
  "motion-pro": "seedance-2-5",
  "motion-lite": "kling-4",
} as const satisfies Record<NodaroMotionEngine | NodaroMotionLegacyEngine, CastSwapEngine>

/** The public id of each internal engine. */
export const NODARO_MOTION_ENGINE_OF_CAST_SWAP = {
  "seedance-2-5": "nodaro-prism",
  "kling-4": "nodaro-pulse",
  happywan: "nodaro-wave",
} as const satisfies Record<CastSwapEngine, NodaroMotionEngine>

/** The public id of an internal engine. */
export function nodaroMotionEngineOf(engine: CastSwapEngine): NodaroMotionEngine {
  return NODARO_MOTION_ENGINE_OF_CAST_SWAP[engine]
}

/** The name people read for an internal engine ("Nodaro Prism", "Nodaro Pulse", "Nodaro Wave"). */
export function nodaroMotionEngineName(engine: CastSwapEngine): string {
  return NODARO_MOTION_ENGINE_NAMES[nodaroMotionEngineOf(engine)]
}

/**
 * The internal engine a value names, in any vocabulary: a public id
 * (`NODARO_MOTION_ENGINES`), an earlier public id
 * (`NODARO_MOTION_LEGACY_ENGINES`) or an internal one (`CAST_SWAP_ENGINES`),
 * the last ones still accepted from older clients and stored data. Undefined for anything else,
 * a choice id (`VIDEO_REMAKE_CHOICE_IDS`) included: a choice is not an engine.
 */
export function castSwapEngineFrom(value: unknown): CastSwapEngine | undefined {
  if (typeof value !== "string") return undefined
  // Its keys are the current and the earlier public ids.
  if (Object.hasOwn(CAST_SWAP_ENGINE_OF_NODARO_MOTION, value)) {
    return CAST_SWAP_ENGINE_OF_NODARO_MOTION[value as NodaroMotionEngine | NodaroMotionLegacyEngine]
  }
  return (CAST_SWAP_ENGINES as readonly string[]).includes(value) ? (value as CastSwapEngine) : undefined
}

/** The public id a value names, in any vocabulary (`castSwapEngineFrom`); undefined for anything else. */
export function nodaroMotionEngineFrom(value: unknown): NodaroMotionEngine | undefined {
  const engine = castSwapEngineFrom(value)
  return engine ? nodaroMotionEngineOf(engine) : undefined
}

/**
 * Every engine id a request may name: the public ids, then the earlier public
 * ids and the internal ones (still accepted, never documented).
 */
export const CAST_SWAP_ENGINE_IDS_ACCEPTED = [
  ...NODARO_MOTION_ENGINES,
  "motion-prism",
  "motion-pulse",
  "motion-pro",
  "motion-lite",
  ...CAST_SWAP_ENGINES,
] as const satisfies readonly (NodaroMotionEngine | NodaroMotionLegacyEngine | CastSwapEngine)[]

/**
 * What a choice is beside its engine, which is all that copy about it may go
 * by: `"flash"` is faster and lower-cost than its engine, `"prime"` faster and
 * higher-cost. Text that calls a choice faster, lower-cost or cheaper reads
 * its kind, never the mere fact that it is a choice.
 */
export const VIDEO_REMAKE_CHOICE_KINDS = ["flash", "prime"] as const

export type VideoRemakeChoiceKind = (typeof VIDEO_REMAKE_CHOICE_KINDS)[number]

/**
 * Video Remake's per-run CHOICES: a run of an engine offered as a choice of its
 * own beside the engine, picked per run and priced at its own rate. One table,
 * each row its id, the engine it is a run of, its kind, the name people read,
 * the sizes it renders (the default first) and the limits it has beyond its
 * engine's:
 *
 * - `"nodaro-prism-flash"` (Nodaro Prism Flash, a Nodaro Prism run): 480p
 *   (plain) or 720p, at most 10 pictures;
 * - `"nodaro-pulse-flash"` (Nodaro Pulse Flash, a Nodaro Pulse run): 720p, at
 *   most 20 seconds of output;
 * - `"nodaro-wave-prime"` (Nodaro Wave Prime, a Nodaro Wave run): 480p, 720p
 *   or 1080p, with Nodaro Wave's own limits.
 *
 * None has a draft or Full Quality. A request names a choice in `engine`, and
 * the job keeps the id it named. A deployment offers each only where it says
 * so (`GET /v1/video-remake/style-choice`).
 *
 * A choice, NOT an engine: never a key of a per-engine map (those stay keyed
 * by `NODARO_MOTION_ENGINES`), and `castSwapEngineFrom` does not read it (a
 * reader that only knows the engines must not silently run a choice as its
 * engine). Read with `videoRemakeChoiceFrom`, `videoRemakeChoiceOf` and
 * `nodaroMotionEngineOfChoice`; the engine whose run it is, with
 * `castSwapEngineOfRun`.
 */
export const VIDEO_REMAKE_CHOICES = [
  { id: "nodaro-prism-flash", engine: "nodaro-prism", kind: "flash", name: "Nodaro Prism Flash", resolutions: ["480p", "720p"], maxImages: 10 },
  { id: "nodaro-pulse-flash", engine: "nodaro-pulse", kind: "flash", name: "Nodaro Pulse Flash", resolutions: ["720p"], maxSec: 20 },
  { id: "nodaro-wave-prime", engine: "nodaro-wave", kind: "prime", name: "Nodaro Wave Prime", resolutions: ["480p", "720p", "1080p"] },
] as const satisfies readonly {
  readonly id: string
  readonly engine: NodaroMotionEngine
  readonly kind: VideoRemakeChoiceKind
  readonly name: string
  readonly resolutions: readonly ("480p" | "720p" | "1080p")[]
  /** The most pictures one run sends, where the choice takes fewer than its engine. */
  readonly maxImages?: number
  /** The longest output one run renders, whole seconds, where the choice renders less than its engine. */
  readonly maxSec?: number
}[]

export type VideoRemakeChoice = (typeof VIDEO_REMAKE_CHOICES)[number]

export type VideoRemakeChoiceId = VideoRemakeChoice["id"]

/** Every choice id, in the table's order. */
export const VIDEO_REMAKE_CHOICE_IDS: readonly VideoRemakeChoiceId[] = VIDEO_REMAKE_CHOICES.map((choice) => choice.id)

/** The choice id a value names, exactly as written; undefined for anything else (an engine id included). */
export function videoRemakeChoiceFrom(value: unknown): VideoRemakeChoiceId | undefined {
  return (VIDEO_REMAKE_CHOICE_IDS as readonly unknown[]).includes(value) ? (value as VideoRemakeChoiceId) : undefined
}

/** A choice's row. */
export function videoRemakeChoiceOf(id: VideoRemakeChoiceId): VideoRemakeChoice {
  const choice = VIDEO_REMAKE_CHOICES.find((row) => row.id === id)
  if (!choice) throw new Error(`Not a Video Remake choice: ${String(id)}`)
  return choice
}

/** The choices offered beside an engine, in the table's order (none for an engine that has none). */
export function videoRemakeChoicesOf(engine: NodaroMotionEngine): readonly VideoRemakeChoice[] {
  return VIDEO_REMAKE_CHOICES.filter((choice) => choice.engine === engine)
}

/** The engine a choice is a run of. */
export function nodaroMotionEngineOfChoice(id: VideoRemakeChoiceId): NodaroMotionEngine {
  return videoRemakeChoiceOf(id).engine
}

/** The ids of the table's Flash rows. */
type FlashChoiceId = Extract<VideoRemakeChoice, { kind: "flash" }>["id"]

/**
 * Video Remake's FLASH CHOICES (2026-11-22): the choices of kind `"flash"`, a
 * faster, lower-cost run of Nodaro Prism or Nodaro Pulse —
 * `"nodaro-prism-flash"` (Nodaro Prism Flash, a Nodaro Prism run) and
 * `"nodaro-pulse-flash"` (Nodaro Pulse Flash, a Nodaro Pulse run). A deployment
 * offers each only where `GET /v1/video-remake/style-choice` answers `flash`
 * true for the engine; a request naming one anywhere else is refused 409
 * `flash_not_offered`.
 *
 * These Flash exports predate `VIDEO_REMAKE_CHOICES` and keep their values and
 * types; each is what the table gives for its Flash rows. A choice, NOT an
 * engine (see `VIDEO_REMAKE_CHOICES`). Read with `videoRemakeFlashEngineFrom` /
 * `nodaroMotionEngineOfFlash`.
 */
export const VIDEO_REMAKE_FLASH_ENGINES = ["nodaro-prism-flash", "nodaro-pulse-flash"] as const satisfies readonly FlashChoiceId[]

export type VideoRemakeFlashEngine = (typeof VIDEO_REMAKE_FLASH_ENGINES)[number]

/** The name people read for each Flash choice (exactly these). */
export const VIDEO_REMAKE_FLASH_ENGINE_NAMES = {
  "nodaro-prism-flash": "Nodaro Prism Flash",
  "nodaro-pulse-flash": "Nodaro Pulse Flash",
} as const satisfies Record<VideoRemakeFlashEngine, string>

/** The engine each Flash choice is a run of. */
export const NODARO_MOTION_ENGINE_OF_FLASH = {
  "nodaro-prism-flash": "nodaro-prism",
  "nodaro-pulse-flash": "nodaro-pulse",
} as const satisfies Record<VideoRemakeFlashEngine, NodaroMotionEngine>

/** Each engine's Flash choice, stated for every engine: Nodaro Wave has none. */
const FLASH_CHOICE_OF_ENGINE = {
  "nodaro-prism": "nodaro-prism-flash",
  "nodaro-pulse": "nodaro-pulse-flash",
  "nodaro-wave": undefined,
} as const satisfies Record<NodaroMotionEngine, VideoRemakeFlashEngine | undefined>

/**
 * The Flash choice of an engine that has one (Nodaro Prism or Nodaro Pulse).
 * Nodaro Wave has none, so it is no argument here: a reader that goes over
 * every engine asks `videoRemakeChoicesOf` instead.
 */
export function videoRemakeFlashEngineOf(engine: (typeof NODARO_MOTION_ENGINE_OF_FLASH)[VideoRemakeFlashEngine]): VideoRemakeFlashEngine {
  return FLASH_CHOICE_OF_ENGINE[engine]
}

/** The Flash choice a value names; undefined for anything else (an engine id and any other choice included). */
export function videoRemakeFlashEngineFrom(value: unknown): VideoRemakeFlashEngine | undefined {
  return (VIDEO_REMAKE_FLASH_ENGINES as readonly unknown[]).includes(value) ? (value as VideoRemakeFlashEngine) : undefined
}

/**
 * The internal engine whose RUN a value names: a choice's engine (a Nodaro
 * Prism Flash run is a Nodaro Prism run, a Nodaro Wave Prime run a Nodaro Wave
 * run), else `castSwapEngineFrom`. Never for a reader that must refuse a
 * choice it cannot run.
 */
export function castSwapEngineOfRun(value: unknown): CastSwapEngine | undefined {
  const choice = videoRemakeChoiceFrom(value)
  return choice ? CAST_SWAP_ENGINE_OF_NODARO_MOTION[nodaroMotionEngineOfChoice(choice)] : castSwapEngineFrom(value)
}

/** The engine a Flash choice is a run of. */
export function nodaroMotionEngineOfFlash(choice: VideoRemakeFlashEngine): NodaroMotionEngine {
  return NODARO_MOTION_ENGINE_OF_FLASH[choice]
}

/**
 * What each Flash choice renders, the default first: Nodaro Prism Flash 480p (plain)
 * or 720p, Nodaro Pulse Flash 720p. Neither has a draft, 1080p or Full Quality;
 * Nodaro Prism Flash takes at most `VIDEO_REMAKE_FLASH_PRISM_MAX_IMAGES` pictures,
 * Nodaro Pulse Flash at most `VIDEO_REMAKE_FLASH_PULSE_MAX_SEC` seconds of output.
 */
export const VIDEO_REMAKE_FLASH_RESOLUTIONS = {
  "nodaro-prism-flash": ["480p", "720p"],
  "nodaro-pulse-flash": ["720p"],
} as const satisfies Record<VideoRemakeFlashEngine, readonly ("480p" | "720p" | "1080p")[]>

/** The most images one Nodaro Prism Flash run sends (Nodaro Prism: 30). */
export const VIDEO_REMAKE_FLASH_PRISM_MAX_IMAGES = 10

/** The longest output one Nodaro Pulse Flash run renders, whole seconds (Nodaro Pulse: 30). */
export const VIDEO_REMAKE_FLASH_PULSE_MAX_SEC = 20

/**
 * The resolutions each engine renders, the default first. Nodaro Prism's 480p
 * is plain unless a run asks for a draft (`draft` is 480p only); Nodaro Pulse
 * has no draft and no 480p; Nodaro Wave renders 480p, 720p or 1080p and has no
 * draft.
 */
export const CAST_SWAP_RESOLUTIONS_BY_ENGINE = {
  "seedance-2-5": ["480p", "720p", "1080p"],
  "kling-4": ["720p", "1080p"],
  happywan: ["480p", "720p", "1080p"],
} as const satisfies Record<CastSwapEngine, readonly ("480p" | "720p" | "1080p")[]>

/** Whether each engine renders drafts: Nodaro Prism's 480p draft; Nodaro Pulse and Nodaro Wave have none. */
const ENGINE_HAS_DRAFT = {
  "seedance-2-5": true,
  "kling-4": false,
  happywan: false,
} as const satisfies Record<CastSwapEngine, boolean>

/** Whether an engine renders drafts (Nodaro Prism's 480p draft; Nodaro Pulse and Nodaro Wave have none). */
export function castSwapEngineHasDraft(engine: CastSwapEngine): boolean {
  // Own keys only: an id that is no engine answers false (as before the table), never undefined or an inherited value.
  return Object.prototype.hasOwnProperty.call(ENGINE_HAS_DRAFT, engine) && ENGINE_HAS_DRAFT[engine]
}

/**
 * Where a Nodaro Pulse run cuts the clip to whole seconds (Pulse renders
 * whole seconds; Prism ignores it): `"cut-end"` (the default) drops the fraction of a second at
 * the clip's end, `"cut-start"` at its start.
 */
export const CAST_SWAP_KLING_LENGTHS = ["cut-end", "cut-start"] as const

export type CastSwapKlingLength = (typeof CAST_SWAP_KLING_LENGTHS)[number]

/** The length setting of a run or trend that names none. */
export const CAST_SWAP_KLING_LENGTH_WHEN_OMITTED: CastSwapKlingLength = "cut-end"

/**
 * The most images one Nodaro Pulse run sends, across every role and fixed
 * reference (a role with prepared references counts its one prepared
 * picture). Over it the route answers `too_many_images`.
 */
export const CAST_SWAP_KLING_MAX_IMAGES = 10
