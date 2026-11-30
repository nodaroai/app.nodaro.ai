/**
 * MAGI-2's levers (`Magi2Fields`): the aspect ratio, the sound switch and the
 * notes — and NO seed (decided 2026-11-30: the model is offered without one,
 * its catalog entry says `noSeed`, and a seed a request still carries is
 * ignored by the server).
 */
import { describe, it, expect, vi } from "vitest"
import { render } from "@testing-library/react"
import { modelTakesSeed } from "@nodaro/shared/model-catalog"
import { en } from "@/lib/i18n/en"
import { Magi2Fields } from "../magi-2-fields"

function mount() {
  return render(
    <Magi2Fields
      provider="magi-2"
      data={{}}
      onUpdate={vi.fn()}
      showAspectRatio
      showReferenceLimits={false}
      idPrefix="t"
      sources={[]}
      fieldMappings={{}}
      onMapField={vi.fn()}
    />,
  )
}

describe("Magi2Fields", () => {
  it("shows no seed: the model takes none", () => {
    expect(modelTakesSeed("magi-2")).toBe(false)
    const { container, queryByText } = mount()
    expect(queryByText(en["field.seedOptional"])).toBeNull()
    expect(queryByText(en["vidcfg.sameSeedSimilar"])).toBeNull()
    expect(container.querySelector('input[type="number"]')).toBeNull()
  })

  it("keeps the sound switch, on by default", () => {
    const { container } = mount()
    const sound = container.querySelector<HTMLInputElement>("#t-magi2Audio")
    expect(sound?.checked).toBe(true)
  })
})
