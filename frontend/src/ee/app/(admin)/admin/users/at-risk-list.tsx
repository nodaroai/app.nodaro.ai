import { Link } from "react-router-dom"
import { Badge } from "@/components/ui/badge"
import { SourceDot } from "@/ee/components/admin/journey/source-badge"
import { isUnknownSource, UNKNOWN_SOURCE_KEY } from "@/ee/components/admin/journey/sources"
import { agoWords, dayWords, usd } from "@/ee/components/admin/numbers/format"
import { LanguageToggle, useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { HealthPill, Loaded, Pager, Table, Waiting, type Column } from "@/ee/components/admin/numbers/parts"
import { sourceWords } from "@/ee/components/admin/numbers/source-names"
import type { AtRiskPage, AtRiskRow } from "@/ee/components/admin/numbers/types"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"
import { TIER_COLORS } from "./parts/tier-colors"
import { keepSelectedText, openFromRow } from "./row-open"

const FREE: Words = { en: "free", he: "חינם" }

function Row({ row, blocked, onOpen, withValue }: { readonly row: AtRiskRow; readonly blocked: boolean; readonly onOpen: () => void; /** Whether what they are worth is told. */ readonly withValue: boolean }) {
  const { say, lang } = useNumbersLanguage()
  const tier = row.tier ?? "free"
  const reason = row.mainReason ? say(row.mainReason.text) : "—"
  const source = row.source ?? UNKNOWN_SOURCE_KEY
  return (
    <tr className="cursor-pointer border-t hover:bg-muted/30" onClickCapture={keepSelectedText} onClick={(e) => openFromRow(e, onOpen)}>
      <th scope="row" className="px-3 py-2 text-start font-medium">
        {/* The row's real link: the keyboard reaches it, and it opens in a new tab. */}
        <Link
          to={`/admin/users/${encodeURIComponent(row.userId)}`}
          dir="ltr"
          draggable={false}
          className="select-text rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {row.email ?? row.userId}
        </Link>
        {blocked && (
          <Badge variant="destructive" className="ms-2">
            {say({ en: "Blocked", he: "חסום" })}
          </Badge>
        )}
      </th>
      <td className="px-3 py-2">
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${TIER_COLORS[tier] ?? TIER_COLORS.free}`}>{tier === "free" ? say(FREE) : tier}</span>
      </td>
      <td className="px-3 py-2">
        <HealthPill score={row.score} risk={row.risk} />
      </td>
      <td className="max-w-[360px] px-3 py-2">{reason}</td>
      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground" title={row.lastActiveOn ? dayWords(row.lastActiveOn, lang) : undefined}>
        {say(agoWords(row.lastActiveOn, row.asOf))}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">
        <span className="font-mono">{usd(row.netUsd ?? 0)}</span>
        {withValue && typeof row.valueUsd === "number" && (
          <span className="block text-xs text-muted-foreground">{say({ en: `worth ${usd(row.valueUsd)}`, he: `שווי ${usd(row.valueUsd)}` })}</span>
        )}
      </td>
      <td className="px-3 py-2">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs" data-source={source}>
          {!isUnknownSource(source) && <SourceDot sourceKey={source} />}
          {say(sourceWords(source))}
        </span>
      </td>
    </tr>
  )
}

const NET_HINT: Words = {
  en: "After fees and refunds; under it what they are worth: less what their runs cost us. The list is sorted by it.",
  he: "אחרי עמלות והחזרים; מתחת, השווי: פחות מה שעלו לנו ההרצות. הרשימה ממוינת לפיו.",
}
/** The same, where what their runs cost is not told. */
const NET_HINT_WITHOUT_VALUE: Words = { en: "After fees and refunds.", he: "אחרי עמלות והחזרים." }

function headOf(say: (words: Words) => string, withValue: boolean): readonly Column[] {
  return [
    { key: "email", label: say({ en: "Email", he: "דואר אלקטרוני" }) },
    { key: "plan", label: say({ en: "Plan", he: "מנוי" }) },
    { key: "health", label: say({ en: "Health", he: "בריאות" }) },
    { key: "reason", label: say({ en: "Main reason", he: "הסיבה העיקרית" }) },
    { key: "last", label: say({ en: "Last active", he: "פעילות אחרונה" }) },
    { key: "net", label: say({ en: "Net paid", he: "שולם נטו" }), end: true, hint: say(withValue ? NET_HINT : NET_HINT_WITHOUT_VALUE) },
    { key: "source", label: say({ en: "Source", he: "מקור" }) },
  ]
}

/** Why the list is empty; nothing while its answer is not here. */
function Empty({ asOf, isWaiting }: { readonly asOf: string | null; readonly isWaiting: boolean }) {
  const { say } = useNumbersLanguage()
  const words: Words = asOf === null ? { en: "The numbers have not been counted yet: they are counted every night.", he: "המספרים עוד לא חושבו. הם מחושבים כל לילה." } : { en: "Nobody here is at risk of leaving.", he: "אין כאן מי שבסיכון לעזוב." }
  return (
    <tr>
      <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
        {isWaiting ? "…" : say(words)}
      </td>
    </tr>
  )
}

/** How many there are, as of which night; in which order only where what they are worth is told. */
function howManyWords(total: number, asOf: string | null, withValue: boolean): Words {
  const on: Words = { en: `s of ${dayWords(asOf, "en")}.`, he: `נכון ל־${dayWords(asOf, "he")}.` }
  if (total === 0) return { en: `A${on.en}`, he: on.he }
  if (total === 1) return { en: `1 may leave, a${on.en}`, he: `לקוח אחד עלול לעזוב, ${on.he}` }
  const n = total.toLocaleString("en-US")
  if (!withValue) return { en: `${n} may leave, a${on.en}`, he: `${n} עלולים לעזוב, ${on.he}` }
  return { en: `${n} may leave. The ones worth most first, a${on.en}`, he: `${n} עלולים לעזוב. מי ששווים הכי הרבה ראשונים, ${on.he}` }
}

/** Nothing while it is not known. */
function HowMany({ total, asOf, withValue }: { readonly total: number | null; readonly asOf: string | null; readonly withValue: boolean }) {
  const { say } = useNumbersLanguage()
  return <p className="text-sm text-muted-foreground">{total === null ? "" : say(howManyWords(total, asOf, withValue))}</p>
}

/**
 * The customers at risk of leaving, the ones worth most first, with the main
 * reason of each. Two columns more than the table knows of an account, Health
 * and Main reason, in place of the credit columns, so it still fits without
 * scrolling sideways. The next best action is on the account's own page.
 * Where the deployment hides its provider details what each is worth (what
 * they paid less what their runs cost) is told nowhere.
 */
export function AtRiskList({
  data,
  isLoading,
  isWaiting,
  error,
  page,
  pageSize,
  blockedIds,
  onPage,
  onOpen,
}: {
  readonly data: AtRiskPage | undefined
  readonly isLoading: boolean
  /** The rows are those of the question before, until this one's come. */
  readonly isWaiting: boolean
  readonly error: Error | null
  readonly page: number
  readonly pageSize: number
  readonly blockedIds: ReadonlySet<string>
  readonly onPage: (page: number) => void
  readonly onOpen: (userId: string) => void
}) {
  const { say, dir, lang } = useNumbersLanguage()
  const withValue = !useProviderDetailsHidden()
  const asOf = data?.asOf ?? null
  const counted = data !== undefined && asOf !== null && !isWaiting ? data.total : null
  return (
    <section dir={dir} lang={lang} aria-label={say({ en: "At risk of leaving", he: "בסיכון לעזוב" })} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <HowMany total={counted} asOf={asOf} withValue={withValue} />
        <LanguageToggle />
      </div>
      <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
        <Waiting on={isWaiting}>
          <Table
            label={say({ en: "Customers at risk of leaving", he: "לקוחות בסיכון לעזוב" })}
            head={headOf(say, withValue)}
          >
            {(data?.rows ?? []).map((row) => (
              <Row key={row.userId} row={row} blocked={blockedIds.has(row.userId)} onOpen={() => onOpen(row.userId)} withValue={withValue} />
            ))}
            {data?.total === 0 && <Empty asOf={asOf} isWaiting={isWaiting} />}
          </Table>
          {data && <Pager page={page} pageSize={pageSize} total={data.total} waiting={isWaiting} onPage={onPage} />}
        </Waiting>
      </Loaded>
    </section>
  )
}
