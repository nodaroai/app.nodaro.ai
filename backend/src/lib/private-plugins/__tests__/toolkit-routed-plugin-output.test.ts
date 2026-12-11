/**
 * Every toolkit write of a plugin job's output holds a routed run's route
 * links and task ids where the job's owner cannot read them, and every
 * toolkit read gives them back to the plugin (decided 2026-12-10;
 * ../routed-plugin-output.ts). The toolkit decides that the job used the
 * route, never the plugin.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const db = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>() }))
const calls = vi.hoisted(() => ({
  completed: [] as Array<[string, Record<string, unknown>]>,
  failed: [] as Array<[string, Record<string, unknown>]>,
  inserted: [] as Record<string, unknown>[],
}))
const route = vi.hoisted(() => ({ poll: vi.fn() }))

vi.mock("@/lib/supabase.js", () => {
  const project = (row: Record<string, unknown> | undefined, cols: string) =>
    row ? Object.fromEntries(cols.split(",").map((c) => c.trim()).map((c) => [c, row[c] ?? null])) : null
  return {
    supabase: {
      from: () => ({
        select: (cols: string) => ({
          eq: (_c: string, id: string) => ({
            single: async () => ({ data: project(db.rows.get(id), cols), error: null }),
            maybeSingle: async () => ({ data: project(db.rows.get(id), cols), error: null }),
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: async (_c: string, id: string) => {
            db.rows.set(id, { ...(db.rows.get(id) ?? {}), ...patch })
            return { data: null, error: null }
          },
        }),
      }),
    },
  }
})
vi.mock(import("@/workers/shared.js"), async (importOriginal) => ({
  ...(await importOriginal()),
  markJobCompletedDetailed: vi.fn(async (jobId: string, fields: Record<string, unknown>) => {
    calls.completed.push([jobId, fields])
    return "completed" as const
  }),
}))
vi.mock("../../job-failure.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  markJobFailed: vi.fn(async (jobId: string, input: Record<string, unknown>) => {
    calls.failed.push([jobId, input])
    return true
  }),
}))
vi.mock("../../insert-job.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  insertStampedJobIdempotent: vi.fn(async (row: Record<string, unknown>) => {
    calls.inserted.push(row)
    return { row: { id: "new-job" }, created: true }
  }),
}))
vi.mock("@/lib/warm-video-copies.js", () => ({ warmCompletedJobVideo: vi.fn() }))
vi.mock("../services-registry.js", () => ({ getPluginServices: () => ({ alternateRoutes: { poll: route.poll } }) }))
vi.mock("../../alternate-route.js", async (original) => ({ ...(await original<object>()), rowlessSegmentDone: vi.fn(async () => 0) }))

import { runWithJobCancellation } from "../../job-cancellation.js"
import { withoutServerOnlyKeys } from "../../job-output-visibility.js"
import { rowlessRouteTaskId } from "../../video-route-decision.js"
import { buildToolkit } from "../toolkit.js"
import { ROUTE_HELD_KEY, _resetRoutedPluginJobsForTests, noteRoutedPluginJob as noteRoutedForTest } from "../routed-plugin-output.js"
import type { PluginToolkit } from "../types.js"

const OURS = "https://cdn.example.com/videos/11111111-2222-4333-8444-555555555555.mp4"
const ROUTE_LINK = "https://files.route.example.com/d/3df86be0?expires=1799505199&key_id=k1&sig=abc"
const KIE_LINK = "https://tempfile.provider.example.org/v/abc.mp4"
const ROUTE_TASK = rowlessRouteTaskId("rt:seg", "task-ref-1", "seg-0")

/** What the owner reads of a job's output: every API read drops the top-level `__` keys. */
const ownerView = (output: unknown) => withoutServerOnlyKeys(output)

let tk: PluginToolkit

