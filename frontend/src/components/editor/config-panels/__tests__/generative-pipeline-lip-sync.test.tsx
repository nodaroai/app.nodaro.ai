/**
 * A film started from the Generative Pipeline node. Lip sync is charged by the
 * spoken line: the film has it only when the panel's switch is on.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { PipelineInputSchema } from "@nodaro/shared/pipeline"

vi.mock("@/lib/pipelines-api", () => ({ pipelinesApi: { create: vi.fn() } }))
const priced = vi.hoisted(() => ({ asked: [] as (string | undefined)[] }))
vi.mock("@/hooks/use-model-credit-cost", () => ({
  useModelCreditCost: (id: string | undefined) => {
    priced.asked.push(id)
    return { data: undefined }
  },
}))
vi.mock("../model-search-select", () => ({ ModelSearchSelect: () => null }))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { tx } from "@/lib/i18n"
import { pipelinesApi } from "@/lib/pipelines-api"
import type { GenerativePipelineNodeData } from "@/types/nodes"
import { GenerativePipelineConfig } from "../generative-configs"

beforeEach(() => {
  vi.clearAllMocks()
  priced.asked = []
  vi.mocked(pipelinesApi.create).mockResolvedValue({ id: "film-1" })
  useWorkflowStore.setState({ selectedNodeId: "node-1" })
})

function showPanel(data: Partial<GenerativePipelineNodeData>, onUpdate = vi.fn()) {
  render(
    <GenerativePipelineConfig
      data={{ label: "Film", story_prompt: "A lighthouse keeper finds a letter.", ...data } as GenerativePipelineNodeData}
      onUpdate={onUpdate}
      sources={[]}
      fieldMappings={{}}
      onMapField={vi.fn()}
      nodes={[]}
    />,
  )
}

/** The film the server reads from what the panel sends for `data`. */
async function startedFilm(data: Partial<GenerativePipelineNodeData>) {
  showPanel(data)
  fireEvent.click(screen.getByRole("button", { name: tx("cfgext.genRunPipeline") }))
  await waitFor(() => expect(pipelinesApi.create).toHaveBeenCalledTimes(1))
  return PipelineInputSchema.parse(vi.mocked(pipelinesApi.create).mock.calls[0]![0])
}

describe("the panel's lip sync switch", () => {
  it("is off at first, and the film starts without lip sync", async () => {
    const { config } = await startedFilm({})
    expect(config).toMatchObject({ lipsync_enabled: false })
    expect(screen.getByRole("switch", { name: tx("pipe.lipSync") })).not.toBeChecked()
  })

  it("on, the film starts with lip sync", async () => {
    const { config } = await startedFilm({ lipsync_enabled: true })
    expect(screen.getByRole("switch", { name: tx("pipe.lipSync") })).toBeChecked()
    expect(config).toMatchObject({ lipsync_enabled: true })
  })

  // Two models the switch says different things about: VEO 3.1 Lite says its lines itself, Kling Turbo's are lip-synced.
  it.each([
    { video_model: "kling-turbo", shots_video: "veo3_lite", speaks: true },
    { video_model: "veo3_lite", shots_video: "kling-turbo", speaks: false },
  ] as const)("is about the model the shots are made with, which a node can name apart from the film's (film $video_model, shots $shots_video)", ({ video_model, shots_video, speaks }) => {
    showPanel({ video_model, stage_models: { shots_video } })
    expect(screen.queryAllByText(tx("pipe.lipSyncModelSpeaks"))).toHaveLength(speaks ? 1 : 0)
  })

  it("asks for the price of a line in the film's shots", () => {
    showPanel({ video_model: "kling-turbo" })
    expect(new Set(priced.asked)).toEqual(new Set(["latentsync:15s"]))
  })

  it("saves the choice on the node", () => {
    const onUpdate = vi.fn()
    showPanel({}, onUpdate)
    fireEvent.click(screen.getByRole("switch", { name: tx("pipe.lipSync") }))
    expect(onUpdate).toHaveBeenCalledWith({ lipsync_enabled: true })
  })
})

describe("a film started from a node that does not name lip sync has none", () => {
  it("with no model picked", async () => {
    const { config } = await startedFilm({})
    expect(config).toMatchObject({ lipsync_enabled: false, music_enabled: true, narration_enabled: true })
    expect(config).not.toHaveProperty("video_model")
  })

  it("with a model picked, which the film keeps", async () => {
    expect((await startedFilm({ video_model: "kling-turbo", image_model: "gpt-image-2" })).config).toMatchObject({
      lipsync_enabled: false,
      video_model: "kling-turbo",
      image_model: "gpt-image-2",
    })
  })
})
