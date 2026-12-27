import type { ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const asked = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), estimateVideoProCredits: asked }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => true }))

import type { GenerateVideoProNodeData } from "@/types/nodes"
import { useVideoProCredits } from "../use-model-credits"

/** The price a Generate Video Pro node shows beside its Run, asked for the length its run is sent. */
describe("useVideoProCredits", () => {
  beforeEach(() => {
    asked.mockReset().mockResolvedValue({ credits: 1958, upperBound: false })
  })

  const ask = (data: object) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    return renderHook(() => useVideoProCredits(data as GenerateVideoProNodeData), { wrapper }).result
  }

  it.each([
    ["a number", 30, 30],
    ["a wired Duration's text", "30", 30],
    ["a mapped text with its unit", "30 seconds", 30],
    ["none set", undefined, 8],
  ])("asks for the length in seconds: %s", async (_name, duration, seconds) => {
    const result = ask({ provider: "seedance-2-fast", resolution: "720p", duration })
    await waitFor(() => expect(result.current.data?.credits).toBe(1958))
    expect(asked).toHaveBeenCalledWith(expect.objectContaining({ provider: "seedance-2-fast", duration: seconds }))
  })

  // Such a run also holds its stills and its planning, which only the server's figure counts.
  it("asks for a model priced per clip too, on a node with a segment length of its own", async () => {
    const result = ask({ provider: "veo3_lite", resolution: "720p", duration: 30, preferredSegmentSec: 6 })
    await waitFor(() => expect(result.current.data?.credits).toBe(1958))
    expect(asked).toHaveBeenCalledWith(expect.objectContaining({ provider: "veo3_lite", preferredSegmentSec: 6, renderMethod: "keyframes" }))
  })
})
