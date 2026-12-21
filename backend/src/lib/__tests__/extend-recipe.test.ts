import { describe, it, expect } from "vitest"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { EXTEND_VIDEO_PROVIDERS, SEEDANCE_2_EXTEND_STITCH, SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC, VIDEO_REF_VIDEO_DURATION_LIMITS, applyVideoNegativePrompt, getMaxVideoPromptChars, isTailExtendProvider } from "@nodaro/shared/models"
import {
  extendSourceTooShortMessage,
  extensionTooShort,
  extensionTooShortMessage,
  isTailRecipeProvider,
  tailCutSec,
  tailRecipeSeconds,
  TAIL_RECIPES,
} from "../extend-recipe.js"
import { buildKling4Request } from "../../providers/kie/kling4.js"
import { buildMuseVideo2Request, MUSE_VIDEO_2_PROMPT_MAX } from "../../providers/kie/muse-video-2.js"

// The tail recipe is what a tail-recipe Extend Video run does: the window it
// snaps the seconds into is a second copy of the provider's catalog
// `durations` (which the editor offers and the price rows cover), so the two
// are held equal here.

describe("TAIL_RECIPES", () => {
  it.each(Object.keys(TAIL_RECIPES) as (keyof typeof TAIL_RECIPES)[])(
    "each recipe's window equals its catalog durations (%s)",
    (provider) => {
      const durations = MODEL_CATALOG[provider]?.durations
      expect(durations?.length).toBeGreaterThan(0)
      expect(TAIL_RECIPES[provider].window).toEqual({ min: Math.min(...durations!), max: Math.max(...durations!) })
    },
  )

  // Seedance 2.5 (decided 2026-11-12): the provider guide's extension trigger,
  // naming the seconds added. Seedance 2.0 keeps the 2026-07-12 spike's template.
  it("prompts Seedance 2.5 with the guide's extension trigger, and 2.0 with its template", () => {
    expect(TAIL_RECIPES["seedance-2-5-extend"].prompt("x", 8)).toBe("Extend @video_1 forward by 8 seconds: x")
    expect(TAIL_RECIPES["seedance-2-5-extend"].prompt("  x  ", 25)).toBe("Extend @video_1 forward by 25 seconds: x")
    expect(TAIL_RECIPES["seedance-2-0-extend"].prompt("  x  ", 8)).toBe("extend @video_1 as follows:\nx")
  })

  it('the Kling prompt is "Continue @video_1 as one continuous shot, starting exactly where it ends: <prompt>"', () => {
    expect(TAIL_RECIPES["kling-4-extend"].prompt("she opens the door", 5)).toBe(
      "Continue @video_1 as one continuous shot, starting exactly where it ends: she opens the door",
    )
    expect(TAIL_RECIPES["kling-4-extend"].prompt("  x  ", 5)).toBe("Continue @video_1 as one continuous shot, starting exactly where it ends: x")
  })

  it("a missing prompt in untyped job data never throws", () => {
    expect(TAIL_RECIPES["seedance-2-5-extend"].prompt(undefined, 8)).toBe("Extend @video_1 forward by 8 seconds: ")
    expect(TAIL_RECIPES["seedance-2-0-extend"].prompt(null, 8)).toBe("extend @video_1 as follows:\n")
    expect(TAIL_RECIPES["kling-4-extend"].prompt(undefined, 5)).toBe("Continue @video_1 as one continuous shot, starting exactly where it ends: ")
  })

  // Seedance 2.5 runs the provider guide's recipe: the source's last 10 s,
  // declared as an extension, no start image — so nothing at the join is a
  // duplicate, and the stitch neither searches nor trims (a hard cut, the
  // sound crossfaded). Seedance 2.0 is exactly what it was.
  it("Seedance 2.5: the last 10 s, declared as an extension, no start image, a hard cut", () => {
    const r = TAIL_RECIPES["seedance-2-5-extend"]
    expect(r.tailSec).toBe(10)
    expect(r.startImage).toBe(false)
    expect(r.referenceTaskType).toBe("extend")
    expect(r.stitch).toEqual({ fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 }, audioFadeSec: 0.15 })
  })

  it("Seedance 2.0: the last 2 s, the last frame as the start image, undeclared, the smart stitch", () => {
    const r = TAIL_RECIPES["seedance-2-0-extend"]
    expect(r.tailSec).toBe(2)
    expect(r.startImage).toBe(true)
    expect(r.referenceTaskType).toBeUndefined()
    expect(r.stitch).toEqual({
      smartCut: { framesFromPrev: 8, framesFromNext: 8 },
      fallbackTrims: { trimEndFrames: SEEDANCE_2_EXTEND_STITCH.trimTailFrames, trimStartFrames: SEEDANCE_2_EXTEND_STITCH.trimHeadFrames },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
    })
    expect(r.stitch.fallbackTrims).toEqual({ trimEndFrames: 4, trimStartFrames: 3 })
  })

  it("Kling 4 generates on Kling 4.0", () => {
    expect(TAIL_RECIPES["kling-4-extend"].genModel).toBe("kling-4")
  })

  // The seconds a run adds, read once for the route (what it queues), the
  // worker (what it generates) and the output-length rule (what it records);
  // each of those is held to this function in its own test.
  it("tailRecipeSeconds: the catalog default when unset, rounded, held in the window", () => {
    expect(tailRecipeSeconds("seedance-2-5-extend", undefined)).toBe(8)
    expect(tailRecipeSeconds("seedance-2-0-extend", undefined)).toBe(8)
    expect(tailRecipeSeconds("seedance-2-5-extend", 25)).toBe(25)
    expect(tailRecipeSeconds("seedance-2-0-extend", 25)).toBe(15)
    expect(tailRecipeSeconds("seedance-2-5-extend", 45)).toBe(30)
    expect(tailRecipeSeconds("seedance-2-5-extend", 2)).toBe(4)
    expect(tailRecipeSeconds("seedance-2-0-extend", 12.4)).toBe(12)
    expect(tailRecipeSeconds("seedance-2-0-extend", "12")).toBe(12)
    expect(tailRecipeSeconds("seedance-2-5-extend", "not a number")).toBe(8)
    expect(tailRecipeSeconds("seedance-2-5-extend", null)).toBe(8)
    expect(tailRecipeSeconds("seedance-2-5-extend", {})).toBe(8)
    // Kling 4: its own 5 s default and 3–30 s window.
    expect(tailRecipeSeconds("kling-4-extend", undefined)).toBe(5)
    expect(tailRecipeSeconds("kling-4-extend", 2)).toBe(3)
    expect(tailRecipeSeconds("kling-4-extend", 3)).toBe(3)
    expect(tailRecipeSeconds("kling-4-extend", 22)).toBe(22)
    expect(tailRecipeSeconds("kling-4-extend", 45)).toBe(30)
  })

  // The shortest source a Seedance run can continue is the shortest reference
  // Seedance takes (KIE refuses a shorter r2v clip), not the 2 s tail the run
  // asks for: a 1.97 s clip sends all it has. One value for the route and the worker.
  it.each(["seedance-2-5-extend", "seedance-2-0-extend"] as const)(
    "the source floor is Seedance's minimum reference length (%s)",
    (provider) => {
      expect(TAIL_RECIPES[provider].minSourceSec).toBe(SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC)
    },
  )

  // Kling 4 sends a 3 s tail, and continues any source down to the shortest
  // reference it takes (2 s): a shorter source sends all its picture.
  it("Kling 4 sends a 3 s tail and continues a source down to Kling's 2 s reference floor", () => {
    expect(TAIL_RECIPES["kling-4-extend"].tailSec).toBe(3)
    expect(TAIL_RECIPES["kling-4-extend"].minSourceSec).toBe(2)
    expect(TAIL_RECIPES["kling-4-extend"].minSourceSec).toBe(VIDEO_REF_VIDEO_DURATION_LIMITS["kling-4"]!.minSec)
  })

  // The tail a run cuts: the recipe's tail, or the whole picture when the
  // source has less (a source at or above the floor, the only one that runs).
  it("tailCutSec: the recipe's tail, or all of a shorter picture", () => {
    expect(tailCutSec("kling-4-extend", 10)).toBe(3)
    expect(tailCutSec("kling-4-extend", 3)).toBe(3)
    expect(tailCutSec("kling-4-extend", 2.5)).toBe(2.5)
    expect(tailCutSec("kling-4-extend", 2)).toBe(2)
    // Seedance 2.5 sends the source's last 10 s: a 6 s picture is sent whole.
    expect(tailCutSec("seedance-2-5-extend", 6)).toBe(6)
    expect(tailCutSec("seedance-2-5-extend", 25)).toBe(10)
    expect(tailCutSec("seedance-2-0-extend", 1.97)).toBe(1.97)
  })

  it.each(Object.keys(TAIL_RECIPES) as (keyof typeof TAIL_RECIPES)[])(
    "a source at the floor is never longer than the tail it sends (%s)",
    (provider) => {
      expect(TAIL_RECIPES[provider].minSourceSec).toBeLessThanOrEqual(TAIL_RECIPES[provider].tailSec)
    },
  )

  it("names the provider and its floor when a source is too short", () => {
    expect(extendSourceTooShortMessage("seedance-2-0-extend", 1.2)).toBe(
      "Source video is too short to extend: Seedance 2.0 Extend needs at least 1.8s of footage to continue from (got 1.20s).",
    )
  })

  it("isTailRecipeProvider answers for its own keys only", () => {
    expect(isTailRecipeProvider("seedance-2-5-extend")).toBe(true)
    expect(isTailRecipeProvider("seedance-2-0-extend")).toBe(true)
    expect(isTailRecipeProvider("kling-4-extend")).toBe(true)
    expect(isTailRecipeProvider("kling-4")).toBe(false)
    expect(isTailRecipeProvider("seedance-2-extend")).toBe(false)
    expect(isTailRecipeProvider("veo-extend")).toBe(false)
    expect(isTailRecipeProvider("toString")).toBe(false)
  })

  it("has a recipe for exactly the tail-recipe providers the shared list names", () => {
    expect(Object.keys(TAIL_RECIPES)).toEqual(EXTEND_VIDEO_PROVIDERS.filter(isTailExtendProvider))
  })
})

