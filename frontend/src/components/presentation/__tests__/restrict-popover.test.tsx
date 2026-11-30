/**
 * The Restrict popover is drawn only for a field with options. A field's
 * options can arrive (or go) while the popover is mounted; its hooks used to
 * sit after that check, so React threw (#310) when they did.
 */
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ExposableField } from "@nodaro/shared/types"
import { RestrictPopover } from "../restrict-popover"

const field = (options?: ExposableField["options"]): ExposableField => ({ key: "model", label: "Model", type: "select", options })
const OPTIONS = [{ value: "a", label: "A" }, { value: "b", label: "B" }]

describe("RestrictPopover — options arriving and leaving while mounted", () => {
  it("draws once the field has options and nothing once it has none, without throwing", () => {
    const onUpdate = vi.fn()
    const { container, rerender } = render(<RestrictPopover field={field()} allowedValues={undefined} onUpdate={onUpdate} />)
    expect(container.innerHTML).toBe("")

    expect(() => rerender(<RestrictPopover field={field(OPTIONS)} allowedValues={undefined} onUpdate={onUpdate} />)).not.toThrow()
    expect(screen.getByRole("button", { name: "Restrict (all)" })).toBeInTheDocument()

    expect(() => rerender(<RestrictPopover field={field([])} allowedValues={undefined} onUpdate={onUpdate} />)).not.toThrow()
    expect(container.innerHTML).toBe("")

    expect(() => rerender(<RestrictPopover field={field(OPTIONS)} allowedValues={["a"]} onUpdate={onUpdate} />)).not.toThrow()
    expect(screen.getByRole("button", { name: "Restrict (1/2)" })).toBeInTheDocument()
    expect(onUpdate).not.toHaveBeenCalled()
  })
})
