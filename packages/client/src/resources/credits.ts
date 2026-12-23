import type { FreeVideoLimits } from "@nodaro/shared/free-video-limits"
import type { NodaroClientCore } from "../core.js"

/**
 * Authenticated user's credit balance — the shape of `GET /v1/user/credits`'s
 * `data` field. Mirrors the canonical `UserBalance` from the backend billing
 * module (`backend/src/ee/billing/credits.ts`), the source of truth: keep this
 * in sync if that interface changes.
 */
export interface UserBalance {
  total: number
  subscription: number
  topup: number
  dailySpent: number
  dailyLimit: number | null
  monthlyAllocation: number
  /** Stored billing tier. Display should prefer `effectiveTier`. */
  tier: string
  /** Derived entitlement tier: "payg" when stored-free with purchased credits. */
  effectiveTier: string
  features: Record<string, unknown>
  periodEnd: string | null
  /** Credits earned for app usage (free tier only — earned by running flows). */
  appCreditsAllowance: number
  /** Present when a deployment uses an external shared wallet. Raw credits;
   * null means unavailable. Do not substitute the personal `total` balance. */
  externalWallet?: { available: number | null }
  /**
   * The free-credit video limits, present only while they apply to this
   * account: it never paid (no credit pack, no paid plan) and the deployment
   * has them on. Absent = no limits apply. Lock the video options they refuse
   * with `freeVideoModelLock`, `freeVideoDurationLock` and
   * `freeVideoResolutionLock` from `@nodaro/shared/free-video-limits`: the
   * same rule the server refuses a run with (402 `free_video_limit`), so a
   * locked option is exactly one the server would refuse. Before sign-in, the
   * free plan of `billing.plans()` carries the same limits.
   */
  freeVideoLimits?: FreeVideoLimits
  /**
   * Where the account's free signup grant stands. `"withheld"` means the
   * account works but the grant did not land — show the activation path.
   * Absent where the deployment has no signup grant.
   */
  freeGrantState?: FreeGrantState
  /**
   * Present only with `freeGrantState: "withheld"`, when the claim showed no
   * browser signals at all: the app may say "free credits need a regular
   * browser — reload", because a reload in one judges the account again.
   */
  freeGrantNotice?: "browser_unmeasured"
  /**
   * The welcome-credits opt-in. PRESENT only while the deployment has the
   * offer switched on — absent means "no popup, no banner, no block".
   */
  welcomeOffer?: WelcomeOfferState
  /**
   * "First Remake on us": present only while the account never bought
   * anything and has not used its first Video Remake run (the offer). `status`:
   * `"available"`, `"in_use"` while a run holds it, or `"needs_claim"` while the
   * account has not claimed its signup credits yet (the offer is not taken
   * until it does: no run is covered meanwhile). `allowedDelivered`:
   * the runs it covers by the size delivered (a 4-second preview at 720p on
   * Nodaro Prism, Nodaro Pulse or Nodaro Wave, or at 480p on Nodaro Wave), present only where the deployment's engine
   * delivers resolutions; `allowed`: the same runs by the engine's size
   * (Nodaro Prism and Nodaro Wave at 480p, Nodaro Pulse at 720p), for an engine without
   * delivered resolutions — offer only those while this is present. A run the offer would
   * have to cover outside them, or whose estimate (`expectedCredits`) is at or above the
   * offer's price limit, is refused (402 `first_remake_option_locked`); the estimate's
   * `firstRemakeOffer.allowed` says which runs it covers.
   */
  firstRemakeOffer?: FirstRemakeOfferState
  /** Whether the current account can start Smart video analysis. */
  smartAnalysis?: boolean
  analysisOffers?: { smartCeiling: number | null; freePrompt: boolean; litePrompt?: boolean }
  /**
   * When the account's first generation completed: the `completed_at` of its
   * earliest completed job, as an ISO-8601 UTC string (`"2026-12-10T09:14:03.120Z"`).
   * A step that a run makes inside itself is not a job of its own here: its
   * work counts when the run completes, so a run that fails is no generation.
   * A message to the in-app assistant is no generation either: an account
   * that only chatted has none. It never changes once set. `null`: the account has no completed generation
   * yet. ABSENT: not known — the server could not read it this time, or
   * predates the field. Treat only a string as a fact: never read absent as
   * `null`, or a failed read followed by a good one looks like a first
   * generation that just happened.
   */
  firstGenerationAt?: string | null
  /**
   * A deployment with a single payer only: the caller's own allowance, in
   * credits — the figure to show there, since `total` is the personal balance,
   * which does not fund runs on such a deployment. `null` for the billing
   * account itself, or when the figure could not be read (never treat it as 0).
   * Absent on every other deployment.
   */
  allowance?: BalanceAllowance | null
  /**
   * The same credit figures in the deployment's own unit, converted by the
   * server — present only on a deployment that shows its own unit instead of
   * credits. Render these as they are; never convert credits yourself. Absent
   * for the billing account's own read on a deployment with a single payer:
   * its balance is the deployment's pool, which stays in credits.
   */
  display?: BalanceDisplay
}

