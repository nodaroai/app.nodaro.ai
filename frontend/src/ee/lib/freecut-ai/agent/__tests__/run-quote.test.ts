import { describe, expect, it } from "vitest"
import { pictureCreditId, pictureRateId, quoteOf, sameParts, type QuoteFacts } from "../run-quote"
import { readRunPlan, editPlanOf, planWords } from "../run-plan"

const FACTS: QuoteFacts = {
  video: { mediaId: "media-1", name: "take.mp4", seconds: 60 },
  capabilities: ["edit-ops", "edit-ops-2"],
  otherCameras: 1,
  heard: false,
  locked: [],
  framed: false,
  perMinute: false,
  pictureRows: { floor: 320, rate: 600 },
}

const quote = (plan: Record<string, unknown>, facts: Partial<QuoteFacts> = {}) => {
  const read = readRunPlan(plan)
  if (!read) throw new Error("not a plan")
  return quoteOf(read, { ...FACTS, ...facts })
}

describe("the quote the tab answers run_quote with", () => {
  it("states no figure: each part says only what it needs", () => {
    const answer = quote({ steps: ["pauses", "music", "broll", "picture", "cameras", "clips", "phone"], picture: { instruction: "a beach behind them" } })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    expect(JSON.stringify(answer)).not.toMatch(/credits|total|estimate/)
    for (const part of answer.parts) expect(Object.keys(part).sort()).toEqual(["part", "price"])
    expect(answer.parts.map((p) => p.part)).toEqual(["listen", "choose", "pack", "music", "broll", "picture", "faces", "cameras"])
  })

  it("names the ids the run's own job routes reserve under, at the video's length", () => {
    const answer = quote({ steps: ["mistakes", "music", "broll", "phone", "layout", "clips", "cameras"], brollCount: 3 })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    const of = (part: string) => answer.parts.find((p) => p.part === part)?.price
    expect(of("listen")).toEqual({ kind: "fixed", items: [{ creditId: "elevenlabs-stt", count: 1 }] })
    expect(of("broll")).toEqual({ kind: "fixed", items: [{ creditId: "nano-banana-2-lite", count: 3 }] })
    expect(of("cameras")).toEqual({ kind: "fixed", items: [{ creditId: "camera-switch", count: 1 }] })
    // One block of face tracking for a minute (120 frames sampled), as the route counts it, quoted ONCE for the phone version, the layout and the clips.
    expect(of("faces")).toEqual({ kind: "fixed", items: [{ creditId: "speaker-frames", count: 1 }] })
    expect(answer.parts.filter((p) => p.part === "faces")).toHaveLength(1)
    // Clips, a trailer and chapters: one podcast pack, per started 15 seconds.
    expect(of("pack")).toEqual({ kind: "fixed", items: [{ creditId: "podcast-pack:per-15s:4u", count: 1 }] })
    expect(of("mistakes")).toMatchObject({ kind: "fixed", items: [{ count: 1 }] })
    expect((of("mistakes") as { readonly items: ReadonlyArray<{ readonly creditId: string }> }).items[0]!.creditId).toMatch(/^edit-plan:tighten:economy/)
  })

  it("quotes the creative pass as a model call, by its model", () => {
    const answer = quote({ steps: ["zoom"] })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    const choose = answer.parts.find((p) => p.part === "choose")!.price
    expect(choose.kind).toBe("llm")
    expect((choose as { model: string }).model).toMatch(/^[a-z0-9][a-z0-9._-]{0,79}$/)
  })

  it("leaves listening out once the video was heard, and the clips' face tracking once it is framed", () => {
    const answer = quote({ steps: ["captions", "clips"] }, { heard: true, framed: true })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    expect(answer.parts.map((p) => p.part)).toEqual(["pack"])
    const unframed = quote({ steps: ["clips"] }, { heard: true })
    if (unframed === "quote_unavailable") throw new Error("unavailable")
    expect(unframed.parts.map((p) => p.part)).toEqual(["pack", "faces"])
  })

  it("says what it cannot do and why, and what was done already, and quotes neither", () => {
    const answer = quote({ steps: ["pauses", "cameras", "captions", "phone"] }, { capabilities: ["edit-ops"], otherCameras: 0, locked: ["pauses"], heard: true })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    expect(answer.alreadyDone).toEqual(["pauses"])
    expect(answer.cannot).toEqual(expect.arrayContaining([{ step: "cameras", why: "no_second_camera" }]))
    expect(answer.willDo.map((w) => w.step)).not.toContain("cameras")
    expect(answer.parts.some((p) => p.part === "cameras")).toBe(false)
    expect(answer.willDo.every((w) => typeof w.agent === "string")).toBe(true)
  })

  it("holds a changed shot to the larger of its two prices at its longest", () => {
    expect(pictureCreditId({ floor: 320, rate: 600 })).toBe(pictureRateId())
    expect(pictureCreditId({ floor: 700, rate: 600 })).toBe("wan-videoedit")
    expect(pictureCreditId({ floor: 320 })).toBeUndefined()
    expect(quote({ steps: ["picture"], picture: { instruction: "a beach" } }, { pictureRows: {} })).toBe("quote_unavailable")
    const answer = quote({ steps: ["picture"], picture: { instruction: "a beach" }, pictureShots: 2 })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    expect(answer.parts.find((p) => p.part === "picture")!.price).toEqual({
      kind: "fixed",
      items: [
        { creditId: "trim-video:2u", count: 2 },
        { creditId: pictureRateId(), count: 2 },
      ],
    })
  })

  it("is unavailable while the video's length is not known", () => {
    expect(quote({ steps: ["pauses"] }, { video: { mediaId: "m", name: "x", seconds: 0 } })).toBe("quote_unavailable")
  })

  it("tells a changed part from the server's priced one, in any key order", () => {
    const answer = quote({ steps: ["music"] }, { heard: true })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    const priced = answer.parts.map((p) => ({ credits: 33, estimate: false, price: JSON.parse(JSON.stringify(p.price)) as unknown, part: p.part }))
    expect(sameParts(answer.parts, priced)).toBe(true)
    expect(sameParts(answer.parts, [...priced, { part: "cameras", price: { kind: "fixed", items: [{ creditId: "camera-switch", count: 1 }] } }])).toBe(false)
    expect(sameParts(answer.parts, [{ ...priced[0]!, price: { kind: "fixed", items: [{ creditId: "other", count: 1 }] } }])).toBe(false)
  })
})

