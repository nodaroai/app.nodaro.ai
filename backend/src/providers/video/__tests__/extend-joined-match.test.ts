/**
 * An answer that may carry the clip it was sent, read and cut with the
 * smart-cut matcher (`../extend-joined-match.ts`, decided 2026-12-21): every
 * row of its two tables, with a search stand-in that answers each window as
 * the test sets out (where the matcher found the source's last frame). The
 * real search, with real ffmpeg, is in `extend-join-search.test.ts`.
 */
import { describe, it, expect } from "vitest"
import {
  answerFrames,
  firstKeptByTime,
  framesSettle,
  joinCut,
  joinWindow,
  JOIN_SEARCH_MAX_FRAMES,
  MATCH_MARGIN_DB,
  matcherVerdict,
  readJoinedAnswer,
  START_SEARCH_FRAMES,
  startWindow,
  type FrameWindow,
  type PlaceMatch,
  type SourceEndingSearch,
} from "../extend-joined-match.js"
import { readReturnedClip, type OpeningComparison } from "../extend-joined-return.js"

const SENT_CLIP_FIRST: OpeningComparison = { openingDb: 35, continuationDb: 10 }
const NEW_ONLY: OpeningComparison = { openingDb: 10, continuationDb: 35 }
const UNDECIDED: OpeningComparison = { openingDb: 40, continuationDb: 40 }

const found = (frame: number, psnrDb: number): PlaceMatch => ({ matched: true, psnrDb, frame })
const notFound = (frame: number, psnrDb = 17): PlaceMatch => ({ matched: false, psnrDb, frame })

/**
 * A search that answers the answer's start, the join's window and a single
 * frame as given, and records every window it was asked for. A place given as
 * an Error fails its search.
 */
