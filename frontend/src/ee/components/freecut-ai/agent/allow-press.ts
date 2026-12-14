/**
 * The presses the agent-run limit dialog's Allow reads: when Allow works (the
 * dialog on screen and focused for a while with nothing pressed), and whether
 * an activation of it is one the person meant (`activationMeant`). The agent
 * decides when the dialog opens, so a press the person was already making must
 * never land on Allow: not one held from before Allow worked, not one with
 * another pointer still down from before, not Enter, not a page script's.
 */
import { useEffect, useRef, useState, type RefObject } from "react"
import type { RunPort } from "@/ee/lib/freecut-ai/agent/run-port"

/** A key down now: whether it was pressed before Allow worked (or the wait started over while it was down), and whether it is Enter. */
export interface KeyHeld {
  readonly beforeReady: boolean
  readonly enter: boolean
  /** Let go: kept until the click its release makes (Space on a button) has been read. */
  readonly released: boolean
}
export type KeysHeld = ReadonlyMap<string, KeyHeld>

/** The press on Allow that began while Allow worked: a pointer's (by its id), or Space. */
export type ArmedPress = { readonly by: "pointer"; readonly pointerId: number } | { readonly by: "space" }

/** Everything an activation of Allow is judged by, read as its click comes. */
export interface Activation {
  /** Allow works now. */
  readonly ready: boolean
  /** The browser made the click, not a page script. */
  readonly trusted: boolean
  /** The click's count: above 0 for a pointer's click (or a screen reader's sent as mouse events), 0 for one with no pointer. */
  readonly detail: number
  /** The press on Allow that began in this ready period, if any (Space only once the focus came to Allow in it). */
  readonly armed: "pointer" | "space" | null
  /** The click is the armed pointer's (or names no pointer). */
  readonly armedPointerMatches: boolean
  /** A pointer is down now other than the armed press. */
  readonly otherPointerDown: boolean
  /** Any pointer was pressed, let go, cancelled or moved with a button down since the wait last started over, or was down as it did. */
  readonly pointerActivity: boolean
  /** This click's own mousedown came on Allow in this ready period. */
  readonly mouseDownOnAllowWhileReady: boolean
  /** Enter is down, or was just let go. */
  readonly enterHeld: boolean
  /** A key pressed before this ready period is down, or was just let go. */
  readonly keyHeldFromBefore: boolean
}

/**
 * Whether an activation of Allow is one the person meant. A ready period is
 * the time from Allow beginning to work until the wait next starts over; every
 * fact below is reset only by that restart, and an activation's beginning (a
 * press, a focus arriving) and its click must both fall inside one ready
 * period. Allowed only when the first line holds, and then the line for its
 * kind:
 *
 *   always                       ready, trusted, no Enter held, no other pointer down           else refused
 *   detail > 0, pointer armed    this click is the armed pointer's (its press began in this ready period)
 *   detail > 0, Space armed      refused
 *   detail > 0, nothing armed    a screen reader's click sent as mouse events (one browser's way): its own
 *                                mousedown came on Allow in this ready period, no pointer activity since the
 *                                wait last started over, and no key held from before
 *   detail = 0, a press armed    allowed (Space pressed with the focus come to Allow in this ready period;
 *                                or a browser's own pointer press for a screen reader)
 *   detail = 0, nothing armed    no pointer activity since the wait last started over, and no key held from before
 *
 * A person's mouse, finger or pen sends pointer events, so its click is judged by the armed press.
 */
export function activationMeant(a: Activation): boolean {
  if (!a.ready || !a.trusted || a.enterHeld || a.otherPointerDown) return false
  if (a.detail > 0) {
    if (a.armed === "pointer") return a.armedPointerMatches
    if (a.armed === "space") return false
    return a.mouseDownOnAllowWhileReady && !a.pointerActivity && !a.keyHeldFromBefore
  }
  if (a.armed !== null) return true
  return !a.pointerActivity && !a.keyHeldFromBefore
}

/** Whether a click is the pointer `armedId`'s: it is when it names no pointer (a mouse event, or a key's click). */
export function clickOfPointer(event: Event, armedId: number): boolean {
  const id = (event as Partial<PointerEvent>).pointerId
  return typeof id !== "number" || id < 0 || id === armedId
}

/**
 * Whether `el` is what the person sees and presses at its own centre: nothing
 * drawn over it there. Where the browser cannot tell (no layout), it is.
 */
export function elementOnTop(el: Element | null): boolean {
  if (!el) return false
  if (typeof document.elementFromPoint !== "function") return true
  const box = el.getBoundingClientRect()
  const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  return at !== null && el.contains(at)
}

/** Whether a key pressed on Allow activates it: Space (Enter never allows). */
const isSpace = (e: KeyboardEvent) => e.key === " " || e.key === "Spacebar"
/** The keys that only move the focus: they start nothing over and arm nothing, so the dialog can be used by keyboard. */
const movesFocus = (e: KeyboardEvent) => e.key === "Tab" || e.key === "Shift"
const keyIdOf = (e: KeyboardEvent): string => e.code || e.key

