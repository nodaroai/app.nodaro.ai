/**
 * Over the request of a run an agent asked for: which app asked (its verified
 * name as text, in its own `<bdi>`; the panel's own words when it has none it
 * can show). The run itself plays as the person's own, with the same Stop.
 */
import { Bot } from "lucide-react"
import { interpolateNodes, useT } from "@/lib/i18n"

export function AgentRunAttribution({ clientName }: { readonly clientName: string }) {
  const t = useT()
  return (
    <p className="flex items-center gap-1.5 self-end text-[11px] text-white/65" role="status">
      <Bot className="h-3.5 w-3.5 shrink-0 text-primary-ink" aria-hidden />
      <span>{clientName ? interpolateNodes(t("freecutAi.agent.run.askedBy"), { app: <bdi>{clientName}</bdi> }) : t("freecutAi.agent.run.askedByOutside")}</span>
    </p>
  )
}