function searchOf(places: { start?: PlaceMatch | Error; join?: PlaceMatch | Error; frame?: (n: number) => PlaceMatch | Error }) {
  const asked: FrameWindow[] = []
  const search: SourceEndingSearch = {
    async find(window) {
      asked.push(window)
      const answer = window.from === 0 && window.to <= START_SEARCH_FRAMES ? places.start
        : window.to - window.from === 1 ? places.frame?.(window.from)
          : places.join
      if (answer === undefined) throw new Error(`no answer set for frames ${window.from}-${window.to - 1}`)
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  return { search, asked }
}

/** 10 s sent, 4 s added, at 24 fps: the join's expected frame is 239 (the last before 10 s). */
const LENGTHS = { sentSec: 10, addedSec: 4, newOnlyPastSec: 1.5, fps: 24 }
const read = (comparison: OpeningComparison | undefined, returnedSec: number, search: SourceEndingSearch | undefined) =>
  readJoinedAnswer({ ...LENGTHS, comparison, returnedSec, search })

describe("the windows searched", () => {
  it("the start: the answer's first 8 frames", () => {
    expect(startWindow(96)).toEqual({ from: 0, to: START_SEARCH_FRAMES })
    expect(startWindow(5)).toEqual({ from: 0, to: 5 })
    expect(startWindow(0)).toBeUndefined()
  })

  it("the join: a second either side of the frame the seconds sent end on, held to the answer", () => {
    expect(firstKeptByTime(10, 24)).toBe(240)
    expect(joinWindow(10, 24, answerFrames(14, 24))).toEqual({ expected: 239, window: { from: 215, to: 264 } })
    // A 6.47 s tail measured on a 29.97 fps answer: the time cut keeps frame 194 (at 6.473 s) on.
    expect(firstKeptByTime(6.47, 30000 / 1001)).toBe(194)
    expect(joinWindow(6.47, 30000 / 1001, 400)).toEqual({ expected: 193, window: { from: 163, to: 224 } })
  })

  it("held to the answer's frames, and none at all past its end (a new-only answer shorter than the seconds sent)", () => {
    expect(joinWindow(10, 24, answerFrames(10.5, 24)).window).toEqual({ from: 215, to: 252 })
    expect(joinWindow(10, 24, answerFrames(4, 24)).window).toBeUndefined()
  })

  it(`at most ${JOIN_SEARCH_MAX_FRAMES} frames either side, however fast the answer`, () => {
    const { expected, window } = joinWindow(4, 120, 960)
    expect(expected - window!.from).toBe(JOIN_SEARCH_MAX_FRAMES)
    expect(window!.to - 1 - expected).toBe(JOIN_SEARCH_MAX_FRAMES)
  })
})

describe("matcherVerdict", () => {
  it("found at one place only: that place decides", () => {
    expect(matcherVerdict(found(0, 28), notFound(250))).toBe("new-only")
    expect(matcherVerdict(found(0, 28), undefined)).toBe("new-only")
    expect(matcherVerdict(notFound(3), found(239, 48))).toBe("sent-clip-first")
    expect(matcherVerdict(undefined, found(239, 48))).toBe("sent-clip-first")
  })

  it(`found at both: the closer by ${MATCH_MARGIN_DB} dB decides, identical frames counted at 100 dB`, () => {
    expect(matcherVerdict(found(0, 31 + MATCH_MARGIN_DB), found(239, 31))).toBe("new-only")
    expect(matcherVerdict(found(0, 31), found(239, 31 + MATCH_MARGIN_DB))).toBe("sent-clip-first")
    expect(matcherVerdict(found(0, 31), found(239, 31 + MATCH_MARGIN_DB - 0.01))).toBe("too close")
    expect(matcherVerdict(found(0, Infinity), found(239, 100))).toBe("too close")
    expect(matcherVerdict(found(0, 30), found(239, Infinity))).toBe("sent-clip-first")
  })

  it("found at neither (or nothing searched): nothing decided", () => {
    expect(matcherVerdict(notFound(0), notFound(239))).toBe("neither")
    expect(matcherVerdict(undefined, undefined)).toBe("neither")
  })
})

describe("joinCut", () => {
  const cut = (atJoin: PlaceMatch | undefined, atExpected?: PlaceMatch) => joinCut({ sentSec: 10, fps: 24, expected: 239, atJoin, atExpected })

  it("no search, or no genuine match: at the seconds sent", () => {
    expect(cut(undefined)).toEqual({ startSec: 10, keptFromSec: 10, by: "time", why: "no search" })
    expect(cut(notFound(251))).toMatchObject({ startSec: 10, by: "time", why: "no match" })
  })

  it("a match at the frame the seconds sent end on: at the seconds sent", () => {
    expect(cut(found(239, 48))).toMatchObject({ startSec: 10, keptFromSec: 10, by: "time", why: "at the expected frame" })
  })

  it(`a match elsewhere, ${MATCH_MARGIN_DB} dB closer than that frame: after the matched frame, aimed half a frame early`, () => {
    expect(cut(found(251, 45), notFound(239, 20))).toEqual({ startSec: 251.5 / 24, keptFromSec: 252 / 24, by: "match", why: "clearer match" })
    expect(cut(found(227, 40), found(239, 40 - MATCH_MARGIN_DB))).toMatchObject({ keptFromSec: 228 / 24, by: "match" })
  })

  it("a match elsewhere no clearer than that frame (a still or look-alike shot), or that frame unread: at the seconds sent", () => {
    expect(cut(found(251, 45), found(239, 44))).toMatchObject({ startSec: 10, by: "time", why: "not clearer" })
    expect(cut(found(251, 45), undefined)).toMatchObject({ startSec: 10, by: "time", why: "not clearer" })
  })
})

describe("readJoinedAnswer — which kind of answer (the first table)", () => {
  it("frames clear and the length agrees: the frames decide, the matcher asked only for the cut", async () => {
    const s = searchOf({ join: found(239, 48) })
    const a = await read(SENT_CLIP_FIRST, 14, s.search)
    expect(a.reading).toMatchObject({ carriesSentClip: true, decidedBy: "frames", lengthAgrees: true, newSec: 4 })
    expect(a.verdict).toBeUndefined()
    expect(s.asked).toEqual([{ from: 215, to: 264 }])

    const n = searchOf({})
    const b = await read(NEW_ONLY, 4, n.search)
    expect(b.reading).toMatchObject({ carriesSentClip: false, decidedBy: "frames", lengthAgrees: true })
    expect(b.cut).toBeUndefined()
    expect(n.asked).toEqual([])
  })

  it("no matcher: exactly the reading and the cut without it", async () => {
    for (const [comparison, sec] of [[UNDECIDED, 20], [UNDECIDED, 14], [SENT_CLIP_FIRST, 5], [NEW_ONLY, 6], [undefined, 14]] as const) {
      const a = await read(comparison, sec, undefined)
      expect(a.reading).toEqual(readReturnedClip({ ...LENGTHS, comparison, returnedSec: sec }))
      expect(a.cut).toEqual(a.reading.carriesSentClip ? { startSec: 10, keptFromSec: 10, by: "time", why: "no search" } : undefined)
      expect(a.alerts).toEqual([])
    }
  })

  it("frames undecided, length off both bands (20 s for 10 + 4), found around the join only: the sent clip first, by the smart cut", async () => {
    const a = await read(UNDECIDED, 20, searchOf({ start: notFound(2), join: found(239, 48) }).search)
    expect(a.reading).toMatchObject({ carriesSentClip: true, decidedBy: "smart cut", lengthAgrees: false, newSec: 10 })
    expect(a.cut).toMatchObject({ by: "time", why: "at the expected frame" })
  })

  it("frames undecided, length off both bands, found at the start only: the new seconds alone, by the smart cut", async () => {
    const a = await read(UNDECIDED, 20, searchOf({ start: found(0, 28), join: notFound(240) }).search)
    expect(a.reading).toMatchObject({ carriesSentClip: false, decidedBy: "smart cut", lengthAgrees: false, newSec: 20 })
    expect(a.cut).toBeUndefined()
  })

  it("frames undecided, a new-only answer exactly sent + added long (the length's own misreading): new seconds alone, by the smart cut", async () => {
    expect(readReturnedClip({ ...LENGTHS, comparison: UNDECIDED, returnedSec: 14 }).carriesSentClip).toBe(true)
    const a = await read(UNDECIDED, 14, searchOf({ start: found(0, 40), join: found(250, 31) }).search)
    expect(a.reading).toMatchObject({ carriesSentClip: false, decidedBy: "smart cut", newSec: 14 })
  })

  it("frames clear but the length disagrees, the matcher against the frames: the matcher decides", async () => {
    const a = await read(NEW_ONLY, 14, searchOf({ start: notFound(1), join: found(239, 45) }).search)
    expect(a.reading).toMatchObject({ carriesSentClip: true, decidedBy: "smart cut", lengthAgrees: true, frames: "new-only" })
  })

  it("found at both within the margin: as without the matcher (frames when clear, else the length)", async () => {
    const both = () => searchOf({ start: found(0, 36), join: found(239, 37) }).search
    expect((await read(UNDECIDED, 14, both())).reading).toMatchObject({ carriesSentClip: true, decidedBy: "length" })
    expect((await read(UNDECIDED, 20, both())).reading).toMatchObject({ carriesSentClip: false, decidedBy: "length" })
    const a = await read(SENT_CLIP_FIRST, 20, both())
    expect(a.verdict).toBe("too close")
    expect(a.reading).toMatchObject({ carriesSentClip: true, decidedBy: "frames", lengthAgrees: false })
    expect(a.alerts).toEqual([])
  })

  it("found at both, the start's clearly closer: the new seconds alone", async () => {
    const a = await read(UNDECIDED, 14, searchOf({ start: found(0, 40), join: found(239, 36) }).search)
    expect(a.reading).toMatchObject({ carriesSentClip: false, decidedBy: "smart cut" })
  })

  it("found at both, the join's clearly closer: the sent clip first", async () => {
    const a = await read(UNDECIDED, 20, searchOf({ start: found(0, 33), join: found(239, 48) }).search)
    expect(a.reading).toMatchObject({ carriesSentClip: true, decidedBy: "smart cut" })
  })

  it("found at neither: as without the matcher, with an alert", async () => {
    const a = await read(UNDECIDED, 20, searchOf({ start: notFound(4), join: notFound(230) }).search)
    expect(a.reading).toEqual(readReturnedClip({ ...LENGTHS, comparison: UNDECIDED, returnedSec: 20 }))
    expect(a.alerts).toEqual([expect.stringContaining("found the source's last frame neither at the answer's start (best frame 4, 17.0 dB, no match) nor around the join (best frame 230, 17.0 dB, no match)")])
  })

  it("a new-only answer shorter than the seconds sent has no join to search: found at the start, new seconds alone", async () => {
    const s = searchOf({ start: found(0, 27) })
    const a = await read(UNDECIDED, 3, s.search)
    expect(s.asked).toEqual([{ from: 0, to: 8 }])
    expect(a.reading).toMatchObject({ carriesSentClip: false, decidedBy: "smart cut", newSec: 3 })
  })

  it("a search that fails is an alert and counts as nothing found, never a throw", async () => {
    const a = await read(UNDECIDED, 20, searchOf({ start: new Error("ffmpeg exited 1"), join: found(239, 48) }).search)
    expect(a.reading).toMatchObject({ carriesSentClip: true, decidedBy: "smart cut" })
    expect(a.alerts).toEqual([expect.stringContaining("could not search the answer's start (frames 0-7): ffmpeg exited 1")])
    const b = await read(UNDECIDED, 20, searchOf({ start: new Error("x"), join: new Error("y") }).search)
    expect(b.reading).toEqual(readReturnedClip({ ...LENGTHS, comparison: UNDECIDED, returnedSec: 20 }))
    expect(b.alerts).toHaveLength(3)
  })
})

describe("readJoinedAnswer — where a sent-clip-first answer is cut (the second table)", () => {
  it("re-rendered half a second longer than sent: cut after its copy of the source's last frame, its new seconds counted from there", async () => {
    // 10 s sent, its copy ending at 10.5 s (frame 251), 4 s new: 14.5 s back, which the length does not fit, so both places are asked.
    const s = searchOf({ start: notFound(1), join: found(251, 46), frame: (n) => notFound(n, 21) })
    const a = await read(SENT_CLIP_FIRST, 14.5, s.search)
    expect(s.asked).toEqual([{ from: 0, to: 8 }, { from: 215, to: 264 }, { from: 239, to: 240 }])
    expect(a.reading).toMatchObject({ carriesSentClip: true, decidedBy: "smart cut", lengthAgrees: false })
    expect(a.cut).toEqual({ startSec: 251.5 / 24, keptFromSec: 10.5, by: "match", why: "clearer match" })
    expect(a.reading.newSec).toBeCloseTo(4, 9)
  })

  it("re-rendered shorter than sent: cut earlier, nothing of the new seconds lost", async () => {
    const a = await read(SENT_CLIP_FIRST, 13.5, searchOf({ start: notFound(1), join: found(227, 44), frame: (n) => notFound(n, 19) }).search)
    expect(a.cut).toMatchObject({ keptFromSec: 228 / 24, by: "match" })
    expect(a.reading.newSec).toBeCloseTo(13.5 - 9.5, 9)
  })

  it("the length agrees but the copy lies a few frames off the seconds sent: cut after the copy, the decision never asked", async () => {
    const s = searchOf({ join: found(243, 47), frame: (n) => notFound(n, 26) })
    const a = await read(SENT_CLIP_FIRST, 14, s.search)
    expect(s.asked).toEqual([{ from: 215, to: 264 }, { from: 239, to: 240 }])
    expect(a.reading.decidedBy).toBe("frames")
    expect(a.cut).toMatchObject({ keptFromSec: 244 / 24, by: "match" })
  })

  it("no genuine match around the join: at the seconds sent, with an alert", async () => {
    const a = await read(SENT_CLIP_FIRST, 14, searchOf({ join: notFound(244) }).search)
    expect(a.cut).toMatchObject({ startSec: 10, by: "time", why: "no match" })
    expect(a.alerts).toEqual([expect.stringContaining("found no match for the source's last frame around the join (best frame 244, 17.0 dB, no match), so it is cut at the seconds sent")])
  })

  it("the join's search failing: at the seconds sent, with an alert", async () => {
    const a = await read(SENT_CLIP_FIRST, 14, searchOf({ join: new Error("matcher crashed") }).search)
    expect(a.cut).toMatchObject({ startSec: 10, by: "time", why: "no search" })
    expect(a.alerts).toEqual([expect.stringContaining("could not search around the join (frames 215-263): matcher crashed")])
  })

  it("a still shot (the frame the seconds sent end on matches about as well): at the seconds sent", async () => {
    const a = await read(SENT_CLIP_FIRST, 14, searchOf({ join: found(226, 41.2), frame: (n) => found(n, 40.1) }).search)
    expect(a.cut).toMatchObject({ startSec: 10, by: "time", why: "not clearer" })
    expect(a.alerts).toEqual([])
  })

  it("the moved cut leaves too few new seconds: the run's own short-answer check reads them", async () => {
    const a = await read(SENT_CLIP_FIRST, 11, searchOf({ start: notFound(1), join: found(251, 45), frame: (n) => notFound(n, 15) }).search)
    expect(a.reading.newSec).toBeCloseTo(0.5, 9)
  })

  it("an answer whose frames settle it as new seconds alone is never searched", async () => {
    const s = searchOf({})
    expect(framesSettle(readReturnedClip({ ...LENGTHS, comparison: NEW_ONLY, returnedSec: 4 }))).toBe(true)
    await read(NEW_ONLY, 4, s.search)
    expect(s.asked).toEqual([])
  })
})
