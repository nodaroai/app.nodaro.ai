/**
 * The Generate Audio switch of a component in a workflow. A video node can hold its sound under another name, or not
 * at all, and a sound sent with a run replaces what the node holds. So the switch shows the sound the component's run
 * makes, a flip of it takes effect, and one nobody flipped is not sent.
 */
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type * as Xyflow from "@xyflow/react"
import { mergeExposedSettings, mergeNodeInputOverrides, type ComponentMetadata, type ExposedSetting } from "@nodaro/shared/apps"
import { videoAudioIntent } from "@nodaro/shared/models"
import type { ComponentNodeData } from "@/types/nodes"
import { configProps, workflowNode } from "@/test-utils/typed-mocks"

const api = vi.hoisted(() => ({ app: {} as Record<string, unknown> }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPublishedApp: async () => api.app,
  estimateComponentCredits: async () => ({ estimatedCredits: 0 }),
}))
vi.mock("@xyflow/react", async (importOriginal) => ({ ...(await importOriginal<typeof Xyflow>()), useEdges: () => [] }))

import { getExposableFields } from "@/components/presentation/exposable-fields"
import { componentSetting } from "@/components/presentation/component-quick-settings"
import { ComponentConfig } from "../component-config"

afterEach(cleanup)

type Held = Readonly<Record<string, unknown>>
type VideoType = "text-to-video" | "generate-video-pro"

const publish = (type: VideoType, held: Held) =>
  componentSetting(getExposableFields(type).find((f) => f.key === "generateAudio")!, { id: "v", type, data: { ...held } }, "Generate Audio")

/** The sound the component's run makes for what the workflow's node stores. */
function runsWithSound(type: VideoType, held: Held, node: Pick<ComponentNodeData, "componentMetadata" | "exposedSettings">): boolean {
  const run = mergeNodeInputOverrides(type, { ...held }, mergeExposedSettings({}, node.exposedSettings, node.componentMetadata).v ?? {})
  return (type === "generate-video-pro" ? run.generateAudio : videoAudioIntent(run.provider as string, run)) !== false
}

/** Opens the settings of a component that stores `exposedSettings`, and gives the node as the panel leaves it. */
async function open(type: VideoType, held: Held, setting: ExposedSetting, exposedSettings: Record<string, unknown> = {}) {
  api.app = { snapshotNodes: [workflowNode("v", type, { ...held })], snapshotEdges: [], estimatedCredits: 100 }
  const metadata: ComponentMetadata = { inputs: [], outputs: [], exposedSettings: [setting] }
  const store: { node: ComponentNodeData } = {
    node: { label: "Clip", appSlug: "clip", pinnedVersion: 1, componentMetadata: metadata, exposedSettings, estimatedCredits: null } as unknown as ComponentNodeData,
  }
  function Workflow() {
    const [node, setNode] = useState(store.node)
    store.node = node
    return <ComponentConfig {...configProps(node, { onUpdate: (update) => setNode((n) => ({ ...n, ...update }) as ComponentNodeData) })} nodeId="c1" />
  }
  render(<Workflow />)
  await waitFor(() => expect(store.node.estimatedCredits).toBe(100))
  await act(async () => { await new Promise((done) => setTimeout(done, 0)) })
  return store
}

const switchedOn = () => screen.getByRole("switch").getAttribute("aria-checked") === "true"
const flip = () => act(async () => { fireEvent.click(screen.getByRole("switch")) })

const NODES: ReadonlyArray<readonly [string, VideoType, Held, boolean]> = [
  ["a clip silent under the older name", "text-to-video", { provider: "seedance-2-5", sound: false, generateAudio: true }, false],
  ["a clip with sound under the older name", "text-to-video", { provider: "seedance-2-5", sound: true, generateAudio: false }, true],
  ["a clip turned silent", "text-to-video", { provider: "seedance-2-5", generateAudio: false }, false],
  ["a clip that stores no sound", "text-to-video", { provider: "seedance-2-5" }, true],
  ["a silent VEO clip", "text-to-video", { provider: "veo3_lite", generateAudio: false }, false],
  ["a Pro clip that stores no sound", "generate-video-pro", { provider: "seedance-2" }, true],
  ["a silent Pro clip", "generate-video-pro", { provider: "seedance-2", generateAudio: false }, false],
]

describe.each(NODES)("a component on %s", (_name, type, held, sound) => {
  // What its publish wrote: now, or before, the raw value of `generateAudio`.
  const settings = [publish(type, held)!, ...("generateAudio" in held ? [{ ...publish(type, held)!, defaultValue: held.generateAudio }] : [])]

  it("is published with the sound its run makes", () => {
    expect(publish(type, held)).toMatchObject({ field: "generateAudio", type: "toggle", defaultValue: sound })
  })

  it("shows that sound, stores none, and runs it, whether or not an older panel stored the published one", async () => {
    for (const setting of settings) for (const stored of [{}, { "v:generateAudio": setting.defaultValue }]) {
      const at = `published ${setting.defaultValue}, stored ${JSON.stringify(stored)}`
      const store = await open(type, held, setting, stored)
      expect(switchedOn(), at).toBe(sound)
      expect(runsWithSound(type, held, store.node), at).toBe(sound)
      cleanup()
    }
  })

  it("flipped, runs the other way and shows it; flipped back, runs as published", async () => {
    for (const setting of settings) {
      const store = await open(type, held, setting)
      await flip()
      expect([switchedOn(), runsWithSound(type, held, store.node)], `published ${setting.defaultValue}`).toEqual([!sound, !sound])
      await flip()
      expect([switchedOn(), runsWithSound(type, held, store.node)], `published ${setting.defaultValue}`).toEqual([sound, sound])
      cleanup()
    }
  })
})