// An extension whose picture is shorter than half the seconds the run is
// billed for fails the run with a full refund: neither the source alone nor
// the source with the short extension is delivered.
describe("extensionTooShort", () => {
  it("is short below half the billed seconds; exactly half and above are not", () => {
    expect(extensionTooShort(2, 5)).toBe(true)
    expect(extensionTooShort(2.49, 5)).toBe(true)
    expect(extensionTooShort(3.99, 8)).toBe(true)
    expect(extensionTooShort(2.5, 5)).toBe(false)
    expect(extensionTooShort(4, 8)).toBe(false)
    expect(extensionTooShort(1.5, 3)).toBe(false)
    expect(extensionTooShort(5, 5)).toBe(false)
    expect(extensionTooShort(8.2, 5)).toBe(false)
  })

  it("is short when there is no picture: none, zero, or a length that does not read", () => {
    expect(extensionTooShort(undefined, 5)).toBe(true)
    expect(extensionTooShort(0, 5)).toBe(true)
    expect(extensionTooShort(Number.NaN, 5)).toBe(true)
  })

  it("says what the model returned against what the run is billed for, and that nothing was charged", () => {
    expect(extensionTooShortMessage(2, 5)).toBe(
      "The model returned only 2.0s of the 5s extension, so nothing was charged. Try again.",
    )
    // Rounded down, so a refused length never reads as the half that passes.
    expect(extensionTooShortMessage(2.46, 5)).toBe(
      "The model returned only 2.4s of the 5s extension, so nothing was charged. Try again.",
    )
    expect(extensionTooShortMessage(undefined, 8)).toBe(
      "The model returned only 0.0s of the 8s extension, so nothing was charged. Try again.",
    )
  })
})

