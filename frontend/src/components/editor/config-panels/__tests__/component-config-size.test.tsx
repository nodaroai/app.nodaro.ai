/**
 * A component in a workflow runs the size its creator set until the workflow picks another one. Its settings panel
 * used to store every published value the first time it was opened, and the run sends what is stored; a Kling 3.0 size
 * sent with a run replaces the quality its node holds, so a component ran a size nobody had chosen.
 */
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type * as Xyflow from "@xyflow/react"
import { mergeExposedSettings, mergeNodeInputOverrides, type ComponentMetadata, type ExposedSetting } from "@nodaro/shared/apps"
import { videoRunSize } from "@nodaro/render-rules"
import type { ComponentNodeData } from "@/types/nodes"
import { configProps, workflowNode } from "@/test-utils/typed-mocks"

const api = vi.hoisted(() => ({
  /** The published version, or null: it cannot be read. */
  app: null as Record<string, unknown> | null,
  /** The wires of the workflow the component is in. */
  wires: [] as Array<{ id: string; source: string; target: string; targetHandle: string }>,
  estimate: vi.fn(async (_req: { exposedSettings: Record<string, unknown> }) => ({ estimatedCredits: 0 })),
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPublishedApp: async () => {
    if (!api.app) throw new Error("unreachable")
    return api.app
  },
  estimateComponentCredits: api.estimate,
}))
vi.mock("@xyflow/react", async (importOriginal) => ({ ...(await importOriginal<typeof Xyflow>()), useEdges: () => api.wires }))

import { getExposableFields } from "@/components/presentation/exposable-fields"
import { componentSetting } from "@/components/presentation/component-quick-settings"
import { ComponentConfig } from "../component-config"

afterEach(cleanup)

/** The published node: Kling 3.0 at a quality, beside whatever size it was left with. */
type Held = Readonly<Record<string, unknown>>
const nodeOf = (held: Held) => ({ provider: "kling-3.0", duration: 5, ...held })
const fieldOf = (key: string) => getExposableFields("generate-video").find((f) => f.key === key)!
const setting = (key: string, held: Held, label: string) => componentSetting(fieldOf(key), { id: "gv", type: "generate-video", data: nodeOf(held) }, label)!

/** What the component's publish wrote for the size: now, or before it knew the quality (the size the node was left with). */
function published(held: Held, when: "now" | "before"): ExposedSetting {
  const now = setting("resolution", held, "Resolution")
  return when === "now" ? now : { ...now, defaultValue: held.resolution, quick: { nodeType: "generate-video", context: { provider: "kling-3.0", duration: 5 } } }
}

/** The size the component's run renders for what the workflow's component node stores. */
function runs(held: Held, node: Pick<ComponentNodeData, "componentMetadata" | "exposedSettings">): string | undefined {
  const sent = mergeExposedSettings({}, node.exposedSettings, node.componentMetadata)
  return videoRunSize("kling-3.0", "text-to-video", mergeNodeInputOverrides("generate-video", nodeOf(held), sent.gv ?? {}))
}

/** Waits until the panel is done: the published version's price is on the node, and what a card corrects by itself is stored. */
async function settled(store: { node: ComponentNodeData }) {
  await waitFor(() => expect(store.node.estimatedCredits).toBe(319))
  await act(async () => { await new Promise((done) => setTimeout(done, 0)) })
}

/** Opens the settings of a component that stores `exposedSettings`, and gives the node as the panel leaves it. */
async function open(held: Held, metadata: ComponentMetadata, exposedSettings: Record<string, unknown>, serves: "nodes" | "nodes and settings" | "nothing") {
  api.app = serves === "nothing" ? null : {
    snapshotNodes: [workflowNode("gv", "generate-video", nodeOf(held))],
    estimatedCredits: 319,
    ...(serves === "nodes and settings" ? { componentMetadata: structuredClone(metadata) } : {}),
  }
  api.estimate.mockClear()
  const store: { node: ComponentNodeData } = {
    node: { label: "Clip", appSlug: "clip", pinnedVersion: 1, componentMetadata: metadata, exposedSettings, estimatedCredits: null } as unknown as ComponentNodeData,
  }
  function Workflow() {
    const [node, setNode] = useState(store.node)
    store.node = node
    return <ComponentConfig {...configProps(node, { onUpdate: (update) => setNode((n) => ({ ...n, ...update }) as ComponentNodeData) })} nodeId="c1" />
  }
  render(<Workflow />)
  if (serves !== "nothing") await settled(store)
  return store
}

