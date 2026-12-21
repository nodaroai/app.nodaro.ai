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
 * How it opens, when Allow works and what a press there means are the shared
 * dialog's (`agent-allow-dialog.tsx`); here the wait also starts over whenever
 * the amount changes. A limit the server did not take leaves the question
 * open: a higher one needed (the least that covers the run raised with it), or
 * the limit not set.
 */
import { useId, useState, type ReactNode } from "react"
import { formatNumber, interpolateNodes, useT } from "@/lib/i18n"
import { creditUnitLabel, creditUnits, creditsOfTypedUnits } from "@/lib/credit-units"
import { ABILITY_NAME } from "@/ee/lib/freecut-ai/abilities"
import { EDIT_STEPS, type EditStep } from "@/ee/lib/freecut-ai/edit-plan"
import type { LimitState, RunPort, ServerQuote } from "@/ee/lib/freecut-ai/agent/run-port"
import { AgentAllowDialog } from "./agent-allow-dialog"

export { ALLOW_DELAY_MS, tabStops } from "./agent-allow-dialog"

/** A run of an agent's waiting for the person. */
export interface WaitingRun {
  readonly runId: string
  readonly quote: ServerQuote
  readonly limit: LimitState
  readonly clientName: string
  /** Starts it, once the server says it is starting. */
  readonly start: () => void
}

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
  const typedId = useId()
  const typedNoteId = useId()
  const [least, setLeast] = useState(run.limit.spent + run.quote.total)
  const choices = limitChoices(least, run.quote.total)
  const [picked, setPicked] = useState(choices[0]!)
  const [typed, setTyped] = useState("")
  const typedAmount = typed.trim() ? typedLimit(typed, least) : null
  const chosen = typedAmount ? ("credits" in typedAmount ? typedAmount.credits : null) : picked
  const unit = creditUnitLabel(t("credits.unitShort"))
  const credits = (n: number) => ({ n: formatNumber(creditUnits(n)), u: unit })
  const steps = EDIT_STEPS.filter((step) => run.quote.willDo.some((w) => w.step === step)) as EditStep[]
  const app = run.clientName ? <bdi>{run.clientName}</bdi> : null
  /** The limit chosen, sent: a higher one needed raises the least that covers the run (and the choice with it). */
  const allow = async (): Promise<string | null> => {
    if (chosen === null) return null
    const outcome = await onAllow(chosen)
    if (outcome?.required !== undefined) {
      setLeast(outcome.required)
      setPicked(Math.max(picked, outcome.required))
      return "tooLow"
    }
    return outcome?.failed ? "failed" : null
  }
  const noteText = (note: string): ReactNode => (note === "tooLow" ? t("freecutAi.agent.run.limitTooLow", credits(least)) : t("freecutAi.agent.run.limitFailed"))

  return (
    <AgentAllowDialog
      port={port}
      title={app ? interpolateNodes(t("freecutAi.agent.run.limitTitle"), { app }) : t("freecutAi.agent.run.limitTitleOutside")}
      // Allow never works in the same moment the amount changes.
      restartKey={`${chosen}|${least}`}
      enabled={chosen !== null}
      onAllow={allow}
      noteText={noteText}
      onDecline={onDecline}
    >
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
    </AgentAllowDialog>
  )
}
