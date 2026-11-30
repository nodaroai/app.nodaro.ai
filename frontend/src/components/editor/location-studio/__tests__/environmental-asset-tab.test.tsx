import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

// Hoisted API + sonner mocks.
vi.mock("@/lib/api", () => ({
  generateLocationAsset: vi.fn(),
  removeLocationAsset: vi.fn().mockResolvedValue(undefined),
  getJobStatusBatch: vi.fn().mockResolvedValue({ jobs: [] }),
}))

const toastError = vi.fn()
const toastSuccess = vi.fn()
const toastInfo = vi.fn()
vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => toastError(...args),
    success: (...args: unknown[]) => toastSuccess(...args),
    info: (...args: unknown[]) => toastInfo(...args),
  },
}))

import { EnvironmentalAssetTab } from "../environmental-asset-tab"
import { generateLocationAsset } from "@/lib/api"
import type { LocationStudioState } from "../use-location-studio"
import type { LocationNodeData, LocationAssetItem } from "@/types/nodes"

function makeStagedData(overrides: Partial<LocationNodeData> = {}): LocationNodeData {
  return {
    label: "Location",
    locationDbId: "loc-uuid-1",
    locationName: "Cafe Roma",
    description: "Cozy interior",
    category: "indoor",
    style: "realistic",
    sourceImageUrl: "https://example.com/main.png",
    projectId: "proj-1",
    createdAt: "",
    executionStatus: "idle",
    generatedResults: [],
    activeResultIndex: 0,
    fieldMappings: {},
    timeOfDay: [],
    weather: [],
    angles: [],
    lighting: [],
    lightingStatus: "idle",
    seasons: [],
    seasonsStatus: "idle",
    atmosphereMotions: [],
    atmosphereStatus: "idle",
    referencePhotos: [],
    canonicalDescription: "",
    styleLock: false,
    timeOfDayStatus: "idle",
    weatherStatus: "idle",
    anglesStatus: "idle",
    customVariations: [],
    ...overrides,
  } as unknown as LocationNodeData
}

function makeStudio(overrides: Partial<LocationStudioState> = {}): LocationStudioState {
  return {
    stagedData: makeStagedData(),
    isDirty: false,
    isSaving: false,
    isApprovingMainImage: false,
    setIsApprovingMainImage: vi.fn(),
    patch: vi.fn(),
    saveStaged: vi.fn().mockResolvedValue("loc-uuid-1"),
    ensureSavedBeforeGen: vi.fn().mockResolvedValue("loc-uuid-1"),
    approveMainImage: vi.fn().mockResolvedValue({
      sourceImageUrl: "https://example.com/approved.png",
      canonicalDescription: "",
    }),
    ...overrides,
  }
}

const LIGHTING_PRESETS = ["neon", "candlelit", "cinematic"] as const

function renderTab(studio: LocationStudioState, presets: readonly string[] = LIGHTING_PRESETS) {
  return render(
    <EnvironmentalAssetTab
      studio={studio}
      bucketName="lighting"
      presets={presets}
      iconLabel="Lighting"
    />,
  )
}

