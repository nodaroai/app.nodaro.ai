import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A graph with a node whose run of a model served only by a route its route
 * request cannot carry (lib/route-only-gate.ts): refused before anything runs
 * or is held (lib/route-choice-refusal.ts) — by the orchestrator for every
 * run, up front by every app-run lane, and by every estimate — with the
 * refusal its node's hold would give (`step_not_offered`), whatever choices
 * are hidden. A node its route carries, a Provider that only names the model,
 * and every other model are not refused.
 */
await vi.hoisted(async () => (await import("../../__tests__/helpers/route-only-fixture.js")).installRouteOnlyFixtures())

const h = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => h.settings }))
vi.mock("@/lib/video-route-policy-store.js", () => ({ updateSettingsRow: async () => undefined }))

const { hiddenRouteChoiceRunRefusal, nodeRouteOnlyRefusal, refuseIfHiddenRouteChoice, routeOnlyGraphRefusal } = await import("../route-choice-refusal.js")
const { _resetRouteChoicesForTests } = await import("../route-choices.js")
const { _resetPluginServicesForTests } = await import("../private-plugins/services-registry.js")
const { ROUTE_REFUSAL_MESSAGES } = await import("../video-route-refusal.js")
const { routeOnlyHoldRefusal } = await import("../route-only-gate.js")
const { ROUTE_ONLY_FIXTURE_IMAGE, ROUTE_ONLY_FIXTURE_VIDEO } = await import("../../__tests__/helpers/route-only-fixture.js")

type Node = { id: string; type: string; data: Record<string, unknown> }
type Edge = { source: string; target: string; targetHandle?: string | null }
const node = (id: string, type: string, data: Record<string, unknown> = {}): Node => ({ id, type, data })
const refusalOf = (n: Node, nodes: Node[] = [n], edges: Edge[] = []) => nodeRouteOnlyRefusal(n, { nodes, edges })

function fakeReply() {
  const sent: { status?: number; body?: unknown } = {}
  const reply = {
    status(code: number) {
      sent.status = code
      return reply
    },
    send(body: unknown) {
      sent.body = body
      return reply
    },
  }
  return { reply, sent }
}

beforeEach(() => {
  h.settings = {}
  _resetPluginServicesForTests()
  _resetRouteChoicesForTests()
})

describe("a node whose run of a model served only by a route its route cannot carry", () => {
  it.each([
    ["a lip sync", node("n", "lip-sync", { provider: ROUTE_ONLY_FIXTURE_VIDEO })],
    ["a video edit", node("n", "video-to-video", { provider: ROUTE_ONLY_FIXTURE_VIDEO, prompt: "night" })],
    ["an extend", node("n", "extend-video", { provider: ROUTE_ONLY_FIXTURE_VIDEO })],
    ["a Generate Image inpaint (a stored mask)", node("n", "generate-image", { provider: ROUTE_ONLY_FIXTURE_IMAGE, prompt: "a cat", maskUrl: "https://example.com/m.png" })],
    ["a Generate Image edit of a base picture", node("n", "generate-image", { provider: ROUTE_ONLY_FIXTURE_IMAGE, prompt: "a cat", baseImageUrl: "https://example.com/b.png" })],
    ["a masked Modify Image", node("n", "modify-image", { provider: ROUTE_ONLY_FIXTURE_IMAGE, prompt: "a hat", maskUrl: "https://example.com/m.png" })],
  ])("%s is refused as its hold refuses it: step_not_offered, the model named", (_label, n) => {
    const refusal = refusalOf(n)
    expect(refusal).toMatchObject({ code: "route_cannot_take_request", reason: "step_not_offered", status: 422, priceId: n.data.provider })
    expect(refusal?.message).toBe(ROUTE_REFUSAL_MESSAGES.step_not_offered)
  })

  it("reads the refusal the hold gives for the same job: the lip sync's is the gate's own", () => {
    const n = node("n", "lip-sync", { provider: ROUTE_ONLY_FIXTURE_VIDEO })
    const hold = routeOnlyHoldRefusal({ priceId: ROUTE_ONLY_FIXTURE_VIDEO, jobType: "lip-sync", input: {} })
    expect(refusalOf(n)).toMatchObject({ reason: hold?.reason, message: hold?.message, internalWhy: hold?.internalWhy })
  })

  it("a mask wired into Generate Image or Modify Image refuses it as a stored one does", () => {
    const mask = node("m", "upload-image", { imageUrl: "https://example.com/m.png" })
    for (const type of ["generate-image", "modify-image"]) {
      const n = node("n", type, { provider: ROUTE_ONLY_FIXTURE_IMAGE, prompt: "a cat" })
      expect(refusalOf(n, [mask, n], [{ source: "m", target: "n", targetHandle: "mask" }])?.reason).toBe("step_not_offered")
      // Another wire is no mask.
      expect(refusalOf(n, [mask, n], [{ source: "m", target: "n", targetHandle: "references" }])).toBeNull()
    }
  })

  it("the model a wired Provider sets is the one judged", () => {
    const provider = node("p", "provider", { provider: ROUTE_ONLY_FIXTURE_IMAGE })
    const n = node("n", "generate-image", { prompt: "a cat", maskUrl: "https://example.com/m.png" })
    const edges = [{ source: "p", target: "n", targetHandle: "settings" }]
    expect(refusalOf(n, [provider, n], edges)?.reason).toBe("step_not_offered")
    expect(refusalOf(n, [provider, n], [])).toBeNull()
  })

  // Seedance 2.6's route takes no reference audio alone (`audioNeedsVisual`, decided 2026-12-21).
  it("reference audio wired with nothing to see is refused naming it; a frame, a picture or a clip beside it is not", () => {
    const audio = node("a", "upload-audio", { audioUrl: "https://example.com/voice.mp3" })
    const picture = node("i", "upload-image", { imageUrl: "https://example.com/i.png" })
    const clip = node("c", "upload-video", { videoUrl: "https://example.com/c.mp4" })
    const n = node("n", "generate-video", { provider: "seedance-2-6", prompt: "she sings" })
    const all = [audio, picture, clip, n]
    const heard = { source: "a", target: "n", targetHandle: "audioReferences" }
    expect(refusalOf(n, all, [heard])).toMatchObject({ reason: "setting_not_offered", status: 422, setting: "Reference audio with no picture or video" })
    for (const seen of [
      { source: "i", target: "n", targetHandle: "startFrame" },
      { source: "i", target: "n", targetHandle: "endFrame" },
      { source: "i", target: "n", targetHandle: "imageReferences" },
      { source: "c", target: "n", targetHandle: "videoReferences" },
    ]) {
      expect(refusalOf(n, all, [heard, seen]), seen.targetHandle).toBeNull()
    }
    // A model whose request takes audio alone is not refused for it.
    expect(refusalOf({ ...n, data: { ...n.data, provider: ROUTE_ONLY_FIXTURE_VIDEO } }, all, [heard])).toBeNull()
  })
})