beforeEach(() => {
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
  vi.stubEnv("R2_PUBLIC_FALLBACK_DOMAIN", "")
  db.rows.clear()
  calls.completed.length = 0
  calls.failed.length = 0
  calls.inserted.length = 0
  route.poll.mockReset()
  _resetRoutedPluginJobsForTests()
  tk = buildToolkit()
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe("updateJobCheckpoint + readJobCheckpoint", () => {
  it("a routed run's checkpoint holds its route values; the plugin reads them back unchanged", async () => {
    db.rows.set("job-1", { output_data: { pro: { version: 1 } }, input_data: { prompt: "a cat" } })
    const checkpoint = { pro: { version: 1, segments: [{ index: 0, taskId: ROUTE_TASK, providerUrl: ROUTE_LINK, r2Url: OURS }] } }

    await tk.jobs.updateJobCheckpoint("job-1", checkpoint)

    const stored = db.rows.get("job-1")!.output_data as Record<string, unknown>
    expect(JSON.stringify(ownerView(stored))).not.toContain("route.example.com")
    expect(JSON.stringify(ownerView(stored))).not.toContain("alt:")
    expect(ownerView(stored)).toEqual({ pro: { version: 1, segments: [{ index: 0, r2Url: OURS }] } })
    expect(stored[ROUTE_HELD_KEY]).toBeDefined()
    // The resume reads its started task and link back.
    await expect(tk.jobs.readJobCheckpoint("job-1")).resolves.toEqual(checkpoint)
    // The plugin's object is never changed.
    expect(checkpoint.pro.segments[0]!.providerUrl).toBe(ROUTE_LINK)
  })

  it("a later patch over a held checkpoint keeps the held values held", async () => {
    db.rows.set("job-2", { output_data: {}, input_data: {} })
    await tk.jobs.updateJobCheckpoint("job-2", { pro: { segments: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK }] } })
    await tk.jobs.updateJobCheckpoint("job-2", { progress: 0.5 })
    const stored = db.rows.get("job-2")!.output_data as Record<string, unknown>
    expect(ownerView(stored)).toEqual({ pro: { segments: [{}] }, progress: 0.5 })
    expect(await tk.jobs.readJobCheckpoint("job-2")).toEqual({ pro: { segments: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK }] }, progress: 0.5 })
  })

  it("a run that never touched the route is written exactly as before (its provider link included)", async () => {
    db.rows.set("job-3", { output_data: { a: 1 }, input_data: {} })
    await tk.jobs.updateJobCheckpoint("job-3", { pro: { segments: [{ taskId: "4f9a1c0e2b", providerUrl: KIE_LINK }] } })
    expect(db.rows.get("job-3")!.output_data).toEqual({ a: 1, pro: { segments: [{ taskId: "4f9a1c0e2b", providerUrl: KIE_LINK }] } })
  })

  it("a job the toolkit handed a routed result (a resumed segment's poll) holds even a link with no route id beside it", async () => {
    route.poll.mockResolvedValue({ state: "done", resultUrl: ROUTE_LINK, providerCostUsd: null })
    db.rows.set("job-4", { output_data: {}, input_data: {} })
    await runWithJobCancellation("job-4", "user-1", async () => {
      const status = await tk.providers.getVideoTaskStatus(ROUTE_TASK)
      expect(status.videoUrl).toBe(ROUTE_LINK)
      await tk.jobs.updateJobCheckpoint("job-4", { clip: { url: status.videoUrl } })
    })
    expect(ownerView(db.rows.get("job-4")!.output_data)).toEqual({ clip: {} })
    expect(await tk.jobs.readJobCheckpoint("job-4")).toEqual({ clip: { url: ROUTE_LINK } })
  })
})

describe("the other job reads", () => {
  it("answer without the held values and without their key (a plugin builds what it shows the owner from them)", async () => {
    db.rows.set("job-7", { id: "job-7", status: "processing", user_id: "user-1", job_type: "generate-video-pro", input_data: {}, output_data: {}, error_message: null })
    await tk.jobs.updateJobCheckpoint("job-7", { pro: { segments: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK, r2Url: OURS }] } })
    const row = await tk.jobs.readJob("job-7")
    expect(row?.output_data).toEqual({ pro: { segments: [{ r2Url: OURS }] } })
    expect(JSON.stringify(row)).not.toContain("route.example.com")
  })
})

describe("markJobCompleted", () => {
  it("a routed run whose result is not a file of this install is never completed: final, for the plugin's failure path", async () => {
    db.rows.set("job-8", { output_data: {}, input_data: {}, job_type: "generate-video-pro" })
    noteRoutedForTest("job-8")
    await expect(tk.jobs.markJobCompleted("job-8", { videoUrl: ROUTE_LINK })).rejects.toMatchObject({ deterministic: true, message: "The result could not be saved." })
    expect(calls.completed).toHaveLength(0)
  })

  it("holds the route values of a routed run's final output", async () => {
    db.rows.set("job-5", { output_data: { pro: { segments: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK }] } }, input_data: {}, job_type: "generate-video-pro" })
    await expect(tk.jobs.markJobCompleted("job-5", { videoUrl: OURS, pro: { segments: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK, r2Url: OURS }] } })).resolves.toBe(true)
    const [, fields] = calls.completed[0]!
    const output = fields.output_data as Record<string, unknown>
    expect(ownerView(output)).toEqual({ videoUrl: OURS, pro: { segments: [{ r2Url: OURS }] } })
    expect(output[ROUTE_HELD_KEY]).toBeDefined()
  })
})

