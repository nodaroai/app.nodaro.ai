/**
 * What the public trend routes (`ee/routes/trends.ts`) and the admin ones
 * (`ee/routes/admin-trends.ts`) share about trend RUNS:
 *
 * - reading a run back: the `TrendRun` whitelist mapper over a Cast Swap job
 *   row (redacted first, then mapped field by field). A Full Quality version
 *   of a draft is a run of its own (`fullQualityOf` names the draft); a draft
 *   only points at it (`fullQuality`: its job id and status, and `refused` when
 *   another try would fail the same way, never its result);
 * - listing runs: only the NEWEST Full Quality try of each draft is listed
 *   (running, done, or its last failure); an older, superseded try is left out
 *   of every list (`listedRunsPage`) and stays readable only by its id;
 * - dispatching one: the engine-support check against the loaded Cast Swap
 *   engine, and the INTERNAL request to the Cast Swap route as the caller
 *   (the only way a run can carry `trendRun`), with the web spend surface;
 * - answering when it fails: an engine refusal as the public routes may
 *   show it (`publicRefusal`), and a database without the trend tables as
 *   503 `not_available` (`unavailableOrInternal`).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { unsupportedTrendMaskEffect } from "./mask-effects.js"
import { WORKSPACE_HEADER_LOWER } from "@nodaro/shared/organizations"
import { CAST_SWAP_PROMPT_WORDING_PART_IDS, fullDepthSceneDescribes } from "@nodaro/render-rules"
import { config } from "../../../lib/config.js"
import { supabase } from "../../../lib/supabase.js"
import { callerGrantOf, withJobSubmissionContext, type TrustedJobProvenance } from "../../../lib/job-submission-context.js"
import { resolveWebSurfaceFlag } from "../../../middleware/credit-guard.js"
import { jobOutputShown, redactPrivateJobData, TRASHED_JOB_COLUMN } from "../../../lib/public-job-data.js"
import { creditsChargedOf, runCreditsFor, runCreditsOf, type RunCredits } from "../../../lib/job-credit-status.js"
import { getPluginSupports } from "../../../lib/private-plugins/supports-registry.js"
import { sendInternalError } from "../../../lib/http-errors.js"
import { namedOriginalOf } from "../../../lib/video-record-originals.js"
import { isMissingTableError } from "../../../lib/postgrest-errors.js"
import {
  engineDrawsRoleOutlines,
  engineDrawsDepthColormap,
  engineMasksTarget,
  faceMaskingZoneSchema,
  loadedEngineDrawsFaceMesh,
  withDepthColormapFor,
  withDepthModelSizeFor,
  withFaceMeshFor,
  withFaceMeshMinFaceHeightFor,
  withResolvedZone,
  type FaceMaskingZone,
} from "../../../lib/cast-swap-face-masking.js"
import { withStepsFor } from "../../../lib/cast-swap-steps.js"
import { CAST_SWAP_FULL_QUALITY_WINDOW_MS } from "../../../lib/cast-swap-depth-clips-sweep.js"
import { TrendsUnavailableError, versionsHidingOriginal } from "./store.js"
import { publicExampleOf } from "./public-examples.js"
import { engineTakesPromptStyle, engineTakesScene } from "./prompt-style.js"
import { privacyOutcomeOf } from "../../../lib/nodaro-motion-quote.js"
import { castSwapEnginesOf, videoRemakeIdDeclared, videoRemakeIdOfferedHere, withWireLengthKey } from "../../../lib/cast-swap-engines.js"
import { engineRunsFlashChoice } from "../../../lib/video-remake-flash.js"
import { engineTakesRoleFace, engineTakesRoleFaceStoredMask } from "../../../lib/cast-swap-role-face.js"
import { engineTakesPulseAudio } from "../../../lib/cast-swap-pulse-audio.js"
import {
  engineTakesPulseReferenceAudio,
  parseNodaroMotionPulseReferenceAudio,
  pulseReferenceAudioNotDefault,
} from "../../../lib/cast-swap-pulse-reference-audio.js"
import { engineTakesPromptWording } from "../../../lib/nodaro-motion-prompt-wording.js"
import { prismReferenceAudioByResolutionOf, prismReferenceAudioWire, prismRunResolution } from "../../../lib/cast-swap-prism-reference-audio.js"
import {
  VIDEO_REMAKE_DELIVERED_SIZES,
  engineDeliversTrendResolution,
  loadedEngineDeliversTrendResolution,
} from "../../../lib/video-remake-delivered-resolution.js"
import type { ComposedTrendRun, TrendRunDisplay, TrendRunDisplaySlot } from "./compose.js"
import { flashChoiceOf } from "../../../lib/nodaro-motion-flash-offer.js"
import {
  CAST_SWAP_ENGINE_WHEN_OMITTED,
  videoRemakeChoiceOf,
  castSwapEngineOfRun,
  nodaroMotionEngineName,
  nodaroMotionEngineOf,
  videoRemakeChoiceFrom,
  type NodaroMotionEngine,
  type VideoRemakeChoiceId,
} from "@nodaro/shared/models"
import type { CastSwapEngine, Choice, TrendSlotKind } from "./types.js"

// ── the public run shape (mirrored by the SDK) ──────────────────────────────

export interface TrendRun {
  jobId: string
  status: string
  progress: number | null
  error: { code?: string; message: string; refused?: true } | null
  createdAt: string
  completedAt: string | null
  trend: TrendRunDisplay["trend"]
  /**
   * 1-based example used for empty optional slots, numbered as the trend's
   * page lists its examples (for the version the run ran on); 0 = the trend
   * had no example (none was used). Absent when the run used the example a
   * trend that hides its original shows AS its original (stored Example 1):
   * a public read only (public-examples.ts); the admin's test runs always
   * carry the stored number.
   */
  example?: number
  slots: TrendRunDisplay["slots"]
  details?: string
  preview: boolean
  resolution: string
  draft: boolean
  /** Current public engine or choice id, including for jobs stored under a legacy alias. */
  engine: NodaroMotionEngine | VideoRemakeChoiceId
  engineName: string
  videoUrl: string | null
  /**
   * The file kept untouched beside `videoUrl` (an HDR, 10-bit or HEVC result
   * as the model made it), named as a job's own output names it: what a
   * Download gives. Present only on a completed run whose job keeps one that
   * is not restricted (lib/video-record-originals.ts); on the caller's own run
   * lists (`withRunOriginals`).
   */
  originalVideoUrl?: string
  posterUrl: string | null
  /**
   * What the run was charged once settled, every step it ran included (its
   * reference preparation, mask and video: child jobs billed on their own).
   * Null until the run's own hold settles; a step adds its charge once it settles.
   */
  creditsCharged: number | null
  /** The run's hold: its own plus its steps'. */
  creditsHeld: number | null
  /** What went back from `creditsHeld` once every hold in the run settled; null until then. */
  creditsReleased: number | null
  /**
   * A Full Quality version: the draft run it was made from (which may be gone
   * since). Null for any other run. Such a run is listed on its own, with its
   * own status, output and charge.
   */
  fullQualityOf: string | null
  /**
   * A draft's newest Full Quality try, when one was started: a pointer only.
   * Its result and charge are on that run, listed on its own; older tries of
   * the draft are not listed.
   */
  fullQuality: { jobId: string; status: string; refused?: true } | null
  /** Null on an unchanged run (`unchanged`): there is nothing to finish. */
  fullQualityUntil: string | null
  /**
   * A completed run whose video came back unchanged (decided 2026-11-30): the
   * person was not put in the video, and its video was not charged (what the
   * run was charged is `creditsCharged`). `message` is the sentence to show. Absent on every other run. Read from the job's
   * `output_data.unchanged`, the engine's own mark (`unchangedOf`).
   */
  unchanged?: { message: string }
}

type Chips = Partial<Record<"body" | "outfit" | "hair" | "face" | "coat" | "shape" | "finish", Choice>>