const shown = () => screen.getByRole("combobox", { name: "Resolution" }).textContent
async function choose(value: string, label = "Resolution") {
  fireEvent.keyDown(screen.getByRole("combobox", { name: label }), { key: "Enter" })
  const option = await screen.findByRole("option", { name: value })
  await act(async () => { fireEvent.keyDown(option, { key: "Enter" }) })
}

const NODES: ReadonlyArray<readonly [string, Held, string]> = [
  ["Standard, left with 1080P", { mode: "std", resolution: "1080P" }, "720P"],
  ["Pro, left with 720P", { mode: "pro", resolution: "720P" }, "1080P"],
  ["Pro under the older name, left with 720P", { kling3Mode: "pro", resolution: "720P" }, "1080P"],
  ["4K, left with 1080P", { mode: "4K", resolution: "1080P" }, "4K"],
  ["4K, with no size", { mode: "4K" }, "4K"],
]

describe.each(NODES)("a component on a Kling 3.0 node at %s", (_name, held, own) => {
  const metadataOf = (when: "now" | "before"): ComponentMetadata => ({ inputs: [], outputs: [], exposedSettings: [published(held, when)] })

  it("runs the node's own size, its panel never opened, whether or not an older panel stored the published one", () => {
    for (const when of ["now", "before"] as const) {
      const componentMetadata = metadataOf(when)
      const stored = componentMetadata.exposedSettings[0]!.defaultValue
      for (const exposedSettings of [{}, { "gv:resolution": stored }]) expect(runs(held, { componentMetadata, exposedSettings }), `published ${when}, ${JSON.stringify(exposedSettings)}`).toBe(own)
    }
  })

  it("shows that size once opened, stores none, and still runs it", async () => {
    for (const when of ["now", "before"] as const) for (const serves of ["nodes", "nodes and settings"] as const) {
      const metadata = metadataOf(when)
      for (const exposedSettings of [{}, { "gv:resolution": metadata.exposedSettings[0]!.defaultValue }]) {
        const store = await open(held, metadata, exposedSettings, serves)
        const at = `published ${when}, the server gives ${serves}, stored ${JSON.stringify(exposedSettings)}`
        expect(shown(), at).toBe(own)
        expect(runs(held, store.node), at).toBe(own)
        if (when === "before") expect(store.node.exposedSettings, at).toEqual({})
        cleanup()
      }
    }
  })

  it("runs, shows and is estimated at the size the workflow picks", async () => {
    for (const when of ["now", "before"] as const) for (const size of ["720P", "1080P"].filter((s) => s !== own)) {
      const store = await open(held, metadataOf(when), {}, "nodes")
      await choose(size)
      expect([shown(), runs(held, store.node)], `published ${when}, ${size}`).toEqual([size, size])
      await waitFor(() => expect(api.estimate).toHaveBeenLastCalledWith(expect.objectContaining({ exposedSettings: { "gv:resolution": size } })))
      cleanup()
    }
  })
})

/**
 * What a component's video starts from decides the size Grok Imagine renders: 1080p from text, 720p from a picture. The
 * card shows the one the run makes, from the component's own graph and the pictures this workflow gives it.
 */