describe("EnvironmentalAssetTab", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    toastError.mockClear()
    toastSuccess.mockClear()
    toastInfo.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("renders preset chips for the configured bucket", () => {
    renderTab(makeStudio())
    expect(screen.getByRole("button", { name: "neon" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "candlelit" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "cinematic" })).toBeInTheDocument()
  })

  it("clicking a preset chip fires generateLocationAsset with attach metadata", async () => {
    vi.mocked(generateLocationAsset).mockResolvedValueOnce({ jobId: "job-neon" })
    const studio = makeStudio()
    renderTab(studio)
    await userEvent.click(screen.getByRole("button", { name: "neon" }))
    expect(studio.ensureSavedBeforeGen).toHaveBeenCalledTimes(1)
    expect(generateLocationAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        assetType: "lighting",
        variant: "neon",
        name: "Cafe Roma",
        category: "indoor",
        style: "realistic",
        // styleLock: false (default) → sourceImageUrl is omitted so the worker
        // falls back to text-only generation.
        sourceImageUrl: undefined,
        attachToLocationId: "loc-uuid-1",
        attachToColumn: "lighting",
        attachName: "neon",
      }),
    )
  })

  it("passes sourceImageUrl only when styleLock is true", async () => {
    vi.mocked(generateLocationAsset).mockResolvedValueOnce({ jobId: "job-neon" })
    const studio = makeStudio({
      stagedData: makeStagedData({ styleLock: true }),
    })
    renderTab(studio)
    await userEvent.click(screen.getByRole("button", { name: "neon" }))
    expect(generateLocationAsset).toHaveBeenCalledWith(
      expect.objectContaining({ sourceImageUrl: "https://example.com/main.png" }),
    )
  })

  it("disabled when isApprovingMainImage is true", () => {
    renderTab(makeStudio({ isApprovingMainImage: true }))
    expect(screen.getByRole("button", { name: "neon" })).toBeDisabled()
    expect(screen.getByRole("button", { name: /generate all/i })).toBeDisabled()
    expect(screen.getByPlaceholderText(/custom prompt/i)).toBeDisabled()
  })

  it("Generate All queues only the missing presets", async () => {
    vi.mocked(generateLocationAsset).mockResolvedValue({ jobId: "job-x" })
    const existingItems: LocationAssetItem[] = [
      { name: "neon", url: "https://example.com/neon.png" },
      { name: "candlelit", url: "https://example.com/candle.png" },
    ]
    const studio = makeStudio({
      stagedData: makeStagedData({ lighting: existingItems }),
    })
    renderTab(studio)
    await userEvent.click(screen.getByRole("button", { name: /generate all/i }))
    // Only "cinematic" is missing → exactly 1 call fired
    expect(generateLocationAsset).toHaveBeenCalledTimes(1)
    expect(generateLocationAsset).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "cinematic" }),
    )
    // <4 missing → no window.confirm prompt
    expect(toastInfo).not.toHaveBeenCalled()
  })

  it("Generate All toasts info when nothing is missing", async () => {
    const existingItems: LocationAssetItem[] = [
      { name: "neon", url: "u1" },
      { name: "candlelit", url: "u2" },
      { name: "cinematic", url: "u3" },
    ]
    const studio = makeStudio({
      stagedData: makeStagedData({ lighting: existingItems }),
    })
    renderTab(studio)
    await userEvent.click(screen.getByRole("button", { name: /generate all/i }))
    expect(generateLocationAsset).not.toHaveBeenCalled()
    expect(toastInfo).toHaveBeenCalledWith("All presets already generated")
  })

  it("Generate All asks for confirmation when 4+ presets are missing", async () => {
    vi.mocked(generateLocationAsset).mockResolvedValue({ jobId: "job-x" })
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true)
    const fivePresets = ["a", "b", "c", "d", "e"] as const
    renderTab(makeStudio(), fivePresets)
    await userEvent.click(screen.getByRole("button", { name: /generate all/i }))
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(confirmSpy.mock.calls[0][0]).toMatch(/5/)
    expect(generateLocationAsset).toHaveBeenCalledTimes(5)
  })

  it("Generate All respects confirmation cancel", async () => {
    vi.mocked(generateLocationAsset).mockResolvedValue({ jobId: "job-x" })
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false)
    const fivePresets = ["a", "b", "c", "d", "e"] as const
    renderTab(makeStudio(), fivePresets)
    await userEvent.click(screen.getByRole("button", { name: /generate all/i }))
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(generateLocationAsset).not.toHaveBeenCalled()
  })

  it("custom prompt fires generateLocationAsset with assetType: 'custom' + userPrompt + attachToColumn", async () => {
    vi.mocked(generateLocationAsset).mockResolvedValueOnce({ jobId: "job-custom" })
    const studio = makeStudio()
    renderTab(studio)
    const input = screen.getByPlaceholderText(/custom prompt/i)
    await userEvent.type(input, "warehouse with disco ball")
    await userEvent.click(screen.getByRole("button", { name: /^generate$/i }))
    expect(generateLocationAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        assetType: "custom",
        variant: "warehouse with disco ball",
        userPrompt: "warehouse with disco ball",
        attachToLocationId: "loc-uuid-1",
        attachToColumn: "lighting",
        attachName: "warehouse with disco ball",
      }),
    )
  })

  it("custom prompt rejects empty input", async () => {
    const studio = makeStudio()
    renderTab(studio)
    const button = screen.getByRole("button", { name: /^generate$/i })
    expect(button).toBeDisabled()
    await userEvent.click(button)
    expect(generateLocationAsset).not.toHaveBeenCalled()
  })

  it("custom prompt rejects > 2000 chars", async () => {
    const studio = makeStudio()
    renderTab(studio)
    const input = screen.getByPlaceholderText(/custom prompt/i)
    // userEvent.type is slow on huge strings; populate via fireEvent.change
    fireEvent.change(input, { target: { value: "a".repeat(2001) } })
    await userEvent.click(screen.getByRole("button", { name: /^generate$/i }))
    expect(toastError).toHaveBeenCalledWith("Custom prompt is too long (max 2000 chars)")
    expect(generateLocationAsset).not.toHaveBeenCalled()
  })

  it("asset cards render existing items from the bucket array", () => {
    const existingItems: LocationAssetItem[] = [
      { name: "neon", url: "https://example.com/neon.png" },
      { name: "candlelit", url: "https://example.com/candle.png" },
    ]
    const studio = makeStudio({
      stagedData: makeStagedData({ lighting: existingItems }),
    })
    renderTab(studio)
    expect(screen.getByAltText("neon")).toBeInTheDocument()
    expect(screen.getByAltText("candlelit")).toBeInTheDocument()
  })

  it("clicking ✕ on a card patches the staged bucket minus that item", async () => {
    const existingItems: LocationAssetItem[] = [
      { name: "neon", url: "https://example.com/neon.png" },
      { name: "candlelit", url: "https://example.com/candle.png" },
    ]
    const studio = makeStudio({
      stagedData: makeStagedData({ lighting: existingItems }),
    })
    renderTab(studio)
    const removeButtons = screen.getAllByRole("button", { name: /remove/i })
    expect(removeButtons.length).toBe(2)
    await userEvent.click(removeButtons[0])
    expect(studio.patch).toHaveBeenCalledWith({
      lighting: [{ name: "candlelit", url: "https://example.com/candle.png" }],
    })
  })

  it("auto-saves before gen when locationDbId is empty (ensureSavedBeforeGen returns fresh id)", async () => {
    const ensureSavedBeforeGen = vi.fn().mockResolvedValue("fresh-uuid")
    vi.mocked(generateLocationAsset).mockResolvedValueOnce({ jobId: "job-1" })
    const studio = makeStudio({
      ensureSavedBeforeGen,
      stagedData: makeStagedData({ locationDbId: "" }),
    })
    renderTab(studio)
    await userEvent.click(screen.getByRole("button", { name: "neon" }))
    expect(ensureSavedBeforeGen).toHaveBeenCalledTimes(1)
    // ensureSavedBeforeGen resolves BEFORE generateLocationAsset is invoked,
    // and its returned id is forwarded as attachToLocationId.
    expect(generateLocationAsset).toHaveBeenCalledWith(
      expect.objectContaining({ attachToLocationId: "fresh-uuid" }),
    )
    // Ordering: ensureSavedBeforeGen must be called first.
    const ensureOrder = ensureSavedBeforeGen.mock.invocationCallOrder[0]
    const genOrder = vi.mocked(generateLocationAsset).mock.invocationCallOrder[0]
    expect(ensureOrder).toBeLessThan(genOrder)
  })

  it("shows empty-state copy when no items and no in-flight jobs", () => {
    renderTab(makeStudio())
    expect(screen.getByText(/no lighting variants yet/i)).toBeInTheDocument()
  })

  it("custom prompt clears after successful submit", async () => {
    vi.mocked(generateLocationAsset).mockResolvedValueOnce({ jobId: "job-custom" })
    renderTab(makeStudio())
    const input = screen.getByPlaceholderText(/custom prompt/i) as HTMLInputElement
    await userEvent.type(input, "moody back-alley")
    await userEvent.click(screen.getByRole("button", { name: /^generate$/i }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(input.value).toBe("")
  })
})

