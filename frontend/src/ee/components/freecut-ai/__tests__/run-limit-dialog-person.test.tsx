import { startTransition, useSyncExternalStore } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react"

/**
 * The dialog asking the person to allow an app's spending limit, as the person
 * meets it: Allow works only once they are at work in the panel (a press, key or
 * screen reader's activation there, never the focus alone), the question takes
 * one answer, Escape answers it however far the card is scrolled, and it opens
 * at its top without the browser scrolling it away.
 */
/** jsdom's events are never trusted; the dialog asks this whether the browser made an input. */
const trust = vi.hoisted(() => ({ untrusted: false }))
vi.mock("@/ee/components/freecut-ai/agent/event-trust", () => ({ isTrustedEvent: () => !trust.untrusted }))

import { RunLimitDialog, type WaitingRun } from "../agent/run-limit-dialog"
import { panelPresence } from "../agent/panel-presence"
import { createRunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"

type Outcome = { readonly required?: number; readonly failed?: boolean } | null

const RUN: WaitingRun = {
  runId: "run_0f8fad5b-d9cb-469f-a165-70867728950e",
  quote: {
    quoteId: "q_7c9e6679-7425-40de-944b-e07fc1f90ae7",
    plan: { steps: ["pauses"] } as never,
    asked: null,
    video: null,
    parts: [],
    willDo: [{ step: "pauses" }],
    cannot: [],
    alreadyDone: [],
    total: 30,
    estimate: false,
  },
  limit: { set: true, credits: 10, spent: 5, left: 5 },
  clientName: "Example Desktop",
  start: () => {},
}

function open({ onAllow = vi.fn(async (): Promise<Outcome> => null), onDecline = vi.fn() } = {}) {
  render(<RunLimitDialog run={RUN} port={createRunPort({ clock: browserClock })} onAllow={onAllow} onDecline={onDecline} />)
  const dialog = screen.getByRole("dialog")
  return {
    onAllow,
    onDecline,
    dialog,
    card: dialog.firstElementChild as HTMLElement,
    allow: screen.getByRole("button", { name: "Allow" }),
    notNow: screen.getByRole("button", { name: "Not now" }),
  }
}

/** The person presses in the panel (before or while the dialog is open): they are at work in it. */
const personInPanel = () => {
  fireEvent.pointerDown(document.body, { pointerId: 9 })
  fireEvent.pointerUp(document.body, { pointerId: 9 })
}
const pointerClick = (el: HTMLElement) => {
  fireEvent.pointerDown(el, { pointerId: 1 })
  fireEvent.pointerUp(el, { pointerId: 1 })
  fireEvent.click(el, { detail: 1 })
}
const steadied = (allow: HTMLElement) => waitFor(() => expect(allow).toHaveAttribute("aria-disabled", "false"), { timeout: 2_000 })
const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })

/** A browser with modal dialogs (jsdom has none): showModal opens it modal, and `:modal` says so. `extra` is what the browser does besides. */
function stubShowModal(extra: (dialog: HTMLDialogElement) => void = () => {}) {
  const real = Element.prototype.matches
  const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute("open", "")
    this.dataset.modal = "1"
    extra(this)
  })
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: showModal, configurable: true })
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
    return selector === ":modal" ? (this as HTMLElement).dataset.modal === "1" : real.call(this, selector)
  })
  return showModal
}

beforeEach(() => {
  trust.untrusted = false
  // The panel watches from its start; each test begins with the person not yet at work in it.
  panelPresence()
  fireEvent.blur(window)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal
})

