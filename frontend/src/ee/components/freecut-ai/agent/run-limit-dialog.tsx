/**
 * The person's say-so before an agent spends their credits: the app asks to
 * run Edit with AI, and its run does not fit the session's spending limit (or
 * none is set yet). The dialog names the app (as text, in its own `<bdi>`),
 * says what the run will do (the change in the picture and the music as the
 * agent wrote them, set off as the app's words, since that is what runs) and
 * what it is priced at (the server's figures), and lets the person allow a
 * limit for the session that covers it: one of three quick choices, or any
 * amount they type in the unit they see. The next runs this app starts within
 * it begin without asking again. "Not now" declines the run, with nothing
 * charged; so does Escape on a dialog the person sees, and the browser closing
 * the dialog itself (a back gesture).
 *
 * The agent decides when this opens, so it must not be possible to time it
 * under a press the person was already making: Allow works only once the
 * dialog has been on screen with the panel focused for half a second, and the
 * wait starts over whenever it is hidden or loses focus, the page's layout
 * changes, the amount changes or a limit is sent, the person presses, clicks
 * or types anywhere before Allow works (on Allow too), or once it works
 * presses elsewhere or types anything but Tab (which only moves the focus). An
 * activation allows only when its beginning and its click fall in one such
 * ready period: a pointer press begun on Allow in it and let go on Allow, or
 * Space with the focus come to Allow in it. An activation with no pointer (what
 * a screen reader or voice control sends, or one browser's screen reader as
 * mouse events on Allow) allows while Allow works when no pointer has been
 * active and no key from before is down since the wait last started over; one
 * before Allow works starts the wait over. A click a page script made never
 * allows. The rule is `activationMeant` (`allow-press.ts`).
 *
 * Opening never takes the focus from the page around the panel: when the
 * panel's window did not have it, the dialog is shown on top without the focus
 * (a manual popover), and Allow cannot begin to work until the person has
 * pressed, clicked or typed inside the panel (that first press is never Allow's
 * and starts the wait over); the dialog becomes modal then. A press or click
 * that makes it modal only wakes it: it chooses, types and answers nothing. The focus goes to
 * the dialog itself, never to "Not now" or Allow, so a stray Space or Enter
 * presses nothing; Enter never allows. The rest of the panel is inert while it
 * is open, every Tab is the dialog's own, and the focus goes back where it was
 * when it closes, if the panel still has the focus.
 *
 * Under the buttons, one line says why Allow does not work yet (the person
 * has yet to press, click or type in the panel; the browser says something
 * covers or dims it; it works in a moment), or that it works: shown, and said
 * politely to a screen reader as it changes (`AllowWait`). It is status, not
 * what the person allows: it never starts the wait over, and its space is kept
 * for its longest text, so nothing moves as it changes.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react"
import { ShieldCheck } from "lucide-react"
import { formatNumber, interpolateNodes, useT, type MessageKey } from "@/lib/i18n"
import { creditUnitLabel, creditUnits, creditsOfTypedUnits } from "@/lib/credit-units"
import { ABILITY_NAME } from "@/ee/lib/freecut-ai/abilities"
import { EDIT_STEPS, type EditStep } from "@/ee/lib/freecut-ai/edit-plan"
import type { LimitState, RunPort, ServerQuote } from "@/ee/lib/freecut-ai/agent/run-port"
import { toast } from "sonner"
import { activationMeant, elementOnTop, shownPartOnTop, useAllowPress, type AllowWait, type ArmedPress, type DialogLayer, type KeysHeld } from "./allow-press"
import { isTrustedEvent } from "./event-trust"
import { panelPresence } from "./panel-presence"

/** A run of an agent's waiting for the person. */
export interface WaitingRun {
  readonly runId: string
  readonly quote: ServerQuote
  readonly limit: LimitState
  readonly clientName: string
  /** Starts it, once the server says it is starting. */
  readonly start: () => void
}

/** How long the dialog must be on screen and focused, with nothing else pressed, before Allow works. */
export const ALLOW_DELAY_MS = 500
/** The most a session's limit can be (raw credits; the server's `RUN_LIMIT_MAX`). */
export const LIMIT_MAX = 1_000_000

/** The limits offered: the least that covers the run, and two more runs' worth. */
export function limitChoices(least: number, total: number): number[] {
  const step = Math.max(1, total)
  return [...new Set([least, least + step, least + 4 * step].map((n) => Math.min(LIMIT_MAX, Math.ceil(n))))]
}

