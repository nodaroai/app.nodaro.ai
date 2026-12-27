import { describe, expect, it } from "vitest"

import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { VIDEO_GEN_PROVIDERS } from "@nodaro/shared/models"
import type { WiredVideoStart } from "@nodaro/shared/workflow"

import { buildPayload } from "../../../services/workflow-engine/payload-builder.js"
import type { ResolvedInputs } from "../../../services/workflow-engine/types.js"
import { getNodeModelIdentifier, STATIC_CREDIT_COSTS } from "../credits.js"

/** What each kind of wiring gives the run. */
const WIRED: Readonly<Record<WiredVideoStart, ResolvedInputs>> = {
  frame: { startFrameUrl: "https://r2/frame.png" },
  images: { referenceImageUrls: ["https://r2/reference.png"] },
  text: {},
}
const STARTS = Object.keys(WIRED) as WiredVideoStart[]

/** Every length and size a model lists, each also left out. */
function settingsOf(provider: string) {
  const entry = MODEL_CATALOG[provider]
  return [undefined, ...(entry?.resolutions ?? [])].flatMap((resolution) =>
    [undefined, ...(entry?.durations ?? [])].map((duration) => ({ ...(resolution !== undefined && { resolution }), ...(duration !== undefined && { duration }) })))
}

/** The id the workflow run reserves under, or undefined when it refuses the run (a model that needs an image). */
function reservedId(data: Record<string, unknown>, start: WiredVideoStart): string | undefined {
  try {
    return buildPayload({ id: "v", type: "generate-video", data }, "job", WIRED[start]).modelIdentifier
  } catch {
    return undefined
  }
}

describe("a Generate Video node is quoted at the row its run reserves", () => {
  it.each(VIDEO_GEN_PROVIDERS)("%s, for every length and size, from a frame, from images and from text", (provider) => {
    const apart: string[] = []
    for (const start of STARTS) for (const settings of settingsOf(provider)) {
      const data = { provider, prompt: "a fox in the snow", ...settings }
      const reserved = reservedId(data, start)
      if (reserved === undefined) continue
      const quoted = getNodeModelIdentifier({ id: "v", type: "generate-video", data }, { videoStart: start })
      if (quoted !== reserved) apart.push(`${start} ${JSON.stringify(settings)}: quoted ${quoted}, reserved ${reserved}`)
    }
    expect(apart).toEqual([])
  })

  it("with its wires not known, it is quoted at the dearest of them", () => {
    const below: string[] = []
    for (const provider of VIDEO_GEN_PROVIDERS) for (const settings of settingsOf(provider)) {
      const data = { provider, prompt: "a fox in the snow", ...settings }
      const priceOf = (videoStart: WiredVideoStart | undefined) => {
        const id = getNodeModelIdentifier({ id: "v", type: "generate-video", data }, { videoStart })
        return id === undefined ? undefined : STATIC_CREDIT_COSTS[id]
      }
      const unknown = priceOf(undefined)
      const dearest = Math.max(...STARTS.filter((start) => reservedId(data, start) !== undefined).map((start) => priceOf(start) ?? Number.NaN))
      if (unknown === undefined || !(unknown >= dearest)) below.push(`${provider} ${JSON.stringify(settings)}: ${unknown} < ${dearest}`)
    }
    expect(below).toEqual([])
  })
})
