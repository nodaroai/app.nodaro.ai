/**
 * THE PURCHASE POLICY SEAM: what decides that an account's payment attempts
 * look like card testing, and which linked account a lock also holds.
 *
 * Content-free, like the deployment policy seams beside it
 * (`lib/content-guard.ts`, `lib/prompt-policy.ts`): the rules, their
 * thresholds and their wording are the deployment's, inside the policy it
 * registers (`policy-load.ts` loads it from the private plugin package); none
 * of them are in this repository, which is mirrored publicly. This module and
 * the code around it only record attempts, gather what the policy asks to
 * read, and carry out what it decides: place a lock, close the payment pages
 * that were open, refuse a purchase while a lock holds.
 *
 * With no policy registered nothing is judged and nothing is locked: the
 * webhook records nothing, every purchase goes on, and the platform is
 * byte-identical to one without this feature.
 */

/** Who refused a failed attempt: the payment processor itself, the card's bank, or neither said. */
export type RefusedBy = "stripe" | "bank" | "other"

/** A payment attempt, as the policy reads it. Nothing in it identifies a card or a person. */
export interface PolicyAttempt {
  readonly occurredAt: string
  readonly succeeded: boolean
  readonly refusedBy: RefusedBy | null
  readonly failureCode: string | null
  readonly declineCode: string | null
  /** A keyed digest of the card; null when the attempt carried none. */
  readonly cardKey: string | null
  /** A keyed digest of the cardholder's name; null when none was given. */
  readonly cardholderKey: string | null
}

/** An attempt already on record. */
export interface PolicyCheck extends PolicyAttempt {
  readonly id: string
  readonly userId: string
  readonly outcome: string
  readonly rule: string | null
  readonly lockId: string | null
}

/** One question of the policy and its answer, as the admin page draws the path an attempt took. */
export interface PolicyStep {
  readonly question: string
  readonly answer: boolean
  /** What the page says beyond yes or no, a key of the vocabulary's `details`. */
  readonly detail?: string
}

export type PolicyOutcome = "locked" | "paid" | "retry"

export interface PolicyDecision {
  readonly steps: readonly PolicyStep[]
  readonly outcome: PolicyOutcome
  /** The rule that locked, a key of the vocabulary's `rules`; null when nothing locked. */
  readonly rule: string | null
}

/** A lock to place: for how long from the attempt that called for it, and whether spending is refused too. */
export interface PolicyLockOrder {
  readonly rule: string
  readonly hours: number
  readonly freezeSpending: boolean
}

/** Another account's attempts that the attempt judged makes lockable now (learned of out of order). */
export interface PolicyOtherLock extends PolicyLockOrder {
  readonly userId: string
  /** The moment the lock runs from: the earliest of those attempts. */
  readonly at: string
  /** Each of that account's attempts the lock holds, with the decision it is recorded with. */
  readonly checks: ReadonlyArray<{ readonly id: string; readonly decision: PolicyDecision }>
  /**
   * Also freeze spending when that account paid for anything in this install
   * from this moment on (the host knows its other payments, the context does
   * not hold them); null for no such check.
   */
  readonly freezeIfPaidSince: string | null
}

/** What the host gathered for one attempt. Both lists span `lookBackHours` before AND after the attempt. */
export interface AttemptContext {
  readonly userId: string
  /**
   * The account already holds a lock: it is not judged again, and only the
   * judgement's `others` is acted on (what the attempt means for other accounts).
   */
  readonly held: boolean
  /** A list was longer than the host reads: the attempts nearest the attempt's moment were kept. */
  readonly truncated: boolean
  readonly attempt: PolicyAttempt
  /** This account's other attempts. */
  readonly account: readonly PolicyCheck[]
  /** Other accounts' attempts on the same card (empty when the attempt carried no card). */
  readonly card: readonly PolicyCheck[]
  /** When an admin last released a lock of this account, if ever. */
  readonly lastRelease: string | null
  readonly now: string
}

export interface AttemptJudgement {
  readonly decision: PolicyDecision
  /** Present exactly when `decision.outcome` is "locked". */
  readonly lock: PolicyLockOrder | null
  readonly others: readonly PolicyOtherLock[]
}

/** One sign-up of an account: every signal the sign-up policy recorded of where it came from. */
export interface LinkSignal {
  readonly deviceKey: string | null
  readonly browserKey: string | null
  readonly ipHash: string | null
  readonly cookieKey: string | null
  readonly domainKey: string | null
  readonly netKeyHash: string | null
  readonly createdAt: string
}

