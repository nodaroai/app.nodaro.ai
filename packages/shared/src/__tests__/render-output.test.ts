import { describe, it, expect } from "vitest"
// Through the package index: both engines and SDK users read a saved render
// through these.
import {
  edlSpanKey,
  planClipKeyAt,
  renderClipKey,
  renderLoneRow,
  renderPlanBasis,
  renderPlanClipKey,
  renderPlanNodeId,
  renderPlanPath,
  renderPlanRowClipKeys,
  renderResultStamp,
  renderRunQuality,
  renderSentRowStamps,
  savedRenderBatch,
  savedRenderBatchUrls,
  savedRenderOutput,
} from "../index.js"

const take = (url: string, extra: Record<string, unknown> = {}) => ({ url, jobId: `job-${url}`, timestamp: "2026-10-05T00:00:00.000Z", ...extra })

describe("renderResultStamp — what a finished render says about itself", () => {
  it("keeps a known quality and a non-empty clip key", () => {
    expect(renderResultStamp({ videoUrl: "v", quality: "proxy", clipKey: "1000-9000" })).toEqual({ quality: "proxy", clipKey: "1000-9000" })
    expect(renderResultStamp({ quality: "final" })).toEqual({ quality: "final" })
  })

  it("drops anything that is not one of the two qualities, and an empty or non-string key", () => {
    expect(renderResultStamp({ quality: "PROXY", clipKey: "" })).toEqual({})
    expect(renderResultStamp({ quality: "high", clipKey: 12 })).toEqual({})
    expect(renderResultStamp(undefined)).toEqual({})
    expect(renderResultStamp(null)).toEqual({})
  })
})

describe("savedRenderOutput — the one result a saved render hands on", () => {
  it("is the active result, routed by the node's output", () => {
    const data = {
      output: "video",
      generatedResults: [take("new", { quality: "proxy" }), take("old", { quality: "final", thumbnailUrl: "t-old" })],
      activeResultIndex: 1,
      generatedVideoUrl: "old",
    }
    expect(savedRenderOutput(data)).toEqual({
      url: "old", medium: "video", jobId: "job-old", thumbnailUrl: "t-old", quality: "final",
    })
  })

  it("an audio render is an audio result", () => {
    const data = { output: "audio", generatedResults: [take("a1")], generatedAudioUrl: "a1" }
    expect(savedRenderOutput(data)).toMatchObject({ url: "a1", medium: "audio" })
  })

  it("repairs a pick saved before the results gallery wrote the right field: the picked take wins", () => {
    // The gallery wrote the picked take to generatedImageUrl and left
    // generatedVideoUrl on the newest one; activeResultIndex names the pick.
    const data = {
      generatedResults: [take("newest"), take("picked")],
      activeResultIndex: 1,
      generatedVideoUrl: "newest",
      generatedImageUrl: "picked",
    }
    expect(savedRenderOutput(data)?.url).toBe("picked")
  })

  it("falls back to the saved field of the node's medium, then the other one", () => {
    expect(savedRenderOutput({ generatedVideoUrl: "v" })).toEqual({ url: "v", medium: "video" })
    expect(savedRenderOutput({ output: "audio", generatedAudioUrl: "a", generatedVideoUrl: "v" })).toEqual({ url: "a", medium: "audio" })
    expect(savedRenderOutput({ output: "audio", generatedVideoUrl: "v" })).toEqual({ url: "v", medium: "video" })
    expect(savedRenderOutput({ generatedAudioUrl: "a" })).toEqual({ url: "a", medium: "audio" })
  })

  it("an out-of-range index reads the first result, and nothing saved is undefined", () => {
    expect(savedRenderOutput({ generatedResults: [take("only")], activeResultIndex: 7 })?.url).toBe("only")
    expect(savedRenderOutput({})).toBeUndefined()
    expect(savedRenderOutput({ generatedResults: [] })).toBeUndefined()
  })
})

