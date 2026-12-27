/**
 * What a Generate Video / Video to Video node shows for a run the server
 * quotes (a Seedance run with a reference video, a routable model's Run): the
 * server's quote when exact; the range "shortest clip – worst case" (and the
 * worst case on Run) while a clip is not produced yet; NO figure while the
 * quote loads or after the server refused the request — never the row price,
 * which is below what a run with clips reserves. A quote that failed for a
 * moment (a rate limit, a server or network failure) falls back: the row for a
 * run with no reference clip, the prompt-free reference-video estimate for one
 * with clips. The prompt is not part of the quote, so typing it asks nothing.
 */
import { describe, it, expect, beforeEach, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"

type State = { quote: undefined | { credits: number; min: number; exact: boolean }; failure: undefined | "transient" | "refused" }
const quote = vi.hoisted(() => ({
  byKey: new Map<string, { quote: undefined | { credits: number; min: number; exact: boolean }; failure: undefined | "transient" | "refused" }>(),
  keys: [] as Array<string | undefined>,
}))
vi.mock("@/hooks/use-model-credit-cost", () => ({
  useSeedanceRefQuoteState: (key: string | undefined) => {
    quote.keys.push(key)
    return (key && quote.byKey.get(key)) ?? { quote: undefined, failure: undefined }
  },
}))

import { VIDEO_DURATION_AUTO } from "@nodaro/shared/model-catalog"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { parseSeedanceRefQuoteKey, seedanceRefQuoteKey } from "@/lib/seedance-ref-quote"
import { useNodeVideoPrice } from "../use-seedance-ref-price"
import { __resetSurfaceAvailabilityForTests } from "@/lib/surface-availability"

const upload = { id: "clip", type: "upload-video", position: { x: 0, y: 0 }, data: { label: "clip", url: "https://cdn.example/clip.mp4" } }
const gv = { id: "gv", type: "generate-video", position: { x: 0, y: 0 }, data: { label: "gv", provider: "seedance-2-5", duration: 8 } }
const wire = { id: "e", source: "clip", target: "gv", sourceHandle: "video", targetHandle: "videoReferences" }

function setGraph(wired: boolean, data: Record<string, unknown> = gv.data) {
  useWorkflowStore.setState({ nodes: [upload, { ...gv, data }] as never, edges: (wired ? [wire] : []) as never })
}
/** The key the node asks with (the last one the hook read). */
const lastKey = () => quote.keys.filter((k): k is string => k !== undefined)[0]!
const answer = (key: string, state: State) => quote.byKey.set(key, state)

beforeEach(() => {
  quote.byKey = new Map()
  quote.keys = []
})

describe("useNodeVideoPrice", () => {
  it("a concrete run without a reference video uses its own service quote", () => {
    setGraph(false)
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: undefined, creditsRange: undefined, runCredits: 0, quoted: true })
  })

  it("quote loading: no figure rather than the row price", () => {
    setGraph(true)
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: undefined, creditsRange: undefined, runCredits: 0, quoted: true })
    expect(lastKey()).toMatch(/^seedance-ref-quote:/)
  })

  it("exact quote: that figure on the node and on Run", () => {
    setGraph(true)
    renderHook(() => useNodeVideoPrice("gv", 760))
    answer(lastKey(), { quote: { credits: 1911, min: 1911, exact: true }, failure: undefined })
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: 1911, creditsRange: undefined, runCredits: 1911, quoted: true })
  })

  it("a clip not produced yet: the range on the node, the worst case on Run", () => {
    setGraph(true)
    renderHook(() => useNodeVideoPrice("gv", 760))
    answer(lastKey(), { quote: { credits: 5700, min: 950, exact: false }, failure: undefined })
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: undefined, creditsRange: { min: 950, max: 5700 }, runCredits: 5700, quoted: true })
  })

  it("a clip not produced yet that cannot change the price: one figure, not a range from it to itself", () => {
    setGraph(true)
    renderHook(() => useNodeVideoPrice("gv", 760))
    answer(lastKey(), { quote: { credits: 823, min: 823, exact: false }, failure: undefined })
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: 823, creditsRange: undefined, runCredits: 823, quoted: true })
  })

  it("an empty prompt still shows a price: the quote is asked with a stand-in prompt", () => {
    setGraph(false, { ...gv.data, prompt: "" })
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    const params = parseSeedanceRefQuoteKey(lastKey())?.runQuote?.params as Record<string, unknown>
    expect(typeof params.prompt).toBe("string")
    expect((params.prompt as string).trim()).not.toBe("")
    expect(result.current.credits).toBeUndefined()
    answer(lastKey(), { quote: { credits: 440, min: 440, exact: true }, failure: undefined })
    const { result: again } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(again.current.credits).toBe(440)
  })

  it("changing only the prompt asks nothing new: the quote key is the same", () => {
    setGraph(true, { ...gv.data, prompt: "a" })
    renderHook(() => useNodeVideoPrice("gv", 760))
    const first = lastKey()
    for (const prompt of ["a c", "a cat", "a cat walks", ""]) {
      quote.keys = []
      act(() => setGraph(true, { ...gv.data, prompt }))
      renderHook(() => useNodeVideoPrice("gv", 760))
      expect(lastKey(), prompt).toBe(first)
    }
  })

  it("a quote that failed for a moment, on a run with no reference clip: the row price, never nothing", () => {
    setGraph(false)
    renderHook(() => useNodeVideoPrice("gv", 760))
    answer(lastKey(), { quote: undefined, failure: "transient" })
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: 760, creditsRange: undefined, runCredits: 760, quoted: true })
  })

  it("a quote the server refused shows no figure: the run would be refused too", () => {
    setGraph(false)
    renderHook(() => useNodeVideoPrice("gv", 760))
    answer(lastKey(), { quote: undefined, failure: "refused" })
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: undefined, creditsRange: undefined, runCredits: 0, quoted: true })
  })

  it("a run with clips whose Run quote failed for a moment: the same request's prompt-free estimate, never the row", () => {
    setGraph(true)
    renderHook(() => useNodeVideoPrice("gv", 760))
    const runKey = lastKey()
    const request = parseSeedanceRefQuoteKey(runKey)!
    expect(request.runQuote).toBeDefined()
    const { runQuote: _run, ...estimate } = request
    answer(runKey, { quote: undefined, failure: "transient" })
    const { result: waiting } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(waiting.current.credits).toBeUndefined()
    answer(seedanceRefQuoteKey(estimate), { quote: { credits: 1650, min: 1650, exact: true }, failure: undefined })
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: 1650, creditsRange: undefined, runCredits: 1650, quoted: true })
  })

  it("a Video to Video edit's fallback is the edit: its prompt-free estimate requests the edit task type", () => {
    const v2v = { id: "gv", type: "video-to-video", position: { x: 0, y: 0 }, data: { label: "v2v", provider: "seedance-2-5", v2vResolution: "720p", prompt: "" } }
    useWorkflowStore.setState({ nodes: [upload, v2v] as never, edges: [{ ...wire, targetHandle: "video" }] as never })
    renderHook(() => useNodeVideoPrice("gv", 760))
    const runKey = lastKey()
    expect(parseSeedanceRefQuoteKey(runKey)?.runQuote?.type).toBe("video-to-video")
    answer(runKey, { quote: undefined, failure: "transient" })
    quote.keys = []
    renderHook(() => useNodeVideoPrice("gv", 760))
    const fallbackKey = quote.keys.filter((k): k is string => k !== undefined && k !== runKey)[0]!
    expect(parseSeedanceRefQuoteKey(fallbackKey)).toMatchObject({ provider: "seedance-2-5", referenceTaskType: "edit", referenceVideoUrls: ["https://cdn.example/clip.mp4"] })
    expect(parseSeedanceRefQuoteKey(fallbackKey)?.runQuote).toBeUndefined()
  })

  // A HappyWan edit runs on the default provider whatever the routing says (decided 2026-12-10). Before its
  // clip is wired the node shows that edit's range, from the shortest clip to the worst case; a failure of a
  // moment shows no figure, never the row (the route's 45 s generation listing, below the hold of a long clip).
  it.each(["happywan", "happywan-prime"])("%s Video to Video with no clip wired: the edit's range, and no figure after a failure of a moment", (provider) => {
    const v2v = { id: "gv", type: "video-to-video", position: { x: 0, y: 0 }, data: { label: "v2v", provider, v2vResolution: "720p", prompt: "make it winter" } }
    useWorkflowStore.setState({ nodes: [v2v] as never, edges: [] as never })
    renderHook(() => useNodeVideoPrice("gv", 760))
    const key = lastKey()
    expect(parseSeedanceRefQuoteKey(key)).toEqual({ provider, resolution: "720p", duration: VIDEO_DURATION_AUTO, referenceTaskType: "edit", referenceVideoUrls: [], unknownReferenceVideos: 1 })
    answer(key, { quote: { credits: 2178, min: 330, exact: false }, failure: undefined })
    const { result: ranged } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(ranged.current).toEqual({ credits: undefined, creditsRange: { min: 330, max: 2178 }, runCredits: 2178, quoted: true })
    answer(key, { quote: undefined, failure: "transient" })
    quote.keys = []
    const { result } = renderHook(() => useNodeVideoPrice("gv", 760))
    expect(result.current).toEqual({ credits: undefined, creditsRange: undefined, runCredits: 0, quoted: true })
    // No other request stands in for it.
    expect(quote.keys.filter((k) => k !== undefined && k !== key)).toEqual([])
  })
})

