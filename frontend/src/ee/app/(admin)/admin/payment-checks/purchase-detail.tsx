import { useState } from "react"
import { Link } from "react-router-dom"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import { AskFirst } from "@/ee/components/admin/numbers/parts"
import { useBlockUser } from "@/ee/hooks/queries/use-admin-access"
import { PaymentChecksError, useRefreshPaymentChecks, useReleasePurchaseLock } from "@/ee/hooks/queries/use-admin-payment-checks"
import type { AttemptView, ChartNodeKind, GuardOutcome, GuardStep, LockView, PolicyVocabulary, PurchaseView } from "@/ee/lib/payment-checks-types"
import { BuyerStory } from "./buyer-story"
import { BLOCK_REASON, DETAIL, LOCK, NO_POLICY, SAID, answerWords, chartWords, verdictWords } from "./copy"
import { TEXT_TONES, accountAgeWords, attemptVerdict, cardWords, decidingAttempt, whenWords, type Tone } from "./format"
import { GuardFlowchart } from "./guard-flowchart"
import { PurchaseFacts, StatusChip } from "./purchase-list"
import { questionWords, ruleWords, yesEndsAt } from "./vocabulary"

/**
 * One purchase: whose it is, its payment attempts, the answer each question of
 * the rules got for the attempt picked, the same path on the chart, and what an
 * admin can do about it. Render it with `key={purchase.ref}`, so the attempt
 * picked is forgotten with the purchase. The questions, the rules and the chart
 * are said in the policy's vocabulary; with none (no policy loaded on the
 * server) the steps show their keys and a note stands in for the chart.
 */

const VERDICT_TONES: Readonly<Record<GuardOutcome, Tone>> = { refused: "lock", locked: "lock", paid: "ok", retry: "plain" }

const accountPath = (userId: string): string => `/admin/users/${encodeURIComponent(userId)}`

const LINK = "font-semibold text-primary-ink underline-offset-2 hover:underline"

