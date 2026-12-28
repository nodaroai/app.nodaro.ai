// @test-units-by-name it names only routable video models and node types, never a node unit
import { describe, expect, it } from "vitest"
import {
  type RouteRequestDefaults,
  ROUTABLE_VIDEO_MODELS,
  ROUTE_CHOICE_SETTINGS,
  nodeRouteChoiceAsk,
  nodeSettingHiddenChoices,
  routeChoiceAskOf,
  routeChoiceJudgedSettings,
  routeDraftOffered,
  routeRequestDefaultsOf,
  routeRequestSettings,
  isRouteOnlyModel,
} from "@nodaro/render-rules"
import { kling45Request } from "../../providers/kie/kling45.js"
import { buildPixverseV7Request } from "../../providers/kie/pixverse-v7.js"
import { buildMuseVideo2Request, museVideo2DurationSec } from "../../providers/kie/muse-video-2.js"
import { museVideo2RoutedBody } from "../../providers/kie/routed-bodies.js"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { getVideoAudioCapability, videoAudioIntent } from "@nodaro/shared/models"
import { kling45NeedsRoute } from "../kling45-inputs.js"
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
const pixverse = buildPixverseV7Request("p", undefined, undefined, undefined).input
const kling = kling45Request({ prompt: "p" }).routed
const muse = museVideo2RoutedBody(buildMuseVideo2Request({
  prompt: "p", durationSec: museVideo2DurationSec(undefined, KIE_VIDEO_MODELS["muse-video-2"]?.allowedDurations ?? []),
}).input)
const ADAPTER_SENDS: Readonly<Record<string, RouteRequestDefaults>> = {
  "pixverse-v7": {
    resolution: String(pixverse.quality), durationSec: num(pixverse.duration),
    aspectRatio: String(pixverse.aspect_ratio), sound: pixverse.generate_audio_switch === true,
  },
  "kling-4-5-preview": {
    resolution: kling.resolution, durationSec: kling.duration,
    aspectRatio: kling.aspect_ratio, sound: kling.generate_audio,
  },
  "minimax-h3": { resolution: MODEL_CATALOG["minimax-h3"]!.unlistedResolutionRendersAs, sound: true },
  // Muse Video 2.0's builder sends a size and a length on every run, and its clips always carry
  // sound. Its shape follows the start frame when none is asked, so none is named (as MiniMax H3's).
  "muse-video-2": {
    resolution: String(muse.resolution), durationSec: num(muse.duration), sound: muse.generate_audio === true,
  },
}

describe("what a routable model's request asks when a setting is unset", () => {
  // A model served only by a route has no default provider to match: what it asks is its row's
  // (ROUTE_ONLY_VIDEO_ROUTES, held in route-only-catalog.test.ts).
  it.each(ROUTABLE_VIDEO_MODELS.filter((m) => !isRouteOnlyModel(m)))("%s matches the default provider's own request on both lanes", (model) => {
    const asks = routeRequestDefaultsOf(model)
    const adapter = ADAPTER_SENDS[model]
    // Check the actual request even when both lane declarations also supply defaults.
    if (adapter) expect(asks, model).toMatchObject(adapter)
    for (const lane of [KIE_VIDEO_MODELS, KIE_TEXT_TO_VIDEO_MODELS]) {
      const params = lane[model]?.extraParams as Record<string, unknown> | undefined
      const expected = {
        resolution: typeof params?.resolution === "string" ? params.resolution : adapter?.resolution,
        durationSec: num(params?.duration) ?? adapter?.durationSec,
        aspectRatio: typeof params?.aspect_ratio === "string" ? params.aspect_ratio : adapter?.aspectRatio,
        sound: (params?.generate_audio ?? params?.audio ?? params?.generate_audio_switch ?? adapter?.sound) === true,
      }
      expect({ model, ...asks }).toEqual({ model, ...Object.fromEntries(Object.entries(expected).filter(([, v]) => v !== undefined)) })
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

describe("the sound a request asks for", () => {
  const SOUND = [{ sound: true }, { sound: false }, { generateAudio: true }, { generateAudio: false }, { sound: true, generateAudio: false }, { sound: false, generateAudio: true }]
  it.each(ROUTABLE_VIDEO_MODELS.filter((m) => getVideoAudioCapability(m).field !== undefined))("%s: the one its default provider is sent, whichever field says it", (model) => {
    for (const request of SOUND) expect(routeRequestSettings({ model, ...request }).generateAudio, JSON.stringify(request)).toBe(videoAudioIntent(model, request))
  })

  it("Kling 4.5 Preview is judged silent exactly where its run asks for no sound", () => {
    for (const request of [{}, ...SOUND]) expect(kling45NeedsRoute(request), JSON.stringify(request)).toBe(videoAudioIntent("kling-4-5-preview", request) === false)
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
