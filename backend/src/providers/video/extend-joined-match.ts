/**
 * An answer that may carry the clip it was sent (Muse Video 2.0,
 * `extend-joined-return.ts`), read and cut with the smart-cut matcher, the
 * one Combine Videos uses (decided 2026-12-21). The matcher is asked where the
 * SOURCE'S LAST FRAME turns up in the answer (`SourceEndingSearch`,
 * `extend-join-search.ts`): a new-only answer continues from it, so it is near
 * the answer's start; a sent-clip-first answer replays the sent clip first, so
 * its copy of that frame is where the sent clip ends. Nothing here generates
 * again: a search that fails or finds nothing leaves the reading and the cut
 * as they are without the matcher, logged.
 *
 * **Which kind of answer** (`readJoinedAnswer`). The opening frames
 * (`readReturnedClip`) are the first, cheap decider. Only when they do not
 * settle it is the matcher asked, at two places: the answer's first
 * {@link START_SEARCH_FRAMES} frames, and {@link JOIN_SEARCH_SEC} either side
 * of where the sent clip would end (the seconds sent, measured).
 *
 * | Opening frames | Length | Matcher (where asked): the source's last frame found | Read as | Decided by |
 * |---|---|---|---|---|
 * | sent clip first | sent + added | not asked | sent clip first | frames |
 * | new seconds alone | at most added + `newOnlyPastSec` | not asked | new seconds alone | frames |
 * | undecided, or clear but the length disagrees | any | no matcher registered, or no picture | as without the matcher: the frames when clear, else the length | frames / length |
 * | the same | any | at the start only | new seconds alone | smart cut |
 * | the same | any | around the join only | sent clip first | smart cut |
 * | the same | any | at both, the start's at least {@link MATCH_MARGIN_DB} dB closer | new seconds alone | smart cut |
 * | the same | any | at both, the join's at least {@link MATCH_MARGIN_DB} dB closer | sent clip first | smart cut |
 * | the same | any | at both, within {@link MATCH_MARGIN_DB} dB | as without the matcher | frames / length |
 * | the same | any | at neither (or a search failed) | as without the matcher, `[ALERT]` | frames / length |
 *
 * "Found" is the matcher's own genuine match (`matched`). A window that lies
 * past the answer's end (a new-only answer shorter than the seconds sent) is
 * a place where nothing is found. A reading its length does not fit is still
 * logged with an `[ALERT]` by the caller, as before.
 *
 * **Where a sent-clip-first answer is cut** (`joinCut`). Its new part starts
 * after the answer's copy of the source's last frame:
 *
 * | Join search | Cut |
 * |---|---|
 * | no matcher registered | at the seconds sent (by time), as before |
 * | failed | at the seconds sent, `[ALERT]` |
 * | no genuine match in the window | at the seconds sent, `[ALERT]` |
 * | a genuine match at the frame the seconds sent end on | at the seconds sent (the same frame) |
 * | a genuine match elsewhere, at least {@link MATCH_MARGIN_DB} dB closer than that frame | after the matched frame |
 * | a genuine match elsewhere, less than {@link MATCH_MARGIN_DB} dB closer (a still or look-alike shot, where every frame matches about as well) | at the seconds sent |
 *
 * The new seconds the run checks and delivers are the answer's picture after
 * the cut. The charge is never read from the cut: it is the seconds returned.
 */
import { FRAME_MARGIN_DB, IDENTICAL_DB, readingAs, readReturnedClip, type OpeningComparison, type ReturnedClipLengths, type ReturnedClipReading } from "./extend-joined-return.js"

/** The answer's first frames searched for a new-only answer's continuation (the stitch's own 8-frame window). */
export const START_SEARCH_FRAMES = 8
/** How far either side of where the sent clip would end the join is searched, in seconds: a re-rendered clip about a second longer or shorter than sent. */
export const JOIN_SEARCH_SEC = 1
/** The most answer frames searched either side of that place (a second at 60 fps): bounds the work on an unusually fast answer. */
export const JOIN_SEARCH_MAX_FRAMES = 60
/** One place's match must beat the other's by this much, in dB, to decide (the frames' own margin). */
export const MATCH_MARGIN_DB = FRAME_MARGIN_DB

/** A stretch of the answer's picture, frames [from, to), counted at its own rate from its first frame. */
export interface FrameWindow {
  readonly from: number
  readonly to: number
}

/** The matcher's best place in a window for the source's last frame. */
export interface PlaceMatch {
  /** True: the matcher's genuine match. */
  readonly matched: boolean
  /** Its score, in dB (identical frames: Infinity). */
  readonly psnrDb: number
  /** The answer's frame it matched, counted from the answer's first frame at its own rate. */
  readonly frame: number
}