/** A limit typed in the unit shown: its whole credits, or why it cannot be one. */
export function typedLimit(text: string, least: number): { readonly credits: number } | { readonly error: "tooLow" | "invalid" } | { readonly error: "notWhole"; readonly step: number } {
  const read = creditsOfTypedUnits(text)
  if ("error" in read) return read.error === "not_whole" ? { error: "notWhole", step: read.step } : { error: "invalid" }
  if (read.credits > LIMIT_MAX) return { error: "invalid" }
  if (read.credits < least) return { error: "tooLow" }
  return { credits: read.credits }
}

/** Whether this browser can show an element in its top layer without moving the focus (a manual popover). Read as the dialog opens. */
const popoverSupported = () => typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function"

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
const isRadio = (el: Element | null): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === "radio" && el.name !== ""

/**
 * A scroll hold: what a browser scrolls by itself is put back, for `ms` at most. `endAt` ends it, a scroll the browser
 * made just before put back first (the release of the press that made the dialog modal); `yieldTo` is the person's own
 * scrolling or moving of the focus, or an assistive technology's: the hold ends at once and puts nothing back.
 */
interface Hold {
  readonly endAt: readonly string[]
  readonly yieldTo: readonly string[]
  readonly ms: number
}
/**
 * As the dialog is shown modal with no press under way (it opens, or a click or key made it modal), for a moment (the
 * browser's own scroll comes within a frame or two): only that scroll is undone, never the person's first wheel,
 * touch, key or press, nor a focus moved after the dialog's own (a screen reader moves it with no input).
 */
const SETTLING: Hold = { endAt: [], yieldTo: ["wheel", "touchstart", "keydown", "pointerdown", "focusin"], ms: 200 }
/** Until the press that made the dialog modal is let go (or a second): it lands where it was aimed. A wheel or touch is the person scrolling. */
const UPGRADING: Hold = { endAt: ["pointerup", "pointercancel"], yieldTo: ["wheel", "touchstart"], ms: 1000 }

/** The waking press let go, or cancelled (a touch that became a scroll): if no click of its own ends the wake, a task later does. */
const WAKE_ENDS = ["pointerup", "pointercancel"] as const

/** How far one line of a wheel that counts in lines scrolls (the card's text is about this tall a line). */
const LINE_PX = 16

/** Whether `el` scrolls (its own overflow says so) and can scroll further down (`dy` > 0) or up (`dy` < 0). */
function canScroll(el: Element, dy: number): boolean {
  const { overflowY } = getComputedStyle(el)
  if (overflowY !== "auto" && overflowY !== "scroll") return false
  return dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : dy < 0 && el.scrollTop > 0
}

/** The first box between `from` and `last` (both included) that a wheel there scrolls further that way, if any. */
function scrollerFor(from: EventTarget | null, last: Element, dy: number): Element | null {
  for (let node = from instanceof Element ? from : null; node; node = node === last ? null : node.parentElement) {
    if (canScroll(node, dy)) return node
  }
  return null
}

/** How far a wheel scrolls `box`, in pixels (a wheel can count in lines, or in pages of the box). */
const wheelPixels = (e: WheelEvent, box: Element) => e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? box.clientHeight : 1)

/** A box that scrolls (the dialog itself, or the part of its card that scrolls) and where it is scrolled. */
type Spot = readonly [HTMLElement, number]

/**
 * Keeps each box scrolled where `spots` says, as `hold` says, and answers how to end it at once. A browser that
 * scrolls a dialog as it focuses it (its own focusing as it is shown modal, the card put in view) can do so after we
 * put it back, a moment later: a dialog opening scrolled past the app's name, or a press that made it modal landing on
 * whatever moved under it.
 */
function holdScroll(spots: readonly Spot[], { endAt, yieldTo, ms }: Hold): () => void {
  const keep = () => {
    for (const [el, top] of spots) if (el.scrollTop !== top) el.scrollTop = top
  }
  const stop = () => {
    clearTimeout(timer)
    for (const [el] of spots) el.removeEventListener("scroll", keep)
    for (const type of endAt) window.removeEventListener(type, end, true)
    for (const type of yieldTo) window.removeEventListener(type, stop, true)
  }
  const end = () => {
    keep()
    stop()
  }
  const timer = setTimeout(stop, ms)
  for (const [el] of spots) el.addEventListener("scroll", keep)
  for (const type of endAt) window.addEventListener(type, end, true)
  for (const type of yieldTo) window.addEventListener(type, stop, true)
  return stop
}

/**
 * Shadows at the top and bottom edges of the part of the card that scrolls, while there is more to scroll that way:
 * painted under its content and covered by the card's own colour where the content ends, so they draw over nothing.
 */
