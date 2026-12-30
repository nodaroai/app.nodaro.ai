// @test-units-by-name it names no node unit
import { describe, expect, it } from "vitest"
import { creditsOfRuns, pricesOfRuns, SETTINGS_TRIED_AT_MOST, shapesOf, triesOfOneEstimate, type RunGroup } from "@nodaro/render-rules"
import { getDurationsForModel, getModel } from "@nodaro/shared/model-catalog"
import { settingsProviderModels } from "@nodaro/shared/nodes"
import { STATIC_CREDIT_COSTS, getNodeModelIdentifier } from "../credits.js"

/**
 * The runs of a node whose settings a list fills in, more of them than are told
 * apart: each at the dearest there is, whatever the length of the list, and never
 * at the dearest of the first ones.
 */
const rest = (settings: NonNullable<RunGroup["rest"]>["settings"], nodeType = "generate-video"): RunGroup =>
  ({ runs: 1, row: undefined, empty: new Set(), start: nodeType === "generate-video" ? "frame" : undefined, settings: {}, nodeType, rest: { settings } })
const priceOf = (nodeType: string, own: Record<string, unknown> = {}) => ({ settings }: Pick<RunGroup, "settings">): number =>
  STATIC_CREDIT_COSTS[getNodeModelIdentifier({ id: "node", type: nodeType, data: { prompt: "a street", ...own, ...settings } })] ?? 0

const MODELS = settingsProviderModels("generate-video")
const numbers = (count: number, from = 1) => Array.from({ length: count }, (_, i) => String(from + i))

describe("settings of a list that are more than are tried one by one", () => {
  it.each([
    ["lengths", { duration: numbers(5_000) }],
    ["lengths beside ratios", { duration: numbers(5_000), aspectRatio: numbers(5_000, 9_000) }],
    ["models", { provider: numbers(5_000), duration: numbers(5_000) }],
    ["models that only the run knows", { provider: [undefined], duration: [undefined, ...numbers(5_000)], aspectRatio: [undefined] }],
  ])("%s", (_, settings) => {
    for (const type of ["generate-video", "generate-video-pro", "generate-image"]) {
      const started = performance.now()
      expect(shapesOf(rest(settings, type), MODELS[0]).length).toBeLessThanOrEqual(SETTINGS_TRIED_AT_MOST)
      expect(performance.now() - started).toBeLessThan(1_000)
    }
  })

  it("the dearest of them counts where it stands last", () => {
    const longest = String(Math.max(...getDurationsForModel("kling-3.0")!))
    const values = { provider: ["", ...numbers(3_000), "kling-3.0"], duration: ["", ...numbers(3_000, 100_000).map((n) => `${n} seconds`), longest] }
    expect(creditsOfRuns([rest(values)], "wan-i2v", priceOf("generate-video"))).toBeGreaterThanOrEqual(priceOf("generate-video")({ settings: { provider: "kling-3.0", duration: longest } }))
  })

  it("a video joined from clips counts at the longest that is asked for", () => {
    const shapes = shapesOf(rest({ duration: numbers(5_000) }, "generate-video-pro"), undefined)
    expect(shapes.map(({ settings }) => settings.duration)).toContain("5000")
  })
})

