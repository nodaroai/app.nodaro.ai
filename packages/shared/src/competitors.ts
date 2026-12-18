/**
 * Competitors — the wire contract of the competitor tracking area.
 *
 * A person tracks brands (competitors, or their own brand): their accounts,
 * where to look for posts that name them, and a schedule. Each scan reads the
 * accounts and searches the name, one Social Search page per search, and
 * produces action cards: what happened, why it matters, what to do, with the
 * posts it rests on.
 *
 * Why public: these are the shapes `/v1/competitors*` answers and the SDK's
 * `competitors` resource types; the card `kind` vocabulary is what a client
 * phrases a card by. How a card is decided is not part of the contract.
 */
import type { ExternalWalletRefusal } from "./external-wallet-refusal.js"
import type { SocialPlatform, SocialPost } from "./social-search.js"
import { SOCIAL_SEARCH_CREDITS_PER_PAGE } from "./social-search.js"

/** The accounts a scan reads straight from. */
export const COMPETITOR_ACCOUNT_KEYS = ["tiktok", "instagram", "youtube", "x", "linkedin", "meta_ads"] as const
export type CompetitorAccountKey = (typeof COMPETITOR_ACCOUNT_KEYS)[number]

/** Where a scan looks for posts that name the brand. */
export const COMPETITOR_ABOUT_PLATFORMS = ["tiktok", "instagram", "youtube", "x", "reddit", "linkedin"] as const
export type CompetitorAboutPlatform = (typeof COMPETITOR_ABOUT_PLATFORMS)[number]
export const COMPETITOR_DEFAULT_ABOUT_PLATFORMS: readonly CompetitorAboutPlatform[] = ["tiktok", "instagram", "youtube", "x", "reddit"]

export const COMPETITOR_SCHEDULES = ["off", "weekly", "daily"] as const
export type CompetitorSchedule = (typeof COMPETITOR_SCHEDULES)[number]

/** One search per account and per about-platform. */
export const COMPETITOR_SCAN_MAX_SEARCHES = COMPETITOR_ACCOUNT_KEYS.length + COMPETITOR_ABOUT_PLATFORMS.length
export const COMPETITOR_SCAN_NODE_TYPE = "competitor-scan"
/** How many brands one person can track. */
export const COMPETITORS_MAX = 50

export type CompetitorAccounts = Partial<Record<CompetitorAccountKey, string>>

/** A search of a brand: its account ("own") or its name ("about"). */
export type CompetitorSearchKind = "own" | "about"

/** One search a scan runs. */
export interface CompetitorSearch {
  readonly kind: CompetitorSearchKind
  readonly platform: SocialPlatform
  /** The term an about-search searches (a search term, or the name when the brand has none). Absent from an older server. */
  readonly term?: string
}

/**
 * The most search terms any brand can have (the platform's own ceiling; a plan
 * allows fewer). A platform admin has no cap on terms, only on one scan's
 * size (`COMPETITOR_SCAN_SEARCH_LIMIT`): one platform fits up to this many.
 */
export const COMPETITOR_SEARCH_TERMS_MAX = 100
/** A brand whose scan would run more searches than this (each account, and each about-platform once per term) cannot be saved or scanned. */
export const COMPETITOR_SCAN_SEARCH_LIMIT = 100
/** The longest a search term can be. */
export const COMPETITOR_SEARCH_TERM_MAX_LENGTH = 100
/** A brand scan is charged this id per Social Search page it runs, summed (a topic scan has its own, `TOPIC_SCAN_PAGE_CREDIT_ID`). */
export const COMPETITOR_SCAN_PAGE_CREDIT_ID = "competitor-scan:per-page"

/**
 * Search terms as the server keeps them: trimmed, inner whitespace collapsed,
 * a one-word `#tag` or `@handle` without its trailing punctuation (`#tag!` →
 * `#tag`), empty ones dropped, deduplicated without regard to case (the first
 * spelling wins). Lengths, the count and a term with no letter or digit are
 * the server's to refuse, not this function's to cut.
 */