describe("savedRenderBatch — the LATEST batch a saved render hands an each edge (TA6)", () => {
  // History: a preview batch (the newest run) on top of a final batch, with the
  // active result toggled back to a final take.
  const data = {
    output: "video",
    generatedResults: [
      take("p0", { quality: "proxy", clipKey: "0-1000" }),
      take("p2", { quality: "proxy", clipKey: "4000-5000" }),
      take("f0", { quality: "final", clipKey: "0-1000" }),
      take("f1", { quality: "final", clipKey: "2000-3000" }),
      take("f2", { quality: "final", clipKey: "4000-5000" }),
    ],
    activeResultIndex: 3,
    __listResults: ["p0", "", "p2"],
  }

  it("is the last batch, row-aligned (a failed row stays a hole), never the history", () => {
    expect(savedRenderBatch(data)).toEqual([
      { url: "p0", medium: "video", jobId: "job-p0", quality: "proxy", clipKey: "0-1000" },
      null,
      { url: "p2", medium: "video", jobId: "job-p2", quality: "proxy", clipKey: "4000-5000" },
    ])
    expect(savedRenderBatchUrls(data)).toEqual(["p0", "", "p2"])
  })

  it("does not follow the toggled active result — that is the scalar's", () => {
    expect(savedRenderOutput(data)?.url).toBe("f1")
  })

  it("a render that ran once has no batch (an each edge then reads the one result)", () => {
    expect(savedRenderBatch({ generatedResults: [take("a"), take("b")] })).toBeUndefined()
    expect(savedRenderBatch({ __listResults: [] })).toBeUndefined()
    expect(savedRenderBatchUrls({ __listResults: ["", ""] })).toEqual(["", ""])
  })

  it("a batch URL with no result entry still lists, with nothing stamped", () => {
    expect(savedRenderBatch({ output: "audio", __listResults: ["x"] })).toEqual([{ url: "x", medium: "audio" }])
  })
})

describe("edlSpanKey / planClipKeyAt — a plan clip's identity", () => {
  const clip = (segments: Array<[number, number]>) => ({
    version: 1, clock: "master", sources: [{ id: "s", url: "u", kind: "video" }],
    segments: segments.map(([inMs, outMs], i) => ({ id: `seg-${i}`, inMs, outMs, video: "s" })),
  })

  it("is the outer span of the clip's kept segments on the master clock", () => {
    expect(edlSpanKey(clip([[5000, 9000], [1200, 3000], [12000, 15000.4]]))).toBe("1200-15000")
  })

  it("is undefined for something that is not an EDL with segments", () => {
    expect(edlSpanKey(clip([]))).toBeUndefined()
    expect(edlSpanKey("nope")).toBeUndefined()
    expect(edlSpanKey(null)).toBeUndefined()
  })

  it("reads a clips plan's row (objects or JSON strings), and nothing for a single-EDL plan", () => {
    const plan = [clip([[0, 1000]]), JSON.stringify(clip([[2000, 3000]]))]
    expect(planClipKeyAt(plan, 0)).toBe("0-1000")
    expect(planClipKeyAt(plan, 1)).toBe("2000-3000")
    expect(planClipKeyAt(plan, 2)).toBeUndefined()
    expect(planClipKeyAt(clip([[0, 1000]]), 0)).toBeUndefined()
    expect(planClipKeyAt(["", "{bad"], 1)).toBeUndefined()
  })
})