describe("the nodes of one estimate", () => {
  const lengths = getDurationsForModel("kling-3.0")!.map(String)
  const ratios = numbers(Math.floor(SETTINGS_TRIED_AT_MOST / lengths.length) - 1)
  it("share how many settings are tried one by one, and none is priced below its dearest", () => {
    const [tries, own] = [triesOfOneEstimate(), priceOf("generate-video", { provider: "kling-3.0" })]
    const dearest = Math.max(...lengths.map((duration) => own({ settings: { duration } })))
    const asked = Array.from({ length: 100 }, () => {
      let prices = 0
      const [price] = pricesOfRuns([rest({ duration: lengths, aspectRatio: ratios })], "kling-3.0", (group) => (prices++, own(group)), tries)
      expect(price).toBeGreaterThanOrEqual(dearest)
      return prices
    })
    expect(asked[0]).toBe(lengths.length * ratios.length)
    expect(asked.at(-1)).toBeLessThan(50)
    expect(asked.reduce((sum, prices) => sum + prices, 0)).toBeLessThan(15_000)
  })

  it("cost, where the ratio is only known to the run, as much as any ratio of the model does", () => {
    for (const type of ["generate-image", "generate-video"]) for (const model of settingsProviderModels(type)) {
      const { aspectRatios = [], resolutions = [] } = getModel(model) ?? {}
      for (const resolution of [undefined, ...resolutions]) {
        const own = priceOf(type, { provider: model, resolution })
        const shown = pricesOfRuns([rest({ aspectRatio: [undefined, ...numbers(100)] }, type)], model, own, { left: 0 })[0]
        for (const aspectRatio of aspectRatios) expect(shown, `${type} ${model} ${resolution} ${aspectRatio}`).toBeGreaterThanOrEqual(own({ settings: { aspectRatio: String(aspectRatio) } }))
      }
    }
  })

  it("keep the exact price of a few settings when no more are tried", () => {
    const own = priceOf("generate-video", { provider: "kling-3.0" })
    expect(pricesOfRuns([{ runs: 1, row: 0, empty: new Set(), start: undefined, settings: { duration: lengths[0] } }], "kling-3.0", own, { left: 0 })).toEqual([own({ settings: { duration: lengths[0] } })])
  })
})

describe("runs that cannot be told apart", () => {
  it("cost what the dearer of them does, with what is wired to them or without it", () => {
    const wired = { source: "a", target: "node" }
    const blank: RunGroup = { runs: 2, row: undefined, empty: new Set([wired]), start: undefined, settings: {}, rest: { settings: {} } }
    expect(creditsOfRuns([blank], undefined, ({ empty }) => (empty.size > 0 ? 70 : 100))).toBe(200)
    expect(creditsOfRuns([blank], undefined, ({ empty }) => (empty.size > 0 ? 100 : 70))).toBe(200)
    // A blank row that is known is priced as it is.
    expect(creditsOfRuns([{ ...blank, rest: undefined }], undefined, ({ empty }) => (empty.size > 0 ? 70 : 100))).toBe(140)
  })
})

describe("a model that only the run knows", () => {
  it.each(["generate-video", "generate-image"])("counts at the dearest that %s takes", (type) => {
    const own = type === "generate-video" ? { duration: 5 } : {}
    const dearest = Math.max(...settingsProviderModels(type).map((provider) => priceOf(type, own)({ settings: { provider } })))
    const group: RunGroup = { runs: 3, row: 0, empty: new Set(), start: undefined, settings: { provider: undefined }, nodeType: type }
    expect(creditsOfRuns([group], settingsProviderModels(type)[0], priceOf(type, own))).toBeGreaterThanOrEqual(3 * dearest)
  })
})

describe("the bound that stands for all settings of a model", () => {
  /** The rows of a model by length and ratio, on every size it has: `boundOf` prices the longest for all of them. */
  it("no row of a shorter clip costs more than that of the longest", () => {
    const wrong = MODELS.flatMap((provider) => {
      const lengths = getDurationsForModel(provider) ?? []
      const longest = Math.max(...lengths)
      return ["", ...(getModel(provider)?.resolutions ?? [])].flatMap((resolution) => [true, false].flatMap((generateAudio) => {
        const at = (duration: number) => priceOf("generate-video", { provider, resolution: resolution || undefined, generateAudio })({ settings: { duration: String(duration) } })
        return lengths.filter((length) => at(length) > at(longest)).map((length) => `${provider} ${resolution} ${length}s`)
      }))
    })
    expect(wrong).toEqual([])
  })
})
