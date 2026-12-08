/**
 * The agent session above Edit with AI in the framed panel: which client is
 * connected (the verified name, bold), the name the agent gives itself (muted,
 * since nothing checks it), whether it can read or also edit, which agents
 * have edits here, and what it did last, with Disconnect one press away.
 * When the session could not start or ended, it says why and what to do.
 * Shows nothing while no agent is involved. Every name a client or an agent
 * gives (and an edit's label) sits in its own `<bdi>`, so a name in another
 * direction, or one carrying direction marks, cannot reorder the sentence.
 */
import { Bot, Loader2 } from "lucide-react"
import type { AgentActivity } from "@/ee/lib/freecut-ai/agent/agent-commands"
import type { AgentSessionView } from "@/ee/lib/freecut-ai/agent/agent-session"
import { interpolateNodes, useT, type MessageKey } from "@/lib/i18n"

const REFUSED: Readonly<Record<string, MessageKey>> = {
  wrong_account: "freecutAi.agent.wrongAccount",
  link_used_or_expired: "freecutAi.agent.linkUsed",
  project_mismatch: "freecutAi.agent.projectMismatch",
  editor_too_old: "freecutAi.agent.editorTooOld",
  tab_busy: "freecutAi.agent.tabBusy",
  rejoin_refused: "freecutAi.agent.rejoinRefused",
  session_not_found: "freecutAi.agent.rejoinRefused",
  signed_out: "freecutAi.agent.signedOut",
}

const ENDED: Readonly<Record<string, MessageKey>> = {
  disconnected_in_tab: "freecutAi.agent.endedByYou",
  closed_by_agent: "freecutAi.agent.endedByAgent",
  link_expired: "freecutAi.agent.endedExpired",
  session_expired: "freecutAi.agent.endedExpired",
  project_changed: "freecutAi.agent.endedProjectChanged",
  not_this_panel: "freecutAi.agent.endedTabElsewhere",
  tab_closed: "freecutAi.agent.endedTabAway",
}

const ACTIONS: Readonly<Record<string, MessageKey>> = {
  timeline: "freecutAi.agent.action.timeline",
  frames: "freecutAi.agent.action.frames",
  apply: "freecutAi.agent.action.apply",
  undo: "freecutAi.agent.action.undo",
  add_media: "freecutAi.agent.action.addMedia",
}

export default function AgentBadge({ view, onDisconnect }: { readonly view: AgentSessionView; readonly onDisconnect: () => void }) {
  const t = useT()
  if (view.phase === "idle") return null
  const actionText = (action: AgentActivity) => (action.label ? <bdi>{action.label}</bdi> : ACTIONS[action.kind] ? t(ACTIONS[action.kind]!) : <bdi>{action.kind}</bdi>)
  const disconnect = (
    <button
      type="button"
      onClick={onDisconnect}
      className="min-h-11 shrink-0 rounded-md border border-white/15 px-3 text-[12px] font-medium text-white transition-colors hover:bg-white/10"
    >
      {t("freecutAi.agent.disconnect")}
    </button>
  )
  return (
    <section aria-label={t("freecutAi.agent.region")} className="border-b border-white/10 bg-[#0b0b11] px-4 py-2.5 text-white">
      {view.phase === "connecting" ? (
        <div className="flex items-center justify-between gap-3" role="status">
          <span className="flex items-center gap-2 text-[12px] text-white/75">
            <Loader2 className="h-4 w-4 animate-spin text-white/50" aria-hidden />
            {t("freecutAi.agent.connecting")}
          </span>
          {disconnect}
        </div>
      ) : view.phase === "connected" ? (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5" role="status">
            <span className="text-[11px] uppercase tracking-wide text-white/45">{t("freecutAi.agent.connected")}</span>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
              <Bot className="h-3.5 w-3.5 shrink-0 self-center text-primary-ink" aria-hidden />
              <strong className="truncate text-[13px] font-semibold">
                <bdi>{view.clientName}</bdi>
              </strong>
              {view.agentName ? (
                <span className="truncate text-[12px] text-white/50">{interpolateNodes(t("freecutAi.agent.saysItIs"), { name: <bdi>{view.agentName}</bdi> })}</span>
              ) : null}
            </span>
            <span className="text-[12px] text-white/65">{t(view.grant === "edit" ? "freecutAi.agent.canEdit" : "freecutAi.agent.canRead")}</span>
            {view.agents.length > 0 ? (
              <span className="flex flex-wrap items-center gap-1 text-[11px] text-white/50">
                {t("freecutAi.agent.editsBy")}
                {view.agents.map((agent) => (
                  <span key={agent} className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-white/75">
                    <bdi>{agent}</bdi>
                  </span>
                ))}
              </span>
            ) : null}
            {view.lastAction ? (
              <span className="truncate text-[11px] text-white/50">{interpolateNodes(t("freecutAi.agent.lastAction"), { action: actionText(view.lastAction) })}</span>
            ) : null}
            {view.notice === "tab_busy" ? <span className="text-[11px] leading-snug text-amber-300/90">{t("freecutAi.agent.tabBusy")}</span> : null}
          </div>
          {disconnect}
        </div>
      ) : (
        <p className="text-[12px] leading-relaxed text-white/75" role="status">
          {view.phase === "refused"
            ? t(REFUSED[view.code] ?? "freecutAi.agent.couldNotConnect")
            : t(ENDED[view.reason] ?? "freecutAi.agent.endedOther")}
        </p>
      )}
    </section>
  )
}