describe("an agent's plan, read again by the panel", () => {
  it("takes the steps in the cards' order and each setting with its step", () => {
    expect(readRunPlan({ steps: ["music", "pauses"], musicStyle: "calm piano" })).toEqual({ steps: ["pauses", "music"], musicStyle: "calm piano" })
  })

  it("refuses a setting without its step, an unknown step, a step twice, and a picture change with nothing to change", () => {
    expect(readRunPlan({ steps: ["pauses"], musicStyle: "calm" })).toBeNull()
    expect(readRunPlan({ steps: ["fly"] })).toBeNull()
    expect(readRunPlan({ steps: ["pauses", "pauses"] })).toBeNull()
    expect(readRunPlan({ steps: ["picture"] })).toBeNull()
    expect(readRunPlan({ steps: [] })).toBeNull()
    expect(readRunPlan({ steps: ["clips"], clips: 9 })).toBeNull()
  })

  it("shows an agent's texts as every agent text is shown: no invisible characters", () => {
    expect(readRunPlan({ steps: ["music"], musicStyle: "calm​ piano‮" })).toEqual({ steps: ["music"], musicStyle: "calm piano" })
  })

  it("runs the plan with the panel's own defaults, and words it as the cards would", () => {
    const plan = readRunPlan({ steps: ["layout", "color"], layout: "side" })!
    expect(editPlanOf(plan)).toMatchObject({ steps: ["color", "layout"], params: { look: "warm", layout: "side", clips: 2, musicStyle: null, picture: null }, cannot: [] })
    expect(planWords(plan, plan.steps, (key) => key)).toBe("freecutAi.phrase.colorcommon.listCommafreecutAi.phrase.layoutWide")
  })
})
