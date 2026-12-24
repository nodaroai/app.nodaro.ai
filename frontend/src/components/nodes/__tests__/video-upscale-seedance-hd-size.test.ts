/**
 * Video Upscale's quick strip and Seedance 2.5 HD's finish size (decided
 * 2026-12-19): its draft is finished at 1080p (the default) or 4K, so the
 * strip's Resolution control lists the catalog's two sizes for it, shows 1080p
 * when none is set, and snaps a size it cannot take as the config panel
 * does (`normalizeVideoUpscaleResolution`): 720p becomes 1080p. A person's
 * move into Seedance 2.5 HD starts the finish at 1080p, so a size left from
 * another provider never becomes a 4K finish unseen; a node written at 4K (an
 * agent, an import, the API) is honoured, the fail-safe never moves it.
 * Kling 4.5 Preview HD and the VEO upscales have one size: no control, and a
 * stale value is cleared.
 */
import { afterEach, describe, it, expect } from "vitest"
import { getQuickConfigs, quickConfigChoicePatch, quickConfigOptionValue, quickConfigSnapPatch, resolveQuickConfigOptions, type QuickConfigContext } from "../node-quick-configs"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"
import { videoUpscaleProviderSwitchPatch } from "@/lib/video-upscale-provider-switch"
import { __resetSurfaceAvailabilityForTests } from "@/lib/surface-availability"

const resolution = () => getQuickConfigs("video-upscale").find((c) => c.field === "targetResolution")!
const provider = () => getQuickConfigs("video-upscale").find((c) => c.field === "provider")!
const snap = (value: string, data: Record<string, unknown>) =>
  quickConfigSnapPatch(resolution(), value, resolveQuickConfigOptions(resolution(), data), data)

describe("Seedance 2.5 HD's size in the quick strip", () => {
  const hd = { provider: "seedance-2-5-hd" }

  it("offers 1080p and 4K, and shows 1080p when no size is set", () => {
    expect(resolveQuickConfigOptions(resolution(), hd).map((o) => [o.value, o.label])).toEqual([["1080p", "1080p"], ["4k", "4K"]])
    expect(resolution().defaultValue).toBe("1080p")
    // Nothing is written for an unset size.
    expect(snap("", hd)).toBeUndefined()
  })

  it("keeps a size it takes", () => {
    expect(snap("4k", hd)).toBeUndefined()
    expect(snap("1080p", hd)).toBeUndefined()
  })

  it("snaps another provider's size as the config panel does", () => {
    expect(snap("720p", hd)).toEqual({ targetResolution: "1080p" })
    expect(snap("2k", hd)).toEqual({ targetResolution: "1080p" })
    expect(snap("4K", hd)).toEqual({ targetResolution: "4k" })
  })

  it("a single-size upscale has no control, and its stale value is cleared", () => {
    for (const provider of ["kling-4-5-preview-hd", "veo-1080p", "veo-4k"]) {
      expect(resolveQuickConfigOptions(resolution(), { provider }), provider).toEqual([])
      expect(snap("4k", { provider }), provider).toEqual({ targetResolution: undefined })
    }
  })
})

