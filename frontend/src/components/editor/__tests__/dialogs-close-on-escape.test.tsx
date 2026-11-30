import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import { DefineCharacterModal } from "../define-character-modal"
import { ImportCharacterModal } from "../import-character-modal"
import { SaveToLibraryButton } from "../save-to-library-button"

vi.mock("@/hooks/queries/use-editor-queries", () => ({
  useImportableWorkflows: () => ({ data: [], isLoading: false, error: null }),
}))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "u1" }, isAdmin: true }) }))
vi.mock("@/lib/edition", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/edition")>()),
  isCloud: () => true,
}))

afterEach(cleanup)

/**
 * A dialog whose backdrop closes it on a click closes on Escape too (WCAG
 * 2.1.1): focus is inside it once it opens, and Escape there closes it without
 * reaching a parent's own Escape (the script preview listens on document).
 */
function pressEscape() {
  const outer = vi.fn()
  document.addEventListener("keydown", outer)
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
  document.removeEventListener("keydown", outer)
  return outer
}

describe("dialogs close on Escape", () => {
  it("Define character", () => {
    const onClose = vi.fn()
    render(<DefineCharacterModal isOpen onClose={onClose} onSave={vi.fn()} existingNames={[]} />)
    expect(screen.getByPlaceholderText("e.g. Maya the Bee")).toHaveFocus()
    const outer = pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
  })

  it("Import characters", () => {
    const onClose = vi.fn()
    render(<ImportCharacterModal isOpen onClose={onClose} onImport={vi.fn()} currentWorkflowId={null} existingNames={[]} />)
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus()
    const outer = pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
  })

  it("Save to library, for an admin choosing where it goes", () => {
    render(<SaveToLibraryButton url="https://cdn/x.png" type="image" />)
    fireEvent.click(screen.getByRole("button", { name: "Save to library" }))
    const close = screen.getByRole("button", { name: "Close" })
    expect(close).toHaveFocus()
    const outer = pressEscape()
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull()
    expect(outer).not.toHaveBeenCalled()
  })
})
