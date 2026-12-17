import { countEmptyInputSkips, executionOutcome } from "@nodaro/shared/workflow"
import { ugcAwaitsPick } from "@nodaro/shared/ugc"
import { toast } from "sonner"
import { tx } from "@/lib/i18n"
import { runFailureText } from "@/lib/execution-error-text"
import { runWalletOfferOnce } from "./wallet-offer-claim"

/**
 * The toast for a backend run that ended `failed`, with the one action that
 * continues it from where it stopped (`continueFailedRun`, when the editor
 * offers it). The places a run's end reaches the editor (the stream's end, its
 * failed event, the poll, the final verification after a lost connection) all
 * call this, so the action is on every one of them.
 *
 * With the run's node states: a run a deployment's wallet stopped says the
 * wallet's reason (`runFailureText`), and its offer's button is the toast's
 * action — when no node of the run offered it already (`runWalletOfferOnce`),
 * with Continue beside it. A run no wallet declined giving a reason or an
 * offer is told exactly as before.
 */
export function toastBackendRunFailed(
  executionId: string,
  errorMessage: string | null | undefined,
  continueFailedRun: ((executionId: string) => void) | undefined,
  nodeStates?: unknown,
): void {
  const offer = runWalletOfferOnce(executionId, nodeStates)
  const continueAction = continueFailedRun ? { label: tx("continueFailed.action"), onClick: () => continueFailedRun(executionId) } : undefined
  toast.error(tx("run.backendFailed"), {
    description: runFailureText(errorMessage, nodeStates),
    ...(offer
      ? { duration: 12_000, action: offer, ...(continueAction ? { cancel: continueAction } : {}) }
      : continueAction
        ? { duration: 12_000, action: continueAction }
        : {}),
  })
}

type SkipStateLike = { readonly status?: unknown; readonly skipReason?: unknown; readonly output?: unknown }

/**
 * The toast for a backend run that ended `completed`: "Pick your creator" when
 * the run stopped at a UGC Creator for the person's pick (everything after the
 * creator waits for it — never "completed"); "nothing new", with the number of
 * nodes skipped for want of input, when the run skipped one (a feed that found
 * no new posts, a writer with nothing to write — `executionOutcome`, the one
 * rule every surface asks); the plain success otherwise. The three places a
 * run's end reaches the editor (the stream's end, the poll, the final
 * verification after a lost connection) all call this.
 */
export function toastBackendRunCompleted(nodeStates: Readonly<Record<string, SkipStateLike>> | null | undefined): void {
  if (Object.values(nodeStates ?? {}).some((s) => s?.status === "completed" && ugcAwaitsPick(s.output))) {
    toast.info(tx("run.ugcPickCreator"), { description: tx("run.ugcPickCreatorDesc") })
    return
  }
  if (executionOutcome("completed", nodeStates) === "nothing_new") {
    const n = countEmptyInputSkips(nodeStates)
    toast.info(tx("run.backendNothingNew"), {
      description: n === 1 ? tx("run.backendNothingNewDescOne") : tx("run.backendNothingNewDesc", { n }),
    })
    return
  }
  toast.success(tx("run.backendCompleted"))
}
