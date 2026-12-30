import { describe, expect, it } from "vitest"
import { speakerFramesBareVideoFrames, speakerFramesBlocks, videoUtilityUnitsOf } from "@nodaro/render-rules"
import { videoToVideoBilledSeconds, videoToVideoClipPrice } from "@nodaro/shared/credits"
import { editPlanReserveCreditId } from "@nodaro/shared/edl"
import { MEASURE_MARGIN_MS, PICTURE_TRIM_UNITS, quoteOf, sameParts, type QuoteFacts } from "../run-quote"
import { packUnits } from "../../run/pack"
import { readRunPlan, editPlanOf, planWords } from "../run-plan"
import { PICTURE_CREDIT_ID, PICTURE_MAX_SECONDS, PICTURE_MODEL, pictureSpans } from "../../run/picture"

const FACTS: QuoteFacts = {
  video: { mediaId: "media-1", name: "take.mp4", seconds: 60 },
  capabilities: ["edit-ops", "edit-ops-2"],
  otherCameras: 1,
  heard: false,
  locked: [],
  framed: false,
  perMinute: false,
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
    // One block of face tracking for a minute (121 frames sampled at 60.5 s), as the route counts it, quoted ONCE for the phone version, the layout and the clips.
    expect(of("faces")).toEqual({ kind: "fixed", items: [{ creditId: "speaker-frames", count: 1 }] })
    expect(answer.parts.filter((p) => p.part === "faces")).toHaveLength(1)
    // Clips, a trailer and chapters: one podcast pack, per started 15 seconds of 60.5 s (the route measures the file itself).
    expect(of("pack")).toEqual({ kind: "fixed", items: [{ creditId: "podcast-pack:per-15s:5u", count: 1 }] })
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

  it("holds a changed shot to the price of the longest shot the model edits, at the size it runs at", () => {
    expect(PICTURE_CREDIT_ID).toBe("wan-videoedit:10s:1080p")
    // The edit job of the longest shot, as its route prices it from the measured clip; every shorter shot is held for less.
    const heldFor = (seconds: number) => videoToVideoClipPrice(PICTURE_MODEL, undefined, videoToVideoBilledSeconds(PICTURE_MODEL, seconds, "0"))
    expect(heldFor(PICTURE_MAX_SECONDS)).toEqual({ creditId: PICTURE_CREDIT_ID })
    expect([2, 4.2, 5, 9.4].map((s) => heldFor(s).creditId)).toEqual(["wan-videoedit:2s:1080p", "wan-videoedit:5s:1080p", "wan-videoedit:5s:1080p", "wan-videoedit:10s:1080p"])
    const answer = quote({ steps: ["picture"], picture: { instruction: "a beach" }, pictureShots: 2 })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    expect(answer.parts.find((p) => p.part === "picture")!.price).toEqual({
      kind: "fixed",
      items: [
        { creditId: "trim-video:2u", count: 2 },
        { creditId: PICTURE_CREDIT_ID, count: 2 },
      ],
    })
  })

  it("quotes each changed shot's trim at the units its route holds for it, whatever second the shot starts on", () => {
    // Decimal seconds do not subtract exactly (a 10-second shot from 6.1 s is 10.000000000000002 s): the route counts on whole milliseconds.
    expect(6.1 + 10 - 6.1).toBeGreaterThan(10)
    const answer = quote({ steps: ["picture"], picture: { instruction: "a beach" } })
    if (answer === "quote_unavailable") throw new Error("unavailable")
    const trim = (answer.parts.find((p) => p.part === "picture")!.price as { items: ReadonlyArray<{ creditId: string }> }).items[0]!.creditId
    expect(trim).toBe(`trim-video:${PICTURE_TRIM_UNITS}u`)
    expect(PICTURE_TRIM_UNITS).toBe(2)
    const media = 75
    const cutSets = [[], [{ start: 12.345, end: 13.01 }, { start: 31.7, end: 33.333 }, { start: 47.06, end: 47.9 }]]
    let full = 0
    // Every 1/30 s over a minute, with and without cuts, up to six shots each.
    for (const cuts of cutSets) {
      for (let frame = 0; frame <= 30 * 60; frame++) {
        for (const span of pictureSpans(media, cuts, frame / 30, 6)) {
          // The request as the trim is sent (`trimVideoApi`: a time cut), read back from its JSON as the route reads it.
          const body = JSON.parse(JSON.stringify({ videoUrl: "https://cdn.example.com/take.mp4", startTime: span.start, endTime: span.end })) as Record<string, unknown>
          // The route measures the video itself; a measure a little longer than the editor's changes nothing.
          for (const measured of [media, media + 0.02]) {
            const held = videoUtilityUnitsOf("trim-video", body, [measured], [30])
            expect(held, `${frame}/30 s ${JSON.stringify(span)}`).toBeLessThanOrEqual(PICTURE_TRIM_UNITS)
            if (Math.abs(span.end - span.start - PICTURE_MAX_SECONDS) < 1e-9) {
              expect(held, `${frame}/30 s ${JSON.stringify(span)}`).toBe(PICTURE_TRIM_UNITS)
              full += 1
            }
          }
          expect(span.end - span.start).toBeLessThanOrEqual(PICTURE_MAX_SECONDS + 1e-9)
        }
      }
    }
    // Most shots are the full ten seconds: the boundary is what was checked.
    expect(full).toBeGreaterThan(10_000)
  })

  it("quotes each part its route prices by the measured length half a second longer, so a route that measures a little more still fits", () => {
    expect(MEASURE_MARGIN_MS).toBe(500)
    const unitsOf = (id: string | undefined, rate: RegExp): number => {
      if (id === undefined) throw new Error("no id")
      const m = rate.exec(id)
      return m ? Number(m[1]) : 1
    }
    const lengths = [1, 14.5, 14.999, 15, 15.001, 44.5, 59.5, 59.501, 59.999, 60, 60.02, 89.75, 119.5, 120, 499.5, 499.75, 500, 500.25, 1234.567, 3599.5, 3600, 10_799.5, 10_800]
    for (const perMinute of [false, true]) {
      for (const seconds of lengths) {
        const answer = quote({ steps: ["mistakes", "clips", "phone"] }, { video: { mediaId: "m", name: "take.mp4", seconds }, perMinute })
        if (answer === "quote_unavailable") throw new Error("unavailable")
        const idOf = (part: string) => (answer.parts.find((p) => p.part === part)!.price as { items: ReadonlyArray<{ creditId: string }> }).items[0]!.creditId
        const pack = unitsOf(idOf("pack"), /^podcast-pack:per-15s:(\d+)u$/)
        const plan = unitsOf(idOf("mistakes"), /^edit-plan:tighten:economy:(\d+)m$/)
        const blocks = unitsOf(idOf("faces"), /^speaker-frames:(\d+)u$/)
        // The video's length is reported as the editor has it.
        expect(answer.video?.seconds).toBe(seconds)
        // Any length a route may measure, from the editor's to half a second more, is held at most the units quoted.
        for (let ms = 0; ms <= MEASURE_MARGIN_MS; ms += 5) {
          const m = seconds + ms / 1000
          const at = `${seconds} s measured ${m} s${perMinute ? " per minute" : ""}`
          expect(packUnits(m), at).toBeLessThanOrEqual(pack)
          expect(unitsOf(editPlanReserveCreditId("tighten", "economy", m, perMinute), /:(\d+)m$/), at).toBeLessThanOrEqual(plan)
          expect(speakerFramesBlocks(speakerFramesBareVideoFrames(m)), at).toBeLessThanOrEqual(blocks)
        }
        // And no more than half a second's margin: what the route holds at the editor's length plus 0.5 s.
        expect(pack).toBe(packUnits(seconds + 0.5))
        expect(blocks).toBe(speakerFramesBlocks(speakerFramesBareVideoFrames(seconds + 0.5)))
      }
    }
    // At a unit's edge: 59.5 s is quoted the four 15-second units of 60 s; a millisecond more, five.
    const packAt = (seconds: number) => {
      const answer = quote({ steps: ["clips"] }, { video: { mediaId: "m", name: "take.mp4", seconds }, heard: true, framed: true })
      if (answer === "quote_unavailable") throw new Error("unavailable")
      return (answer.parts[0]!.price as { items: ReadonlyArray<{ creditId: string }> }).items[0]!.creditId
    }
    expect(packAt(59.5)).toBe("podcast-pack:per-15s:4u")
    expect(packAt(59.501)).toBe("podcast-pack:per-15s:5u")
    // The edit plan stays within its longest source (180 minutes).
    const longest = quote({ steps: ["mistakes"] }, { video: { mediaId: "m", name: "take.mp4", seconds: 10_800 }, perMinute: true, heard: true })
    if (longest === "quote_unavailable") throw new Error("unavailable")
    expect((longest.parts.find((p) => p.part === "mistakes")!.price as { items: ReadonlyArray<{ creditId: string }> }).items[0]!.creditId).toBe("edit-plan:tighten:economy:180m")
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
