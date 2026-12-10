import { describe, expect, it } from "vitest"
import { crewDrawn, crewDrawnHere } from "../crew-drawn"

/**
 * Whether the person sees the crew now, as the panel tells the server: its own
 * view while the frame is shown, else the editor's crew bar, which a phone's
 * editor does not draw.
 */
const STUDIO = ["presence", "presence-targets", "studio-layout"]

describe("whether the crew is drawn", () => {
  it("the panel's own view draws it while the frame is shown, whatever the editor", () => {
    expect(crewDrawn({ capabilities: [], frameShown: true, phone: true })).toBe(true)
  })

  it("with the panel hidden, an editor that keeps its crew on screen still draws it", () => {
    expect(crewDrawn({ capabilities: STUDIO, frameShown: false, phone: false })).toBe(true)
  })

  it("with the panel hidden on a phone, nothing draws it", () => {
    expect(crewDrawn({ capabilities: STUDIO, frameShown: false, phone: true })).toBe(false)
  })

  it("with the panel hidden, an editor without a crew bar or without homes does not draw it", () => {
    expect(crewDrawn({ capabilities: ["presence", "presence-targets"], frameShown: false, phone: false })).toBe(false)
    expect(crewDrawn({ capabilities: ["presence", "studio-layout"], frameShown: false, phone: false })).toBe(false)
  })
})

describe("whether the crew is drawn, when the page says its layout", () => {
  const CAPS = ["presence", "presence-targets", "studio-layout"]
  const cases: Array<[boolean, boolean, boolean, boolean]> = [
    // panelShown, editorCrewShown, cards in the panel's view, drawn
    [false, false, true, false],
    [true, false, true, true],
    [false, true, true, true],
    [true, true, true, true],
    [true, false, false, false],
    [false, true, false, true],
  ]
  for (const device of ["desktop", "phone"] as const) {
    for (const [panelShown, editorCrewShown, cardsInView, drawn] of cases) {
      it(`${device}: panel ${panelShown ? "shown" : "hidden"}, editor's crew bar ${editorCrewShown ? "shown" : "hidden"}, cards ${cardsInView ? "in" : "out of"} view → ${drawn}`, () => {
        // What the frame would guess says otherwise each time: the page's word wins.
        for (const [frameShown, phone] of [[true, false], [false, true]] as const) {
          expect(crewDrawn({ capabilities: CAPS, frameShown, phone, pageLayout: { device, panelShown, editorCrewShown }, cardsInView })).toBe(drawn)
        }
      })
    }
  }

  it("the editor's crew bar counts only for an editor that draws agents at their homes", () => {
    expect(crewDrawn({ capabilities: ["presence", "studio-layout"], frameShown: true, phone: false, pageLayout: { device: "desktop", panelShown: false, editorCrewShown: true }, cardsInView: true })).toBe(false)
  })

  it("without the page's word, this frame's own reading decides, as before", () => {
    expect(crewDrawnHere({ capabilities: [] })).toBe(true)
    const hidden = { innerWidth: window.innerWidth, innerHeight: window.innerHeight }
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 0 })
    try {
      expect(crewDrawnHere({ capabilities: CAPS })).toBe(true)
      expect(crewDrawnHere({ capabilities: ["presence"] })).toBe(false)
      expect(crewDrawnHere({ capabilities: ["presence"], pageLayout: { device: "desktop", panelShown: true, editorCrewShown: false } })).toBe(true)
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: hidden.innerWidth })
    }
  })
})
