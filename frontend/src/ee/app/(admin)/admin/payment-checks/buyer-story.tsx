import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { Loader2 } from "lucide-react"
import { useNumbersLanguage, type Lang, type Words } from "@/ee/components/admin/numbers/language"
import { useUserJourney } from "@/ee/components/admin/journey/api"
import { clarityRecordingsUrl } from "@/ee/components/admin/journey/format"
import type { PurchaseView } from "@/ee/lib/payment-checks-types"
import {
  arrivalSourceWords,
  buyerStory,
  clockWords,
  countryIn,
  deviceIn,
  pageLanguageIn,
  pagesWords,
  visitsWords,
  type BuyerStory as Story,
} from "./buyer-words"
import { spanWords, whenWords } from "./format"

/**
 * Who bought: where they came from, from which country and on what, and what
 * they did on the site before paying, in order. Read from the account's
 * journey; a buyer with no tracked visit (before tracking began, or who did not
 * allow it) is said so.
 */

const CLARITY_PROJECT_ID = import.meta.env.VITE_CLARITY_ID as string | undefined

const LINK = "font-semibold text-primary-ink underline-offset-2 hover:underline"

const STORY = {
  title: { en: "Who bought, and how they got here", he: "מי קנה, ואיך הגיע" },
  loading: { en: "Loading", he: "טוען" },
  failed: { en: "Where this buyer came from could not be read.", he: "לא הצלחנו לקרוא מאיפה הקונה הגיע." },
  unavailable: { en: "Visits are not tracked on this database yet.", he: "ביקורים עוד לא נרשמים במסד הנתונים הזה." },
  noVisit: {
    en: "No visit of this buyer was tracked: the account is older than the tracking, or the buyer did not allow it.",
    he: "לא נרשם אף ביקור של הקונה: החשבון ישן יותר מהמעקב, או שהקונה לא אישר אותו.",
  },
  country: { en: "Country", he: "מדינה" },
  device: { en: "Device", he: "מכשיר" },
  came: { en: "Came through", he: "הגיע דרך" },
  landing: { en: "First page", he: "דף הכניסה" },
  before: { en: "Before buying", he: "לפני הקנייה" },
  after: { en: "After buying", he: "אחרי הקנייה" },
  unknown: { en: "Not known", he: "לא ידוע" },
  steps: { en: "What they did, in order", he: "מה עשה, לפי הסדר" },
  recordings: { en: "Watch the recordings of the visits (Clarity)", he: "צפייה בהקלטות של הביקורים (Clarity)" },
  journey: { en: "The full journey on the account's page", he: "המסע המלא בדף של החשבון" },
} as const satisfies Readonly<Record<string, Words>>

const accountPath = (userId: string): string => `/admin/users/${encodeURIComponent(userId)}`

/** "Google search · campaign "spring" · searched "ai video"". */
function cameWords(story: Story, lang: Lang): string {
  if (!story.arrival) return STORY.unknown[lang]
  const campaign = story.campaign ? (lang === "he" ? `קמפיין "${story.campaign}"` : `campaign "${story.campaign}"`) : null
  const searched = story.searched ? (lang === "he" ? `חיפש "${story.searched}"` : `searched "${story.searched}"`) : null
  return [arrivalSourceWords(story.arrival)[lang], campaign, searched].filter(Boolean).join(" · ")
}

/** "1 visit, 6 pages · first visit 4 minutes before buying". */
function beforeWords(story: Story, lang: Lang): string {
  const pages = pagesWords(story.pagesBefore)[lang]
  const first =
    story.firstVisitBeforeMs === null
      ? null
      : lang === "he"
        ? `ביקור ראשון ${spanWords(story.firstVisitBeforeMs).he} לפני הקנייה`
        : `first visit ${spanWords(story.firstVisitBeforeMs).en} before buying`
  return [`${visitsWords(story.visitsBefore)[lang]}, ${pages}`, first].filter(Boolean).join(" · ")
}

