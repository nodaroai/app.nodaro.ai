import { useId } from "react"
import { Link } from "react-router-dom"
import { Mail } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { PanelLang } from "@/ee/lib/admin-panels-types"
import type { SentSuggestion, SuggestionGroup, SuggestionStatus } from "@/ee/hooks/queries/use-agent-suggestions"
import { ABOUT, NO_EMAIL, REPLY, RESULT, RUN, STATUS, STATUS_LABEL, TYPE, UNKNOWN_AGENT, sentLine, whoSent } from "./copy"

const STATUSES = Object.keys(STATUS) as SuggestionStatus[]
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const ACTION = "inline-flex min-h-11 items-center gap-1.5 font-medium underline-offset-4 hover:underline"

/** A mail to the customer in the admin's own mail program: nothing is sent from here. */
const mailTo = (email: string, title: string): string => `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(title)}`

/** One customer's sending: who, when, with which agent, and what it is about. */
function Sent({ sent, lang }: { readonly sent: SentSuggestion; readonly lang: PanelLang }) {
  return (
    <li className="space-y-1 border-t pt-3 text-sm">
      <p className="flex flex-wrap items-center gap-x-3">
        <bdi className="break-all font-medium">{sent.email ?? NO_EMAIL[lang]}</bdi>
        <bdi className="text-muted-foreground">{sent.agent ?? UNKNOWN_AGENT[lang]}</bdi>
        <time className="text-muted-foreground" dateTime={sent.createdAt}>
          {new Date(sent.createdAt).toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" })}
        </time>
      </p>
      <p dir="auto" className="whitespace-pre-wrap break-words">{sent.details}</p>
      <p className="flex flex-wrap items-center gap-x-4 text-muted-foreground">
        {sent.tool && <span>{ABOUT[lang]}: <bdi>{sent.tool}</bdi></span>}
        {sent.runId && (
          <span className="break-all">
            {RUN[lang]}: {UUID.test(sent.runId) ? <Link to={`/admin/job/${sent.runId}`} className={ACTION}><bdi>{sent.runId}</bdi></Link> : <bdi>{sent.runId}</bdi>}
          </span>
        )}
        {sent.link?.startsWith("https://") && (
          <a href={sent.link} title={sent.link} target="_blank" rel="noreferrer noopener" className={ACTION}>{RESULT[lang]}</a>
        )}
        {sent.email && (
          <a href={mailTo(sent.email, sent.title)} className={`${ACTION} text-foreground`}>
            <Mail aria-hidden className="h-4 w-4" />{REPLY[lang]}
          </a>
        )}
      </p>
    </li>
  )
}

export function SuggestionCard({ group, lang, saving, onStatus }: {
  readonly group: SuggestionGroup
  readonly lang: PanelLang
  readonly saving: boolean
  readonly onStatus: (status: SuggestionStatus) => void
}) {
  const id = useId()
  const customers = new Set(group.sent.map((s) => s.userId ?? s.id)).size
  return (
    <li className="space-y-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{TYPE[group.type][lang]}</Badge>
        <h2 dir="auto" className="min-w-0 break-words font-semibold">{group.title}</h2>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-muted-foreground">{sentLine(lang, group.sent.length, customers)}</p>
        <div className="flex items-center gap-2">
          <label htmlFor={id}>{STATUS_LABEL[lang]}</label>
          <select
            id={id}
            className="h-11 rounded-md border bg-background px-3"
            value={group.status}
            disabled={saving}
            onChange={(e) => onStatus(e.target.value as SuggestionStatus)}
          >
            {STATUSES.map((status) => <option key={status} value={status}>{STATUS[status][lang]}</option>)}
          </select>
        </div>
      </div>
      <details open={group.sent.length === 1}>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">{whoSent(lang, group.sent.length)}</summary>
        <ul className="space-y-3">{group.sent.map((sent) => <Sent key={sent.id} sent={sent} lang={lang} />)}</ul>
      </details>
    </li>
  )
}
