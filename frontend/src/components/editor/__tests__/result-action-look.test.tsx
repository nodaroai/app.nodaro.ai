/**
 * Save to Library, in the settings panel, is the reference for how an action
 * on a result looks. Its button wears the shared look (result-action-look.ts),
 * so another action that wears it reads as the same kind of button, and a
 * restyle moves them together.
 */
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "user-1" }, isAdmin: false }) }))
vi.mock("@/lib/api", () => ({ saveGeneratedToLibrary: vi.fn() }))
vi.mock("@/lib/edition", () => ({ isCloud: () => false }))

import { SaveToLibraryButton } from "../save-to-library-button"
import { RESULT_ACTION_IDLE, RESULT_ACTION_SHAPE } from "../result-action-look"
import { translate } from "@/lib/i18n"

describe("the look of an action on a result", () => {
  it("is the one Save to Library's labelled button wears", () => {
    render(<SaveToLibraryButton url="https://cdn.example.com/a.mp3" type="audio" compact={false} />)
    const classes = screen.getByRole("button", { name: translate("en", "cfgshared.saveLibTitle") }).className.split(/\s+/)
    for (const cls of [...RESULT_ACTION_SHAPE.split(" "), ...RESULT_ACTION_IDLE.split(" ")]) expect(classes).toContain(cls)
  })

  it("reads as a button: it has a ground of its own, never the muted text of a label", () => {
    expect(RESULT_ACTION_IDLE.split(" ").some((cls) => cls.startsWith("bg-"))).toBe(true)
    expect(`${RESULT_ACTION_SHAPE} ${RESULT_ACTION_IDLE}`.split(" ")).not.toContain("text-muted-foreground")
  })
})
