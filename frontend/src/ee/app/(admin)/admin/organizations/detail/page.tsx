import { Link, useParams } from "react-router-dom"
import { useOrganization } from "@/ee/components/admin/numbers/api"
import { agoWords, count, dayWords, NONE, percent } from "@/ee/components/admin/numbers/format"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { HealthPill, Loaded, NumbersPage, Panel, RISK_WORDS, Table, Tile } from "@/ee/components/admin/numbers/parts"
import type { OrganizationView, OrgMember, OrgWorkspace, Risk } from "@/ee/components/admin/numbers/types"
import { WhereOffered } from "../../numbers/where-offered"

/**
 * One organization for the platform's admins, next to the per-user dashboard:
 * its members, who is active, seats in use, what it spends and how it is doing.
 * Read only. What its people make is never here, and whether it may operate is
 * decided on the organizations list.
 */

const STATUS_WORDS: Readonly<Record<string, Words>> = {
  active: { en: "Active", he: "פעיל" },
  pending: { en: "Awaiting review", he: "מחכה לאישור" },
  suspended: { en: "Suspended", he: "מושעה" },
  deleted: { en: "Deleted", he: "נמחק" },
}

/** Of a member: what their place in the organization is. */
const MEMBER_STATUS_WORDS: Readonly<Record<string, Words>> = {
  active: { en: "Active", he: "בפעילות" },
  pending: { en: "Awaiting review", he: "בהמתנה לאישור" },
  suspended: { en: "Suspended", he: "בהשעיה" },
  inactive: { en: "Inactive", he: "ללא פעילות" },
  removed: { en: "Removed", he: "מחוץ לארגון" },
}

const KIND_WORDS: Readonly<Record<string, Words>> = { team: { en: "Team", he: "צוות" }, school: { en: "School", he: "בית ספר" } }
const ROLE_WORDS: Readonly<Record<string, Words>> = {
  owner: { en: "Owner", he: "בעלים" },
  admin: { en: "Admin", he: "ניהול" },
  member: { en: "Member", he: "חברות" },
}

const wordsOr = (words: Readonly<Record<string, Words>>, key: string): Words => words[key] ?? { en: key, he: key }

/** The organization's risk, from its score: the same bands as a customer's. */
export const riskOfScore = (score: number): Risk => (score < 40 ? "high" : score < 60 ? "medium" : "low")

const DAYS = 30

/** How long the credits last at this pace, in the workspaces' budgets and outside them; null when nothing is spent, or it has no credits of its own. */
export function creditsLast(o: Pick<OrganizationView, "credits" | "spend">): Words | null {
  if (!o.credits || o.spend.last30 === 0) return null
  const days = Math.floor(o.credits.left / (o.spend.last30 / DAYS))
  if (days < 1) return { en: "about to run out", he: "עומדים להיגמר" }
  if (days < 14) return { en: `about ${days} days at this pace`, he: `בערך ${days} ימים בקצב הזה` }
  const weeks = Math.round(days / 7)
  return weeks < 9 ? { en: `about ${weeks} weeks at this pace`, he: `בערך ${weeks} שבועות בקצב הזה` } : { en: "for months at this pace", he: "לחודשים בקצב הזה" }
}

const credits = (n: number): Words => ({ en: `${count(n)} cr`, he: `${count(n)} קרדיטים` })

function Tiles({ o }: { readonly o: OrganizationView }) {
  const { say } = useNumbersLanguage()
  const last = creditsLast(o)
  const { health } = o
  const active = o.members.filter((m) => m.status === "active").length
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <Tile
        label={say({ en: "Members", he: "חברים" })}
        value={count(active)}
        note={o.invited > 0 ? say({ en: `and ${o.invited} ${o.invited === 1 ? "invitation" : "invitations"} waiting`, he: o.invited === 1 ? "והזמנה אחת מחכה" : `ועוד ${o.invited} הזמנות מחכות` }) : undefined}
      />
      <Tile label={say({ en: "Seats in use", he: "מושבים בשימוש" })} value={say(
          health.seatsKnown
            ? { en: `${health.seatsInUse} of ${health.seats}`, he: `${health.seatsInUse} מתוך ${health.seats}` }
            : { en: `at least ${health.seatsInUse} of ${health.seats}`, he: `לפחות ${health.seatsInUse} מתוך ${health.seats}` },
        )} note={say({ en: "active in the last 30 days", he: "פעילים ב־30 הימים האחרונים" })} />
      <Tile
        label={say({ en: "Spent, last 30 days", he: "הוצא ב־30 הימים האחרונים" })}
        value={say(credits(o.spend.last30))}
        note={say({ en: `${count(o.spend.before30)} in the 30 before`, he: `${count(o.spend.before30)} ב־30 שלפני כן` })}
      />
      <Tile label={say({ en: "Credits left", he: "קרדיטים שנשארו" })} value={o.credits ? say(credits(o.credits.left)) : NONE} note={last ? say(last) : undefined} />
      <Tile label={say({ en: "Health", he: "בריאות" })} value={String(health.score)} note={say({ en: `risk of leaving: ${RISK_WORDS[riskOfScore(health.score)].en.toLowerCase()}`, he: `סיכון לעזוב: ${RISK_WORDS[riskOfScore(health.score)].he}` })} />
    </dl>
  )
}