describe("a component's size on a model that renders another one from a picture", () => {
  const PICTURE = workflowNode("pic", "upload-image", { label: "Photo" })
  const PORT = workflowNode("port", "sub-workflow-input", { label: "Input", ports: [{ id: "p1", name: "Photo", mediaType: "image" }] })
  const frameFrom = (source: string, sourceHandle: string) => ({ id: "f", source, sourceHandle, target: "gv", targetHandle: "startFrame" })
  const INPUTS = {
    "an Upload Image": { node: PICTURE, wire: frameFrom("pic", "image"), id: "pic", fieldKey: "url" },
    "a Sub-workflow Input": { node: PORT, wire: frameFrom("port", "p1"), id: "port::p1", fieldKey: "p1" },
  }
  /** What the component's node holds, what this workflow chose, and what the panel stores beside it when the video starts from a picture. */
  const SAVED: ReadonlyArray<readonly [string, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]> = [
    ["Seedance v1 Lite at 1080p, Grok Imagine picked here", { provider: "bytedance-lite", resolution: "1080p", duration: 5 }, { "gv:provider": "grok-i2v" }, {}],
    // 4k is no size of the model picked here, so its card moves it to the one the run makes, as it does on a node.
    ["Seedance 2 at 4k, Grok Imagine picked here", { provider: "seedance-2", resolution: "4k", duration: 5 }, { "gv:provider": "grok-i2v" }, { "gv:resolution": "720p" }],
    ["Grok Imagine at 1080p", { provider: "grok-i2v", resolution: "1080p", duration: 6 }, {}, {}],
    ["Grok Imagine at 4k", { provider: "grok-i2v", resolution: "4k", duration: 6 }, {}, {}],
  ]

  /** Opens the component's settings: what its card shows, and what its run renders from there once the panel has written what it writes. */
  async function opened(data: Record<string, unknown>, chosen: Record<string, unknown>, from: keyof typeof INPUTS | "text", given: boolean) {
    const input = from === "text" ? undefined : INPUTS[from]
    const publish = (key: string, label: string) => componentSetting(fieldOf(key), { id: "gv", type: "generate-video", data }, label)!
    const componentMetadata: ComponentMetadata = {
      inputs: input ? [{ id: input.id, name: "Photo", type: "image", required: true, fieldKey: input.fieldKey }] : [],
      outputs: [], exposedSettings: [publish("provider", "Model"), publish("resolution", "Resolution")],
    }
    api.app = { snapshotNodes: [workflowNode("gv", "generate-video", data), ...(input ? [input.node] : [])], snapshotEdges: input ? [input.wire] : [], estimatedCredits: 319 }
    api.wires = input && given ? [{ id: "w", source: "photo", target: "c1", targetHandle: `in_${input.id}` }] : []
    api.estimate.mockResolvedValue({ estimatedCredits: 319 })
    const store = { node: { label: "Clip", appSlug: "clip", pinnedVersion: 1, componentMetadata, exposedSettings: chosen, estimatedCredits: null } as unknown as ComponentNodeData }
    function Workflow() {
      const [node, setNode] = useState(store.node)
      store.node = node
      return <ComponentConfig {...configProps(node, { onUpdate: (update) => setNode((n) => ({ ...n, ...update }) as ComponentNodeData) })} nodeId="c1" />
    }
    const { unmount } = render(<Workflow />)
    await settled(store)
    const sent = mergeNodeInputOverrides("generate-video", data, mergeExposedSettings({}, store.node.exposedSettings, store.node.componentMetadata).gv ?? {})
    const result = { shown: shown(), runs: videoRunSize(String(sent.provider), input && given ? "image-to-video" : "text-to-video", sent), stored: store.node.exposedSettings }
    unmount()
    return result
  }
  afterEach(() => { api.wires = []; api.estimate.mockResolvedValue({ estimatedCredits: 0 }) })

  it.each(SAVED)("saved on %s: 720p from a picture, whichever input brings it", async (_name, data, chosen, corrected) => {
    for (const from of ["an Upload Image", "a Sub-workflow Input"] as const) {
      expect(await opened(data, chosen, from, true), from).toEqual({ shown: "720p", runs: "720p", stored: { ...chosen, ...corrected } })
    }
  })

  it.each(SAVED)("saved on %s: 1080p from text, and from a picture input left empty", async (_name, data, chosen) => {
    expect(await opened(data, chosen, "text", false)).toEqual({ shown: "1080p", runs: "1080p", stored: chosen })
    expect(await opened(data, chosen, "an Upload Image", false)).toEqual({ shown: "1080p", runs: "1080p", stored: chosen })
  })
})

it("the published version out of reach: another setting's change is priced as it runs, without the size nobody chose", async () => {
  const held: Held = { mode: "std", resolution: "1080P" }
  const metadata: ComponentMetadata = { inputs: [], outputs: [], exposedSettings: [published(held, "before"), setting("duration", held, "Length")] }
  const store = await open(held, metadata, { "gv:resolution": "1080P" }, "nothing")
  await choose("10s", "Length")
  expect(mergeExposedSettings({}, store.node.exposedSettings, store.node.componentMetadata)).toEqual({ gv: { duration: 10 } })
  await waitFor(() => expect(api.estimate).toHaveBeenLastCalledWith(expect.objectContaining({ exposedSettings: { "gv:duration": 10 } })))
})