/** "Came back 2 times: 2 Dec 2026, 13:30 (/mcp) · …". */
function afterWords(story: Story, lang: Lang): string | null {
  const n = story.visitsAfter.length
  if (n === 0) return null
  const head = lang === "he" ? (n === 1 ? "חזר לאתר פעם אחת" : `חזר לאתר ${n} פעמים`) : n === 1 ? "Came back once" : `Came back ${n} times`
  const shown = story.visitsAfter.slice(0, 5).map((visit) => `${whenWords(visit.startedAt, lang)}${visit.landingPath ? ` (${visit.landingPath})` : ""}`)
  return `${head}: ${shown.join(" · ")}${n > shown.length ? " …" : ""}`
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

function StoryBody({ story, purchase }: { readonly story: Story; readonly purchase: PurchaseView }) {
  const { say, lang } = useNumbersLanguage()
  if (!story.arrival && story.lines.length === 0) return <p className="text-sm text-muted-foreground">{say(STORY.noVisit)}</p>
  const pageLanguage = pageLanguageIn(story.landing?.path, lang)
  const after = afterWords(story, lang)
  return (
    <>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Fact label={say(STORY.country)}>{countryIn(story.arrival?.country, lang) ?? say(STORY.unknown)}</Fact>
        <Fact label={say(STORY.device)}>{deviceIn(story.arrival?.device, lang) ?? say(STORY.unknown)}</Fact>
        <Fact label={say(STORY.came)}>{cameWords(story, lang)}</Fact>
        <Fact label={say(STORY.landing)}>
          {story.landing ? (
            <>
              <span dir="ltr">{`${story.landing.site}${story.landing.path}`}</span>
              {pageLanguage && ` (${pageLanguage})`}
            </>
          ) : (
            say(STORY.unknown)
          )}
        </Fact>
        <Fact label={say(STORY.before)}>{beforeWords(story, lang)}</Fact>
        {after && <Fact label={say(STORY.after)}>{after}</Fact>}
      </dl>

      {story.lines.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-xs font-semibold text-muted-foreground">{say(STORY.steps)}</h4>
          <ol aria-label={say(STORY.steps)} className="space-y-1 text-sm">
            {story.lines.map((line, i) => (
              <li key={`${line.kind}-${line.at}-${i}`} className={`flex gap-3 ${line.kind === "visit" ? "font-medium" : ""}`}>
                <span dir="ltr" className="w-12 flex-none text-xs tabular-nums text-muted-foreground">
                  {line.at ? clockWords(line.at, purchase.occurredAt, lang) : ""}
                </span>
                <span className={`min-w-0 [overflow-wrap:anywhere] ${line.kind === "step" ? "ps-3" : ""} ${line.kind === "gap" ? "text-muted-foreground" : ""}`}>
                  {say(line.words)}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  )
}

export function BuyerStory({ purchase }: { readonly purchase: PurchaseView }) {
  const { say } = useNumbersLanguage()
  const { data, isLoading, error } = useUserJourney(purchase.userId)
  const firstTried = purchase.attempts[0]?.occurredAt ?? purchase.occurredAt
  return (
    <section aria-label={say(STORY.title)} className="space-y-3 rounded-lg border p-4">
      <h3 className="text-sm font-semibold">{say(STORY.title)}</h3>
      {isLoading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {say(STORY.loading)}…
        </p>
      )}
      {error && <p className="text-sm text-muted-foreground">{say(STORY.failed)}</p>}
      {data?.unavailable && <p className="text-sm text-muted-foreground">{say(STORY.unavailable)}</p>}
      {data && !data.unavailable && <StoryBody story={buyerStory(data, firstTried, purchase.occurredAt)} purchase={purchase} />}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a href={clarityRecordingsUrl(CLARITY_PROJECT_ID, purchase.userId)} target="_blank" rel="noopener noreferrer" className={LINK}>
          {say(STORY.recordings)}
        </a>
        <Link to={accountPath(purchase.userId)} className={LINK}>
          {say(STORY.journey)}
        </Link>
      </div>
    </section>
  )
}