export function normalizeSearchTerms(terms: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of terms) {
    const spaced = raw.trim().replace(/\s+/g, " ")
    // Combining marks (\p{M}) are part of a word: Hindi and Thai vowel signs are not punctuation.
    const stripped = /^[#@]\S+$/.test(spaced) ? spaced.replace(/[^\p{L}\p{M}\p{N}_]+$/u, "") : spaced
    // A tag with no word left ("#!") stays as sent, for the server to refuse with its reason.
    const term = /[\p{L}\p{N}]/u.test(stripped) ? stripped : spaced
    const key = term.toLowerCase()
    if (term === "" || seen.has(key)) continue
    seen.add(key)
    out.push(term)
  }
  return out
}

export interface TrackedCompetitor {
  readonly id: string
  readonly brand: string
  readonly website: string
  readonly accounts: CompetitorAccounts
  readonly aboutPlatforms: readonly CompetitorAboutPlatform[]
  /** The person's own brand: cards speak to them. */
  readonly isOwn: boolean
  readonly schedule: CompetitorSchedule
  readonly nextScanAt: string | null
  readonly lastScanAt: string | null
  readonly lastScanId: string | null
  /** Why the last scan (or scheduled start) fell short; null when it did not. */
  readonly lastScanError: string | null
  /**
   * What a deployment's external wallet said when it declined the scan that
   * `lastScanError` tells of: why, and the next step it offers at its own
   * link. Present only beside that line and only when the wallet said
   * something; absent otherwise, and from a server older than this field.
   */
  readonly lastScanWalletRefusal?: ExternalWalletRefusal
  /** A scan is running now. */
  readonly scanning: boolean
  /** Searches one scan runs. */
  readonly searches: number
  /** What the next scan searches. Absent from a server older than this field. */
  readonly searchPlan?: readonly CompetitorSearch[]
  /**
   * Phrases or #hashtags the searches for posts about the brand use instead
   * of its name, and that a post must name to count as about it. Empty: the
   * name. Absent from an older server.
   */
  readonly searchTerms?: readonly string[]
  /** Social Search pages one scan runs: the scan costs this many pages. Absent from an older server (one page per search). */
  readonly pages?: number
  readonly createdAt: string
  readonly updatedAt: string
}

/** What a brand's latest scan found on one platform, and what works for it there. */
export interface CompetitorPlatformTally {
  readonly platform: SocialPlatform
  /** The brand's own posts the scan kept there. */
  readonly own: number
  /** Posts about the brand the scan kept there. */
  readonly about: number
  /** The searches the scan ran there. */
  readonly searched: readonly CompetitorSearchKind[]
  /** Of those, the ones that failed; null when the scan cannot say which (a scan stored before this was kept, that had failures). */
  readonly failed: readonly CompetitorSearchKind[] | null
  /** Its typical reach there, in `unit`; null while too few of its posts, or until its next scan. */
  readonly usual: number | null
  readonly unit: "views" | "points" | "likes" | null
  /** What its best posts there share most strongly; null when nothing stands out, or until its next scan. */
  readonly top: BrandLesson | null
  /** The account's followers at this scan; null when the platform gives none (YouTube, Reddit) or no post of its own was read. Absent from an older server. */
  readonly followers?: number | null
}

/** A brand's latest scan, platform by platform. */
export interface CompetitorBrandTally {
  readonly scanId: string
  readonly at: string
  readonly platforms: readonly CompetitorPlatformTally[]
}

export const ACTION_CARD_KINDS = [
  "outlier",
  "launch",
  "complaints",
  "spreading",
  "sound",
  "mentions_up",
  "pace",
  "market_sound",
  "top_in_sources",
] as const
export type ActionCardKind = (typeof ACTION_CARD_KINDS)[number]

/** 1 = act now · 2 = an opening worth taking · 3 = good to know. */
export type ActionCardPriority = 1 | 2 | 3

export interface ActionCard {
  /** Stable across scans for the same finding. */
  readonly id: string
  readonly kind: ActionCardKind
  readonly priority: ActionCardPriority
  /** How strong the finding is within its kind, 0 to 1. The API returns
   *  cards already in order (priority, then kind, then strength). */
  readonly strength?: number
  /** The tracked brand it is about; null for a market card. */
  readonly subjectId: string | null
  /**
   * The numbers and words to phrase the card with. Common: `brand`, `own`.
   * Per kind: outlier `platform, ratio, over100, reach, usual, unit` ·
   * launch `firstLine, posts` · complaints `count, example` · spreading and
   * top_in_sources `platform, reach, perDay, unit, firstLine` · sound
   * `soundTitle, posts, views` · market_sound `soundTitle, brands, views` ·
   * mentions_up `now, before` · pace `platform, recent, before`.
   */
  readonly params: Readonly<Record<string, string | number | boolean | readonly string[]>>
  /** Ids of the posts it rests on (at most four). */
  readonly evidence: readonly string[]
  /** English text, for surfaces that do not phrase cards themselves. */
  readonly title: string
  readonly why: string
  readonly action: string
}

