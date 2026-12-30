/**
 * The film page: lip sync is off until its switch is turned on, the film starts
 * with that choice, and the estimate follows it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"

vi.mock("@/lib/pipelines-api", () => ({ pipelinesApi: { create: vi.fn(), list: vi.fn(async () => []) } }))
vi.mock("@/hooks/use-model-credit-cost", async (orig) => ({
  ...(await orig<typeof import("@/hooks/use-model-credit-cost")>()),
  useModelCreditCost: (id: string) => ({ data: id.startsWith("volcengine-lipsync") ? 7 : 100 }),
}))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => true }))

import { tx } from "@/lib/i18n"
import { pipelinesApi } from "@/lib/pipelines-api"
import PipelinePage from "../pipeline-page"

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(pipelinesApi.list).mockResolvedValue([])
  // The page stays on its form: only what it sends matters here.
  vi.mocked(pipelinesApi.create).mockRejectedValue(new Error("stop here"))
})

const open = () => {
  render(<MemoryRouter><PipelinePage /></MemoryRouter>)
  return screen.getByRole("switch", { name: tx("pipe.lipSync") })
}
const start = async () => {
  fireEvent.change(screen.getByPlaceholderText(tx("pipe.promptPlaceholder")), { target: { value: "A lighthouse keeper finds a letter." } })
  fireEvent.click(screen.getByRole("button", { name: tx("pipe.createFilm") }))
  await waitFor(() => expect(pipelinesApi.create).toHaveBeenCalledTimes(1))
  await screen.findByText("stop here")
  return vi.mocked(pipelinesApi.create).mock.calls[0]![0].config
}

describe("lip sync on the film page", () => {
  it("is off at first: neither in the film nor in the estimate", async () => {
    expect(open()).not.toBeChecked()
    // 15 s: 450 and three shots, each a clip (100), a keyframe (100) and a check (20).
    expect(document.body).toHaveTextContent("≈ 1,110")
    expect(screen.queryByText(tx("pipe.lipSyncEstimate"))).toBeNull()
    expect(await start()).toMatchObject({ lipsync_enabled: false })
  })

  it("turned on, the estimate counts a line in each shot and the film has it", async () => {
    const toggle = open()
    fireEvent.click(toggle)
    expect(toggle).toBeChecked()
    expect(document.body).toHaveTextContent("≈ 1,131")
    expect(screen.getByText(tx("pipe.lipSyncEstimate"))).toBeInTheDocument()
    expect(await start()).toMatchObject({ lipsync_enabled: true })
  })
})