export const SLOT_KINDS: readonly TrendSlotKind[] = ["person", "location", "product", "pet"]
const CHIP_KEYS = ["body", "outfit", "hair", "face", "coat", "shape", "finish"] as const
/** A completed draft run can be redone in Full Quality for this long (its depth map kept past it: cast-swap-depth-clips-sweep.ts). */
const FULL_QUALITY_WINDOW_MS = CAST_SWAP_FULL_QUALITY_WINDOW_MS

/**
 * A run's engine (internal id), from its stored input in any vocabulary (an
 * engine that knows Video Remake's public ids records those): Seedance 2.5
 * when it names none (every run before the choice) or names no engine.
 */
export function runEngineOf(input: Rec): CastSwapEngine {
  // A Flash run (Nodaro Prism Flash, Nodaro Pulse Flash) is its engine's run.
  return castSwapEngineOfRun(input.engine) ?? CAST_SWAP_ENGINE_WHEN_OMITTED
}

/**
 * Whether a run can be redone in Full Quality (once completed, within the
 * window): a Seedance 2.5 draft only (made with `draft: true`), the same take
 * at 1080p. A plain run is not, nor is any Kling 4 run (Kling 4 makes no
 * drafts: it is run again at 1080p instead), nor a Full Quality version itself.
 */
export function fullQualityEligible(input: Rec): boolean {
  return input.fullQualityOf == null && input.draft === true
}

/**
 * Whether a run may have a Full Quality try to point at (`TrendRun.fullQuality`):
 * one that can be redone now, or a Kling 4 run at 720p, which could be until
 * Kling 4's Full Quality (a new take at 1080p) was withdrawn. Such a try stays
 * as history; nothing offers a new one (`fullQualityEligible`).
 */
export function mayHaveFullQuality(input: Rec): boolean {
  if (fullQualityEligible(input)) return true
  return input.fullQualityOf == null && runEngineOf(input) === "kling-4" && input.resolution === "720p"
}

export const RUN_JOB_COLS =
  "id, status, progress, input_data, output_data, error_message, error_hint, created_at, started_at, completed_at, usage_log_id, credits"

export type Rec = Record<string, unknown>
export const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v)
export const str = (v: unknown): string | null => (typeof v === "string" ? v : null)

/** What the run lists read off a job row. */
export interface RunJobRow {
  id: string
  status: string
  progress: number | null
  input_data: unknown
  output_data: unknown
  error_message: string | null
  error_hint: unknown
  created_at: string
  started_at: string | null
  completed_at: string | null
  usage_log_id: string | null
  /** The run's own hold (read for its run's figures). */
  credits?: number | null
  /**
   * The owner: on a list over several (the admin test runs), whose steps the run's charge reads; on the caller's own
   * run reads, who may be told of the run's kept original (`withRunOriginals`).
   */
  user_id?: string | null
}

// ── reading a run back ──────────────────────────────────────────────────────

function displayTrend(v: unknown): TrendRunDisplay["trend"] | null {
  if (!isRec(v)) return null
  const id = str(v.id), slug = str(v.slug), name = str(v.name)
  if (!id || !slug || name === null || typeof v.version !== "number") return null
  return { id, slug, version: v.version, name }
}

/** A run's display slots (from its `input_data.slots`), whitelisted. */
export function displaySlots(v: unknown): TrendRunDisplaySlot[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((s): TrendRunDisplaySlot[] => {
    if (!isRec(s)) return []
    const key = str(s.key), label = str(s.label)
    const kind = SLOT_KINDS.find((k) => k === s.kind)
    if (!key || label === null || !kind) return []
    const chips: Chips = {}
    for (const c of CHIP_KEYS) if (s[c] === "new" || s[c] === "original") chips[c] = s[c] as Choice
    return [{
      key,
      label,
      kind,
      images: Array.isArray(s.images) ? s.images.filter((i): i is string => typeof i === "string") : [],
      fromExample: s.fromExample === true,
      // Only when the slot's original look filled it (compose.ts): absent otherwise.
      ...(s.fromDefault === true ? { fromDefault: true as const } : {}),
      ...chips,
    }]
  })
}

/** A Cast Swap job's result video and poster, from its output. */
export function outputVideo(output: unknown): { videoUrl: string | null; posterUrl: string | null } {
  if (!isRec(output)) return { videoUrl: null, posterUrl: null }
  return {
    videoUrl: str(output.videoUrl),
    posterUrl: str(output.thumbnailUrl) ?? str(output.posterUrl),
  }
}

/**
 * A failed (or cancelled) run's error; any other run has none, whatever its
 * `error_message` still holds.
 *
 * PUBLIC: the stored `error_message` is NEVER passed on — an engine or
 * provider failure can quote any part of the hidden input (the source clip, a
 * role name, the trend prompt), whole or in pieces, so no filter over it is
 * safe. The code is the job's failure kind when it is a public one, else
 * `cancelled` / `failed`.
 *
 * ADMIN (the test-run list): the real message and kind, since admins author
 * the hidden data.
 */
const RUN_FAILED_MESSAGE = "This run didn't finish."
const PUBLIC_FAILURE_KINDS: ReadonlySet<string> = new Set(["safety-block", "policy-block", "credits", "input-refused", "request-refused"])

export type RunAudience = "public" | "admin"

/**
 * A Full Quality try another try can't get past: the provider refused it as it
 * was sent, or refused its clip, or blocked it for a copyright or a likeness,
 * which don't change on the same inputs. A plain `safety` block can pass on
 * another try, so it stays on offer.
 */
function wasRefused(row: RunJobRow): boolean {
  if (row.status !== "failed" || !isRec(row.error_hint)) return false
  const kind = str(row.error_hint.kind)
  if (kind === "request-refused" || kind === "input-refused") return true
  return kind === "safety-block" && (row.error_hint.class === "copyright" || row.error_hint.class === "likeness")
}

function runError(row: RunJobRow, audience: RunAudience): TrendRun["error"] {
  if (row.status !== "failed" && row.status !== "cancelled") return null
  const kind = isRec(row.error_hint) ? str(row.error_hint.kind) : null
  if (audience === "admin") return { ...(kind ? { code: kind } : {}), message: row.error_message || RUN_FAILED_MESSAGE }
  // A refused request that names the clip reads, to whoever branches on the code, as a refused clip.
  const named = kind === "request-refused" && isRec(row.error_hint) && row.error_hint.subject === "input_video" ? "input-refused" : kind
  const code = named && PUBLIC_FAILURE_KINDS.has(named) ? named : row.status === "cancelled" ? "cancelled" : "failed"
  // Deleting such a try is what offers Full Quality again, which its card says.
  const fullQualityTry = isRec(row.input_data) && str(row.input_data.fullQualityOf) !== null
  return { code, message: RUN_FAILED_MESSAGE, ...(fullQualityTry && wasRefused(row) ? { refused: true as const } : {}) }
}

/**
 * A run's size: a completed run's, as its result says it was delivered (a run read by the size delivered may
 * deliver the size its engine made, when the step up did not finish), else the size it asked for (absent: 480p, the
 * runs from before sizes). A completed run read by the size its engine makes records the same size in both, so
 * every such run reads as it always did.
 */
function runResolutionOf(status: string, input: Rec, output: unknown): string {
  const asked = str(input.resolution) ?? "480p"
  if (status !== "completed" || !isRec(output)) return asked
  const made = str(output.resolution)
  return made !== null && (VIDEO_REMAKE_DELIVERED_SIZES as readonly string[]).includes(made) ? made : asked
}

/** What a trend run whose video came back unchanged says when the engine named no sentence (the engine's own words). */
export const TREND_RUN_UNCHANGED_MESSAGE = "We couldn't put you in this video. You weren't charged; try another photo."
/** The longest sentence passed on from the engine's mark. */
const UNCHANGED_MESSAGE_MAX = 400

/**
 * A completed run's `unchanged` (decided 2026-11-30), from the engine's mark on
 * its job, `output_data.unchanged`: an object (its `message` passed on when it
 * is a non-empty string, else `TREND_RUN_UNCHANGED_MESSAGE`), or `true` from an
 * engine that names no sentence. Anything else (absent, `false`, a string, a
 * list), and any run not completed, is null: a run whose video changed.
 */