describe("renderPlanNodeId / renderClipKey — the plan clip a render iteration reads", () => {
  const nodes = [
    { id: "plan", type: "edit-plan" },
    { id: "tp-send", type: "teleport-send" },
    { id: "tp-recv", type: "teleport-receive" },
    { id: "switch", type: "camera-switch" },
    { id: "render", type: "apply-edl" },
    { id: "other", type: "text-prompt" },
  ]

  it("walks the render's edl wire up through teleports and Camera Switch to the plan", () => {
    const edges = [
      { source: "plan", target: "tp-send", targetHandle: "in" },
      { source: "tp-send", target: "tp-recv" },
      { source: "tp-recv", target: "switch", targetHandle: "edl" },
      { source: "other", target: "switch", targetHandle: "transcript" },
      { source: "switch", target: "render", targetHandle: "edl" },
    ]
    expect(renderPlanNodeId("render", nodes, edges)).toBe("plan")
  })

  it("reads the LAST wire on the edl handle (both engines keep the last value)", () => {
    const edges = [
      { source: "other", target: "render", targetHandle: "edl" },
      { source: "plan", target: "render", targetHandle: "edl" },
    ]
    expect(renderPlanNodeId("render", nodes, edges)).toBe("plan")
    expect(renderPlanNodeId("render", nodes, [...edges].reverse())).toBeUndefined()
  })

  it("no plan upstream, or a loop, is undefined", () => {
    expect(renderPlanNodeId("render", nodes, [])).toBeUndefined()
    expect(renderPlanNodeId("render", nodes, [
      { source: "tp-recv", target: "render", targetHandle: "edl" },
      { source: "tp-send", target: "tp-recv" },
      { source: "tp-recv", target: "tp-send" },
    ])).toBeUndefined()
  })

  it("an iteration reads its row; a run of no row reads a one-clip plan's clip, and nothing of a larger one", () => {
    const one = { version: 1, clock: "master", sources: [], segments: [{ id: "a", inMs: 10, outMs: 20 }] }
    const two = { ...one, segments: [{ id: "b", inMs: 30, outMs: 40 }] }
    expect(renderClipKey([one, two], 1)).toBe("30-40")
    expect(renderClipKey([one], undefined)).toBe("10-20")
    expect(renderClipKey([one, two], undefined)).toBeUndefined()
    expect(renderClipKey(one, undefined)).toBeUndefined()
    expect(renderClipKey(undefined, 0)).toBeUndefined()
  })
})

