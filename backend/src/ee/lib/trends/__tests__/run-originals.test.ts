/**
 * A trend run names the kept original beside its video (decided 2026-12-25):
 * `originalVideoUrl`, as a job's own output names it. The run IS its job, so
 * its own row is the proof and no job is read for it (`withRunOriginals`,
 * which both of the caller's run reads apply: the list and the read by id).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ from: vi.fn(), restricted: new Set<string>() }))

vi.mock("../../../../lib/supabase.js", () => ({ supabase: { from: (...a: unknown[]) => m.from(...a) } }))
vi.mock("../../../../lib/config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../lib/config.js")>()
  return { ...real, config: { ...real.config, R2_PUBLIC_URL: "https://cdn.test", R2_PUBLIC_FALLBACK_DOMAIN: "" } }
})
vi.mock("../../../../lib/content-restrictions.js", () => ({ isRestrictedAddress: async (url: string) => m.restricted.has(url) }))

import { toTrendRun, withRunOriginals, type RunJobRow, type TrendRun } from "../run-helpers.js"
import type { RunCredits } from "../../../../lib/job-credit-status.js"

const OWNER = "00000000-0000-4000-8000-0000000000aa"
const OTHER = "00000000-0000-4000-8000-0000000000bb"
const NO_RUN_CREDITS = new Map() as unknown as RunCredits
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const preview = (n: number) => `https://cdn.test/videos/${id(n)}.mp4`
const original = (n: number) => `https://cdn.test/videos/${id(n)}-master.mp4`

function row(n: number, over: Partial<RunJobRow> = {}): RunJobRow {
  return {
    id: id(n),
    status: "completed",
    progress: 100,
    input_data: { type: "cast-swap", trend: { id: "t", slug: "s", version: 1, name: "N" }, engine: "nodaro-prism", resolution: "1080p" },
    output_data: { videoUrl: preview(n), originalVideoUrl: original(n) },
    error_message: null,
    error_hint: null,
    created_at: "2026-12-20T13:11:12.000Z",
    started_at: null,
    completed_at: "2026-12-20T13:12:39.000Z",
    usage_log_id: null,
    user_id: OWNER,
    ...over,
  } as RunJobRow
}

async function runsOf(rows: RunJobRow[], reader: string | null = OWNER): Promise<TrendRun[]> {
  return withRunOriginals(rows, rows.map((r) => toTrendRun(r, undefined, NO_RUN_CREDITS)!), reader)
}

beforeEach(() => {
  m.from.mockReset()
  m.restricted = new Set()
})

describe("withRunOriginals — the kept original beside a trend run's video", () => {
  it("a run whose job keeps an original names it; the mapper alone names none", async () => {
    expect(Object.hasOwn(toTrendRun(row(1), undefined, NO_RUN_CREDITS)!, "originalVideoUrl")).toBe(false)
    const [run] = await runsOf([row(1)])
    expect(run).toMatchObject({ jobId: id(1), videoUrl: preview(1), originalVideoUrl: original(1) })
  })

  it("a run with no original does not carry the field", async () => {
    const [run] = await runsOf([row(1, { output_data: { videoUrl: preview(1) } })])
    expect(run!.videoUrl).toBe(preview(1))
    expect(Object.hasOwn(run!, "originalVideoUrl")).toBe(false)
  })

  it("a restricted original, or the original of a restricted video, is never named", async () => {
    m.restricted = new Set([original(1), preview(2)])
    const runs = await runsOf([row(1), row(2), row(3)])
    expect(runs.map((r) => r.originalVideoUrl)).toEqual([undefined, undefined, original(3)])
  })

  it("a run that is not completed has no video and names none", async () => {
    const [run] = await runsOf([row(1, { status: "processing" })])
    expect(run!.videoUrl).toBeNull()
    expect(Object.hasOwn(run!, "originalVideoUrl")).toBe(false)
  })

  it("an original that is not beside the run's own video is never named", async () => {
    const [run] = await runsOf([row(1, { output_data: { videoUrl: preview(1), originalVideoUrl: original(2) } })])
    expect(Object.hasOwn(run!, "originalVideoUrl")).toBe(false)
  })

  it("a row owned by someone else names none to the reader, whatever its caller filtered by", async () => {
    const runs = await runsOf([row(1, { user_id: OTHER }), row(2)])
    expect(runs[0]).toMatchObject({ jobId: id(1), videoUrl: preview(1) })
    expect(Object.hasOwn(runs[0]!, "originalVideoUrl")).toBe(false)
    expect(runs[1]!.originalVideoUrl).toBe(original(2))
    // An admin's list over several owners: only the admin's own run names one.
    const mixed = await runsOf([row(1, { user_id: OTHER }), row(2)], OTHER)
    expect(mixed.map((r) => r.originalVideoUrl)).toEqual([original(1), undefined])
  })

  it("a row read without its owner, and a read with no reader, name none", async () => {
    const [unowned] = await runsOf([row(1, { user_id: undefined })])
    expect(Object.hasOwn(unowned!, "originalVideoUrl")).toBe(false)
    const [anonymous] = await runsOf([row(1)], null)
    expect(Object.hasOwn(anonymous!, "originalVideoUrl")).toBe(false)
  })

  it("a page of runs reads no job for it", async () => {
    const runs = await runsOf(Array.from({ length: 60 }, (_, n) => row(n + 1)))
    expect(runs.filter((r) => typeof r.originalVideoUrl === "string")).toHaveLength(60)
    expect(m.from).not.toHaveBeenCalled()
  })
})
