/**
 * The presses the agent-run limit dialog's Allow reads: when Allow works (the
 * dialog on screen and focused for a while with nothing pressed), and whether
 * an activation of it is one the person meant (`activationMeant`). The agent
 * decides when the dialog opens, so a press the person was already making must
 * never land on Allow: not one held from before Allow worked, not one with
 * another pointer still down from before, not Enter, not a page script's.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import type { LimitState, RunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import { isModifier, type Engagement, type PanelPresence } from "./panel-presence"

/** A key down now: whether it was pressed before Allow worked (or the wait started over while it was down), and whether it is Enter. */
export interface KeyHeld {
  readonly beforeReady: boolean
  readonly enter: boolean
  /** Let go: kept until the click its release makes (Space on a button) has been read. */
  readonly released: boolean
}
export type KeysHeld = ReadonlyMap<string, KeyHeld>

/**
 * The press on Allow that began while Allow worked: a pointer's (by its id, and
 * whether that pointer was then let go on Allow with nothing else in between),
 * or Space.
 */
export type ArmedPress = { readonly by: "pointer"; readonly pointerId: number; readonly releasedOnAllow: boolean } | { readonly by: "space" }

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
  /**
   * The armed pointer was let go on Allow in this ready period, and nothing came
   * between that and this click: no other pointer, key, click or restart. The
   * click itself may name another pointer (one browser's tap is clicked as a mouse).
   */
  readonly armedReleasedOnAllow: boolean
  /** A pointer is down now other than the armed press. */
  readonly otherPointerDown: boolean
  /** Any pointer was pressed, let go, cancelled or moved with a button down since the wait last started over, or was down as it did. */
  readonly pointerActivity: boolean
  /** This click's own mousedown came on Allow in this ready period. */
  readonly mouseDownOnAllowWhileReady: boolean
  /** Enter is down, or was just let go. */
  readonly enterHeld: boolean
  /** A key pressed before this ready period is down, or was just let go (a modifier alone never counts). */
  readonly keyHeldFromBefore: boolean
}

/**
 * Whether an activation of Allow is one the person meant. A ready period is
 * the time from Allow beginning to work until the wait next starts over; every
 * fact below is reset by that restart (and the start of a ready period forgets
 * every press and focus arrival before it), and an activation's beginning (a
 * press, a focus arriving) and its click must both fall inside one ready
 * period. Allowed only when the first line holds, and then the line for its
 * kind:
 *
 *   always                       ready, trusted, no Enter held, no other pointer down           else refused
 *   detail > 0, pointer armed    the armed pointer (its press began on Allow in this ready period) was let go on
 *                                Allow, and this click is the next thing after it: no other pointer, key, click or
 *                                restart in between (the click's own pointer id is not read)
 *   detail > 0, Space armed      refused
 *   detail > 0, nothing armed    a screen reader's click sent as mouse events (one browser's way): its own
 *                                mousedown came on Allow in this ready period, no pointer activity since the
 *                                wait last started over, and no key held from before
 *   detail = 0, a press armed    allowed (Space pressed with the focus come to Allow in this ready period;
 *                                or a browser's own pointer press for a screen reader)
 *   detail = 0, nothing armed    no pointer activity since the wait last started over, and no key held from before
 *
 * A person's mouse, finger or pen sends pointer events, so its click is judged by the armed press. A modifier key
 * alone (Shift, Control, Alt/Option, Meta/Command, CapsLock, Fn) is no key here: it starts nothing over, arms
 * nothing, and is never held from before, so a screen reader's chords work.
 */
export function activationMeant(a: Activation): boolean {
  if (!a.ready || !a.trusted || a.enterHeld || a.otherPointerDown) return false
  if (a.detail > 0) {
    if (a.armed === "pointer") return a.armedReleasedOnAllow
    if (a.armed === "space") return false
    return a.mouseDownOnAllowWhileReady && !a.pointerActivity && !a.keyHeldFromBefore
  }
  if (a.armed !== null) return true
  return !a.pointerActivity && !a.keyHeldFromBefore
}

/**
 * Whether `el` is what the person sees and presses at its own centre: nothing
 * drawn over it there. A centre outside the window is not seen (a browser finds
 * nothing there). Where the browser cannot tell (no layout), it is. Allow is read
 * this way: half scrolled out of the panel, it is not the Allow the person sees.
 */
