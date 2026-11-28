import { channelLabel } from "./channels"
import { israelDay, israelTime, itemText, sameIsraelDay } from "./format"
import type { JourneyVisit, TimelineItem } from "./types"

type Tone = "page" | "step" | "signup" | "paid"

function toneOf(item: TimelineItem): Tone {
  if (item.kind === "page") return "page"
  if (item.name === "signup") return "signup"
  if (item.name === "paid") return "paid"
  return "step"
}

const DOT: Readonly<Record<Tone, string>> = {
  page: "h-2.5 w-2.5 bg-blue-500",
  step: "h-2.5 w-2.5 bg-purple-500",
  signup: "h-3 w-3 bg-green-600",
  paid: "h-3.5 w-3.5 bg-green-600",
}

const TEXT: Readonly<Record<Tone, string>> = {
  page: "",
  step: "",
  signup: "font-semibold text-green-700 dark:text-green-400",
  paid: "font-bold text-green-700 dark:text-green-400",
}

function visitHeading(visit: JourneyVisit, index: number, previous: JourneyVisit | undefined): string {
  const ordinal = index === 0 ? "First visit" : `Visit ${index + 1}`
  if (visit.id === null) return "Outside a tracked visit"
  const when = previous && sameIsraelDay(previous.startedAt, visit.startedAt) ? "same day" : israelDay(visit.startedAt)
  const from = visit.channel ? ` · ${channelLabel(visit.channel)}${visit.source ? ` (${visit.source})` : ""}` : ""
  return `${ordinal} · ${when}${from}`
}

/** One line: the Israel time, a dot, and what happened; a page shows its full address on hover. */
function Line({ item }: { readonly item: TimelineItem }) {
  const tone = toneOf(item)
  const title = item.kind === "page" ? `https://${item.site}${item.path}` : undefined
  return (
    <li className="grid grid-cols-[3.5rem_1rem_minmax(0,1fr)] items-start gap-x-3 py-1.5">
      <span className="font-mono text-xs tabular-nums text-muted-foreground pt-0.5">{israelTime(item.at)}</span>
      <span className="flex justify-center pt-1.5">
        <span className={`rounded-full ${DOT[tone]}`} aria-hidden />
      </span>
      <span className={`text-sm break-words ${TEXT[tone]}`} title={title}>
        {itemText(item)}
      </span>
    </li>
  )
}

export function JourneyTimeline({ visits, truncated }: { readonly visits: readonly JourneyVisit[]; readonly truncated: boolean }) {
  if (visits.length === 0) {
    return <p className="text-sm text-muted-foreground">No visits were tracked for this account.</p>
  }
  return (
    <div className="space-y-4">
      {visits.map((visit, i) => (
        <section key={visit.id ?? `untracked-${i}`} aria-label={visitHeading(visit, i, visits[i - 1])}>
          <h4 className="text-xs font-semibold text-muted-foreground py-1">{visitHeading(visit, i, visits[i - 1])}</h4>
          <ol>
            {visit.items.map((item, j) => (
              <Line key={`${item.at}-${j}`} item={item} />
            ))}
          </ol>
        </section>
      ))}
      <p className="text-xs text-muted-foreground">
        All times are Israel time. Point at a page to see its full address.
        {truncated ? " Only the first visits are shown." : ""}
      </p>
    </div>
  )
}
