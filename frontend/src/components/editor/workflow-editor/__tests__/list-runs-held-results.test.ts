/**
 * What the runs of a node take off results that a card already holds: a wire that
 * brings several of them, a picture further upstream, a result the user deleted, and
 * a single song. Each is what a workflow run of the same canvas sends.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))
vi.mock("../poll-job", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../poll-job")>()),
  // The run ends with its request.
  pollJobWithNodeUpdate: async (_nodeId: string, send: () => Promise<unknown>) => (await send(), ""),
}))
// No file here has a length to measure, and the page would wait for it.
vi.mock("@/lib/audio-duration", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/audio-duration")>()), probeAudioDuration: async () => undefined }))

import { A, B, C, K, KA, KB, KC, RUN, SA, U, batch, clip, node, table, upload, wire, type CaseSent, type ListRunNode, type ListRunWire } from "../../../../../../packages/render-rules/fixtures/list-run-cases"
import { runsDiffer } from "../../../../../../packages/render-rules/fixtures/list-run-sent"
import { scaledTimeout } from "../../../../../../tools/vitest/ci-limits.mjs"

import { browserRunsOf } from "./list-run-requests"

const LIMIT = scaledTimeout(60_000)
const runs = async (nodes: readonly ListRunNode[], edges: readonly ListRunWire[], expected: readonly CaseSent[]) => {
  const sent = await browserRunsOf({ nodes, edges }, RUN)
  return { sent, differs: runsDiffer({ name: "", nodes, edges, node: RUN, runs: expected }, sent) }
}
const image = (data: Record<string, unknown> = {}) => node(RUN, "generate-image", { provider: "nano-banana", prompt: "a fox", ...data })
const made = node("made", "generate-image", batch(A, B, C))
const words = (...cells: string[]) => table("L", { W: ["text", cells] })
/** A card whose clip `KB` was deleted after it ran for three rows. */
const clipDeleted = node("made", "generate-video", { generatedResults: [{ url: KA }, { url: KC }], activeResultIndex: 0, generatedVideoUrl: KA, __listResults: [KA, KB, KC] })

describe("the pictures of one wire into Generate Image", () => {
  it.each([
    ["Bundle", { outputMode: "all" }, [A, B, C]],
    ["Bundle, items 3 and 1", { outputMode: "all", selectorMode: "list", listExpression: "3,1" }, [C, A]],
  ])("%s: each is a reference of its own", async (_name, set, images) => {
    const { differs } = await runs([made, image()], [wire("made.image", `${RUN}.references`, set)], [{ prompt: "a fox", images }])
    expect(differs).toEqual([])
  }, LIMIT)

  it("in every run of a List on Prompt too", async () => {
    const { differs } = await runs([made, words("one owl", "two owls"), image()], [wire("made.image", `${RUN}.references`, "all"), wire("L.W", `${RUN}.prompt`, "each")],
      ["one owl", "two owls"].map((prompt) => ({ prompt, images: [A, B, C] })))
    expect(differs).toEqual([])
  }, LIMIT)

  it("an order the user set moves them together, by the node they come from", async () => {
    const { differs } = await runs([made, upload("U", U), image({ referenceImageOrder: ["U", "made"] })], [wire("made.image", `${RUN}.references`, "all"), wire("U.image", `${RUN}.references`)],
      [{ prompt: "a fox", images: [U, A, B, C] }])
    expect(differs).toEqual([])
  }, LIMIT)
})

it("a picture further upstream is the one of the run's row", async () => {
  const says = node("says", "llm-chat", { generatedText: "owl a", generatedResults: ["owl a", "owl b", "owl c"].map((text) => ({ text })), __listResults: ["owl a", "owl b", "owl c"] })
  const { differs } = await runs([made, says, image({ prompt: "" })], [wire("made.image", "says.references", "each"), wire("says.text", `${RUN}.prompt`, "each")],
    [{ prompt: "owl a", images: [A] }, { prompt: "owl b", images: [B] }, { prompt: "owl c", images: [C] }])
  expect(differs).toEqual([])
}, LIMIT)

it("the words of a List on Add Captions' In are the caption", async () => {
  const { sent } = await runs([clip("K", K), words("owl 1", "owl 3"), node(RUN, "add-captions", {})], [wire("K.video", `${RUN}.in`), wire("L.W", `${RUN}.in`, "each")], [])
  expect(sent.map(({ body }) => [body?.videoUrl, body?.text])).toEqual([[K, "owl 1"], [K, "owl 3"]])
}, LIMIT)

describe("a result the user deleted", () => {
  it("makes no run", async () => {
    const { differs } = await runs([clipDeleted, node(RUN, "video-mask", { prompt: "a fox" })], [wire("made.video", `${RUN}.video`, "each")], [KA, KC].map((clip) => ({ prompt: "a fox", clip })))
    expect(differs).toEqual([])
  }, LIMIT)
  it("is no item of the wire", async () => {
    const { differs } = await runs([clipDeleted, node(RUN, "video-mask", { prompt: "a fox" })], [wire("made.video", `${RUN}.video`, { outputMode: "item", itemIndex: "2" })], [{ prompt: "a fox", clip: KC }])
    expect(differs).toEqual([])
  }, LIMIT)
  it("is not in the bundle", async () => {
    const { differs } = await runs([clipDeleted, node(RUN, "combine-videos", {})], [wire("made.video", `${RUN}.in`, "all")], [{ clips: [KA, KC] }])
    expect(differs).toEqual([])
  }, LIMIT)
})

it("a song a workflow run made keeps its ids on the node, and every row hands them on", async () => {
  const song = node("song", "suno-generate", { generatedResults: [{ url: SA }], generatedAudioUrl: SA, sunoTrackId: "track-1", sunoTaskId: "task-1" })
  const { sent } = await runs([song, words("one owl", "two owls"), node(RUN, "suno-extend", {})], [wire("song.audio", `${RUN}.in`), wire("L.W", `${RUN}.prompt`, "each")], [])
  expect(sent.map((run) => JSON.stringify(run.body ?? run).includes("track-1"))).toEqual([true, true])
}, LIMIT)