export function unchangedOf(status: string, output: unknown): { message: string } | null {
  if (status !== "completed" || !isRec(output)) return null
  const raw = output.unchanged
  if (raw !== true && !isRec(raw)) return null
  // Capped by characters, never inside one (a surrogate pair stays whole).
  const text = isRec(raw) && typeof raw.message === "string" ? Array.from(raw.message.trim()).slice(0, UNCHANGED_MESSAGE_MAX).join("") : ""
  return { message: text.length > 0 ? text : TREND_RUN_UNCHANGED_MESSAGE }
}

/** A Cast Swap job row → `TrendRun`, or null when it is not a trend run. */
export function toTrendRun(
  raw: RunJobRow,
  fq: RunJobRow | undefined,
  credits: RunCredits,
  audience: RunAudience = "public",
  /** For a public read: the `<trendId>:<version>` keys of the versions that hide their original. */
  hiding: ReadonlySet<string> = new Set(),
): TrendRun | null {
  // Redaction first (drops every `__` key), then the whitelist below.
  const row = redactPrivateJobData(raw)
  const input = isRec(row.input_data) ? row.input_data : {}
  const trend = displayTrend(input.trend)
  if (!trend) return null
  const { videoUrl, posterUrl } = outputVideo(row.output_data)
  const draft = input.draft === true
  const eligible = fullQualityEligible(input)
  const completedAt = row.completed_at ?? null
  // Its sentence as this deployment shows it (provider names replaced where they are hidden).
  const unchanged = unchangedOf(row.status, jobOutputShown(row.output_data))
  // An unchanged draft has nothing to finish: the engine refuses its Full Quality (`unchanged_no_full_quality`).
  const fullQualityUntil =
    eligible && !unchanged && row.status === "completed" && completedAt && !Number.isNaN(Date.parse(completedAt))
      ? new Date(Date.parse(completedAt) + FULL_QUALITY_WINDOW_MS).toISOString()
      : null
  const details = str(input.details)
  const fqRow = fq && mayHaveFullQuality(input) ? redactPrivateJobData(fq) : null
  const resolution = runResolutionOf(row.status, input, row.output_data)
  const choice = videoRemakeChoiceFrom(input.engine)
  return {
    jobId: row.id,
    status: row.status,
    progress: typeof row.progress === "number" ? row.progress : null,
    error: runError(row, audience),
    createdAt: row.created_at,
    completedAt,
    trend,
    ...exampleField(typeof input.example === "number" ? input.example : 1, audience === "public" && hiding.has(`${trend.id}:${trend.version}`)),
    slots: displaySlots(input.slots),
    ...(details ? { details } : {}),
    preview: input.preview === true,
    resolution,
    draft,
    engine: choice ?? nodaroMotionEngineOf(runEngineOf(input)),
    engineName: choice ? videoRemakeChoiceOf(choice).name : nodaroMotionEngineName(runEngineOf(input)),
    videoUrl: row.status === "completed" ? videoUrl : null,
    posterUrl: row.status === "completed" ? posterUrl : null,
    // The run's charge: its own, and every step it ran (the reference
    // preparation, the mask, the video — each a child job billed on its own).
    creditsCharged: creditsChargedOf(row.id, credits),
    creditsHeld: runCreditsOf(row.id, credits)?.held ?? null,
    creditsReleased: runCreditsOf(row.id, credits)?.released ?? null,
    fullQualityOf: str(input.fullQualityOf),
    fullQuality: fqRow ? { jobId: fqRow.id, status: fqRow.status, ...(wasRefused(fqRow) ? { refused: true as const } : {}) } : null,
    fullQualityUntil,
    ...(unchanged ? { unchanged } : {}),
  }
}

/**
 * The newest Full Quality try of each of `draftIds` (by created_at, then id —
 * the lists' own order), by draft id, owned by `owners` (one user, or
 * several). A draft can have several tries (a failed or cancelled one can be
 * tried again); only the newest counts. Throws on a database error.
 */
export async function fullQualityByDraft(draftIds: string[], owners: string | string[]): Promise<Map<string, RunJobRow>> {
  const out = new Map<string, RunJobRow>()
  if (draftIds.length === 0) return out
  let query = supabase.from("jobs").select(`${RUN_JOB_COLS}, fullQualityOf:input_data->>fullQualityOf`).is(TRASHED_JOB_COLUMN, null)
  query = typeof owners === "string" ? query.eq("user_id", owners) : query.in("user_id", owners)
  const { data, error } = await query
    .filter("input_data->>type", "eq", "cast-swap")
    .in("input_data->>fullQualityOf", draftIds)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
  if (error) throw new Error(`Could not read Full Quality runs: ${error.message}`)
  for (const r of (data ?? []) as unknown as Array<RunJobRow & { fullQualityOf?: unknown }>) {
    const of = str(r.fullQualityOf) ?? (isRec(r.input_data) ? str(r.input_data.fullQualityOf) : null)
    if (of && !out.has(of)) out.set(of, r)
  }
  return out
}

/** The draft a Full Quality try was made from, or null for any other run. */
function fullQualityOfRow(r: RunJobRow): string | null {
  return isRec(r.input_data) ? str(r.input_data.fullQualityOf) : null
}

/**
 * The Full Quality tries among `rows` that a newer try of the same draft
 * supersedes, by job id. Read from the database, not from `rows`: the newest
 * try can be on an earlier page.
 */
async function supersededTries(rows: RunJobRow[], owners: string | string[]): Promise<Set<string>> {
  const tries = rows.flatMap((r) => {
    const of = fullQualityOfRow(r)
    return of ? [{ id: r.id, of }] : []
  })
  if (tries.length === 0) return new Set()
  const newest = await fullQualityByDraft([...new Set(tries.map((t) => t.of))], owners)
  return new Set(tries.filter((t) => { const n = newest.get(t.of); return !!n && n.id !== t.id }).map((t) => t.id))
}

/** A position in a newest-first run list (`created_at`, then `id`). */
export interface RunKeyset {
  at: string
  id: string
}

/** How many reads one page may take when superseded tries are skipped. */
const MAX_PAGE_READS = 5

/**
 * One page of a newest-first run list without superseded Full Quality tries.
 * `read(after, n)` answers up to `n` rows after `after` (null = from the
 * start), newest first. Rows are read until the page is full, the list ends,
 * or `MAX_PAGE_READS` reads were made; in that last case the page can be
 * short (even empty) and `next` resumes after the last row read, so a long
 * run of hidden tries never stalls the cursor. Throws on a database error.
 */
export async function listedRunsPage<T extends RunJobRow>(
  read: (after: RunKeyset | null, n: number) => Promise<T[]>,
  after: RunKeyset | null,
  limit: number,
  owners: string | string[],
): Promise<{ rows: T[]; next: RunKeyset | null }> {
  const keyOf = (r: T): RunKeyset => ({ at: r.created_at, id: r.id })
  const listed: T[] = []
  let cursor = after
  for (let reads = 0; reads < MAX_PAGE_READS; reads++) {
    const batch = await read(cursor, limit + 1)
    const hidden = await supersededTries(batch, owners)
    for (const r of batch) if (!hidden.has(r.id)) listed.push(r)
    if (listed.length > limit) {
      const page = listed.slice(0, limit)
      return { rows: page, next: keyOf(page[page.length - 1]!) }
    }
    if (batch.length <= limit) return { rows: listed, next: null }
    cursor = keyOf(batch[batch.length - 1]!)
  }
  return { rows: listed, next: cursor }
}

/** Map a page of run rows to `TrendRun`s, with their credits and, for drafts, their newest Full Quality job. */
/** The trend versions a page of runs ran on, from each run's own stamp (`input_data.trend`). */
function runVersionsOf(page: RunJobRow[]): Array<{ trendId: string; version: number }> {
  return page.flatMap((r) => {
    const trend = isRec(r.input_data) ? displayTrend(r.input_data.trend) : null
    return trend ? [{ trendId: trend.id, version: trend.version }] : []
  })
}