// A HappyWan edit switched onto the route in this environment (the availability answer's
// `models.routeTaskTypes`) is quoted as the route's run: the node asks again when that answer lands
// (the workflow store re-reads its nodes on every answer, use-workflow-store.ts).
describe("useNodeVideoPrice — the route's switches arrive after the first paint", () => {
  it("re-keys a HappyWan edit once the answer switches its edit onto the route", () => {
    const edit = { id: "v2v", type: "video-to-video", position: { x: 0, y: 0 }, data: { label: "v2v", provider: "happywan", v2vResolution: "720p", prompt: "make it winter" } }
    useWorkflowStore.setState({ nodes: [upload, edit] as never, edges: [{ id: "e", source: "clip", target: "v2v", sourceHandle: "video", targetHandle: "video" }] as never })
    /** The node's own key, the last one asked (the hook also asks a fallback key, undefined here). */
    const asked = () => quote.keys.filter((k): k is string => k !== undefined).at(-1)!
    renderHook(() => useNodeVideoPrice("v2v", 0))
    const first = asked()
    expect(parseSeedanceRefQuoteKey(first)).not.toHaveProperty("runQuote")
    act(() => __resetSurfaceAvailabilityForTests({ nodes: [], models: [], routeTaskTypes: { happywan: ["edit"] } }))
    expect(parseSeedanceRefQuoteKey(asked())?.runQuote).toMatchObject({ type: "video-to-video", params: { provider: "happywan" } })
    act(() => __resetSurfaceAvailabilityForTests(null))
    expect(asked()).toBe(first)
  })
})
