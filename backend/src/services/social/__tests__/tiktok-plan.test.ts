/** TikTok forbids marks on a posted video, and free-plan videos carry ours. */
import { beforeEach, describe, expect, it, vi } from "vitest"

const JOB = "22222222-2222-4222-8222-222222222222"
const OLDER = "33333333-3333-4333-8333-333333333333"
let credits = true
let profile: Record<string, unknown> | null
let jobs: Record<string, { should_watermark?: boolean | null; input_data?: unknown }>
let failing: string | null
const reads: string[] = []

vi.mock("../../../lib/config.js", async (original) => ({
  ...(await original<typeof import("../../../lib/config.js")>()),
  hasCredits: () => credits,
}))
vi.mock("../../../lib/storage.js", () => ({
  r2KeyFromOurUrl: (url: string) => (url.startsWith("https://media.test/") ? url.slice("https://media.test/".length) : null),
}))
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => {
          reads.push(table)
          return failing === table ? { data: null, error: { message: "down" } } : { data: profile, error: null }
        },
        in: async (_column: string, ids: string[]) => {
          reads.push(table)
          return failing === table
            ? { data: null, error: { message: "down" } }
            : { data: ids.flatMap((id) => jobs[id] ?? []), error: null }
        },
      }
      return query
    },
  },
}))

import type { BillingContext } from "../../../lib/billing-context.js"
import { __resetDeploymentPayerForTests, __setDeploymentPayerForTests } from "../../../lib/deployment-payer.js"
import { NotPublishedError } from "../providers/types.js"
import { tiktokPlanProblem } from "../tiktok-plan.js"

const ours = `https://media.test/videos/${JOB}.mp4`
const check = (over: Partial<Parameters<typeof tiktokPlanProblem>[0]> = {}) => tiktokPlanProblem({ userId: "u1", ...over })

beforeEach(() => {
  credits = true
  failing = null
  reads.length = 0
  profile = { tier: "pro", subscription_tier: null, lifetime_topup_credits: 0 }
  jobs = { [JOB]: { should_watermark: false } }
})

describe("tiktokPlanProblem", () => {
  it("refuses a free account", async () => {
    profile = { tier: "free", subscription_tier: null, lifetime_topup_credits: 0 }
    expect(await check()).toContain("paid plan")
  })

  it("does not judge a person by their own row where the instance pays for everyone", async () => {
    profile = { tier: "free", subscription_tier: null, lifetime_topup_credits: 0 }
    __setDeploymentPayerForTests("payer")
    try {
      expect(await check()).toBeNull()
    } finally {
      __resetDeploymentPayerForTests()
    }
  })

  it("refuses an account without a profile", async () => {
    profile = null
    expect(await check()).toContain("paid plan")
  })

  it("lets a paid account post a clean video", async () => {
    expect(await check({ mediaUrl: ours })).toBeNull()
  })

  it("lets an account that bought credits post a clean video", async () => {
    profile = { tier: "free", subscription_tier: null, lifetime_topup_credits: 500 }
    expect(await check({ mediaUrl: ours })).toBeNull()
  })

  it.each([ours, `https://media.test/videos/${JOB}-assembly-1.mp4`, `https://media.test/%76ideos/${JOB}.mp4`])(
    "refuses a paid account's video that still carries the mark: %s",
    async (mediaUrl) => {
      jobs = { [JOB]: { should_watermark: true } }
      expect(await check({ mediaUrl })).toContain("Nodaro mark")
    },
  )

  it.each([
    ["a video it was cut from", { videoUrl: `https://media.test/videos/${OLDER}.mp4` }],
    ["one of several videos", { clips: [{ url: `https://media.test/videos/${OLDER}.mp4` }] }],
    ["a slideshow picture", { type: "slideshow", imageUrls: [`https://media.test/images/${OLDER}.png`] }],
    ["a rendered picture", { mediaAssets: [{ type: "image", url: `https://media.test/images/${OLDER}.png` }] }],
    ["a picture on a timeline", { segments: [{ mediaType: "image", src: `https://media.test/images/${OLDER}.png` }] }],
    ["its first frame", { imageUrl: `https://media.test/images/${OLDER}.png` }],
  ])("refuses a clean edit when the mark is in %s", async (_what, input_data) => {
    jobs = { [JOB]: { should_watermark: false, input_data }, [OLDER]: { should_watermark: true } }
    expect(await check({ mediaUrl: ours })).toContain("Nodaro mark")
  })

  it.each(["referenceImageUrls", "imageUrls"])("does not count a picture used only as a reference: %s", async (field) => {
    jobs = {
      [JOB]: { input_data: { type: "video-to-video", [field]: [`https://media.test/images/${OLDER}.png`] } },
      [OLDER]: { should_watermark: true },
    }
    expect(await check({ mediaUrl: ours })).toBeNull()
  })

  it("does not count a video used only as a reference", async () => {
    jobs = {
      [JOB]: { input_data: { referenceVideoUrls: [`https://media.test/videos/${OLDER}.mp4`] } },
      [OLDER]: { should_watermark: true },
    }
    expect(await check({ mediaUrl: ours })).toBeNull()
  })

  it("ends on videos that name each other", async () => {
    jobs = {
      [JOB]: { input_data: { videoUrl: `https://media.test/videos/${OLDER}.mp4` } },
      [OLDER]: { input_data: { videoUrl: ours } },
    }
    expect(await check({ mediaUrl: ours })).toBeNull()
    expect(reads).toEqual(["profiles", "jobs", "jobs"])
  })

  it("judges only the video when the account was already checked", async () => {
    profile = { tier: "free", subscription_tier: null, lifetime_topup_credits: 0 }
    expect(await check({ accountChecked: true, mediaUrl: ours })).toBeNull()
    jobs = { [JOB]: { should_watermark: true } }
    expect(await check({ accountChecked: true, mediaUrl: ours })).toContain("Nodaro mark")
  })

  it("lets an uploaded video through without looking for a job", async () => {
    expect(await check({ mediaUrl: "https://media.test/uploads/holiday.mp4" })).toBeNull()
    expect(reads).toEqual(["profiles"])
  })

  it("does not judge a member by the personal plan when a workspace or a deployment pays", async () => {
    profile = { tier: "free", subscription_tier: null, lifetime_topup_credits: 0 }
    for (const payer of ["workspace", "deployment"]) {
      expect(await check({ billingContext: { payer } as BillingContext, mediaUrl: ours })).toBeNull()
    }
    expect(reads).not.toContain("profiles")
  })

  it("asks nothing where there are no plans", async () => {
    credits = false
    expect(await check({ mediaUrl: ours })).toBeNull()
    expect(reads).toEqual([])
  })

  it.each(["profiles", "jobs"])("posts nothing and can be tried again when %s cannot be read", async (table) => {
    failing = table
    await expect(check({ mediaUrl: ours })).rejects.toBeInstanceOf(NotPublishedError)
  })
})

describe("a picture post", () => {
  const pictureUrls = ["https://elsewhere.test/a.png", `https://media.test/images/${JOB}.png`]
  it("is refused when one of its pictures was made on the free plan", async () => {
    expect(await check({ pictureUrls })).toBeNull()
    jobs = { [JOB]: { should_watermark: true } }
    expect(await check({ pictureUrls })).toMatch(/One of these pictures/)
  })
})
