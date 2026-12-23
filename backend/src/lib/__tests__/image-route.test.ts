import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The image send hook (lib/image-route.ts): a no-op unless the job carries a
 * routed decision; otherwise the job is claimed, the route's task started
 * once, its reference saved and read to a result — never the default
 * provider beside it.
 */
const db = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  reads: 0,
  writes: [] as Array<Record<string, unknown>>,
  readFails: false,
  writeFails: false,
  credits: true,
}))

vi.mock("../supabase.js", () => {
  function from(_table: string) {
    const filters: Array<(r: Record<string, unknown>) => boolean> = []
    let patch: Record<string, unknown> | null = null
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (p: Record<string, unknown>) => { patch = p; return chain },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return chain },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return chain },
      maybeSingle: async () => {
        db.reads++
        if (db.readFails) return { data: null, error: { message: "read failed" } }
        return { data: db.row && filters.every((f) => f(db.row!)) ? { ...db.row } : null, error: null }
      },
      then: (resolve: (v: unknown) => void) => {
        if (!patch) return resolve({ data: [], error: null })
        if (db.writeFails) return resolve({ data: null, error: { message: "write failed" } })
        const hit = db.row !== null && filters.every((f) => f(db.row!))
        if (hit) {
          db.row = { ...db.row!, ...patch }
          db.writes.push(patch)
        }
        resolve({ data: hit ? [{ id: db.row!.id }] : [], error: null })
      },
    }
    return chain
  }
  return { supabase: { from } }
})
vi.mock("../config.js", async (orig) => ({ ...(await orig<typeof import("../config.js")>()), hasCredits: () => db.credits }))
vi.mock("../job-cancellation.js", async (orig) => ({ ...(await orig<typeof import("../job-cancellation.js")>()), throwIfJobCancelled: async () => {} }))
// The content check at the route's sends (lib/content-check-routes.ts): passes by default; a case sets its answer.
const contentCheck = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock("../content-check-send.js", async (orig) => ({
  ...(await orig<typeof import("../content-check-send.js")>()),
  checkSupplierSend: contentCheck.send,
  // The route's checked send asks the outcome (the request, and whether a check ran): answered from the same stub.
  checkSupplierSendOutcome: async (...args: unknown[]) => ({ request: await (contentCheck.send as (...a: unknown[]) => Promise<unknown>)(...args), checked: true }),
}))
// The check's record of a job whose request it answered with other texts (lib/content-check-replaced.ts): none by default.
const replaced = vi.hoisted(() => ({ jobs: new Set<string>() }))
vi.mock("../content-check-replaced.js", () => ({
  jobRequestTextReplaced: async (id: string) => replaced.jobs.has(id),
  jobsWithWordsWithheld: async (ids: Iterable<string>) => new Set([...ids].filter((id) => replaced.jobs.has(id))),
}))

const {
  takeImageRoute, withoutImageRouteJob, withImageRouteProvider, ROUTED_IMAGE_FAILURE_MESSAGE, ROUTED_IMAGE_BUSY_MESSAGE,
  _setImageRoutePollWaitForTests, _setImageRouteRoomBackoffForTests,
} = await import("../image-route.js")
const { IMAGE_ROUTE_STAMP_KEY, imageRouteRequestKey, imageRouteStamp } = await import("../image-route-decision.js")
const { IMAGE_ROUTE_CLAIM_REF, IMAGE_ROUTE_PROVIDER_KIND, IMAGE_ROUTE_RUN_KEY, imageRouteReference } = await import("../image-route-request.js")
const { setPluginServices, _resetPluginServicesForTests } = await import("../private-plugins/services-registry.js")
const { AlternateRoutePendingError } = await import("../alternate-route.js")
const { ContentCheckBlockedError } = await import("../content-check-send.js")
type Poll = import("../private-plugins/types.js").PluginAlternateImagePoll
type ProviderResult = import("../../providers/provider.interface.js").ProviderResult

