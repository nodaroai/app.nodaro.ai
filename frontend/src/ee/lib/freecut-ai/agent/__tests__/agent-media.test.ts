import { afterEach, describe, expect, it, vi } from "vitest"
import { harness } from "./command-harness"

/**
 * An agent's files from the person's Media: fetched by the tab, imported as
 * if the person had added them, and, when asked and every file arrived in
 * time, placed one after another as ONE batch. When the time runs out the
 * agent is answered at once with each file's state, the import goes on and
 * is reported, and nothing is placed after the answer.
 */
afterEach(() => vi.useRealTimers())

const IMAGE = { assetId: "as1", url: "https://cdn.nodaro.ai/u/a.png", name: "a.png", mime: "image/png" }
const VIDEO = { assetId: "as2", url: "https://cdn.nodaro.ai/u/b.mp4", name: "b.mp4", mime: "video/mp4" }

function importsAll(h: ReturnType<typeof harness>) {
  h.link.importFiles.mockImplementation(async (files) => ({ imported: files.map((f) => ({ ref: f.ref, mediaId: `m-${f.name}` })), failed: [] }))
}

describe("add_media", () => {
  it("fetches each file, imports it with its source, and places them one after another as one batch", async () => {
    const h = harness()
    importsAll(h)
    h.link.readTimeline.mockResolvedValue({ revision: 3, timeline: { fps: 30, media: [{ id: "m-a.png", duration: 0 }, { id: "m-b.mp4", duration: 4.5 }] }, recentBatches: [] })
    h.link.applyOps.mockResolvedValue({ ok: true, results: [{ id: "it-1" }, { id: "it-2" }], revision: 4 })
    const reply = await h.answer("add_media", { requestId: "add_1", items: [IMAGE, VIDEO], place: { atSeconds: 2, newTrack: "above" }, label: "Add b-roll", agent: "cutter" })

    expect(h.link.importFiles.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ name: "a.png", type: "image/png", source: { assetUrl: IMAGE.url, assetId: "as1" }, ref: expect.stringMatching(/^agent-media-/) }),
    ])
    const [label, ops, options] = h.link.applyOps.mock.calls[0]!
    expect(label).toBe("Add b-roll")
    expect(ops).toEqual([
      { op: "placeMedia", mediaId: "m-a.png", from: 60, newTrack: "above" },
      { op: "placeMedia", mediaId: "m-b.mp4", from: 150 },
    ])
    // Placed on the revision read just before placing: a change by the person in between refuses it.
    expect(options).toMatchObject({ batchId: expect.stringMatching(/^b_/), agent: "cutter", expectRevision: 3 })
    expect(options).not.toHaveProperty("commitBy")
    // The placement's answer is waited for past the budget (the editor may first wait out a drag).
    expect(options!.timeoutMs).toBeGreaterThan(30_000)
    expect(reply).toMatchObject({
      ok: true,
      result: {
        placed: true,
        revision: 4,
        batchId: options!.batchId,
        items: [
          { assetId: "as1", name: "a.png", kind: "image", state: "placed", mediaId: "m-a.png", itemId: "it-1" },
          { assetId: "as2", name: "b.mp4", kind: "video", state: "placed", mediaId: "m-b.mp4", itemId: "it-2" },
        ],
      },
    })
    // The placement is the agent's to undo.
    expect(h.stacks.top("cutter")).toEqual({ batchId: options!.batchId, label: "Add b-roll" })
    const states = h.mediaPosts.flatMap((post) => post.items.map((item) => `${item.assetId}:${item.state}`))
    expect(states).toEqual(["as1:fetching", "as2:fetching", "as1:importing", "as1:added", "as2:importing", "as2:added", "as1:placed", "as2:placed"])
    expect(h.mediaPosts.every((post) => post.requestId === "add_1")).toBe(true)
  })

  it("places only while enough of the time is left for the editor to wait out a drag; otherwise adds and says so", async () => {
    const h = harness()
    importsAll(h)
    h.link.readTimeline.mockResolvedValue({ revision: 3, timeline: { fps: 30, media: [] }, recentBatches: [] })
    const reply = await h.answer("add_media", { requestId: "add_1", items: [IMAGE], place: { atSeconds: 0 } }, { receivedAt: Date.now() - 10_000, budgetMs: 25_000 })
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(h.stacks.agents()).toEqual([])
    expect(reply).toMatchObject({ ok: true, result: { placed: false, placementError: expect.stringMatching(/place them/i), items: [{ state: "added", mediaId: "m-a.png" }] } })
  })

  it("a timeline the person changed just before placing places nothing, and says so", async () => {
    const h = harness()
    importsAll(h)
    h.link.readTimeline.mockResolvedValue({ revision: 3, timeline: { fps: 30, media: [] }, recentBatches: [] })
    h.link.applyOps.mockResolvedValueOnce({ ok: false, reason: "revision_changed", revision: 4, error: { message: "The timeline changed" } })
    const reply = await h.answer("add_media", { requestId: "add_1", items: [IMAGE], place: { atSeconds: 0 }, agent: "cutter" })
    expect(h.stacks.agents()).toEqual([])
    expect(reply).toMatchObject({ ok: true, result: { placed: false, placementError: expect.stringMatching(/changed/i), items: [{ state: "added", mediaId: "m-a.png" }] } })
  })

  it("a timeline read without its revision places nothing, since nothing could tell a change by the person in between, and says so", async () => {
    const h = harness()
    importsAll(h)
    h.link.readTimeline.mockResolvedValue({ timeline: { fps: 30, media: [] }, recentBatches: [] })
    const reply = await h.answer("add_media", { requestId: "add_1", items: [IMAGE], place: { atSeconds: 0 }, agent: "cutter" })
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(h.stacks.agents()).toEqual([])
    expect(reply).toMatchObject({
      ok: true,
      result: { placed: false, placementError: expect.stringMatching(/revision[\s\S]*nothing was placed[\s\S]*place them/i), items: [{ state: "added", mediaId: "m-a.png" }] },
    })
    const states = h.mediaPosts.flatMap((post) => post.items.map((item) => `${item.assetId}:${item.state}`))
    expect(states).not.toContain("as1:placed")
  })

  describe("with an editor that keeps the deadline (agent-deadline)", () => {
    const DEADLINE_CAPS = ["edit-ops", "timeline-read", "playback", "presence", "agent-session", "agent-deadline"]

    it("places with little time left, handing the editor the deadline", async () => {
      const h = harness({ capabilities: () => DEADLINE_CAPS })
      importsAll(h)
      h.link.readTimeline.mockResolvedValue({ revision: 3, timeline: { fps: 30, media: [] }, recentBatches: [] })
      const receivedAt = Date.now() - 10_000
      const reply = await h.answer("add_media", { requestId: "add_1", items: [IMAGE], place: { atSeconds: 0 }, agent: "cutter" }, { receivedAt, budgetMs: 25_000 })
      expect(h.link.applyOps.mock.calls[0]![2]).toMatchObject({ commitBy: receivedAt + 25_000 - 500, expectRevision: 3 })
      expect(reply).toMatchObject({ ok: true, result: { placed: true } })
    })

    it("a placement the editor refused as too late placed nothing, and is not kept as the agent's", async () => {
      const h = harness({ capabilities: () => DEADLINE_CAPS })
      importsAll(h)
      h.link.readTimeline.mockResolvedValue({ revision: 3, timeline: { fps: 30, media: [] }, recentBatches: [] })
      h.link.applyOps.mockResolvedValueOnce({ ok: false, reason: "too_late", revision: 3, error: { message: "Too late" } })
      const reply = await h.answer("add_media", { requestId: "add_1", items: [IMAGE], place: { atSeconds: 0 }, agent: "cutter" })
      expect(h.stacks.agents()).toEqual([])
      expect(h.stacks.wasSent(h.link.applyOps.mock.calls[0]![2]!.batchId!)).toBe(false)
      expect(reply).toMatchObject({ ok: true, result: { placed: false, placementError: expect.stringMatching(/time ran out/i), items: [{ state: "added" }] } })
    })
  })

  it("an address that is not https is never fetched", async () => {
    const h = harness()
    const reply = await h.answer("add_media", { requestId: "add_1", items: [{ ...IMAGE, url: "http://cdn.nodaro.ai/u/a.png" }] })
    expect(h.deps.fetchMedia).not.toHaveBeenCalled()
    expect(h.link.importFiles).not.toHaveBeenCalled()
    expect(reply).toMatchObject({ ok: false, error: { details: { items: [{ state: "failed", reason: "invalid_url" }] } } })
  })

  it("Disconnect stops the fetch and the import, and starts no further file", async () => {
    vi.useFakeTimers()
    let fetchSignal: AbortSignal | undefined
    const fetchMedia = vi.fn(async (_url: string, options?: { readonly signal?: AbortSignal }) => {
      fetchSignal = options?.signal
      return { ok: true as const, buffer: new ArrayBuffer(4), type: "image/png" }
    })
    const h = harness({ fetchMedia })
    let importOptions: { readonly signal?: AbortSignal } | undefined
    h.link.importFiles.mockImplementation((_files, options) => {
      importOptions = options
      return new Promise(() => undefined)
    })
    h.runner.run(h.command("add_media", { requestId: "add_1", items: [IMAGE, VIDEO] }, { budgetMs: 25_000 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchSignal?.aborted).toBe(false)
    expect(importOptions?.signal).toBe(fetchSignal)
    h.runner.stop()
    expect(fetchSignal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchMedia).toHaveBeenCalledTimes(1)
    expect(h.deps.importing.size).toBe(0)
  })

  it("puts every file on the track asked for", async () => {
    const h = harness()
    importsAll(h)
    h.link.readTimeline.mockResolvedValue({ revision: 3, timeline: { fps: 25, media: [] }, recentBatches: [] })
    await h.answer("add_media", { requestId: "add_1", items: [IMAGE, { ...IMAGE, assetId: "as3", name: "c.png" }], place: { atSeconds: 0, trackId: "t2" } })
    expect(h.link.applyOps.mock.calls[0]![1]).toEqual([
      { op: "placeMedia", mediaId: "m-a.png", from: 0, trackId: "t2" },
      { op: "placeMedia", mediaId: "m-c.png", from: 75, trackId: "t2" },
    ])
  })

  it("without a place, only imports", async () => {
    const h = harness()
    importsAll(h)
    const reply = await h.answer("add_media", { requestId: "add_1", items: [IMAGE] })
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(reply).toMatchObject({ ok: true, result: { placed: false, items: [{ state: "added", mediaId: "m-a.png" }] } })
  })

  it("places nothing unless every file arrived, and says which did not", async () => {
    const h = harness()
    h.link.importFiles.mockImplementation(async (files) =>
      files[0]!.name === "a.png" ? { imported: [{ ref: files[0]!.ref, mediaId: "m-a" }], failed: [] } : { imported: [], failed: [{ ref: files[0]!.ref, reason: "unsupported" }] },
    )
    const reply = await h.answer("add_media", { requestId: "add_1", items: [IMAGE, VIDEO], place: { atSeconds: 0 } })
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(reply).toMatchObject({ ok: true, result: { placed: false, items: [{ state: "added" }, { state: "failed", reason: "unsupported_media" }] } })
  })

  it("when every file failed, answers the first file's reason", async () => {
    const h = harness({ fetchMedia: vi.fn(async () => ({ ok: false as const, reason: "too_large" as const })) })
    expect(await h.answer("add_media", { requestId: "add_1", items: [VIDEO, IMAGE] })).toMatchObject({ ok: false, error: { code: "too_large", details: { items: [{ assetId: "as2", state: "failed" }, { assetId: "as1", state: "failed" }] } } })
    const missing = harness({ fetchMedia: vi.fn(async () => ({ ok: false as const, reason: "not_found" as const })) })
    expect(await missing.answer("add_media", { requestId: "add_1", items: [IMAGE] })).toMatchObject({ ok: false, error: { code: "asset_not_found", details: { assetId: "as1" } } })
  })

  it("when the time runs out, answers at once with each file's state, goes on importing, and never places after answering", async () => {
    vi.useFakeTimers()
    const h = harness()
    let finish: () => void = () => undefined
    h.link.importFiles.mockImplementation((files) => new Promise((resolve) => (finish = () => resolve({ imported: [{ ref: files[0]!.ref, mediaId: "m-v" }], failed: [] }))))
    h.runner.run(h.command("add_media", { requestId: "add_1", items: [VIDEO], place: { atSeconds: 0 } }, { budgetMs: 25_000 }))
    await vi.advanceTimersByTimeAsync(24_000)
    expect(h.replies[0]).toMatchObject({ ok: true, result: { placed: false, items: [{ state: "importing", ref: expect.stringMatching(/^agent-media-/) }] } })
    // Still importing: an edit that places it is refused meanwhile.
    expect(h.deps.importing.size).toBe(1)
    finish()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(h.mediaPosts.at(-1)?.items).toEqual([expect.objectContaining({ assetId: "as2", state: "added", mediaId: "m-v" })])
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(h.deps.importing.size).toBe(0)
  })
})
