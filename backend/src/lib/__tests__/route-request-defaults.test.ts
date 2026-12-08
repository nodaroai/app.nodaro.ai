// @test-units-by-name it names only routable video models and node types, never a node unit
import { describe, expect, it } from "vitest"
import {
  ROUTABLE_VIDEO_MODELS,
  ROUTE_CHOICE_SETTINGS,
  nodeRouteChoiceAsk,
  nodeSettingHiddenChoices,
  routeChoiceAskOf,
  routeChoiceJudgedSettings,
  routeDraftOffered,
  routeRequestDefaultsOf,
  routeRequestSettings,
} from "@nodaro/render-rules"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS, RESOLUTION_CONSUMING_PARAM_ADAPTERS } from "../../providers/kie/models.js"

/**
 * The ONE filling of a request's unset settings (`routeRequestSettings`) and the
 * ONE decision of what a run is judged on (`routeChoiceJudgedSettings`), which
 * admission, the check before a run, every estimate and the editor share
 * (`@nodaro/render-rules` route-choices.ts).
 */
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : undefined)

/**
 * What a model's own request adapter sends when the request leaves a setting
 * unset, beyond its `extraParams`. MiniMax H3's adapter (`applyMinimaxH3Params`)
 * always sends a size, the one its catalog says an unset request renders at,
 * and every one of its videos carries a soundtrack (it has no sound-off lever).
 */
const ADAPTER_SENDS: Readonly<Record<string, { readonly resolution?: string; readonly sound?: boolean }>> = {
  "minimax-h3": { resolution: MODEL_CATALOG["minimax-h3"]!.unlistedResolutionRendersAs, sound: true },
}

describe("what a routable model's request asks when a setting is unset", () => {
  it("is the default provider's own request, on both lanes, for every routable model", () => {
    for (const model of ROUTABLE_VIDEO_MODELS) {
      const asks = routeRequestDefaultsOf(model)
      for (const lane of [KIE_VIDEO_MODELS, KIE_TEXT_TO_VIDEO_MODELS]) {
        const params = lane[model]?.extraParams as Record<string, unknown> | undefined
        const adapter = ADAPTER_SENDS[model]
        const expected = {
          resolution: typeof params?.resolution === "string" ? params.resolution : adapter?.resolution,
          durationSec: num(params?.duration),
          aspectRatio: typeof params?.aspect_ratio === "string" ? params.aspect_ratio : undefined,
          sound: params?.generate_audio === true || params?.audio === true || adapter?.sound === true,
        }
        expect({ model, ...asks }).toEqual({ model, ...Object.fromEntries(Object.entries(expected).filter(([, v]) => v !== undefined)) })
      }
    }
  })

  it("an adapter's own sends are the adapter's: MiniMax H3's always pins the size it renders", () => {
    expect(RESOLUTION_CONSUMING_PARAM_ADAPTERS.has("minimax-h3")).toBe(true)
    expect(Object.keys(ADAPTER_SENDS).every((m) => ROUTABLE_VIDEO_MODELS.includes(m))).toBe(true)
  })

  it("fills a request: a draft's size, a one-size model's size, a 4K spelling, the value, the default; sound off when voiced", () => {
    expect(routeRequestSettings({ model: "seedance-2-5" })).toEqual({ resolution: "720p", durationSec: 8, aspectRatio: "adaptive", generateAudio: true })
    expect(routeRequestSettings({ model: "seedance-2-5", draft: true, resolution: "1080p" }).resolution).toBe("480p")
    expect(routeRequestSettings({ model: "magi-2", resolution: "720p" }).resolution).toBe("1080p")
    expect(routeRequestSettings({ model: "seedance-2-5", referenceTaskType: "edit", aspectRatio: "16:9" }).aspectRatio).toBe("adaptive")
    expect(routeRequestSettings({ model: "seedance-2-5", voiced: true, generateAudio: true }).generateAudio).toBe(false)
    expect(routeRequestSettings({ model: "kling-4", pricedSec: 5 })).toEqual({ durationSec: 5, generateAudio: false })
  })
})

