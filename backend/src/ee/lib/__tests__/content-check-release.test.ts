import { beforeEach, expect, it, vi } from "vitest"
import { contentCheckHeldKeyOf } from "../../../lib/held-keys.js"
import type { HoldRecord } from "../../../lib/content-check-hold.js"

const h = vi.hoisted(() => ({ rpc: vi.fn(), send: vi.fn(), head: vi.fn(), remove: vi.fn() }))
vi.mock("../../../lib/config.js", () => ({ config: { R2_PUBLIC_URL: "https://media.test", R2_BUCKET_NAME: "test" } }))
vi.mock("../../../lib/runtime-env.js", () => ({ getRuntimeEnv: () => "staging" }))
vi.mock("../../../lib/storage-deletes-setting.js", () => ({ storageDeletesSkipped: () => false }))
vi.mock("../../../lib/storage-delete.js", () => ({ deleteKeysRecordingFailures: h.remove }))
vi.mock("../../../lib/storage-timeouts.js", () => ({ storageTransferOptions: () => ({}) }))
vi.mock("../../../lib/storage.js", () => ({
  s3: { send: h.send }, headR2Object: h.head, r2Url: (k: string) => "https://media.test/" + k, withObjectAcl: (p: unknown) => p,
}))
vi.mock("../../../lib/supabase.js", () => ({ supabase: { rpc: h.rpc } }))
import { releaseVideo, videoPlan } from "../content-check-release.js"

const jobId = "00000000-0000-4000-8000-000000000001"
const record: HoldRecord = {
  checkId: "check", jobId, state: "held", severe: false, heldUntil: "2100-01-01T00:00:00Z",
  purgedAt: null, attemptAt: null,
  keys: [contentCheckHeldKeyOf(jobId, jobId + ".mp4"), contentCheckHeldKeyOf(jobId, jobId + ".png")],
  sources: [
    { source: "videos/" + jobId + ".mp4", held: true, from: "output", contentType: "video/mp4", bytes: 40 },
    { source: "thumbnails/" + jobId + ".png", held: true, from: "output", contentType: "image/png", bytes: 20 },
  ],
}
beforeEach(() => {
  vi.resetAllMocks()
  h.head.mockImplementation((key: string) => key.endsWith(".mp4")
    ? { exists: true, contentType: "video/mp4", sizeBytes: 40 }
    : { exists: true, contentType: "image/png", sizeBytes: 20 })
  h.rpc.mockResolvedValueOnce({ data: "ready" })
})
it("refuses stale, foreign, severe, missing, duplicate or unexpected files before copying", async () => {
  for (const patch of [
    { severe: true }, { heldUntil: "invalid" }, { heldUntil: "2020-01-01" }, { state: "pending" as const },
    { jobId: jobId.replace(/1$/, "2") }, { keys: ["foreign"] },
    { sources: [record.sources[0]!, record.sources[0]!] },
    { sources: record.sources.map(f => ({ ...f, held: false })) },
    { sources: record.sources.map(f => ({ ...f, contentType: "text/html" })) },
  ]) expect(await releaseVideo({ ...record, ...patch }, "admin")).toBe("unavailable")
  expect(h.rpc).not.toHaveBeenCalled()
  expect(h.send).not.toHaveBeenCalled()
  expect(videoPlan({ ...record, sources: record.sources.slice(0,1), keys: record.keys.slice(0,1) })).toBeTruthy()
})
it("checks both copies and publishes new, job-owned addresses exactly once", async () => {
  h.rpc.mockResolvedValueOnce({ data: "published" })
  expect(await releaseVideo(record, "admin")).toBe("released")
  const args = h.rpc.mock.calls[1]![1]
  expect(args).toMatchObject({ p_admin: "admin", p_job: jobId, p_env: "staging", p_check: "check" })
  expect(args.p_delivery.key).toMatch(new RegExp("^videos/" + jobId + "-[0-9a-f]{32}\\.mp4$"))
  expect(JSON.stringify(args.p_delivery)).not.toContain("held/")
  expect(h.head).toHaveBeenCalledTimes(2)
  expect(h.remove).not.toHaveBeenCalled()
})
it("a concurrent loser cleans up only its own copies", async () => {
  h.rpc.mockResolvedValueOnce({ data: "released" })
  expect(await releaseVideo(record, "admin")).toBe("released")
  expect(h.remove).toHaveBeenCalledWith(h.send.mock.calls.map(([command]) => command.input.Key), "job-policy")
})
it("does not publish a short copy", async () => {
  h.head.mockResolvedValueOnce({ exists: true, sizeBytes: 3, contentType: "video/mp4" })
  await expect(releaseVideo(record, "admin")).rejects.toThrow()
  expect(h.rpc).toHaveBeenCalledTimes(1)
  expect(h.remove).toHaveBeenCalledTimes(1)
})
it("never deletes possibly committed media after a lost response", async () => {
  h.rpc.mockRejectedValueOnce(new Error("lost"))
  await expect(releaseVideo(record, "admin")).rejects.toThrow()
  expect(h.remove).not.toHaveBeenCalled()
})
