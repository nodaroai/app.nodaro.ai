import { afterEach, describe, expect, it, vi } from "vitest"
import { createEvent, fireEvent } from "@testing-library/react"

/** jsdom's events are never trusted; the tracker asks this whether the browser made an input. */
const trust = vi.hoisted(() => ({ untrusted: false }))
vi.mock("@/ee/components/freecut-ai/agent/event-trust", () => ({ isTrustedEvent: () => !trust.untrusted }))

import { panelPresence } from "../agent/panel-presence"

/** A window of its own (a frame's), so each test starts with a tracker no other test made. `focused`: whether its document has the focus. */
function freshWindow(focused = true): { readonly win: Window; readonly focus: (has: boolean) => void } {
  const frame = document.createElement("iframe")
  document.body.appendChild(frame)
  const win = frame.contentWindow!
  const has = vi.spyOn(win.document, "hasFocus").mockReturnValue(focused)
  return { win, focus: (now) => has.mockReturnValue(now) }
}
/** The window's next task: a zero-delay timer set now runs before it. */
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  trust.untrusted = false
  vi.restoreAllMocks()
  for (const frame of Array.from(document.querySelectorAll("iframe"))) frame.remove()
})

describe("whether the person is at work in the panel", () => {
  it("is not, from the start: the focus alone is nothing", () => {
    const { win } = freshWindow()
    const presence = panelPresence(win)
    fireEvent.focus(win)
    fireEvent.focusIn(win.document.body)
    expect(presence.engaged()).toBe(false)
  })

  it("is, from their pointer press, their key, or a click that came with no press (a screen reader's), each told as it comes", () => {
    // Only a pointer press is still down as it engages them: a key lands on the focus wherever the dialog is scrolled.
    const inputs: Array<[string, (body: HTMLElement) => void, boolean]> = [
      ["a pointer press", (body) => fireEvent.pointerDown(body, { pointerId: 1 }), true],
      ["a key", (body) => fireEvent.keyDown(body, { key: "a", code: "KeyA" }), false],
      ["a click with no press", (body) => fireEvent.click(body, { detail: 0 }), false],
    ]
    for (const [what, input, byPress] of inputs) {
      const { win } = freshWindow()
      const presence = panelPresence(win)
      const told = vi.fn(() => presence.engaged())
      presence.subscribe(told)
      input(win.document.body)
      expect(presence.engaged(), what).toBe(true)
      // Told inside that input, already engaged; a click is no press still down.
      expect(told, what).toHaveBeenCalledTimes(1)
      expect(told, what).toHaveReturnedWith(true)
      expect(presence.engagedByPress(), what).toBe(byPress)
    }
  })

  it("is not from a page script's press or key, a modifier alone, or a held key's repeat", () => {
    const { win } = freshWindow()
    const presence = panelPresence(win)
    const body = win.document.body
    trust.untrusted = true
    fireEvent.pointerDown(body, { pointerId: 1 })
    fireEvent.keyDown(body, { key: "a", code: "KeyA" })
    fireEvent.click(body, { detail: 0 })
    trust.untrusted = false
    for (const key of ["Shift", "Control", "Alt", "Meta", "CapsLock"]) fireEvent.keyDown(body, { key })
    fireEvent.keyDown(body, { key: "a", code: "KeyA", repeat: true })
    expect(presence.engaged()).toBe(false)
  })

  it("ends when the panel's window loses the focus or the page is hidden, and starts again only at their next input", () => {
    const { win } = freshWindow()
    const presence = panelPresence(win)
    const told = vi.fn()
    presence.subscribe(told)
    fireEvent.pointerDown(win.document.body, { pointerId: 1 })
    fireEvent.blur(win)
    expect(presence.engaged()).toBe(false)
    expect(told).toHaveBeenCalledTimes(2)
    // Back: the focus is not them.
    fireEvent.focus(win)
    expect(presence.engaged()).toBe(false)
    fireEvent.keyDown(win.document.body, { key: "Tab" })
    expect(presence.engaged()).toBe(true)
    // An element's blur inside the panel is not the window's.
    fireEvent.blur(win.document.body)
    expect(presence.engaged()).toBe(true)
    const hidden = vi.spyOn(win.document, "visibilityState", "get").mockReturnValue("hidden")
    fireEvent(win.document, createEvent("visibilitychange", win.document))
    expect(presence.engaged()).toBe(false)
    hidden.mockRestore()
  })

  it("is one per window, watched from the first ask", () => {
    const { win } = freshWindow()
    expect(panelPresence(win)).toBe(panelPresence(win))
    expect(panelPresence(win)).not.toBe(panelPresence(freshWindow().win))
  })
})

