// @test-units-by-name it opens one Component node's panel, which is no unit
/**
 * Opening a Component node's panel refreshes the price the node stores, which its
 * badge, every run total and the balance check read. The published listing is the
 * price at the creator's settings: it is stored only while the node has the same.
 * A node with settings of its own is priced at those, with the creator's fee the
 * listing holds, so opening the panel never changes what a run is quoted at.
 */
import { useState } from "react"
import { ReactFlowProvider } from "@xyflow/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ComponentMetadata } from "@nodaro/shared/apps"

const api = vi.hoisted(() => ({ published: vi.fn(), estimate: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getPublishedApp: api.published,
  estimateComponentCredits: api.estimate,
}))

import { configProps } from "@/test-utils/typed-mocks"
import type { ComponentNodeData } from "@/types/nodes"
import { ComponentConfig } from "../component-config"

const componentMetadata: ComponentMetadata = {
  inputs: [{ id: "in::a", name: "Picture", type: "image", required: true, fieldKey: "url" }, { id: "words", name: "Words", type: "text", required: false, fieldKey: "text" }],
  outputs: [],
  exposedSettings: [
    { nodeId: "gv", field: "duration", label: "Duration", type: "number", defaultValue: 5 },
    { nodeId: "tts", field: "directText", label: "Speech", type: "text", defaultValue: "" },
  ],
}
const AS_PUBLISHED = { "gv:duration": 5, "tts:directText": "" }
const node = (more: Partial<ComponentNodeData> = {}): ComponentNodeData => ({
  label: "Animate", appSlug: "animate", appVersionId: "v1", pinnedVersion: 1, creatorName: "Maya", creatorId: "u", executionStatus: "idle",
  estimatedCredits: 132, exposedSettings: { ...AS_PUBLISHED, "gv:duration": 10 }, componentMetadata, ...more,
})
/** What the listing says: 66 at the creator's 5 seconds, no fee unless a test sets one. */
const listing = (more: Record<string, unknown> = {}) => ({ componentMetadata, estimatedCredits: 66, perMinuteCredits: 0, ...more })

let stored: ComponentNodeData
/** The panel over a node that keeps every patch, as the editor's store does. */
function Panel({ initial }: { readonly initial: ComponentNodeData }) {
  const [data, setData] = useState(initial)
  stored = data
  return <ComponentConfig {...configProps(data, { onUpdate: (patch) => setData((was) => ({ ...was, ...patch })) })} nodeId="c" />
}
const pass = (ms = 500) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const open = async (initial: ComponentNodeData) => {
  render(<ReactFlowProvider><Panel initial={initial} /></ReactFlowProvider>)
  await pass()
}
const asked = () => api.estimate.mock.calls.map(([request]) => request)