const JOB = "55555555-5555-4555-8555-555555555555"
const INPUT = { provider: "nano-banana-pro", prompt: "a cat", resolution: "2K", aspectRatio: "16:9" }
const startImage = vi.fn(async (_routeId: string, _req: unknown, _ctx: unknown) => ({ taskRef: "t-1" }) as { taskRef: string })
const polls: Poll[] = []
const pollImage = vi.fn(async (_routeId: string, _taskRef: string): Promise<Poll> => polls.shift() ?? { state: "running" })

function withService(over: Record<string, unknown> = {}) {
  setPluginServices({
    alternateRoutes: {
      accepts: () => null,
      start: async () => ({ taskRef: "v" }),
      poll: async () => ({ state: "running" }),
      providerName: "routeco",
      startImage: (routeId, req, ctx) => startImage(routeId, req, ctx),
      pollImage: (routeId, taskRef) => pollImage(routeId, taskRef),
      ...over,
    },
  })
}

function rowWith(priceMode: "route" | "platform", input: Record<string, unknown> = INPUT, extra: Record<string, unknown> = {}, waitSec?: number) {
  const stamp = imageRouteStamp(JOB, {
    routeId: "r-img", model: "nano-banana-pro", priceMode, priceId: "nano-banana-pro:2k",
    requestKey: imageRouteRequestKey(input), quotedUsd: 0.05, baseCredits: 25, heldCredits: 28,
    ...(waitSec !== undefined ? { waitSec } : {}),
  })
  db.row = { id: JOB, status: "processing", provider_kind: "pre-task", provider_task_id: null, input_data: { ...input, [IMAGE_ROUTE_STAMP_KEY]: stamp }, ...extra }
}

/** The hook's answer: the routed result, or (after a fallback) the default body to send. */
type RouteAnswer = ProviderResult & { readonly defaultBody?: Readonly<Record<string, unknown>> }

/** The default provider's prepared body for the run below: its prompt is the request's. */
const DEFAULT_BODY = Object.freeze({ prompt: "a cat", resolution: "2K", aspect_ratio: "16:9" })

const run = (over: Record<string, unknown> = {}) => takeImageRoute({
  model: "nano-banana-pro",
  prompt: "a cat",
  inputImageUrls: [],
  settings: { resolution: "2K", aspect_ratio: "16:9" },
  reconcileOpts: { imageRouteJob: { jobId: JOB, jobType: "generate-image" } },
  body: DEFAULT_BODY,
  ...over,
}) as unknown as Promise<RouteAnswer | null>

beforeEach(() => {
  replaced.jobs.clear()
  contentCheck.send.mockReset()
  contentCheck.send.mockImplementation(async (_s: string, input: Record<string, unknown>) => input)
  db.row = null
  db.reads = 0
  db.writes = []
  db.readFails = false
  db.writeFails = false
  db.credits = true
  polls.length = 0
  startImage.mockClear()
  pollImage.mockClear()
  _resetPluginServicesForTests()
  withService()
  _setImageRoutePollWaitForTests(1)
  _setImageRouteRoomBackoffForTests([1])
})
afterAll(() => {
  _setImageRoutePollWaitForTests(null)
  _setImageRouteRoomBackoffForTests(null)
})

