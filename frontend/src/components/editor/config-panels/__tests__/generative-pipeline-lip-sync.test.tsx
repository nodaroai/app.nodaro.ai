/**
 * A film started from the Generative Pipeline node. Lip sync is charged by the
 * spoken line, and the panel neither offers it nor says what it costs: the film
 * is started without it, as the film page starts its own.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { PipelineInputSchema } from "@nodaro/shared/pipeline"

vi.mock("@/lib/pipelines-api", () => ({ pipelinesApi: { create: vi.fn() } }))
vi.mock("../model-search-select", () => ({ ModelSearchSelect: () => null }))

import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { tx } from "@/lib/i18n"
import { pipelinesApi } from "@/lib/pipelines-api"
import type { GenerativePipelineNodeData } from "@/types/nodes"
import { GenerativePipelineConfig } from "../generative-configs"

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(pipelinesApi.create).mockResolvedValue({ id: "film-1" })
  useWorkflowStore.setState({ selectedNodeId: "node-1" })
})

/** The film the server reads from what the panel sends for `data`. */
async function startedFilm(data: Partial<GenerativePipelineNodeData>) {
  render(
    <GenerativePipelineConfig
      data={{ label: "Film", story_prompt: "A lighthouse keeper finds a letter.", ...data } as GenerativePipelineNodeData}
      onUpdate={vi.fn()}
      sources={[]}
      fieldMappings={{}}
      onMapField={vi.fn()}
      nodes={[]}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: tx("cfgext.genRunPipeline") }))
  await waitFor(() => expect(pipelinesApi.create).toHaveBeenCalledTimes(1))
  return PipelineInputSchema.parse(vi.mocked(pipelinesApi.create).mock.calls[0]![0])
}

describe("a film started from the Generative Pipeline node has no lip sync", () => {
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
