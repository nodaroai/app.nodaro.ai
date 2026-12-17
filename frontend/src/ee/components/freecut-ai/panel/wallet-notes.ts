/**
 * How the Edit with AI panel tells what a deployment's external wallet said
 * when it declined a step: in the panel's own ink, and once per refusal.
 */
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import type { EditStep } from "@/ee/lib/freecut-ai/edit-plan"
import type { StepOutcomes } from "@/ee/lib/freecut-ai/panel-model"
import { sameWalletRefusal } from "@/lib/wallet-refusal-copy"

/** The wallet's reason in the panel's own ink — the size and colour of its other lines under a status — as `WalletRefusalNote`'s className. */
export const PANEL_WALLET_NOTE = "[&_p]:text-[11px] [&_p]:text-white/60"

/**
 * The steps whose failed line tells what a deployment's wallet said: the first of each refusal,
 * in the order they are drawn, and none whose refusal the panel already tells above them.
 */
export function walletNoteSteps(rows: readonly EditStep[], outcomes: StepOutcomes, toldAbove: readonly (ExternalWalletRefusal | undefined)[] = []): ReadonlySet<EditStep> {
  const told = toldAbove.filter((r): r is ExternalWalletRefusal => r !== undefined)
  const steps = new Set<EditStep>()
  for (const step of rows) {
    const outcome = outcomes[step]
    const refusal = outcome?.state === "failed" ? outcome.walletRefusal : undefined
    if (refusal === undefined || told.some((r) => sameWalletRefusal(r, refusal))) continue
    told.push(refusal)
    steps.add(step)
  }
  return steps
}