/** What is on record of an account in this install. */
export interface AccountFacts {
  readonly createdAt: string | null
  /** Its payments that went through, in this install. */
  readonly payments: number
  readonly firstPaidAt: string | null
  readonly lastPaidAt: string | null
}

/** An account with a lock in force in this install, and its sign-ups. */
export interface LinkCandidate {
  readonly lock: { readonly id: string; readonly userId: string; readonly lockedAt: string }
  readonly signals: readonly LinkSignal[]
}

export interface LinkContext {
  readonly asker: {
    readonly signals: readonly LinkSignal[]
    readonly facts: AccountFacts
  }
  /** Every account with a lock in force (up to the host's limit), whatever it shares with the asking one. */
  readonly candidates: readonly LinkCandidate[]
  readonly now: string
}

/** How two accounts are linked, a key of the policy's own. */
export type LinkVia = string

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

/**
 * One box of the flowchart. `step`: something that happens; `question`: one of
 * the rules (drawn from `points`, six-sided); `refused` / `done` / `lock`: where
 * a path ends. A box other than a question is drawn from `box`.
 */
export interface ChartNode {
  readonly key: string
  readonly kind: "step" | "question" | "refused" | "done" | "lock"
  readonly box?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rx: number }
  /** An SVG polygon's points ("x,y x,y …"), for a question. */
  readonly points?: string
  readonly lines: readonly ChartLine[]
}

/** One line of the flowchart. `lock`: a line that leads to the lock; `line`: every other. */
export interface ChartEdge {
  readonly key: string
  /** An SVG polyline's points ("x,y x,y …"). */
  readonly points: string
  readonly tone: "line" | "lock"
  readonly arrow: boolean
  readonly dashed?: boolean
  readonly label?: { readonly text: PolicyWords; readonly x: number; readonly y: number; readonly upright?: boolean }
  /** Where this line is joined by the one above it. */
  readonly dot?: { readonly x: number; readonly y: number }
}

export interface ChartTurn {
  readonly keys: readonly string[]
  /** The walk ends here. */
  readonly stop: boolean
}

/** The policy drawn: what the admin page shows, and which parts each answer lights. */
export interface PolicyChart {
  /** An SVG viewBox ("0 0 w h"). */
  readonly viewBox: string
  readonly nodes: readonly ChartNode[]
  readonly edges: readonly ChartEdge[]
  /** For each question, the parts a "yes" and a "no" light, in the order walked. */
  readonly turns: Readonly<Record<string, { readonly yes: ChartTurn; readonly no: ChartTurn }>>
  /** The parts an attempt made on a payment page that was open before the lock lights (it stops at the first question). */
  readonly heldPath: readonly string[]
}

/** The policy's wording, for the admin page and the founders' alert. */
export interface PolicyVocabulary {
  readonly questions: Readonly<Record<string, PolicyWords>>
  readonly rules: Readonly<Record<string, PolicyWords>>
  /** Keyed by a step's `detail`. */
  readonly details: Readonly<Record<string, PolicyWords>>
  /** One English sentence per rule, for the founders' alert: why the account was locked. */
  readonly alertReasons: Readonly<Record<string, string>>
  readonly chart: PolicyChart
}

export interface PurchasePolicy {
  readonly id: string
  /** How far before and after an attempt the host gathers the attempts it hands to `judgeAttempt`. */
  readonly lookBackHours: number
  /**
   * Judges one attempt. Pure and synchronous: everything it reads is in the
   * context. For a `held` account only `others` is acted on.
   */
  judgeAttempt(ctx: AttemptContext): AttemptJudgement
  /** Which of the candidates' locks also holds the asking account, and how they are linked; null for none. */
  linkedLock(ctx: LinkContext): { readonly lockId: string; readonly via: LinkVia } | null
  vocabulary(): PolicyVocabulary
}

let registered: PurchasePolicy | null = null

/** Registers the deployment's policy. Called once at boot by `policy-load.ts`; a second policy replaces the first. */
export function registerPurchasePolicy(policy: PurchasePolicy): void {
  registered = policy
}

/** The registered policy, or null: then nothing is judged and nothing is locked. */
export function purchasePolicy(): PurchasePolicy | null {
  return registered
}

/** For tests only. */
export function clearPurchasePolicyForTests(): void {
  registered = null
}
