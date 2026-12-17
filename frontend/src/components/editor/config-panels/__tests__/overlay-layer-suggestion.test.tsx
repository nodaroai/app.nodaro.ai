/**
 * The full overlay editor shows one layer at a time and holds each layer's
 * placement suggestion itself, by layer: a run started on layer 1 keeps its
 * button busy across a switch (no second paid run), and the note a deployment
 * wallet's decline leaves stays under layer 1 — never under layer 2.
 */
import { describe, it, expect, vi } from "vitest"
import { useState } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/hooks/run-in-flight", () => ({ withRunInFlight: (_id: string, run: () => Promise<void>) => run() }))
const suggestCalls: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = []
vi.mock("@/lib/api", () => ({
  suggestOverlayPlacement: () => new Promise((resolve, reject) => suggestCalls.push({ resolve, reject })),
}))

import { OverlayLayerEditor, type LayerSuggestion } from "../image-overlay-layer-editor"
import { DEFAULT_OVERLAY_LAYER } from "@/types/nodes"
import { tx } from "@/lib/i18n"

function FullEditor() {
  const [selected, setSelected] = useState(0)
  const [suggestions, setSuggestions] = useState<Readonly<Record<number, LayerSuggestion>>>({})
  return (
    <>
      <button type="button" onClick={() => setSelected((s) => (s === 0 ? 1 : 0))}>switch layer</button>
      <OverlayLayerEditor
        index={selected}
        layer={DEFAULT_OVERLAY_LAYER}
        connected
        base={undefined}
        onChange={vi.fn()}
        nodeId="n1"
        baseUrl="https://cdn.example.test/base.png"
        suggestion={suggestions[selected]}
        onSuggestion={(at, next) => setSuggestions((prev) => ({ ...prev, [at]: next }))}
      />
    </>
  )
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`)
const suggestButton = () => screen.getByRole("button", { name: new RegExp(`${literal(tx("overlayAi.suggestPlacement"))}|${literal(tx("overlayAi.suggesting"))}`) })
const switchLayer = () => fireEvent.click(screen.getByRole("button", { name: "switch layer" }))

describe("a layer's placement suggestion in the full editor", () => {
  it("keeps the run busy and its decline's note on the layer that started it, across a switch", async () => {
    render(<FullEditor />)
    fireEvent.click(suggestButton())
    expect(suggestButton()).toBeDisabled()

    switchLayer()
    expect(suggestButton()).toBeEnabled()
    switchLayer()
    // Still the first run's: no second paid run can start on this layer.
    expect(suggestButton()).toBeDisabled()

    // The decline lands after a switch to layer 2: its note is layer 1's alone.
    switchLayer()
    await act(async () => {
      suggestCalls[0]!.reject(Object.assign(new Error("The shared wallet could not authorize this generation."), {
        code: "external_wallet_denied",
        walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" },
      }))
      await Promise.resolve()
    })
    expect(screen.queryByTestId("wallet-refusal-note")).toBeNull()
    switchLayer()
    expect(screen.getByTestId("wallet-refusal-note")).toHaveTextContent(tx("apiErr.reason.walletDailyCap"))
    expect(suggestButton()).toBeEnabled()
  })
})