/** `UserBalance.firstRemakeOffer`. */
export interface FirstRemakeOfferState {
  status: "available" | "in_use" | "needs_claim"
  allowed: Array<{ engine: "nodaro-prism" | "nodaro-pulse" | "nodaro-wave"; resolution: "480p" | "720p"; preview: true }>
  /** The covered runs by the size delivered; absent where the deployment's engine does not deliver resolutions. */
  allowedDelivered?: Array<{ engine: "nodaro-prism" | "nodaro-pulse" | "nodaro-wave"; resolution: "480p" | "720p"; preview: true }>
}

/** `UserBalance.allowance` — a deployment with a single payer: the caller's own allowance, in credits. */
export interface BalanceAllowance {
  /** Credits the caller was granted. */
  granted: number
  /** Credits the caller has left of it. */
  remaining: number
  /**
   * Whether the deployment refuses a run beyond the allowance. `false` = the
   * allowance is shown, not enforced: gate a run on `remaining` only when true.
   */
  enforced: boolean
}

/**
 * The unit a `display` object is in. A deployment can show its own unit
 * instead of credits; its figures are then converted by the server, so a
 * client renders them as they are and never multiplies by a rate.
 */
export interface DisplayUnitInfo {
  /** The unit's label — what the deployment calls its credits. */
  unit: string
  /** Decimal places the converted figures carry (0–4). */
  decimals: number
  /**
   * The unit's word per interface language, when the deployment gives one per
   * language (locale id → word, e.g. `{ en: "points", he: "נקודות" }`). Show
   * `unitLabels[locale] ?? unit`; a language without an entry uses `unit`.
   * The server does not know the viewer's interface language, so it sends the
   * words and the client picks.
   */
  unitLabels?: Record<string, string>
}

/**
 * `UserBalance.display` — the balance's credit figures in the deployment's own
 * unit, converted by the server. `null` = the figure is unavailable (show an em
 * dash, never 0). The optional keys are present exactly when the raw
 * `allowance`, `externalWallet` and `welcomeOffer` are.
 */
export interface BalanceDisplay extends DisplayUnitInfo {
  total: number | null
  subscription: number | null
  topup: number | null
  dailySpent: number | null
  dailyLimit: number | null
  monthlyAllocation: number | null
  appCreditsAllowance: number | null
  allowance?: { granted: number | null; remaining: number | null } | null
  externalWallet?: { available: number | null }
  welcomeOffer?: { credits: number | null }
}

/** `ModelCostsResult.display` — each priced identifier's credits, in the deployment's own unit. */
export interface ModelCostsDisplay extends DisplayUnitInfo {
  /** The same identifiers as `data`, converted. An id in `estimates` is an estimate here too. */
  data: Record<string, number | null>
}

