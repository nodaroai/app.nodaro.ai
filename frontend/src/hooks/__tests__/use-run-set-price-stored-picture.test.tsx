/**
 * A run set's price (Run from here, Run up to here, Render final, a macro
 * group) follows the stored pictures' sizes it reads: it is read again when a
 * size is answered and when one is no longer trusted, and the price of the id
 * it then names is fetched (decided 2026-12-29).
 */
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { QueryClientProvider } from "@tanstack/react-query"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

const TWO_K = "ideogram-4-6-dev-i2i:2K"
const FOUR_K = "ideogram-4-6-dev-i2i:4K"
const h = vi.hoisted(() => ({ prices: {} as Record<string, number>, fetched: [] as string[][] }))
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }) }))
vi.mock("@/hooks/use-model-credit-cost", () => ({
  isModelRefused: () => false,
  getCachedModelCredits: (id: string) => h.prices[id],
  prefetchModelCreditCosts: async (ids: string[]) => {
    h.fetched.push([...ids])
  },
}))
vi.mock("@/lib/edition", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  hasCredits: () => true,
}))

import { queryClient } from "@/lib/query-client"
import { useRunSetPrice } from "../use-run-from-here-credits"
import { REWRITABLE_SIZE_KEPT_MS, forgetStoredImageSizes, noteStoredImages, setStoredImageSizeFetcher } from "@/lib/stored-image-sizes"

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>

// A picture another job made: its address can be written again, so its size is trusted for a while only.
const MADE = "https://cdn.example.com/images/job-1.png"
const NODES = [
  { id: "up", type: "upload-image", position: { x: 0, y: 0 }, data: { label: "Photo", url: MADE, r2Url: MADE, generatedResults: [{ url: MADE, jobId: "upload-1" }], activeResultIndex: 0 } },
  { id: "gen", type: "generate-image", position: { x: 0, y: 0 }, data: { label: "Edit", provider: "ideogram-4-6-dev", prompt: "the same poster in snow", resolution: "2K" } },
] as unknown as WorkflowNode[]
const EDGES = [{ id: "e", source: "up", target: "gen", sourceHandle: "image", targetHandle: "references" }] as unknown as WorkflowEdge[]
const EXECUTABLE = [NODES[1]!]

let asked: string[][]
let size: { width: number; height: number } | undefined
beforeEach(() => {
  vi.useFakeTimers()
  queryClient.clear()
  forgetStoredImageSizes()
  h.prices = { [TWO_K]: 15, [FOUR_K]: 28 }
  h.fetched = []
  asked = []
  size = undefined
  setStoredImageSizeFetcher(async (urls) => {
    asked.push([...urls])
    return urls.map((url) => (size ? { url, ...size } : { url }))
  })
})
afterEach(() => {
  setStoredImageSizeFetcher(null)
  queryClient.clear()
  vi.useRealTimers()
})

describe("a run set priced by a stored picture's size", () => {
  it("shows the larger price once the size it read is no longer trusted, and the file's own again when the server answers", async () => {
    noteStoredImages({ url: MADE, width: 1024, height: 768 })
    const { result } = renderHook(() => useRunSetPrice(EXECUTABLE, NODES, EDGES), { wrapper })
    const small = result.current.credits
    expect(small).toBeGreaterThan(0)

    // The canvas sits idle past the size's time: the figure is read again and no longer names the small size.
    size = { width: 1024, height: 768 }
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    setStoredImageSizeFetcher(async (urls) => {
      asked.push([...urls])
      await held
      return urls.map((url) => ({ url, ...size! }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(REWRITABLE_SIZE_KEPT_MS + 100)
    })
    expect(asked).toEqual([[MADE]])
    const large = result.current.credits
    expect(large).toBeGreaterThan(small)
    expect(result.current.hold).toBeGreaterThanOrEqual(large)

    // The server reads the file again: the figure is the file's own once more.
    await act(async () => {
      release()
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(result.current.credits).toBe(small)
  })

  it("a size answered later lowers the figure, and the price of the id it then names is fetched", async () => {
    size = { width: 1024, height: 768 }
    // Only the larger size's price is in yet.
    h.prices = { [FOUR_K]: 28 }
    const { result } = renderHook(() => useRunSetPrice(EXECUTABLE, NODES, EDGES), { wrapper })
    const large = result.current.credits
    expect(h.fetched.flat()).not.toContain(TWO_K)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(asked).toEqual([[MADE]])
    // The smaller id is now the run's: its price is asked for.
    expect(h.fetched.flat()).toContain(TWO_K)
    h.prices = { [TWO_K]: 15, [FOUR_K]: 28 }
    noteStoredImages({ url: "https://cdn.example.com/images/other.png", width: 8, height: 8 })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(result.current.credits).toBeLessThan(large)
  })
})