// Phase 2 #11 — Search/filter inside Location Studio asset grids.
// The shared workhorse should expose a search input ONLY when the combined
// count (items + tracked + presets) exceeds ~10. Below that threshold the
// chrome stays hidden so small grids aren't cluttered.
describe("EnvironmentalAssetTab — search/filter", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    toastError.mockClear()
    toastSuccess.mockClear()
    toastInfo.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Build a 12-element preset list so totalCount > 10 trips the search gate
  // even with zero items + zero in-flight jobs. The literal preset strings
  // double as the case-insensitive search corpus.
  const LARGE_PRESETS = [
    "neon",
    "candlelit",
    "cinematic",
    "moonlit",
    "sunset",
    "noon",
    "blue-hour",
    "golden-hour",
    "tungsten",
    "fluorescent",
    "rim-light",
    "soft-fill",
  ] as const

  it("hides the search input when total count <= 10", () => {
    // 3 presets + 0 items + 0 tracked = 3 → search hidden.
    renderTab(makeStudio())
    expect(screen.queryByPlaceholderText(/search lighting/i)).not.toBeInTheDocument()
  })

  it("shows the search input when total count > 10", () => {
    renderTab(makeStudio(), LARGE_PRESETS)
    expect(screen.getByPlaceholderText(/search lighting/i)).toBeInTheDocument()
  })

  it("typing in search filters items by name (case-insensitive substring)", async () => {
    const existingItems: LocationAssetItem[] = [
      { name: "Neon Sunset", url: "https://example.com/a.png" },
      { name: "Candlelit Diner", url: "https://example.com/b.png" },
      { name: "Cinematic Rim", url: "https://example.com/c.png" },
    ]
    renderTab(
      makeStudio({
        stagedData: makeStagedData({ lighting: existingItems }),
      }),
      LARGE_PRESETS,
    )

    // Before typing, all three asset cards visible.
    expect(screen.getByAltText("Neon Sunset")).toBeInTheDocument()
    expect(screen.getByAltText("Candlelit Diner")).toBeInTheDocument()
    expect(screen.getByAltText("Cinematic Rim")).toBeInTheDocument()

    // Type "neon" (lowercase) — only "Neon Sunset" should remain. Match is
    // case-insensitive substring against `item.name`.
    const search = screen.getByPlaceholderText(/search lighting/i)
    await userEvent.type(search, "neon")
    expect(screen.getByAltText("Neon Sunset")).toBeInTheDocument()
    expect(screen.queryByAltText("Candlelit Diner")).not.toBeInTheDocument()
    expect(screen.queryByAltText("Cinematic Rim")).not.toBeInTheDocument()
  })

  it("typing in search filters preset chips by literal AND localized label", async () => {
    renderTab(makeStudio(), LARGE_PRESETS)
    const search = screen.getByPlaceholderText(/search lighting/i)

    // Sanity: all 12 preset chips render before search.
    for (const p of LARGE_PRESETS) {
      expect(screen.getByRole("button", { name: p })).toBeInTheDocument()
    }

    await userEvent.type(search, "hour")
    // Only "blue-hour" and "golden-hour" contain "hour".
    expect(screen.getByRole("button", { name: "blue-hour" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "golden-hour" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "neon" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "tungsten" })).not.toBeInTheDocument()
  })

  it("renders zero-results message with a Clear button when query matches nothing", async () => {
    renderTab(makeStudio(), LARGE_PRESETS)
    const search = screen.getByPlaceholderText(/search lighting/i)
    await userEvent.type(search, "xyznomatch")

    // Zero-results banner replaces the empty-state copy.
    expect(screen.getByText(/no matches for "xyznomatch"/i)).toBeInTheDocument()
    // Old empty-state copy must NOT render — search is active.
    expect(screen.queryByText(/no lighting variants yet/i)).not.toBeInTheDocument()
    // No preset chips should be visible.
    expect(screen.queryByRole("button", { name: "neon" })).not.toBeInTheDocument()
    // Zero-results region has its own Clear button.
    const clearButtons = screen.getAllByRole("button", { name: /clear/i })
    expect(clearButtons.length).toBeGreaterThanOrEqual(1)
  })

  it("Clear button resets the search query and restores all chips/items", async () => {
    renderTab(makeStudio(), LARGE_PRESETS)
    const search = screen.getByPlaceholderText(/search lighting/i) as HTMLInputElement
    await userEvent.type(search, "neon")

    // After typing, "tungsten" is filtered out.
    expect(screen.queryByRole("button", { name: "tungsten" })).not.toBeInTheDocument()

    // The header-row Clear button is the first one (next to the input).
    // We grab any Clear button and click it.
    const clearButton = screen.getAllByRole("button", { name: /^clear$/i })[0]
    await userEvent.click(clearButton)
    expect(search.value).toBe("")
    // All 12 preset chips restored.
    for (const p of LARGE_PRESETS) {
      expect(screen.getByRole("button", { name: p })).toBeInTheDocument()
    }
  })
})