describe("what a run is judged on (one decision for the host and the editor)", () => {
  const all = new Set(ROUTE_CHOICE_SETTINGS)
  it("a generation node or lane: every setting", () => {
    for (const nodeType of ["generate-video", "image-to-video", "text-to-video"]) expect(routeChoiceJudgedSettings({ nodeType })).toEqual(all)
    expect(routeChoiceJudgedSettings({ lane: "image-to-video" })).toEqual(all)
    expect(routeChoiceJudgedSettings({})).toEqual(all)
  })

  it("an edit, an extend, a lip sync or a voiced run: its mode (and a declared reference mode), never its size, length, shape or sound", () => {
    for (const nodeType of ["video-to-video", "extend-video", "lip-sync"]) expect([...routeChoiceJudgedSettings({ nodeType })]).toEqual(["mode"])
    for (const lane of ["extend-video", "lip-sync"]) expect([...routeChoiceJudgedSettings({ lane })]).toEqual(["mode"])
    expect([...routeChoiceJudgedSettings({ nodeType: "generate-video", voiced: true })]).toEqual(["mode"])
    expect([...routeChoiceJudgedSettings({ lane: "text-to-video", referenceTaskType: "edit" })].sort()).toEqual(["mode", "referenceTaskType"])
    expect([...routeChoiceJudgedSettings({ nodeType: "generate-video", referenceTaskType: "extend" })].sort()).toEqual(["mode", "referenceTaskType"])
  })

  it("Generate Video Pro: its mode and planned clip lengths; a finalize: its size; any other node: nothing", () => {
    expect([...routeChoiceJudgedSettings({ nodeType: "generate-video-pro" })].sort()).toEqual(["duration", "mode"])
    expect([...routeChoiceJudgedSettings({ nodeType: "video-upscale" })]).toEqual(["resolution"])
    expect([...routeChoiceJudgedSettings({ nodeType: "text" })]).toEqual([])
  })

  it("the asks and the controls follow it: an edit's Auto length is never judged nor hidden; a generation node's is", () => {
    const hidden = { duration: ["auto"], resolution: ["1080p"] }
    const settings = routeRequestSettings({ model: "seedance-2-5", duration: -1, resolution: "1080p", referenceTaskType: "edit" })
    expect(routeChoiceAskOf({ model: "seedance-2-5", lane: "text-to-video", referenceTaskType: "edit", settings })).toEqual({ referenceTaskType: "edit" })
    expect(routeChoiceAskOf({ model: "seedance-2-5", lane: "image-to-video", settings: routeRequestSettings({ model: "seedance-2-5", duration: -1 }) }).duration).toBe(-1)
    // Controls: a mode-only node narrows nothing; a generation node narrows what it is judged on.
    expect(nodeSettingHiddenChoices("video-to-video", { provider: "seedance-2-5" }, "duration", () => hidden)).toBeNull()
    expect(nodeSettingHiddenChoices("generate-video-pro", { provider: "seedance-2-5" }, "duration", () => hidden)).toBeNull()
    expect(nodeSettingHiddenChoices("generate-video", { provider: "seedance-2-5", referenceTaskType: "edit" }, "duration", () => hidden)).toBeNull()
    expect(nodeSettingHiddenChoices("generate-video", { provider: "seedance-2-5" }, "duration", () => hidden)).toBe(hidden)
    // The node's own ask (the editor's notice) reads the same decision.
    expect(nodeRouteChoiceAsk("video-to-video", { provider: "seedance-2-5" })).toEqual({ mode: "v2v" })
  })

  it("the Draft lever is offered only where the draft's size and its finalize's 1080p both are", () => {
    expect(routeDraftOffered(null)).toBe(true)
    expect(routeDraftOffered({ resolution: ["720p"] })).toBe(true)
    expect(routeDraftOffered({ resolution: ["1080p"] })).toBe(false)
    expect(routeDraftOffered({ resolution: ["480p"] })).toBe(false)
  })
})