describe("renderPlanClipKey — the clip a row reads is picked by every selector on the way", () => {
  const span = (inMs: number, outMs: number) =>
    JSON.stringify({ version: 1, clock: "master", sources: [], segments: [{ id: `s${inMs}`, inMs, outMs }] })
  const PLAN = [span(0, 1000), span(2000, 3000), span(4000, 5000), span(6000, 7000)]
  const nodes = [
    { id: "plan", type: "edit-plan" },
    { id: "tp-send", type: "teleport-send" },
    { id: "tp-recv", type: "teleport-receive" },
    { id: "switch", type: "camera-switch" },
    { id: "render", type: "apply-edl" },
  ]
  const planList = () => PLAN
  /** A render-only run (no pass-through node ran with it). */
  const ranRender: ReadonlySet<string> = new Set(["render"])
  const pick = (listExpression: string) => ({ selectorMode: "list" as const, listExpression })

  it("a selector on the render's edl wire: row k is row k of the SELECTED clips, not of the plan", () => {
    const edges = [{ source: "plan", sourceHandle: "edl", target: "render", targetHandle: "edl", data: pick("3,4") }]
    expect(renderPlanClipKey("render", nodes, edges, planList, 0)).toBe("4000-5000")
    expect(renderPlanClipKey("render", nodes, edges, planList, 1)).toBe("6000-7000")
  })

  it("a selector on the plan to Camera Switch wire: Camera Switch's row k is row k of ITS selected clips", () => {
    const edges = [
      { source: "plan", sourceHandle: "edl", target: "switch", targetHandle: "edl", data: { rangeFrom: "2", rangeTo: "last", rangeStep: 2 } },
      { source: "switch", sourceHandle: "edl", target: "render", targetHandle: "edl" },
    ]
    expect(renderPlanClipKey("render", nodes, edges, planList, 0)).toBe("2000-3000")
    expect(renderPlanClipKey("render", nodes, edges, planList, 1)).toBe("6000-7000")
  })

  it("both selectors compose, plan down to the render, and a teleport hands the consumer wire's selector on", () => {
    const edges = [
      { source: "plan", sourceHandle: "edl", target: "tp-send", targetHandle: "in" },
      { source: "tp-send", target: "tp-recv" },
      { source: "tp-recv", target: "switch", targetHandle: "edl", data: pick("2,3,4") },
      { source: "switch", sourceHandle: "edl", target: "render", targetHandle: "edl", data: pick("2") },
    ]
    expect(renderPlanPath("render", nodes, edges)?.planId).toBe("plan")
    expect(renderPlanClipKey("render", nodes, edges, planList, 0)).toBe("4000-5000")
  })

  it("renderPlanRowClipKeys keys every iteration of a fan-out by its list row, the key renderPlanClipKey gives that row", () => {
    const edges = [{ source: "plan", sourceHandle: "edl", target: "render", targetHandle: "edl", data: pick("2,3,4") }]
    const rows = [0, 1, 2]
    expect(renderPlanRowClipKeys("render", nodes, edges, planList, rows, ranRender)).toEqual(["2000-3000", "4000-5000", "6000-7000"])
    for (const row of rows) {
      expect(renderPlanRowClipKeys("render", nodes, edges, planList, [row], ranRender)[0]).toBe(renderPlanClipKey("render", nodes, edges, planList, row))
    }
    // A dropped clip (a hole in the plan's list) has no iteration: the rows skip it.
    const holed = [PLAN[0], "", PLAN[2], PLAN[3]]
    const direct = [{ source: "plan", sourceHandle: "edl", target: "render", targetHandle: "edl" }]
    expect(renderPlanRowClipKeys("render", nodes, direct, () => holed, [0, 2, 3], ranRender)).toEqual(["0-1000", "4000-5000", "6000-7000"])
  })

  it("renderPlanRowClipKeys names nothing for a render no Edit Plan feeds, one key slot per row", () => {
    expect(renderPlanRowClipKeys("render", nodes, [], planList, [0, 1], ranRender)).toEqual([undefined, undefined])
  })

  // The same-run rule (renderPlanBasis): the switch's SAVED batch was made under
  // the review as it was then. Here it ran with all four clips kept; the person
  // has dropped clip 1 since, and only the render runs. Its rows are the four
  // the switch saved, so the review as it is now (three kept clips) would key
  // row 1, which cut clip 1, as clip 2 — and wrap row 3 onto clip 0.
  it("renderPlanRowClipKeys behind a Camera Switch that did not run in this run names no row", () => {
    const switched = [
      { source: "plan", sourceHandle: "edl", target: "switch", targetHandle: "edl" },
      { source: "switch", sourceHandle: "edl", target: "render", targetHandle: "edl" },
    ]
    const reviewedNow = () => [PLAN[0], "", PLAN[2], PLAN[3]]
    const rows = [0, 1, 2, 3]
    expect(renderPlanRowClipKeys("render", nodes, switched, reviewedNow, rows, ranRender)).toEqual([undefined, undefined, undefined, undefined])
    // With the switch in the run, its batch is the review as it is now.
    expect(renderPlanRowClipKeys("render", nodes, switched, reviewedNow, [0, 1, 2], new Set(["switch", "render"]))).toEqual([
      "0-1000",
      "4000-5000",
      "6000-7000",
    ])
  })

  it("renderSentRowStamps stamps every row with the run's quality, and its clip when the run names one", () => {
    expect(renderSentRowStamps("proxy", ["0-1000", undefined])).toEqual([{ quality: "proxy", clipKey: "0-1000" }, { quality: "proxy" }])
    expect(renderRunQuality({ quality: "proxy" })).toBe("proxy")
    for (const data of [{ quality: "final" }, {}, { quality: "PROXY" }, undefined]) expect(renderRunQuality(data)).toBe("final")
  })

  it("a row past the clips starts over from the first, as both input resolvers read it", () => {
    const one = [span(10, 20)]
    const edges = [{ source: "plan", sourceHandle: "edl", target: "render", targetHandle: "edl" }]
    expect(renderPlanClipKey("render", nodes, edges, () => one, 3)).toBe("10-20")
    expect(renderClipKey(one, 2)).toBe("10-20")
  })

  // A wire that hands on ONE value names the clip that value is, as both input
  // resolvers pick it (decided 2026-10-05). "last" is the UI's "Selected": the
  // plan's own output, its FIRST clip — not the last clip of the list.
  const wire = (data: Record<string, unknown>) => [{ source: "plan", sourceHandle: "edl", target: "render", targetHandle: "edl", data }]

  it("a Selected (\"last\") wire from an Edit Plan names the plan's own output, its first clip", () => {
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "last" }), planList, undefined)).toBe("0-1000")
    // A row another list drives does not index a wire that hands on one value.
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "last" }), planList, 1)).toBe("0-1000")
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "last" }), () => [PLAN[2]], 1)).toBe("4000-5000")
  })

  it("an item wire names the clip at its index; its range / list selector does not apply", () => {
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "item", itemIndex: "2" }), planList, undefined)).toBe("2000-3000")
    // Written through the API as a number: the engines read the same clip.
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "item", itemIndex: 2 }), planList, undefined)).toBe("2000-3000")
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "item", itemIndex: "last" }), planList, undefined)).toBe("6000-7000")
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "item", itemIndex: "9" }), planList, undefined)).toBe("6000-7000")
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "item", itemIndex: "1", ...pick("3,4") }), planList, undefined)).toBe("0-1000")
    // Legacy item:N — 0-based, past the end reads the first.
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "item:1" }), planList, undefined)).toBe("2000-3000")
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "item:9" }), planList, undefined)).toBe("0-1000")
  })

  it("an all wire names a clip only when its selector leaves exactly one", () => {
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "all", ...pick("3") }), planList, undefined)).toBe("4000-5000")
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "all", ...pick("3,4") }), planList, undefined)).toBeUndefined()
    expect(renderPlanClipKey("render", nodes, wire({ outputMode: "all" }), planList, undefined)).toBeUndefined()
  })

  it("a teleport hands the consumer wire's single pick on", () => {
    const edges = [
      { source: "plan", sourceHandle: "edl", target: "tp-send", targetHandle: "in" },
      { source: "tp-send", target: "tp-recv" },
      { source: "tp-recv", target: "render", targetHandle: "edl", data: { outputMode: "item", itemIndex: "3" } },
    ]
    expect(renderPlanClipKey("render", nodes, edges, planList, undefined)).toBe("4000-5000")
  })

  it("a single pick into Camera Switch names that clip on the render after it", () => {
    const edges = [
      { source: "plan", sourceHandle: "edl", target: "switch", targetHandle: "edl", data: { outputMode: "item", itemIndex: "4" } },
      { source: "switch", sourceHandle: "edl", target: "render", targetHandle: "edl" },
    ]
    expect(renderPlanClipKey("render", nodes, edges, planList, undefined)).toBe("6000-7000")
  })

  it("a Selected wire out of a Camera Switch that ran per clip names no clip (the engines keep different clips)", () => {
    const edges = [
      { source: "plan", sourceHandle: "edl", target: "switch", targetHandle: "edl" },
      { source: "switch", sourceHandle: "edl", target: "render", targetHandle: "edl", data: { outputMode: "last" } },
    ]
    expect(renderPlanClipKey("render", nodes, edges, planList, undefined)).toBeUndefined()
    expect(renderPlanClipKey("render", nodes, edges, () => [PLAN[1]], undefined)).toBe("2000-3000")
  })

  it("no plan behind the edl wire stamps nothing", () => {
    expect(renderPlanClipKey("render", nodes, [], planList, 0)).toBeUndefined()
  })

  // A person's review drops clips: the plan's list keeps its rows, with a hole
  // ("" — or null) at each dropped clip (TA16). Clips may be objects as well as
  // JSON text, so a hole is only "" / null, never "not a string".
  describe("a plan with dropped clips", () => {
    const clip = (inMs: number, outMs: number) => ({ version: 1, clock: "master", sources: [], segments: [{ id: `s${inMs}`, inMs, outMs }] })
    const B = clip(2000, 3000)
    const C = clip(4000, 5000)
    const viaSwitch = (renderWire?: Record<string, unknown>) => [
      { source: "plan", sourceHandle: "edl", target: "switch", targetHandle: "edl" },
      { source: "switch", sourceHandle: "edl", target: "render", targetHandle: "edl", ...(renderWire ? { data: renderWire } : {}) },
    ]

    it("behind Camera Switch, row k is the k-th KEPT clip: the switch ran once per kept row and hands on its batch by iteration", () => {
      for (const holes of [["", B, C], [null, B, C], ["", B, null, C], [" ", JSON.stringify(B), C]]) {
        expect(renderPlanClipKey("render", nodes, viaSwitch(), () => holes, 0), JSON.stringify(holes)).toBe("2000-3000")
        expect(renderPlanClipKey("render", nodes, viaSwitch(), () => holes, 1), JSON.stringify(holes)).toBe("4000-5000")
      }
      // The render's own selector picks from the switch's batch.
      expect(renderPlanClipKey("render", nodes, viaSwitch(pick("2")), () => ["", B, C], 0)).toBe("4000-5000")
    })

    it("wired straight to the plan, a row is the plan's row, holes included", () => {
      const edges = [{ source: "plan", sourceHandle: "edl", target: "render", targetHandle: "edl" }]
      expect(renderPlanClipKey("render", nodes, edges, () => ["", B, C], 1)).toBe("2000-3000")
      expect(renderPlanClipKey("render", nodes, edges, () => ["", B, C], 2)).toBe("4000-5000")
      expect(renderPlanClipKey("render", nodes, edges, () => ["", B, C], 0)).toBeUndefined()
    })

    it("one kept clip: the render that runs once names it, straight from the plan or behind Camera Switch", () => {
      const edges = [{ source: "plan", sourceHandle: "edl", target: "render", targetHandle: "edl" }]
      expect(renderPlanClipKey("render", nodes, edges, () => ["", B, null], undefined)).toBe("2000-3000")
      expect(renderPlanClipKey("render", nodes, viaSwitch(), () => ["", B, ""], undefined)).toBe("2000-3000")
      expect(renderPlanClipKey("render", nodes, viaSwitch({ outputMode: "last" }), () => ["", B, ""], undefined)).toBe("2000-3000")
      expect(renderPlanClipKey("render", nodes, edges, () => ["", null], undefined)).toBeUndefined()
    })

    it("a Selected wire from the plan names its first KEPT clip, as the scalar read hands it on", () => {
      expect(renderPlanClipKey("render", nodes, wire({ outputMode: "last" }), () => ["", B, C], undefined)).toBe("2000-3000")
      expect(renderPlanClipKey("render", nodes, wire({ outputMode: "last" }), () => [null, "", C], undefined)).toBe("4000-5000")
    })

    it("an item wire on a dropped clip names nothing (it hands on nothing)", () => {
      expect(renderPlanClipKey("render", nodes, wire({ outputMode: "item", itemIndex: "1" }), () => ["", B, C], undefined)).toBeUndefined()
    })
  })
})