/** A run's `example` key: the stored number, or (a public read of a version that hides its original) the public one, absent for the original. */
function exampleField(stored: number, versionHidesOriginal: boolean): { example?: number } {
  const example = publicExampleOf(stored, versionHidesOriginal)
  return example === undefined ? {} : { example }
}

export async function toTrendRuns(
  page: RunJobRow[],
  owners: string | string[],
  audience: RunAudience = "public",
): Promise<TrendRun[]> {
  if (page.length === 0) return []
  const drafts = page.filter((r) => isRec(r.input_data) && mayHaveFullQuality(r.input_data)).map((r) => r.id)
  const [fqByDraft, credits, hiding] = await Promise.all([
    fullQualityByDraft(drafts, owners),
    runCreditsFor(page, owners),
    // A public run numbers its example by the version it ran on (its own stamp), not the trend's current one.
    audience === "public" ? versionsHidingOriginal(runVersionsOf(page)) : Promise.resolve(new Set<string>()),
  ])
  return page.flatMap((r) => {
    const run = toTrendRun(r, fqByDraft.get(r.id), credits, audience, hiding)
    return run ? [run] : []
  })
}

/**
 * `runs` (made from `rows`), each naming the kept original its own job
 * records beside its video, to the run's owner only (decided 2026-12-25).
 * The run IS that job, so its row is the proof and nothing more is read. A
 * row names its original only when its own `user_id` is `readerUserId`: a
 * row read without `user_id`, or owned by someone else (an admin's list over
 * several owners), names none, whatever its caller filtered by. `rows` must
 * be jobs out of the Trash (a run that is not completed has no `videoUrl`,
 * so it names none).
 */
export async function withRunOriginals(
  rows: readonly RunJobRow[],
  runs: readonly TrendRun[],
  readerUserId: string | null | undefined,
): Promise<TrendRun[]> {
  const rowOf = new Map(rows.map((r) => [r.id, r]))
  return Promise.all(
    runs.map(async (run) => {
      const row = rowOf.get(run.jobId)
      if (!readerUserId || !row || row.user_id !== readerUserId) return run
      const original = await namedOriginalOf(run.videoUrl, row.output_data)
      return original ? { ...run, originalVideoUrl: original } : run
    }),
  )
}

// ── dispatching a run ───────────────────────────────────────────────────────

/**
 * Whether the loaded Cast Swap engine can run this: it declares trend runs,
 * every slot kind the trend uses, fixed references when the trend has some,
 * face masking when the trend masks (and what its masks cover,
 * `faceMaskTargets`, and a depth mode, `sourceModes`), a trend pre prompt when it has one, the trend's video
 * engine, and the requested resolution: a size the engine makes (`castSwap.resolutions`), or, on a body that
 * names the size delivered (`trendRun.delivered`, sizes.ts), an engine that reads trend runs that way (the engine
 * itself refuses a size it does not deliver).
 */
export async function trendRunAvailable(composed: ComposedTrendRun): Promise<boolean> {
  if (!engineSupports(composed)) return false
  if (composed.needs.engine !== "happywan") return true
  return videoRemakeIdOfferedHere(composed.body.engine === "nodaro-wave-prime" ? "nodaro-wave-prime" : "nodaro-wave")
}

export function engineSupports(composed: ComposedTrendRun): boolean {
  const cs = getPluginSupports().castSwap
  if (!cs || cs.trendRun !== true) return false
  if (unsupportedTrendMaskEffect(composed.body.faceMasking, cs)) return false
  if (composed.needs.engine === "happywan") {
    if (cs.waveTrends !== true || composed.needs.flash) return false
    if (composed.body.engine === "nodaro-wave-prime" && !videoRemakeIdDeclared(cs, composed.body.engine)) return false
  }
  if (!castSwapEnginesOf(cs).includes(composed.needs.engine)) return false
  // A Flash trend: the engine must run its Flash choice (whether it is offered is the engine hook's to say: 409
  // flash_not_offered). An engine with no Flash choice has none to run.
  if (composed.needs.flash) {
    const choice = flashChoiceOf(nodaroMotionEngineOf(composed.needs.engine))
    if (!choice || !engineRunsFlashChoice(cs, choice)) return false
  }
  for (const kind of composed.needs.roleKinds) if (!cs.roleKinds.includes(kind)) return false
  if (composed.needs.fixedReferences && cs.fixedReferences !== true) return false
  if (composed.needs.faceMasking && cs.faceMasking !== true) return false
  // A depth mode the engine does not declare: it would strip `source` and mask faces instead.
  const source = composed.needs.faceMaskSource
  // An engine that does not declare the target strips it and masks heads (or, for a faces-hidden whole
  // person, refuses it): never send it a face-only trend, or one that hides whole people.
  if (composed.needs.faceMaskTarget && !engineMasksTarget(cs, composed.needs.faceMaskTarget, source ?? "faces")) return false
  if (source && source !== "faces" && !(cs.sourceModes ?? []).includes(source)) return false
  if (composed.needs.trendPrePrompt && cs.trendPrePrompt !== true) return false
  // A trend with marks runs on its stored mask only, never masked per run: the engine must take it
  // (`withoutUnsupportedStoredMask` would strip it) and honour `required` (an older one strips that too).
  if (composed.needs.storedFaceMask && (cs.storedFaceMask !== true || cs.storedFaceMaskRequired !== true)) return false
  // A role that keeps its own face: an engine from before the Face chip ignores `face` and would hide that face with
  // nothing in its place, so the run is refused rather than sent (never stripped).
  if (composed.needs.roleFace && !engineTakesRoleFace(cs)) return false
  if (composed.body.trendRun.delivered === true) return engineDeliversTrendResolution(cs)
  return (cs.resolutions as readonly string[]).includes(composed.body.resolution)
}

/**
 * The body without `storedFaceMask` when the loaded engine does not declare
 * it takes one (`castSwap.storedFaceMask`): such an engine would refuse or
 * drop a field it does not know, so the run masks per run instead, and the
 * estimate quotes that. Called by the estimate, the run and the admin test
 * run alike, after `followPreviewMasking`. Mutates `composed.body`.
 */
export function withoutUnsupportedStoredMask(composed: ComposedTrendRun): void {
  const cs = getPluginSupports().castSwap
  if (composed.body.storedFaceMask && cs?.storedFaceMask !== true) {
    delete composed.body.storedFaceMask
  }
  // The faces the stored clip's face mesh was drawn on, and the recipe it was drawn by: only to an engine
  // that draws the mesh (`castSwap.faceMesh`). An engine that does not read `meshRecipe` yet drops it (the
  // stored-mask object strips keys it does not know), so it is sent as it is to every engine that draws the mesh.
  const stored = composed.body.storedFaceMask
  if (stored && (stored.facesDrawn !== undefined || stored.meshRecipe !== undefined) && cs?.faceMesh !== true) {
    const { facesDrawn: _drawn, meshRecipe: _recipe, ...rest } = stored
    composed.body.storedFaceMask = rest
  }
  // Which colour is which role on the stored clip: only to an engine that declares role outlines
  // (`castSwap.roleOutlines`), whose strict schema takes the key. Publishing holds back a trend that
  // draws them from any environment without it.
  const outlined = composed.body.storedFaceMask
  if (outlined && outlined.outlines !== undefined && !engineDrawsRoleOutlines(cs)) {
    const { outlines: _outlines, ...rest } = outlined
    composed.body.storedFaceMask = rest
  }
  // What a run that mixes kept and new faces sends for the engine to remake the mask (role-face.ts): only to an engine
  // that declares `castSwap.roleFaceStoredMask`; any other is sent the mask of before (and refuses a mixed run itself).
  const remade = composed.body.storedFaceMask
  if (remade && (remade.raw !== undefined || remade.erase !== undefined || remade.roleBoxes !== undefined) && !engineTakesRoleFaceStoredMask(cs)) {
    const { raw: _raw, erase: _erase, roleBoxes: _roleBoxes, ...rest } = remade
    composed.body.storedFaceMask = rest
  }
  // The colormap the stored clip was drawn with (a gray fill under role outlines, or the chosen map): only
  // to an engine that lists it in `castSwap.depthColormaps`; any other is sent exactly the mask of before.
  const coloured = composed.body.storedFaceMask
  if (coloured && coloured.depthColormap !== undefined && !engineDrawsDepthColormap(cs, coloured.depthColormap)) {
    const { depthColormap: _colormap, ...rest } = coloured
    composed.body.storedFaceMask = rest
  }
}

