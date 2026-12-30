/**
 * The clip editor of the film page makes a clip again without its lip sync: it
 * says so beside the button, for a clip that has one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

vi.mock("@/lib/pipelines-api", () => ({ pipelinesApi: { getEntities: vi.fn(), editShot: vi.fn(), reanimateShot: vi.fn() } }))

import { tx } from "@/lib/i18n"
import { pipelinesApi } from "@/lib/pipelines-api"
import { ClipEditor } from "../clip-editor"

/** Opens the editor on a scene of one shot whose clip is made. */
async function open(shot: Record<string, unknown>) {
  const scene = { id: "scene-1", metadata: { scene_node_data: { shots: [{ shot_id: "s1", visual_keyframe_prompt: "A harbour.", video_url: "https://r2/clip.mp4", ...shot }] } } }
  vi.mocked(pipelinesApi.getEntities).mockResolvedValue([scene] as never)
  render(<ClipEditor pipelineId="film-1" sceneId="scene-1" />)
  await screen.findByDisplayValue("A harbour.")
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(pipelinesApi.editShot).mockResolvedValue(undefined as never)
  vi.mocked(pipelinesApi.reanimateShot).mockResolvedValue({ ok: true, video_url: "https://r2/new.mp4" } as never)
})

describe("ClipEditor", () => {
  it("says that a lip-synced clip made again has no lip sync, until it was made again", async () => {
    await open({ lipsynced_url: "https://r2/clip.mp4" })
    expect(screen.getByText(tx("pipe.cinemaRegenerateDropsLipSync"))).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: tx("pipe.cinemaSaveRegenerateClip") }))
    await waitFor(() => expect(screen.queryByText(tx("pipe.cinemaRegenerateDropsLipSync"))).toBeNull())
    expect(pipelinesApi.reanimateShot).toHaveBeenCalledWith("film-1", "scene-1", "s1")
  })

  it("says nothing of lip sync for a clip without it", async () => {
    await open({})
    expect(screen.queryByText(tx("pipe.cinemaRegenerateDropsLipSync"))).toBeNull()
  })
})
