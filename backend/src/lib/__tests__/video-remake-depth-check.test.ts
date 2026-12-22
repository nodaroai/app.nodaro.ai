import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { checkWaveSource } from "../video-remake-depth-check.js"
import { checkKieSend, ContentCheckBlockedError } from "../content-check-send.js"
import { clearContentChecker, registerContentChecker } from "../content-check.js"
import { _resetPreparedRequestsForTests } from "../content-check-prepared.js"

const state = vi.hoisted(() => ({
  run: vi.fn(), row: {} as Record<string, unknown>, proof: {} as Record<string, unknown>,
  jobId: "parent",
}))
vi.mock("../job-cancellation.js", () => ({
  getJobId: () => state.jobId, getJobUserId: () => "owner", throwIfJobCancelled: vi.fn(),
}))
vi.mock("../runtime-env.js", () => ({ getRuntimeEnv: () => "staging" }))
vi.mock("../content-check-run.js", () => ({
  checkSupplierRequest: state.run,
  contentCheckRequestModes: async () => ({ mode: "enforce", kie: "enforce" }),
}))
vi.mock("../supabase.js", () => ({
  supabase: { from: (table: string) => {
    const row = table === "jobs" ? state.row : state.proof
    const filters: Record<string, unknown> = {}
    const query = {
      select: () => query,
      eq: (k: string, v: unknown) => { filters[k] = v; return query },
      is: (k: string, v: unknown) => query.eq(k, v),
      match: (keys: Record<string, unknown>) => { Object.assign(filters, keys); return query },
      maybeSingle: async () => ({ data: Object.entries(filters).every(([k,v]) => row[k] === v) ? row : null }),
    }
    return query
  } },
}))

const url = "https://media.example/depth.mp4"
const source = "https://media.example/cut.mp4"
const photo = "https://media.example/person.png"
const send = (model = "happywan", videos = [url]) => {
  state.jobId = "child"
  return checkKieSend({ prompt: "paint", reference_video_urls: videos, photos: [photo] },
    { check: { texts: ["prompt"], images: ["photos"], videos: ["reference_video_urls"] } },
    { model, jobId: "child", jobType: "image-to-video" })
}
const binding = { parentJobId: "parent", url, checkId: "pass-id" }
beforeEach(() => {
  registerContentChecker({ id: "example", settingFields: [], onFailure: "block", maxWaitMs: 1000,
    suppliers: ["kie"], check: async () => ({ outcome: "pass" }) })
  state.jobId = "parent"
  state.run.mockReset().mockResolvedValue({ decision: "pass", mode: "enforce", checkId: "pass-id", texts: ["paint"], block: null })
  state.row = { id: "child", user_id: "owner", parent_job_id: "parent", job_type: "image-to-video",
    submission_context: { waveDepth: { ...binding } } }
  state.proof = { id: "pass-id", job_id: "parent", user_id: "owner", job_type: "cast-swap",
    hook: "request", supplier: "kie", model: "happywan", runtime_env: "staging",
    mode: "enforce", decision: "pass", severe: false, check_error: null }
})
afterEach(() => { clearContentChecker(); _resetPreparedRequestsForTests() })

it.each(["happywan", "happywan-prime"])("checks the source first and keeps the exact %s send, prompt and photo", async model => {
  state.proof.model = model
  expect(await checkWaveSource("parent", "owner", model, source)).toBe("pass-id")
  expect(state.run.mock.calls[0][0].items).toEqual([{ kind: "video", role: "videoUrl", url: source }])
  expect(await send(model)).toEqual({ prompt: "paint", photos: [photo], reference_video_urls: [url] })
  expect(state.run.mock.calls[1][0].items).toEqual([
    { kind: "text", role: "prompt", text: "paint" }, { kind: "image", role: "photos", url: photo },
  ])
})

it("a refusal stops preparation, a skipped check grants no pass, and a foreign caller cannot check", async () => {
  state.run.mockResolvedValueOnce({ block: { message: "blocked" } })
  await expect(checkWaveSource("parent", "owner", "happywan", source)).rejects.toBeInstanceOf(ContentCheckBlockedError)
  state.run.mockResolvedValueOnce({ decision: "skipped", checkId: "id" })
  expect(await checkWaveSource("parent", "owner", "happywan", source)).toBeNull()
  await expect(checkWaveSource("parent", "other", "happywan", source)).rejects.toThrow(/owner/)
})

it.each([
  { decision: "blocked" }, { decision: "skipped" }, { check_error: "timeout" }, { runtime_env: "other" },
  { job_id: "other" }, { user_id: "other" }, { mode: "record" }, { hook: "result" }, { model: "happywan-prime" },
  { job_type: "other" }, { id: "another-check" }, { severe: true },
])("retains the video for an invalid source record %j", async change => {
  Object.assign(state.proof, change)
  await send()
  expect(state.run.mock.calls[0][0].items).toContainEqual(expect.objectContaining({ url }))
})

it.each([
  { submission_context: null, input_data: { waveDepth: binding } },
  { parent_job_id: "other" }, { user_id: "other" }, { job_type: "other" },
  { submission_context: { waveDepth: { ...binding, url: source } } },
])("does not trust an unmatched child or client data %j", async change => {
  Object.assign(state.row, change)
  await send()
  expect(state.run.mock.calls[0][0].items).toContainEqual(expect.objectContaining({ url }))
})

it("a changed video is checked even after a cached pass and two videos are both checked", async () => {
  await send()
  await send("happywan", [source])
  await send("happywan", [url, source])
  expect(state.run.mock.calls[1][0].items).toContainEqual(expect.objectContaining({ url: source }))
  expect(state.run.mock.calls[2][0].items).toHaveLength(4)
})

const timedOut = { decision: "skipped", timedOut: true, checkId: "incomplete" }
const runSource = () => checkWaveSource("parent", "owner", "happywan", source)

it.each([timedOut, { decision: "blocked", timedOut: true, block: { fromCheckError: true } }])("retries the same source once on timeout and uses only the pass", async first => {
  state.run.mockResolvedValueOnce(first)
  await expect(runSource()).resolves.toBe("pass-id")
  expect(state.run).toHaveBeenCalledTimes(2)
  expect(state.run.mock.calls[0]).toEqual(state.run.mock.calls[1])
})

it.each([timedOut, { decision: "pass", checkId: null }, { decision: "skipped" }])("stops before preparation without a verified retry", async last => {
  state.run.mockResolvedValueOnce(timedOut).mockResolvedValueOnce(last)
  const err = await runSource().catch(e => e)
  expect(err).toMatchObject({ deterministic: true, internalDetails: "SOURCE_CHECK_TIMEOUT" })
  const { userFacingMessage } = await import("../user-facing-error.js")
  expect(userFacingMessage(Object.assign(new Error("Preparation failed"), {
    internalDetails: err.internalDetails + " | cast-swap prepare: timeout",
  }), "")).toContain("Please try again")
  expect(state.run).toHaveBeenCalledTimes(2)
})

it("never retries a content refusal or converts one to a timeout", async () => {
  const block = { decision: "blocked", block: { message: "blocked", fromCheckError: false } }
  state.run.mockResolvedValueOnce(block)
  await expect(runSource()).rejects.toBeInstanceOf(ContentCheckBlockedError)
  expect(state.run).toHaveBeenCalledTimes(1)
  state.run.mockResolvedValueOnce(timedOut).mockResolvedValueOnce(block)
  await expect(runSource()).rejects.toBeInstanceOf(ContentCheckBlockedError)
  expect(state.run).toHaveBeenCalledTimes(3)
})