/** `ModelCostResult.display` — the one identifier's credits, in the deployment's own unit. */
export interface ModelCostDisplay extends DisplayUnitInfo {
  creditCost: number | null
}

/** Where an account's free signup grant stands. */
export type FreeGrantState = "unclaimed" | "granted" | "withheld" | "revoked"

/** `UserBalance.welcomeOffer` — what an app needs to show the welcome offer. */
export interface WelcomeOfferState {
  /**
   * Open the welcome popup by itself now. Decided by the server: the grant is
   * unclaimed, "Maybe later" was never answered, and the popup has opened by
   * itself fewer than three times, none of them in the last 24 hours. When an
   * app opens it because this is true, it reports that with
   * `markWelcomeOfferSeen("shown")`; an app should also not open it by itself
   * twice in one visit. Absent from a server released before this field,
   * which sends `popupSeen` alone: open it then while `popupSeen` is false
   * (`welcomeOffer.popupDue ?? welcomeOffer.popupSeen === false`).
   */
  popupDue?: boolean
  /**
   * `!popupDue`, kept for apps written before `popupDue`: they open the popup
   * while it is false. Read `popupDue` instead.
   */
  popupSeen: boolean
  /**
   * The account already has its credits (granted elsewhere) but still owes
   * the email consent: the web apps block creation until it is given — the
   * claim records it.
   */
  consentPending: boolean
  /**
   * The credits a claim grants. Name this figure in the offer; never hard-code
   * it. With `consentPending`, the credits the account WAS granted, which can
   * be more than a claim grants today (an earlier, larger grant is kept).
   */
  credits: number
}

/** What `claimWelcomeOffer` sends: the browser signals plus the app answering. */
export interface WelcomeOfferClaimInput extends SignupKeys {
  /**
   * The answering app's slug (lowercase letters, digits and `-`, up to 40
   * characters), recorded with the consent. A value outside that grammar is
   * stored as absent, never refused.
   */
  sourceApp?: string
  /**
   * The interface language the user answered in — the id of a language Nodaro
   * ships, such as `"en"`, `"ja"` or `"pt-BR"`. Matched exactly and
   * case-sensitively: `"en-US"` or `"pt-br"` is stored as absent, never refused.
   * Recorded with the consent as the language of the LATEST consent: a later
   * "yes" in another language replaces it.
   */
  locale?: string
  /**
   * Where the yes came from, when it is the sign-in window's "email me" box:
   * `"sign-in-checkbox"`, sent with `preTicked`. It is recorded with the
   * consent. Such a claim never opts in a person who already answered about
   * email (popup "Maybe later", emails declined or withdrawn): the server then
   * records nothing and answers `consent: "unchanged"`. Any other value,
   * `source` without a boolean `preTicked`, or `preTicked` without `source`,
   * is refused with 400.
   */
  source?: "sign-in-checkbox"
  /**
   * With `source`: `true` when the box was already ticked as the window
   * opened (the visitor's place allows a ticked default), `false` when the
   * person ticked it. `true` is taken only where the box may start ticked for
   * the request's place (`GET /v1/consent/region`'s `emailDefault: "on"`);
   * elsewhere the claim answers `consent: "unchanged"`.
   */
  preTicked?: boolean
}

/** The answer of `POST /v1/credits/welcome-offer/claim`. */
export interface WelcomeOfferClaimResult {
  /**
   * `"granted"`: the email consent is recorded (or was on record already).
   * `"unchanged"`: a claim from the sign-in window's box met an earlier answer
   * about email, so nothing was recorded or claimed; `grant` and `credits`
   * say where the account stands.
   */
  consent: "granted" | "unchanged"
  /** Where the free grant stands after the claim — `"withheld"` when the abuse gate refused it. */
  grant: FreeGrantState
  /**
   * The grant's figure. A grant tops the subscription credits UP TO it (it is
   * not added on top), so a claim that lands it leaves the subscription credits
   * at no less than this. For an account granted before the call, what it was
   * given, which can be more than a claim grants today.
   */
  credits: number
}

