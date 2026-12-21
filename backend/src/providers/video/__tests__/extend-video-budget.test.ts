// Extend Video's declared job budget (decided 2026-12-10): a followed recipe's
// run summed from its steps' kill ceilings around its render's own poll
// budget; every other provider declares none.
import { describe, expect, it } from "vitest"
import { tailExtendResolution } from "@nodaro/shared/credits"
import {
  EXTEND_CLIP_DOWNLOADS,
  EXTEND_DOWNLOADS,
  EXTEND_RAW_MOV_COPY_MAX_MS,
  EXTEND_FFMPEG_RUNS,
  EXTEND_PROBES,
  extendRenderPollMs,
  extendVideoJobBudgetMs,
} from "../extend-video-budget.js"
import {
  DEFAULT_DOWNLOAD_FLOOR_BYTES_PER_SEC,
  DEFAULT_DOWNLOAD_MAX_MS,
  DEFAULT_FFMPEG_TIMEOUT_MS,
  EXTEND_4K_CLIP_DOWNLOAD_MAX_MS,
  EXTEND_CLIP_DOWNLOAD_MAX_MS,
  extendClipDownloadMaxMs,
  FFPROBE_TIMEOUT_MS,
} from "../ffmpeg-timeouts.js"
import { EXTEND_TASK_KINDS } from "../../../lib/extend-sent-task.js"
import {
  STORAGE_CONNECT_TIMEOUT_MS,
  STORAGE_LINK_COPY_FETCH_MS,
  STORAGE_MAX_ATTEMPTS,
  STORAGE_RESPONSE_TIMEOUT_MS,
} from "../../../lib/storage-timeouts.js"
import { providerKindForVideoModel } from "../../../lib/reconcile/provider-kind.js"
import { maxVideoDurationSec } from "@nodaro/shared/models"
import { HEVC10_MAX_TIMEOUT_MS } from "../hevc10-encode.js"
import { TAIL_RECIPES, tailRecipeSeconds } from "../../../lib/extend-recipe.js"
import { extendResumesProviderTask } from "../../../lib/extend-sent-task.js"
import { longRenderPollAttempts } from "../../kie/long-render.js"
import { MAX_POLL_ATTEMPTS_VIDEO, pollDelay } from "../../kie/poll-delay.js"
import { NODE_TIMEOUT_MS } from "../../../services/workflow-engine/types.js"
import { isSeedance2Provider } from "@nodaro/shared/models"

const stepsMs = (resolution: string) => EXTEND_DOWNLOADS * DEFAULT_DOWNLOAD_MAX_MS
  + EXTEND_CLIP_DOWNLOADS * extendClipDownloadMaxMs(resolution)
  + EXTEND_RAW_MOV_COPY_MAX_MS
  + EXTEND_FFMPEG_RUNS * DEFAULT_FFMPEG_TIMEOUT_MS
  + EXTEND_PROBES * FFPROBE_TIMEOUT_MS

