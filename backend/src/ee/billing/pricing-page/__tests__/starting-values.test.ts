/**
 * Where "What do you make?" starts (pricing-page/starting-values.ts): the
 * median usage of customers on an active plan over 30 days while there are at
 * least 30 of them, else the admin's fixed values; read at most once an hour,
 * and never waited on for long.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  calls: [] as Array<[string, Record<string, unknown>]>,
  answer: { data: null as unknown, error: null as unknown },
  hang: false,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      h.calls.push([fn, args])
      if (h.hang) return new Promise(() => {})
      return h.answer
    }),
  },
}))

const { ACTIVE_PLAN_STATUSES, IMAGE_GENERATION_JOB_TYPES, STARTING_VALUES_MIN_CUSTOMERS, USAGE_CACHE_MS, VIDEO_GENERATION_JOB_TYPES, __resetUsageMediansForTests, startingValuesFrom, usageMedians } = await import("../starting-values.js")
const { jobTypesOfKind } = await import("@/lib/job-media-kind.js")
const { PRICE_TO_PLAN } = await import("@/ee/billing/stripe-config.js")

const ADMIN = { makes: "video" as const, images: 50, videos: 5 }

beforeEach(() => {
  h.calls = []
  h.answer = { data: null, error: null }
  h.hang = false
  __resetUsageMediansForTests()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("startingValuesFrom", () => {
  it("takes the admin's values while fewer customers than the minimum can say", () => {
    expect(startingValuesFrom(null, ADMIN)).toEqual({ makes: "video", imagesPerMonth: 50, videosPerMonth: 5, source: "admin" })
    expect(startingValuesFrom({ customers: STARTING_VALUES_MIN_CUSTOMERS - 1, images: 40, videos: 9 }, ADMIN).source).toBe("admin")
  })

  it("takes the medians, rounded, from the minimum on, and says what they make", () => {
    expect(startingValuesFrom({ customers: STARTING_VALUES_MIN_CUSTOMERS, images: 40.5, videos: 8.4 }, ADMIN)).toEqual({
      makes: "both",
      imagesPerMonth: 41,
      videosPerMonth: 8,
      source: "usage",
    })
    expect(startingValuesFrom({ customers: 100, images: 12, videos: 0 }, ADMIN)).toMatchObject({ makes: "image", source: "usage" })
    expect(startingValuesFrom({ customers: 100, images: 0, videos: 3 }, ADMIN)).toMatchObject({ makes: "video", source: "usage" })
  })

  it("takes the admin's values when the customers made nothing", () => {
    expect(startingValuesFrom({ customers: 100, images: 0, videos: 0.2 }, ADMIN).source).toBe("admin")
    expect(startingValuesFrom({ customers: 100, images: null, videos: null }, ADMIN).source).toBe("admin")
  })
})

describe("usageMedians", () => {
  it("asks the database once for the last 30 days, active plans on this environment's prices, and the jobs that make an image or a video", async () => {
    h.answer = { data: [{ customers: 42, median_images: 30, median_videos: "4" }], error: null }
    const now = Date.parse("2026-12-06T00:00:00Z")
    expect(await usageMedians(now)).toEqual({ customers: 42, images: 30, videos: 4 })
    expect(h.calls).toHaveLength(1)
    const [fn, args] = h.calls[0]!
    expect(fn).toBe("pricing_page_usage_medians")
    expect(args).toEqual({
      p_since: "2026-11-06T00:00:00.000Z",
      p_statuses: ["active"],
      p_price_ids: Object.keys(PRICE_TO_PLAN),
      p_image_types: [...IMAGE_GENERATION_JOB_TYPES],
      p_video_types: [...VIDEO_GENERATION_JOB_TYPES],
    })
  })

  it("serves the read for an hour, then reads again behind the answer", async () => {
    h.answer = { data: [{ customers: 42, median_images: 30, median_videos: 4 }], error: null }
    await usageMedians(0)
    await usageMedians(USAGE_CACHE_MS - 1)
    expect(h.calls).toHaveLength(1)
    h.answer = { data: [{ customers: 50, median_images: 10, median_videos: 1 }], error: null }
    // Past the hour: the last read answers at once, the next lands behind it.
    expect(await usageMedians(USAGE_CACHE_MS + 1)).toMatchObject({ customers: 42 })
    await vi.waitFor(() => expect(h.calls).toHaveLength(2))
  })

  it("answers nothing when the database cannot be read (a database without the function), and never throws", async () => {
    h.answer = { data: null, error: { message: "function does not exist" } }
    await expect(usageMedians(0)).resolves.toBeNull()
  })

  it("never waits on a slow read past its limit", async () => {
    h.hang = true
    await expect(usageMedians(0, 5)).resolves.toBeNull()
  })
})

describe("who and what the usage counts", () => {
  it("counts an active plan, never a trial", () => {
    expect(ACTIVE_PLAN_STATUSES).toEqual(["active"])
  })

  it("counts only making an image or a video, never an upscale, a depth map or other processing", () => {
    for (const type of IMAGE_GENERATION_JOB_TYPES) expect(jobTypesOfKind("image"), type).toContain(type)
    for (const type of VIDEO_GENERATION_JOB_TYPES) expect(jobTypesOfKind("video"), type).toContain(type)
    for (const type of ["video-upscale", "video-depth", "lip-sync", "edit-image", "extend-video"]) {
      expect([...IMAGE_GENERATION_JOB_TYPES, ...VIDEO_GENERATION_JOB_TYPES]).not.toContain(type)
    }
  })

  it("never states how many customers it counted", () => {
    const values = startingValuesFrom({ customers: 1234, images: 40, videos: 5 }, ADMIN)
    expect(JSON.stringify(values)).not.toContain("1234")
    expect(Object.keys(values).sort()).toEqual(["imagesPerMonth", "makes", "source", "videosPerMonth"])
  })
})
