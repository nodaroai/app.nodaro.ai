/**
 * Admin → Payment checks, as the server answers it. A mirror of
 * backend/src/ee/billing/payment-guard/policy.ts (the policy's vocabulary and
 * chart) and admin-view.ts (a purchase, its attempts, its lock): keep the two
 * in step.
 *
 * The rules themselves are not named here: a question, a rule and a detail are
 * keys of the vocabulary the server sends with the list, which holds their
 * words and the chart that draws them.
 */

/** How one attempt (or a refused request) ended. */
export type GuardOutcome = "refused" | "locked" | "paid" | "retry"

export type RefusedBy = "stripe" | "bank" | "other"

export type GuardProduct = "plan" | "upgrade" | "credits"

/** How a purchase ended: paid, locked the account, refused by a lock, or left declined. */
export type PurchaseOutcome = "paid" | "locked" | "refused" | "declined"

export type OutcomeFilter = PurchaseOutcome | "all"

/**
 * The details the server itself writes, whatever the policy: `never_locked`
 * (a "yes" that would lock, on an account that is never locked: no lock was
 * placed), `page_was_open` (the account was already locked; the attempt was
 * made on a page opened before it) and `not_judged` (the policy could not
 * judge the attempt: it is kept with the plain result of the payment).
 */
export type HostDetail = "never_locked" | "page_was_open" | "not_judged"

export interface GuardStep {
  /** A key of the vocabulary's `questions`. */
  readonly question: string
  readonly answer: boolean
  /** What the page says beyond yes or no: a host detail, or a key of the vocabulary's `details`. */
  readonly detail?: string
}

export interface AttemptView {
  readonly id: string
  readonly occurredAt: string
  readonly succeeded: boolean
  readonly refusedBy: RefusedBy | null
  readonly cardBrand: string | null
  readonly cardLast4: string | null
  readonly outcome: GuardOutcome
  /** The rule that locked, a key of the vocabulary's `rules`; null when nothing locked. */
  readonly rule: string | null
  readonly steps: readonly GuardStep[]
}

export interface LockView {
  readonly id: string
  /** The account the lock is on: the buyer's, or one linked to it. */
  readonly userId: string
  /** The rule that locked, a key of the vocabulary's `rules`. */
  readonly reason: string
  readonly lockedAt: string
  readonly expiresAt: string
  readonly releasedAt: string | null
  readonly freezeSpending: boolean
  /** In force now: not released, and its time is not up. */
  readonly active: boolean
}

/** Where a buyer first came from: their first tracked visit (backend/src/ee/journey/first-visits.ts). */
export interface BuyerArrival {
  /** Two letters (ISO 3166); null when unknown. */
  readonly country: string | null
  readonly device: string | null
  readonly channel: string
  readonly source: string | null
}

export interface PurchaseView {
  readonly ref: string
  readonly userId: string
  readonly email: string | null
  readonly accountCreatedAt: string | null
  readonly product: GuardProduct | null
  readonly amountMinor: number | null
  readonly currency: string | null
  /** When its last attempt (or the refused request) happened. */
  readonly occurredAt: string
  readonly outcome: PurchaseOutcome
  readonly attempts: readonly AttemptView[]
  /** The path of a refused request; empty for a purchase with attempts. */
  readonly requestSteps: readonly GuardStep[]
  readonly lock: LockView | null
  /** The payment's page in the Stripe dashboard; null for a request that never reached a payment. */
  readonly stripeUrl: string | null
  /** Where the buyer first came from; null when no visit of theirs was tracked, or it could not be read. */
  readonly arrival: BuyerArrival | null
}

export type PurchaseCounts = Readonly<Record<OutcomeFilter, number>>

/** Words in the two languages of the admin pages. */
export interface PolicyWords {
  readonly en: string
  readonly he: string
}

/** A line of text inside a box, at its centre point in the chart's units. */
export interface ChartLine {
  readonly text: PolicyWords
  readonly x: number
  readonly y: number
  /** A headline (the lock's). */
  readonly big?: boolean
}

/** `step`: something that happens; `question`: one of the rules; `refused` / `done` / `lock`: where a path ends. */
export type ChartNodeKind = "step" | "question" | "refused" | "done" | "lock"

/** One box of the flowchart: a question is drawn from `points` (six-sided), every other box from `box`. */
export interface ChartNode {
  readonly key: string
  readonly kind: ChartNodeKind
  readonly box?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rx: number }
  /** An SVG polygon's points ("x,y x,y …"), for a question. */
  readonly points?: string
  readonly lines: readonly ChartLine[]
}

/** `lock`: a line that leads to the lock; `line`: every other. */
export type ChartEdgeTone = "line" | "lock"

/** One line of the flowchart. */
export interface ChartEdge {
  readonly key: string
  /** An SVG polyline's points ("x,y x,y …"). */
  readonly points: string
  readonly tone: ChartEdgeTone
  readonly arrow: boolean
  readonly dashed?: boolean
  /** `upright`: written up the side of a vertical line. */
  readonly label?: { readonly text: PolicyWords; readonly x: number; readonly y: number; readonly upright?: boolean }
  /** Where this line is joined by the one above it. */
  readonly dot?: { readonly x: number; readonly y: number }
}

export interface ChartTurn {
  readonly keys: readonly string[]
  /** The walk ends here. */
  readonly stop: boolean
}

/** The policy drawn: what the page shows, and which parts each answer lights. */
export interface PolicyChart {
  /** An SVG viewBox ("0 0 w h"). */
  readonly viewBox: string
  readonly nodes: readonly ChartNode[]
  readonly edges: readonly ChartEdge[]
  /** For each question, the parts a "yes" and a "no" light, in the order walked. */
  readonly turns: Readonly<Record<string, { readonly yes: ChartTurn; readonly no: ChartTurn }>>
  /** The parts an attempt made on a payment page that was open before the lock lights. */
  readonly heldPath: readonly string[]
}

/** The policy's wording: the server's, sent with the list. */
export interface PolicyVocabulary {
  readonly questions: Readonly<Record<string, PolicyWords>>
  readonly rules: Readonly<Record<string, PolicyWords>>
  /** Keyed by a step's `detail`. */
  readonly details: Readonly<Record<string, PolicyWords>>
  /** One English sentence per rule, for the founders' alert. */
  readonly alertReasons: Readonly<Record<string, string>>
  readonly chart: PolicyChart
}

export interface PaymentChecks {
  /** False until the database has the payment-check tables. */
  readonly ready: boolean
  /** The period holds more checks than the page reads: the newest are shown. */
  readonly truncated: boolean
  /** The matches of the search and the period by outcome, before the outcome narrows them. */
  readonly counts: PurchaseCounts
  readonly purchases: readonly PurchaseView[]
  /** The policy's words and chart; null when no purchase policy is loaded on the server. */
  readonly vocabulary: PolicyVocabulary | null
}

export interface LockReleased {
  readonly lockId: string
  readonly userId: string
  readonly released: true
}