/**
 * The body without `promptParts` when the loaded engine does not declare it
 * takes them (`castSwap.promptParts`): such an engine would refuse a field it
 * does not know, so the run is sent its defaults. Publishing holds a trend
 * with overrides back from such an environment (`prompt_parts_unsupported`),
 * so only a draft's test run (or a published one, mid-deploy) gets here.
 * Mutates `composed.body`.
 */
export function withoutUnsupportedPromptParts(composed: ComposedTrendRun): void {
  if (composed.body.promptParts && getPluginSupports().castSwap?.promptParts !== true) {
    delete composed.body.promptParts
  }
}

/**
 * The body without `promptWording` when the loaded engine does not list it
 * (`castSwap.promptWordings`): such an engine may refuse a key its strict
 * schema does not know, and words the Flex prompt as today anyway. Its
 * `promptParts` likewise lose any override of the new wording's parts
 * (`CAST_SWAP_PROMPT_WORDING_PART_IDS`) for an engine that does not list "new".
 * Publishing holds a trend on the new wording back from such an environment
 * (`PROMPT_WORDING_NEED`), so only a draft's test run (or a published one,
 * mid-deploy) gets here. Mutates `composed.body`.
 */
export function withoutUnsupportedPromptWording(composed: ComposedTrendRun): void {
  const cs = getPluginSupports().castSwap
  const wording = composed.body.promptWording
  if (wording && !engineTakesPromptWording(cs, wording)) delete composed.body.promptWording
  // An override of one of the new wording's parts, only to an engine that knows them (one from before
  // the wording may refuse a part id it does not know); the overrides left empty are not sent at all.
  const parts = composed.body.promptParts
  if (parts && !engineTakesPromptWording(cs, "new") && CAST_SWAP_PROMPT_WORDING_PART_IDS.some((id) => id in parts)) {
    const kept = Object.fromEntries(Object.entries(parts).filter(([id]) => !(CAST_SWAP_PROMPT_WORDING_PART_IDS as readonly string[]).includes(id)))
    if (Object.keys(kept).length > 0) composed.body.promptParts = kept
    else delete composed.body.promptParts
  }
}

/**
 * The body without `promptStyle` when the loaded engine does not declare that
 * style (`castSwap.promptStyles`), and without full depth's
 * `faceMasking.scene` when it does not declare that scene
 * (`castSwap.fullDepthScenes`): such an engine picks the prompt from the clip
 * preparation and always sends the original, so it gets exactly the body it
 * got before either existed. Publishing holds back a trend such an engine
 * would run otherwise than it says (prompt-style.ts). Mutates `composed.body`
 * (its `faceMasking` is its own copy, from `composeTrendRun`).
 */
export function withoutUnsupportedPromptStyle(composed: ComposedTrendRun): void {
  const cs = getPluginSupports().castSwap
  const { body } = composed
  if (body.promptStyle && !engineTakesPromptStyle(cs, body.promptStyle)) delete body.promptStyle
  if (body.faceMasking?.scene && !engineTakesScene(cs, body.faceMasking.scene)) delete body.faceMasking.scene
}

/**
 * The body's `faceMasking` without `faceMesh` unless it is on AND the loaded
 * engine declares it draws it (`castSwap.faceMesh`, `withFaceMeshFor`): an
 * engine from before the face mesh refuses a key its strict schema does not
 * know, so it gets exactly the body it got before the mesh existed (a
 * `faceMesh: false` is never sent either). Publishing holds a trend that
 * draws it back from such an environment (`FACE_MESH_NEED`), so only a
 * draft's test run (or a published one, mid-deploy) gets here. Mutates
 * `composed.body` (its `faceMasking` is its own copy, from `composeTrendRun`,
 * or `followPreviewMasking`'s).
 */
export function withoutUnsupportedFaceMesh(composed: ComposedTrendRun): void {
  const masking = composed.body.faceMasking
  if (!masking || !Object.hasOwn(masking, "faceMesh")) return
  composed.body.faceMasking = withFaceMeshFor(masking, loadedEngineDrawsFaceMesh())
}

/**
 * The body's `faceMasking` without `depthColormap` unless the loaded engine
 * declares that map (`castSwap.depthColormaps`, `withDepthColormapFor`): an
 * engine from before the choice gets exactly the body it got before it
 * existed, and draws (and words) the source's default. Publishing holds a
 * trend that names one back from such an environment (`depthColormap:<map>`),
 * so only a draft's test run (or a published one, mid-deploy) gets here.
 * Mutates `composed.body` (its `faceMasking` is its own copy).
 */
export function withoutUnsupportedDepthColormap(composed: ComposedTrendRun): void {
  const masking = composed.body.faceMasking
  if (!masking || !Object.hasOwn(masking, "depthColormap")) return
  composed.body.faceMasking = withDepthColormapFor(masking, getPluginSupports().castSwap)
}

/**
 * The body's `faceMasking` without `depthModelSize` unless the loaded engine
 * declares that size (`castSwap.depthModelSizes`, `withDepthModelSizeFor`):
 * an engine from before the choice gets exactly the body it got before it
 * existed, and draws with the large model. Publishing holds a trend that
 * names one back from such an environment (`depthModelSize:<size>`), so only
 * a draft's test run (or a published one, mid-deploy) gets here. Mutates
 * `composed.body` (its `faceMasking` is its own copy).
 */
export function withoutUnsupportedDepthModelSize(composed: ComposedTrendRun): void {
  const masking = composed.body.faceMasking
  if (!masking || !Object.hasOwn(masking, "depthModelSize")) return
  composed.body.faceMasking = withDepthModelSizeFor(masking, getPluginSupports().castSwap)
}

/**
 * The body's `faceMasking` without Full depth's `faceMeshMinFaceHeightPct`
 * unless the loaded engine declares it (`castSwap.faceMeshMinFaceHeightPct`,
 * `withFaceMeshMinFaceHeightFor`): an engine from before it gets exactly the
 * body it got before the key existed. A run never draws the mesh (it cuts the
 * stored clip, made with the value), so publishing needs nothing for it and
 * a run anywhere is the same run. Runs after `withoutUnsupportedFaceMesh`: no
 * value is sent without the mesh. Mutates `composed.body` (its `faceMasking`
 * is its own copy).
 */
export function withoutUnsupportedFaceMeshMinFaceHeight(composed: ComposedTrendRun): void {
  const masking = composed.body.faceMasking
  if (!masking || !Object.hasOwn(masking, "faceMeshMinFaceHeightPct")) return
  composed.body.faceMasking = withFaceMeshMinFaceHeightFor(masking, getPluginSupports().castSwap)
}

/**
 * The body's `steps` kept only when the loaded engine declares
 * `castSwap.steps`, its `clipBody` only when it also declares
 * `castSwap.clipBodySheet` and its `shotList` only when it also declares
 * `castSwap.shotList` and its `styleRefs` only when it also declares
 * `castSwap.styleRefs` (`withStepsFor`); nothing left = no `steps` key at all. THE
 * guard for an older engine: its body schema strips an unknown key silently,
 * so a run there would quietly ignore the trend's steps rather than fail.
 * Publishing holds a trend that sets them back from such an environment
 * (`STEPS_NEED`), so only a draft's test run (or a published one,
 * mid-deploy) gets here, and it runs as today. Mutates `composed.body`.
 */