/** A post a scan found, with whose it is. */
export type CompetitorPost = SocialPost & { readonly role: "own" | "about" | "market" }

export interface CompetitorScanCounts {
  readonly own: number
  readonly about: number
  readonly searches: number
  readonly failedSearches: number
  /** The searches that returned, as `<own|about>:<platform>`. */
  readonly okSearches?: readonly string[]
}

export interface CompetitorScanSummary {
  readonly id: string
  readonly at: string
  readonly counts: CompetitorScanCounts
  readonly cards: number
}

export interface CompetitorScan {
  readonly id: string
  readonly at: string
  readonly counts: CompetitorScanCounts
  readonly posts: readonly CompetitorPost[]
  readonly cards: readonly ActionCard[]
}

/** `GET /v1/competitors`. */
export interface CompetitorListResult {
  readonly data: readonly TrackedCompetitor[]
  /** How many months of scans your plan keeps (older scans are deleted at a brand's next scan). Absent from an older server. */
  readonly historyMonths?: number
  /** Your plan's caps; null = no cap. Absent from an older server. */
  readonly limits?: CompetitorLimits
}

/** What a plan allows a person on the Competitors page. */
export interface CompetitorLimits {
  /** Search terms per brand; 0 = the name only; null = no cap. */
  readonly searchTerms: number | null
}

/** One platform as one scan found and read it. Numbers a scan stored before they were kept answer null. */
export interface CompetitorHistoryPlatform {
  readonly platform: SocialPlatform
  readonly own: number | null
  readonly about: number | null
  /** The account's followers at that scan; null when the platform gives none. */
  readonly followers: number | null
  /** The brand's usual reach there as learned at that scan, in `unit`. */
  readonly usual: number | null
  readonly unit: "views" | "points" | "likes" | null
}

export interface CompetitorHistoryPoint {
  readonly id: string
  readonly at: string
  readonly platforms: readonly CompetitorHistoryPlatform[]
}

/** `GET /v1/competitors/:id/history`: the brand's scans, oldest first. */
export interface CompetitorHistory {
  readonly scans: readonly CompetitorHistoryPoint[]
}

/** The followers a scan read, and when. */
export interface CompetitorPeriodFollowers {
  readonly value: number
  readonly at: string
}

/** A brand on one platform over a period. */
export interface CompetitorPeriodPlatform {
  readonly platform: SocialPlatform
  /** The brand's own posts published in the period, and the posts about it. */
  readonly own: number
  readonly about: number
  /** The median reach of its own posts in the period; null below three posts. */
  readonly usual: number | null
  readonly unit: "views" | "points" | "likes" | null
  /** From the newest scan inside the period; null when no scan read them. */
  readonly followers: CompetitorPeriodFollowers | null
  /** Followers gained (or lost) since the newest scan before the period; null when either side is unknown. */
  readonly change: number | null
  /** What worked there in the period (the lessons need eight posts). */
  readonly lessons: readonly BrandLesson[]
  /** Its best posts of the period there, best first, at most four. */
  readonly best: readonly string[]
}

export interface CompetitorPeriod {
  readonly from: string
  readonly to: string
  readonly platforms: readonly CompetitorPeriodPlatform[]
}

/** `GET /v1/competitors/:id/compare`: ISO datetimes; a period is at most a year; `vsFrom` and `vsTo` go together. */
export interface CompetitorCompareInput {
  readonly from: string
  readonly to: string
  readonly vsFrom?: string
  readonly vsTo?: string
}

/** One or two periods, and the posts they name. */
export interface CompetitorCompareResult {
  readonly periods: readonly CompetitorPeriod[]
  readonly posts: Readonly<Record<string, CompetitorPost>>
}

