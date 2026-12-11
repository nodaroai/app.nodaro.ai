/**
 * Admin → Content Check: the stuck charges (decided 2026-12-10). A result the
 * content check blocked under `enforce` keeps its charge; when that charge's
 * settle does not land, the platform keeps trying. Each row here is one still
 * open: its job, how long ago it was blocked, the hold, how many times it was
 * tried and why it stayed open — never a prompt or media.
 *
 * Two actions per row, each recorded in the admin log before it is taken:
 * - Settle now: the same settle the platform retries (safe to repeat).
 * - Refund: gives the hold back; nothing can charge it afterwards. Asked twice.
 * Both move money, so only a platform operator sees them (as only an operator
 * can save the settings); another admin sees the list alone.
 *
 * Shown only on a deployment with credits (nothing is kept elsewhere).
 *
 * Where the deployment hides its provider details, nothing here says a charge
 * waits on another route: such a wait reads as a settle that has not landed.
 */
import { useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"
import { useStuckChargeAction, useStuckCharges } from "@/ee/hooks/queries/use-content-check"
import type { StuckCharge, StuckChargeReason, StuckCharges } from "@/ee/lib/content-check-api"
import { hasCredits } from "@/lib/edition"
import { formatCount, formatWhen } from "./format"

const CELL = "whitespace-nowrap p-2 align-top"
const NONE = "—"

const REASON_WORDS: Readonly<Record<StuckChargeReason, string>> = {
  settle_not_landed: "Settle did not land",
  routed_pending: "Waiting on the routed settle",
  read_failed: "Could not be read",
  refund_not_landed: "Refund did not land yet",
}

/** Why a charge stayed open, as the row says it: a wait on the route reads as the settle not landed where routing is not shown. */
function reasonWords(reason: StuckChargeReason, routesShown: boolean): string {
  return !routesShown && reason === "routed_pending" ? REASON_WORDS.settle_not_landed : REASON_WORDS[reason]
}

type Tone = "success" | "warning" | "error"

/**
 * What an action did, as the toast says it, and how: success only when the
 * charge ended the way the admin asked. The settle's outcomes are
 * `keepBlockedCharge`'s, the refund's `refundKeptCharge`'s.
 */
const OUTCOMES: Readonly<Record<string, readonly [Tone, string]>> = {
  // Settle now.
  kept: ["success", "Settled: the charge is kept."],
  "charged-nothing": ["success", "Nothing was charged for this run, so nothing is kept."],
  pending: ["warning", "The settle did not land yet. It will be tried again automatically."],
  routed: ["warning", "The routed settle has not landed yet. It will be tried again automatically."],
  refunded: ["warning", "Already refunded: the hold was given back before the settle, so nothing was charged."],
  "refunded-by-earlier-decision": ["warning", "Already refunded by an earlier decision: nothing was charged."],
  "refund-pending": ["warning", "A refund of this run is under way and will be finished automatically."],
  "charged-despite-refund": ["error", "Charged although a refund was asked: a settle already under way landed first. It is reported; grant the credits if the refund should stand."],
  "not-kept": ["warning", "This job keeps no charge."],
  "read-failed": ["error", "The charge could not be read. Try again."],
  // Refund.
  refund_pending: ["warning", "The refund is still in progress and will be finished automatically."],
  already_settled: ["warning", "Already settled: nothing was refunded. Grant credits instead if it should be returned."],
  not_kept: ["warning", "This job keeps no charge: nothing to refund."],
}

function announce(outcome: string, what: "settle" | "refund", routesShown: boolean): void {
  // A settle waiting on the route reads as one not landed yet where routing is not shown.
  const said = !routesShown && outcome === "routed" ? "pending" : outcome
  // "refunded" is the refund's success, and the settle's finding that another path refunded first.
  const [tone, words] = said === "refunded" && what === "refund" ? (["success", "Refunded: the hold was given back."] as const) : (OUTCOMES[said] ?? (["warning", said] as const))
  toast[tone](words)
}

const messageOf = (error: unknown): string => (error instanceof Error && error.message !== "" ? error.message : "Something went wrong.")

/** An age in minutes as "45 min", "5 h 12 min" or "3 d 4 h". */
export function formatAge(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ${minutes % 60} min`
  return `${Math.floor(hours / 24)} d ${hours % 24} h`
}

function Row({ charge, canAct, routesShown }: { charge: StuckCharge; canAct: boolean; routesShown: boolean }) {
  const [confirming, setConfirming] = useState(false)
  const action = useStuckChargeAction()
  const run = (what: "settle" | "refund") =>
    action.mutate(
      { checkId: charge.checkId, action: what },
      {
        onSuccess: (outcome) => announce(outcome, what, routesShown),
        onError: (e) => toast.error(messageOf(e)),
        onSettled: () => setConfirming(false),
      },
    )
  return (
    <tr className="border-b border-border/50 last:border-0">
      <td className={CELL}>
        <Link to={`/admin/job/${charge.jobId}`} className="font-mono underline-offset-4 hover:underline" title={charge.jobId}>
          {charge.jobId.slice(0, 8)}…
        </Link>
      </td>
      <td className={CELL} title={formatWhen(charge.blockedAt)}>{formatAge(charge.ageMinutes)}</td>
      <td className={`${CELL} tabular-nums`}>{charge.holdCredits === null ? NONE : formatCount(charge.holdCredits)}</td>
      <td className={`${CELL} tabular-nums`}>{formatCount(charge.attempts)}</td>
      <td className={CELL}>{charge.lastReason === null ? NONE : reasonWords(charge.lastReason, routesShown)}</td>
      <td className={CELL}>{formatWhen(charge.nextRetryAt)}</td>
      {canAct && <td className={`${CELL} space-x-2`}>
        {confirming ? (
          <>
            <Button size="sm" variant="destructive" disabled={action.isPending} onClick={() => run("refund")}>Confirm refund</Button>
            <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => setConfirming(false)}>Cancel</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => run("settle")} aria-label={`Settle the charge of job ${charge.jobId} now`}>Settle now</Button>
            <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => setConfirming(true)} aria-label={`Refund the charge of job ${charge.jobId}`}>Refund</Button>
          </>
        )}
      </td>}
    </tr>
  )
}

function StuckChargesTable({ data, routesShown }: { data: StuckCharges; routesShown: boolean }) {
  const columns = ["Job", "Blocked", "Hold", "Tries", "Last reason", "Next try"]
  return (
    <div className="space-y-2">
      {!data.canAct && <p className="text-sm text-muted-foreground">Only a platform operator can settle or refund a charge.</p>}
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label="Stuck charges" className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/30">
              {columns.map((c) => (
                <th key={c} scope="col" className="whitespace-nowrap p-2 text-start font-medium text-muted-foreground">{c}</th>
              ))}
              {data.canAct && (
                <th scope="col" className="p-2"><span className="sr-only">Actions</span></th>
              )}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((c) => <Row key={c.checkId} charge={c} canAct={data.canAct} routesShown={routesShown} />)}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function StuckChargesCard() {
  const charges = useStuckCharges()
  const routesShown = !useProviderDetailsHidden()
  if (!hasCredits()) return null
  return (
    <section aria-labelledby="content-check-stuck-charges" className="space-y-4 rounded-lg border p-4">
      <header className="space-y-1">
        <h2 id="content-check-stuck-charges" className="text-lg font-semibold">Stuck charges</h2>
        <p className="text-sm text-muted-foreground">
          Blocked results whose kept charge has not settled yet. The platform keeps trying each one; settle it now, or refund it.
          Every action is recorded in the admin log first.
        </p>
      </header>
      {charges.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">{messageOf(charges.error)}</p>
      ) : charges.data === undefined ? (
        <p className="text-sm text-muted-foreground">Loading the stuck charges…</p>
      ) : charges.data.rows.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">No charge is stuck.</p>
      ) : (
        <StuckChargesTable data={charges.data} routesShown={routesShown} />
      )}
    </section>
  )
}