beforeEach(() => {
  vi.useFakeTimers()
  api.published.mockReset().mockResolvedValue(listing())
  api.estimate.mockReset().mockResolvedValue({ estimatedCredits: 132 })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("the price a Component node stores when its panel opens", () => {
  it("settings of its own: the price at those, not the listing's", async () => {
    await open(node())
    expect(stored.estimatedCredits).toBe(132)
    expect(asked()).toEqual([{ appSlug: "animate", pinnedVersion: 1, exposedSettings: { "gv:duration": 10, "tts:directText": "" } }])
  })

  it("a stale stored price is corrected to the price at its own settings", async () => {
    await open(node({ estimatedCredits: 66 }))
    expect(stored.estimatedCredits).toBe(132)
  })

  it.each([
    ["at the creator's", AS_PUBLISHED],
    ["not set yet", {}],
  ])("settings %s: the listing's price, and none is asked for", async (_what, exposedSettings) => {
    await open(node({ estimatedCredits: 143, exposedSettings }))
    expect(stored.estimatedCredits).toBe(66)
    expect(asked()).toEqual([])
  })

  it.each([
    ["a setting's text", "tts:directText"],
    ["an input's text", "words:text"],
  ])("%s typed on the node is its own too: its length can set the price", async (_what, key) => {
    api.estimate.mockResolvedValue({ estimatedCredits: 198 })
    await open(node({ estimatedCredits: 198, exposedSettings: { ...AS_PUBLISHED, [key]: "a long speech" } }))
    expect(stored.estimatedCredits).toBe(198)
    expect(asked()).toEqual([expect.objectContaining({ exposedSettings: { ...AS_PUBLISHED, [key]: "a long speech" } })])
  })

  it("an input typed into and cleared again is no setting of its own: the run keeps the component's text there", async () => {
    await open(node({ estimatedCredits: 143, exposedSettings: { ...AS_PUBLISHED, "words:text": "" } }))
    expect(stored.estimatedCredits).toBe(66)
    expect(asked()).toEqual([])
    cleanup()
    // Beside a setting that is its own, on opening and on the next change: left out of what is asked.
    await open(node({ exposedSettings: { ...AS_PUBLISHED, "gv:duration": 10, "words:text": "" } }))
    fireEvent.change(screen.getAllByRole("textbox").at(-1)!, { target: { value: "a long speech" } })
    await pass(1_000)
    expect(asked().map((request) => request.exposedSettings)).toEqual([
      { "gv:duration": 10, "tts:directText": "" },
      { "gv:duration": 10, "tts:directText": "a long speech" },
    ])
  })

  it("the creator's fee is in it, as it is in the listing", async () => {
    // 66 and a fee of 10 credits and 10%: listed at 83. At the node's 10 seconds, 132 and the same fee.
    api.published.mockResolvedValue(listing({ estimatedCredits: 83, monetizationEnabled: true, monetizationFlatFee: 10, monetizationPercent: 10 }))
    api.estimate.mockResolvedValue({ estimatedCredits: 132, creatorFee: { flatFee: 10, percent: 10 } })
    await open(node())
    expect(stored.estimatedCredits).toBe(132 + 10 + 14)
  })

  it("the creator's fee is in the price of a setting changed on the panel too: opening it again changes nothing", async () => {
    // 44 and a fee of 50%: 66.
    api.published.mockResolvedValue(listing({ estimatedCredits: 99, monetizationEnabled: true, monetizationFlatFee: 0, monetizationPercent: 50 }))
    api.estimate.mockResolvedValue({ estimatedCredits: 44, creatorFee: { flatFee: 0, percent: 50 } })
    await open(node({ estimatedCredits: 99, exposedSettings: AS_PUBLISHED }))
    fireEvent.change(screen.getAllByRole("textbox").at(-1)!, { target: { value: "a word" } })
    await pass(1_000)
    expect(stored.estimatedCredits).toBe(66)
    const changed = stored
    cleanup()
    await open(changed)
    expect(stored.estimatedCredits).toBe(66)
  })

  it("a price per minute stays at its most: the longest recording a run can be given", async () => {
    api.published.mockResolvedValue(listing({ estimatedCredits: 11, perMinuteCredits: 11 }))
    await open(node({ estimatedCredits: 11 + 180 * 11 }))
    expect(stored.estimatedCredits).toBe(11 + 180 * 11)
    fireEvent.change(screen.getAllByRole("textbox").at(-1)!, { target: { value: "a word" } })
    await pass(1_000)
    expect(asked()).toHaveLength(2)
    expect(stored.estimatedCredits).toBe(11 + 180 * 11)
  })

  it("a price that cannot be had leaves the stored one", async () => {
    api.estimate.mockRejectedValue(new Error("503"))
    await open(node())
    expect(stored.estimatedCredits).toBe(132)
  })
})

describe("a setting changed while the panel is still opening", () => {
  const type = (text: string) => fireEvent.change(screen.getAllByRole("textbox").at(-1)!, { target: { value: text } })

  it("before the listing is there: the change is kept, and priced", async () => {
    let land!: (app: unknown) => void
    api.published.mockReturnValue(new Promise((resolve) => { land = resolve }))
    render(<ReactFlowProvider><Panel initial={node({ estimatedCredits: 66, exposedSettings: {} })} /></ReactFlowProvider>)
    type("a long speech")
    api.estimate.mockResolvedValue({ estimatedCredits: 198 })
    land(listing())
    await pass(1_000)
    expect(stored).toMatchObject({ estimatedCredits: 198, exposedSettings: { "tts:directText": "a long speech" } })
  })

  it("while the node's own price is on its way: only the newer one is stored", async () => {
    let land!: (priced: unknown) => void
    api.estimate.mockReturnValueOnce(new Promise((resolve) => { land = resolve })).mockResolvedValue({ estimatedCredits: 198 })
    await open(node({ estimatedCredits: 66 }))
    type("a long speech")
    await pass(1_000)
    expect(stored.estimatedCredits).toBe(198)
    land({ estimatedCredits: 132 })
    await pass()
    expect(stored.estimatedCredits).toBe(198)
    expect(asked()).toHaveLength(2)
  })
})