describe("an input made while the panel's window did not have the focus", () => {
  it("is nothing by itself, then or later", async () => {
    const { win } = freshWindow(false)
    const presence = panelPresence(win)
    fireEvent.pointerDown(win.document.body, { pointerId: 1 })
    fireEvent.click(win.document.body, { detail: 1 })
    expect(presence.engaged()).toBe(false)
    await nextTask()
    expect(presence.engaged()).toBe(false)
  })

  it("counts when the focus comes with it, as a real press brings it: in the same task", () => {
    const { win, focus } = freshWindow(false)
    const presence = panelPresence(win)
    const told = vi.fn()
    presence.subscribe(told)
    fireEvent.pointerDown(win.document.body, { pointerId: 1 })
    expect(told).not.toHaveBeenCalled()
    focus(true)
    fireEvent.focus(win)
    expect(presence.engaged()).toBe(true)
    expect(presence.engagedByPress()).toBe(true)
    expect(told).toHaveBeenCalledTimes(1)
  })

  it("counts a quick tap whose finger was lifted before the focus came, with no press still down", () => {
    const { win, focus } = freshWindow(false)
    const presence = panelPresence(win)
    fireEvent.pointerDown(win.document.body, { pointerId: 5, pointerType: "touch" })
    fireEvent.pointerUp(win.document.body, { pointerId: 5, pointerType: "touch" })
    focus(true)
    fireEvent.focus(win)
    expect(presence.engaged()).toBe(true)
    expect(presence.engagedByPress()).toBe(false)
  })

  it("does not count once a script gives the focus later: a press on a part that cancels its mousedown, or a touch that pans", async () => {
    for (const [what, input] of [
      ["a press that never focused the panel", (body: HTMLElement) => fireEvent.pointerDown(body, { pointerId: 1 })],
      [
        "a touch that panned",
        (body: HTMLElement) => {
          fireEvent.pointerDown(body, { pointerId: 2, pointerType: "touch" })
          fireEvent.pointerCancel(body, { pointerId: 2, pointerType: "touch" })
        },
      ],
    ] as const) {
      const { win, focus } = freshWindow(false)
      const presence = panelPresence(win)
      input(win.document.body)
      await nextTask()
      focus(true)
      fireEvent.focus(win)
      expect(presence.engaged(), what).toBe(false)
    }
  })

  it("does not carry over into the window's new focus: the focus coming ends whatever came before it", () => {
    const { win } = freshWindow()
    const presence = panelPresence(win)
    fireEvent.pointerDown(win.document.body, { pointerId: 1 })
    expect(presence.engaged()).toBe(true)
    fireEvent.focus(win)
    expect(presence.engaged()).toBe(false)
  })

  it("leaves a press that brought the focus with no window focus event to its click, made with the focus (a click, no press down)", async () => {
    const { win, focus } = freshWindow(false)
    const presence = panelPresence(win)
    fireEvent.pointerDown(win.document.body, { pointerId: 1 })
    focus(true)
    await nextTask()
    fireEvent.pointerUp(win.document.body, { pointerId: 1 })
    fireEvent.click(win.document.body, { detail: 1 })
    expect(presence.engaged()).toBe(true)
    expect(presence.engagedByPress()).toBe(false)
  })

  it("does not take a cancelled touch for a press still down where the focus comes with no focus event of the window", async () => {
    const { win, focus } = freshWindow(false)
    const presence = panelPresence(win)
    fireEvent.pointerDown(win.document.body, { pointerId: 7, pointerType: "touch" })
    fireEvent.pointerCancel(win.document.body, { pointerId: 7, pointerType: "touch" })
    await nextTask()
    focus(true)
    fireEvent.click(win.document.body, { detail: 0 })
    expect(presence.engaged()).toBe(true)
    expect(presence.engagedByPress()).toBe(false)
  })

  it("does not take a pointer whose release was never seen for one still down: the window lost the focus meanwhile", () => {
    const { win } = freshWindow()
    const presence = panelPresence(win)
    fireEvent.pointerDown(win.document.body, { pointerId: 6 })
    fireEvent.blur(win)
    fireEvent.focus(win)
    // A screen reader's click: engaged, with no press under way.
    fireEvent.click(win.document.body, { detail: 0 })
    expect(presence.engaged()).toBe(true)
    expect(presence.engagedByPress()).toBe(false)
  })
})

describe("a key's own click", () => {
  it("is nothing: a held key's repeats each click the focused button, and so does its release (Space)", async () => {
    for (const key of [
      { key: "Enter", code: "Enter" },
      { key: " ", code: "Space" },
    ]) {
      const { win } = freshWindow()
      const presence = panelPresence(win)
      const body = win.document.body
      for (let i = 0; i < 3; i++) {
        fireEvent.keyDown(body, { ...key, repeat: true })
        fireEvent.click(body, { detail: 0 })
      }
      expect(presence.engaged(), key.code).toBe(false)
      // Let go: the click its release makes is still the key's.
      fireEvent.keyUp(body, key)
      fireEvent.click(body, { detail: 0 })
      expect(presence.engaged(), key.code).toBe(false)
      // Then a click with no key held is a screen reader's.
      await nextTask()
      fireEvent.click(body, { detail: 0 })
      expect(presence.engaged(), key.code).toBe(true)
    }
  })

  it("is not taken for a key still held after the window lost the focus: its release is never seen there", () => {
    const { win } = freshWindow()
    const presence = panelPresence(win)
    const body = win.document.body
    fireEvent.keyDown(body, { key: "a", code: "KeyA" })
    fireEvent.blur(win)
    fireEvent.click(body, { detail: 0 })
    expect(presence.engaged()).toBe(true)
  })
})
