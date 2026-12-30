import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SocialCalendarRunBody } from "@nodaro/render-rules"

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ accounts: [] as Row[], posts: [] as Row[], deleted: [] as unknown[], rpc: vi.fn(), probe: vi.fn(), owned: true, notMine: "" }))

// Placing the posts is the database's (supabase/tests/social-calendar.behavior.sql proves it):
// here it answers as it would for an empty calendar, and what it was sent is checked.
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    rpc: m.rpc,
    from: (table: string) => {
      const filters: Array<(row: Row) => boolean> = []
      let deleting = false
      const run = () => {
        const hit = (table === "scheduled_posts" ? m.posts : m.accounts).filter((row) => filters.every((f) => f(row)))
        if (deleting) m.deleted.push(...hit.map((row) => row.id))
        return { data: hit, error: null }
      }
      const q = {
        select: () => q,
        delete: () => ((deleting = true), q),
        eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
        in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
      }
      return q
    },
  },
}))
vi.mock("../../../lib/social-calendar-column.js", () => ({ socialCalendarExists: async () => true, socialCalendarReady: () => true }))
vi.mock("../../../providers/video/ffmpeg-utils.js", () => ({ probeVideoOverlayBaseSource: m.probe }))
vi.mock("../../../lib/key-ownership.js", () => ({ keysProvablyOwnedBy: async (_: string, keys: string[]) => new Set(m.owned ? keys.filter((key) => key !== m.notMine) : []) }))
vi.mock("../../../lib/storage.js", () => ({ r2KeyFromOurUrl: (url: string) => url.replace("https://m.test/", ""), r2Url: (key: string) => `https://m.test/${key}` }))
vi.mock("../providers/registry.js", () => ({ getProvider: () => ({}) }))

import { runSocialCalendar, withdrawSocialCalendar, type CalendarRunSource } from "../calendar-run.js"

const account = (id: string, platform: string, more: Row = {}): Row => ({
  id, platform, user_id: "me", display_name: id, platform_username: null, reconnect_needed: false, posting_hours: null, ...more,
})
const body = (more: Partial<SocialCalendarRunBody> = {}): SocialCalendarRunBody => ({
  mode: "wait",
  accounts: [{ id: "yt", when: "usual" }, { id: "tt", when: "usual" }],
  videos: ["https://m.test/tall.mp4", "https://m.test/wide.mp4"],
  text: "Hello",
  timeZone: "UTC",
  ...more,
})
const source: CalendarRunSource = { jobId: "job-1", userId: "me", workflowId: "wf", nodeId: "node", runId: "run", runAt: "2026-12-27T00:00:00Z" }
const sent = () => m.rpc.mock.calls[0]![1].p_posts as Row[]

beforeEach(() => {
  m.accounts = [account("yt", "youtube"), account("tt", "tiktok"), account("ig", "instagram"), account("li", "linkedin")]
  m.posts = []
  m.deleted = []
  m.owned = true
  m.notMine = ""
  m.rpc.mockReset().mockImplementation(async (_name: string, args: { p_posts: Row[] }) => ({
    data: { outcome: "saved", posts: args.p_posts.map((p) => ({ connection_id: p.connection_id, status: p.status, scheduled_at: (p.slots as string[] | null)?.[0] ?? null })) },
    error: null,
  }))
  m.probe.mockImplementation(async (url: string) => (url.includes("tall") ? { width: 1080, height: 1920, sar: 1 } : { width: 1920, height: 1080, sar: 1 }))
})

