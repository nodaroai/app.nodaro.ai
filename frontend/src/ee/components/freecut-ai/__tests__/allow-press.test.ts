import { afterEach, describe, expect, it, vi } from "vitest"
import { activationMeant, visibilityObservable, type Activation } from "../agent/allow-press"

/** A pointer's click whose press began on Allow in this ready period and was let go on Allow just before it: allowed. */
const POINTER: Activation = {
  ready: true,
  trusted: true,
  detail: 1,
  armed: "pointer",
  armedReleasedOnAllow: true,
  otherPointerDown: false,
  pointerActivity: true,
  mouseDownOnAllowWhileReady: true,
  enterHeld: false,
  keyHeldFromBefore: false,
}
/** An activation with no pointer and nothing armed (a screen reader's, voice control's): allowed. */
const ASSISTIVE: Activation = { ...POINTER, detail: 0, armed: null, armedReleasedOnAllow: false, pointerActivity: false, mouseDownOnAllowWhileReady: false }
/** A screen reader's click sent as mouse events (a count of 1, its mousedown on Allow in this ready period, no pointer events): allowed. */
const MOUSE_EVENTS: Activation = { ...ASSISTIVE, detail: 1, mouseDownOnAllowWhileReady: true }
/** Space pressed on Allow with the focus come to it in this ready period, and its click: allowed. */
const SPACE: Activation = { ...ASSISTIVE, armed: "space" }

describe("activationMeant", () => {
  it("detail > 0, pointer armed: allowed only when the armed pointer was let go on Allow and nothing came between that and the click", () => {
    expect(activationMeant(POINTER)).toBe(true)
    expect(activationMeant({ ...POINTER, detail: 2 })).toBe(true)
    // Still held, let go elsewhere, or something came in between: refused.
    expect(activationMeant({ ...POINTER, armedReleasedOnAllow: false })).toBe(false)
  })

  it("detail > 0, Space armed: refused, whatever its mouse events", () => {
    expect(activationMeant({ ...SPACE, detail: 1 })).toBe(false)
    expect(activationMeant({ ...MOUSE_EVENTS, armed: "space" })).toBe(false)
  })

  it("detail > 0, nothing armed: allowed only as a screen reader's mouse events, with its mousedown on Allow in this ready period, no pointer activity and no key from before", () => {
    expect(activationMeant(MOUSE_EVENTS)).toBe(true)
    // A person's press held from before Allow worked had no mousedown in this ready period.
    expect(activationMeant({ ...MOUSE_EVENTS, mouseDownOnAllowWhileReady: false })).toBe(false)
    // A person's mouse, finger or pen sends pointer events: with none armed, its click is refused.
    expect(activationMeant({ ...MOUSE_EVENTS, pointerActivity: true })).toBe(false)
    expect(activationMeant({ ...MOUSE_EVENTS, keyHeldFromBefore: true })).toBe(false)
    // A pointer's click with no press armed.
    expect(activationMeant({ ...POINTER, armed: null, armedReleasedOnAllow: false })).toBe(false)
  })

  it("detail = 0, a press armed: allowed (Space with the focus come to Allow in this ready period, or a browser's own pointer press)", () => {
    expect(activationMeant(SPACE)).toBe(true)
    expect(activationMeant({ ...POINTER, detail: 0 })).toBe(true)
    // Armed by a press of its own, a key held from before elsewhere does not refuse it.
    expect(activationMeant({ ...SPACE, keyHeldFromBefore: true })).toBe(true)
  })

  it("detail = 0, nothing armed: allowed only with no pointer activity since the wait last started over and no key from before", () => {
    expect(activationMeant(ASSISTIVE)).toBe(true)
    expect(activationMeant({ ...ASSISTIVE, pointerActivity: true })).toBe(false)
    expect(activationMeant({ ...ASSISTIVE, keyHeldFromBefore: true })).toBe(false)
  })

  it("always: refused before Allow works, from a page script, with Enter held, or with another pointer down", () => {
    for (const base of [POINTER, ASSISTIVE, MOUSE_EVENTS, SPACE]) {
      expect(activationMeant(base), JSON.stringify(base)).toBe(true)
      expect(activationMeant({ ...base, ready: false })).toBe(false)
      expect(activationMeant({ ...base, trusted: false })).toBe(false)
      expect(activationMeant({ ...base, enterHeld: true })).toBe(false)
      expect(activationMeant({ ...base, otherPointerDown: true })).toBe(false)
    }
  })
})

describe("visibilityObservable", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("is true only where an IntersectionObserver entry says whether it is seen (v2), and never throws", () => {
    vi.stubGlobal("IntersectionObserver", undefined)
    expect(visibilityObservable()).toBe(false)
    vi.stubGlobal("IntersectionObserver", class {})
    vi.stubGlobal("IntersectionObserverEntry", class {})
    expect(visibilityObservable()).toBe(false)
    vi.stubGlobal(
      "IntersectionObserverEntry",
      class {
        get isVisible() {
          return true
        }
      },
    )
    expect(visibilityObservable()).toBe(true)
  })
})