describe("extendVideoJobBudgetMs", () => {
  it("declares none for a provider that stores no task, or a payload it cannot read", () => {
    for (const provider of ["gemini-omni-flash-1-2-extend", "ltx-2.3-pro", "pixverse-v6-extend", "nope", undefined]) {
      expect(extendVideoJobBudgetMs({ provider, duration: 8 }), String(provider)).toBeUndefined()
    }
    expect(extendVideoJobBudgetMs(null)).toBeUndefined()
    expect(extendVideoJobBudgetMs("seedance-2-5-extend")).toBeUndefined()
    expect(extendVideoJobBudgetMs([{ provider: "seedance-2-5-extend" }])).toBeUndefined()
  })

  it("is the steps' ceilings plus the render's poll budget at the run's resolution and seconds — twice for a Seedance 2.x render, which may be resent once as an edit", () => {
    for (const [provider, recipe] of Object.entries(TAIL_RECIPES) as Array<[keyof typeof TAIL_RECIPES, (typeof TAIL_RECIPES)[keyof typeof TAIL_RECIPES]]>) {
      if (!extendResumesProviderTask(provider)) continue
      for (const [resolution, duration] of [[undefined, undefined], ["1080p", 15], ["4k", 30]] as const) {
        const ran = tailExtendResolution(provider, resolution)
        const render = extendRenderPollMs(recipe.genModel, ran, tailRecipeSeconds(provider, duration))
        const renders = isSeedance2Provider(recipe.genModel) ? 2 : 1
        expect(extendVideoJobBudgetMs({ provider, resolution, duration }), `${provider} ${resolution} ${duration}`).toBe(stepsMs(ran) + renders * render)
      }
    }
  })

  it("covers a 4K Seedance 2.5 run, whose render alone is close to an hour, past the default node ceiling", () => {
    const render = extendRenderPollMs("seedance-2-5", "4k", 30)
    expect(render).toBeGreaterThan(45 * 60_000)
    expect(extendVideoJobBudgetMs({ provider: "seedance-2-5-extend", resolution: "4k", duration: 30 })).toBeGreaterThan(NODE_TIMEOUT_MS + 2 * render)
    // A retired id answers for the provider it became.
    expect(extendVideoJobBudgetMs({ provider: "seedance-2-extend", resolution: "4k", duration: 30 }))
      .toBe(extendVideoJobBudgetMs({ provider: "seedance-2-5-extend", resolution: "4k", duration: 30 }))
  })

  // Decided 2026-12-19: 15 minutes for each short clip of every extend but a 4K
  // one (22). A run below 4K is budgeted exactly as before HappyWan Prime's 4K
  // (the figures dev's own function gives for the same payloads).
  it("the 4K clip ceiling is a 4K run's only: a 720p or 1080p extend's budget is unchanged, each clip counted once", () => {
    expect(EXTEND_CLIP_DOWNLOAD_MAX_MS).toBe(15 * 60_000)
    expect(EXTEND_4K_CLIP_DOWNLOAD_MAX_MS).toBe(22 * 60_000)
    expect(extendClipDownloadMaxMs("720p")).toBe(EXTEND_CLIP_DOWNLOAD_MAX_MS)
    expect(extendClipDownloadMaxMs("1080p")).toBe(EXTEND_CLIP_DOWNLOAD_MAX_MS)
    expect(extendClipDownloadMaxMs(undefined)).toBe(EXTEND_CLIP_DOWNLOAD_MAX_MS)
    expect(extendClipDownloadMaxMs("4k")).toBe(EXTEND_4K_CLIP_DOWNLOAD_MAX_MS)
    expect(extendClipDownloadMaxMs("4K")).toBe(EXTEND_4K_CLIP_DOWNLOAD_MAX_MS)
    expect(extendVideoJobBudgetMs({ provider: "happywan-prime-extend", resolution: "720p", duration: 5 })).toBe(14_992_000)
    expect(extendVideoJobBudgetMs({ provider: "happywan-prime-extend", resolution: "1080p", duration: 15 })).toBe(14_992_000)
    expect(extendVideoJobBudgetMs({ provider: "happywan-extend", resolution: "720p", duration: 5 })).toBe(14_992_000)
    expect(extendVideoJobBudgetMs({ provider: "seedance-2-5-extend", resolution: "720p", duration: 5 })).toBe(16_124_000)
    // At 4K both short clips take the 4K ceiling, once each: 2 × 7 minutes more.
    const at4k = extendVideoJobBudgetMs({ provider: "happywan-prime-extend", resolution: "4k", duration: 45 })!
    const render4k = extendRenderPollMs("happywan-prime", "4k", 45)
    expect(at4k).toBe(stepsMs("4k") + render4k)
    expect(stepsMs("4k") - stepsMs("720p")).toBe(EXTEND_CLIP_DOWNLOADS * (EXTEND_4K_CLIP_DOWNLOAD_MAX_MS - EXTEND_CLIP_DOWNLOAD_MAX_MS))
  })

  it("counts the stitch's two passes, which cover the 10-bit join's single encode", () => {
    expect(HEVC10_MAX_TIMEOUT_MS).toBeLessThanOrEqual(2 * DEFAULT_FFMPEG_TIMEOUT_MS)
  })

  it("counts the two short clips (the extension, a chained MOV) at the clip ceiling they are fetched under, and the source and its 10-bit original at the default path's", () => {
    expect(EXTEND_CLIP_DOWNLOADS).toBe(2)
    expect(EXTEND_DOWNLOADS).toBe(2)
    expect(EXTEND_CLIP_DOWNLOAD_MAX_MS).toBeLessThan(DEFAULT_DOWNLOAD_MAX_MS)
    expect(EXTEND_4K_CLIP_DOWNLOAD_MAX_MS).toBeLessThan(DEFAULT_DOWNLOAD_MAX_MS)
    // At the default path's floor rate the clip ceiling carries 450 MB: 45 s (the longest
    // extension a followed recipe adds) at 80 Mbit/s; the 4K one 692 MB: 45 s of 4K (HappyWan
    // Prime, since 2026-12-19) at 120 Mbit/s.
    const longest = Math.max(...Object.entries(TAIL_RECIPES).filter(([p]) => extendResumesProviderTask(p as keyof typeof TAIL_RECIPES)).map(([, r]) => r.window.max))
    expect(longest).toBe(45)
    expect((EXTEND_CLIP_DOWNLOAD_MAX_MS / 1000) * DEFAULT_DOWNLOAD_FLOOR_BYTES_PER_SEC).toBeGreaterThanOrEqual(0.99 * longest * 80e6 / 8)
    expect((EXTEND_4K_CLIP_DOWNLOAD_MAX_MS / 1000) * DEFAULT_DOWNLOAD_FLOOR_BYTES_PER_SEC).toBeGreaterThanOrEqual(longest * 120e6 / 8)
  })

  it("counts the raw MOV's copy at no less than its own bound: the link copy's fetch, then two storage calls in a row at their attempts", () => {
    // The SDK's standard retry waits at most 20 s between attempts.
    const SDK_RETRY_WAIT_CAP_MS = 20_000
    const storageCallMs = STORAGE_MAX_ATTEMPTS * (STORAGE_CONNECT_TIMEOUT_MS + STORAGE_RESPONSE_TIMEOUT_MS) + (STORAGE_MAX_ATTEMPTS - 1) * SDK_RETRY_WAIT_CAP_MS
    expect(STORAGE_LINK_COPY_FETCH_MS + 2 * storageCallMs).toBeLessThanOrEqual(EXTEND_RAW_MOV_COPY_MAX_MS)
    expect(EXTEND_RAW_MOV_COPY_MAX_MS).toBeLessThan(DEFAULT_DOWNLOAD_MAX_MS)
  })
})