export function withoutUnsupportedSteps(composed: ComposedTrendRun): void {
  const { body } = composed
  if (!Object.hasOwn(body, "steps")) return
  const sent = withStepsFor(body, getPluginSupports().castSwap).steps
  if (sent) body.steps = sent
  else delete body.steps
}

/**
 * The body without `pulseAudio` when the loaded engine does not declare it
 * takes one (`castSwap.pulseAudio`): such an engine always puts the original
 * audio back, so it gets exactly the body it got before the setting existed.
 * Mutates `composed.body`.
 */
export function withoutUnsupportedPulseAudio(composed: ComposedTrendRun): void {
  if (composed.body.pulseAudio !== undefined && !engineTakesPulseAudio()) delete composed.body.pulseAudio
}

/**
 * The body without `pulseReferenceAudio` when the loaded engine does not
 * declare it takes one (`castSwap.pulseReferenceAudio`): such an engine always
 * sends the default for the run's audio out, so it gets exactly the body it got
 * before the setting existed. On an engine that takes it, the resolutions are
 * read again against the body's own `pulseAudio` (run after
 * `withoutUnsupportedPulseAudio`, which may have dropped it): only those off
 * that default are kept, and no key when none is. Mutates `composed.body`.
 */
export function withoutUnsupportedPulseReferenceAudio(composed: ComposedTrendRun): void {
  const { body } = composed
  if (body.pulseReferenceAudio === undefined) return
  const kept = engineTakesPulseReferenceAudio()
    ? pulseReferenceAudioNotDefault(parseNodaroMotionPulseReferenceAudio(body.pulseReferenceAudio), body.pulseAudio)
    : undefined
  if (kept === undefined) delete body.pulseReferenceAudio
  else body.pulseReferenceAudio = kept
}

/**
 * The body's `prismReferenceAudio` (composed as a value per output resolution,
 * as stored) as the loaded engine takes it (`prismReferenceAudioWire`): the
 * object form (`{ mode, semitones }` per resolution) for an engine declaring
 * `castSwap.prismReferenceAudioPitch`; the object of ids for one declaring
 * `castSwap.prismReferenceAudioPerResolution`; the id of the run's own
 * resolution (a draft is 480p) for one declaring only
 * `castSwap.prismReferenceAudio`, dropped when that is the default; dropped
 * for any other engine, which always sends the clip's full audio in the
 * reference and so gets exactly the body it got before the setting existed.
 * A value an engine does not take is the default there. Mutates
 * `composed.body`.
 */
export function withoutUnsupportedPrismReferenceAudio(composed: ComposedTrendRun): void {
  const { body } = composed
  if (body.prismReferenceAudio === undefined) return
  const sent = prismReferenceAudioWire(prismReferenceAudioByResolutionOf(body.prismReferenceAudio), prismRunResolution(body))
  if (sent === undefined) delete body.prismReferenceAudio
  else body.prismReferenceAudio = sent
}

/**
 * The body without the stored scene description (`sceneDescription` and its
 * `sceneDescriptionWindow`, scene-description.ts) when the loaded engine does
 * not declare it rewrites one (`castSwap.storedSceneDescription`), or when the
 * body no longer asks for a described scene (an engine that does not take
 * the scene had `faceMasking.scene` stripped first): such an engine describes
 * the clip itself per run, exactly as before.
 *
 * One name per run: a body that keeps its stored description sends each role
 * by the name that text uses (`composed.sceneRoleNames`, each slot's full
 * `roleName`), a preview run included, so the engine finds every role of the
 * text by the name it is sent. A body that sends none keeps the names it was
 * composed with (a preview's `previewRoleName` where set). Decided here alone,
 * once it is known whether the description goes. Mutates `composed.body`.
 */
export function withoutUnsupportedSceneDescription(composed: ComposedTrendRun): void {
  const { body } = composed
  if (body.sceneDescription === undefined && body.sceneDescriptionWindow === undefined) return
  if (getPluginSupports().castSwap?.storedSceneDescription !== true || body.faceMasking?.scene === undefined || !fullDepthSceneDescribes(body.faceMasking.scene)) {
    delete body.sceneDescription
    delete body.sceneDescriptionWindow
    return
  }
  const names = composed.sceneRoleNames
  if (body.sceneDescription !== undefined && names) {
    body.roles = body.roles.map((role, i) => (names[i] !== undefined ? { ...(role as Record<string, unknown>), name: names[i] } : role))
  }
}

/**
 * A preview run's prepared input clip on the wire. On an engine that declares
 * `castSwap.preparedPreview`, a composed run that carries the candidate
 * (`composed.preparedPreview`, compose.ts: a preview of a version whose
 * stored clip is current) is sent THAT clip as its `videoUrl`, from
 * `previewStart` 0, with `preparedPreview: true`, the clip's own cut of the
 * stored face mask in place of the whole-source one (the `required` flag
 * kept), and `sourceAsset` naming the clip (`kind: "preview"`, its hash, where
 * it was cut from, its length, the cut's recipe); the engine edits the clip
 * as it is and records which input it edited. Any other run on such an
 * engine keeps today's body and its `sourceAsset: { kind: "full", … }`.
 *
 * An engine that does not declare it gets exactly the body it got before
 * either field existed: `preparedPreview` and `sourceAsset` are both dropped
 * (it would drop them itself, unread; stripping them here keeps the wire
 * byte-identical), and the whole source is sent with `previewStart` as today.
 *
 * Called by the estimate, the run and the admin test run alike, with
 * `withoutUnsupportedFields` (the stored mask's own check runs first: a run
 * whose mask the engine does not take sends no mask cut either). Mutates
 * `composed.body`.
 */
export function withPreparedPreview(composed: ComposedTrendRun): void {
  const { body } = composed
  if (getPluginSupports().castSwap?.preparedPreview !== true) {
    delete body.preparedPreview
    delete body.sourceAsset
    return
  }
  const clip = composed.preparedPreview?.clip
  if (!clip || body.preview !== true) return
  // The clip's cut of the base mask; a run sent no mask (the engine takes none, or the trend has none) gets none.
  if (body.storedFaceMask && !clip.faceMask) return
  // A run that keeps some faces and remakes others (role-face.ts) sends the raw mask and the boxes in the whole
  // source clip's frames: the 4 s cut would not match them, so the engine cuts the whole clip and mask itself.
  const m = body.storedFaceMask
  if (m && (m.raw !== undefined || m.erase !== undefined || m.roleBoxes !== undefined)) return
  body.videoUrl = clip.videoUrl
  body.previewStart = 0
  body.preparedPreview = true
  if (body.storedFaceMask && clip.faceMask) {
    // The clip's cut in place of the whole mask; everything else the mask says (`required`, the face
    // mesh's `facesDrawn` and `meshRecipe`, the role `outlines`) is the cut's too, as already held to the engine above.
    const { url: _url, frames: _frames, ...rest } = body.storedFaceMask
    body.storedFaceMask = { ...rest, url: clip.faceMask.url, frames: clip.faceMask.frames }
  }
  body.sourceAsset = {
    kind: "preview",
    sha256: clip.sha256,
    startSec: clip.startSec,
    durationSec: clip.durationSec,
    recipe: clip.recipe,
  }
}

/**
 * Every field the loaded engine does not take, dropped (the stored mask, the
 * prompt parts, the prompt style and scene, the Flex wording, the face mesh, the depth colormap and model size, the stored scene
 * description, the preparation steps, the Pulse audio and reference audio, the Prism reference
 * audio, the run's `sourceAsset`), and the
 * preview's prepared input clip put on the wire where the engine takes it
 * (`withPreparedPreview`): the estimate, the run and the admin test run alike.
 */
