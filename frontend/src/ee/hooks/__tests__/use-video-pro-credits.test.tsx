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

  it.each([
    ["a number", 30, 30],
    ["a wired Duration's text", "30", 30],
    ["a mapped text with its unit", "30 seconds", 30],
    ["none set", undefined, 8],
  ])("asks for the length in seconds: %s", async (_name, duration, seconds) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const data = { provider: "seedance-2-fast", resolution: "720p", duration } as unknown as GenerateVideoProNodeData
    const { result } = renderHook(() => useVideoProCredits(data), { wrapper })
    await waitFor(() => expect(result.current.data?.credits).toBe(1958))
    expect(asked).toHaveBeenCalledWith(expect.objectContaining({ provider: "seedance-2-fast", duration: seconds }))
  })
})