/** Where the source's last frame is in the answer, by the smart-cut matcher (`extend-join-search.ts`). Throws when a search fails. */
export interface SourceEndingSearch {
  find(window: FrameWindow): Promise<PlaceMatch>
}

/** The answer's frames at its own rate. */
export const answerFrames = (returnedSec: number, fps: number): number => Math.round(returnedSec * fps)

/**
 * The answer's frame the time-based cut keeps first: the first at or after the
 * seconds sent (`cutNativeExtension` keeps every frame from that time on).
 */
export const firstKeptByTime = (sentSec: number, fps: number): number => Math.ceil(sentSec * fps - 1e-6)

/** The answer's first frames, where a new-only answer continues the source (pure); undefined for an answer of no frames. */
export function startWindow(frames: number): FrameWindow | undefined {
  return frames > 0 ? { from: 0, to: Math.min(START_SEARCH_FRAMES, frames) } : undefined
}

/**
 * Where the sent clip would end in a sent-clip-first answer (pure): its copy of
 * the source's last frame, by the time-based cut (`expected`, the frame before
 * the first one it keeps), and the window searched around it,
 * {@link JOIN_SEARCH_SEC} either side (at most {@link JOIN_SEARCH_MAX_FRAMES}
 * frames), held to the answer's frames; no window when none of it is inside.
 */
export function joinWindow(sentSec: number, fps: number, frames: number): { expected: number; window: FrameWindow | undefined } {
  const expected = firstKeptByTime(sentSec, fps) - 1
  const reach = Math.min(JOIN_SEARCH_MAX_FRAMES, Math.ceil(JOIN_SEARCH_SEC * fps))
  const from = Math.max(0, expected - reach)
  const to = Math.min(frames, expected + reach + 1)
  return { expected, window: to > from ? { from, to } : undefined }
}

/** A match's score for comparing (Infinity counted as identical frames, `IDENTICAL_DB`). */
const scoreOf = (m: PlaceMatch): number => (Number.isFinite(m.psnrDb) ? Math.min(m.psnrDb, IDENTICAL_DB) : IDENTICAL_DB)

/** What the matcher says of the kind of answer, from its two places (undefined: not searched, or nothing to search). */
export type MatcherVerdict = "new-only" | "sent-clip-first" | "too close" | "neither"

/** The table's matcher rows (pure): one place found decides; both, the closer by the margin; else nothing. */
export function matcherVerdict(atStart: PlaceMatch | undefined, atJoin: PlaceMatch | undefined): MatcherVerdict {
  const start = atStart?.matched === true
  const joined = atJoin?.matched === true
  if (start && !joined) return "new-only"
  if (joined && !start) return "sent-clip-first"
  if (!start || !joined) return "neither"
  if (scoreOf(atStart!) >= scoreOf(atJoin!) + MATCH_MARGIN_DB) return "new-only"
  if (scoreOf(atJoin!) >= scoreOf(atStart!) + MATCH_MARGIN_DB) return "sent-clip-first"
  return "too close"
}

/** Whether the opening frames settle the reading without the matcher: they decide, and the length agrees. */
export const framesSettle = (reading: ReturnedClipReading): boolean => reading.decidedBy === "frames" && reading.lengthAgrees

/** The reading after the matcher (pure): its verdict when it decides, else the reading without it. */
export function readWithMatcher(head: ReturnedClipReading, verdict: MatcherVerdict, lengths: ReturnedClipLengths): ReturnedClipReading {
  if (verdict !== "new-only" && verdict !== "sent-clip-first") return head
  return readingAs(verdict === "sent-clip-first", "smart cut", head.frames, lengths)
}

/** Where a sent-clip-first answer's new part starts, in seconds of its picture, and why there. */
export interface JoinCut {
  /** Where the cut is made (`cutNativeExtension`, from the picture's start): half a frame before the first frame kept, so a rounded time keeps it. */
  readonly startSec: number
  /** Where the new part begins: what its new seconds are counted from. */
  readonly keptFromSec: number
  /** "time": at the seconds sent; "match": after the matched frame. */
  readonly by: "time" | "match"
  /** Which row of the cut table chose it. */
  readonly why: "no search" | "no match" | "at the expected frame" | "clearer match" | "not clearer"
}

/**
 * The cut table (pure). `atJoin`: the window's search (undefined: no matcher,
 * failed, or no window); `atExpected`: the expected frame's own score, asked
 * only when the match is elsewhere (undefined: failed).
 */
export function joinCut(args: { sentSec: number; fps: number; expected: number; atJoin: PlaceMatch | undefined; atExpected: PlaceMatch | undefined }): JoinCut {
  const { sentSec, fps, expected, atJoin, atExpected } = args
  const byTime = (why: JoinCut["why"]): JoinCut => ({ startSec: sentSec, keptFromSec: sentSec, by: "time", why })
  if (atJoin === undefined) return byTime("no search")
  if (!atJoin.matched) return byTime("no match")
  if (atJoin.frame === expected) return byTime("at the expected frame")
  if (atExpected === undefined || scoreOf(atJoin) < scoreOf(atExpected) + MATCH_MARGIN_DB) return byTime("not clearer")
  const keep = atJoin.frame + 1
  return { startSec: (keep - 0.5) / fps, keptFromSec: keep / fps, by: "match", why: "clearer match" }
}