export function elementOnTop(el: Element | null): boolean {
  if (!el) return false
  if (typeof document.elementFromPoint !== "function") return true
  const box = el.getBoundingClientRect()
  const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
  return at !== null && el.contains(at)
}

/**
 * Whether the part of `el` inside the window is on top at its own centre: for an
 * element taller than the window (the dialog's card, scrolled), whose centre can
 * be out of view while the person sees it. Nothing of it in view: not on top.
 * Where the browser cannot tell (no layout), it is.
 */
export function shownPartOnTop(el: Element | null): boolean {
  if (!el) return false
  if (typeof document.elementFromPoint !== "function") return true
  const box = el.getBoundingClientRect()
  const left = Math.max(box.left, 0)
  const right = Math.min(box.right, window.innerWidth)
  const top = Math.max(box.top, 0)
  const bottom = Math.min(box.bottom, window.innerHeight)
  if (right <= left || bottom <= top) return false
  const at = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
  return at !== null && el.contains(at)
}

/** Whether a pointer let go at `e` was over `el` there (a finger is held to the element it pressed, wherever it ends). */
function letGoOver(el: Element | null, e: PointerEvent): boolean {
  if (!el || !(e.target instanceof Node) || !el.contains(e.target)) return false
  if (typeof document.elementFromPoint !== "function") return true
  const at = document.elementFromPoint(e.clientX, e.clientY)
  return at !== null && el.contains(at)
}

/**
 * Whether this browser tells whether an element is drawn unhidden by anything
 * over it, the page around the panel included (IntersectionObserver v2). Never throws.
 */
export function visibilityObservable(): boolean {
  try {
    return typeof IntersectionObserver === "function" && typeof IntersectionObserverEntry === "function" && "isVisible" in IntersectionObserverEntry.prototype
  } catch {
    return false
  }
}

/** Whether a key pressed on Allow activates it: Space (Enter never allows). */
const isSpace = (e: KeyboardEvent) => e.key === " " || e.key === "Spacebar"
/** The key that only moves the focus: it starts nothing over and arms nothing, so the dialog can be used by keyboard. */
const movesFocus = (e: KeyboardEvent) => e.key === "Tab"
const keyIdOf = (e: KeyboardEvent): string => e.code || e.key
const limitWords = (limit: LimitState | null) => (limit ? `${limit.set}|${limit.credits}|${limit.spent}|${limit.left}` : "")