describe("moving a node into Seedance 2.5 HD", () => {
  it("a person's choice starts the finish at 1080p, whatever size the other provider left", () => {
    for (const from of [{ provider: "topaz", targetResolution: "4k" }, { provider: "nodaro-video-upscale", targetResolution: "4k" }, { targetResolution: "4k" }, { provider: "veo-4k" }]) {
      expect(quickConfigChoicePatch(provider(), "seedance-2-5-hd", from), JSON.stringify(from)).toEqual({ provider: "seedance-2-5-hd", targetResolution: "1080p" })
    }
  })

  it("picking it again keeps the node's size; moving to another provider writes the provider alone", () => {
    expect(quickConfigChoicePatch(provider(), "seedance-2-5-hd", { provider: "seedance-2-5-hd", targetResolution: "4k" })).toEqual({ provider: "seedance-2-5-hd" })
    expect(quickConfigChoicePatch(provider(), "veo-4k", { provider: "topaz", targetResolution: "4k" })).toEqual({ provider: "veo-4k" })
    expect(quickConfigChoicePatch(provider(), "topaz", { provider: "seedance-2-5-hd", targetResolution: "4k" })).toEqual({ provider: "topaz" })
  })

  it("a node written at 4K is honoured: the fail-safes never move its size, and the provider's own value is the provider", () => {
    const written = { provider: "seedance-2-5-hd", targetResolution: "4k" }
    expect(quickConfigSnapPatch(provider(), "seedance-2-5-hd", resolveQuickConfigOptions(provider(), written), written)).toBeUndefined()
    expect(snap("4k", written)).toBeUndefined()
    expect(quickConfigOptionValue(provider(), "seedance-2-5-hd")).toBe("seedance-2-5-hd")
  })

  it("the rule the panel and the strip share", () => {
    expect(videoUpscaleProviderSwitchPatch("seedance-2-5-hd", { provider: "topaz" })).toEqual({ targetResolution: "1080p" })
    expect(videoUpscaleProviderSwitchPatch("seedance-2-5-hd", {})).toEqual({ targetResolution: "1080p" })
    expect(videoUpscaleProviderSwitchPatch("seedance-2-5-hd", { provider: "seedance-2-5-hd" })).toBeUndefined()
    for (const next of ["topaz", "veo-1080p", "veo-4k", "kling-4-5-preview-hd", "nodaro-video-upscale", undefined]) {
      expect(videoUpscaleProviderSwitchPatch(next, { provider: "topaz" }), String(next)).toBeUndefined()
    }
  })
})

/**
 * Where the alternate route makes this deployment's Seedance 2.5 drafts and
 * does not finish them at 4K (`models.seedanceDraftFinish4k` false, decided
 * 2026-12-22), the server refuses a 4K finish before any hold: the strip
 * leaves 4K out, and a node that holds it keeps it, greyed with why, never
 * moved. Every other answer offers 4K as before.
 */
describe("Seedance 2.5 HD's 4K where the route here does not finish drafts at 4K", () => {
  afterEach(() => __resetSurfaceAvailabilityForTests(null))
  const withheld = () => __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4k: false })

  it("left out of the strip; 1080p stays", () => {
    withheld()
    expect(resolveQuickConfigOptions(resolution(), { provider: "seedance-2-5-hd" }).map((o) => o.value)).toEqual(["1080p"])
    expect(resolveQuickConfigOptions(resolution(), { provider: "seedance-2-5-hd", targetResolution: "1080p" }).map((o) => o.value)).toEqual(["1080p"])
  })

  it("a node that holds 4K keeps it, greyed with why, and the fail-safe never moves it", () => {
    withheld()
    const held = { provider: "seedance-2-5-hd", targetResolution: "4k" }
    const options = resolveQuickConfigOptions(resolution(), held)
    expect(options.map((o) => o.value)).toEqual(["1080p", "4k"])
    expect(options[1]).toMatchObject({ value: "4k", disabled: true })
    expect(options[1]!.reason).toBeTruthy()
    expect(snap("4k", held)).toBeUndefined()
  })

  it("another provider's 4K is untouched (Topaz, Nodaro Video Upscale)", () => {
    withheld()
    expect(resolveQuickConfigOptions(resolution(), { provider: "topaz" }).map((o) => o.value)).toContain("4k")
    expect(resolveQuickConfigOptions(resolution(), { provider: "nodaro-video-upscale" }).some((o) => o.value === "4k" && !o.disabled)).toBe(true)
  })

  it("with no such answer (none yet, an older server, a route that finishes at 4K): 4K offered", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })
    expect(resolveQuickConfigOptions(resolution(), { provider: "seedance-2-5-hd" }).map((o) => o.value)).toEqual(["1080p", "4k"])
    __resetSurfaceAvailabilityForTests(null)
    expect(resolveQuickConfigOptions(resolution(), { provider: "seedance-2-5-hd" }).map((o) => o.value)).toEqual(["1080p", "4k"])
  })
})