describe("with nothing routed, nothing changes", () => {
  it("no job stated on the call, or not a credits edition: no read, no write", async () => {
    rowWith("route")
    expect(await run({ reconcileOpts: { onTaskCreated: async () => {} } })).toBeNull()
    db.credits = false
    expect(await run()).toBeNull()
    expect(db.reads).toBe(0)
    expect(db.writes).toEqual([])
  })

  it("with no image route service, a job with no decision is read once and left to the default provider", async () => {
    // A route service with only video members is no image route.
    setPluginServices({ alternateRoutes: { accepts: () => null, start: async () => ({ taskRef: "v" }), poll: async () => ({ state: "running" }) } })
    db.row = { id: JOB, status: "processing", provider_kind: "pre-task", provider_task_id: null, input_data: { ...INPUT } }
    expect(await run()).toBeNull()
    expect(db.reads).toBe(1)
    expect(db.writes).toEqual([])
  })

  it("a job with no decision is read once and left to the default provider", async () => {
    db.row = { id: JOB, status: "processing", provider_kind: "pre-task", provider_task_id: null, input_data: { ...INPUT } }
    expect(await run()).toBeNull()
    expect(db.reads).toBe(1)
    expect(db.writes).toEqual([])
    expect(startImage).not.toHaveBeenCalled()
  })

  it("a read that fails is never taken as no decision", async () => {
    db.readFails = true
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(run()).rejects.toBeInstanceOf(AlternateRoutePendingError)
    warn.mockRestore()
  })

  it("the route's opt-in never rides on to an upstream call", () => {
    const onTaskCreated = async () => {}
    expect(withoutImageRouteJob({ onTaskCreated, imageRouteJob: { jobId: JOB, jobType: "edit-image" } })).toEqual({ onTaskCreated })
    expect(withoutImageRouteJob(undefined)).toBeUndefined()
  })
})