describe("markJobFailedWithOutput", () => {
  it("holds the route values of a routed run's failed output, the plugin having read them back first", async () => {
    db.rows.set("job-6", { output_data: {}, input_data: {} })
    await tk.jobs.updateJobCheckpoint("job-6", { ugcClip: { renders: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK }] } })
    const read = await tk.jobs.readJobCheckpoint("job-6")
    await tk.jobs.markJobFailedWithOutput!("job-6", "clip failed", { ...read!, failedAt: "render" })
    const [, input] = calls.failed[0]!
    const output = (input.extra as { output_data: Record<string, unknown> }).output_data
    expect(ownerView(output)).toEqual({ ugcClip: { renders: [{}] }, failedAt: "render" })
    expect(JSON.stringify(ownerView(output))).not.toContain("route.example.com")
  })
})

describe("a value the plugin cleared stays cleared", () => {
  it("a segment task id the next checkpoint write no longer names is not given back", async () => {
    db.rows.set("job-9", { output_data: {}, input_data: {} })
    await tk.jobs.updateJobCheckpoint("job-9", { pro: { segments: [{ index: 0, taskId: ROUTE_TASK, r2Url: OURS }] } })
    // The provider failed the task: the plugin clears its id to start one fresh attempt.
    const cp = (await tk.jobs.readJobCheckpoint("job-9")) as { pro: { segments: Array<Record<string, unknown>> } }
    cp.pro.segments[0]!.taskId = undefined
    await tk.jobs.updateJobCheckpoint("job-9", { pro: cp.pro })
    expect(await tk.jobs.readJobCheckpoint("job-9")).toEqual({ pro: { segments: [{ index: 0, r2Url: OURS }] } })
  })

  it("a segment replaced by a new one (a retake) does not take the old one's held values", async () => {
    db.rows.set("job-10", { output_data: {}, input_data: {} })
    await tk.jobs.updateJobCheckpoint("job-10", { pro: { segments: [{ index: 0, taskId: ROUTE_TASK, providerUrl: ROUTE_LINK }] } })
    await tk.jobs.updateJobCheckpoint("job-10", { pro: { segments: [{ index: 0, take: 2 }] } })
    expect(await tk.jobs.readJobCheckpoint("job-10")).toEqual({ pro: { segments: [{ index: 0, take: 2 }] } })
  })

  it("a failure output built from the checkpoint read keeps every held value for a retry that inherits it", async () => {
    db.rows.set("job-11", { output_data: {}, input_data: {} })
    await tk.jobs.updateJobCheckpoint("job-11", { ugcClip: { renders: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK, url: OURS }] } })
    const held = (await tk.jobs.readJobCheckpoint("job-11")) ?? {}
    await tk.jobs.markJobFailedWithOutput!("job-11", "clip failed", { ...held, clipError: "render" })
    const output = (calls.failed[0]![1].extra as { output_data: Record<string, unknown> }).output_data
    db.rows.set("job-11", { output_data: output, input_data: {} })
    expect(ownerView(output)).toEqual({ ugcClip: { renders: [{ url: OURS }] }, clipError: "render" })
    expect(await tk.jobs.readJobCheckpoint("job-11")).toEqual({ ugcClip: { renders: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK, url: OURS }] }, clipError: "render" })
  })
})

describe("the job inserts", () => {
  it("a row copied from a routed run (a fork) is inserted with its route values held", async () => {
    await tk.http.insertJobWithIdempotencyKey(
      { user_id: "user-1", job_type: "generate-video-pro", input_data: {}, output_data: { pro: { segments: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK, r2Url: OURS }] } } },
      "key-1",
    )
    const row = calls.inserted[0]!
    expect(ownerView(row.output_data)).toEqual({ pro: { segments: [{ r2Url: OURS }] } })
  })

  it("any other row is inserted exactly as given", async () => {
    const data = { user_id: "user-1", job_type: "x", input_data: {}, output_data: { link: KIE_LINK } }
    await tk.http.insertJobWithIdempotencyKey(data, "key-2")
    expect(calls.inserted[0]!.output_data).toBe(data.output_data)
  })
})