// A Kling 4 Extend prompt reaches Kling 4.0 wrapped: the recipe's wrapper
// before the user's prompt, and the opening-frame sentence the reference
// endpoint adds after it. The cap the route and the editor hold the user's
// prompt to (`getMaxVideoPromptChars("kling-4-extend")`) leaves exactly that
// room in Kling 4.0's own, so a prompt at the cap — its "Avoid: …" clause
// last — reaches Kling whole.
describe("the Kling 4 Extend prompt cap", () => {
  const FRAME = "https://cdn.example.com/extend-last-frame.png"
  const TAIL = "https://cdn.example.com/extend-tail.mp4"
  const sentToKling = (userPrompt: string): string =>
    String(buildKling4Request({
      provider: "kling-4",
      prompt: TAIL_RECIPES["kling-4-extend"].prompt(userPrompt, 5),
      durationSec: 5,
      startFrameUrl: FRAME,
      referenceVideoUrls: [TAIL],
    }).input.prompt)

  it("leaves Kling 4.0's limit exactly the room the wrapper and the opening-frame sentence take", () => {
    const overhead = sentToKling("").length
    expect(overhead).toBeGreaterThan(0)
    expect(getMaxVideoPromptChars("kling-4-extend") + overhead).toBe(getMaxVideoPromptChars("kling-4"))
  })

  it("a prompt at the cap reaches Kling whole, its Avoid clause included, within Kling 4.0's limit", () => {
    const { prompt } = applyVideoNegativePrompt("a".repeat(20_000), "blurry faces", "kling-4-extend")
    expect(prompt!.length).toBe(getMaxVideoPromptChars("kling-4-extend"))
    const sent = sentToKling(prompt!)
    expect(sent.length).toBeLessThanOrEqual(getMaxVideoPromptChars("kling-4"))
    expect(sent).toContain("Avoid: blurry faces")
    expect(sent.endsWith("Use @image_1 as the opening (first) frame of the video.")).toBe(true)
  })
})