/** An answer read and, when it carries the sent clip, where it is cut; with what the matcher said, for the log. */
export interface JoinedAnswer {
  readonly reading: ReturnedClipReading
  /** A sent-clip-first reading's cut; undefined for a new-only one. */
  readonly cut: JoinCut | undefined
  /** The matcher's verdict on the kind of answer; undefined when it was not asked. */
  readonly verdict: MatcherVerdict | undefined
  readonly atStart: PlaceMatch | undefined
  readonly atJoin: PlaceMatch | undefined
  readonly atExpected: PlaceMatch | undefined
  /** The `[ALERT]` lines the caller logs: a search that failed, a matcher that found nothing. */
  readonly alerts: readonly string[]
}

/** A match as the log says it: "frame 95, 48.0 dB" (genuine) or "best frame 40, 18.2 dB, no match". */
export function saidMatch(m: PlaceMatch | undefined): string {
  if (m === undefined) return "not searched"
  const db = Number.isFinite(m.psnrDb) ? `${m.psnrDb.toFixed(1)} dB` : "identical"
  return m.matched ? `frame ${m.frame}, ${db}` : `best frame ${m.frame}, ${db}, no match`
}

/**
 * Read an answer and place its cut, as the two tables in this module's header
 * set out. `search` undefined (no matcher registered) gives exactly the
 * reading and the cut without the matcher. Never throws for a search: a
 * failed one is an `[ALERT]` line and counts as nothing found.
 */
export async function readJoinedAnswer(args: ReturnedClipLengths & {
  comparison: OpeningComparison | undefined
  search: SourceEndingSearch | undefined
}): Promise<JoinedAnswer> {
  const { comparison, search, ...lengths } = args
  const { returnedSec, sentSec, fps } = lengths
  const head = readReturnedClip({ comparison, ...lengths })
  if (search === undefined || returnedSec === undefined || !(returnedSec > 0)) {
    const cut = head.carriesSentClip ? joinCut({ sentSec, fps, expected: -1, atJoin: undefined, atExpected: undefined }) : undefined
    return { reading: head, cut, verdict: undefined, atStart: undefined, atJoin: undefined, atExpected: undefined, alerts: [] }
  }
  const alerts: string[] = []
  const find = async (window: FrameWindow | undefined, place: string): Promise<PlaceMatch | undefined> => {
    if (window === undefined) return undefined
    try {
      return await search.find(window)
    } catch (err) {
      alerts.push(`the smart cut could not search ${place} (frames ${window.from}-${window.to - 1}): ${err instanceof Error ? err.message : String(err)}`)
      return undefined
    }
  }
  const frames = answerFrames(returnedSec, fps)
  const join = joinWindow(sentSec, fps, frames)
  let reading = head
  let verdict: MatcherVerdict | undefined
  let atStart: PlaceMatch | undefined
  let atJoin: PlaceMatch | undefined
  let joinSearched = false
  if (!framesSettle(head)) {
    atStart = await find(startWindow(frames), "the answer's start")
    atJoin = await find(join.window, "around the join")
    joinSearched = true
    verdict = matcherVerdict(atStart, atJoin)
    reading = readWithMatcher(head, verdict, lengths)
    if (verdict === "neither") {
      alerts.push(`the smart cut found the source's last frame neither at the answer's start (${saidMatch(atStart)}) nor around the join (${saidMatch(atJoin)}), so it is read as without it`)
    }
  }
  if (!reading.carriesSentClip) return { reading, cut: undefined, verdict, atStart, atJoin, atExpected: undefined, alerts }
  if (!joinSearched) atJoin = await find(join.window, "around the join")
  const elsewhere = atJoin?.matched === true && atJoin.frame !== join.expected
  const atExpected = elsewhere ? (join.expected >= 0 && join.expected < frames ? await find({ from: join.expected, to: join.expected + 1 }, "the frame the seconds sent end on") : { matched: false, psnrDb: 0, frame: join.expected }) : undefined
  const cut = joinCut({ sentSec, fps, expected: join.expected, atJoin, atExpected })
  if (cut.why === "no match") alerts.push(`the smart cut found no match for the source's last frame around the join (${saidMatch(atJoin)}), so it is cut at the seconds sent`)
  const newSec = returnedSec - cut.keptFromSec
  return { reading: { ...reading, newSec: newSec > 0 ? newSec : undefined }, cut, verdict, atStart, atJoin, atExpected, alerts }
}
