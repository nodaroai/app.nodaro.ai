import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

// Keep the generate request pending so the optimistic card is observable
// before the request resolves (that's the whole point — instant feedback).
vi.mock("@/lib/api", () => ({
  generateCharacterAsset: vi.fn(() => new Promise(() => {})),
  modifyImage: vi.fn(() => new Promise(() => {})),
  llmSuggestDescription: vi.fn(),
}))
// Canvas/store helpers — not exercised here.
vi.mock("../inject-helpers", () => ({
  injectAssetAsCanvasNode: vi.fn(),
  setCharacterNodeDefaultAsset: vi.fn(),
}))
vi.mock("@/ee/hooks/use-model-credits", () => ({ useModelCredits: () => 0 }))
const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))

import { ImageAssetTab } from "../expressions-tab"
import { generateCharacterAsset } from "@/lib/api"
import { useCharacterStudioJobs } from "../use-character-studio-jobs"
import type { CharacterStudioState } from "../use-character-studio"

function makeState(overrides: Partial<{ expressions: { name: string; url: string }[] }> = {}): CharacterStudioState {
  return {
    nodeId: "node-1",
    staged: {
      characterName: "Hero",
      description: "a hero",
      gender: "female",
      style: "realistic",
      baseOutfit: "",
      sourceImageUrl: "https://example.com/portrait.png",
      expressions: overrides.expressions ?? [],
      poses: [],
      realLifeRefsByVariant: {},
      canonicalDescription: "",
      characterDbId: "char-1",
    },
    ensureSaved: vi.fn(async () => "char-1"),
    patch: vi.fn(),
    patchWith: vi.fn(),
  } as unknown as CharacterStudioState
}

function Harness({ state }: { state: CharacterStudioState }) {
  const jobs = useCharacterStudioJobs(
    () => {},
    () => {},
  )
  return (
    <ImageAssetTab
      state={state}
      jobs={jobs}
      assetType="expressions"
      arrayField="expressions"
      presets={["smile", "angry"]}
      title="Expressions"
      description="Emotion reference images"
    />
  )
}

describe("ImageAssetTab quick-preset feedback", () => {
  beforeEach(() => vi.clearAllMocks())

  it("shows an optimistic spinner card and disables the preset the instant it's clicked", async () => {
    render(<Harness state={makeState()} />)

    const smile = screen.getByRole("button", { name: "smile" })
    expect(smile).toBeEnabled()

    await userEvent.click(smile)

    // The card appears BEFORE the generate request resolves (it never does here).
    expect(screen.getByText("smile…")).toBeInTheDocument()
    // ...and the clicked preset is now disabled + flagged "creating".
    const smileAfter = screen.getByRole("button", { name: "smile" })
    expect(smileAfter).toBeDisabled()
    expect(smileAfter).toHaveAttribute("data-state", "creating")
    // The other preset stays clickable.
    expect(screen.getByRole("button", { name: "angry" })).toBeEnabled()
  })

  it("a generation a deployment's wallet declined: the toast keeps its message, and tells the wallet's reason and offer", async () => {
    const message = "The shared wallet could not authorize this generation."
    vi.mocked(generateCharacterAsset).mockRejectedValueOnce(
      Object.assign(new Error(message), { code: "external_wallet_denied", walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } }),
    )
    render(<Harness state={makeState()} />)
    await userEvent.click(screen.getByRole("button", { name: "smile" }))
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    const [title, options] = toastError.mock.calls[0] as [string, { description?: string; action?: { label: string } }]
    expect(title).toBe(message)
    expect(options.description).toBe("You've reached today's limit. Try again tomorrow.")
    expect(options.action?.label).toBe("Upgrade your plan")
  })

  it("any other failed generation toasts its message alone, as before", async () => {
    vi.mocked(generateCharacterAsset).mockRejectedValueOnce(new Error("Provider timed out"))
    render(<Harness state={makeState()} />)
    await userEvent.click(screen.getByRole("button", { name: "smile" }))
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(toastError.mock.calls[0]).toEqual(["Provider timed out"])
  })

  it("renders a preset whose asset already exists as created + disabled", () => {
    render(<Harness state={makeState({ expressions: [{ name: "smile", url: "https://example.com/s.png" }] })} />)
    const smile = screen.getByRole("button", { name: "smile" })
    expect(smile).toBeDisabled()
    expect(smile).toHaveAttribute("data-state", "created")
  })
})
