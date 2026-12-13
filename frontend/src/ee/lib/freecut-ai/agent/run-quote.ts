/**
 * The quote of an agent's Edit with AI run, as the tab answers `run_quote`:
 * on which video, what the run will do (each step and the built-in agent that
 * does it), what it cannot do and why, what was done already on this video and
 * is not done again, and each paid part with what it needs. The tab states no
 * figure: the server prices every part from what it needs (`{ part, price }`),
 * so a quote is the same run the person would get from the cards, priced the
 * way their price line is.
 *
 * Each part names the credit id the job's own route reserves under, and how
 * many times: the server holds the part's jobs to that price, and refuses a job
 * of the run that does not fit (`run_part_refused`). Where a route prices by
 * length, the id is the most the run's job can be held for: a route that
 * measures the video itself is quoted half a second longer than the editor
 * says (`MEASURE_MARGIN_MS`).
 *
 * The face tracking the phone version, the speaker layout and vertical clips
 * need is ONE job, whichever of them the run makes: it is one part (`faces`),
 * quoted once, so the person's limit is debited what the run can really cost
 * (decided 2026-12-13). The person's own price line is unchanged.
 */
import { DEFAULT_SUNO_MODEL } from "@nodaro/shared/models"
import { sunoCreditType, startedLengthUnits, videoToVideoBilledSeconds, videoToVideoClipRateOf, WAN_VIDEOEDIT_FLOOR_CREDIT_ID, isClipPricedV2vProvider } from "@nodaro/shared/credits"
import { editPlanReserveCreditId } from "@nodaro/shared/edl"
import { SPEAKER_FRAMES_CREDIT_ID, speakerFramesBareVideoFrames, speakerFramesBlocks } from "@nodaro/render-rules"
import { unitQuoteIdFor } from "@/lib/unit-quote"
import { ABILITY_OF, listensFor, type AgentId } from "../abilities"
import type { EditStep } from "../edit-plan"
import { BROLL_IMAGE_MODEL, brollCount } from "../run/broll"
import { CREATIVE_EFFORT, CREATIVE_MODEL } from "../run/creative"
import { LISTEN_PROVIDER } from "../run/listen"
import { PACK_RATE_ID, packUnits } from "../run/pack"
import { PICTURE_MAX_SECONDS, PICTURE_MAX_SHOTS, PICTURE_MODEL } from "../run/picture"
import type { AgentRunPlan } from "./run-plan"

export type QuotePartCode = "read" | "choose" | "listen" | "pack" | "mistakes" | "music" | "broll" | "picture" | "faces" | "cameras"

/**
 * The job routes each quoted part is started on: the server's part → route
 * table (`backend/src/ee/lib/editor-agent/run-parts.ts`) read the other way,
 * held equal to it by `run-job-label-guard.test.ts`.
 */
export const QUOTE_PART_ROUTES: Readonly<Record<QuotePartCode, readonly string[]>> = {
  read: ["/v1/llm/structured"],
  choose: ["/v1/llm/structured"],
  listen: ["/v1/transcribe"],
  pack: ["/v1/podcast-pack"],
  mistakes: ["/v1/edit-plan"],
  music: ["/v1/suno/generate"],
  broll: ["/v1/generate-image"],
  picture: ["/v1/trim-video", "/v1/video-to-video"],
  faces: ["/v1/speaker-frames"],
  cameras: ["/v1/camera-switch"],
}

export type PartPrice =
  | { readonly kind: "llm"; readonly model: string; readonly effort?: string }
  | { readonly kind: "fixed"; readonly items: ReadonlyArray<{ readonly creditId: string; readonly count: number }> }

export interface TabQuoteAnswer {
  readonly video: { readonly mediaId: string; readonly name: string; readonly seconds: number } | null
  readonly willDo: ReadonlyArray<{ readonly step: EditStep; readonly agent: AgentId }>
  readonly cannot: ReadonlyArray<{ readonly step: EditStep; readonly why: string }>
  readonly alreadyDone: readonly EditStep[]
  readonly parts: ReadonlyArray<{ readonly part: QuotePartCode; readonly price: PartPrice }>
}

