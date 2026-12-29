// @test-units-by-name it names no node unit
import { describe, expect, it } from "vitest"
import { creditsOfRuns, SETTINGS_TRIED_AT_MOST, shapesOf, type RunGroup } from "@nodaro/render-rules"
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
