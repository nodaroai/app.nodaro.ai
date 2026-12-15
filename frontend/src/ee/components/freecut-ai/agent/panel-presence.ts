import { isTrustedEvent } from "./event-trust"

const MODIFIERS = new Set(["Shift", "Control", "Alt", "AltGraph", "Meta", "OS", "CapsLock", "Fn", "FnLock"])
/** A modifier alone: nothing the person did in the panel (a screen reader's chords, Option+Tab). The key pressed with it is read as usual. */
export const isModifier = (e: KeyboardEvent) => MODIFIERS.has(e.key)

/**
 * Whether the person is at work in the panel itself: they pressed, clicked or
 * typed inside the panel's own document while its window had the focus, since
 * it last got it. Only the browser's own input counts (`isTrustedEvent`): a
 * pointer press, a key (a modifier alone, or a held key's repeat, is not one),
 * or a click that is not a key's own (a key's click comes while it is down or
 * as it is let go; a screen reader's click comes with no key and no press).
 * The focus alone never counts: the page around the panel can give the panel's
 * window the focus by a script, while the person's pointer rests wherever that
 * page put the panel. An input made while the window did not have the focus
 * counts only when the focus comes with it, as a real press brings it: before
 * the window's next task. The window losing the focus, or the page being
 * hidden, ends it; the window getting the focus starts a new period, in which
 * only the person's next press, click or key engages them.
 */
/** What engaged the person: a pointer press, a click (a screen reader's, or one whose press was made without the focus), or a key. */
export type Engagement = "press" | "click" | "key"
const engagementOf = (e: Event): Engagement => (e.type === "pointerdown" ? "press" : e.type === "click" ? "click" : "key")

export interface PanelPresence {
  engaged(): boolean
  /** What engaged them, while they are. */
  engagedBy(): Engagement
  /** Whether a pointer was still down as they became engaged: the press that engaged them has yet to be let go. */
  engagedByPress(): boolean
  /** Called each time the person becomes engaged (inside the input that engaged them, before the page sees it), or stops being. */
  subscribe(listener: () => void): () => void
}

const presences = new WeakMap<Window, PanelPresence>()

/**
 * The panel window's presence, watched from the first call on (the panel calls it as it starts, before any dialog
 * exists). Its listeners are on the window, in the capture phase: each input is read here before anything in the page
 * sees it.
 */
export function panelPresence(win: Window = window): PanelPresence {
  const known = presences.get(win)
  if (known) return known
  let engaged = false
  let byPress = false
  let by: Engagement = "key"
  /**
   * The person made an input while the window did not have the focus, and the window's next task has not come yet (a
   * zero-delay timer set at the input ends it). A press that brings the focus brings it inside the press's own task:
   * where the browser tells the window (its focus event), the press counts then; where it does not, the press's
   * click, made with the focus, is what counts. A script cannot make this last longer than that one task. What it was.
   */
  let unfocusedInput: Engagement | null = null
  /** The pointers down now, as this window saw them pressed. */
  const pointersDown = new Set<number>()
  /** The keys down now (a modifier alone aside), as this window saw them; a key let go stays until its release's click (Space on a button) has been read. */
  const held = new Set<string>()
  const listeners = new Set<() => void>()
  const tell = () => {
    for (const listener of [...listeners]) listener()
  }
  const become = (how: Engagement) => {
    engaged = true
    byPress = pointersDown.size > 0
    by = how
    tell()
  }
  const engage = (e: Event) => {
    if (engaged || !isTrustedEvent(e)) return
    if (win.document.hasFocus()) {
      become(engagementOf(e))
      return
    }
    unfocusedInput = engagementOf(e)
    setTimeout(() => {
      unfocusedInput = null
    }, 0)
  }
  const lose = () => {
    held.clear()
    pointersDown.clear()
    if (!engaged) return
    engaged = false
    tell()
  }
  win.addEventListener(
    "pointerdown",
    (e) => {
      pointersDown.add(e.pointerId)
      engage(e)
    },
    true,
  )
  const letGo = (e: PointerEvent) => {
    pointersDown.delete(e.pointerId)
  }
  win.addEventListener("pointerup", letGo, true)
  win.addEventListener("pointercancel", letGo, true)
  // A key's own click (a held Enter's repeats each click the button the focus is on) is the key's, not the person's click.
  win.addEventListener(
    "click",
    (e) => {
      if (held.size === 0) engage(e)
    },
    true,
  )
  win.addEventListener(
    "keydown",
    (e) => {
      if (isModifier(e)) return
      held.add(e.code || e.key)
      if (!e.repeat) engage(e)
    },
    true,
  )
  win.addEventListener(
    "keyup",
    (e) => {
      const id = e.code || e.key
      setTimeout(() => {
        held.delete(id)
      }, 0)
    },
    true,
  )
  // The window's own focus and blur: an element's do not bubble, so outside the capture phase only the window's reach here.
  win.addEventListener("focus", () => {
    const came = unfocusedInput
    if (came === null) {
      lose()
      return
    }
    unfocusedInput = null
    become(came)
  })
  win.addEventListener("blur", lose)
  win.document.addEventListener("visibilitychange", () => {
    if (win.document.visibilityState !== "visible") lose()
  })
  const presence: PanelPresence = {
    engaged: () => engaged,
    engagedByPress: () => byPress,
    engagedBy: () => by,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  presences.set(win, presence)
  return presence
}