/** What the quote is made from: the video, what the panel knows of it, and what the editor can do. */
export interface QuoteFacts {
  readonly video: { readonly mediaId: string; readonly name: string; readonly seconds: number }
  readonly capabilities: readonly string[]
  /** Other cameras of this video the run can switch to (videos on the timeline the panel has an address for). */
  readonly otherCameras: number
  /** The video was listened to already: listening is paid once per video. */
  readonly heard: boolean
  /** Steps done on this video that are not done again. */
  readonly locked: readonly EditStep[]
  /** The phone version's framing is known already: vertical clips need no face tracking of their own. */
  readonly framed: boolean
  /** Edit Plan is charged per started minute on this server (`editPlanPerMinuteReported`). */
  readonly perMinute: boolean
  /** The charged prices of the two ids a changed shot can be held under, once known (the panel's price list). */
  readonly pictureRows: { readonly floor?: number; readonly rate?: number }
}

const MUSIC_CREDIT_ID = sunoCreditType(DEFAULT_SUNO_MODEL, "suno-generate")
const CAMERA_SWITCH_ID = "camera-switch"
/**
 * Trim Video is charged per started five seconds of what it keeps (`end − start`
 * of the request), counted on whole milliseconds (`startedLengthUnits`, the
 * route's own rule): the changed shot is at most `PICTURE_MAX_SECONDS`, so the
 * units quoted are the units its route holds, whatever second the shot starts on.
 */
const TRIM_ID = "trim-video"
const TRIM_UNIT_SECONDS = 5
export const PICTURE_TRIM_UNITS = startedLengthUnits(PICTURE_MAX_SECONDS, TRIM_UNIT_SECONDS)
/**
 * How much longer than the editor says a route may measure a video (its file's
 * own length: 60.02 s for a 60 s video, say). The parts priced per started
 * unit of the video's length (the podcast pack per 15 s, the edit plan per
 * minute, the face tracking per block of sampled frames) are quoted at the
 * editor's length and this much more, so a job measured up to half a second
 * longer still fits its part: one unit more than quoted would be refused. What
 * a part does not use goes back to the limit once the run's jobs have settled.
 */
export const MEASURE_MARGIN_MS = 500
/** The length a part priced per unit of length is quoted at: whole milliseconds, plus the margin. */
export const quotedLengthSeconds = (seconds: number): number => (Math.round(seconds * 1000) + MEASURE_MARGIN_MS) / 1000
const PACK_STEPS: readonly EditStep[] = ["clips", "trailer", "chapters"]
const CHOOSES: readonly EditStep[] = ["broll", "titles", "zoom"]

/** A whole run's id of a rate: the rate itself for one unit, else `<rate>:<units>u` (what the server prices and the route holds). */
const wholeRun = (rateId: string, units: number): string => unitQuoteIdFor(rateId, units) ?? rateId
const fixed = (creditId: string, count = 1): PartPrice => ({ kind: "fixed", items: [{ creditId, count }] })

/**
 * The id a changed shot's video job is held under, at its longest: a model
 * priced by its clip's length is charged the larger of its flat row and its
 * rate, so the one with the higher charged price is the ceiling. Unknown while
 * either price is not loaded.
 */
export function pictureCreditId(rows: QuoteFacts["pictureRows"]): string | undefined {
  if (!isClipPricedV2vProvider(PICTURE_MODEL)) return PICTURE_MODEL
  const rate = pictureRateId()
  if (!rate) return PICTURE_MODEL
  if (rows.floor === undefined || rows.rate === undefined) return undefined
  return rows.rate > rows.floor ? rate : WAN_VIDEOEDIT_FLOOR_CREDIT_ID
}

/** The whole-shot id of the changed shot's rate, at its longest (none for a model with no rate). */
export function pictureRateId(): string | undefined {
  if (!isClipPricedV2vProvider(PICTURE_MODEL)) return undefined
  const rate = videoToVideoClipRateOf(PICTURE_MODEL, undefined)
  if (!rate) return undefined
  return wholeRun(rate.rateId, videoToVideoBilledSeconds(PICTURE_MODEL, PICTURE_MAX_SECONDS, "0") / rate.rateSeconds)
}