describe("Allow, before the person is at work in the panel", () => {
  it("never begins to work from the focus alone: a script of the page around the panel can give it the focus", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { allow, onAllow } = open()
    await wait(1_000)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    // Their first press, on Allow itself: never Allow's, and the wait starts from it.
    await act(async () => pointerClick(allow))
    expect(onAllow).not.toHaveBeenCalled()
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(onAllow).toHaveBeenCalledWith(35)
  })

  it("begins to work with no more input when they were at work in the panel before it opened", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    personInPanel()
    const { allow, onAllow } = open()
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(onAllow).toHaveBeenCalledTimes(1)
  })

  it("starts its wait at a screen reader's activation of the dialog's text (a click with no press): they are here", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { allow, onAllow } = open()
    await wait(700)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await act(async () => fireEvent.click(screen.getByRole("heading"), { detail: 0 }))
    await steadied(allow)
    await act(async () => fireEvent.click(allow, { detail: 0 }))
    expect(onAllow).toHaveBeenCalledTimes(1)
  })

  it("never begins to work from a page script's press or key, a modifier alone, or a held key's repeat", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { allow, card } = open()
    trust.untrusted = true
    fireEvent.pointerDown(card, { pointerId: 2 })
    fireEvent.pointerUp(card, { pointerId: 2 })
    fireEvent.keyDown(card, { key: "a", code: "KeyA" })
    trust.untrusted = false
    fireEvent.keyDown(card, { key: "Shift" })
    fireEvent.keyUp(card, { key: "Shift" })
    fireEvent.keyDown(card, { key: "a", code: "KeyA", repeat: true })
    await wait(1_000)
    expect(allow).toHaveAttribute("aria-disabled", "true")
  })

  it("stops working once the panel's window loses the focus, and works again only after their next press there, never by it", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    personInPanel()
    const { allow, onAllow } = open()
    await steadied(allow)
    fireEvent.blur(window)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    // Back: a focus that comes is not them.
    fireEvent.focus(window)
    await wait(700)
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await act(async () => pointerClick(allow))
    expect(onAllow).not.toHaveBeenCalled()
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(onAllow).toHaveBeenCalledTimes(1)
  })
})

describe("a ready period found before the wait started over", () => {
  it("never begins in a render the panel draws before that restart's own (the limit changes in a transition, the panel's store at once): a press then is refused", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    personInPanel()
    const port = createRunPort({ clock: browserClock })
    const onAllow = vi.fn(async (): Promise<Outcome> => null)
    function Panel() {
      // The panel reads the session's limit from the port as a store, as its runs hook does: a change is drawn at once.
      useSyncExternalStore(port.subscribe, port.limit)
      return <RunLimitDialog run={RUN} port={port} onAllow={onAllow} onDecline={() => {}} />
    }
    render(<Panel />)
    const allow = screen.getByRole("button", { name: "Allow" })
    await steadied(allow)
    // Outside the test's act: React draws the store's render in a microtask and the transition's later.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const actEnvironment = env.IS_REACT_ACT_ENVIRONMENT
    env.IS_REACT_ACT_ENVIRONMENT = false
    try {
      startTransition(() => port.setLimit({ set: true, credits: 777, spent: 5, left: 772 }))
      await new Promise<void>((resolve) => queueMicrotask(resolve))
      await new Promise<void>((resolve) => queueMicrotask(resolve))
      pointerClick(allow)
      expect(onAllow).not.toHaveBeenCalled()
      await new Promise((resolve) => setTimeout(resolve, 50))
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = actEnvironment
    }
    expect(onAllow).not.toHaveBeenCalled()
    // After its own wait, a press allows.
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(onAllow).toHaveBeenCalledTimes(1)
  })
})

describe("a dialog the app opens while the person is in the page around the panel, where the browser has no popovers", () => {
  it("opens without taking the focus (open in the panel, not modal), and is made modal at their first press in it", async () => {
    const showModal = stubShowModal()
    const outside = document.createElement("input")
    document.body.appendChild(outside)
    outside.focus()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    try {
      const { dialog, card, allow, onAllow } = open()
      expect(showModal).not.toHaveBeenCalled()
      expect(dialog).toHaveAttribute("open")
      expect(outside).toHaveFocus()
      await act(async () => {
        pressBringingFocus(card, 2)
        fireEvent.pointerUp(card, { pointerId: 2 })
      })
      expect(showModal).toHaveBeenCalledTimes(1)
      expect(card).toHaveFocus()
      await steadied(allow)
      await act(async () => pointerClick(allow))
      expect(onAllow).toHaveBeenCalledTimes(1)
    } finally {
      outside.remove()
    }
  })
})

