import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

// Radix Dialog needs these pointer + scroll shims in jsdom.
Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, writable: true, value: () => {} })
Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", { configurable: true, writable: true, value: () => {} })
Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { configurable: true, writable: true, value: () => false })
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value: () => {} })

// The library tab's infinite-scroll sentinel asks for an IntersectionObserver.
vi.stubGlobal(
  "IntersectionObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return []
    }
  },
)

const hooks = vi.hoisted(() => ({
  mutateAsync: vi.fn(async (_id: string) => undefined),
}))

const VOICES = [
  { id: "row-designed", name: "Narrator", elevenlabsVoiceId: "voice-designed", sampleAudioUrl: null, source: "design", createdAt: "2026-12-02T10:00:00Z" },
  { id: "row-cloned", name: "Old clone", elevenlabsVoiceId: "voice-cloned", sampleAudioUrl: null, source: "clone", createdAt: "2026-06-04T10:00:00Z" },
]

vi.mock("@/lib/api", () => ({
  getVoices: vi.fn(async () => ({ voices: [] })),
  searchVoiceLibrary: vi.fn(async () => ({ voices: [], hasMore: false })),
  getVoiceCloneList: vi.fn(),
  getAccountVoices: vi.fn(async () => ({ enabled: false, voices: [] })),
  deleteVoiceClone: vi.fn(),
}))

vi.mock("@/hooks/use-voice-clones", () => ({
  useVoiceClones: () => ({ data: VOICES, isLoading: false }),
  useDeleteVoiceClone: () => ({ mutateAsync: hooks.mutateAsync, isPending: false }),
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({
  getCachedCredits: () => 5,
  prefetchModelCredits: vi.fn(),
}))

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { BROWSE_DIALOG_Z, VoiceBrowser } from "../voice-browser"
import { translate } from "@/lib/i18n"

const en = (key: Parameters<typeof translate>[1], vars?: Record<string, string>) => translate("en", key, vars)

async function openMyVoices(onSelect = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(
    <QueryClientProvider client={qc}>
      <VoiceBrowser value="" onSelect={onSelect} showCustomVoices triggerAriaLabel="Open voice picker" />
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole("button", { name: "Open voice picker" }))
  fireEvent.click(await screen.findByText(en("cfgext.voiceTabMyVoices")))
  await screen.findByText("Narrator")
  return { onSelect }
}

/** The trash icon on the row of the voice with this name. */
function trashOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest("button")
  if (!row) throw new Error(`no row for ${name}`)
  return within(row).getByRole("button", { name: en("cfgext.voiceDeleteClone") })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("My Voices: a delete asks first", () => {
  it("the trash icon asks, naming the voice, and deletes nothing yet", async () => {
    const { onSelect } = await openMyVoices()
    fireEvent.click(trashOf("Narrator"))

    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent(en("cfgext.voiceDeleteTitle"))
    expect(dialog).toHaveTextContent(en("cfgext.voiceDeleteDesc", { name: "Narrator" }))
    expect(hooks.mutateAsync).not.toHaveBeenCalled()
    // The click on the icon is not a pick of the voice it sits on.
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("Cancel closes the question and deletes nothing", async () => {
    await openMyVoices()
    fireEvent.click(trashOf("Narrator"))
    fireEvent.click(await screen.findByRole("button", { name: en("common.cancel") }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(hooks.mutateAsync).not.toHaveBeenCalled()
    // The Browse Voices dialog stays open on the list.
    expect(screen.getByText("Old clone")).toBeInTheDocument()
  })

  it("Delete deletes the voice it named, and only that one", async () => {
    await openMyVoices()
    fireEvent.click(trashOf("Old clone"))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog).toHaveTextContent(en("cfgext.voiceDeleteDesc", { name: "Old clone" }))
    fireEvent.click(screen.getByRole("button", { name: en("common.delete") }))

    await waitFor(() => expect(hooks.mutateAsync).toHaveBeenCalledTimes(1))
    expect(hooks.mutateAsync).toHaveBeenCalledWith("row-cloned")
  })

  it("opens above the Browse Voices dialog it is asked from", async () => {
    await openMyVoices()
    fireEvent.click(trashOf("Narrator"))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.className.split(/\s+/)).toContain(BROWSE_DIALOG_Z)
  })
})
