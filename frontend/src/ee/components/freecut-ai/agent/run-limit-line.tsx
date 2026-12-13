/**
 * The session's spending limit for an app's Edit with AI runs, shown in the
 * panel for as long as one is set (after a reload too, as the server tells it):
 * what the app may spend in this session and what is left, with Lower and
 * Clear.
 *
 * Lowering takes a figure in the unit the person sees, at most the limit (below
 * what was already spent is fine: nothing is then left). Clearing removes the
 * limit: every next run that costs anything asks the person again. Raising is
 * never offered here: only the Allow dialog raises it, behind its wait for a
 * deliberate press, so nothing an app times can raise it from this line.
 */
import { useEffect, useId, useRef, useState } from "react"
import { formatNumber, useT } from "@/lib/i18n"
import { creditUnitLabel, creditUnits, creditsOfTypedUnits } from "@/lib/credit-units"
import type { LimitState } from "@/ee/lib/freecut-ai/agent/run-port"
import { LIMIT_MAX } from "./run-limit-dialog"

/** What lowering answered: done, refused as not lower (the limit was below the figure by then), or not done. */
export type LowerOutcome = "ok" | "above" | "failed"

/** A lower limit typed in the unit shown: its whole credits, or why it cannot be one. */
export function loweredLimit(text: string, current: number): { readonly credits: number } | { readonly error: "above" | "invalid" } | { readonly error: "notWhole"; readonly step: number } {
  const read = creditsOfTypedUnits(text)
  if ("error" in read) return read.error === "not_whole" ? { error: "notWhole", step: read.step } : { error: "invalid" }
  if (read.credits > LIMIT_MAX) return { error: "invalid" }
  if (read.credits > current) return { error: "above" }
  return { credits: read.credits }
}

export function RunLimitLine({ limit, onLower }: {
  readonly limit: LimitState
  /** Lowers the limit to `credits`, or clears it (`null`). */
  readonly onLower: (credits: number | null) => Promise<LowerOutcome>
}) {
  const t = useT()
  const fieldId = useId()
  const noteId = useId()
  const field = useRef<HTMLInputElement>(null)
  const lowerButton = useRef<HTMLButtonElement>(null)
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState("")
  const [note, setNote] = useState<"above" | "failed" | null>(null)
  const [sending, setSending] = useState(false)
  // The field takes the focus when it opens, and Lower takes it back when it closes.
  const wasEditing = useRef(false)
  useEffect(() => {
    if (editing) field.current?.focus()
    else if (wasEditing.current) lowerButton.current?.focus()
    wasEditing.current = editing
  }, [editing])

  const unit = creditUnitLabel(t("credits.unitShort"))
  const shown = (n: number) => formatNumber(creditUnits(n))
  const typedAmount = typed.trim() ? loweredLimit(typed, limit.credits) : null
  const problem = typedAmount && "error" in typedAmount ? typedAmount : null

  const close = () => {
    setEditing(false)
    setTyped("")
    setNote(null)
  }
  const send = async (credits: number | null) => {
    if (sending) return
    setSending(true)
    setNote(null)
    const outcome = await onLower(credits)
    setSending(false)
    if (outcome === "ok") {
      if (credits !== null) close()
      return
    }
    setNote(outcome)
  }
  const save = () => {
    if (typedAmount && "credits" in typedAmount) void send(typedAmount.credits)
  }

  const shownNote = problem
    ? problem.error === "above"
      ? t("freecutAi.agent.run.limitNotLower", { n: shown(limit.credits), u: unit })
      : problem.error === "notWhole"
        ? t("freecutAi.agent.run.limitStep", { n: formatNumber(problem.step), u: unit })
        : t("freecutAi.agent.run.limitLowerInvalid", { max: shown(Math.min(limit.credits, LIMIT_MAX)), u: unit })
    : note === "above"
      ? t("freecutAi.agent.run.limitNotLower", { n: shown(limit.credits), u: unit })
      : note === "failed"
        ? t("freecutAi.agent.run.limitChangeFailed")
        : null

  return (
    <div role="group" aria-label={t("freecutAi.agent.run.limitLabel")} className="flex flex-col gap-1 text-[11px] text-white/70">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p role="status" className="min-w-0 flex-1">
          {t("freecutAi.agent.run.limitLine", { n: shown(limit.credits), left: shown(limit.left), u: unit })}
        </p>
        {editing ? null : (
          <span className="flex shrink-0 gap-1">
            <button
              ref={lowerButton}
              type="button"
              aria-label={t("freecutAi.agent.run.limitLowerAria")}
              onClick={() => setEditing(true)}
              disabled={sending}
              className="min-h-7 rounded-md border border-white/15 px-2 font-medium text-white hover:bg-white/10 disabled:opacity-50"
            >
              {t("freecutAi.agent.run.limitLower")}
            </button>
            <button
              type="button"
              aria-label={t("freecutAi.agent.run.limitClearAria")}
              onClick={() => void send(null)}
              disabled={sending}
              className="min-h-7 rounded-md border border-white/15 px-2 font-medium text-white hover:bg-white/10 disabled:opacity-50"
            >
              {t("freecutAi.agent.run.limitClear")}
            </button>
          </span>
        )}
      </div>
      {editing ? (
        <form
          className="flex flex-wrap items-end gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <label htmlFor={fieldId} className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span>{t("freecutAi.agent.run.limitNew", { u: unit })}</span>
            <input
              ref={field}
              id={fieldId}
              type="text"
              inputMode="decimal"
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value)
                setNote(null)
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault()
                  close()
                }
              }}
              aria-invalid={problem !== null}
              aria-describedby={noteId}
              className="min-h-7 rounded-md border border-white/15 bg-white/[0.04] px-2 text-xs text-white"
            />
          </label>
          <button type="submit" disabled={sending || !typedAmount || problem !== null} className="min-h-7 rounded-md bg-cta px-2 font-medium text-white hover:bg-cta-hover disabled:opacity-50">
            {t("freecutAi.agent.run.limitSave")}
          </button>
          <button type="button" onClick={close} className="min-h-7 rounded-md border border-white/15 px-2 font-medium text-white hover:bg-white/10">
            {t("freecutAi.agent.run.limitCancel")}
          </button>
        </form>
      ) : null}
      <p id={noteId} role="status" className="min-h-0 leading-snug text-amber-300">
        {shownNote}
      </p>
    </div>
  )
}
