import { GEMINI_OMNI_12_MAX_SOURCE_SEC, geminiOmniBillsSourceClip, geminiOmniEditSec, isGeminiOmniPerSecondProvider, isGeminiOmniProvider, videoSourceTrimMaxSec } from "@nodaro/shared/models"
import { CONTAINER_OVERHANG_SEC } from "@nodaro/shared/video"

/** A request's trim of its source clip, as the routes and the DAG carry it. */
export interface VideoSourceTrim {
  start?: unknown
  end?: unknown
}

/** The stretch of its source clip a Gemini Omni edit sends and bills (`geminiOmniBillsSourceClip`). */
export interface GeminiOmniSourceWindow {
  startSec: number
  endSec: number
  /** `endSec - startSec`; not above 0 when the trim starts past the clip's end. */
  spanSec: number
  /** Whether the clip has to be cut to send this stretch. */
  cut: boolean
}

const wholeSeconds = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : undefined

/** A probed length, or undefined where the probe gave none. */
const measuredSeconds = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined

/** What a file can read past its real length: less than this left of a clip is nothing left of it. */
const HAIR_SEC = 0.05

/**
 * The window a source clip is sent in, at most the widest `provider` edits
 * (`videoSourceTrimMaxSec`). KIE's 1.2 schema takes a plain URL of at most
 * {@link GEMINI_OMNI_12_MAX_SOURCE_SEC} seconds and has no trim fields. The one
 * of Gemini Omni Video and Flash 1.1 takes a longer file and a window of it, and
 * bills the length of the video it is given. So for all of them the node's trim,
 * and the cut to that limit, happen on our side: what is sent is what is priced.
 *
 * `clipSec` is the probed length. Unknown (no probe, an unreadable clip), the
 * window runs to the limit, which is the most the run can bill. On Gemini Omni
 * Video and Flash 1.1 that clip is cut to it, since KIE would bill whatever
 * length it finds; on 1.2, where KIE refuses a longer clip itself, one with no
 * trim is sent as it is.
 *
 * `pricedClipSec` is the length the run was priced on, given where the clip is
 * measured again to be sent: the window never runs past it, so a clip that
 * reads longer by then is cut to the seconds that were paid for.
 */
export function geminiOmniSourceWindow(args: { provider: string; clipSec?: unknown; pricedClipSec?: unknown; trim?: VideoSourceTrim }): GeminiOmniSourceWindow {
  const limitSec = videoSourceTrimMaxSec(args.provider)
  const startSec = Math.max(0, wholeSeconds(args.trim?.start) ?? 0)
  const rawEnd = wholeSeconds(args.trim?.end)
  const wantedEnd = rawEnd === undefined ? undefined : Math.max(rawEnd, startSec + 1)
  const clipSec = measuredSeconds(args.clipSec)
  const pricedClipSec = measuredSeconds(args.pricedClipSec)
  const endSec = Math.min(
    wantedEnd ?? Number.POSITIVE_INFINITY,
    startSec + limitSec,
    clipSec ?? Number.POSITIVE_INFINITY,
    pricedClipSec ?? Number.POSITIVE_INFINITY,
  )
  // Over the length KIE refuses (1.2) is always a cut. Else a container that
  // reads a hair past the requested end is not worth one.
  const refused = clipSec !== undefined && isGeminiOmniPerSecondProvider(args.provider) && clipSec > limitSec
  const cut = clipSec !== undefined
    ? startSec > 0 || refused || endSec < clipSec - HAIR_SEC
    : startSec > 0 || wantedEnd !== undefined || pricedClipSec !== undefined || !isGeminiOmniPerSecondProvider(args.provider)
  return { startSec, endSec, spanSec: endSec - startSec, cut }
}

/**
 * The whole seconds a Gemini Omni edit renders: the stretch of its source clip
 * that it edits, whatever length the request names. `clipsSec` is the platform's
 * own measurement of the clip (`probeAndCheckRefVideoDurations`), so a run is
 * never judged on a length its caller states; a clip that could not be read
 * counts as the longest stretch the model edits. Undefined for a run that edits
 * no clip and for every other model: those render the length they ask for.
 */
export function geminiOmniEditedSec(args: { provider: string | undefined; clipsSec: readonly number[] | undefined; trim?: VideoSourceTrim }): number | undefined {
  const { provider, clipsSec, trim } = args
  if (!provider || !isGeminiOmniProvider(provider) || !clipsSec || clipsSec.length === 0) return undefined
  return geminiOmniEditSec(provider, geminiOmniSourceWindow({ provider, clipSec: clipsSec[0], trim }).spanSec)
}

/**
 * Why a Gemini Omni edit's trim leaves nothing to edit: it starts where the
 * source clip has ended. The routes and the workflow run ask it as soon as the
 * clip is measured, before anything is held, and the runner once more on the
 * clip it is about to send. Undefined while something is left, and for a clip
 * nobody could measure (the run is held at the worst case).
 */
export function geminiOmniTrimProblem(args: { provider: string | undefined; clipSec?: unknown; pricedClipSec?: unknown; trim?: VideoSourceTrim }): string | undefined {
  const { provider } = args
  if (!provider || !isGeminiOmniProvider(provider)) return undefined
  const { startSec, endSec, spanSec } = geminiOmniSourceWindow({ ...args, provider })
  if (startSec === 0 || spanSec > HAIR_SEC) return undefined
  return `The trim starts at ${startSec} s, but the source clip is ${Math.round(endSec * 10) / 10} s long. Start the trim earlier, or use a longer clip.`
}

/** Held off the limit: a 15 s cut measures 15.015 s at 29.97 fps. */
const LIMIT_CUT_MARGIN_SEC = 0.1

/** Where to end the cut, so a window at the length KIE refuses to go past (1.2) stays inside it. */
export function geminiOmniCutEndSec(provider: string, window: GeminiOmniSourceWindow): number {
  return isGeminiOmniPerSecondProvider(provider) && window.spanSec >= GEMINI_OMNI_12_MAX_SOURCE_SEC
    ? window.startSec + GEMINI_OMNI_12_MAX_SOURCE_SEC - LIMIT_CUT_MARGIN_SEC
    : window.endSec
}

/**
 * The seconds each probed clip bills on a Gemini Omni edit, after the trim and
 * the limit: NaN for a clip that could not be read and has no trim end to size
 * it, which the billing counts as the worst case. Every other provider's
 * durations pass through unchanged.
 */
export function videoRefBilledDurations(
  provider: string,
  durationsSec: readonly number[],
  trim: VideoSourceTrim | undefined,
): readonly number[] {
  if (!geminiOmniBillsSourceClip(provider)) return durationsSec
  return durationsSec.map((clipSec) =>
    Number.isFinite(clipSec) && clipSec > 0 || wholeSeconds(trim?.end) !== undefined
      ? geminiOmniSourceWindow({ provider, clipSec, trim }).spanSec
      : Number.NaN)
}

/** The rung of the 3–15 s ladder a length bills at. A delivered clip reads a hair over its nominal length. */
export function geminiOmni12LadderSec(sec: number): number {
  return Math.min(GEMINI_OMNI_12_MAX_SOURCE_SEC, Math.max(3, Math.ceil(sec - CONTAINER_OVERHANG_SEC)))
}