// Decided 2026-11-16: Seedance 2.5 Flash Extend is Seedance 2.5's recipe on
// the Flash model, MP4 only, its tail fitted into Flash's pixel window.
describe("seedance-2-5-flash-extend's recipe", () => {
  const flash = TAIL_RECIPES["seedance-2-5-flash-extend"]
  const sibling = TAIL_RECIPES["seedance-2-5-extend"]

  it("is Seedance 2.5's recipe on seedance-2-5-flash, without the MOV chain (its shortest source apart)", () => {
    expect(flash.genModel).toBe("seedance-2-5-flash")
    expect(flash.movChain).toBeUndefined()
    expect(sibling.movChain).toBe(true)
    const { genModel: _g, movChain: _m, prompt: _p, minSourceSec: _f, ...rest } = flash
    const { genModel: _sg, movChain: _sm, prompt: _sp, minSourceSec: _sf, ...siblingRest } = sibling
    expect(rest).toEqual(siblingRest)
    expect(flash.prompt("x", 8)).toBe(sibling.prompt("x", 8))
  })

  it("its prompt ceiling fits under Seedance 2.5 Flash's own, with room for the recipe's wrapper", () => {
    const ceiling = getMaxVideoPromptChars("seedance-2-5-flash-extend")
    expect(ceiling).toBe(getMaxVideoPromptChars("seedance-2-5-extend"))
    expect(flash.prompt("x".repeat(ceiling), 30).length).toBeLessThanOrEqual(getMaxVideoPromptChars("seedance-2-5-flash"))
  })

  // Decided 2026-11-16: Flash's documented 2 s, never the 2.0 family's measured 1.8 s.
  it("continues a source of at least Flash's documented 2 s; Seedance 2.5 keeps its 1.8 s", () => {
    expect(flash.minSourceSec).toBe(2)
    expect(flash.minSourceSec).toBe(VIDEO_REF_VIDEO_DURATION_LIMITS["seedance-2-5-flash"]!.minSec)
    expect(sibling.minSourceSec).toBe(SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC)
    expect(extendSourceTooShortMessage("seedance-2-5-flash-extend", 1.9)).toContain("at least 2s")
  })
})

