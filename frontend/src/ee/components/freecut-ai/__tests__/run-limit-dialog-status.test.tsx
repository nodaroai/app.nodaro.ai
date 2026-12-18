import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

/**
 * What the spending-limit dialog says under its buttons, and what it shows
 * first: one line saying why Allow does not work yet (the person has yet to
 * press in the panel, something covers or dims it, or it works in a moment)
 * or that it works, said politely to a screen reader as it changes; it never
 * starts the wait over. And who asks and what it costs, together at the top.
 */
/** jsdom's events are never trusted; the dialog asks this whether the browser made an input. */
vi.mock("@/ee/components/freecut-ai/agent/event-trust", () => ({ isTrustedEvent: () => true }))

import { RunLimitDialog, ALLOW_DELAY_MS, type WaitingRun } from "../agent/run-limit-dialog"
import { COVER_SAID_AFTER_MS, MOMENT_SAID_AFTER_MS } from "../agent/allow-press"
import { panelPresence } from "../agent/panel-presence"
import { createRunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"

const RUN: WaitingRun = {
  runId: "run_0f8fad5b-d9cb-469f-a165-70867728950e",
  quote: {
    quoteId: "q_7c9e6679-7425-40de-944b-e07fc1f90ae7",
    plan: { steps: ["pauses", "music"], musicStyle: "calm piano" } as never,
    asked: null,
    video: null,
    parts: [],
    willDo: [{ step: "pauses" }, { step: "music" }],
    cannot: [],
    alreadyDone: [],
    total: 30,
    estimate: false,
  },
  limit: { set: true, credits: 10, spent: 5, left: 5 },
  clientName: "Example Desktop",
  start: () => {},
}

const PERSON = "To use Allow, first click or press a key in this panel"
const COVER = "Allow is unavailable while something covers or dims this panel"
const MOMENT = "Allow will be available in a moment"
const READY = "Allow is ready"

function open(onAllow = vi.fn(async () => null)) {
  render(<RunLimitDialog run={RUN} port={createRunPort({ clock: browserClock })} onAllow={onAllow} onDecline={() => {}} />)
  const dialog = screen.getByRole("dialog")
  const live = dialog.querySelector<HTMLElement>('[aria-live="polite"]')!
  return { dialog, live, onAllow, card: dialog.firstElementChild as HTMLElement, allow: screen.getByRole("button", { name: "Allow" }) }
}
/** Time passes (the dialog's timers and its clock), and React draws what it changed. */
const pass = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })
/** The person presses in the panel: they are at work in it. */
const personInPanel = () => {
  fireEvent.pointerDown(document.body, { pointerId: 9 })
  fireEvent.pointerUp(document.body, { pointerId: 9 })
}
const said = (live: HTMLElement) => live.textContent

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] })
  vi.spyOn(document, "hasFocus").mockReturnValue(true)
  // The panel watches from its start; each test begins with the person not yet at work in it.
  panelPresence()
  fireEvent.blur(window)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("the line under the dialog's buttons", () => {
  it("asks the person to press in the panel first while they are not at work in it, then says when Allow works", async () => {
    const { live, allow, card } = open()
    expect(said(live)).toBe(PERSON)
    await pass(1_000)
    expect(said(live)).toBe(PERSON)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    // Their first press: the wait starts from it.
    act(() => {
      fireEvent.pointerDown(card, { pointerId: 2 })
      fireEvent.pointerUp(card, { pointerId: 2 })
    })
    expect(said(live)).toBe("")
    await pass(ALLOW_DELAY_MS)
    expect(allow).toHaveAttribute("aria-disabled", "false")
    expect(said(live)).toBe(READY)
    // They go to the page around the panel: asked again.
    act(() => {
      fireEvent.blur(window)
    })
    expect(said(live)).toBe(PERSON)
  })

  it("counts a wait cut short by the person leaving as over: back, theirs starts from nothing said", async () => {
    const { live, card } = open()
    const press = () =>
      act(() => {
        fireEvent.pointerDown(card, { pointerId: 2 })
        fireEvent.pointerUp(card, { pointerId: 2 })
      })
    await press()
    await pass(ALLOW_DELAY_MS - 50)
    act(() => {
      fireEvent.blur(window)
    })
    expect(said(live)).toBe(PERSON)
    // Back in the panel: a fresh wait, said only once it has run long enough.
    act(() => {
      fireEvent.focus(window)
    })
    await press()
    expect(said(live)).toBe("")
  })

  it("says nothing more on a single wait (Allow works before it could be read), and says it works in a moment when input keeps starting it over", async () => {
    personInPanel()
    const { live, allow, card } = open()
    await pass(MOMENT_SAID_AFTER_MS + 50)
    expect(said(live)).toBe("")
    await pass(ALLOW_DELAY_MS - MOMENT_SAID_AFTER_MS - 50)
    expect(said(live)).toBe(READY)
    // The person types: every key starts the wait over, a wait that begins as Allow stops working.
    for (let i = 0; i < 4; i++) {
      act(() => {
        fireEvent.keyDown(card, { key: "a", code: "KeyA" })
        fireEvent.keyUp(card, { key: "a", code: "KeyA" })
      })
      expect(said(live)).toBe("")
      await pass(100)
    }
    // 400 ms since the first key: said, after the last key and while the wait has a while to go.
    expect(said(live)).toBe(MOMENT)
    await pass(ALLOW_DELAY_MS - 100 - 1)
    expect(said(live)).toBe(MOMENT)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    // A change of the line is no restart: Allow works the wait after the last key, not after the line changed.
    await pass(1)
    expect(allow).toHaveAttribute("aria-disabled", "false")
    expect(said(live)).toBe(READY)
    // And it keeps working: nothing it says starts the wait over.
    await pass(5_000)
    expect(allow).toHaveAttribute("aria-disabled", "false")
  })

  it("says nothing of a moment while Allow is not on top as the wait runs out (scrolled out of view, or under something of the panel's own), and works once it is", async () => {
    personInPanel()
    const { live, allow, card } = open()
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => document.body })
    try {
      for (let i = 0; i < 12; i++) {
        await pass(250)
        expect(said(live)).toBe("")
        expect(allow).toHaveAttribute("aria-disabled", "true")
      }
    } finally {
      delete (document as { elementFromPoint?: unknown }).elementFromPoint
    }
    // On top again (scrolled into view): Allow works at the end of the wait that runs then.
    await pass(ALLOW_DELAY_MS)
    expect(allow).toHaveAttribute("aria-disabled", "false")
    expect(said(live)).toBe(READY)
    // And a wait input keeps starting over says it works in a moment again.
    for (let i = 0; i < 4; i++) {
      act(() => {
        fireEvent.keyDown(card, { key: "a", code: "KeyA" })
        fireEvent.keyUp(card, { key: "a", code: "KeyA" })
      })
      await pass(100)
    }
    expect(said(live)).toBe(MOMENT)
  })

  it("says nothing while the limit is being sent", async () => {
    personInPanel()
    const { live, allow } = open(vi.fn(() => new Promise<null>(() => {})))
    await pass(ALLOW_DELAY_MS)
    expect(said(live)).toBe(READY)
    await act(async () => {
      fireEvent.pointerDown(allow, { pointerId: 1 })
      fireEvent.pointerUp(allow, { pointerId: 1 })
      fireEvent.click(allow, { detail: 1 })
    })
    expect(said(live)).toBe("")
    await pass(3_000)
    expect(said(live)).toBe("")
    // Not even that the person is away: the answer is given.
    act(() => {
      fireEvent.blur(window)
    })
    expect(said(live)).toBe("")
  })

  it("holds the space of its longest text in every state, each text laid in the same place unseen, so the buttons never move", () => {
    const { live } = open()
    const line = live.parentElement!
    const unseen = Array.from(line.children).filter((el) => el !== live)
    expect(unseen.map((el) => el.textContent)).toEqual([PERSON, COVER, MOMENT, READY])
    for (const el of unseen) expect(el).toHaveClass("invisible", "col-start-1", "row-start-1")
    expect(live).toHaveClass("col-start-1", "row-start-1")
    expect(line).toHaveClass("grid")
  })

  describe("where the browser tells whether Allow is seen unhidden", () => {
    /** An IntersectionObserver whose entries say `isVisible` (v2) or not; the returned call reports on Allow. */
    const stubObserver = (v2: boolean) => {
      const watching: Array<{ readonly callback: IntersectionObserverCallback; readonly self: IntersectionObserver }> = []
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(callback: IntersectionObserverCallback) {
            watching.push({ callback, self: this as unknown as IntersectionObserver })
          }
          observe() {}
          unobserve() {}
          disconnect() {}
          takeRecords() {
            return []
          }
        },
      )
      vi.stubGlobal("IntersectionObserverEntry", v2 ? class { get isVisible() { return false } } : class {})
      return (target: Element, isVisible: boolean, isIntersecting = true) =>
        act(() => {
          for (const { callback, self } of watching) callback([{ target, isVisible, isIntersecting } as unknown as IntersectionObserverEntry], self)
        })
    }

    it("says Allow is unavailable once something has covered or dimmed it for a while, and no more once it is seen; Allow then works", async () => {
      const report = stubObserver(true)
      personInPanel()
      const { live, allow } = open()
      // In view, but not seen unhidden: a moment of that is nothing to say.
      report(allow, false)
      await pass(COVER_SAID_AFTER_MS - 1)
      expect(said(live)).toBe("")
      await pass(1)
      expect(said(live)).toBe(COVER)
      expect(allow).toHaveAttribute("aria-disabled", "true")
      await pass(3_000)
      expect(said(live)).toBe(COVER)
      // Seen: the line goes, and Allow works after its wait.
      report(allow, true)
      expect(said(live)).toBe("")
      await pass(ALLOW_DELAY_MS)
      expect(allow).toHaveAttribute("aria-disabled", "false")
      expect(said(live)).toBe(READY)
      // Covered again once it works: said again only after a while of its own.
      report(allow, false)
      expect(said(live)).toBe("")
      await pass(COVER_SAID_AFTER_MS - 1)
      expect(said(live)).toBe("")
      await pass(1)
      expect(said(live)).toBe(COVER)
    })

    it("does not say it of an Allow merely out of view (the panel too short for it): it says nothing until Allow is in view", async () => {
      const report = stubObserver(true)
      personInPanel()
      const { live, allow } = open()
      report(allow, false, false)
      await pass(COVER_SAID_AFTER_MS * 2)
      expect(said(live)).toBe("")
      expect(allow).toHaveAttribute("aria-disabled", "true")
      // In view, but covered: said after a while of its own.
      report(allow, false, true)
      await pass(COVER_SAID_AFTER_MS)
      expect(said(live)).toBe(COVER)
      // Scrolled into view, and seen: it works after its wait.
      report(allow, true)
      await pass(ALLOW_DELAY_MS)
      expect(allow).toHaveAttribute("aria-disabled", "false")
    })

    it("does not say it while Allow cannot work for another reason: an amount that is not one", async () => {
      const report = stubObserver(true)
      personInPanel()
      const { live, allow } = open()
      report(allow, true)
      act(() => {
        fireEvent.change(screen.getByLabelText(/Or type a limit/), { target: { value: "abc" } })
      })
      await pass(COVER_SAID_AFTER_MS * 2)
      expect(allow).toHaveAttribute("aria-disabled", "true")
      expect(said(live)).toBe("")
    })

    it("never says it where the browser cannot tell", async () => {
      stubObserver(false)
      personInPanel()
      const { live, allow } = open()
      await pass(ALLOW_DELAY_MS)
      expect(allow).toHaveAttribute("aria-disabled", "false")
      // Something in the panel itself drawn over Allow: the wait starts over, but no cover is said.
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => document.body })
      try {
        act(() => {
          fireEvent.pointerDown(document.body, { pointerId: 3 })
          fireEvent.pointerUp(document.body, { pointerId: 3 })
        })
        for (let i = 0; i < 8; i++) {
          await pass(COVER_SAID_AFTER_MS / 4)
          expect(said(live)).not.toBe(COVER)
        }
      } finally {
        delete (document as { elementFromPoint?: unknown }).elementFromPoint
      }
    })
  })
})

describe("what the dialog shows first", () => {
  it("is who asks and what it costs: the price right under the app's name, before what the run will do, in reading order", () => {
    const { card } = open()
    const heading = screen.getByRole("heading")
    const price = screen.getByText("Price: 30 CR")
    const will = screen.getByText("What it will do:")
    expect(heading.textContent).toContain("Example Desktop")
    expect(heading.nextElementSibling).toBe(price)
    expect(price.compareDocumentPosition(will) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // At the top of the part of the card that scrolls, which comes first in the card; the foot (the buttons) last.
    expect(card.firstElementChild!.firstElementChild).toBe(heading)
    expect(card.lastElementChild).toContainElement(screen.getByRole("button", { name: "Allow" }))
  })
})

describe("the wait before Allow works", () => {
  it("is at least half a second", () => {
    // Every other test, here and in the browser check, counts relative to this constant: only this one holds its value.
    expect(ALLOW_DELAY_MS).toBeGreaterThanOrEqual(500)
  })
})