/**
 * What `markWelcomeOfferSeen` reports. `"shown"`: the popup opened by itself.
 * `"later"`: the user answered "Maybe later".
 */
export type WelcomeOfferSeenEvent = "shown" | "later"

/** The answer of `POST /v1/credits/welcome-offer/seen`. */
export interface WelcomeOfferSeenResult {
  ok: true
}

/**
 * Result of `POST /v1/credits/model-costs` — a batch cost lookup for editor
 * cost previews. `data` maps each priced identifier → its credit cost.
 *
 * Per-model fault isolation (the route runs the lookups under
 * `Promise.allSettled`): identifiers with no pricing row are reported in
 * `missing` (undisplayable until an operator seeds a price) and lookup
 * failures in `errors`, instead of failing the whole batch. Callers typically
 * render `'—'` for any identifier that lands in `missing`. The hard-fail
 * policy still triggers at reservation time when the user actually runs the
 * node — this preview lookup is intentionally lenient.
 */
export interface ModelCostsResult {
  data: Record<string, number>
  missing: string[]
  errors: string[]
  /**
   * Why each identifier in `errors` has no price — today only
   * `llm_model_unpriced`: a metered LLM price key whose model has no rate on
   * the lane it would be served on (it cannot be run). Omitted when `errors`
   * is empty.
   */
  errorCodes?: Record<string, ModelCostError>
  /**
   * The identifiers in `data` whose figure is an ESTIMATE, not a fixed price:
   * metered LLM price keys (`llmPriceKey` from `@nodaro/shared/llm-models`,
   * `<feature>:<model>[:direct | :effort-<level>]`), charged on what the call actually uses.
   * Show these as `≈N`. Omitted when there are none, so a batch of fixed ids
   * answers exactly as it always has. A metered key that lands in `missing`
   * instead means the server is not pricing LLM calls per model — show no
   * price for it.
   */
  estimates?: string[]
  /**
   * The same prices in the deployment's own unit, converted by the server —
   * present only on a deployment that shows its own unit instead of credits.
   */
  display?: ModelCostsDisplay
}

/** {@link ModelCostsResult.errorCodes} — why an identifier has no price. */
export interface ModelCostError {
  /** Today only `llm_model_unpriced`; open to codes a newer server may add. */
  code: "llm_model_unpriced" | (string & {})
  /** A sentence to show the user. */
  message: string
}

/**
 * Result of `GET /v1/credits/model-cost?model=<id>` (`data`): the credits one
 * identifier is charged. `estimate: true` marks a metered LLM price key's
 * figure as an estimate (show it as `≈N`); such an answer is never cached.
 */
export interface ModelCostResult {
  model: string
  creditCost: number
  estimate?: true
  /** `creditCost` in the deployment's own unit, converted by the server — present only where one is configured. */
  display?: ModelCostDisplay
}

/**
 * The two browser signals a claim reports — SHA-256 hex digests computed by
 * `@nodaro/sdk/signup-signals` (`collectSignupKeys`). Either may be absent:
 * a browser that cannot be measured still claims, and the server treats the
 * absence as what it is. Any other value is stored as absent server-side.
 */
export interface SignupKeys {
  browserKey?: string
  deviceKey?: string
}

/** The answer of `POST /v1/credits/claim-signup-grant`. */
export interface SignupGrantClaimResult {
  /** Where the account's free grant stands after this call. */
  state: FreeGrantState
  /** True only when THIS call moved the credits — a repeat is `false` with the same state. */
  granted: boolean
}