describe("the press that wakes a dialog shown without the focus", () => {
  /** A quiet dialog: opened while the panel's window did not have the focus (a browser with modal dialogs). */
  const quietly = () => {
    stubShowModal()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    return open()
  }
  const second = () => screen.getAllByRole("radio")[1] as HTMLInputElement
  const typed = () => screen.getByLabelText(/Or type a limit/)
  const release = (el: HTMLElement, pointerId: number) => {
    fireEvent.pointerUp(el, { pointerId })
    fireEvent.click(el, { detail: 1 })
  }

  it("only wakes it, whatever it lands on: no choice is made, no field keeps the focus, Not now and Allow answer nothing", async () => {
    for (const [what, target] of [
      ["a limit choice", second],
      ["the amount field", typed],
      ["Not now", () => screen.getByRole("button", { name: "Not now" })],
      ["Allow", () => screen.getByRole("button", { name: "Allow" })],
    ] as const) {
      fireEvent.blur(window)
      const { card, onAllow, onDecline } = quietly()
      const el = target()
      pressBringingFocus(el, 7)
      // The press's own focus (one browser focuses a field as it is pressed), and a real press's time down.
      act(() => el.focus())
      await wait(30)
      release(el, 7)
      await wait(10)
      expect(second().checked, what).toBe(false)
      expect(card, what).toHaveFocus()
      expect(onDecline, what).not.toHaveBeenCalled()
      expect(onAllow, what).not.toHaveBeenCalled()
      // The next press is the person's.
      fireEvent.pointerDown(second(), { pointerId: 8 })
      release(second(), 8)
      expect(second().checked, what).toBe(true)
      cleanup()
      vi.restoreAllMocks()
      delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal
    }
  })

  it("is over with its click: a press right after it is the person's, and keeps the focus it took", async () => {
    const { card, onDecline } = quietly()
    pressBringingFocus(card, 14)
    release(card, 14)
    // At once, before anything else runs (a browser can take input before timers): the person's press into the amount
    // field, then on Not now.
    fireEvent.pointerDown(typed(), { pointerId: 15 })
    act(() => typed().focus())
    release(typed(), 15)
    await wait(20)
    expect(typed()).toHaveFocus()
    fireEvent.pointerDown(screen.getByRole("button", { name: "Not now" }), { pointerId: 16 })
    release(screen.getByRole("button", { name: "Not now" }), 16)
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it("is over a moment after a press let go with no click of its own (dragged off what it pressed)", async () => {
    const { card, onDecline } = quietly()
    pressBringingFocus(card, 17)
    fireEvent.pointerUp(document.body, { pointerId: 17 })
    await wait(20)
    expect(card).toHaveFocus()
    fireEvent.click(screen.getByRole("button", { name: "Not now" }), { detail: 0 })
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it("only wakes it where the press's own click is what engages the person (a browser that tells the window nothing of the focus a press brings)", async () => {
    const { onDecline } = quietly()
    const notNow = screen.getByRole("button", { name: "Not now" })
    fireEvent.pointerDown(notNow, { pointerId: 9 })
    await wait(5)
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    release(notNow, 9)
    expect(onDecline).not.toHaveBeenCalled()
    await wait(10)
    release(notNow, 10)
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it("only wakes it as a quick tap does (its finger lifted as the focus comes), and ends with it", async () => {
    const { onDecline } = quietly()
    const notNow = screen.getByRole("button", { name: "Not now" })
    fireEvent.pointerDown(notNow, { pointerId: 11, pointerType: "touch" })
    fireEvent.pointerUp(notNow, { pointerId: 11, pointerType: "touch" })
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    fireEvent.focus(window)
    fireEvent.click(notNow, { detail: 1 })
    expect(onDecline).not.toHaveBeenCalled()
    await wait(10)
    fireEvent.pointerDown(notNow, { pointerId: 12 })
    release(notNow, 12)
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it("ends with a press the browser cancels (a touch that became a scroll): what comes after is the person's", async () => {
    const { card, onDecline } = quietly()
    pressBringingFocus(card, 13)
    fireEvent.pointerCancel(card, { pointerId: 13 })
    await wait(10)
    // A screen reader's activation of Not now: answered.
    fireEvent.click(screen.getByRole("button", { name: "Not now" }), { detail: 0 })
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it("is not the key that wakes it (a script of the page around the panel gave it the focus, the person types): their next click is theirs", () => {
    const { card, onDecline } = quietly()
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    act(() => card.focus())
    fireEvent.keyDown(card, { key: "a", code: "KeyA" })
    fireEvent.keyUp(card, { key: "a", code: "KeyA" })
    fireEvent.click(screen.getByRole("button", { name: "Not now" }), { detail: 0 })
    expect(onDecline).toHaveBeenCalledTimes(1)
  })
})

describe("Escape on a card taller than the window", () => {
  /** The card `top` px from the window's top and 2000 px tall (jsdom's window is 768 px), drawn where it is in view. */
  const placed = (card: HTMLElement, top: number) => {
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 0, y: top, width: 320, height: 2_000 }))
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: (x: number, y: number) => (x >= 0 && x <= window.innerWidth && y >= 0 && y <= window.innerHeight && x <= 320 && y >= top && y <= top + 2_000 ? card : null),
    })
  }
  afterEach(() => {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint
  })

  it("declines, once, however it is scrolled: at its top, its middle and its end (its centre out of view at either end)", () => {
    for (const [where, top] of [
      ["top", 12],
      ["middle", -600],
      ["end", -1_244],
    ] as const) {
      vi.spyOn(document, "hasFocus").mockReturnValue(true)
      const { card, onDecline } = open()
      placed(card, top)
      fireEvent.keyDown(card, { key: "Escape" })
      fireEvent.keyDown(card, { key: "Escape" })
      expect(onDecline, where).toHaveBeenCalledTimes(1)
      cleanup()
      vi.restoreAllMocks()
    }
  })

  it("answers nothing for a card with nothing of it in view, or under something else", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { card, onDecline } = open()
    placed(card, 800)
    fireEvent.keyDown(card, { key: "Escape" })
    // Nothing of it in view is not on top, whatever a hit test would answer.
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => card })
    fireEvent.keyDown(card, { key: "Escape" })
    placed(card, 12)
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => document.body })
    fireEvent.keyDown(card, { key: "Escape" })
    expect(onDecline).not.toHaveBeenCalled()
  })
})

