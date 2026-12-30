// @test-units-by-name names no node type: it reads the film pipeline's own price ids
/**
 * The film estimate (`estimateFilmCredits`, @nodaro/shared: the cost shown
 * before a film is started) against what the pipeline reserves and what the
 * price table holds.
 */
import { describe, expect, it } from "vitest"
import {
  buildVideoCreditModelIdentifier,
  FILM_BASE_CREDITS,
  FILM_KEYFRAME_CREDIT_ID,
  filmClipCost,
  filmLipSyncLineCost,
  KEYFRAME_CREDITS_PER_SHOT,
  VIDEO_CLIP_CREDITS,
  VIDEO_CRITIC_CREDITS_PER_SHOT,
} from "@nodaro/shared/credits"
import { PIPELINE_PINNABLE_VIDEO_MODELS } from "@nodaro/shared/pipeline"
import { pricedOutputDurationSec } from "@nodaro/shared/models"
import { STATIC_CREDIT_COSTS } from "../../billing/credits.js"
import { VIDEO_CRITIC_PER_SHOT_CREDITS, estimateShotCount, estimateUpfrontCredits } from "../credits.js"
import { PIPELINE_LIP_SYNC_PROVIDER, pipelineLipSyncPricing, shotLipSyncAudioSec } from "../shot-lip-sync-price.js"
import { filmAudioMode } from "../shot-speech.js"

describe("the film estimate against the pipeline", () => {
  it.each([20, 60, 1800])("its fixed part is what a %i s film reserves up front, less the critic's pass on each shot", (seconds) => {
    const reserved = estimateUpfrontCredits({
      targetDurationSeconds: seconds, format: "short_film", mode: "manual", musicEnabled: true, narrationEnabled: true, lipsyncEnabled: true,
    })
    expect(FILM_BASE_CREDITS).toBe(reserved - VIDEO_CRITIC_PER_SHOT_CREDITS.first_last * estimateShotCount(seconds))
  })

  it("a shot's critic pass is the pipeline's own figure", () => {
    expect(VIDEO_CRITIC_CREDITS_PER_SHOT).toBe(VIDEO_CRITIC_PER_SHOT_CREDITS.first_last)
  })

  it.each(Object.entries(VIDEO_CLIP_CREDITS))("%s: a clip costs the row its shot reserves", (model, clip) => {
    // A shot names no resolution, mode or sound of its own (pipeline-animate-shot.ts).
    expect(clip.creditId).toBe(buildVideoCreditModelIdentifier(model, clip.clipSeconds, undefined, "image-to-video", undefined, undefined, false))
    expect(clip.credits).toBeGreaterThan(0)
    expect(STATIC_CREDIT_COSTS[clip.creditId]).toBe(clip.credits)
  })

  it("a keyframe costs the image model's row", () => {
    expect(KEYFRAME_CREDITS_PER_SHOT).toBeGreaterThan(0)
    expect(STATIC_CREDIT_COSTS[FILM_KEYFRAME_CREDIT_ID]).toBe(KEYFRAME_CREDITS_PER_SHOT)
  })

  // Both the switch that turns lip sync on and the estimate show this price.
  it.each([undefined, ...PIPELINE_PINNABLE_VIDEO_MODELS])("%s: a spoken line costs the row its lip sync is held under, on the lines the film lip-syncs", (model) => {
    const line = filmLipSyncLineCost(model)
    const clipSec = pricedOutputDurationSec(model ?? "kling-turbo", filmClipCost(model).clip.clipSeconds)
    for (const speechSec of [1, line.seconds]) {
      const held = pipelineLipSyncPricing(PIPELINE_LIP_SYNC_PROVIDER, undefined, shotLipSyncAudioSec({ speechSec, clipSec }))
      expect(held).toMatchObject({ modelIdentifier: line.creditId, billedSeconds: line.seconds })
    }
    // The longest line the price is for: a longer one has another row.
    const longer = pipelineLipSyncPricing(PIPELINE_LIP_SYNC_PROVIDER, undefined, shotLipSyncAudioSec({ speechSec: line.seconds + 0.5, clipSec }))
    expect(longer.modelIdentifier).not.toBe(line.creditId)
    expect(longer.billedSeconds).toBeGreaterThan(line.seconds)
    expect(line.credits).toBeGreaterThan(0)
    expect(STATIC_CREDIT_COSTS[line.creditId]).toBe(line.credits)
    const mode = filmAudioMode(model)
    expect(line.lines).toBe(mode === "native_speech" ? "none" : mode === "audio_driven" ? "unvoiced" : "all")
  })
})