export function withoutUnsupportedFields(composed: ComposedTrendRun): void {
  withoutUnsupportedStoredMask(composed)
  withoutUnsupportedPromptParts(composed)
  withoutUnsupportedPromptStyle(composed)
  withoutUnsupportedPromptWording(composed)
  withoutUnsupportedFaceMesh(composed)
  withoutUnsupportedDepthColormap(composed)
  withoutUnsupportedDepthModelSize(composed)
  withoutUnsupportedFaceMeshMinFaceHeight(composed)
  withoutUnsupportedSceneDescription(composed)
  withoutUnsupportedSteps(composed)
  withoutUnsupportedPulseAudio(composed)
  // After the Pulse audio: it reads the audio out the body is left with.
  withoutUnsupportedPulseReferenceAudio(composed)
  withoutUnsupportedPrismReferenceAudio(composed)
  withPreparedPreview(composed)
}

/**
 * A full run follows its preview's face masking. Only when the trend's masking
 * is "auto" and the body to send is not itself a preview (`composed.body.preview`,
 * what the engine gets, not a separate flag): the request's `previewJobId`
 * is read, and when it is the caller's own completed preview run of THIS
 * trend (`input_data.trend.id`, not a Full Quality job) whose output says the
 * faces were masked (`output_data.privacy.applied === true`, or the old
 * `faceMasking`), the run is
 * sent with `mode: "always"` and the trend's other masking settings, so it
 * does not first try unmasked what the preview already showed is refused.
 * When the trend leaves `fill` out, the run takes the fill the preview was
 * masked with (its resolved `input_data.__faceMasking.fill`): the engine's
 * default can change between the two, and the full run should look like the
 * preview the user approved. The zone likewise: when the trend leaves it out
 * (`composed.maskingZoneLeftOut`), the run takes the margins the preview ran
 * with (`input_data.__faceMasking.zone`); a preview stored with no zone (made
 * before the default margins) or `zone: null` ran with none, so the run is
 * sent with none (all four 0). A stored zone that is not a valid one leaves
 * the trend's (the default margins). A trend's own zone, null or 0 included,
 * still wins. The trend's stored face mask (`storedFaceMask`) is kept: the
 * engine uses it for the masked attempt.
 *
 * Anything else (no such job, another user's, another trend's, a full run, not
 * completed, not masked, a database error) leaves the body as it is: no
 * error, and nothing that tells whether the job exists. Mutates
 * `composed.body.faceMasking` (its own copy, from `composeTrendRun`), and drops
 * `composed.body.sourceClip`: a run that follows a masked preview starts masked.
 */
export async function followPreviewMasking(
  composed: ComposedTrendRun,
  opts: {
    userId: string
    trendId: string
    previewJobId: string | undefined
    log?: { warn: (obj: object, msg: string) => void }
  },
): Promise<void> {
  const masking = composed.body.faceMasking
  if (!opts.previewJobId || composed.body.preview || masking?.mode !== "auto") return
  const { data, error } = await supabase
    .from("jobs")
    .select("id, user_id, status, input_data, output_data")
    .is(TRASHED_JOB_COLUMN, null)
    .eq("id", opts.previewJobId)
    .eq("user_id", opts.userId)
    .maybeSingle()
  if (error) {
    opts.log?.warn({ err: error.message }, "trend run: could not read the preview job; masking stays auto")
    return
  }
  const row = isRec(data) ? data : null
  if (!row || row.user_id !== opts.userId || row.status !== "completed") return
  const input = isRec(row.input_data) ? row.input_data : null
  if (!input || input.type !== "cast-swap" || input.preview !== true || input.fullQualityOf != null) return
  if (!isRec(input.trend) || input.trend.id !== opts.trendId) return
  // `privacy`, else the old `faceMasking` (an engine before 0.394.0).
  if (privacyOutcomeOf(row.output_data)?.applied !== true) return
  const previewFill = isRec(input.__faceMasking) ? input.__faceMasking.fill : undefined
  const fill = masking.fill ?? (previewFill === "blur" || previewFill === "depth" ? previewFill : undefined)
  const zone = composed.maskingZoneLeftOut ? previewZone(input.__faceMasking) : undefined
  composed.body.faceMasking = withResolvedZone({
    ...masking,
    mode: "always",
    ...(fill ? { fill } : {}),
    ...(zone !== undefined ? { zone } : {}),
  })
  // This run starts masked: it no longer sends the source clip first.
  delete composed.body.sourceClip
}

/**
 * The zone a preview was masked with, from its stored `__faceMasking`: the
 * zone it carries, `null` (no margins) when it carries `null` or none at all
 * (a preview from before the default margins), or undefined when the stored
 * zone is not a valid one (the caller keeps its own).
 */
function previewZone(stored: unknown): FaceMaskingZone | null | undefined {
  const zone = isRec(stored) ? stored.zone : undefined
  if (zone === undefined || zone === null) return null
  const parsed = faceMaskingZoneSchema.safeParse(zone)
  return parsed.success ? parsed.data : undefined
}

/**
 * The Cast Swap route, reached as the caller through the internal secret —
 * the same shape as the plugin toolkit's `internalRequest` and MCP's
 * `mcpInject`. Caller headers go first so they cannot override the ones this
 * owns; the payload carries no `userId` (the auth hook would prefer it).
 *
 * The spend surface rides along (as routes/3d-scene.ts forwards it): a
 * browser-session request from a consumer surface (the Trends web app) is
 * `x-web-free-mode: true`, so the engine's credit guard holds a payg account
 * to its free pool under free-tier semantics — its own surface check would
 * read false on the internal hop (no Origin). The pool-aware flag replaces a
 * hard `paygSurfaceGuard` block here, as on 3d-scene's paid run.
 *
 * `provenance` is what the run's job carries of the caller's request: its
 * client `origin` and its surface (`source` / `source_detail`, as a row of its
 * own would record it, `requestJobSource`: a run an MCP tool starts through
 * this route stays `mcp`, never the hop's `internal`). It travels in
 * the server-side submission scope, never in the payload (the internal hop
 * ignores a body `origin` / `sessionId`). A trend run is filed in no session.
 * The caller's grant (`callerGrantOf`: an OAuth app's or an MCP session's
 * scopes) rides the same scope, so the engine route and the requests it makes
 * hold the caller to it.
 *
 * STANDING RULE: `payload` is a body the platform composed (`composeTrendRun`),
 * never a user-supplied body passed through. Any internal relay of a caller's
 * body to `/v1/cast-swap` must never forward `trendRun`: that field makes a
 * run a trend run and carries the record the trend routes show of it, so only
 * the platform's own composition may set it.
 */
export async function engineRequest(
  app: FastifyInstance,
  req: FastifyRequest,
  url: string,
  payload: object,
  headers: Record<string, string> = {},
  provenance?: Pick<TrustedJobProvenance, "origin" | "source">,
) {
  const userId = req.userId!
  const webFreeMode = await resolveWebSurfaceFlag(req)
  const carried = provenance
    ? { ...(provenance.origin ? { origin: provenance.origin } : {}), ...(provenance.source ? { source: provenance.source } : {}) }
    : undefined
  const grant = callerGrantOf(req)
  return withJobSubmissionContext({
    userId, method: "POST", url,
    ...(carried ? { provenance: carried } : {}),
    ...(grant !== undefined ? { grant } : {}),
  }, () =>
    app.inject({
      method: "POST",
      url,
      headers: {
        ...headers,
        "x-internal-orchestrator-secret": config.INTERNAL_ORCHESTRATOR_SECRET,
        "x-internal-user-id": userId,
        ...(req.workspaceId ? { [WORKSPACE_HEADER_LOWER]: req.workspaceId } : {}),
        ...(webFreeMode ? { "x-web-free-mode": "true" } : {}),
        "content-type": "application/json",
      },
      // A Pulse trend's length fit, under the key this environment's engine takes.
      payload: withWireLengthKey(payload),
    }),
  )
}

export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

/** The job id of an engine 2xx (bare, or under `data`), or null. */
export function jobIdOf(body: string): string | null {
  const parsed = parseJson(body)
  return isRec(parsed) ? (str(parsed.jobId) ?? (isRec(parsed.data) ? str(parsed.data.jobId) : null)) : null
}