// The render term is the generation model's own poll budget (`longRenderPollAttempts`,
// which reads the model's declared `renderBudget`), never a figure of this module's: a
// model whose render budget grows (or that gains one) grows the extend's budget with
// it, and the kind its task is stored under stays one the extend's readers know.
describe("every followed recipe, at each resolution and second it takes", () => {
  const followed = (Object.entries(TAIL_RECIPES) as Array<[keyof typeof TAIL_RECIPES, (typeof TAIL_RECIPES)[keyof typeof TAIL_RECIPES]]>)
    .filter(([provider]) => extendResumesProviderTask(provider))

  it("covers every followed recipe", () => {
    expect(followed.map(([p]) => p).sort()).toEqual(expect.arrayContaining(["kling-4-extend", "seedance-2-5-extend"]))
  })

  it.each(followed)("%s: the render term is the model's own poll budget, and its task's kind is one the extend's readers know", (provider, recipe) => {
    const longest = maxVideoDurationSec(recipe.genModel) ?? 30
    for (const resolution of [undefined, "480p", "720p", "1080p", "1080P", "4k"]) {
      for (let seconds = 1; seconds <= longest; seconds++) {
        const res = tailExtendResolution(provider, resolution)
        const sec = tailRecipeSeconds(provider, seconds)
        const attempts = longRenderPollAttempts(recipe.genModel, { resolution: res, duration: sec }, MAX_POLL_ATTEMPTS_VIDEO)
        let waits = 0
        for (let a = 1; a <= attempts; a++) waits += pollDelay(a)
        expect(extendRenderPollMs(recipe.genModel, res, sec), `${provider} ${resolution} ${seconds}`).toBe(waits)
        expect(EXTEND_TASK_KINDS.has(providerKindForVideoModel(recipe.genModel, { resolution: res, duration: sec })), `${provider} ${resolution} ${seconds}`).toBe(true)
      }
    }
  })
})

describe("extendRenderPollMs", () => {
  it("is the waits before each poll the send takes, over the model's own poll budget", () => {
    const attempts = longRenderPollAttempts("kling-4", { resolution: "720p", duration: 5 }, MAX_POLL_ATTEMPTS_VIDEO)
    let expected = 0
    for (let a = 1; a <= attempts; a++) expected += pollDelay(a)
    expect(extendRenderPollMs("kling-4", "720p", 5)).toBe(expected)
  })
})