// Decided 2026-11-17: Gemini Omni Flash 1.2 on fal — the source's last 10 s,
// the prompt as written, the model's clip of the tail + the new seconds cut
// to the new seconds, joined by PixVerse V6's native-extend stitch.
describe("Gemini Omni Flash 1.2 Extend's recipe", () => {
  const gemini = TAIL_RECIPES["gemini-omni-flash-1-2-extend"]

  it("sends the last 10 s (all of a shorter source) from a source of about 4 s or more, adding 3–10 s on fal", () => {
    expect(gemini.genModel).toBe("gemini-omni-flash-1-2")
    expect(gemini.transport).toBe("fal")
    expect(gemini.returnsSentClip).toBe(true)
    expect(gemini.tailSec).toBe(10)
    // About 4 s: 4 less the quarter second the sent-seconds rule allows (decided 2026-11-17).
    expect(gemini.minSourceSec).toBe(3.75)
    expect(gemini.window).toEqual({ min: 3, max: 10 })
    expect(gemini.startImage).toBe(false)
    expect(gemini.referenceTaskType).toBeUndefined()
    expect(gemini.movChain).toBeUndefined()
    expect(tailCutSec("gemini-omni-flash-1-2-extend", 42)).toBe(10)
    expect(tailCutSec("gemini-omni-flash-1-2-extend", 6.5)).toBe(6.5)
    expect(extendSourceTooShortMessage("gemini-omni-flash-1-2-extend", 3.5)).toContain("at least 3.75s")
  })

  it("sends the user's prompt as written: no reference syntax, nothing wrapped around it", () => {
    expect(gemini.prompt("  she turns and runs  ", 8)).toBe("she turns and runs")
    expect(gemini.prompt(undefined, 8)).toBe("")
  })

  it("joins the new seconds as the native extend does: an 8 × 8 smart cut, no trims without a match, leading repeats dropped", () => {
    expect(gemini.stitch).toEqual({
      smartCut: { framesFromPrev: 8, framesFromNext: 8 },
      fallbackTrims: { trimEndFrames: 0, trimStartFrames: 0 },
      audioFadeSec: SEEDANCE_2_EXTEND_STITCH.audioFadeSec,
      dropLeadingRepeats: true,
    })
  })

  it("every other recipe is generated on KIE and returns the new seconds alone (byte-identical recipes)", () => {
    for (const provider of ["seedance-2-5-extend", "seedance-2-5-flash-extend", "seedance-2-0-extend", "kling-4-extend"] as const) {
      expect(TAIL_RECIPES[provider].transport, provider).toBeUndefined()
      expect(TAIL_RECIPES[provider].returnsSentClip, provider).toBeUndefined()
      expect(TAIL_RECIPES[provider].stitch.dropLeadingRepeats, provider).toBeUndefined()
    }
  })
})

// Decided 2026-12-10: Extend Video on HappyWan and HappyWan Prime — Seedance
// 2.5's recipe (10 s window, declared `extend`, no start image, hard cut) in
// HappyWan's own reference token.
describe("happywan-extend and happywan-prime-extend's recipes", () => {
  const sibling = TAIL_RECIPES["seedance-2-5-flash-extend"]

  for (const [provider, genModel] of [["happywan-extend", "happywan"], ["happywan-prime-extend", "happywan-prime"]] as const) {
    const recipe = TAIL_RECIPES[provider]

    it(`${provider} is Seedance 2.5 Flash's recipe on ${genModel}, in HappyWan's words`, () => {
      expect(isTailRecipeProvider(provider)).toBe(true)
      expect(recipe.genModel).toBe(genModel)
      expect(recipe.movChain).toBeUndefined()
      expect(recipe.referenceTaskType).toBe("extend")
      expect(recipe.startImage).toBe(false)
      const { genModel: _g, prompt: _p, minSourceSec: _f, window: _w, ...rest } = recipe
      const { genModel: _sg, prompt: _sp, minSourceSec: _sf, window: _sw, ...siblingRest } = sibling
      expect(rest).toEqual(siblingRest)
      expect(recipe.prompt("the drone climbs", 8)).toBe("Continue Video1 forward by 8 seconds: the drone climbs")
    })

    it(`${provider} continues a source of at least HappyWan's shortest reference video, 2 s`, () => {
      expect(recipe.minSourceSec).toBe(2)
      expect(recipe.minSourceSec).toBe(VIDEO_REF_VIDEO_DURATION_LIMITS[genModel]!.minSec)
      expect(extendSourceTooShortMessage(provider, 1.9)).toContain("at least 2s")
    })

    it(`${provider} adds 2–45 s, its catalog window, and fits its prompt under ${genModel}'s ceiling`, () => {
      expect(recipe.window).toEqual({ min: 2, max: 45 })
      expect(tailRecipeSeconds(provider, undefined)).toBe(5)
      expect(tailRecipeSeconds(provider, 60)).toBe(45)
      const ceiling = getMaxVideoPromptChars(provider)
      expect(recipe.prompt("x".repeat(ceiling), 45).length).toBeLessThanOrEqual(getMaxVideoPromptChars(genModel))
    })
  }

  it("the sent and added seconds fit HappyWan's 90 s input-plus-output ceiling", () => {
    const limits = VIDEO_REF_VIDEO_DURATION_LIMITS["happywan"]!
    expect(TAIL_RECIPES["happywan-extend"].tailSec + TAIL_RECIPES["happywan-extend"].window.max).toBeLessThanOrEqual(90)
    expect(TAIL_RECIPES["happywan-extend"].tailSec).toBeLessThanOrEqual(limits.maxSec)
  })
})