/**
 * An engine refusal, as the engine gave it. ADMIN routes only: an admin
 * authors the hidden data, so the engine's own reason is theirs to see. The
 * public routes answer with `publicRefusal`.
 */
export function relay(reply: FastifyReply, res: { statusCode: number; body: string }) {
  const body = parseJson(res.body)
  if (isRec(body) && isRec(body.error)) return reply.status(res.statusCode).send(body)
  return reply
    .status(res.statusCode >= 500 ? res.statusCode : 502)
    .send({ error: { code: "engine_error", message: "Video Remake answered unexpectedly." } })
}

/**
 * The engine's 400 codes the public routes keep, each with the platform's own
 * fixed text. Any other 400 is `trend_run_rejected`.
 */
const PUBLIC_400: Readonly<Record<string, string>> = {
  clip_out_of_range: "This trend's clip is outside the length a run allows.",
  preview_out_of_range: "This trend's preview runs past the end of its clip.",
  video_unreadable: "This trend's clip could not be read.",
  unsafe_url: "A picture's address is not a public http(s) address.",
  raw_reference_token: "Your details contain a reserved token ({image:, {video: or {audio:).",
  // A run that keeps one person's own face while another takes a new one, on a stored face mask the engine cannot
  // remake for it (the Face chip, decided 2026-11-20).
  role_face_with_stored_mask: "This trend can't keep one person's own face while it gives another a new one. Set Face to new for everyone, or keep every face.",
  // A run in which every role keeps everything from the clip (each chip, the Face chip included, "original"): there
  // is nothing to make.
  roles_keep_everything: "Every person and thing keeps everything from the original, so there is nothing to change: set at least one chip to new.",
  // A Kling 4 trend's own limits (the trend routes refuse a draft and 480p before the engine is asked).
  draft_unsupported: "This trend has no draft: run it at 720p or 1080p.",
  resolution_unsupported: "This trend does not run at that resolution.",
  too_many_images: "This trend's model takes fewer pictures in one run: use fewer pictures per slot.",
  // Every role of a trend run is named (only a direct run's may be unnamed): the trend's own data.
  role_name_required: "A role of this trend has no name.",
}

/**
 * The engine's 400 codes the public routes answer under one of their own: a size the engine does not deliver for the
 * trend's engine choice here (a run read by the size delivered) is the trend's `resolution_unsupported`. Only from an
 * engine that reads trend runs that way (`engineDeliversTrendResolution`): any other engine's refusal reads as before.
 */
const RENAMED_400: Readonly<Record<string, keyof typeof PUBLIC_400>> = {
  resolution_not_offered: "resolution_unsupported",
}

/**
 * The engine's 409 codes the public routes keep, each with the platform's own fixed text, from an engine that reads
 * trend runs by the size delivered (as RENAMED_400). Any other 409 is `trend_run_rejected`.
 */
const PUBLIC_409: Readonly<Record<string, string>> = {
  // A size delivered that cannot be made for this run right now (a run read by the size delivered).
  resolution_unavailable: "This size can't be made for this trend right now. Choose a smaller size, or try again later.",
}

/** The engine's 400 codes it may carry on an issue rather than on the envelope, kept by the public routes. */
const ISSUE_CARRIED_400: ReadonlySet<string> = new Set(["role_face_with_stored_mask", "roles_keep_everything"])

/** The first issue code (`params.code`, else `code`) of `ISSUE_CARRIED_400`, or null. */
function issueCodeOf(issues: unknown): string | null {
  if (!Array.isArray(issues)) return null
  for (const issue of issues) {
    if (!isRec(issue)) continue
    for (const c of [isRec(issue.params) ? issue.params.code : undefined, issue.code]) {
      if (typeof c === "string" && ISSUE_CARRIED_400.has(c)) return c
    }
  }
  return null
}

export const TREND_RUN_REJECTED = { code: "trend_run_rejected", message: "This trend couldn't run with these inputs." } as const

/**
 * An engine refusal on a PUBLIC trend route. The engine validated a body the
 * caller never saw (the source clip, the slots' role names, the references,
 * the trend prompt), so its message and `issues` can name any of them: every
 * reply here is built from fixed text, never from the engine's body.
 *
 *   402                      as given (credits, a workspace cap: the caller's own account)
 *   400 allowlisted code     that code, fixed text (PUBLIC_400)
 *   400 resolution_not_offered  400 resolution_unsupported, fixed text (RENAMED_400; an engine that reads trend
 *                            runs by the size delivered, else trend_run_rejected as before)
 *   400 any other            400 trend_run_rejected
 *   401                      unauthorized
 *   403                      forbidden
 *   404                      not_found (the engine's only 404 is the session)
 *   409 allowlisted code     that code, fixed text (PUBLIC_409: resolution_unavailable; such an engine only)
 *   413                      storage_limit_exceeded
 *   422 job_blocked          job_blocked, fixed text
 *   429                      rate_limited
 *   other 4xx                that status, trend_run_rejected
 *   503 host_too_old         503 engine_unsupported
 *   503 estimate_unavailable 503 estimate_unavailable
 *   any other (5xx, no JSON) 502 engine_error
 */
export function publicRefusal(reply: FastifyReply, res: { statusCode: number; body: string }) {
  const body = parseJson(res.body)
  const error = isRec(body) && isRec(body.error) ? body.error : null
  const code = error ? str(error.code) : null
  const send = (status: number, c: string, message: string) => reply.status(status).send({ error: { code: c, message } })
  const status = res.statusCode
  // The size refusals of an engine that reads trend runs by the size delivered; any other engine's, as before.
  const sizes = loadedEngineDeliversTrendResolution()

  if (error && status === 402) return reply.status(402).send(body)
  if (error && status >= 400 && status < 500) {
    if (status === 400) {
      if (code && Object.hasOwn(PUBLIC_400, code)) return send(400, code, PUBLIC_400[code]!)
      if (sizes && code && Object.hasOwn(RENAMED_400, code)) return send(400, RENAMED_400[code]!, PUBLIC_400[RENAMED_400[code]!]!)
      // A code the engine carries on an issue (`issues[i].params.code`, or `issues[i].code`) instead of the envelope.
      const carried = issueCodeOf(error.issues)
      if (carried) return send(400, carried, PUBLIC_400[carried]!)
      return send(400, TREND_RUN_REJECTED.code, TREND_RUN_REJECTED.message)
    }
    if (status === 401) return send(401, "unauthorized", "Authentication required")
    if (status === 403) return send(403, "forbidden", "This run is not available to your account.")
    if (status === 404) return send(404, "not_found", "Session not found")
    if (sizes && status === 409 && code && Object.hasOwn(PUBLIC_409, code)) return send(409, code, PUBLIC_409[code]!)
    if (status === 413) return send(413, "storage_limit_exceeded", "Your storage is full. Free some space and try again.")
    if (status === 422 && code === "job_blocked") return send(422, "job_blocked", "This run was blocked by the job policy.")
    if (status === 429) return send(429, "rate_limited", "Too many requests. Try again shortly.")
    return send(status, TREND_RUN_REJECTED.code, TREND_RUN_REJECTED.message)
  }
  if (status === 503 && code === "host_too_old") {
    return send(503, "engine_unsupported", "Trends are not available on this platform version yet.")
  }
  if (status === 503 && code === "estimate_unavailable") {
    return send(503, "estimate_unavailable", "The price can't be quoted right now. Try again shortly.")
  }
  return send(502, "engine_error", "Video Remake answered unexpectedly.")
}

/**
 * A route's catch-all: a database without the trend tables (migration 549 not
 * applied yet — staging runs ahead of main) is 503 `not_available`, as
 * `routes/jobs.ts` answers for ratings; anything else is a 500.
 */
export function unavailableOrInternal(reply: FastifyReply, req: FastifyRequest, e: unknown, what: string) {
  if (e instanceof TrendsUnavailableError || isMissingTableError(e as { code?: string | null } | null)) {
    return reply.status(503).send({ error: { code: "not_available", message: "Trends are not available on this server yet." } })
  }
  return sendInternalError(reply, req, e, what)
}