// Locale smoke test — separate suite so we can swap the useLocalizedCatalog
// mock without polluting the default-locale suite above. We import the
// component lazily after registering the mock to ensure the patched hook is
// the one the module captures.
describe("EnvironmentalAssetTab (i18n)", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.doUnmock("@/hooks/use-localized-entry")
    vi.restoreAllMocks()
  })

  it("renders localized preset chip labels from the canonical lighting catalog", async () => {
    // Mock the hook to return a French-style translation map for the lighting
    // bucket. Catalog entry ids come from the LOCATION_PRESET_TO_CATALOG
    // adapter: neon → neon-night, candlelit → candlelight, cinematic →
    // three-point. The English preset strings remain the load-bearing values
    // forwarded to generateLocationAsset (`variant` + `attachName`).
    const TRANSLATIONS: Record<string, string> = {
      "neon-night": "Néon",
      "candlelight": "Bougies",
      "three-point": "Cinématique",
    }
    vi.doMock("@/hooks/use-localized-entry", () => ({
      useLocalizedCatalog: () => ({
        locale: "fr",
        resolveLabel: (id: string, englishLabel: string) =>
          TRANSLATIONS[id] ?? englishLabel,
        resolveDescription: (_id: string, englishDescription: string) =>
          englishDescription,
        matches: () => true,
      }),
    }))

    const { EnvironmentalAssetTab: LocalizedTab } = await import(
      "../environmental-asset-tab"
    )
    const { generateLocationAsset: localizedApi } = await import("@/lib/api")
    const studio = makeStudio()
    render(
      <LocalizedTab
        studio={studio}
        bucketName="lighting"
        presets={["neon", "candlelit", "cinematic"]}
        iconLabel="Lighting"
      />,
    )

    // Localized labels are rendered.
    expect(screen.getByRole("button", { name: "Néon" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Bougies" })).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Cinématique" }),
    ).toBeInTheDocument()
    // Plain English chip names should NOT appear.
    expect(screen.queryByRole("button", { name: "neon" })).not.toBeInTheDocument()

    // Click the localized chip — the variant + attachName sent to backend
    // MUST still be the canonical English preset string, since that's what
    // backend VARIANTS validates and what gets stored in `attach_name`.
    vi.mocked(localizedApi).mockResolvedValueOnce({ jobId: "job-localized" })
    await userEvent.click(screen.getByRole("button", { name: "Néon" }))
    expect(localizedApi).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "neon",
        attachName: "neon",
        assetType: "lighting",
      }),
    )
  })

  it("falls back to English preset string when no translation exists", async () => {
    // Translation map covers only one key; the other two should fall back.
    vi.doMock("@/hooks/use-localized-entry", () => ({
      useLocalizedCatalog: () => ({
        locale: "fr",
        resolveLabel: (id: string, englishLabel: string) =>
          id === "neon-night" ? "Néon" : englishLabel,
        resolveDescription: (_id: string, englishDescription: string) =>
          englishDescription,
        matches: () => true,
      }),
    }))

    const { EnvironmentalAssetTab: LocalizedTab } = await import(
      "../environmental-asset-tab"
    )
    render(
      <LocalizedTab
        studio={makeStudio()}
        bucketName="lighting"
        presets={["neon", "candlelit", "cinematic"]}
        iconLabel="Lighting"
      />,
    )

    expect(screen.getByRole("button", { name: "Néon" })).toBeInTheDocument()
    // Fallback: English preset strings still render for unmapped keys.
    expect(
      screen.getByRole("button", { name: "candlelit" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "cinematic" }),
    ).toBeInTheDocument()
  })
})

