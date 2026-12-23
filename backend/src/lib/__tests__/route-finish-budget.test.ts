/**
 * A route-made draft's 4K finish is read for one window from its task's start
 * (decided 2026-12-22, lib/route-finish-budget.ts): long enough for the
 * longest take, never past the moment the recovery may end a run whose task
 * still runs, and never less than a 4K render's wait on the default provider.
 * Every other routed run keeps its 20 minutes per attempt.
 */
import { describe, it, expect } from "vitest"
import {
  isRouted4kFinish,
  ROUTED_4K_FINISH_READ_MS,
  ROUTED_FINISH_DOWNLOADS,
  ROUTED_FINISH_FFMPEG_RUNS,
  ROUTED_FINISH_PROBES,
  routedReadDeadline,
  videoUpscaleJobBudgetMs,
} from "../route-finish-budget.js"
import { MAX_ATTEMPTS, STALE_THRESHOLD_MS } from "../reconcile/types.js"
import { extendRenderPollMs } from "../../providers/video/extend-video-budget.js"
import { DEFAULT_DOWNLOAD_MAX_MS, DEFAULT_FFMPEG_TIMEOUT_MS, FFPROBE_TIMEOUT_MS } from "../../providers/video/ffmpeg-timeouts.js"
import { NODE_TIMEOUT_MS } from "../../services/workflow-engine/types.js"

const MIN = 60_000
const TWENTY = 20 * MIN
const FINISH_4K = { priceId: "seedance-2-5-hd:30s:4k", draftRouteTaskRef: "draft-ref" }

describe("the read window of a route-made draft's 4K finish", () => {
  it("covers the longest take on the route, its slow cases included (about 95 minutes at 30 s)", () => {
    expect(ROUTED_4K_FINISH_READ_MS).toBeGreaterThanOrEqual(95 * MIN)
  })

  it("covers a 4K Seedance 2.5 render of the longest take on the default provider", () => {
    expect(ROUTED_4K_FINISH_READ_MS).toBeGreaterThanOrEqual(extendRenderPollMs("seedance-2-5", "4k", 30))
  })

  it("ends before the recovery can end a run whose task still runs: its threshold plus MAX_ATTEMPTS − 1 five-minute ticks", () => {
    const earliestRecoveryEnd = STALE_THRESHOLD_MS["alternate-route"] + (MAX_ATTEMPTS - 1) * 5 * MIN
    expect(earliestRecoveryEnd).toBe(115 * MIN)
    // A margin for the time between the row's claim and the task's start.
    expect(ROUTED_4K_FINISH_READ_MS).toBeLessThanOrEqual(earliestRecoveryEnd - 10 * MIN)
  })
})

describe("isRouted4kFinish", () => {
  it("a stamp naming the draft's task and a 4K id (with or without a reference video)", () => {
    expect(isRouted4kFinish(FINISH_4K)).toBe(true)
    expect(isRouted4kFinish({ priceId: "seedance-2-5-hd:9s:4k-ref", draftRouteTaskRef: "d" })).toBe(true)
  })

  it("a 1080p finish, a 4K generation, a stamp with no draft task, or none: not", () => {
    expect(isRouted4kFinish({ priceId: "seedance-2-5-hd:30s", draftRouteTaskRef: "d" })).toBe(false)
    expect(isRouted4kFinish({ priceId: "seedance-2-5:8s:4k" })).toBe(false)
    expect(isRouted4kFinish({ priceId: "seedance-2-5-hd:30s:4k", draftRouteTaskRef: "" })).toBe(false)
    expect(isRouted4kFinish(undefined)).toBe(false)
    expect(isRouted4kFinish(null)).toBe(false)
  })
})

describe("routedReadDeadline", () => {
  const now = 1_000_000_000

  it("every other run: 20 minutes from now, as before", () => {
    expect(routedReadDeadline(undefined, now - 50 * MIN, now, TWENTY)).toBe(now + TWENTY)
    expect(routedReadDeadline({ priceId: "seedance-2-5-hd:30s", draftRouteTaskRef: "d" }, now - 50 * MIN, now, TWENTY)).toBe(now + TWENTY)
  })

  it("a 4K finish: the window from the task's start, so a re-pick never starts it again", () => {
    expect(routedReadDeadline(FINISH_4K, now, now, TWENTY)).toBe(now + ROUTED_4K_FINISH_READ_MS)
    expect(routedReadDeadline(FINISH_4K, now - 50 * MIN, now, TWENTY)).toBe(now - 50 * MIN + ROUTED_4K_FINISH_READ_MS)
    // Past the window: already over (the loop reads once and leaves).
    expect(routedReadDeadline(FINISH_4K, now - 120 * MIN, now, TWENTY)).toBeLessThan(now)
  })

  it("a missing, unreadable, zero or negative, or future start counts from now", () => {
    for (const start of [undefined, null, "yesterday", Number.NaN, 0, -1, now + 5 * MIN]) {
      expect(routedReadDeadline(FINISH_4K, start, now, TWENTY), String(start)).toBe(now + ROUTED_4K_FINISH_READ_MS)
    }
  })
})

describe("videoUpscaleJobBudgetMs — Video Upscale's declared budget", () => {
  const routed4k = { provider: "seedance-2-5-hd", kieTaskId: "alt:draft-ref", targetResolution: "4k" }
  const expected = ROUTED_4K_FINISH_READ_MS
    + ROUTED_FINISH_DOWNLOADS * DEFAULT_DOWNLOAD_MAX_MS
    + ROUTED_FINISH_FFMPEG_RUNS * DEFAULT_FFMPEG_TIMEOUT_MS
    + ROUTED_FINISH_PROBES * FFPROBE_TIMEOUT_MS

  it("a route-made draft's 4K finish (the route's body, or a workflow run's stamp): the window and the steps after it, past the 90-minute default", () => {
    expect(videoUpscaleJobBudgetMs(routed4k)).toBe(expected)
    expect(videoUpscaleJobBudgetMs({ provider: "seedance-2-5-hd", kieTaskId: "alt:d", reservedCreditId: "seedance-2-5-hd:30s:4k-ref" })).toBe(expected)
    expect(expected).toBeGreaterThan(NODE_TIMEOUT_MS)
  })

  it("every other upscale declares none: a 1080p finish, a default-made draft, another provider, a malformed payload", () => {
    expect(videoUpscaleJobBudgetMs({ ...routed4k, targetResolution: "1080p" })).toBeUndefined()
    // A workflow run reserved at 1080p: the id decides, never a stale targetResolution.
    expect(videoUpscaleJobBudgetMs({ ...routed4k, reservedCreditId: "seedance-2-5-hd:8s" })).toBeUndefined()
    expect(videoUpscaleJobBudgetMs({ ...routed4k, kieTaskId: "kie-task-1" })).toBeUndefined()
    expect(videoUpscaleJobBudgetMs({ ...routed4k, kieTaskId: undefined })).toBeUndefined()
    expect(videoUpscaleJobBudgetMs({ ...routed4k, provider: "kling-4-5-preview-hd" })).toBeUndefined()
    expect(videoUpscaleJobBudgetMs({ ...routed4k, provider: "topaz" })).toBeUndefined()
    for (const bad of [null, undefined, "x", 4, [routed4k]]) expect(videoUpscaleJobBudgetMs(bad), String(bad)).toBeUndefined()
  })
})