/**
 * One row of `GET /v1/credits/transactions` — a run's reservation and how it
 * settled.
 *
 * Which amount to read: a run first HOLDS credits and is then settled — charged
 * all or part of the hold, the rest returned. `credits_charged` is what the run
 * cost (`null` while the hold is still open, `0` once refunded); sum it for
 * spend. `credits_reserved` is the hold, which never changes. `credits_used`
 * is the same hold under its original name, kept for existing integrations.
 */
export interface CreditTransaction {
  id: string
  /** ISO-8601. Also the paging cursor: pass the last row's value as `cursor`. */
  created_at: string
  /** Settled charge; `null` while `status` is `"reserved"`, `0` when refunded. */
  credits_charged: number | null
  /** The hold taken when the run was accepted. */
  credits_reserved: number | null
  /** The hold, under its original name. Prefer `credits_charged`. */
  credits_used: number | null
  /** The model or operation the credits were for. */
  action: string | null
  provider: string | null
  /** Reservation lifecycle: `"reserved"`, `"committed"` or `"refunded"`. */
  status: string | null
  /** The caller's own billing details for the run (model, which pool paid, …). */
  metadata: Record<string, unknown>
  /** `"workspace"` when a class or team budget paid, not your balance. */
  payer: "user" | "workspace"
  workspaceId: string | null
}

/** A page of {@link CreditTransaction}s, newest first. */
export interface CreditTransactionsPage {
  data: CreditTransaction[]
  /** Pass as `cursor` for the next page; `null` when there are no more rows. */
  nextCursor: string | null
}

export interface CreditTransactionsOptions {
  /** Rows per page, 1–50 (server default 20). */
  limit?: number
  /** The `nextCursor` of the previous page. */
  cursor?: string
}

/** How `credits.usageSummary()` groups the series over time. */
export type UsageSummaryBucket = "day" | "week" | "month"

export interface UsageSummaryOptions {
  /** An ISO-8601 timestamp, or a date alone (`"2026-10-01"`: that whole UTC day), inclusive; default the last 30 days up to now. A period of at most a year. */
  from?: string
  to?: string
  /** Default `"day"`. Buckets are UTC. */
  bucket?: UsageSummaryBucket
}

export interface UsageSummaryTotals {
  /** Credits spent on runs in the period: each run's charge (a running hold counts; a refunded run does not). */
  used: number
  /** Credits bought: packs, loads, subscription grants. */
  purchased: number
  /** Credits granted free, net: sign-up and admin adjustments, a grant taken back subtracted. */
  granted: number
  /** Credits given back for a refunded run or by Stripe (a hold released when a run settled below it is not a refund). */
  refunded: number
  /** Runs that were charged or are still running. */
  runs: number
  /** `used / runs`, one decimal; 0 with no runs. */
  avgPerRun: number
}

export interface UsageByModel {
  model: string
  provider: string | null
  credits: number
  runs: number
  /** Of `totals.used`, 0–1. */
  share: number
}

export interface UsageByCategory {
  /** `"image"`, `"video"`, `"audio"` or `"other"`. */
  category: string
  credits: number
  runs: number
}

export interface UsageOverTime {
  /** The bucket's first day in UTC (`"2026-10-26"`; a week by its Monday; a month as `"2026-10"`). The first bucket of a period may be a partial week or month. */
  bucket: string
  used: number
  purchased: number
  runs: number
}

/** The spend of one session or one workflow. */
export interface UsageByGroup {
  id: string
  /** The session's title or the workflow's name; `null` when it has none or is gone. */
  name: string | null
  /** The tool the session belongs to; `null` on a workflow. */
  tool: string | null
  credits: number
  runs: number
  /** The models used, by spend. */
  models: string[]
  /** ISO-8601: the latest run. */
  lastAt: string
}