// Decided 2026-12-20: Extend Video on Muse Video 2.0 — the source's last 10 s
// as the previous video, declared `extend`, no start image, a hard cut. The
// model answers with the new seconds alone (measured 2026-12-20): nothing is
// cut from its delivery. Its prompt leads with continuing the same shot.
describe("muse-video-2-extend's recipe", () => {
  const recipe = TAIL_RECIPES["muse-video-2-extend"]

  it("continues the source's last 10 s on Muse Video 2.0, declared extend, with no start image", () => {
    expect(isTailRecipeProvider("muse-video-2-extend")).toBe(true)
    expect(recipe.genModel).toBe("muse-video-2")
    expect(recipe.tailSec).toBe(10)
    expect(recipe.referenceTaskType).toBe("extend")
    expect(recipe.startImage).toBe(false)
    expect(recipe.transport).toBeUndefined()
    expect(recipe.movChain).toBeUndefined()
    expect(recipe.returnsSentClip).toBeUndefined()
    // Its answer may be the new seconds alone or the sent clip with them: the
    // new part of the second is joined as Gemini Omni Flash 1.2's is.
    expect(recipe.mayReturnSentClip).toEqual({ newOnlyPastSec: 1.5, sentClipStitch: TAIL_RECIPES["gemini-omni-flash-1-2-extend"].stitch })
    expect(recipe.stitch.fallbackTrims).toEqual({ trimEndFrames: 0, trimStartFrames: 0 })
  })

  // The lead of the direct probes whose answers were the new seconds alone (decided 2026-12-20).
  it("leads with the same shot and no cut, then the user's text, then the same framing and camera", () => {
    expect(recipe.prompt("the drone climbs", 8)).toBe("Continue the same shot without any cut: the drone climbs, same framing, same camera.")
  })

  it("names neither the clip it continues nor a number of seconds, whatever is added", () => {
    for (const added of [4, 10, 30]) {
      const prompt = recipe.prompt("the drone climbs", added)
      expect(prompt).not.toMatch(/previous video/i)
      expect(prompt).not.toMatch(/\d/)
      expect(prompt).not.toMatch(/@video/i)
    }
  })

  it.each([
    ["the drone climbs.", "the drone climbs"],
    ["the drone climbs!", "the drone climbs"],
    ["the drone climbs?!  ", "the drone climbs"],
    ["the drone climbs...", "the drone climbs"],
    ["the drone climbs…", "the drone climbs"],
    ["the drone climbs,", "the drone climbs"],
    ["  the drone climbs;  ", "the drone climbs"],
    ["she says \"hello.\"", "she says \"hello.\""],
    ["Mr. Smith waves. He turns", "Mr. Smith waves. He turns"],
  ])("ends the sentence once: %j is sent as %j before the close", (text, kept) => {
    expect(recipe.prompt(text, 8)).toBe(`Continue the same shot without any cut: ${kept}, same framing, same camera.`)
  })

  it.each([[""], ["   "], [" . "], [undefined], [null]])("an empty prompt (%j) sends the lead and the close alone", (text) => {
    expect(recipe.prompt(text as string | null | undefined, 8)).toBe("Continue the same shot without any cut, same framing, same camera.")
  })

  it("fits the model's cap with the longest prompt the node takes, the close kept whole", () => {
    const ceiling = getMaxVideoPromptChars("muse-video-2-extend")
    const sent = buildMuseVideo2Request({ prompt: recipe.prompt("x".repeat(ceiling), 30), durationSec: 30, previousVideoUrl: "https://cdn.example/tail.mp4" }).input.prompt as string
    expect(sent.length).toBeLessThanOrEqual(MUSE_VIDEO_2_PROMPT_MAX)
    expect(sent.endsWith("x, same framing, same camera.")).toBe(true)
  })

  it("adds 4–30 s, its catalog window, from a source of at least 2 s", () => {
    expect(recipe.window).toEqual({ min: 4, max: 30 })
    expect(tailRecipeSeconds("muse-video-2-extend", undefined)).toBe(10)
    expect(tailRecipeSeconds("muse-video-2-extend", 60)).toBe(30)
    expect(tailRecipeSeconds("muse-video-2-extend", 2)).toBe(4)
    expect(recipe.minSourceSec).toBe(2)
    expect(extendSourceTooShortMessage("muse-video-2-extend", 1.9)).toContain("at least 2s")
    expect(tailCutSec("muse-video-2-extend", 25)).toBe(10)
    expect(tailCutSec("muse-video-2-extend", 6)).toBe(6)
  })
})