/**
 * Where the route finishes Seedance 2.5 drafts at 4K only up to some length
 * (`models.seedanceDraftFinish4kMaxSec`, decided 2026-12-23), the server
 * refuses a 4K finish of a longer draft before any hold: the strip leaves 4K
 * out for a wired draft longer than that, counted as the server sends the
 * finish: the take's recorded length less the container's 0.25 s, rounded up
 * (10.2 s counts as 10, 10.4 s as 11), at most the length its draft was made
 * at (a 10.4 s take of a 10 s draft counts as 10). The limit is the route's:
 * a take the default provider made (its task id is no route reference) is
 * finished by that provider at any length, so it keeps 4K (and does so even
 * where the route never finishes at 4K). A node that holds
 * 4K keeps it, greyed with the longest draft it is offered for, never moved;
 * one that does not is told the same under the menu. A draft whose length is
 * not known (an Auto run not made yet, no wire, an app's card) keeps 4K
 * offered, as before.
 */
describe("Seedance 2.5 HD's 4K where the route finishes at 4K only drafts up to 10 s", () => {
  afterEach(() => __resetSurfaceAvailabilityForTests(null))
  const limit10 = () => __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4kMaxSec: 10 })

  /** A Seedance 2.5 draft node wired into the Video Upscale node `up`. */
  function wired(draft: Record<string, unknown>, upscale: Record<string, unknown> = { provider: "seedance-2-5-hd" }): { data: Record<string, unknown>; ctx: QuickConfigContext } {
    const nodes = [
      { id: "draft", type: "generate-video", position: { x: 0, y: 0 }, data: { label: "Draft", provider: "seedance-2-5", draft: true, ...draft } },
      { id: "up", type: "video-upscale", position: { x: 300, y: 0 }, data: { label: "Finish", ...upscale } },
    ] as unknown as WorkflowNode[]
    const edges = [{ id: "e1", source: "draft", target: "up", sourceHandle: "video", targetHandle: "video" }] as unknown as WorkflowEdge[]
    return { data: upscale, ctx: { nodeId: "up", nodes, edges } }
  }
  /** A draft whose take the route made (its task id a route reference), `sec` long as recorded. */
  const take = (sec: number, duration = Math.round(sec)) => ({ duration, kieTaskId: "alt:route-task-1", generatedResults: [{ url: "https://cdn.example/draft.mp4", duration: sec }] })
  /** The same take, made by the default provider. */
  const defaultTake = (sec: number) => ({ ...take(sec), kieTaskId: "provider-task-1" })
  const note = ({ data, ctx }: ReturnType<typeof wired>) => resolution().menuNote?.(data, ctx)
  const sizes = ({ data, ctx }: ReturnType<typeof wired>) => resolveQuickConfigOptions(resolution(), data, ctx).map((o) => o.value)

  it.each([
    [8, 8, ["1080p", "4k"]],
    [10, 10, ["1080p", "4k"]],
    [10.2, 10, ["1080p", "4k"]],
    [10.4, 12, ["1080p"]],
    [12, 12, ["1080p"]],
  ] as const)("a %s s take of a %s s draft: %j", (sec, duration, offered) => {
    limit10()
    expect(sizes(wired(take(sec, duration)))).toEqual(offered)
  })

  it("a take counts at most the length its draft was made at (10.4 s of a 10 s draft: 10); an Auto draft's take counts as recorded (10.4 s: 11)", () => {
    limit10()
    expect(sizes(wired(take(10.4, 10)))).toEqual(["1080p", "4k"])
    expect(sizes(wired({ ...take(10.4), duration: VIDEO_DURATION_AUTO }))).toEqual(["1080p"])
    expect(sizes(wired({ ...take(10.2), duration: VIDEO_DURATION_AUTO }))).toEqual(["1080p", "4k"])
  })

  it("a draft the run will make: its fixed length (8 s offered, 12 s left out)", () => {
    limit10()
    expect(sizes(wired({ duration: 8 }))).toEqual(["1080p", "4k"])
    expect(sizes(wired({ duration: 12 }))).toEqual(["1080p"])
  })

  it("a length not known before the run (Auto), no wired draft, or an app's card (no graph): 4K offered", () => {
    limit10()
    expect(sizes(wired({ duration: VIDEO_DURATION_AUTO }))).toEqual(["1080p", "4k"])
    const { data, ctx } = wired({ duration: 12 })
    expect(resolveQuickConfigOptions(resolution(), data, { ...ctx, edges: [] }).map((o) => o.value)).toEqual(["1080p", "4k"])
    expect(resolveQuickConfigOptions(resolution(), data).map((o) => o.value)).toEqual(["1080p", "4k"])
  })

  it("a take the default provider made keeps 4K at any length (15 s); the same take made by the route leaves it out", () => {
    limit10()
    expect(sizes(wired(defaultTake(15)))).toEqual(["1080p", "4k"])
    expect(note(wired(defaultTake(15)))).toBeUndefined()
    expect(sizes(wired(take(15)))).toEqual(["1080p"])
  })

  it("a node that holds 4K over a 12 s draft keeps it, greyed with the longest draft it is offered for, and the fail-safe never moves it", () => {
    limit10()
    const { data, ctx } = wired(take(12), { provider: "seedance-2-5-hd", targetResolution: "4k" })
    const options = resolveQuickConfigOptions(resolution(), data, ctx)
    expect(options.map((o) => o.value)).toEqual(["1080p", "4k"])
    expect(options[1]).toMatchObject({ value: "4k", disabled: true, reason: "Offered for drafts up to 10 seconds" })
    expect(quickConfigSnapPatch(resolution(), "4k", options, data)).toBeUndefined()
    // Its greyed row says why, so the menu adds no second line.
    expect(note({ data, ctx })).toBeUndefined()
  })

  it("a node that never held 4K is told under the menu why it is missing; nothing where 4K is offered", () => {
    limit10()
    expect(note(wired(take(12)))).toBe("4K is offered for drafts up to 10 seconds.")
    expect(note(wired({ duration: 12 }))).toBe("4K is offered for drafts up to 10 seconds.")
    expect(note(wired(take(8)))).toBeUndefined()
    expect(note(wired({ duration: VIDEO_DURATION_AUTO }))).toBeUndefined()
    // Another provider's sizes have no such line.
    expect(note(wired(take(12), { provider: "topaz" }))).toBeUndefined()
  })

  it("only Seedance 2.5 HD's sizes read the wires", () => {
    const readsWires = resolution().readsWires
    expect(typeof readsWires).toBe("function")
    const reads = readsWires as (data: Record<string, unknown>) => boolean
    expect(reads({ provider: "seedance-2-5-hd" })).toBe(true)
    expect(reads({ provider: "topaz" })).toBe(false)
    expect(reads({ provider: "nodaro-video-upscale" })).toBe(false)
  })

  it("with no limit (none yet, an older server, a route that finishes at 4K every draft): a 12 s draft is offered 4K", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })
    expect(sizes(wired(take(12)))).toEqual(["1080p", "4k"])
    __resetSurfaceAvailabilityForTests(null)
    expect(sizes(wired(take(12)))).toEqual(["1080p", "4k"])
  })

  it("4K withheld outright: a take the default provider made is still offered 4K; a route take and a draft not yet made keep it withheld", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4k: false })
    expect(sizes(wired(defaultTake(8)))).toEqual(["1080p", "4k"])
    expect(sizes(wired(defaultTake(15)))).toEqual(["1080p", "4k"])
    expect(sizes(wired(take(8)))).toEqual(["1080p"])
    expect(sizes(wired({ duration: 8 }))).toEqual(["1080p"])
    expect(sizes(wired({ duration: VIDEO_DURATION_AUTO }))).toEqual(["1080p"])
    // A default-provider take's node set to 4K is not greyed.
    const { data, ctx } = wired(defaultTake(8), { provider: "seedance-2-5-hd", targetResolution: "4k" })
    expect(resolveQuickConfigOptions(resolution(), data, ctx)[1]).toMatchObject({ value: "4k" })
    expect(resolveQuickConfigOptions(resolution(), data, ctx)[1]!.disabled).toBeFalsy()
  })

  it("4K withheld outright still wins over a limit, with the generic sentence and no note", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [], seedanceDraftFinish4k: false, seedanceDraftFinish4kMaxSec: 10 })
    expect(sizes(wired(take(8)))).toEqual(["1080p"])
    expect(note(wired(take(12)))).toBeUndefined()
    const { data, ctx } = wired(take(12), { provider: "seedance-2-5-hd", targetResolution: "4k" })
    expect(resolveQuickConfigOptions(resolution(), data, ctx)[1]).toMatchObject({ disabled: true, reason: "Not available for this model right now" })
  })
})