/** The answer of `credits.usageSummary()`. */
export interface UsageSummary {
  period: { from: string; to: string; bucket: UsageSummaryBucket }
  totals: UsageSummaryTotals
  /** The model with the most spend; `null` with no runs. */
  mostUsed: UsageByModel | null
  /** By spend. */
  byModel: UsageByModel[]
  byCategory: UsageByCategory[]
  /** Every bucket of the period, empty ones included, oldest first. */
  overTime: UsageOverTime[]
  bySession: UsageByGroup[]
  byWorkflow: UsageByGroup[]
  /** A read hit the server's row cap: the figures under-report; narrow the period. */
  truncated: boolean
  /** A side read failed on the server (the jobs, or a session's or workflow's name): a grouping is missing or unnamed; the totals are whole. */
  partial: boolean
}

/** What a movement of the balance was; `app` is credits earned from, or paid for, a published app. */
export type CreditHistoryKind = "usage" | "purchase" | "grant" | "refund" | "app" | "adjustment" | "expiry"

/** The job behind a usage row of {@link CreditHistoryEntry}. */
export interface CreditHistoryJob {
  id: string
  /** The node type that ran (`generate-image`, `image-to-video`, …); `null` when the job is gone. */
  type: string | null
  status: string | null
  startedAt: string | null
  completedAt: string | null
  /** From start to completion; `null` until it completes. */
  durationMs: number | null
  workflowId: string | null
  sessionId: string | null
}

/** One movement of the balance (`credits.history()`). */
export interface CreditHistoryEntry {
  id: string
  /** ISO-8601. Also the paging cursor. */
  at: string
  kind: CreditHistoryKind
  /** The ledger's own word: `usage`, `one_time_purchase`, `subscription_renewal`, `signup_grant`, `refund`, `admin_adjustment`, `expiry`, … */
  source: string
  /** The movement, signed: a run's hold negative, a purchase positive. */
  amount: number
  /** The balance right after this movement. */
  balanceAfter: number
  /** Which pool moved; `"mixed"` when both did. */
  pool: "subscription" | "topup" | "mixed"
  description: string | null
  /** The model that ran, on a row with a job; `null` otherwise. */
  model: string | null
  provider: string | null
  /**
   * The job's charge, on its reserve row only (the hold taken when the run
   * was accepted): the settled charge, the hold while the run is open, `0`
   * once refunded. `null` on every other row — a refund, a metered overrun
   * line, a purchase — so summing it over a list counts each job once. Read
   * this for spend, not `amount`.
   */
  charge: number | null
  /** The run's credit status (`"reserved"`, `"committed"` or `"refunded"`), beside `charge`; `null` elsewhere. */
  status: string | null
  /** On a row with a job; `type` and the rest `null` when the job is gone or not the person's. */
  job: CreditHistoryJob | null
  /** Stripe's hosted receipt, on a purchase that has one. */
  receiptUrl: string | null
}

/** A page of {@link CreditHistoryEntry}, newest first. */
export interface CreditHistoryPage {
  data: CreditHistoryEntry[]
  /** Pass as `cursor` for the next page; `null` when there are no more rows. */
  nextCursor: string | null
}

/** What narrows the history. */
export interface CreditHistoryFilters {
  kind?: CreditHistoryKind
  /** A model identifier: only runs of that model. */
  model?: string
  /** ISO-8601 bounds on `at`, inclusive. */
  from?: string
  to?: string
  /** Words looked for in the description, case-insensitively. */
  q?: string
}

export interface CreditHistoryOptions extends CreditHistoryFilters {
  /** Rows per page, 1–100 (server default 50). */
  limit?: number
  /** The `nextCursor` of the previous page, as given (opaque; another string is refused with 400). */
  cursor?: string
}

/**
 * Max identifiers per `model-costs` batch: the route takes up to 5000 in one
 * call (a whole price list), and answers more with a 400.
 */
const MODEL_COSTS_LIMIT = 5000

export class CreditsResource {
  constructor(private client: NodaroClientCore) {}