// Phase 2 #10 — Bulk asset operations. Selecting one card shows the bulk
// action bar; deleting fires `studio.patch({ <bucket>: <remaining> })` with
// the selected items removed.
describe("EnvironmentalAssetTab — bulk select & delete", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function makeWithItems() {
    const existingItems: LocationAssetItem[] = [
      { name: "neon", url: "https://example.com/neon.png" },
      { name: "candlelit", url: "https://example.com/candlelit.png" },
      { name: "cinematic", url: "https://example.com/cinematic.png" },
    ]
    return makeStudio({
      stagedData: makeStagedData({ lighting: existingItems }),
    })
  }

  it("does NOT show the bulk action bar by default", () => {
    renderTab(makeWithItems())
    expect(screen.queryByRole("toolbar", { name: /bulk actions/i })).toBeNull()
  })

  it("shows the bulk action bar when at least one card is selected", async () => {
    renderTab(makeWithItems())
    await userEvent.click(screen.getByLabelText("Select neon"))
    expect(screen.getByRole("toolbar", { name: /bulk actions/i })).toBeInTheDocument()
    expect(screen.getByText("1 selected")).toBeInTheDocument()
  })

  it("Delete N removes the selected items via studio.patch", async () => {
    const studio = makeWithItems()
    renderTab(studio)
    await userEvent.click(screen.getByLabelText("Select neon"))
    await userEvent.click(screen.getByLabelText("Select cinematic"))
    await userEvent.click(screen.getByRole("button", { name: "Delete 2" }))
    expect(studio.patch).toHaveBeenCalledWith({
      lighting: [{ name: "candlelit", url: "https://example.com/candlelit.png" }],
    })
  })

  it("Cancel clears the selection without mutating items", async () => {
    const studio = makeWithItems()
    renderTab(studio)
    await userEvent.click(screen.getByLabelText("Select neon"))
    await userEvent.click(screen.getByRole("button", { name: /cancel/i }))
    expect(screen.queryByRole("toolbar", { name: /bulk actions/i })).toBeNull()
    expect(studio.patch).not.toHaveBeenCalled()
  })

  it("each card's keyboard control previews it, then in selection mode toggles it and says whether it is picked", async () => {
    renderTab(makeWithItems())
    // Outside selection mode: a plain Preview button per card, no pressed state.
    const previews = screen.getAllByRole("button", { name: "Preview" })
    expect(previews).toHaveLength(3)
    for (const p of previews) expect(p).not.toHaveAttribute("aria-pressed")

    await userEvent.click(screen.getByLabelText("Select neon"))
    const toggles = screen.getAllByRole("button", { name: "Select" })
    expect(toggles.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"])

    toggles[2]!.focus()
    await userEvent.keyboard("{Enter}")
    expect(screen.getByText("2 selected")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Select" }).map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "true"])
    expect(screen.getByLabelText("Select cinematic")).toBeChecked()
  })
})

describe("EnvironmentalAssetTab — staged data arriving and leaving while mounted", () => {
  // `stagedData` starts null and is filled by an effect, so the tab is first
  // drawn without it. Its hooks used to sit after the null check: React threw
  // (#310) the moment the data arrived.
  const tab = (studio: LocationStudioState) => (
    <EnvironmentalAssetTab studio={studio} bucketName="lighting" presets={LIGHTING_PRESETS} iconLabel="Lighting" />
  )

  it("draws the tab once the data arrives and nothing once it goes, without throwing", () => {
    const { container, rerender } = render(tab(makeStudio({ stagedData: null })))
    expect(container.innerHTML).toBe("")

    expect(() => rerender(tab(makeStudio()))).not.toThrow()
    expect(screen.getByRole("button", { name: "neon" })).toBeInTheDocument()

    expect(() => rerender(tab(makeStudio({ stagedData: null })))).not.toThrow()
    expect(container.innerHTML).toBe("")

    expect(() => rerender(tab(makeStudio()))).not.toThrow()
    expect(screen.getByRole("button", { name: "neon" })).toBeInTheDocument()
  })
})