const SCROLL_CUE: CSSProperties = {
  background: [
    "linear-gradient(#14141c 30%, rgb(20 20 28 / 0)) center top / 100% 2.5rem no-repeat local",
    "linear-gradient(rgb(20 20 28 / 0), #14141c 70%) center bottom / 100% 2.5rem no-repeat local",
    "radial-gradient(farthest-side at 50% 0, rgb(255 255 255 / 0.22), rgb(255 255 255 / 0)) center top / 100% 0.875rem no-repeat scroll",
    "radial-gradient(farthest-side at 50% 100%, rgb(255 255 255 / 0.22), rgb(255 255 255 / 0)) center bottom / 100% 0.875rem no-repeat scroll",
  ].join(", "),
}

/**
 * Scrolls `scroller` the least that brings everything from the top of `first` to the bottom of `last` into its view
 * (inside its padding); the top of `first` first, where it cannot all fit.
 */
function bringIntoView(scroller: HTMLElement, first: HTMLElement, last: HTMLElement) {
  const view = scroller.getBoundingClientRect()
  const style = getComputedStyle(scroller)
  const top = view.top + (parseFloat(style.paddingTop) || 0)
  const bottom = view.bottom - (parseFloat(style.paddingBottom) || 0)
  const by = Math.min(Math.max(0, last.getBoundingClientRect().bottom - bottom), first.getBoundingClientRect().top - top)
  if (by !== 0) scroller.scrollTop += by
}

/** What the line under the buttons says: why Allow does not work yet (`AllowWait`), or that it works. */
type Said = Exclude<AllowWait, null> | "ready"
const SAID: Readonly<Record<Said, MessageKey>> = {
  person: "freecutAi.agent.run.waitPerson",
  cover: "freecutAi.agent.run.waitCover",
  moment: "freecutAi.agent.run.waitMoment",
  ready: "freecutAi.agent.run.allowReady",
}
const SAID_ORDER = Object.keys(SAID) as Said[]

/** The dialog's own controls in Tab order. A radio group is one stop, as browsers make it: its checked radio, or its first while none is. */
export function tabStops(box: HTMLElement): HTMLElement[] {
  const all = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE))
  const groupStop = (radio: HTMLInputElement) => {
    const group = all.filter((el): el is HTMLInputElement => isRadio(el) && el.name === radio.name)
    return group.find((el) => el.checked) ?? group[0]
  }
  return all.filter((el) => !isRadio(el) || groupStop(el) === el)
}

/**
 * A modal dialog's keeping: everything outside `box` inert while it is open,
 * every Tab moved by the dialog itself among its own controls (browsers differ:
 * one skips buttons unless a system setting is on, and would leave the dialog),
 * Escape for `onEscape`, and the focus back where it was when it closes, while
 * the panel's window still has the focus. Set as the dialog is put on screen (a
 * layout effect), so no key or press reaches the page behind it in between.
 * From the dialog itself, Tab goes to `resume` (the control the focus was moved
 * off) or the first control, Shift+Tab to the one before `resume` or, as Tab,
 * the first control; from the first control, Shift+Tab goes to the dialog
 * itself. No Shift+Tab ever brings the focus to Allow, the last: it is reached
 * only forwards, past the other controls.
 */
function useModal(box: RefObject<HTMLElement | null>, onEscape: () => void, resume: RefObject<HTMLElement | null>) {
  const escape = useRef(onEscape)
  useEffect(() => {
    escape.current = onEscape
  })
  useLayoutEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const made: Element[] = []
    for (let node = box.current; node && node !== document.body; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement?.children ?? [])) {
        if (sibling === node || sibling.hasAttribute("inert")) continue
        sibling.setAttribute("inert", "")
        made.push(sibling)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        escape.current()
        return
      }
      // Control+Tab and Command+Tab are the browser's own.
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || !box.current) return
      const stops = tabStops(box.current)
      if (stops.length === 0) return
      e.preventDefault()
      const at = document.activeElement
      const here = stops.findIndex((el) => el === at || (isRadio(at) && isRadio(el) && el.name === at.name))
      const back = resume.current ? stops.indexOf(resume.current) : -1
      resume.current = null
      if (!e.shiftKey) {
        stops[here >= 0 ? (here + 1) % stops.length : Math.max(0, back)]!.focus()
        return
      }
      // Backwards the focus never comes to Allow, the last: from the first control it goes to the dialog itself, and
      // from the dialog itself to the control before `resume`, or the first.
      if (here === 0) box.current.focus({ preventScroll: true })
      else stops[here > 0 ? here - 1 : Math.max(0, back - 1)]!.focus()
    }
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("keydown", onKey)
      for (const element of made) element.removeAttribute("inert")
      // Only while the panel's window has the focus: a dialog closing never takes it from the page around the panel.
      if (before?.isConnected && document.hasFocus()) before.focus()
    }
  }, [box, resume])
}