/** `GET /v1/competitors/:id`. */
export interface CompetitorDetail extends TrackedCompetitor {
  readonly latestScan: CompetitorScan | null
  /** Its latest scan, platform by platform; null before its first scan. Absent from an older server. */
  readonly platforms?: readonly CompetitorPlatformTally[] | null
  /** Newest first, at most twelve. */
  readonly scans: readonly CompetitorScanSummary[]
}

/** `GET /v1/competitors/cards`: every card, most urgent first, and the posts they rest on. */
export interface CompetitorCardsResult {
  readonly cards: readonly ActionCard[]
  readonly posts: Readonly<Record<string, CompetitorPost>>
  /**
   * How the advice the person acted on went, per family. Within a priority,
   * cards of a family marked `proven` come first and `weak` ones last; the
   * order of priorities never changes. Empty until there are verdicts.
   */
  readonly record?: readonly AdviceRecord[]
  /** Each tracked brand with a scan (by id): its latest scan, platform by platform. Absent from an older server. */
  readonly brands?: Readonly<Record<string, CompetitorBrandTally>>
}

// ── Did it work? ("I did this" on a card) ─────────────────────────────────

/**
 * Advice is summed up by family: a competitor's sound and a sound around the
 * market are both "sound"; "outlier" is making a post like a competitor's
 * best one.
 */
export const ADVICE_FAMILIES = ["sound", "outlier", "launch", "complaints"] as const
export type AdviceFamily = (typeof ADVICE_FAMILIES)[number]

/** The family a card's advice belongs to; null for a card whose advice is not a post. */
export function adviceFamilyOf(kind: string): AdviceFamily | null {
  if (kind === "sound" || kind === "market_sound") return "sound"
  if (kind === "outlier" || kind === "launch" || kind === "complaints") return kind
  return null
}

/**
 * Whether "I did this" applies: the card's advice ends in a post of the
 * person's own. Complaints about their own brand end in replies, so not those.
 * The server is the judge; this only decides whether to offer the button.
 */
export function isMeasurableCard(card: Pick<ActionCard, "kind" | "params">): boolean {
  if (card.kind === "complaints") return card.params.own !== true
  return adviceFamilyOf(card.kind) !== null
}

/** What a card said when it was acted on (cards change with every scan). */
export interface CardSnapshot {
  readonly title: string
  readonly why: string
  readonly action: string
  readonly priority?: ActionCardPriority
  /** The card's numbers and words, to phrase it as the wall did. */
  readonly params?: ActionCard["params"]
  readonly brand?: string
  readonly platform?: string
  readonly evidence: readonly string[]
  /** A sound card's sound. */
  readonly soundId?: string
  /** When the card first showed. */
  readonly cardAt?: string
}

export const CARD_OUTCOME_STATES = [
  "worked",
  "flat",
  "missed",
  "waiting",
  "not_found",
  "older_than_advice",
  "no_baseline",
  "posts_since",
  "no_posts_yet",
  "no_brand",
] as const
/**
 * worked / flat (about the usual) / missed (below it): the verdict on the one
 * post tied to the card. waiting: that post is too new, or not scanned yet.
 * not_found: the linked post never showed up in the brand's scans.
 * older_than_advice: the linked post went up before the advice.
 * no_baseline: too few of the brand's posts on that platform to compare with.
 * posts_since: nothing tied to the card; the brand's posts since, no verdict.
 * no_posts_yet: nothing tied and no post since. no_brand: no own brand scanned.
 */
export type CardOutcomeState = (typeof CARD_OUTCOME_STATES)[number]

export interface CardOutcome {
  readonly state: CardOutcomeState
  /** The post's reach over the brand's usual. */
  readonly ratio?: number
  readonly liftLabel?: string
  readonly reach?: number
  readonly usual?: number
  readonly unit?: "views" | "points" | "likes"
  readonly platform?: string
  /** The judged post first; with no tie, the best posts since. */
  readonly postIds?: readonly string[]
  readonly ageDays?: number
  /** How the judged post was tied: the person's link, or a sound card's sound. */
  readonly matchedBy?: "link" | "sound"
  /** The brand's posts since the advice, newest first, to pick the one that came of it. */
  readonly candidates?: readonly string[]
}

/** The first verdict, kept as it was reached. */
export interface CardVerdict {
  readonly state: "worked" | "flat" | "missed"
  readonly ratio: number
  readonly reach: number
  readonly usual: number
  readonly unit: "views" | "points" | "likes"
  readonly platform: string
  readonly postId: string
  readonly matchedBy: "link" | "sound"
  readonly at: string
}