describe("a node its route carries, or that runs no such model", () => {
  it.each([
    ["Generate Video", node("n", "generate-video", { provider: ROUTE_ONLY_FIXTURE_VIDEO, prompt: "a cat" })],
    ["Text to Video", node("n", "text-to-video", { provider: ROUTE_ONLY_FIXTURE_VIDEO, prompt: "a cat" })],
    ["Image to Video", node("n", "image-to-video", { provider: ROUTE_ONLY_FIXTURE_VIDEO, prompt: "a cat" })],
    ["Generate Image, a GIF asked of a model that makes none (snapped, as its payload snaps it)", node("n", "generate-image", { provider: ROUTE_ONLY_FIXTURE_IMAGE, prompt: "a cat", outputFormat: "gif", resolution: "2K" })],
    ["Modify Image with no mask", node("n", "modify-image", { provider: ROUTE_ONLY_FIXTURE_IMAGE, prompt: "a hat" })],
    ["a Scene", node("n", "scene", { provider: ROUTE_ONLY_FIXTURE_IMAGE })],
    ["a Provider that only names it", node("n", "provider", { provider: ROUTE_ONLY_FIXTURE_VIDEO })],
    ["a lip sync on another model", node("n", "lip-sync", { provider: "kling-avatar" })],
    ["Generate Video on another model", node("n", "generate-video", { provider: "seedance-2-5" })],
  ])("%s: not refused", (_label, n) => {
    expect(refusalOf(n)).toBeNull()
  })
})

describe("the graph's pre-run check", () => {
  const lipSync = node("ls", "lip-sync", { provider: ROUTE_ONLY_FIXTURE_VIDEO })
  const fine = [node("gv", "generate-video", { prompt: "a cat" }), node("gi", "generate-image", { prompt: "a dog" })]

  it("names the first refused node it judges, and only the nodes it judges", () => {
    expect(routeOnlyGraphRefusal({ nodes: [...fine, lipSync] })?.reason).toBe("step_not_offered")
    expect(routeOnlyGraphRefusal({ nodes: [...fine, lipSync], judge: fine })).toBeNull()
    expect(routeOnlyGraphRefusal([{ nodes: fine }, { nodes: [lipSync] }])?.reason).toBe("step_not_offered")
  })

  it("the orchestrator's check refuses it with nothing hidden, and reads the components the run runs to find one", async () => {
    expect((await hiddenRouteChoiceRunRefusal([{ nodes: [...fine, lipSync] }]))?.reason).toBe("step_not_offered")
    const more = vi.fn(async () => [{ nodes: [lipSync] }])
    expect((await hiddenRouteChoiceRunRefusal([{ nodes: fine }], more))?.reason).toBe("step_not_offered")
    expect(more).toHaveBeenCalledOnce()
    expect(await hiddenRouteChoiceRunRefusal([{ nodes: fine }], async () => [{ nodes: fine }])).toBeNull()
  })

  it("an app run's lanes answer it 422 with the same body, with nothing hidden; an app its route carries is not answered", async () => {
    const { reply, sent } = fakeReply()
    const version = { snapshot_nodes: [...fine, lipSync], snapshot_edges: [] }
    expect(await refuseIfHiddenRouteChoice(reply as never, version, null, "test")).toBe(true)
    expect(sent.status).toBe(422)
    expect(sent.body).toEqual({ error: { code: "route_cannot_take_request", reason: "step_not_offered", message: ROUTE_REFUSAL_MESSAGES.step_not_offered, identifier: ROUTE_ONLY_FIXTURE_VIDEO } })
    // An override that moves the node onto another model is the run the lane judges.
    const moved = fakeReply()
    expect(await refuseIfHiddenRouteChoice(moved.reply as never, version, { ls: { provider: "kling-avatar" } }, "test")).toBe(false)
    expect(moved.sent.status).toBeUndefined()
  })
})