describe("a routed image", () => {
  it("is claimed, started once with the prepared request, its reference saved, and read to its result", async () => {
    rowWith("platform")
    polls.push({ state: "running" }, { state: "done", resultUrl: "https://route.example/out.png", providerCostUsd: 0.04, providerMs: 900 })
    const result = await run({ inputImageUrls: ["https://cdn.example/ref.png"], settings: { resolution: "2K", aspect_ratio: "16:9", output_format: "jpg" } })
    expect(result).toEqual({ url: "https://route.example/out.png", cost: 0.04, providerMs: 900, routedVia: "r-img" })
    expect(startImage).toHaveBeenCalledTimes(1)
    expect(startImage.mock.calls[0]![0]).toBe("r-img")
    expect(startImage.mock.calls[0]![1]).toEqual({
      jobId: JOB, jobType: "generate-image", model: "nano-banana-pro", prompt: "a cat", inputImageUrls: ["https://cdn.example/ref.png"],
      resolution: "2K", aspectRatio: "16:9", outputFormat: "jpg",
    })
    expect(db.writes[0]).toMatchObject({ provider_kind: IMAGE_ROUTE_PROVIDER_KIND, provider_task_id: IMAGE_ROUTE_CLAIM_REF })
    expect(db.row!.provider_task_id).toBe(imageRouteReference("t-1"))
    expect((db.row!.input_data as Record<string, unknown>)[IMAGE_ROUTE_RUN_KEY]).toMatchObject({ state: "done", routeId: "r-img", taskRef: "t-1", billedUsd: 0.04 })
    // The job's own inputs and decision are kept.
    expect((db.row!.input_data as Record<string, unknown>).prompt).toBe("a cat")
    expect((db.row!.input_data as Record<string, unknown>)[IMAGE_ROUTE_STAMP_KEY]).toBeDefined()
    // The job records the supplier the route names.
    expect(withImageRouteProvider({ ...result!, providerUsed: "kie" }).providerUsed).toBe("routeco")
    expect(withImageRouteProvider({ url: "u", cost: 1, providerUsed: "kie" }).providerUsed).toBe("kie")
  })

  it("a route that reports no cost leaves the job's cost unknown, never a guess", async () => {
    rowWith("route")
    polls.push({ state: "done", resultUrl: "https://route.example/out.png" })
    expect((await run())?.cost).toBeNull()
  })

  it("a platform-priced job whose send is not the request decided goes to the default provider at the same price", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform")
    expect(await run({ settings: { resolution: "2K", seed: 4 } })).toBeNull()
    expect(await run({ model: "nano-banana-2" })).toBeNull()
    rowWith("platform", INPUT)
    db.row = { ...db.row!, input_data: { ...(db.row!.input_data as object), resolution: "4K" } }
    expect(await run()).toBeNull()
    expect(startImage).not.toHaveBeenCalled()
    expect(db.writes).toEqual([])
    warn.mockRestore()
  })

  it("a platform-priced job whose send is not the request decided, and whose request the check answered with other texts on an earlier try: fails, refunded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    rowWith("platform")
    replaced.jobs.add(JOB)
    await expect(run({ settings: { resolution: "2K", seed: 4 } })).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true, routedFailure: true })
    expect(contentCheck.send).not.toHaveBeenCalled()
    expect(startImage).not.toHaveBeenCalled()
  })

  it("a route-priced job whose send is not the request decided fails, refunded, never the default provider", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("route")
    await expect(run({ settings: { seed: 4 } })).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true })
    await expect(run({ model: "nano-banana-2" })).rejects.toMatchObject({ deterministic: true })
    expect(startImage).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it("a start refused before anything existed: a platform-priced job gives its claim back and takes the default provider", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform")
    startImage.mockRejectedValueOnce(Object.assign(new Error("no"), { created: "none" }))
    expect(await run()).toBeNull()
    expect(db.row).toMatchObject({ provider_kind: "pre-task", provider_task_id: null })
    warn.mockRestore()
  })

  it("a request the content check blocked: checked before the claim, so never claimed or started; the job fails with the block's sentence, the default provider never runs it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    for (const mode of ["platform", "route"] as const) {
      rowWith(mode)
      startImage.mockClear()
      db.writes = []
      contentCheck.send.mockRejectedValueOnce(new ContentCheckBlockedError("Not allowed here."))
      const err = await run().catch((e: unknown) => e)
      expect(err, mode).toBeInstanceOf(ContentCheckBlockedError)
      expect(err, mode).toMatchObject({ message: "Not allowed here.", deterministic: true, routedFailure: true })
      expect(startImage, mode).not.toHaveBeenCalled()
      expect(db.writes, mode).toEqual([])
    }
    warn.mockRestore()
  })

  it("the route starts with the answered prompt", async () => {
    contentCheck.send.mockImplementation(async (_s: string, input: Record<string, unknown>) => ({ ...input, prompt: "an answered prompt" }))
    rowWith("route")
    polls.push({ state: "done", resultUrl: "https://route.example/out.png", providerCostUsd: 0.04 })
    await run()
    expect(startImage.mock.calls[0]![1]).toMatchObject({ prompt: "an answered prompt" })
  })

  describe("a platform-priced run the content check answered, then sent to the default provider", () => {
    const answered = () => contentCheck.send.mockImplementation(async (_s: string, input: Record<string, unknown>) => ({ ...input, prompt: "an answered prompt" }))

    it("a start refused before anything existed: the default provider gets the answered prompt, the rest of its body as prepared", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      answered()
      rowWith("platform")
      startImage.mockRejectedValueOnce(Object.assign(new Error("no"), { created: "none" }))
      expect(await run()).toEqual({ defaultBody: { ...DEFAULT_BODY, prompt: "an answered prompt" } })
      expect(db.row).toMatchObject({ provider_kind: "pre-task", provider_task_id: null })
      // The job keeps its owner's prompt.
      expect((db.row!.input_data as Record<string, unknown>).prompt).toBe("a cat")
      warn.mockRestore()
    })

    it("a claim that could not be written: the default provider gets the answered prompt", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      answered()
      rowWith("platform")
      db.writeFails = true
      expect(await run()).toEqual({ defaultBody: { ...DEFAULT_BODY, prompt: "an answered prompt" } })
      expect(startImage).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it("a check that answered the prompt as it was: the prepared body goes as it is", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      rowWith("platform")
      startImage.mockRejectedValueOnce(Object.assign(new Error("no"), { created: "none" }))
      expect(await run()).toBeNull()
      warn.mockRestore()
    })

    it("a prepared body whose prompt is not the request's cannot carry the answer: the job fails, refunded, never its own prompt", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const error = vi.spyOn(console, "error").mockImplementation(() => {})
      answered()
      rowWith("platform")
      startImage.mockRejectedValueOnce(Object.assign(new Error("no"), { created: "none" }))
      await expect(run({ body: { ...DEFAULT_BODY, prompt: "a cat, in a frame" } })).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true })
      expect(error.mock.calls.some((c) => String(c[0]).includes("[ALERT]"))).toBe(true)
      warn.mockRestore()
      error.mockRestore()
    })
  })

  it("a start refused on a route-priced job fails it, refunded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("route")
    startImage.mockRejectedValueOnce(Object.assign(new Error("no"), { created: "none" }))
    await expect(run()).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true })
    warn.mockRestore()
  })

  it("a start with no answer may have made a task: never resent, failed with an alert", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform")
    startImage.mockRejectedValueOnce(new Error("timeout"))
    await expect(run()).rejects.toMatchObject({ deterministic: true })
    expect(startImage).toHaveBeenCalledTimes(1)
    expect(err.mock.calls.some((c) => String(c[0]).includes("[ALERT]"))).toBe(true)
    err.mockRestore()
    warn.mockRestore()
  })

  it("a task the route ended fails the job; a content refusal says so in the platform's words", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform")
    polls.push({ state: "failed", message: "upstream exploded" })
    await expect(run()).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true })
    rowWith("platform")
    polls.push({ state: "failed", message: "flagged by the safety system", code: "content_refused" })
    const refused = await run().catch((e: unknown) => e)
    expect(refused).toMatchObject({ contentPolicy: true, deterministic: true, routedFailure: true })
    expect((refused as { internalDetails: string }).internalDetails).toMatch(/image model/)
    warn.mockRestore()
  })

  it("a job already holding this route's task is read, never started again", async () => {
    rowWith("route", INPUT, { provider_kind: IMAGE_ROUTE_PROVIDER_KIND, provider_task_id: imageRouteReference("t-9") })
    polls.push({ state: "done", resultUrl: "https://route.example/again.png", providerCostUsd: 0.05 })
    expect((await run())?.url).toBe("https://route.example/again.png")
    expect(startImage).not.toHaveBeenCalled()
    expect(pollImage).toHaveBeenCalledWith("r-img", "t-9")
  })

  it("a decision another environment made is that environment's run, never this one's default provider", async () => {
    rowWith("platform")
    const input = db.row!.input_data as Record<string, unknown>
    db.row = { ...db.row!, input_data: { ...input, [IMAGE_ROUTE_STAMP_KEY]: { ...(input[IMAGE_ROUTE_STAMP_KEY] as object), env: "another-environment" } } }
    await expect(run()).rejects.toBeInstanceOf(AlternateRoutePendingError)
    expect(startImage).not.toHaveBeenCalled()
  })

  it("a claim with no reference is the recovery's; another kind's task is the default provider's at the platform's price only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("route", INPUT, { provider_kind: IMAGE_ROUTE_PROVIDER_KIND, provider_task_id: IMAGE_ROUTE_CLAIM_REF })
    await expect(run()).rejects.toBeInstanceOf(AlternateRoutePendingError)
    rowWith("platform", INPUT, { provider_kind: "kie-standard", provider_task_id: "kie-1" })
    expect(await run()).toBeNull()
    // Priced on the route: never sent to the default provider again.
    rowWith("route", INPUT, { provider_kind: "kie-standard", provider_task_id: "kie-1" })
    await expect(run()).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true, routedFailure: true })
    expect(startImage).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it("a GPT Image 2.6 send at quality Auto is never routed: at the platform's price the default provider runs it (its usage settles the charge as today)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const auto = { provider: "gpt-image-2-6-flare", prompt: "a cat", quality: "auto" }
    for (const mode of ["platform", "route"] as const) {
      const stamp = imageRouteStamp(JOB, {
        routeId: "r-img", model: "gpt-image-2-6-flare", priceMode: mode, priceId: "gpt-image-2-6-flare:auto:1K",
        requestKey: imageRouteRequestKey(auto), quotedUsd: 0.05, baseCredits: 25, heldCredits: 28,
      })
      db.row = { id: JOB, status: "processing", provider_kind: "pre-task", provider_task_id: null, input_data: { ...auto, [IMAGE_ROUTE_STAMP_KEY]: stamp } }
      const sent = run({ model: "gpt-image-2-6-flare", settings: { quality: "auto" } })
      if (mode === "platform") expect(await sent).toBeNull()
      else await expect(sent).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true })
    }
    expect(startImage).not.toHaveBeenCalled()
    expect(db.writes).toEqual([])
    warn.mockRestore()
  })

  it("a task this process cannot read, or that stops answering, is left to the recovery", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform")
    polls.push({ state: "unreadable" }, { state: "unreadable" }, { state: "unreadable" }, { state: "unreadable" })
    await expect(run()).rejects.toBeInstanceOf(AlternateRoutePendingError)
    rowWith("platform")
    pollImage.mockRejectedValue(new Error("network"))
    await expect(run()).rejects.toBeInstanceOf(AlternateRoutePendingError)
    pollImage.mockReset()
    pollImage.mockImplementation(async () => polls.shift() ?? { state: "running" })
    warn.mockRestore()
  })
})