  /**
   * `GET /v1/user/credits` → the authenticated user's credit balance and tier
   * info. Throws `UnauthorizedError` (401) when signed out, and the SDK's
   * other typed errors on the usual statuses.
   */
  async balance(): Promise<UserBalance> {
    const res = await this.client.request<{ data: UserBalance }>(
      "GET",
      "/v1/user/credits",
    )
    return res.data
  }

  /**
   * `GET /v1/credits/transactions` → one page of the caller's credit
   * transactions, newest first, with `nextCursor` for the next page (`null`
   * at the end). Read `credits_charged` for what each run cost — it can be
   * below the hold (`credits_reserved`) and is `null` while the hold is open.
   * Cloud-only route: a self-hosted instance answers 404.
   */
  transactions(options: CreditTransactionsOptions = {}): Promise<CreditTransactionsPage> {
    return this.client.request<CreditTransactionsPage>("GET", "/v1/credits/transactions", {
      query: { limit: options.limit, cursor: options.cursor },
    })
  }

  /**
   * `GET /v1/credits/usage-summary` → the period's credit usage summed the
   * way a billing screen draws it: totals, the spend by model and by
   * category, a series over time (`bucket`: day, week or month, no holes),
   * and the spend by session and by workflow. The last 30 days unless
   * `from` / `to` say otherwise; a period of at most a year (400 beyond).
   * Cloud-only route: a self-hosted instance answers 404.
   */
  async usageSummary(options: UsageSummaryOptions = {}): Promise<UsageSummary> {
    const res = await this.client.request<{ data: UsageSummary }>("GET", "/v1/credits/usage-summary", {
      query: { from: options.from, to: options.to, bucket: options.bucket },
    })
    return res.data
  }

  /**
   * `GET /v1/credits/history` → one page of every movement of the balance,
   * newest first — runs, purchases, grants, refunds, adjustments, expiries —
   * each with the balance after it; a job's reserve row carries its model,
   * its `charge` (the settled charge, the hold while the run is open, `0`
   * once refunded — read that for spend, not `amount`) and its job. Filter by
   * `kind`, `model`, `from` / `to` and `q`; pass the page's `nextCursor` (an
   * opaque string) as `cursor` for the next page (`null` at the end).
   * Cloud-only route: a self-hosted instance answers 404.
   */
  history(options: CreditHistoryOptions = {}): Promise<CreditHistoryPage> {
    const { limit, cursor, ...filters } = options
    return this.client.request<CreditHistoryPage>("GET", "/v1/credits/history", {
      query: { limit, cursor, ...filters },
    })
  }

  /**
   * `GET /v1/credits/history?format=csv` → the whole filtered history as a
   * CSV file (the same fields as {@link history}, one line per movement,
   * newest first), at most 5,000 rows — the last line says when it was cut.
   * Hand the text to the person as `credit-history.csv`.
   */
  exportHistory(filters: CreditHistoryFilters = {}): Promise<string> {
    return this.client.requestText("GET", "/v1/credits/history", {
      query: { ...filters, format: "csv" },
    })
  }

  /**
   * `POST /v1/credits/model-costs` → per-identifier credit cost, for editor
   * cost previews and whole price lists. Capped at the first
   * {@link MODEL_COSTS_LIMIT} (5000) identifiers, the route's request limit
   * (a server from before it took 5000 caps a call at 50 and answers more
   * with a 400). Preserves the `{ data, missing, errors }`
   * fault-isolation shape verbatim, plus `estimates` / `errorCodes` when a
   * metered LLM price key was asked (see {@link ModelCostsResult}).
   */
  modelCosts(ids: string[]): Promise<ModelCostsResult> {
    return this.client.request<ModelCostsResult>("POST", "/v1/credits/model-costs", {
      body: { models: ids.slice(0, MODEL_COSTS_LIMIT) },
    })
  }