/** Why a step of the plan cannot run here, or null. */
function whyNot(step: EditStep, facts: QuoteFacts): string | null {
  if (ABILITY_OF[step].needs === "edit-ops-2" && !facts.capabilities.includes("edit-ops-2")) return "editor_update"
  if (step === "cameras" && facts.otherCameras === 0) return "no_second_camera"
  return null
}

/** The quote of `plan` on the video `facts` describe; `quote_unavailable` while a price it needs is not loaded yet. */
export function quoteOf(plan: AgentRunPlan, facts: QuoteFacts): TabQuoteAnswer | "quote_unavailable" {
  const { seconds } = facts.video
  if (!(seconds > 0)) return "quote_unavailable"
  const alreadyDone = plan.steps.filter((step) => !ABILITY_OF[step].again && facts.locked.includes(step))
  const open = plan.steps.filter((step) => !alreadyDone.includes(step))
  const cannot = open.flatMap((step) => {
    const why = whyNot(step, facts)
    return why ? [{ step, why }] : []
  })
  const will = open.filter((step) => !cannot.some((c) => c.step === step))
  const parts: Array<TabQuoteAnswer["parts"][number]> = []
  if (!facts.heard && listensFor(will)) parts.push({ part: "listen", price: fixed(LISTEN_PROVIDER) })
  if (will.some((step) => CHOOSES.includes(step))) parts.push({ part: "choose", price: { kind: "llm", model: CREATIVE_MODEL, ...(CREATIVE_EFFORT ? { effort: CREATIVE_EFFORT } : {}) } })
  // Measured by their routes: quoted with the margin a measure may add (the video's own length is reported as it is).
  const measured = quotedLengthSeconds(seconds)
  if (will.some((step) => PACK_STEPS.includes(step))) parts.push({ part: "pack", price: fixed(wholeRun(PACK_RATE_ID, packUnits(measured))) })
  const tracking = wholeRun(SPEAKER_FRAMES_CREDIT_ID, speakerFramesBlocks(speakerFramesBareVideoFrames(measured)))
  for (const step of will) {
    if (step === "mistakes") parts.push({ part: "mistakes", price: fixed(editPlanReserveCreditId("tighten", "economy", measured, facts.perMinute)) })
    else if (step === "music") parts.push({ part: "music", price: fixed(MUSIC_CREDIT_ID) })
    else if (step === "broll") parts.push({ part: "broll", price: fixed(BROLL_IMAGE_MODEL, brollCount(seconds, plan.brollCount)) })
    else if (step === "picture") {
      const video = pictureCreditId(facts.pictureRows)
      if (!video) return "quote_unavailable"
      const shots = Math.min(PICTURE_MAX_SHOTS, Math.max(1, plan.pictureShots ?? 1))
      parts.push({ part: "picture", price: { kind: "fixed", items: [{ creditId: wholeRun(TRIM_ID, PICTURE_TRIM_UNITS), count: shots }, { creditId: video, count: shots }] } })
    } else if (step === "phone" || step === "layout" || (step === "clips" && !facts.framed)) {
      // One face-tracking job for all of them (vertical clips need it only while the phone framing is not known yet).
      if (!parts.some((p) => p.part === "faces")) parts.push({ part: "faces", price: fixed(tracking) })
    } else if (step === "cameras") parts.push({ part: "cameras", price: fixed(CAMERA_SWITCH_ID) })
  }
  return {
    video: { mediaId: facts.video.mediaId, name: facts.video.name.slice(0, 255), seconds: Math.min(86_400, seconds) },
    willDo: will.map((step) => ({ step, agent: ABILITY_OF[step].agent })),
    cannot,
    alreadyDone,
    parts,
  }
}

/** Whether a quote's parts are the same as the parts the server priced for it (same codes, same needs, same order). */
export function sameParts(mine: TabQuoteAnswer["parts"], priced: ReadonlyArray<{ readonly part: string; readonly price: unknown }>): boolean {
  if (mine.length !== priced.length) return false
  return mine.every((part, i) => part.part === priced[i]!.part && canonical(part.price) === canonical(priced[i]!.price))
}

/** JSON with its keys in one order at every depth. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined)
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`
  }
  return JSON.stringify(value)
}
