/**
 * The person's say-so before an agent spends their credits: the app asks to
 * run Edit with AI, and its run does not fit the session's spending limit (or
 * none is set yet). The dialog names the app (as text, in its own `<bdi>`),
 * says what the run will do (the change in the picture as the agent wrote it,
 * since that is what runs) and what it is priced at (the server's figures),
 * and lets the person allow a limit for the session that covers it: one of
 * three quick choices, or any amount they type in the unit they see. The next
 * runs this app starts within it begin without asking again. "Not now"
 * declines the run, with nothing charged.
 *
 * The agent decides when this opens, so it must not be possible to time it
 * under a press the person was already making: Allow works only once the
 * dialog has been on screen with the panel focused for half a second, and the
 * wait starts over whenever it is hidden or loses focus, the page's layout
 * changes, the amount changes or a limit is sent, the person presses, clicks
 * or types anywhere before Allow works (on Allow too), or once it works
 * presses elsewhere or types anything but Tab or Shift (which only move the
 * focus). An activation allows only when its beginning and its click fall in
 * one such ready period: a pointer press begun on Allow in it, or Space with
 * the focus come to Allow in it. An activation with no pointer (what a screen
 * reader or voice control sends, or one browser's screen reader as mouse
 * events on Allow) allows while Allow works when no pointer has been active
 * and no key from before is down since the wait last started over; one before
 * Allow works starts the wait over. A click a page script made never allows.
 * The rule is `activationMeant` (`allow-press.ts`).
 * "Not now" has the focus, Enter never allows, Escape is "Not now". The rest of
 * the page is inert while it is open, focus stays inside it, and goes back
 * where it was when it closes.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { ShieldCheck } from "lucide-react"
import { formatNumber, interpolateNodes, useT } from "@/lib/i18n"
import { creditUnitLabel, creditUnits, creditsOfTypedUnits } from "@/lib/credit-units"
import { ABILITY_NAME } from "@/ee/lib/freecut-ai/abilities"
import { EDIT_STEPS, type EditStep } from "@/ee/lib/freecut-ai/edit-plan"
import type { LimitState, RunPort, ServerQuote } from "@/ee/lib/freecut-ai/agent/run-port"
import { toast } from "sonner"
import { activationMeant, clickOfPointer, elementOnTop, useAllowPress, type ArmedPress, type KeysHeld } from "./allow-press"
import { isTrustedEvent } from "./event-trust"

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

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * A modal dialog's keeping: everything outside `box` inert while it is open,
 * Tab kept inside it, Escape for `onEscape`, and the focus back where it was
 * when it closes. Set as the dialog is put on screen (a layout effect), so no
 * key or press reaches the page behind it in between.
 */