/** The presses as the dialog keeps them, each read when an activation comes. */
export interface PressRefs {
  /** Allow works now, as the presses read it: false from the moment the wait starts over. */
  readonly ready: RefObject<boolean>
  readonly armed: RefObject<ArmedPress | null>
  readonly keys: RefObject<KeysHeld>
  /** The pointers down now, by id, from the moment the dialog is on screen (one seen moving with a button down counts). */
  readonly pointers: RefObject<ReadonlySet<number>>
  readonly pointerActivity: RefObject<boolean>
  /** The latest mousedown came on Allow in this ready period (read, and cleared, by Allow's click). */
  readonly mouseArmed: RefObject<boolean>
  /** The focus came to Allow in this ready period by the person's Tab or press, and is still on it. */
  readonly focusArrived: RefObject<boolean>
}

/** What the dialog's presses gate on: whether Allow works now, and a restart of the wait, for a click refused as it comes. */
export interface AllowGate {
  readonly steady: boolean
  readonly restart: () => void
}

/**
 * Whether Allow works: the panel on screen and its window focused, the focus
 * inside `dialog`, and Allow drawn on top at its centre, for `ms` with nothing
 * pressed, under `restartKey` (the amount, and whether a limit is being sent:
 * Allow never works in the same moment either changes). The wait starts over
 * on hide, blur, the focus leaving the dialog or coming back to it, Allow
 * covered as it would begin to work, a layout change, a new `restartKey`, any press or key before
 * Allow works (on Allow too, so pressing again and again where Allow appears
 * never gets through), a pointer let go or cancelled before Allow works, and
 * once it works, any press elsewhere and any key but Tab or Shift (which only
 * move the focus) and a Space that may arm.
 *
 * Every restart resets what `press` holds of the ready period: nothing stays
 * armed, the focus has not come to Allow in it, every key down counts as from
 * before, and pointer activity is whether a pointer is still down. Allow's
 * own press arms only inside a ready period: a pointer press on it, or Space
 * on it once the focus came to it in that period by the person's Tab or press
 * on Allow, not by a script (a held Space's repeats leave it as it was).
 * Hidden or blurred, the keys and pointers held are forgotten: a release never
 * seen blocks nothing for good. Which pointers were down as the dialog opened is not known:
 * one seen moving with a button down, or let go, that was never seen pressed
 * counts as held from before.
 */