/** A card the person acted on, and how it went. */
export interface CardAction {
  readonly id: string
  /** The card on the wall it was made on. */
  readonly cardId: string
  readonly cardKind: ActionCardKind
  readonly card: CardSnapshot
  /** The tracked brand it was about; null for a market card (or a removed brand). */
  readonly subjectId: string | null
  readonly postUrl: string | null
  /** When the post was linked. */
  readonly linkedAt: string | null
  readonly actedAt: string
  readonly verdict: CardVerdict | null
  /** When the person first saw the verdict. */
  readonly seenAt: string | null
  /**
   * The card is still on the wall. Once it leaves, the mark stays (in Tried
   * and the record), and the card can be marked anew if it comes back.
   */
  readonly onWall: boolean
  readonly outcome: CardOutcome
}

/** How one family of advice went for the person, one verdict per post. */
export interface AdviceRecord {
  readonly family: AdviceFamily
  readonly tried: number
  readonly worked: number
  readonly flat: number
  readonly missed: number
  /** The mean of those posts' reach over the usual. */
  readonly avgRatio: number
  /** Enough verdicts to show this record. */
  readonly shown: boolean
  /** Whether it moves this family's cards (up when proven, down when weak). */
  readonly tier: "proven" | "weak" | "neutral"
}

/** `GET /v1/competitors/actions`: the cards the person acted on, newest first. */
export interface CompetitorActionsResult {
  readonly actions: readonly CardAction[]
  readonly record: readonly AdviceRecord[]
  /** The posts the outcomes name, by id. */
  readonly posts: Readonly<Record<string, CompetitorPost>>
}

/** `POST /v1/competitors/actions`: mark a card on the wall as done. */
export interface MarkCardInput {
  readonly cardId: string
  /** The person's own post that came of it (http(s), up to 1,000 characters). */
  readonly postUrl?: string | null
}

/** `POST` and `PATCH /v1/competitors/actions*`: the mark, and the posts its outcome names. */
export interface CardActionResult {
  readonly action: CardAction
  readonly posts: Readonly<Record<string, CompetitorPost>>
  /** POST only: false when the card was already marked (the mark is returned as it was). */
  readonly created?: boolean
}

/** `PATCH /v1/competitors/actions/:id`: link (or unlink with null) the post, or mark the verdict seen. */
export interface UpdateCardActionInput {
  readonly postUrl?: string | null
  readonly seen?: true
}

// ── What works (stage 4: learning from results) ───────────────────────────

/** The traits a brand's best posts can share. */
export const BRAND_LESSON_KINDS = [
  "short_videos",
  "long_videos",
  "format",
  "question_hook",
  "number_hook",
  "short_caption",
  "long_caption",
  "hashtag",
  "sound",
  "weekday",
] as const
export type BrandLessonKind = (typeof BRAND_LESSON_KINDS)[number]

/**
 * One thing a brand's best posts share, measured on its own posts: the posts
 * with the trait reached `lift` times what the rest did.
 */
export interface BrandLesson {
  /** `<platform>:<kind>:<key>`, stable across reads. */
  readonly id: string
  readonly kind: BrandLessonKind
  readonly platform: string
  /**
   * Always `lift` (number), `liftLabel` ("2.4x"), `posts` (with the trait),
   * `winners` (of the best among them) and `unit` ("views" | "likes" |
   * "points"). Per kind: short_videos `maxSec` · long_videos `minSec` ·
   * format `format` · short_caption and long_caption `chars` · hashtag `tag` ·
   * sound `sound` · weekday `day` (0 = Sunday, UTC).
   */
  readonly params: Readonly<Record<string, string | number | boolean | readonly string[]>>
  /** Ids of the posts it rests on, best first (at most four). */
  readonly evidence: readonly string[]
  readonly strength: number
  /** English, for surfaces that do not phrase lessons themselves. */
  readonly text: string
}

/** What works for a brand on one platform. */
export interface BrandPlatformLessons {
  readonly platform: string
  /** The brand's own posts counted there. */
  readonly posts: number
  /** Their typical reach; null while there are fewer than `minPosts`. */
  readonly usual: number | null
  readonly unit: "views" | "points" | "likes"
  /** Its best posts, best first. */
  readonly winners: readonly string[]
  /** Its weakest posts, weakest first. */
  readonly misses: readonly string[]
  readonly lessons: readonly BrandLesson[]
}