describe("a platform-priced run that waits for room (its decision's waitSec)", () => {
  const record = () => (db.row!.input_data as Record<string, unknown>)[IMAGE_ROUTE_RUN_KEY] as Record<string, unknown>
  const refused = () => Object.assign(new Error("no room"), { created: "none" })

  it("a start refused before anything existed frees the job and starts it again on the route, never the default provider", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform", INPUT, {}, 600)
    startImage.mockRejectedValueOnce(refused())
    polls.push({ state: "done", resultUrl: "https://route.example/out.png", providerCostUsd: 0.04 })
    expect(await run()).toMatchObject({ url: "https://route.example/out.png", routedVia: "r-img" })
    expect(startImage).toHaveBeenCalledTimes(2)
    // The second start is the same request, under the first start's verdict: checked once.
    expect(startImage.mock.calls[1]![1]).toEqual(startImage.mock.calls[0]![1])
    expect(contentCheck.send).toHaveBeenCalledOnce()
    // Freed between the tries; the tries and the end of the wait stay on the record.
    expect(db.writes.some((w) => w.provider_kind === "pre-task" && w.provider_task_id === null)).toBe(true)
    expect(record()).toMatchObject({ state: "done", taskRef: "t-1", busyResends: 1 })
    expect(record().waitUntil).toBeGreaterThan(Date.now())
    warn.mockRestore()
  })

  it("a task the route ended busy (never billed) is freed and started again; other failures still fail the job", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform", INPUT, {}, 600)
    startImage.mockResolvedValueOnce({ taskRef: "t-busy" })
    polls.push({ state: "failed", message: "at capacity", code: "busy" }, { state: "done", resultUrl: "https://route.example/second.png" })
    expect((await run())?.url).toBe("https://route.example/second.png")
    expect(startImage).toHaveBeenCalledTimes(2)
    expect(pollImage.mock.calls.map((c) => c[1])).toEqual(["t-busy", "t-1"])
    // Any other failure fails the job, refunded, as always.
    rowWith("platform", INPUT, {}, 600)
    polls.push({ state: "failed", message: "upstream exploded" })
    await expect(run()).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true, routedFailure: true })
    warn.mockRestore()
  })

  it("a re-picked job whose held task ended busy is freed and started again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform", INPUT, { provider_kind: IMAGE_ROUTE_PROVIDER_KIND, provider_task_id: imageRouteReference("t-9") }, 600)
    polls.push({ state: "failed", message: "at capacity", code: "busy" }, { state: "done", resultUrl: "https://route.example/after.png" })
    expect((await run())?.url).toBe("https://route.example/after.png")
    expect(startImage).toHaveBeenCalledTimes(1)
    expect(db.row!.provider_task_id).toBe(imageRouteReference("t-1"))
    warn.mockRestore()
  })

  it("no room until the wait is over: the job fails with the try-later sentence, refunded, and the default provider never runs it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform", INPUT, {}, 600)
    let clock: { mockRestore: () => void } | undefined
    // The second refusal comes after the wait is over.
    startImage.mockImplementationOnce(async () => { throw refused() })
    startImage.mockImplementationOnce(async () => {
      const late = Date.now() + 601_000
      clock = vi.spyOn(Date, "now").mockReturnValue(late)
      throw refused()
    })
    const failed = await run().catch((e: unknown) => e)
    clock?.mockRestore()
    expect(failed).toMatchObject({ message: ROUTED_IMAGE_BUSY_MESSAGE, deterministic: true, routedFailure: true, routeBusy: true })
    expect(startImage).toHaveBeenCalledTimes(2)
    // The last refused start's claim is given back: nothing reads as a start in flight.
    expect(db.row).toMatchObject({ provider_kind: "pre-task", provider_task_id: null })
    expect(record()).toMatchObject({ reason: "busy", busyResends: 2 })
    warn.mockRestore()
  })

  it("a re-pick never waits longer: the end of the wait on the record is kept", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform", INPUT, {}, 600)
    db.row = { ...db.row!, input_data: { ...(db.row!.input_data as object), [IMAGE_ROUTE_RUN_KEY]: { state: "failed", at: 1, routeId: "r-img", reason: "busy", busyResends: 3, waitUntil: Date.now() - 1 } } }
    startImage.mockRejectedValueOnce(refused())
    await expect(run()).rejects.toMatchObject({ message: ROUTED_IMAGE_BUSY_MESSAGE, deterministic: true })
    expect(startImage).toHaveBeenCalledTimes(1)
    expect(record()).toMatchObject({ busyResends: 4 })
    warn.mockRestore()
  })

  it("with no wait, nothing changes: a refused start takes the default provider, a busy task fails the job", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    rowWith("platform")
    startImage.mockRejectedValueOnce(refused())
    expect(await run()).toBeNull()
    expect(startImage).toHaveBeenCalledTimes(1)
    rowWith("platform")
    polls.push({ state: "failed", message: "at capacity", code: "busy" })
    await expect(run()).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true })
    expect(startImage).toHaveBeenCalledTimes(2)
    // And no wait fields are ever written on its record.
    expect(record()).not.toHaveProperty("waitUntil")
    expect(record()).not.toHaveProperty("busyResends")
    warn.mockRestore()
  })
})