function AttemptPills({
  attempts,
  picked,
  onPick,
  vocabulary,
}: {
  readonly attempts: readonly AttemptView[]
  readonly picked: number
  readonly onPick: (index: number) => void
  readonly vocabulary: PolicyVocabulary | null
}) {
  const { say } = useNumbersLanguage()
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">{say(DETAIL.attempts)}</h3>
      <div className="flex flex-wrap gap-2">
        {attempts.map((attempt, index) => {
          const verdict = attemptVerdict(attempt, vocabulary)
          const on = index === picked
          return (
            <button
              key={attempt.id}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(index)}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${on ? "border-primary bg-primary/10" : "bg-card hover:bg-muted"}`}
            >
              <span className="font-semibold">{index + 1}</span>
              <span dir="ltr">{cardWords(attempt)}</span>
              <span className={`font-semibold ${TEXT_TONES[verdict.tone]}`}>{say(verdict.words)}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

const END_TONES: Readonly<Partial<Record<ChartNodeKind, Tone>>> = { done: "ok", refused: "lock", lock: "lock" }

/**
 * A "yes" that ends the walk is coloured by where it ends on the policy's
 * chart: a completed purchase is good, a refusal or a lock is not. One that
 * locked nothing (the account is never locked), one that ends nowhere, and
 * every "no" are left plain.
 */
function answerTone(step: GuardStep, vocabulary: PolicyVocabulary | null): Tone {
  if (!step.answer || step.detail === "never_locked" || !vocabulary) return "plain"
  const end = yesEndsAt(step.question, vocabulary.chart)
  return (end && END_TONES[end]) ?? "plain"
}

function StepAnswers({
  steps,
  outcome,
  at,
  vocabulary,
}: {
  readonly steps: readonly GuardStep[]
  readonly outcome: GuardOutcome
  readonly at: string | null
  readonly vocabulary: PolicyVocabulary | null
}) {
  const { say, lang } = useNumbersLanguage()
  const tone = VERDICT_TONES[outcome]
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-sm font-semibold">{say(DETAIL.how)}</h3>
        {at && (
          <span dir="ltr" className="text-xs text-muted-foreground">
            {whenWords(at, lang)}
          </span>
        )}
      </div>
      <ol aria-label={say(DETAIL.how)}>
        {steps.map((step) => (
          <li key={step.question} className="flex items-baseline justify-between gap-4 border-b py-2 text-sm">
            <span>{say(questionWords(step.question, vocabulary))}</span>
            <span className={`flex-none font-semibold ${TEXT_TONES[answerTone(step, vocabulary)]}`}>{say(answerWords(step, vocabulary))}</span>
          </li>
        ))}
      </ol>
      {steps.length > 0 && <p className={`pt-2 font-semibold ${tone === "plain" ? "" : TEXT_TONES[tone]}`}>{say(verdictWords(steps, outcome))}</p>}
    </div>
  )
}

/**
 * Where the lock stands now, why it locked (in the policy's words; a rule the
 * vocabulary does not know is left unsaid, not guessed at), and on whom when
 * it is not the buyer.
 */
function LockFacts({ lock, buyerId, vocabulary }: { readonly lock: LockView; readonly buyerId: string; readonly vocabulary: PolicyVocabulary | null }) {
  const { say, lang } = useNumbersLanguage()
  const why = ruleWords(lock.reason, vocabulary)
  const state: { readonly words: Words; readonly moment: string } = lock.active
    ? { words: LOCK.until, moment: lock.expiresAt }
    : lock.releasedAt
      ? { words: LOCK.released, moment: lock.releasedAt }
      : { words: LOCK.ended, moment: lock.expiresAt }
  return (
    <div className="space-y-1 text-sm">
      <p>
        {say(state.words)} <span dir="ltr">{whenWords(state.moment, lang)}</span>
      </p>
      {why && (
        <p>
          <span className="text-muted-foreground">{say(LOCK.reason)}</span> <span className={`font-semibold ${TEXT_TONES.lock}`}>{say(why)}</span>
        </p>
      )}
      {lock.active && lock.freezeSpending && <p className="text-muted-foreground">{say(DETAIL.frozen)}</p>}
      {lock.userId !== buyerId && (
        <p>
          <Link to={accountPath(lock.userId)} className={LINK}>
            {say(DETAIL.lockedAccount)}
          </Link>
        </p>
      )}
    </div>
  )
}

/** The server's sentence in English; in Hebrew, this page's own. */
const failureWords = (err: unknown, fallback: Words): Words => ({ en: err instanceof Error && err.message ? err.message : fallback.en, he: fallback.he })

/** Stripe's own address only: nothing else is ever put behind the link. */
const STRIPE_DASHBOARD = "https://dashboard.stripe.com/"

/**
 * Release ends the buyer's own lock at once; a lock that sits on a LINKED
 * account, and blocking the account, ask first. Each says what came of it,
 * and the list is read again. A refund is made in Stripe: the link opens the
 * payment there.
 */
function Actions({ purchase }: { readonly purchase: PurchaseView }) {
  const { say } = useNumbersLanguage()
  const release = useReleasePurchaseLock()
  const block = useBlockUser()
  const refresh = useRefreshPaymentChecks()
  const [blocked, setBlocked] = useState(false)
  const lock = purchase.lock?.active ? purchase.lock : null
  const suspect = purchase.outcome === "locked" || purchase.outcome === "refused"
  const stripeUrl = purchase.stripeUrl?.startsWith(STRIPE_DASHBOARD) ? purchase.stripeUrl : null
  if (!lock && !suspect && !stripeUrl) return null

  const doRelease = async (lockId: string) => {
    try {
      await release.mutateAsync({ lockId })
      toast.success(say(SAID.released))
    } catch (err) {
      const notOpen = err instanceof PaymentChecksError && err.code === "not_found"
      toast.error(say(notOpen ? SAID.lockNotOpen : failureWords(err, SAID.releaseFailed)))
    }
  }

  const doBlock = async () => {
    try {
      const out = await block.mutateAsync({ userId: purchase.userId, reason: BLOCK_REASON })
      if (out.warning) {
        // Blocked, but its sign-in is still open: the button stays, for the press the server asks for.
        toast.warning(say({ en: out.warning, he: SAID.blockedWithWarning.he }))
      } else {
        toast.success(say(SAID.blocked))
        setBlocked(true)
      }
      void refresh()
    } catch (err) {
      toast.error(say(failureWords(err, SAID.blockFailed)))
    }
  }

  return (
    <div className="flex flex-wrap items-start gap-3">
      {lock && lock.userId !== purchase.userId && (
        <AskFirst words={DETAIL.releaseLinked} ask={DETAIL.askReleaseLinked} busy={release.isPending} busyWords={DETAIL.releasing} onYes={() => void doRelease(lock.id)} />
      )}
      {lock && lock.userId === purchase.userId && (
        <button
          type="button"
          aria-disabled={release.isPending}
          onClick={() => {
            if (!release.isPending) void doRelease(lock.id)
          }}
          className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted aria-disabled:opacity-50"
        >
          {release.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {say(release.isPending ? DETAIL.releasing : DETAIL.release)}
        </button>
      )}
      {suspect &&
        (blocked ? (
          <p role="status" className="py-1.5 text-sm text-muted-foreground">
            {say(SAID.blocked)}
          </p>
        ) : (
          <AskFirst words={DETAIL.block} ask={DETAIL.askBlock} busy={block.isPending} busyWords={DETAIL.blocking} onYes={() => void doBlock()} />
        ))}
      {stripeUrl && (
        <a href={stripeUrl} target="_blank" rel="noopener noreferrer" className={`py-1.5 text-sm ${LINK}`}>
          {say(DETAIL.openInStripe)}
        </a>
      )}
    </div>
  )
}

export function PurchaseDetail({ purchase, vocabulary }: { readonly purchase: PurchaseView; readonly vocabulary: PolicyVocabulary | null }) {
  const { say, lang } = useNumbersLanguage()
  // Until one is picked, the attempt that decided how the purchase ended.
  const [chosen, setChosen] = useState<number | null>(null)
  const last = purchase.attempts.length - 1
  const picked = chosen !== null && chosen <= last ? chosen : decidingAttempt(purchase)
  const attempt = picked >= 0 ? purchase.attempts[picked] : undefined
  // A request a lock refused has no attempt: its own path is drawn.
  const steps = attempt ? attempt.steps : purchase.requestSteps
  const outcome: GuardOutcome = attempt ? attempt.outcome : "refused"
  const age = accountAgeWords(purchase)
  return (
    <section aria-label={say(DETAIL.aria)} className="min-w-0 flex-[2_1_560px] space-y-5 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-lg font-semibold">
            <Link to={accountPath(purchase.userId)} dir="ltr" className={`inline-block [overflow-wrap:anywhere] ${LINK}`}>
              {purchase.email ?? purchase.userId}
            </Link>
          </h2>
          <p className="text-sm">
            <PurchaseFacts purchase={purchase} />
          </p>
          {age && <p className="text-sm text-muted-foreground">{say(age)}</p>}
        </div>
        <StatusChip purchase={purchase} large />
      </div>

      <BuyerStory purchase={purchase} />

      {purchase.attempts.length > 0 ? (
        <AttemptPills attempts={purchase.attempts} picked={picked} onPick={setChosen} vocabulary={vocabulary} />
      ) : (
        <p className="text-sm">{say(DETAIL.noAttempts)}</p>
      )}

      <StepAnswers steps={steps} outcome={outcome} at={attempt?.occurredAt ?? null} vocabulary={vocabulary} />

      {purchase.lock && <LockFacts lock={purchase.lock} buyerId={purchase.userId} vocabulary={vocabulary} />}
      <Actions purchase={purchase} />

      <div className="overflow-x-auto rounded-lg border p-4">
        {vocabulary ? (
          <GuardFlowchart chart={vocabulary.chart} steps={steps} label={chartWords(steps, outcome, lang, vocabulary)} lang={lang} />
        ) : (
          <p className="text-sm text-muted-foreground">{say(NO_POLICY)}</p>
        )}
      </div>
    </section>
  )
}