  /**
   * `POST /v1/credits/claim-signup-grant` → claims the account's free signup
   * grant, once, with the browser signals of the page making the claim.
   *
   * Call it once per page load as soon as the session is known, and never
   * wait on it for rendering: it is idempotent (a decided account answers
   * with its state and `granted: false`), it costs the user nothing when it
   * fails (the next load asks again), and the signals are what make the
   * claim worth sending — collect them with `collectSignupKeys()` from
   * `@nodaro/sdk/signup-signals` and pass whatever came back, `{}` included.
   * Cloud-only route: a self-hosted instance answers 404.
   */
  claimSignupGrant(keys: SignupKeys = {}): Promise<SignupGrantClaimResult> {
    return this.client.request<SignupGrantClaimResult>("POST", "/v1/credits/claim-signup-grant", {
      body: keys,
    })
  }

  /**
   * `POST /v1/credits/welcome-offer/claim` → the user's "yes" to the welcome
   * offer, as ONE server action: the marketing-email consent is recorded,
   * then the free signup grant is claimed with that consent. The abuse gate
   * still decides — consent is necessary, not sufficient — so read `grant`:
   * `"granted"` (the grant has landed: this call topped the subscription credits up to `credits` — not added on top — or it had landed before), `"withheld"` (refused), `"revoked"` (taken back earlier; nothing moves), `"unclaimed"` (nothing moved — treat as a failure and let the user retry).
   * Pass the browser signals from `collectSignupKeys()` and your app's slug.
   *
   * **Browser session only.** Usable from a first-party web app signed in
   * with a Supabase session (the consent is a person's choice in a browser);
   * an API key or OAuth app token is refused with 403. 409
   * `welcome_offer_disabled` while the deployment has the offer off — show
   * it only when `balance().welcomeOffer` is present. Cloud-only route: a
   * self-hosted instance answers 404.
   */
  claimWelcomeOffer(input: WelcomeOfferClaimInput = {}): Promise<WelcomeOfferClaimResult> {
    return this.client.request<WelcomeOfferClaimResult>("POST", "/v1/credits/welcome-offer/claim", {
      body: input,
    })
  }

  /**
   * `POST /v1/credits/welcome-offer/seen` → tells the server what happened to
   * the welcome popup, which decides `balance().welcomeOffer.popupDue` from it
   * on every app:
   *
   * - `"shown"`: the popup opened by itself (because `popupDue` was true).
   *   Counts one of the account's three showings while the popup is due;
   *   nothing is counted otherwise (a second call within 24 hours, after
   *   "Maybe later", after the third), so a repeated call is harmless.
   * - `"later"`: the user answered "Maybe later". The popup does not open by
   *   itself again.
   *
   * A close without an answer (the ×, Escape, a click outside) is reported by
   * not calling this at all. Called with no event, it sends no body, and the
   * server reads that as `"later"` (what apps written before the event sent on
   * any close). Both writes are idempotent; a failed call only means the
   * popup may show once more, so callers usually ignore errors.
   *
   * **Browser session only**, like {@link claimWelcomeOffer}: 403 for an API
   * key or OAuth app token, 409 `welcome_offer_disabled` while the offer is
   * off, 404 on a self-hosted instance.
   */
  markWelcomeOfferSeen(event?: WelcomeOfferSeenEvent): Promise<WelcomeOfferSeenResult> {
    return this.client.request<WelcomeOfferSeenResult>(
      "POST",
      "/v1/credits/welcome-offer/seen",
      event === undefined ? {} : { body: { event } },
    )
  }

  // NOTE: no `estimate(...)` helper. The backend exposes
  // `POST /v1/credits/estimate-workflow` (body `{ nodes }` → `{ data: {
  // totalCredits, nodeCount, estimate?: true } }` — `estimate` when a metered
  // LLM node's estimate is in the total), but no consumer has a settled shape for it
  // yet (studio pre-checks `balance >= Σ modelCosts` client-side rather than
  // calling an estimate endpoint). Adding it now would be inventing an API
  // surface ahead of a real caller, so it's deliberately omitted — add it when
  // a consumer needs it, shaped to that need.
}