/** The presses as the dialog keeps them, each read when an activation comes. */
export interface PressRefs {
  /** Allow works now, as the presses read it: set only as a ready period starts (Allow drawn working), false from the moment the wait starts over. */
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

/** What the presses ask of the dialog itself. */
export interface DialogLayer {
  /** Open and modal now (in the browser's top layer, the rest of the panel inert); where the browser has no modal dialogs, open. */
  modal(): boolean
  /**
   * The person's first press, click or key inside the panel since its window had the focus: a dialog shown without the
   * focus is made modal. `pressing`: a pointer is still down. `by`: what engaged them (`Engagement`).
   */
  engage(pressing: boolean, by: Engagement): void
  /** The focus leaves `from` for the dialog itself; the next Tab brings it back to `from` (a fresh arrival). */
  focusHome(from: HTMLElement): void
}

/**
 * Why Allow does not work yet, as the dialog says it: the person has not pressed, clicked or typed in the panel since
 * it last got the focus (`person`); the browser has said for a while that something covers or dims Allow (`cover`,
 * only where the browser can tell); or the wait has run long enough to be read and has a while to go (`moment`).
 * Nothing to say: null. Only the presses' own state decides it; it never starts the wait over.
 */
export type AllowWait = "person" | "cover" | "moment" | null

/** How long the wait runs before the dialog says Allow works in a moment, and how long it must still have to go then. */
export const MOMENT_SAID_AFTER_MS = 350
export const MOMENT_SAID_FOR_MS = 200
/** How long the browser must have said something covers or dims Allow before the dialog says so. */
export const COVER_SAID_AFTER_MS = 2_000

/** What the dialog's presses gate on: whether Allow is drawn working, a restart of the wait, and whether Allow is seen unhidden. */
export interface AllowGate {
  readonly steady: boolean
  readonly restart: () => void
  /** Allow is drawn with nothing over it, the page around the panel included, where the browser can tell; true where it cannot. */
  readonly visible: () => boolean
  /** Why Allow does not work yet: read only while it does not (`steady` false). */
  readonly waitingFor: AllowWait
}

export interface AllowPressOptions {
  /** How long the dialog must be on screen and focused, with nothing pressed, before Allow works. */
  readonly ms: number
  readonly port: RunPort
  readonly allow: RefObject<HTMLElement | null>
  readonly dialog: RefObject<HTMLElement | null>
  /** The amount, and whether a limit is being sent: Allow never works in the same moment either changes. */
  readonly restartKey: string
  /** Allow can work at all: an amount is chosen and no limit is being sent. */
  readonly enabled: boolean
  readonly press: PressRefs
  readonly layer: DialogLayer
  /**
   * Whether the person is at work in the panel itself (`PanelPresence`): until they press, click or type inside it
   * since its window last had the focus, the wait does not start, and that first input only starts it.
   */
  readonly presence: PanelPresence
}

/**
 * Whether Allow works: the panel on screen and its window focused, the person
 * at work in the panel itself (`presence`), the dialog open and modal, the
 * focus inside it, and Allow drawn on top at its centre (and, where the browser
 * can tell, not hidden by anything the page around the panel draws), for `ms`
 * with nothing pressed, under `restartKey`. The wait starts over on hide, blur,
 * the focus leaving the dialog or coming back to it, Allow covered or hidden as
 * it would begin to work, the page saying again what is on screen, the session's
 * limit changing, a new `restartKey`, any press, click or key before Allow works
 * (on Allow too, so pressing again and again where Allow appears never gets
 * through), a pointer let go or cancelled before Allow works, and once it works,
 * any press elsewhere and any key but Tab (which only moves the focus) and a
 * Space that may arm. Nothing else the agent does (a video added, a session
 * re-said) starts it over.
 *
 * Every restart resets what `press` holds of the ready period: nothing stays
 * armed, the focus has not come to Allow in it, every key down counts as from
 * before, and pointer activity is whether a pointer is still down. Allow's
 * own press arms only inside a ready period: a pointer press on it, or Space
 * on it once the focus came to it in that period by the person's Tab or press
 * on Allow, not by a script (a held Space's repeats leave it as it was). As a
 * ready period starts, every press and focus arrival before it is forgotten
 * again, and a focus already on Allow moves to the dialog itself (the next Tab
 * brings it back). Hidden or blurred, the keys and pointers held are forgotten:
 * a release never seen blocks nothing for good. Which pointers were down as the
 * dialog opened is not known: one seen moving with a button down, or let go,
 * that was never seen pressed counts as held from before.
 */
export function useAllowPress({ ms, port, allow, dialog, restartKey, enabled, press, layer, presence }: AllowPressOptions): AllowGate {
  // The key the wait last ran out under, and the restart (its generation) it ran out after: Allow works only while both
  // are still current. A restart clears this too, but that update can be drawn later than a render that comes before it
  // (one the panel makes at a higher priority, as a store it reads changes): such a render still shows the ready period
  // found before the restart, and the generation is what keeps it from beginning.
  const [steady, setSteady] = useState<{ readonly key: string; readonly gen: number } | null>(null)
  /** Bumped by every restart: a ready period the timer found counts only while no restart came after it. */
  const gen = useRef(0)
  const [waitingFor, setWaitingFor] = useState<AllowWait>(() => (presence.engaged() ? null : "person"))
  const restartRef = useRef<() => void>(() => {})
  const beginRef = useRef<() => void>(() => {})
  const keyRef = useRef(restartKey)
  const enabledRef = useRef(enabled)
  const layerRef = useRef(layer)
  /** Whether the page around the panel draws nothing over Allow; null where the browser cannot tell. */
  const visibleRef = useRef<boolean | null>(null)
  useLayoutEffect(() => {
    enabledRef.current = enabled
    layerRef.current = layer
  })
  // A new amount, or a limit being sent: the wait starts over before anything is drawn.
  useLayoutEffect(() => {
    if (keyRef.current === restartKey) return
    keyRef.current = restartKey
    restartRef.current()
  }, [restartKey])
  // Allow works from the moment it is drawn working, for the ready period the timer found (no restart since), once.
  useLayoutEffect(() => {
    if (steady !== null && steady.key === restartKey && steady.gen === gen.current && !press.ready.current) beginRef.current()
  })
  useEffect(() => {
    const { ready, armed, keys, pointers, pointerActivity, mouseArmed, focusArrived } = press
    let timer: ReturnType<typeof setTimeout> | null = null
    let live = true
    const inDialog = (node: EventTarget | null) => node instanceof Node && dialog.current?.contains(node) === true
    const seen = () => visibleRef.current !== false
    // The panel's window focused (the focus in the editor's page is not), the person engaged with it, the dialog modal, and the focus inside it.
    const allButSeen = () =>
      enabledRef.current &&
      presence.engaged() &&
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      port.panelShown() &&
      layerRef.current.modal() &&
      inDialog(document.activeElement)
    const canWait = () => allButSeen() && seen()
    // What the dialog says of the wait (`AllowWait`): read from the presses, never a reason to start the wait over.
    let said: AllowWait = presence.engaged() ? null : "person"
    let sayTimer: ReturnType<typeof setTimeout> | null = null
    /** Since when the wait has run, restarts in it included; and when it runs out, as it now stands. */
    let waitingSince: number | null = null
    let dueAt = 0
    /** Since when only the browser's word that Allow is covered or dimmed has kept the wait from running. */
    let coveredSince: number | null = null
    /**
     * The wait last ran out with Allow not on top (scrolled out of view, or something of the panel's own over it): it
     * starts over, but waiting alone will not make Allow work, so nothing is said of a moment. Until the next restart.
     */
    let notOnTop = false
    /** The browser says Allow is in view but not seen unhidden: something covers or dims it (not merely scrolled out of view). */
    let coveredInView = false
    const say = (what: AllowWait) => {
      if (what === said) return
      said = what
      setWaitingFor(what)
    }
    // Read as the wait starts over or cannot run (`check`), and again when what it waits for is due: every change of
    // what it reads comes through `check`. A ready period's start ends the wait it read (the timer's own callback).
    const judge = () => {
      if (sayTimer) clearTimeout(sayTimer)
      sayTimer = null
      const now = performance.now()
      waitingSince = timer === null || notOnTop ? null : (waitingSince ?? now)
      // The wait cannot run though all else holds: Allow is in view, but the browser says something covers or dims it.
      coveredSince = timer === null && allButSeen() && coveredInView ? (coveredSince ?? now) : null
      const sayAt = (at: number, what: AllowWait) => {
        if (now >= at) {
          say(what)
          return
        }
        say(null)
        sayTimer = setTimeout(judge, at - now)
      }
      if (!presence.engaged()) say("person")
      // Said once the wait has run long enough to be read, while it still has a while to go (a restart gives it a whole wait again).
      else if (waitingSince !== null) sayAt(waitingSince + MOMENT_SAID_AFTER_MS, dueAt - now >= MOMENT_SAID_FOR_MS ? "moment" : null)
      else if (coveredSince !== null) sayAt(coveredSince + COVER_SAID_AFTER_MS, "cover")
      else say(null)
    }
    let focusInside = inDialog(document.activeElement)
    // The person's Tab, or press on Allow, in this ready period: the next focus arrival is theirs, not a script's.
    let focusIntent = false
    const forgetPeriod = () => {
      armed.current = null
      mouseArmed.current = false
      focusArrived.current = false
      focusIntent = false
    }
    const check = () => {
      gen.current += 1
      notOnTop = false
      ready.current = false
      forgetPeriod()
      // Every key down now was pressed before the next ready period.
      keys.current = new Map([...keys.current].map(([id, key]) => [id, { ...key, beforeReady: true }]))
      pointerActivity.current = pointers.current.size > 0
      if (timer) clearTimeout(timer)
      timer = null
      setSteady(null)
      if (canWait()) {
        dueAt = performance.now() + ms
        timer = setTimeout(() => {
          timer = null
          // Still focused, and Allow neither covered nor hidden as it would begin to work: else the wait starts over.
          if (!canWait()) {
            check()
            return
          }
          if (!elementOnTop(allow.current)) {
            check()
            notOnTop = true
            judge()
            return
          }
          setSteady({ key: keyRef.current, gen: gen.current })
          waitingSince = null
        }, ms)
      }
      judge()
    }
    restartRef.current = check
    // A ready period starts: nothing from before it is armed or arrived, and a focus that came to Allow before it leaves Allow.
    beginRef.current = () => {
      forgetPeriod()
      ready.current = true
      const el = allow.current
      if (el && el.contains(document.activeElement)) layerRef.current.focusHome(el)
    }
    const onAllow = (e: Event) => allow.current?.contains(e.target as Node) === true
    const keyDown = (e: KeyboardEvent) => {
      if (isModifier(e)) return
      const id = keyIdOf(e)
      const known = keys.current.get(id)
      // A key's repeats keep what its first keydown was; a repeat of a key never seen pressed began before.
      if (!known || known.released) keys.current = new Map(keys.current).set(id, { beforeReady: !ready.current || e.repeat, enter: e.key === "Enter", released: false })
      if (ready.current) {
        if (movesFocus(e)) {
          armed.current = null
          focusIntent = true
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
      if (isModifier(e)) return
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
        armed.current = { by: "pointer", pointerId: e.pointerId, releasedOnAllow: false }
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
      const was = armed.current
      if (!ready.current) check()
      else if (was?.by === "pointer") {
        // The armed pointer let go on Allow: its click may follow (by whatever pointer id the browser gives it). Let go
        // elsewhere, or another pointer let go meanwhile (one still down refuses the click as another pointer down): no press.
        armed.current = was.pointerId === e.pointerId && letGoOver(allow.current, e) ? { ...was, releasedOnAllow: true } : null
      }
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
    // An activation of Allow before it works starts the wait over (one with no pointer has no press of its own); any other
    // click is an activation of something else: nothing stays armed for Allow across it.
    const clicked = (e: Event) => {
      if (!onAllow(e)) {
        mouseArmed.current = false
        armed.current = null
      } else if (!ready.current) check()
    }
    // Hidden or blurred, a release may never be seen: what was held is forgotten (a key let go later counts as from
    // before, a pointer let go later as pointer activity).
    const lost = () => {
      keys.current = new Map()
      pointers.current = new Set()
      check()
    }
    // Where the browser can tell, Allow is not seen until it says so, and every change starts the wait over.
    let observer: IntersectionObserver | null = null
    visibleRef.current = null
    const target = allow.current
    if (target && visibilityObservable()) {
      try {
        visibleRef.current = false
        observer = new IntersectionObserver(
          (entries) => {
            const latest = entries[entries.length - 1] as (IntersectionObserverEntry & { readonly isVisible?: boolean }) | undefined
            if (!live || !latest) return
            const now = latest.isVisible === true
            const covered = latest.isIntersecting && !now
            if (now === visibleRef.current && covered === coveredInView) return
            visibleRef.current = now
            coveredInView = covered
            check()
          },
          { trackVisibility: true, delay: 100 } as IntersectionObserverInit,
        )
        observer.observe(target)
      } catch {
        // It cannot tell after all: the page's word on whether the panel is shown stands, as where it never could.
        observer = null
        visibleRef.current = null
      }
    }
    check()
    // The person's first pointer press, click (a screen reader's has no press) or key inside the panel since its window had
    // the focus, or the window losing it (`presence`, read before anything in the page sees the input): a dialog shown
    // without the focus is made modal, and the wait starts over, so that first input never arms or allows.
    const unwatchPresence = presence.subscribe(() => {
      if (presence.engaged()) layerRef.current.engage(presence.engagedByPress(), presence.engagedBy())
      check()
    })
    // What the dialog shows changes only with the page's layout or the session's limit: nothing else the agent does restarts the wait.
    let limitSeen = limitWords(port.limit())
    const unwatchLimit = port.subscribe(() => {
      const now = limitWords(port.limit())
      if (now === limitSeen) return
      limitSeen = now
      check()
    })
    const unwatchLayout = port.onLayout(check)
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
      if (sayTimer) clearTimeout(sayTimer)
      observer?.disconnect()
      unwatchPresence()
      unwatchLimit()
      unwatchLayout()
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
  }, [ms, port, allow, dialog, press, presence])
  return { steady: steady !== null && steady.key === restartKey, restart: () => restartRef.current(), visible: () => visibleRef.current !== false, waitingFor }
}