function memberStatus(m: OrgMember, seatsKnown: boolean): Words {
  if (m.status !== "active" || m.seatInUse) return wordsOr(MEMBER_STATUS_WORDS, m.status)
  return seatsKnown ? { en: "Not active in 30 days", he: "ללא פעילות ב־30 יום" } : { en: "Not seen in 30 days", he: "לא ידוע על פעילות ב־30 יום" }
}

function MemberRow({ m, today, seatsKnown }: { readonly m: OrgMember; readonly today: string; readonly seatsKnown: boolean }) {
  const { say } = useNumbersLanguage()
  const active = m.status === "active"
  return (
    <tr className="border-t">
      <th scope="row" className="px-3 py-2 text-start font-medium">
        <Link to={`/admin/users/${m.userId}`} className="underline-offset-2 hover:underline">
          <span dir="ltr">{m.email ?? m.userId}</span>
        </Link>
        {m.fullName && <span className="block text-xs font-normal text-muted-foreground">{m.fullName}</span>}
      </th>
      <td className="px-3 py-2">{say(wordsOr(ROLE_WORDS, m.role))}</td>
      <td className="px-3 py-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${active && m.seatInUse ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200" : "bg-muted text-muted-foreground"}`}>
          {say(memberStatus(m, seatsKnown))}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-2">{say(agoWords(m.lastActiveOn, today))}</td>
      <td className="px-3 py-2 text-end font-mono tabular-nums">{count(m.runs30)}</td>
      <td className="whitespace-nowrap px-3 py-2 text-end font-mono tabular-nums">{count(m.credits30)}</td>
      <td className="px-3 py-2">
        <HealthPill score={m.score} risk={m.risk} />
      </td>
    </tr>
  )
}

function Workspace({ w }: { readonly w: OrgWorkspace }) {
  const { say } = useNumbersLanguage()
  const share = w.allocated && w.allocated > 0 ? Math.min(1, (w.spent ?? 0) / w.allocated) : null
  const left = w.allocated === null ? null : Math.max(0, w.allocated - (w.spent ?? 0) - (w.reserved ?? 0))
  return (
    <div className="min-w-0 space-y-2 rounded-lg border p-4">
      <div className="flex items-baseline justify-between gap-3">
        <strong className="truncate">{w.name}</strong>
        <span className="flex-none text-sm text-muted-foreground">
          {w.archivedAt ? say({ en: "archived", he: "בארכיון" }) : say({ en: `${count(w.members)} ${w.members === 1 ? "member" : "members"}`, he: w.members === 1 ? "חבר אחד" : `${count(w.members)} חברים` })}
        </span>
      </div>
      {share !== null && (
        <div className="h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={say({ en: `${percent(share)} of its budget used`, he: `${percent(share)} מהתקציב נוצל` })}>
          <div className={`h-full ${share >= 0.9 ? "bg-amber-500" : "bg-green-500"}`} style={{ width: `${share * 100}%` }} />
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {w.allocated === null
          ? say({ en: `No budget: nothing can run in it until it is given one · ${count(w.credits30)} spent in the last 30 days`, he: `אין תקציב: אי אפשר להריץ בה כלום עד שיוקצה · ${count(w.credits30)} הוצאו ב־30 הימים האחרונים` })
          : say({ en: `${count(w.spent ?? 0)} of ${count(w.allocated)} cr used · ${count(left ?? 0)} left`, he: `${count(w.spent ?? 0)} מתוך ${count(w.allocated)} קרדיטים נוצלו · נשארו ${count(left ?? 0)}` })}
      </p>
    </div>
  )
}

/** What the organization's score is made of. */
function Why({ o }: { readonly o: OrganizationView }) {
  const { say } = useNumbersLanguage()
  const { membersAtRisk, reasons } = o.health
  const atRisk: Words = membersAtRisk === 1 ? { en: "1 member is at risk of leaving.", he: "חבר אחד בסיכון לעזוב." } : { en: `${count(membersAtRisk)} members are at risk of leaving.`, he: `${count(membersAtRisk)} חברים בסיכון לעזוב.` }
  return (
    <Panel title={say({ en: "Why", he: "למה" })}>
      <ul className="space-y-1.5 text-sm">
        {reasons.map((r) => (
          <li key={r.rule} className="flex gap-3">
            <span dir="ltr" className={`w-10 flex-none text-end font-mono font-semibold tabular-nums ${r.points >= 0 ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
              {r.points > 0 ? `+${r.points}` : r.points}
            </span>
            <span>{say(r.text)}</span>
          </li>
        ))}
      </ul>
      {membersAtRisk > 0 && <p className="text-sm text-muted-foreground">{say(atRisk)}</p>}
    </Panel>
  )
}

