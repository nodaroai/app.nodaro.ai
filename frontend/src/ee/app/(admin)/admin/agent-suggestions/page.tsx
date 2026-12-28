/**
 * Admin → Suggestions from agents: what customers' connected agents sent with
 * `send_suggestion`, the similar ones together, each with the customers who
 * sent it. The team marks a status and can write to a customer; nothing a
 * suggestion says is acted on.
 */
import { useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { usePanelLanguage } from "@/ee/lib/admin-panel-language"
import { useAgentSuggestions, useMarkSuggestions, type SuggestionGroup, type SuggestionStatus } from "@/ee/hooks/queries/use-agent-suggestions"
import { ALL, FAILED, FILTER, LOADING, NONE, NOT_SAVED, RETRY, STATUS, SUBTITLE, TITLE, cutLine } from "./copy"
import { SuggestionCard } from "./suggestion-card"

type Shown = SuggestionStatus | "all"
const SHOWN: readonly Shown[] = ["all", "new", "reviewed", "resolved", "dismissed"]
const NO_GROUPS: readonly SuggestionGroup[] = []

export default function AdminAgentSuggestions() {
  const [lang] = usePanelLanguage()
  const [shown, setShown] = useState<Shown>("all")
  const list = useAgentSuggestions()
  const mark = useMarkSuggestions()
  const groups = list.data?.groups ?? NO_GROUPS
  const of = (status: Shown) => (status === "all" ? groups : groups.filter((group) => group.status === status))
  const listed = of(shown)

  return (
    <div dir={lang === "he" ? "rtl" : "ltr"} lang={lang} className="mx-auto w-full min-w-0 max-w-4xl space-y-5 px-4 pb-20 pt-4 sm:px-6 sm:pt-6">
      <header className="space-y-1">
        <h1 className="text-xl font-bold">{TITLE[lang]}</h1>
        <p className="text-sm text-muted-foreground">{SUBTITLE[lang]}</p>
      </header>

      <div role="group" aria-label={FILTER[lang]} className="flex flex-wrap gap-2">
        {SHOWN.map((status) => (
          <Button key={status} className="h-11" variant={shown === status ? "default" : "outline"} aria-pressed={shown === status} onClick={() => setShown(status)}>
            {(status === "all" ? ALL : STATUS[status])[lang]} ({of(status).length})
          </Button>
        ))}
      </div>

      {mark.isError && <p role="alert" className="text-sm text-destructive">{NOT_SAVED[lang]}</p>}

      {list.isError ? (
        <div role="alert" className="space-y-3 text-sm">
          <p>{FAILED[lang]}</p>
          <Button className="h-11" variant="outline" onClick={() => void list.refetch()}>{RETRY[lang]}</Button>
        </div>
      ) : list.data === undefined ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden className="h-4 w-4 animate-spin" />{LOADING[lang]}</p>
      ) : listed.length === 0 ? (
        <p className="text-sm text-muted-foreground">{NONE[lang]}</p>
      ) : (
        <ul className="space-y-3">
          {listed.map((group) => (
            <SuggestionCard
              key={group.sent[0]!.id}
              group={group}
              lang={lang}
              saving={mark.isPending}
              onStatus={(status) => mark.mutate({ ids: group.sent.map((sent) => sent.id), status })}
            />
          ))}
        </ul>
      )}
      {list.data && list.data.read < list.data.total && <p className="text-xs text-muted-foreground">{cutLine(lang, list.data.read, list.data.total)}</p>}
    </div>
  )
}