/**
 * The agent's own words, word for word, set off as the app's: a quoted block, a few lines shown, the rest scrolled inside it.
 * `name` is the block's own accessible name: it begins with the caption shown and says which of the app's texts this is.
 */
function AppWords({ text, name }: { readonly text: string; readonly name: string }) {
  const t = useT()
  return (
    <figure className="mt-1 rounded-md border-s-2 border-amber-300/70 bg-white/[0.05] px-2 py-1">
      <figcaption className="text-[11px] font-medium leading-snug text-white/55">
        {t("freecutAi.agent.run.appWrote")}
      </figcaption>
      <div role="region" aria-label={name} tabIndex={0} className="max-h-12 overflow-y-auto rounded-sm text-white/85 [overflow-wrap:anywhere] focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/60">
        <blockquote className="whitespace-pre-wrap">
          <bdi>{text}</bdi>
        </blockquote>
      </div>
    </figure>
  )
}

export function RunLimitDialog({ run, port, onAllow, onDecline }: {
  readonly run: WaitingRun
  readonly port: RunPort
  /** Sets the limit; answers what to tell the person when it was not set (null: it was, or the run is gone). */
  readonly onAllow: (credits: number) => Promise<{ readonly required?: number; readonly failed?: boolean } | null>
  readonly onDecline: () => void
}) {
  const t = useT()
  const titleId = useId()
  const typedId = useId()
  const typedNoteId = useId()
  /** The manual popover that puts the dialog in the browser's top layer without taking the focus; `layer` is the dialog, `box` its card. */
  const lift = useRef<HTMLDivElement>(null)
  const [canLift] = useState(popoverSupported)
  const layer = useRef<HTMLDialogElement>(null)
  const box = useRef<HTMLDivElement>(null)
  /** The part of the card that scrolls (all but its foot: the note, the buttons and the line under them). */
  const body = useRef<HTMLDivElement>(null)
  const allowButton = useRef<HTMLButtonElement>(null)
  /** The control the focus was moved off to the dialog itself: the next Tab returns to it. */
  const resume = useRef<HTMLElement | null>(null)
  /** Shown without the focus (the panel's window did not have it): made modal at the person's first press, click or key in the panel. */
  const quiet = useRef(false)
  /**
   * The press or click that made a quiet dialog modal is under way: it only wakes the dialog. Its click is swallowed (it
   * answers, chooses and types nothing), and once it is over the focus goes to the dialog itself.
   */
  const waking = useRef(false)
  /** Ends the wake under way: the focus to the dialog itself. */
  const wakeOver = useRef<() => void>(() => {})
  /** Shown modal by this dialog (where a browser cannot say `:modal`). */
  const modalShown = useRef(false)
  /**
   * Answered: Not now, Escape, the browser closing it, or an Allow whose limit is being sent. A second answer answers
   * nothing more; an Allow the server did not take (a higher limit needed, or it failed) leaves the question open again.
   */
  const settled = useRef(false)
  /** Ends the latest scroll hold, if it still runs: our own scroll (the answer to an Allow brought into view) comes after it. */
  const holding = useRef<(() => void) | null>(null)
  /** The dialog and the part of its card that scrolls, each where it is scrolled now. */
  const spots = (): Spot[] => [layer.current, body.current].flatMap((el): Spot[] => (el ? [[el, el.scrollTop]] : []))
  const hold = (at: readonly Spot[], how: Hold) => {
    holding.current = holdScroll(at, how)
  }
  /** What the dialog says when the server did not take a limit, and its last line (why Allow does not work yet), under the buttons. */
  const noteLine = useRef<HTMLParagraphElement>(null)
  const statusLine = useRef<HTMLDivElement>(null)
  const [presence] = useState(() => panelPresence())
  const [least, setLeast] = useState(run.limit.spent + run.quote.total)
  const choices = limitChoices(least, run.quote.total)
  const [picked, setPicked] = useState(choices[0]!)
  const [typed, setTyped] = useState("")
  const [note, setNote] = useState<"tooLow" | "failed" | null>(null)
  const [sending, setSending] = useState(false)
  const typedAmount = typed.trim() ? typedLimit(typed, least) : null
  const chosen = typedAmount ? ("credits" in typedAmount ? typedAmount.credits : null) : picked
  /** Whether Allow works now, as the presses read it: only a ready period's start sets it, only a restart clears it. */
  const readyNow = useRef(false)
  /** The press on Allow that began while Allow worked: only such a press allows a pointer's click. */
  const armed = useRef<ArmedPress | null>(null)
  const keys = useRef<KeysHeld>(new Map())
  const pointers = useRef<ReadonlySet<number>>(new Set())
  const pointerActivity = useRef(false)
  const mouseArmed = useRef(false)
  const focusArrived = useRef(false)
  const press = useMemo(
    () => ({ ready: readyNow, armed, keys, pointers, pointerActivity, mouseArmed, focusArrived }),
    [readyNow, armed, keys, pointers, pointerActivity, mouseArmed, focusArrived],
  )

  /** Open and modal now; where the browser has no modal dialogs (no top layer to be in), open. */
  const modalNow = (): boolean => {
    const el = layer.current
    if (!el || !el.hasAttribute("open")) return false
    if (typeof el.showModal !== "function") return true
    try {
      return el.matches(":modal")
    } catch {
      return modalShown.current
    }
  }
  /**
   * The dialog made modal (the rest inert, in the top layer); the focus to the dialog itself, or back to where it was
   * inside it. Where the person had it scrolled stays as it was: the browser's own focusing, and ours, move nothing (a
   * press that makes it modal lands where it was aimed).
   */
  const showModal = () => {
    const el = layer.current
    if (!el) return
    const was = document.activeElement
    const scrolled = spots()
    if (typeof el.showModal === "function") {
      // Shown without the focus until now: open, but not modal.
      if (el.hasAttribute("open")) el.removeAttribute("open")
      try {
        el.showModal()
        modalShown.current = true
      } catch {
        el.setAttribute("open", "")
      }
    } else el.setAttribute("open", "")
    if (was instanceof HTMLElement && was !== el && el.contains(was)) was.focus({ preventScroll: true })
    else box.current?.focus({ preventScroll: true })
    for (const [scroller, top] of scrolled) scroller.scrollTop = top
  }
  /** Shown without taking the focus from the page around the panel: open, not modal, until the person's first press, click or key in the panel. */
  const showQuiet = () => {
    const el = layer.current
    if (!el) return
    quiet.current = true
    el.setAttribute("open", "")
  }
  /**
   * Put on screen where it was (at its top as it first opens, the app's name with it): modal while the panel's window
   * has the focus, else shown quiet (the focus left where it is, on top as a popover where the browser has them, open
   * in the panel where it has not).
   */
  const reveal = (focused: boolean) => {
    const el = layer.current
    if (!el) return
    if (!focused) {
      showQuiet()
      return
    }
    showModal()
    // A browser shows a dialog modal scrolled to the first control it focuses, at once or a moment later: each stays
    // where it was (at its top as it first opens).
    hold(spots(), SETTLING)
  }
  /** The waking press or click: over when its pointer is let go (or at once, its click in this same moment), then a task later. */
  const wake = (pressing: boolean) => {
    waking.current = true
    const over = () => {
      for (const type of WAKE_ENDS) window.removeEventListener(type, letGo, true)
      if (!waking.current) return
      waking.current = false
      box.current?.focus({ preventScroll: true })
    }
    // Its click, swallowed, is its usual end; a press that ends with none (let go elsewhere, or cancelled) ends a task later.
    const letGo = () => {
      for (const type of WAKE_ENDS) window.removeEventListener(type, letGo, true)
      setTimeout(over, 0)
    }
    wakeOver.current = over
    if (pressing) for (const type of WAKE_ENDS) window.addEventListener(type, letGo, true)
    else letGo()
  }
  const dialogLayer: DialogLayer = {
    modal: modalNow,
    engage: (pressing, by) => {
      if (!quiet.current) return
      quiet.current = false
      const el = layer.current
      if (!el) return
      const scrolled = spots()
      showModal()
      hold(scrolled, pressing ? UPGRADING : SETTLING)
      if (by !== "key") wake(pressing)
    },
    focusHome: (from) => {
      resume.current = from
      box.current?.focus({ preventScroll: true })
    },
  }
  // Allow never works in the same moment the amount changes, nor while a limit is sent or just after.
  const gate = useAllowPress({
    ms: ALLOW_DELAY_MS,
    port,
    allow: allowButton,
    dialog: layer,
    restartKey: `${chosen}|${least}|${sending}`,
    enabled: !sending && chosen !== null,
    press,
    layer: dialogLayer,
    presence,
  })
  const steady = gate.steady
  // The line under the buttons: why Allow does not work yet, or that it does; nothing while the limit is sent.
  const said: Said | null = sending ? null : steady ? "ready" : gate.waitingFor
  /** "Not now", Escape on a dialog on top, or the browser closing it: declined, once. */
  const decline = () => {
    if (settled.current) return
    settled.current = true
    onDecline()
  }
  // Escape answers only for a dialog the person sees on top: the part of its card in view, however it is scrolled.
  useModal(
    box,
    () => {
      if (shownPartOnTop(box.current)) decline()
    },
    resume,
  )
  useLayoutEffect(() => {
    const el = layer.current
    if (!el) return
    // Read before anything opens: whether the panel's window has the focus, or the page around it does.
    const focused = document.hasFocus()
    // The browser's top layer: nothing in the page is drawn over it, whatever its stacking. A manual popover gets there
    // without taking the focus; a modal dialog takes it, from the page around the panel too.
    const wrap = lift.current
    let lifted = false
    if (wrap && canLift) {
      try {
        wrap.showPopover()
        lifted = true
      } catch {
        // Not shown as a popover after all: never left hidden as one (the dialog inside would be hidden with it).
        wrap.removeAttribute("popover")
      }
    }
    reveal(focused)
    // Other layers close as it opens.
    toast.dismiss()
    return () => {
      // A scroll hold still running ends with the dialog: its timer and listeners never outlive it.
      holding.current?.()
      // Its close event comes once the dialog is gone: no answer of its own.
      if (el.open && typeof el.close === "function") el.close()
      if (lifted && wrap && typeof wrap.hidePopover === "function") {
        try {
          wrap.hidePopover()
        } catch {
          // Already hidden.
        }
      }
    }
    // Opens once, as the dialog is put on screen.
  }, [])

  // The waking press's click: swallowed before anything in the panel sees it, and the wake is over with it (the next
  // press is the person's, however soon it comes).
  useEffect(() => {
    const swallow = (e: MouseEvent) => {
      if (!waking.current) return
      e.preventDefault()
      e.stopPropagation()
      wakeOver.current()
    }
    window.addEventListener("click", swallow, true)
    return () => window.removeEventListener("click", swallow, true)
  }, [])

  // A wheel over the dialog outside the part that scrolls (the dark area around the card, or its foot) scrolls that
  // part, as a wheel anywhere over the dialog always did. Any other wheel is the box's under the pointer (the part that
  // scrolls, a block inside it, or the dialog itself where the panel is so short that it scrolls); the part that
  // scrolls, at its end, hands it to the dialog itself (its own overscroll keeps the browser from doing so); and where
  // none of them can scroll further that way it goes nowhere: never to the page around the panel, which would move the
  // panel under the pointer. A pinch (a wheel with Control) is the browser's zoom; a wheel with no way up or down
  // (sideways, as along a long typed amount) is the browser's.
  useEffect(() => {
    const el = layer.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const scroller = body.current
      if (!scroller || e.ctrlKey || e.deltaY === 0) return
      const inPart = e.target instanceof Node && scroller.contains(e.target)
      if (el.scrollHeight <= el.clientHeight && !inPart) {
        e.preventDefault()
        scroller.scrollTop += wheelPixels(e, scroller)
        return
      }
      const next = scrollerFor(e.target, el, e.deltaY)
      if (next === null) e.preventDefault()
      else if (next === el && inPart) {
        e.preventDefault()
        el.scrollTop += wheelPixels(e, el)
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  // The server did not take the limit: what the dialog says of it is in the card's foot, with both buttons and the line
  // under them. Where the panel is so short that the dialog itself scrolls, the foot is brought into view. The wait has
  // started over with that change, so nothing works while it moves.
  useLayoutEffect(() => {
    const el = layer.current
    // No note, nothing to bring into view.
    if (!el || !noteLine.current || !statusLine.current) return
    holding.current?.()
    bringIntoView(el, noteLine.current, statusLine.current)
  }, [note])

  const unit = creditUnitLabel(t("credits.unitShort"))
  const credits = (n: number) => ({ n: formatNumber(creditUnits(n)), u: unit })
  const steps = EDIT_STEPS.filter((step) => run.quote.willDo.some((w) => w.step === step)) as EditStep[]
  const app = run.clientName ? <bdi>{run.clientName}</bdi> : null
  const allow = async (event: MouseEvent) => {
    // Used once: the next activation needs a press of its own.
    const was = armed.current
    armed.current = null
    const mouseDownOnAllowWhileReady = mouseArmed.current
    mouseArmed.current = false
    const held = [...keys.current.values()]
    // Covered at its centre, hidden by the page around the panel, or no longer modal as it is pressed: not the Allow the
    // person sees, and the wait starts over.
    const shown = elementOnTop(allowButton.current) && gate.visible() && modalNow()
    if (!shown) gate.restart()
    const meant = activationMeant({
      ready: readyNow.current && shown,
      trusted: isTrustedEvent(event),
      detail: event.detail,
      armed: was?.by ?? null,
      armedReleasedOnAllow: was?.by === "pointer" && was.releasedOnAllow,
      otherPointerDown: [...pointers.current].some((id) => !(was?.by === "pointer" && id === was.pointerId)),
      pointerActivity: pointerActivity.current,
      mouseDownOnAllowWhileReady,
      enterHeld: held.some((k) => k.enter),
      keyHeldFromBefore: held.some((k) => k.beforeReady),
    })
    if (!meant || chosen === null || sending || settled.current) return
    // One answer per dialog: while the limit is sent, Not now, Escape and the browser closing it answer nothing.
    settled.current = true
    setSending(true)
    setNote(null)
    let outcome: Awaited<ReturnType<typeof onAllow>>
    try {
      outcome = await onAllow(chosen)
    } catch {
      outcome = { failed: true }
    }
    setSending(false)
    if (outcome?.required === undefined && !outcome?.failed) return
    // Not taken: the question is open again, on screen again if the browser closed the dialog meanwhile.
    settled.current = false
    if (outcome.required !== undefined) {
      setLeast(outcome.required)
      setPicked(Math.max(picked, outcome.required))
      setNote("tooLow")
    } else setNote("failed")
    if (!layer.current?.open) reveal(document.hasFocus())
  }

  return (
    <div ref={lift} popover={canLift ? "manual" : undefined} className="pointer-events-none fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-visible border-0 bg-transparent p-0">
      <dialog
        ref={layer}
        aria-modal="true"
        aria-labelledby={titleId}
        // Escape is answered by `useModal`, and only for a dialog on top; the browser's own close request (a back gesture)
        // declines, as "Not now" does, and so does the browser closing it.
        onCancel={(e) => {
          e.preventDefault()
          decline()
        }}
        onClose={() => {
          if (!layer.current?.open) decline()
        }}
        className="pointer-events-auto fixed inset-0 z-30 m-0 h-full max-h-none w-full max-w-none overflow-y-auto overscroll-contain border-0 bg-black/70 p-3 text-white backdrop:bg-transparent open:flex"
      >
        {/*
          The card: as tall as its content, at most the panel's height (but never so short that what scrolls has no
          room: then the dialog itself scrolls). Its foot (the note, the buttons and the line under them) stays in place;
          all above it scrolls, the app's name and price at its top.
        */}
        <div ref={box} tabIndex={-1} className="m-auto flex max-h-[max(100%,16rem)] w-full max-w-[320px] flex-col rounded-xl border border-white/15 bg-[#14141c] text-white shadow-xl focus:outline-none">
          <div
            ref={body}
            role="region"
            aria-labelledby={titleId}
            tabIndex={0}
            style={SCROLL_CUE}
            className="flex min-h-24 shrink flex-col gap-3 overflow-y-auto overscroll-contain rounded-t-xl p-4 pb-3 focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-white/60"
          >
            <h2 id={titleId} className="flex items-start gap-2 text-[14px] font-semibold leading-snug">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{app ? interpolateNodes(t("freecutAi.agent.run.limitTitle"), { app }) : t("freecutAi.agent.run.limitTitleOutside")}</span>
            </h2>
            {/* Who asks and what it costs, together where the dialog opens: the price right under the app's name. */}
            <p className="-mt-1 text-xs font-medium text-white">{t(run.quote.estimate ? "freecutAi.agent.run.priceUpTo" : "freecutAi.agent.run.price", credits(run.quote.total))}</p>
            <div className="flex flex-col gap-1 text-xs text-white/85">
              <p className="text-white/60">{t("freecutAi.agent.run.limitWill")}</p>
              <ul className="flex flex-col gap-0.5 ps-3">
                {steps.map((step) => (
                  <li key={step}>{t(ABILITY_NAME[step])}</li>
                ))}
              </ul>
              {run.quote.plan.musicStyle ? <div className="text-white/70">{interpolateNodes(t("freecutAi.agent.run.musicStyle"), { style: <AppWords text={run.quote.plan.musicStyle} name={t("freecutAi.agent.run.appWroteMusic")} /> })}</div> : null}
              {run.quote.plan.picture ? <div className="text-white/70">{interpolateNodes(t("freecutAi.agent.run.pictureChange"), { change: <AppWords text={run.quote.plan.picture.instruction} name={t("freecutAi.agent.run.appWrotePicture")} /> })}</div> : null}
            </div>
            <fieldset className="flex flex-col gap-1.5">
              <legend className="pb-1 text-xs font-medium text-white/85">{t("freecutAi.agent.run.limitLabel")}</legend>
              {choices.map((n) => (
                <label key={n} className="flex min-h-8 items-center gap-2 text-xs text-white/85">
                  <input
                    type="radio"
                    name={`limit-${run.runId}`}
                    checked={!typed.trim() && picked === n}
                    onChange={() => {
                      setTyped("")
                      setPicked(n)
                    }}
                    className="accent-[#ff0073]"
                  />
                  {t("freecutAi.price", credits(n))}
                </label>
              ))}
              <label htmlFor={typedId} className="pt-1 text-xs text-white/70">
                {t("freecutAi.agent.run.limitOther", { u: unit })}
              </label>
              <input
                id={typedId}
                type="text"
                inputMode="decimal"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                aria-invalid={typedAmount !== null && "error" in typedAmount}
                aria-describedby={typedNoteId}
                className="min-h-8 rounded-md border border-white/15 bg-white/[0.04] px-2 text-xs text-white"
              />
              <p id={typedNoteId} className="min-h-4 text-[11px] leading-snug text-amber-300" role="status">
                {typedAmount && "error" in typedAmount
                  ? typedAmount.error === "tooLow"
                    ? t("freecutAi.agent.run.limitTooLow", credits(least))
                    : typedAmount.error === "notWhole"
                      ? t("freecutAi.agent.run.limitStep", { n: formatNumber(typedAmount.step), u: unit })
                      : t("freecutAi.agent.run.limitInvalid", { min: formatNumber(creditUnits(least)), max: formatNumber(creditUnits(LIMIT_MAX)), u: unit })
                  : null}
              </p>
            </fieldset>
            <p className="text-[11px] leading-snug text-white/60">{t("freecutAi.agent.run.limitExplain")}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-2 border-t border-white/10 px-4 pb-4 pt-3">
            {note ? (
              <p ref={noteLine} className="text-[11px] leading-snug text-amber-300" role="status">
                {note === "tooLow" ? t("freecutAi.agent.run.limitTooLow", credits(least)) : t("freecutAi.agent.run.limitFailed")}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              {/* While the limit is sent the answer is given: Not now stays in its place, focusable, and says it cannot be used. */}
              <button
                type="button"
                aria-disabled={sending}
                onClick={decline}
                className="min-h-9 rounded-md border border-white/15 px-3 text-xs font-medium text-white hover:bg-white/10 aria-disabled:cursor-not-allowed aria-disabled:text-white/60 aria-disabled:hover:bg-transparent"
              >
                {t("freecutAi.agent.run.notNow")}
              </button>
              <button
                ref={allowButton}
                type="button"
                aria-disabled={!steady}
                onClick={(e) => void allow(e.nativeEvent)}
                onBlur={() => {
                  armed.current = null
                }}
                onKeyDown={(e) => {
                  // Enter never allows: only a click or Space does.
                  if (e.key === "Enter") e.preventDefault()
                }}
                // Not working yet is shown by its colours, never by fading it: a browser that tells whether Allow is seen
                // unhidden counts a faded Allow as unseen.
                className="min-h-9 rounded-md bg-cta px-3 text-xs font-medium text-white hover:bg-cta-hover aria-disabled:cursor-not-allowed aria-disabled:bg-white/15 aria-disabled:text-white/60 aria-disabled:hover:bg-white/15"
              >
                {t("freecutAi.agent.run.allow")}
              </button>
            </div>
            {/*
              Why Allow does not work yet, or that it does: shown, and said politely to a screen reader as it changes. As
              tall as its longest text (each laid in the same place, unseen), so the buttons never move as it changes.
            */}
            <div ref={statusLine} className="grid text-[11px] leading-snug text-white/70">
              {SAID_ORDER.map((key) => (
                <span key={key} aria-hidden className="invisible col-start-1 row-start-1">
                  {t(SAID[key])}
                </span>
              ))}
              <p className="col-start-1 row-start-1" role="status" aria-live="polite">
                {said ? t(SAID[said]) : ""}
              </p>
            </div>
          </div>
        </div>
      </dialog>
    </div>
  )
}