function Members({ o }: { readonly o: OrganizationView }) {
  const { say } = useNumbersLanguage()
  const today = new Date().toISOString().slice(0, 10)
  return (
    <Panel title={say({ en: "Members", he: "חברים" })} hint={say({ en: "Spent counts only runs paid by the organization; a member's own runs are not part of it.", he: "ההוצאה סופרת רק הרצות שהארגון שילם עליהן. הרצות אישיות של חברים לא נספרות." })}>
      <Table
        label={say({ en: "Members", he: "חברים" })}
        head={[
          { key: "member", label: say({ en: "Member", he: "חבר" }) },
          { key: "role", label: say({ en: "Role", he: "תפקיד" }) },
          { key: "status", label: say({ en: "Status", he: "מצב" }) },
          { key: "last", label: say({ en: "Last active", he: "פעילות אחרונה" }) },
          { key: "runs", label: say({ en: "Runs, 30 days", he: "הרצות, 30 יום" }), end: true },
          { key: "spent", label: say({ en: "Credits spent, 30 days", he: "קרדיטים שהוצאו, 30 יום" }), end: true },
          { key: "health", label: say({ en: "Health", he: "בריאות" }) },
        ]}
      >
        {o.members.map((m) => (
          <MemberRow key={m.userId} m={m} today={today} seatsKnown={o.health.seatsKnown} />
        ))}
      </Table>
    </Panel>
  )
}

function Workspaces({ o }: { readonly o: OrganizationView }) {
  const { say } = useNumbersLanguage()
  return (
    <Panel
      title={say({ en: "Workspaces and budgets", he: "סביבות עבודה ותקציבים" })}
      hint={say({
        en: "Seats in use are members who ran something or visited in the last 30 days. There are no seat limits or seat prices today.",
        he: "מושבים בשימוש הם חברים שהריצו משהו או ביקרו ב־30 הימים האחרונים. היום אין מגבלת מושבים ואין מחיר למושב.",
      })}
    >
      {o.credits && o.credits.unallocated > 0 && (
        <p className="text-sm text-muted-foreground">
          {say({
            en: `${count(o.credits.unallocated)} cr were given to no workspace yet. A run is paid from its workspace's budget only.`,
            he: `${count(o.credits.unallocated)} קרדיטים עוד לא הוקצו לאף סביבת עבודה. הרצה משולמת רק מהתקציב של סביבת העבודה שלה.`,
          })}
        </p>
      )}
      {o.workspaces.length === 0 ? (
        <p className="text-sm text-muted-foreground">{say({ en: "No workspaces.", he: "אין סביבות עבודה." })}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {o.workspaces.map((w) => (
            <Workspace key={w.id} w={w} />
          ))}
        </div>
      )}
    </Panel>
  )
}

function Body({ o }: { readonly o: OrganizationView }) {
  return (
    <>
      <Tiles o={o} />
      <Why o={o} />
      <Members o={o} />
      <Workspaces o={o} />
    </>
  )
}

export default function AdminOrganizationPage() {
  const { say } = useNumbersLanguage()
  return (
    <WhereOffered title={say({ en: "Organization", he: "ארגון" })}>
      <OrganizationPage />
    </WhereOffered>
  )
}

function OrganizationPage() {
  const { id = "" } = useParams()
  const { say, lang } = useNumbersLanguage()
  const { data: o, isLoading, error } = useOrganization(id)
  const subtitle = o ? (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{say(wordsOr(STATUS_WORDS, o.status))}</span>
      <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{say(wordsOr(KIND_WORDS, o.kind))}</span>
      <span>
        {say({ en: "Owner ", he: "בעלים: " })}
        <bdi>{o.owner?.email ?? NONE}</bdi>
      </span>
      <span aria-hidden>·</span>
      <span>{say({ en: `created ${dayWords(o.createdAt, "en")}`, he: `נוצר ב־${dayWords(o.createdAt, lang)}` })}</span>
      <span aria-hidden>·</span>
      <bdi>{o.slug}</bdi>
    </span>
  ) : undefined
  return (
    <NumbersPage
      title={o?.name ?? say({ en: "Organization", he: "ארגון" })}
      subtitle={subtitle}
      crumbs={
        <Link to="/admin/organizations" className="hover:underline">
          {say({ en: "Organizations", he: "ארגונים" })}
        </Link>
      }
      actions={
        o?.owner ? (
          <Link to={`/admin/users/${o.owner.userId}`} className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">
            {say({ en: "Open the owner's page", he: "לדף של הבעלים" })}
          </Link>
        ) : undefined
      }
    >
      <Loaded isLoading={isLoading} error={error} ready={o !== undefined}>
        {o && <Body o={o} />}
      </Loaded>
    </NumbersPage>
  )
}