describe("a decision this process cannot honour", () => {
  const videoOnly = () => setPluginServices({ alternateRoutes: { accepts: () => null, start: async () => ({ taskRef: "v" }), poll: async () => ({ state: "running" }) } })
  const noRoutes = () => setPluginServices({})

  function tamper(): void {
    const input = db.row!.input_data as Record<string, unknown>
    db.row = { ...db.row!, input_data: { ...input, [IMAGE_ROUTE_STAMP_KEY]: { ...(input[IMAGE_ROUTE_STAMP_KEY] as object), heldCredits: 1 } } }
  }

  it("priced on the route, in a process with no image route service: fails, refunded, never the default provider", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    for (const none of [noRoutes, videoOnly]) {
      none()
      rowWith("route")
      await expect(run()).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true, routedFailure: true })
    }
    expect(startImage).not.toHaveBeenCalled()
    expect(db.writes).toEqual([])
    warn.mockRestore()
  })

  it("at the platform's price, in a process with no image route service: the default provider runs it at the same price", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    videoOnly()
    rowWith("platform")
    expect(await run()).toBeNull()
    expect(db.writes).toEqual([])
    warn.mockRestore()
  })

  it("at the platform's price, in a process with no image route service, a job whose request the check answered with other texts: fails, refunded, never sent with its own prompt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    videoOnly()
    rowWith("platform")
    replaced.jobs.add(JOB)
    await expect(run()).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true, routedFailure: true })
    expect(startImage).not.toHaveBeenCalled()
  })

  it("a job already holding the route's task, in a process that cannot read it, is left to the recovery (never sent beside it)", async () => {
    videoOnly()
    rowWith("platform", INPUT, { provider_kind: IMAGE_ROUTE_PROVIDER_KIND, provider_task_id: imageRouteReference("t-9") })
    await expect(run()).rejects.toBeInstanceOf(AlternateRoutePendingError)
    rowWith("route", INPUT, { provider_kind: IMAGE_ROUTE_PROVIDER_KIND, provider_task_id: imageRouteReference("t-9") })
    await expect(run()).rejects.toBeInstanceOf(AlternateRoutePendingError)
  })

  it("a decision that does not verify fails, refunded, whatever price mode it names, with or without a route service", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    for (const services of [withService, videoOnly]) {
      services()
      for (const mode of ["route", "platform"] as const) {
        rowWith(mode)
        tamper()
        await expect(run(), `${mode}`).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true, routedFailure: true })
      }
    }
    expect(startImage).not.toHaveBeenCalled()
    expect(db.writes).toEqual([])
    // One already holding the route's task is the recovery's, which reads it by the run's own record.
    withService()
    rowWith("route", INPUT, { provider_kind: IMAGE_ROUTE_PROVIDER_KIND, provider_task_id: imageRouteReference("t-9") })
    tamper()
    await expect(run()).rejects.toBeInstanceOf(AlternateRoutePendingError)
    expect(pollImage).not.toHaveBeenCalled()
    err.mockRestore()
    warn.mockRestore()
  })
})

