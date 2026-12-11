/**
 * A published app's model picker writes each model's description beside its
 * name. A deployment that hides its provider details shows it without the
 * provider that serves the model; shown, it reads as written.
 */
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import { ConfigFieldRenderer } from "../config-field-renderer"
import { standProviderDetailsHidden } from "@/test/provider-details-surface"

afterEach(() => {
  cleanup()
  standProviderDetailsHidden(false)
})

/** Generate Image's model field, on a model whose description names its provider; the picker's own button. */
function renderModelField(): HTMLElement {
  render(
    <ConfigFieldRenderer nodeType="generate-image" field="provider" value="flux-2-klein" nodeData={{ provider: "flux-2-klein" }} onChange={vi.fn()} />,
  )
  return screen.getByRole("combobox")
}

describe("published app — a model's description", () => {
  it("reads as written while the provider details are shown", () => {
    expect(renderModelField().textContent).toContain("BFL Flux 2 9B via Replicate — fast")
  })

  it("names no provider where the deployment hides them", () => {
    standProviderDetailsHidden(true)
    const picker = renderModelField()
    expect(picker.textContent).toContain("BFL Flux 2 9B — fast")
    expect(picker.textContent).not.toContain("Replicate")
  })
})