export interface BrandLessons {
  readonly subjectId: string
  /** The user's own brand ("what works for you"), not a competitor. */
  readonly isOwn: boolean
  readonly platforms: readonly BrandPlatformLessons[]
  /** Posts a platform needs before it gets lessons. */
  readonly minPosts: number
}

/** `GET /v1/competitors/:id/lessons`: what works for a tracked brand, and the posts it names. */
export interface CompetitorLessonsResult {
  readonly lessons: BrandLessons
  readonly posts: Readonly<Record<string, CompetitorPost>>
}

/** `POST /v1/competitor-discover`: a brand's accounts found from its website. */
export interface CompetitorDiscovery {
  readonly brand: string
  readonly website: string
  readonly accounts: Partial<Record<CompetitorAccountKey, { readonly value: string; readonly from: "site" | "guess" }>>
}

export type CreateCompetitorInput = {
  readonly brand: string
  readonly website?: string
  readonly accounts?: CompetitorAccounts
  readonly aboutPlatforms?: readonly CompetitorAboutPlatform[]
  readonly isOwn?: boolean
  /** Default weekly. */
  readonly schedule?: CompetitorSchedule
  /** Phrases or #hashtags to search instead of the name (see `TrackedCompetitor.searchTerms`); the plan caps how many. */
  readonly searchTerms?: readonly string[]
}

export type UpdateCompetitorInput = Partial<CreateCompetitorInput>

/**
 * Searches a scan of this configuration runs: one per account, and one per
 * about-platform per term (the name counts as the one term when there are
 * none). `termCap` is the plan's cap (null = none): a scan searches only the
 * first terms the plan allows.
 */
export function competitorScanSearches(c: {
  readonly accounts?: CompetitorAccounts
  readonly aboutPlatforms?: readonly string[]
  readonly searchTerms?: readonly string[]
  readonly termCap?: number | null
}): number {
  const accounts = COMPETITOR_ACCOUNT_KEYS.filter((k) => (c.accounts?.[k] ?? "").trim() !== "").length
  const about = (c.aboutPlatforms ?? []).filter((p) => (COMPETITOR_ABOUT_PLATFORMS as readonly string[]).includes(p)).length
  const terms = normalizeSearchTerms(c.searchTerms ?? [])
  const cap = c.termCap === undefined || c.termCap === null ? COMPETITOR_SEARCH_TERMS_MAX : c.termCap
  const used = Math.min(terms.length, cap)
  return accounts + about * Math.max(1, used)
}

/** Social Search pages a brand scan runs: every brand search reads one page. */
export function competitorScanPages(c: Parameters<typeof competitorScanSearches>[0]): number {
  return competitorScanSearches(c)
}

/**
 * The credit id of a scan of `n` searches.
 * @deprecated A scan is charged per page at `COMPETITOR_SCAN_PAGE_CREDIT_ID`; this id caps at twelve searches. Kept for a plugin that still reserves it.
 */
export function competitorScanCreditId(n: number): string {
  const clamped = Math.min(Math.max(Math.round(n), 1), COMPETITOR_SCAN_MAX_SEARCHES)
  return `${COMPETITOR_SCAN_NODE_TYPE}:${clamped}`
}

/** A scan costs one Social Search page per search: every id it can reserve. */
export const COMPETITOR_SCAN_CREDIT_COSTS: Readonly<Record<string, number>> = Object.fromEntries(
  Array.from({ length: COMPETITOR_SCAN_MAX_SEARCHES }, (_, i) => [competitorScanCreditId(i + 1), (i + 1) * SOCIAL_SEARCH_CREDITS_PER_PAGE] as const),
)

/** The credits a scan of this many pages costs, before the live price table loads (the base price of a page × pages). */
export function competitorScanCredits(pages: number): number {
  return !Number.isFinite(pages) || pages <= 0 ? 0 : Math.round(pages) * SOCIAL_SEARCH_CREDITS_PER_PAGE
}

/** Whether a platform is one the about-search covers (used by pickers). */
export function isCompetitorAboutPlatform(value: string): value is CompetitorAboutPlatform & SocialPlatform {
  return (COMPETITOR_ABOUT_PLATFORMS as readonly string[]).includes(value)
}