// A model whose mask edit runs on the default provider only (its config's
// `routeExcludesMask`: Nano Banana 3, decided 2026-12-19) is refused at the
// send too, so a masked request is never the route's even with a decision.
describe("a masked request the route may not take, with a decision on the job", () => {
  const MASK = "https://cdn.example/mask.png"
  const SOURCE = "https://cdn.example/photo.png"
  const NB3_INPUT = { provider: "nano-banana-3", prompt: "a red hat", imageUrl: SOURCE, resolution: "2K", aspectRatio: "auto" }
  function nb3Row(priceMode: "route" | "platform", input: Record<string, unknown>) {
    const stamp = imageRouteStamp(JOB, {
      routeId: "r-img", model: "nano-banana-3", priceMode, priceId: "nano-banana-3:2K",
      requestKey: imageRouteRequestKey(input), quotedUsd: 0.05, baseCredits: 25, heldCredits: 28,
    })
    db.row = { id: JOB, status: "processing", provider_kind: "pre-task", provider_task_id: null, input_data: { ...input, [IMAGE_ROUTE_STAMP_KEY]: stamp } }
  }
  const nb3Run = (settings: Record<string, unknown>) => run({
    model: "nano-banana-3",
    prompt: "a red hat",
    inputImageUrls: [SOURCE],
    settings,
    reconcileOpts: { imageRouteJob: { jobId: JOB, jobType: "image-to-image" } },
    body: { prompt: "a red hat", image_input: [SOURCE], resolution: "2K", aspect_ratio: "auto", mask_url: MASK },
  })

  it("platform-priced: goes to the default provider at the same price; the route is never started", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    nb3Row("platform", { ...NB3_INPUT, maskUrl: MASK })
    expect(await nb3Run({ resolution: "2K", aspect_ratio: "auto", mask_url: MASK })).toBeNull()
    expect(startImage).not.toHaveBeenCalled()
    expect(db.writes).toEqual([])
    expect(warn.mock.calls.some(([line]) => String(line).includes("mask_url"))).toBe(true)
    warn.mockRestore()
  })

  it("route-priced: fails, refunded; neither the route nor the default provider runs it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    nb3Row("route", { ...NB3_INPUT, maskUrl: MASK })
    await expect(nb3Run({ resolution: "2K", aspect_ratio: "auto", mask_url: MASK })).rejects.toMatchObject({ message: ROUTED_IMAGE_FAILURE_MESSAGE, deterministic: true })
    expect(startImage).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it("the same request without a mask is started on the route: the mask alone keeps it off", async () => {
    nb3Row("platform", NB3_INPUT)
    polls.push({ state: "done", resultUrl: "https://route.example/out.png", providerCostUsd: 0.04 })
    expect(await nb3Run({ resolution: "2K", aspect_ratio: "auto" })).toMatchObject({ url: "https://route.example/out.png", routedVia: "r-img" })
    expect(startImage).toHaveBeenCalledTimes(1)
  })
})