function useModal(box: RefObject<HTMLElement | null>, onEscape: () => void) {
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
      if (e.key !== "Tab" || !box.current) return
      const items = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (items.length === 0) return
      const first = items[0]!
      const last = items[items.length - 1]!
      const at = document.activeElement
      if (e.shiftKey && (at === first || !box.current.contains(at))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (at === last || !box.current.contains(at))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("keydown", onKey)
      for (const element of made) element.removeAttribute("inert")
      if (before?.isConnected) before.focus()
    }
  }, [box])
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
  /** The dialog itself, in the browser's top layer; `box` is its card. */
  const layer = useRef<HTMLDialogElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const notNow = useRef<HTMLButtonElement>(null)
  const allowButton = useRef<HTMLButtonElement>(null)
  const [least, setLeast] = useState(run.limit.spent + run.quote.total)
  const choices = limitChoices(least, run.quote.total)
  const [picked, setPicked] = useState(choices[0]!)
  const [typed, setTyped] = useState("")
  const [note, setNote] = useState<"tooLow" | "failed" | null>(null)
  const [sending, setSending] = useState(false)
  const typedAmount = typed.trim() ? typedLimit(typed, least) : null
  const chosen = typedAmount ? ("credits" in typedAmount ? typedAmount.credits : null) : picked
  /** Whether Allow works now, as the presses read it (a press while it does not starts the wait over). */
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
  // Allow never works in the same moment the amount changes, nor while a limit is sent or just after.
  const gate = useAllowPress(ALLOW_DELAY_MS, port, allowButton, layer, `${chosen}|${least}|${sending}`, press)
  const steady = gate.steady
  // Escape answers only for a dialog the person sees on top.
  useModal(box, () => {
    if (elementOnTop(box.current)) onDecline()
  })
  useLayoutEffect(() => {
    const el = layer.current
    if (!el) return
    // The browser's top layer: nothing in the page is drawn over it, whatever its stacking, and the rest is inert.
    // (Where it has none, the dialog is shown in place, the rest made inert by `useModal`.)
    if (typeof el.showModal === "function") el.showModal()
    else el.setAttribute("open", "")
    // Other layers close as it opens.
    toast.dismiss()
    return () => {
      if (el.open && typeof el.close === "function") el.close()
    }
  }, [])
  // "Not now" has the focus from the moment the dialog is on screen.
  useLayoutEffect(() => notNow.current?.focus(), [])

  const unit = creditUnitLabel(t("credits.unitShort"))
  const credits = (n: number) => ({ n: formatNumber(creditUnits(n)), u: unit })
  const steps = EDIT_STEPS.filter((step) => run.quote.willDo.some((w) => w.step === step)) as EditStep[]
  const app = run.clientName ? <bdi>{run.clientName}</bdi> : null
  const ready = steady && !sending && chosen !== null
  // Read by the presses as Allow is drawn (a layout effect): a press the moment Allow works is never taken for one before.
  useLayoutEffect(() => {
    readyNow.current = ready
  })
  const allow = async (event: MouseEvent) => {
    // Used once: the next activation needs a press of its own.
    const was = armed.current
    armed.current = null
    const mouseDownOnAllowWhileReady = mouseArmed.current
    mouseArmed.current = false
    const held = [...keys.current.values()]
    // Covered at its centre as it is pressed: not the Allow the person sees, and the wait starts over.
    const onTop = elementOnTop(allowButton.current)
    if (!onTop) gate.restart()
    const meant = activationMeant({
      // As drawn, and as the presses read it: false from the moment the wait starts over, before anything is drawn again.
      ready: ready && readyNow.current && onTop,
      trusted: isTrustedEvent(event),
      detail: event.detail,
      armed: was?.by ?? null,
      armedPointerMatches: was?.by === "pointer" && clickOfPointer(event, was.pointerId),
      otherPointerDown: [...pointers.current].some((id) => !(was?.by === "pointer" && id === was.pointerId)),
      pointerActivity: pointerActivity.current,
      mouseDownOnAllowWhileReady,
      enterHeld: held.some((k) => k.enter),
      keyHeldFromBefore: held.some((k) => k.beforeReady),
    })
    if (!meant || chosen === null) return
    setSending(true)
    setNote(null)
    const outcome = await onAllow(chosen)
    setSending(false)
    if (outcome?.required !== undefined) {
      setLeast(outcome.required)
      setPicked(Math.max(picked, outcome.required))
      setNote("tooLow")
    } else if (outcome?.failed) setNote("failed")
  }

  return (
    <dialog
      ref={layer}
      aria-modal="true"
      aria-labelledby={titleId}
      // Escape is answered by `useModal`, and only for a dialog on top: the browser's own close never runs.
      onCancel={(e) => e.preventDefault()}
      className="fixed inset-0 z-30 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-black/70 p-3 text-white backdrop:bg-transparent"
    >
      <div ref={box} className="flex w-full max-w-[320px] flex-col gap-3 rounded-xl border border-white/15 bg-[#14141c] p-4 text-white shadow-xl">
        <h2 id={titleId} className="flex items-start gap-2 text-[14px] font-semibold leading-snug">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden />
          <span>{app ? interpolateNodes(t("freecutAi.agent.run.limitTitle"), { app }) : t("freecutAi.agent.run.limitTitleOutside")}</span>
        </h2>
        <div className="flex flex-col gap-1 text-xs text-white/85">
          <p className="text-white/60">{t("freecutAi.agent.run.limitWill")}</p>
          <ul className="flex flex-col gap-0.5 ps-3">
            {steps.map((step) => (
              <li key={step}>{t(ABILITY_NAME[step])}</li>
            ))}
          </ul>
          {run.quote.plan.musicStyle ? <p className="text-white/70">{interpolateNodes(t("freecutAi.agent.run.musicStyle"), { style: <bdi>{run.quote.plan.musicStyle}</bdi> })}</p> : null}
          {run.quote.plan.picture ? <p className="text-white/70">{interpolateNodes(t("freecutAi.agent.run.pictureChange"), { change: <bdi>{run.quote.plan.picture.instruction}</bdi> })}</p> : null}
          <p className="pt-1 font-medium text-white">{t(run.quote.estimate ? "freecutAi.agent.run.priceUpTo" : "freecutAi.agent.run.price", credits(run.quote.total))}</p>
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
        {note ? (
          <p className="text-[11px] leading-snug text-amber-300" role="status">
            {note === "tooLow" ? t("freecutAi.agent.run.limitTooLow", credits(least)) : t("freecutAi.agent.run.limitFailed")}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button ref={notNow} type="button" onClick={onDecline} className="min-h-9 rounded-md border border-white/15 px-3 text-xs font-medium text-white hover:bg-white/10">
            {t("freecutAi.agent.run.notNow")}
          </button>
          <button
            ref={allowButton}
            type="button"
            aria-disabled={!ready}
            onClick={(e) => void allow(e.nativeEvent)}
            onBlur={() => {
              armed.current = null
            }}
            onKeyDown={(e) => {
              // Enter never allows: only a click or Space does.
              if (e.key === "Enter") e.preventDefault()
            }}
            className="min-h-9 rounded-md bg-cta px-3 text-xs font-medium text-white hover:bg-cta-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            {t("freecutAi.agent.run.allow")}
          </button>
        </div>
      </div>
    </dialog>
  )
}
