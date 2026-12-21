/**
 * A live card for each agent the connected session declared, under the agent
 * badge: its colour, its name, its role, its mood in words (never colour
 * alone), what it last said in the editor's log, what it last did, and which
 * connected app it comes from. Edit with AI's own crew has no cards: its run
 * shows its steps instead.
 *
 * Everything on a card that the agent or its app chose (the name, the role,
 * the line, an edit's label, the app's name) is plain text, each in its own
 * `<bdi>`, so a name in another direction cannot reorder the sentence, and
 * nothing of it is ever a link. The colour is a declared `#rrggbb`, read again
 * before it gets here (`crew-looks.ts`). Up to eight cards fit a phone and the
 * side column alike: the list keeps to a part of the panel's height and
 * scrolls, focusable as a region.
 */
import type { ReactNode } from "react"
import type { AgentActivity } from "@/ee/lib/freecut-ai/agent/agent-commands"
import type { CrewCard, CrewMood } from "@/ee/lib/freecut-ai/agent/agent-crew"
import { interpolateNodes, useT, type MessageKey } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export const ACTIONS: Readonly<Record<string, MessageKey>> = {
  timeline: "freecutAi.agent.action.timeline",
  frames: "freecutAi.agent.action.frames",
  apply: "freecutAi.agent.action.apply",
  undo: "freecutAi.agent.action.undo",
  add_media: "freecutAi.agent.action.addMedia",
  show: "freecutAi.agent.action.show",
  run_quote: "freecutAi.agent.action.runQuote",
  run_start: "freecutAi.agent.action.runStart",
  run_answer: "freecutAi.agent.action.runAnswer",
  run_stop: "freecutAi.agent.action.runStop",
  export_start: "freecutAi.agent.action.exportStart",
  export_cancel: "freecutAi.agent.action.exportCancel",
}

/** What a command did, in words: its edit's label when it has one. */
export function ActionText({ action }: { readonly action: AgentActivity }) {
  const t = useT()
  if (action.label) return <bdi>{action.label}</bdi>
  const key = ACTIONS[action.kind]
  return key ? <>{t(key)}</> : <bdi>{action.kind}</bdi>
}

/** "from ‹app›", or the panel's own words when the app's name is not shown. */
export function FromApp({ clientName }: { readonly clientName: string }) {
  const t = useT()
  return <>{clientName ? interpolateNodes(t("freecutAi.agent.crew.from"), { app: <bdi>{clientName}</bdi> }) : t("freecutAi.agent.crew.fromOutsideApp")}</>
}

const MOOD_WORD: Readonly<Record<CrewMood, MessageKey>> = {
  working: "freecutAi.agent.crew.mood.working",
  waiting: "freecutAi.agent.crew.mood.waiting",
  done: "freecutAi.agent.crew.mood.done",
  "needs-you": "freecutAi.agent.crew.mood.needsYou",
}

const MOOD_INK: Readonly<Record<CrewMood, string>> = {
  working: "text-[#ff4f9a]",
  waiting: "text-white/45",
  done: "text-emerald-300",
  "needs-you": "text-amber-200",
}

function Line({ children }: { readonly children: ReactNode }) {
  return <span className="min-w-0 truncate ps-[18px] text-[11px] leading-snug text-white/55">{children}</span>
}

export function CrewCards({ crew, clientName }: { readonly crew: readonly CrewCard[]; readonly clientName: string }) {
  const t = useT()
  if (crew.length === 0) return null
  return (
    <div role="region" aria-label={t("freecutAi.agent.crew.region")} tabIndex={0} className="mt-2 max-h-[38dvh] overflow-y-auto rounded-lg focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30">
      <ul className="flex flex-col gap-1">
        {crew.map((card) => (
          <li key={card.agent} className="flex min-w-0 flex-col gap-0.5 rounded-lg bg-white/[0.035] px-2.5 py-1.5">
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: card.color }} aria-hidden />
              <strong className="min-w-0 truncate text-[12.5px] font-semibold text-white">
                <bdi>{card.name}</bdi>
              </strong>
              <span className={cn("shrink-0 font-mono text-[11px] font-semibold uppercase tracking-[0.08em]", MOOD_INK[card.mood])}>{t(MOOD_WORD[card.mood])}</span>
              <span className="ms-auto min-w-0 truncate text-[11px] text-white/45">
                <FromApp clientName={clientName} />
              </span>
            </span>
            {card.role ? (
              <Line>
                <bdi className="text-white/60">{card.role}</bdi>
              </Line>
            ) : null}
            {card.said ? <Line>{interpolateNodes(t("freecutAi.agent.crew.said"), { line: <bdi className="text-white/80">{card.said}</bdi> })}</Line> : null}
            {card.lastAction ? (
              <Line>
                <span className="text-white/50">{interpolateNodes(t("freecutAi.agent.lastAction"), { action: <ActionText action={card.lastAction} /> })}</span>
              </Line>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