export function useAllowPress(
  ms: number,
  port: RunPort,
  allow: RefObject<HTMLElement | null>,
  dialog: RefObject<HTMLElement | null>,
  restartKey: string,
  press: PressRefs,
): AllowGate {
  // The key the wait last ran out under: Allow works only while it is still the key now.
  const [steadyKey, setSteadyKey] = useState<string | null>(null)
  const restartRef = useRef<() => void>(() => {})
  useEffect(() => {
    const { ready, armed, keys, pointers, pointerActivity, mouseArmed, focusArrived } = press
    let timer: ReturnType<typeof setTimeout> | null = null
    let live = true
    const inDialog = (node: EventTarget | null) => node instanceof Node && dialog.current?.contains(node) === true
    // The panel's window focused (the focus in the editor's page is not), and the focus inside the dialog in it.
    const canWait = () => document.visibilityState === "visible" && document.hasFocus() && port.panelShown() && inDialog(document.activeElement)
    let focusInside = inDialog(document.activeElement)
    // The person's Tab, or press on Allow, in this ready period: the next focus arrival is theirs, not a script's.
    let focusIntent = false
    const check = () => {
      ready.current = false
      armed.current = null
      mouseArmed.current = false
      focusArrived.current = false
      focusIntent = false
      // Every key down now was pressed before the next ready period.
      keys.current = new Map([...keys.current].map(([id, key]) => [id, { ...key, beforeReady: true }]))
      pointerActivity.current = pointers.current.size > 0
      if (timer) clearTimeout(timer)
      timer = null
      setSteadyKey(null)
      if (canWait()) {
        timer = setTimeout(() => {
          timer = null
          // Still focused, and Allow not covered as it would begin to work: else the wait starts over.
          if (!canWait() || !elementOnTop(allow.current)) {
            check()
            return
          }
          armed.current = null
          mouseArmed.current = false
          setSteadyKey(restartKey)
        }, ms)
      }
    }
    restartRef.current = check
    const onAllow = (e: Event) => allow.current?.contains(e.target as Node) === true
    const keyDown = (e: KeyboardEvent) => {
      const id = keyIdOf(e)
      const known = keys.current.get(id)
      // A key's repeats keep what its first keydown was; a repeat of a key never seen pressed began before.
      if (!known || known.released) keys.current = new Map(keys.current).set(id, { beforeReady: !ready.current || e.repeat, enter: e.key === "Enter", released: false })
      if (ready.current) {
        if (movesFocus(e)) {
          armed.current = null
          if (e.key === "Tab") focusIntent = true
          return
        }
        if (isSpace(e) && onAllow(e)) {
          // A held Space's repeats leave the press as its first keydown made it.
          if (e.repeat && armed.current?.by === "space") return
          if (!e.repeat && focusArrived.current) {
            armed.current = { by: "space" }
            return
          }
        }
      }
      check()
    }
    const keyUp = (e: KeyboardEvent) => {
      const id = keyIdOf(e)
      const was = keys.current.get(id) ?? { beforeReady: true, enter: e.key === "Enter", released: false }
      keys.current = new Map(keys.current).set(id, { ...was, released: true })
      setTimeout(() => {
        const now = keys.current.get(id)
        if (!now?.released) return
        const rest = new Map(keys.current)
        rest.delete(id)
        keys.current = rest
      }, 0)
    }
    const pointerDown = (e: PointerEvent) => {
      pointers.current = new Set(pointers.current).add(e.pointerId)
      if (ready.current && onAllow(e)) {
        armed.current = { by: "pointer", pointerId: e.pointerId }
        focusIntent = true
      } else check()
      pointerActivity.current = true
    }
    // A pointer seen moving with a button down that was never seen pressed was held from before the dialog opened.
    const pointerMove = (e: PointerEvent) => {
      if (e.buttons === 0) return
      if (!pointers.current.has(e.pointerId)) pointers.current = new Set(pointers.current).add(e.pointerId)
      pointerActivity.current = true
    }
    const pointerUp = (e: PointerEvent) => {
      const rest = new Set(pointers.current)
      rest.delete(e.pointerId)
      pointers.current = rest
      if (!ready.current) check()
      pointerActivity.current = true
    }
    const pointerCancel = (e: PointerEvent) => {
      const was = armed.current
      if (was?.by === "pointer" && was.pointerId === e.pointerId) armed.current = null
      pointerUp(e)
    }
    const mouseDown = (e: MouseEvent) => {
      mouseArmed.current = ready.current && onAllow(e)
    }
    const focusIn = (e: FocusEvent) => {
      const inside = inDialog(e.target)
      // The focus left the dialog, or came back to it: the wait starts over.
      if (inside !== focusInside) {
        focusInside = inside
        check()
        return
      }
      if (!inside) return
      focusArrived.current = ready.current && onAllow(e) && focusIntent
      focusIntent = false
    }
    const focusOut = (e: FocusEvent) => {
      if (onAllow(e)) {
        focusArrived.current = false
        if (armed.current?.by === "space") armed.current = null
      }
      // Gone from the dialog to nothing it can see (another frame, the page): read once the focus has settled.
      if (inDialog(e.target)) {
        setTimeout(() => {
          if (!live || !focusInside || inDialog(document.activeElement)) return
          focusInside = false
          check()
        }, 0)
      }
    }
    // An activation of Allow before it works starts the wait over (one with no pointer has no press of its own).
    const clicked = (e: Event) => {
      if (!onAllow(e)) mouseArmed.current = false
      else if (!ready.current) check()
    }
    // Hidden or blurred, a release may never be seen: what was held is forgotten (a key let go later counts as from
    // before, a pointer let go later as pointer activity).
    const lost = () => {
      keys.current = new Map()
      pointers.current = new Set()
      check()
    }
    check()
    const unwatch = port.subscribe(check)
    window.addEventListener("focus", check)
    window.addEventListener("blur", lost)
    window.addEventListener("resize", check)
    document.addEventListener("visibilitychange", lost)
    document.addEventListener("pointerdown", pointerDown, true)
    document.addEventListener("pointermove", pointerMove, true)
    document.addEventListener("pointerup", pointerUp, true)
    document.addEventListener("pointercancel", pointerCancel, true)
    document.addEventListener("mousedown", mouseDown, true)
    document.addEventListener("focusin", focusIn, true)
    document.addEventListener("focusout", focusOut, true)
    document.addEventListener("keydown", keyDown, true)
    document.addEventListener("keyup", keyUp, true)
    document.addEventListener("click", clicked, true)
    return () => {
      live = false
      if (timer) clearTimeout(timer)
      unwatch()
      window.removeEventListener("focus", check)
      window.removeEventListener("blur", lost)
      window.removeEventListener("resize", check)
      document.removeEventListener("visibilitychange", lost)
      document.removeEventListener("pointerdown", pointerDown, true)
      document.removeEventListener("pointermove", pointerMove, true)
      document.removeEventListener("pointerup", pointerUp, true)
      document.removeEventListener("pointercancel", pointerCancel, true)
      document.removeEventListener("mousedown", mouseDown, true)
      document.removeEventListener("focusin", focusIn, true)
      document.removeEventListener("focusout", focusOut, true)
      document.removeEventListener("keydown", keyDown, true)
      document.removeEventListener("keyup", keyUp, true)
      document.removeEventListener("click", clicked, true)
    }
  }, [ms, port, allow, dialog, restartKey, press])
  return { steady: steadyKey === restartKey, restart: () => restartRef.current() }
}