/** Allow pressed once it works, its limit still being sent: `answer` gives the server's word. */
async function sending() {
  vi.spyOn(document, "hasFocus").mockReturnValue(true)
  personInPanel()
  let answer: (outcome: Outcome) => void = () => {}
  let fail: (error: Error) => void = () => {}
  const onAllow = vi.fn(
    () =>
      new Promise<Outcome>((resolve, reject) => {
        answer = resolve
        fail = reject
      }),
  )
  const view = open({ onAllow })
  await steadied(view.allow)
  await act(async () => pointerClick(view.allow))
  expect(onAllow).toHaveBeenCalledTimes(1)
  return { ...view, answer: (o: Outcome) => act(async () => answer(o)), fail: (e: Error) => act(async () => fail(e)) }
}

/** A real press in the panel while its window does not have the focus: the focus comes with it, in the same task. */
const pressBringingFocus = (el: HTMLElement, pointerId: number) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(false)
  fireEvent.pointerDown(el, { pointerId })
  vi.spyOn(document, "hasFocus").mockReturnValue(true)
  fireEvent.focus(window)
}

describe("one answer per dialog", () => {
  const failedNote = () => screen.queryByText("The limit could not be set. Try again.")

  it("while the limit is sent: Not now (said unavailable), Escape and the browser's close request answer nothing", async () => {
    const { dialog, notNow, onDecline, answer } = await sending()
    expect(notNow).toHaveAttribute("aria-disabled", "true")
    await act(async () => fireEvent.click(notNow, { detail: 1 }))
    fireEvent.keyDown(notNow, { key: "Escape" })
    const request = new Event("cancel", { cancelable: true })
    fireEvent(dialog, request)
    expect(request.defaultPrevented).toBe(true)
    expect(onDecline).not.toHaveBeenCalled()
    // Taken: the run goes, and nothing was declined.
    await answer(null)
    expect(onDecline).not.toHaveBeenCalled()
  })

  it("an Allow the server did not take leaves the question open again: Not now then answers it, once", async () => {
    const { notNow, onDecline, answer } = await sending()
    await answer({ failed: true })
    expect(failedNote()).not.toBeNull()
    expect(notNow).toHaveAttribute("aria-disabled", "false")
    await act(async () => fireEvent.click(notNow, { detail: 1 }))
    await act(async () => fireEvent.click(notNow, { detail: 1 }))
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it("a higher limit needed: the question is open again, and Allow works again only after its wait", async () => {
    const { allow, onAllow, answer } = await sending()
    await answer({ required: 200 })
    expect(screen.getByText(/This run now needs a limit of at least/)).toBeInTheDocument()
    expect(allow).toHaveAttribute("aria-disabled", "true")
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(onAllow).toHaveBeenCalledTimes(2)
    expect((onAllow.mock.calls[1] as unknown as [number])[0]).toBeGreaterThanOrEqual(200)
  })

  it("closed by the browser while the limit is sent: nothing is declined, and an Allow not taken puts the question on screen again", async () => {
    const { dialog, onDecline, answer } = await sending()
    dialog.removeAttribute("open")
    fireEvent(dialog, new Event("close"))
    expect(onDecline).not.toHaveBeenCalled()
    await answer({ failed: true })
    expect(dialog).toHaveAttribute("open")
    expect(failedNote()).not.toBeNull()
  })

  it("a decline is the answer: still on screen after it (the panel has yet to take it away), Allow once it works again sends nothing", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    personInPanel()
    const { allow, notNow, onAllow, onDecline } = open()
    await steadied(allow)
    await act(async () => pointerClick(notNow))
    expect(onDecline).toHaveBeenCalledTimes(1)
    await steadied(allow)
    await act(async () => pointerClick(allow))
    expect(onAllow).not.toHaveBeenCalled()
  })

  it("an Allow whose sending threw is one not taken", async () => {
    const { notNow, fail } = await sending()
    await fail(new Error("offline"))
    expect(failedNote()).not.toBeNull()
    expect(notNow).toHaveAttribute("aria-disabled", "false")
  })
})

describe("where it is scrolled", () => {
  // jsdom lays nothing out: the dialog, and the part of its card that scrolls, keep the scroll position they are given.
  const scroll = new WeakMap<Element, number>()
  /** The part of the card that scrolls: all but its foot. */
  const scrolls = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[role="region"]')!
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "scrollTop", {
      configurable: true,
      get(this: Element) {
        return scroll.get(this) ?? 0
      },
      set(this: Element, value: number) {
        scroll.set(this, value)
      },
    })
  })
  afterEach(() => {
    delete (HTMLElement.prototype as { scrollTop?: unknown }).scrollTop
  })

  it("opens at its top, the app's name with it: what the browser scrolls as it shows it modal, then or a moment later, is undone", async () => {
    // As one browser does: shown modal, it focuses its first control and scrolls to it.
    stubShowModal((dialog) => {
      scrolls(dialog).scrollTop = 342
    })
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { dialog } = open()
    expect(scrolls(dialog).scrollTop).toBe(0)
    // As another does, a moment later.
    scrolls(dialog).scrollTop = 12
    fireEvent.scroll(scrolls(dialog))
    expect(scrolls(dialog).scrollTop).toBe(0)
    // The person's own scroll is theirs, even begun before their wheel is told of.
    scrolls(dialog).scrollTop = 300
    fireEvent.wheel(scrolls(dialog))
    fireEvent.scroll(scrolls(dialog))
    expect(scrolls(dialog).scrollTop).toBe(300)
  })

  it("puts back nothing the person or a screen reader scrolls as it opens: their wheel, touch, key or press, or a focus moved", () => {
    const inputs: Array<[string, (dialog: HTMLElement, notNow: HTMLElement) => void]> = [
      ["a wheel", (dialog) => fireEvent.wheel(scrolls(dialog))],
      ["a touch", (dialog) => fireEvent.touchStart(scrolls(dialog))],
      ["a key", (dialog) => fireEvent.keyDown(scrolls(dialog), { key: "PageDown", code: "PageDown" })],
      ["a press", (dialog) => fireEvent.pointerDown(scrolls(dialog), { pointerId: 4 })],
      ["a focus moved (a screen reader's, no input)", (_dialog, notNow) => notNow.focus()],
    ]
    for (const [what, input] of inputs) {
      stubShowModal()
      vi.spyOn(document, "hasFocus").mockReturnValue(true)
      const { dialog, notNow } = open()
      input(dialog, notNow)
      scrolls(dialog).scrollTop = 300
      fireEvent.scroll(scrolls(dialog))
      expect(scrolls(dialog).scrollTop, what).toBe(300)
      cleanup()
      vi.restoreAllMocks()
    }
  })

  it("holds its top only for a moment as it opens: a later scroll that came with no input (a screen reader's) is the person's", async () => {
    stubShowModal()
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { dialog } = open()
    await wait(300)
    scrolls(dialog).scrollTop = 300
    fireEvent.scroll(scrolls(dialog))
    expect(scrolls(dialog).scrollTop).toBe(300)
  })

  it("made modal at the person's first press, stays where they had it scrolled: nothing moves under that press, which only wakes it", async () => {
    // Made modal, the browser puts the card itself in view.
    const showModal = stubShowModal((dialog) => {
      scrolls(dialog).scrollTop = 12
    })
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    const { dialog, card, notNow, onDecline } = open()
    expect(showModal).not.toHaveBeenCalled()
    // The person scrolled the quiet dialog to its end, and presses Not now.
    scrolls(dialog).scrollTop = 500
    pressBringingFocus(notNow, 3)
    expect(showModal).toHaveBeenCalledTimes(1)
    expect(scrolls(dialog).scrollTop).toBe(500)
    // The browser scrolls it again a moment later, while the press is down.
    scrolls(dialog).scrollTop = 12
    fireEvent.scroll(scrolls(dialog))
    expect(scrolls(dialog).scrollTop).toBe(500)
    // Scrolled just as the press ends, before its scroll event: undone as it ends.
    scrolls(dialog).scrollTop = 12
    fireEvent.pointerUp(notNow, { pointerId: 3 })
    expect(scrolls(dialog).scrollTop).toBe(500)
    // That press only woke the dialog: its click answers nothing, and the focus is on the dialog itself.
    fireEvent.click(notNow, { detail: 1 })
    expect(onDecline).not.toHaveBeenCalled()
    await wait(10)
    expect(card).toHaveFocus()
    // Then the scroll is the person's again, and their next press is theirs.
    scrolls(dialog).scrollTop = 40
    fireEvent.scroll(scrolls(dialog))
    expect(scrolls(dialog).scrollTop).toBe(40)
    fireEvent.pointerDown(notNow, { pointerId: 4 })
    fireEvent.pointerUp(notNow, { pointerId: 4 })
    fireEvent.click(notNow, { detail: 1 })
    expect(onDecline).toHaveBeenCalledTimes(1)
  })

  it("made modal at a press, gives way at once to the person's wheel or touch while it is down: their scroll is theirs", () => {
    for (const [what, input] of [
      ["a wheel", (dialog: HTMLElement) => fireEvent.wheel(scrolls(dialog))],
      ["a touch", (dialog: HTMLElement) => fireEvent.touchStart(scrolls(dialog))],
    ] as const) {
      // Each starts with the person not yet at work in the panel.
      fireEvent.blur(window)
      stubShowModal()
      vi.spyOn(document, "hasFocus").mockReturnValue(false)
      const { dialog, notNow } = open()
      scrolls(dialog).scrollTop = 500
      pressBringingFocus(notNow, 6)
      input(dialog)
      scrolls(dialog).scrollTop = 700
      fireEvent.scroll(scrolls(dialog))
      expect(scrolls(dialog).scrollTop, what).toBe(700)
      cleanup()
      vi.restoreAllMocks()
      delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal
    }
  })

  it("made modal at a press the browser then cancels, holds where it was until that cancel, and no longer", () => {
    stubShowModal((dialog) => {
      scrolls(dialog).scrollTop = 12
    })
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    const { dialog, notNow } = open()
    scrolls(dialog).scrollTop = 500
    pressBringingFocus(notNow, 5)
    expect(scrolls(dialog).scrollTop).toBe(500)
    scrolls(dialog).scrollTop = 12
    fireEvent.pointerCancel(notNow, { pointerId: 5 })
    expect(scrolls(dialog).scrollTop).toBe(500)
    scrolls(dialog).scrollTop = 40
    fireEvent.scroll(scrolls(dialog))
    expect(scrolls(dialog).scrollTop).toBe(40)
  })

  it("made modal by a click with no press under way (a screen reader's), puts back only the browser's own scroll: a focus moved then is theirs", () => {
    const showModal = stubShowModal()
    vi.spyOn(document, "hasFocus").mockReturnValue(false)
    const { dialog, notNow } = open()
    scrolls(dialog).scrollTop = 200
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    fireEvent.click(screen.getByRole("heading"), { detail: 0 })
    expect(showModal).toHaveBeenCalledTimes(1)
    // The browser's own scroll a moment later is undone.
    scrolls(dialog).scrollTop = 12
    fireEvent.scroll(scrolls(dialog))
    expect(scrolls(dialog).scrollTop).toBe(200)
    // The person's Tab, or a screen reader, moves the focus below: the browser brings it into view, and it stays.
    notNow.focus()
    scrolls(dialog).scrollTop = 600
    fireEvent.scroll(scrolls(dialog))
    expect(scrolls(dialog).scrollTop).toBe(600)
  })

  it("scrolls the part of the card that scrolls at a wheel anywhere over the dialog, never the page around the panel", () => {
    stubShowModal()
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { dialog, notNow, allow } = open()
    const body = scrolls(dialog)
    const typed = () => screen.getByLabelText(/Or type a limit/)
    /** A box that scrolls by its own overflow, `height` tall in view over `content` of content (jsdom lays nothing out). */
    const sized = (el: HTMLElement, height: number, content: number, overflow = "auto") => {
      el.style.overflowY = overflow
      Object.defineProperty(el, "clientHeight", { configurable: true, value: height })
      Object.defineProperty(el, "scrollHeight", { configurable: true, value: content })
    }
    const wheel = (target: HTMLElement, init: WheelEventInit) => {
      const event = createEvent.wheel(target, init)
      fireEvent(target, event)
      return event.defaultPrevented
    }
    sized(body, 240, 1000)
    // Over the dark area around the card, or its foot: the part that scrolls moves, by pixels, lines or pages.
    expect(wheel(dialog, { deltaY: 120, deltaMode: 0 })).toBe(true)
    expect(body.scrollTop).toBe(120)
    expect(wheel(notNow, { deltaY: 3, deltaMode: 1 })).toBe(true)
    expect(body.scrollTop).toBe(168)
    expect(wheel(allow, { deltaY: -1, deltaMode: 2 })).toBe(true)
    expect(body.scrollTop).toBe(-72)
    // Over the part that scrolls, the wheel is its own while it can scroll further that way; a pinch is the browser's zoom.
    body.scrollTop = 50
    const heading = screen.getByRole("heading")
    expect(wheel(heading, { deltaY: 120 })).toBe(false)
    expect(wheel(dialog, { deltaY: 120, ctrlKey: true })).toBe(false)
    expect(body.scrollTop).toBe(50)
    // At its end the wheel goes nowhere that way (never to the page around the panel), and back the other way it is its own.
    body.scrollTop = 760
    expect(wheel(heading, { deltaY: 120 })).toBe(true)
    expect(wheel(heading, { deltaY: -120 })).toBe(false)
    body.scrollTop = 0
    expect(wheel(heading, { deltaY: -120 })).toBe(true)
    // A wheel with no way up or down (sideways, as along a long typed amount) is the browser's, anywhere over the dialog.
    body.scrollTop = 50
    expect(wheel(typed(), { deltaY: 0, deltaX: 40 })).toBe(false)
    expect(wheel(dialog, { deltaY: 0, deltaX: 40 })).toBe(false)
    expect(body.scrollTop).toBe(50)
    // A box around the dialog that could scroll is not the dialog's: at its end the wheel still goes nowhere.
    sized(dialog.parentElement!, 300, 900)
    body.scrollTop = 760
    expect(wheel(heading, { deltaY: 120 })).toBe(true)
    // A box inside it that can still scroll that way takes the wheel; one whose content only spills out (it does not scroll) does not.
    body.scrollTop = 760
    sized(heading, 20, 80, "visible")
    expect(wheel(heading, { deltaY: 120 })).toBe(true)
    const inner = document.createElement("div")
    body.appendChild(inner)
    sized(inner, 40, 200)
    expect(wheel(inner, { deltaY: 120 })).toBe(false)
    // Where the panel is so short that the dialog itself scrolls, the wheel is the dialog's, and at its end it goes nowhere.
    inner.remove()
    sized(dialog, 300, 500)
    expect(wheel(dialog, { deltaY: 120 })).toBe(false)
    expect(body.scrollTop).toBe(760)
    // Over the part that scrolls, at its end, the dialog itself takes the wheel (the browser would stop at that part).
    dialog.scrollTop = 40
    expect(wheel(heading, { deltaY: 3, deltaMode: 1 })).toBe(true)
    expect(dialog.scrollTop).toBe(88)
    expect(wheel(heading, { deltaY: -1, deltaMode: 2 })).toBe(false)
    expect(body.scrollTop).toBe(760)
    dialog.scrollTop = 200
    expect(wheel(dialog, { deltaY: 120 })).toBe(true)
    expect(wheel(heading, { deltaY: 120 })).toBe(true)
    expect(dialog.scrollTop).toBe(200)
  })

  it("where the panel is so short that the dialog itself scrolls, holds it as it holds the part of the card that scrolls", () => {
    stubShowModal((dialog) => {
      dialog.scrollTop = 64
      scrolls(dialog).scrollTop = 342
    })
    vi.spyOn(document, "hasFocus").mockReturnValue(true)
    const { dialog } = open()
    expect([dialog.scrollTop, scrolls(dialog).scrollTop]).toEqual([0, 0])
    dialog.scrollTop = 30
    fireEvent.scroll(dialog)
    expect(dialog.scrollTop).toBe(0)
    // The person's own scroll is theirs.
    fireEvent.wheel(dialog)
    dialog.scrollTop = 30
    fireEvent.scroll(dialog)
    expect(dialog.scrollTop).toBe(30)
  })

  describe("when the server did not take the limit", () => {
    /**
     * The dialog's view 640 px tall, and where the note and the line under the buttons (the card's last) are drawn
     * (jsdom lays nothing out).
     */
    function laidOut(dialog: HTMLElement, note: { top: number; bottom: number }, last: { top: number; bottom: number }) {
      const real = Element.prototype.getBoundingClientRect
      const lastLine = dialog.querySelector('[aria-live="polite"]')!.parentElement
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const at = (top: number, bottom: number) => DOMRect.fromRect({ x: 0, y: top, width: 320, height: bottom - top })
        if (this === dialog) return at(0, 640)
        if (this.textContent === "The limit could not be set. Try again.") return at(note.top, note.bottom)
        if (this === lastLine) return at(last.top, last.bottom)
        return real.call(this)
      })
    }

    it("says so in the card's foot, which stays in place: what it says, the buttons, and the line under them, in that order", async () => {
      const { dialog, allow, notNow, answer } = await sending()
      await answer({ failed: true })
      const foot = dialog.firstElementChild!.lastElementChild!
      const said = screen.getByText("The limit could not be set. Try again.")
      const lastLine = foot.lastElementChild!
      expect(lastLine.querySelector('[aria-live="polite"]')).not.toBeNull()
      expect(foot.firstElementChild).toBe(said)
      for (const el of [said, allow, notNow, lastLine]) expect(foot).toContainElement(el as HTMLElement)
      for (const button of [allow, notNow]) {
        expect(said.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(button.compareDocumentPosition(lastLine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
    })

    it("where the panel is so short that the dialog itself scrolls, brings the foot into view, the least it can, inside the dialog's padding", async () => {
      const cases: Array<[string, { top: number; bottom: number }, { top: number; bottom: number }, number]> = [
        ["below the view: up by what is past its bottom", { top: 600, bottom: 614 }, { top: 624, bottom: 660 }, 32],
        ["taller than the view: the note's top first", { top: 100, bottom: 114 }, { top: 864, bottom: 900 }, 88],
        ["already in view: not moved", { top: 300, bottom: 314 }, { top: 364, bottom: 400 }, 0],
      ]
      for (const [what, note, row, by] of cases) {
        const { dialog, answer } = await sending()
        dialog.style.padding = "12px"
        laidOut(dialog, note, row)
        await answer({ failed: true })
        expect(dialog.scrollTop, what).toBe(by)
        cleanup()
        vi.restoreAllMocks()
      }
    })

    it("closed by the browser meanwhile: shown again with them in view, its opening hold not taking it back to the top", async () => {
      const { dialog, answer } = await sending()
      stubShowModal()
      dialog.removeAttribute("open")
      fireEvent(dialog, new Event("close"))
      dialog.style.padding = "12px"
      laidOut(dialog, { top: 600, bottom: 614 }, { top: 624, bottom: 660 })
      await answer({ failed: true })
      expect(dialog).toHaveAttribute("open")
      expect(dialog.scrollTop).toBe(32)
      fireEvent.scroll(dialog)
      expect(dialog.scrollTop).toBe(32)
    })
  })
})