describe("runSocialCalendar", () => {
  it("places one draft per account, each with its own video, for this step and run", async () => {
    const result = await runSocialCalendar(body(), source)
    expect(sent().map((p) => [p.connection_id, p.status, p.action, (p.media as Row[])[0]!.r2Key])).toEqual([
      ["yt", "draft", "upload-video", "wide.mp4"],
      ["tt", "draft", "post-video", "tall.mp4"],
    ])
    expect(m.rpc.mock.calls[0]).toEqual(["social_calendar_place", expect.objectContaining({
      p_user_id: "me", p_job_id: "job-1", p_workflow_id: "wf", p_node_id: "node", p_run_id: "run", p_run_at: source.runAt,
    })])
    expect(result!.posts.map((p) => [p.file, p.status, p.scheduledAt !== null])).toEqual([["wide", "draft", true], ["tall", "draft", true]])
  })

  it("schedules by itself only what needs no person", async () => {
    const accounts = ["yt", "tt", "ig", "li"].map((id) => ({ id, when: "usual" as const }))
    const result = await runSocialCalendar(body({ mode: "auto", accounts }), source)
    expect(Object.fromEntries(result!.posts.map((p) => [p.accountId, p.waits ?? p.status]))).toEqual({
      yt: "queued", tt: "tiktok-choices", ig: "queued", li: "queued",
    })
    expect(sent().filter((p) => p.status === "queued").map((p) => p.connection_id)).toEqual(["yt", "ig", "li"])
  })

  it("never guesses the clock: without one, a dated post waits", async () => {
    const accounts = [{ id: "yt", when: "usual" as const }, { id: "li", when: "now" as const }]
    const result = await runSocialCalendar(body({ mode: "auto", accounts, timeZone: undefined }), source)
    expect(result!.posts.map((p) => p.waits ?? p.status)).toEqual(["no-clock", "queued"])
  })

  it("keeps what a moved step had chosen", async () => {
    await runSocialCalendar(body({ mode: "auto", accounts: [{ id: "yt", when: "usual", settings: { privacy: "private" } }] }), source)
    expect(sent()[0]!.payload).toMatchObject({ privacy: "private", title: "Hello" })
  })

  it("sets a moved step's thumbnail, and only the person's own", async () => {
    const thumbnailUrl = "https://m.test/t.png"
    const moved = body({ accounts: [{ id: "yt", when: "usual", settings: { thumbnailUrl } }], videos: ["https://m.test/wide.mp4"] })
    await runSocialCalendar(moved, source)
    expect(sent()[0]!.payload).toMatchObject({ thumbnailUrl })
    m.notMine = "t.png"
    await expect(runSocialCalendar(moved, source)).rejects.toThrow(/thumbnail is not in your library/)
  })

  it("reports the posts as they are saved, not as this attempt planned them", async () => {
    m.rpc.mockResolvedValue({ data: { outcome: "saved", posts: [{ connection_id: "tt", status: "queued", scheduled_at: "2027-01-05T18:00:00+00:00" }] }, error: null })
    const result = await runSocialCalendar(body({ mode: "auto" }), source)
    expect(result!.posts).toEqual([{ accountId: "tt", name: "tt", platform: "tiktok", file: "tall", status: "queued", scheduledAt: "2027-01-05T18:00:00.000Z" }])
  })

  it("names an account that is gone or cannot take the file, and still saves the rest", async () => {
    const result = await runSocialCalendar(
      body({ videos: [], imageUrl: "https://m.test/p.png", accounts: ["yt", "li", "someone-else"].map((id) => ({ id, when: "usual" as const })) }),
      source,
    )
    expect(result!.posts.map((p) => p.accountId)).toEqual(["li"])
    expect(result!.skipped).toEqual([
      { accountId: "yt", name: "yt", reason: "file" },
      { accountId: "someone-else", name: "", reason: "gone" },
    ])
  })

  it.each([
    ["a file that is not the person's", () => { m.owned = false }, "not in your library"],
    ["accounts that are another person's", () => { m.accounts = m.accounts.map((a) => ({ ...a, user_id: "them" })) }, "None of the chosen accounts"],
  ])("refuses %s before anything is saved or replaced", async (_name, arrange, message) => {
    arrange()
    await expect(runSocialCalendar(body(), source)).rejects.toThrow(message)
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it("a stopped job reports nothing; an older run says why it added nothing", async () => {
    m.rpc.mockResolvedValueOnce({ data: { outcome: "stopped", posts: [] }, error: null })
    expect(await runSocialCalendar(body(), source)).toBeNull()
    m.rpc.mockResolvedValueOnce({ data: { outcome: "superseded", posts: [] }, error: null })
    await expect(runSocialCalendar(body(), source)).rejects.toThrow("A newer run")
  })
})

describe("withdrawSocialCalendar", () => {
  it("takes back only this job's posts that nobody touched and that have not started", async () => {
    const post = (id: string, more: Row = {}): Row => ({ id, user_id: "me", group_id: "job-1", status: "queued", created_at: "a", updated_at: "a", ...more })
    m.posts = [post("mine"), post("approved", { updated_at: "b" }), post("going-out", { status: "publishing" }), post("other-job", { group_id: "job-2" })]
    await withdrawSocialCalendar("job-1", "me")
    expect(m.deleted).toEqual(["mine"])
  })
})