describe("renderLoneRow — a render run once behind a Camera Switch with one delivered row (decided 2026-10-20)", () => {
  const span = (inMs: number, outMs: number, title: string) =>
    JSON.stringify({ version: 1, clock: "master", sources: [], segments: [{ id: `s${inMs}`, inMs, outMs }], meta: { title } })
  const PLAN = [span(0, 1000, "one"), span(2000, 3000, "two"), span(4000, 5000, "three")]
  const nodes = [
    { id: "plan", type: "edit-plan" },
    { id: "tp-send", type: "teleport-send" },
    { id: "tp-recv", type: "teleport-receive" },
    { id: "switch", type: "camera-switch" },
    { id: "render", type: "speaker-view" },
  ]
  const viaSwitch = [
    { source: "plan", sourceHandle: "edl", target: "switch", targetHandle: "edl" },
    { source: "switch", sourceHandle: "edl", target: "render", targetHandle: "edl" },
  ]
  const batchOf = (batch: readonly unknown[] | undefined) => (n: { id: string }) => (n.id === "switch" ? batch : PLAN)
  const planList = () => PLAN
  const ran: ReadonlySet<string> = new Set(["switch", "render"])

  it("the switch's one delivered row is the row: the clip key and the plan basis are that clip's", () => {
    const row = renderLoneRow("render", nodes, viaSwitch, batchOf(["", "", "switched-3"]))
    expect(row).toBe(2)
    expect(renderPlanClipKey("render", nodes, viaSwitch, planList, row)).toBe("4000-5000")
    expect(renderPlanBasis("render", nodes, viaSwitch, planList, row, ran)).toBe(renderPlanBasis("render", nodes, viaSwitch, planList, 2, ran))
    // Without it the render reads the plan's three clips and names none.
    expect(renderPlanClipKey("render", nodes, viaSwitch, planList, undefined)).toBeUndefined()
    expect(renderPlanBasis("render", nodes, viaSwitch, planList, undefined, ran)).toBeUndefined()
    // `null` is a hole too, and a teleport between the switch and the render changes nothing.
    expect(renderLoneRow("render", nodes, viaSwitch, batchOf([null, "switched-2", null]))).toBe(1)
    const teleported = [
      viaSwitch[0]!,
      { source: "switch", sourceHandle: "edl", target: "tp-send", targetHandle: "in" },
      { source: "tp-send", target: "tp-recv" },
      { source: "tp-recv", target: "render", targetHandle: "edl" },
    ]
    expect(renderLoneRow("render", nodes, teleported, batchOf(["", "switched-2", ""]))).toBe(1)
  })

  it("the row is in the switch's KEPT-clip row space: a clip dropped from the plan has no switch row", () => {
    const holed = () => [PLAN[0], "", PLAN[2]]
    // Two kept clips, so the switch ran twice; its second row (plan clip 3) delivered.
    const row = renderLoneRow("render", nodes, viaSwitch, () => ["", "switched-3"])
    expect(row).toBe(1)
    expect(renderPlanClipKey("render", nodes, viaSwitch, holed, row)).toBe("4000-5000")
  })

  it("names no row when the batch has several delivered rows, none, or no batch at all", () => {
    expect(renderLoneRow("render", nodes, viaSwitch, batchOf(["a", "", "c"]))).toBeUndefined()
    expect(renderLoneRow("render", nodes, viaSwitch, batchOf(["", "", ""]))).toBeUndefined()
    expect(renderLoneRow("render", nodes, viaSwitch, batchOf(undefined))).toBeUndefined()
  })

  it("names no row for a render wired straight to its plan (a one-recording pack), a Selected wire, or a selector on the render's wire", () => {
    const direct = [{ source: "plan", sourceHandle: "edl", target: "render", targetHandle: "edl" }]
    expect(renderLoneRow("render", nodes, direct, () => ["", "", PLAN[2]])).toBeUndefined()
    const selected = [viaSwitch[0]!, { ...viaSwitch[1]!, data: { outputMode: "last" } }]
    expect(renderLoneRow("render", nodes, selected, batchOf(["", "", "switched-3"]))).toBeUndefined()
    const picked = [viaSwitch[0]!, { ...viaSwitch[1]!, data: { selectorMode: "list", listExpression: "3" } }]
    expect(renderLoneRow("render", nodes, picked, batchOf(["", "", "switched-3"]))).toBeUndefined()
  })
})
