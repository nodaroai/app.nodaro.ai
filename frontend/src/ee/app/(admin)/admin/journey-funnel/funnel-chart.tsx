import { money } from "@/ee/components/admin/journey/format"
import type { FunnelView } from "@/ee/components/admin/journey/types"
import { STEP_LABELS } from "./funnel-copy"

/** Blue that lightens step by step, and green for the payment. */
export const BAR_TONES = ["bg-blue-700", "bg-blue-600", "bg-blue-500", "bg-blue-400", "bg-blue-300 text-blue-950", "bg-green-600"]

export function FunnelChart({ view }: { readonly view: FunnelView }) {
  return (
    <div className="rounded-lg border bg-card p-6 flex flex-col items-center" role="list" aria-label="Funnel">
      {view.steps.map((step, i) => (
        <div key={step.key} role="listitem" className={`w-full min-h-14 rounded-md flex items-center justify-between gap-2 px-4 mb-2 text-white ${BAR_TONES[i] ?? "bg-blue-400"}`}>
          <span className="text-sm font-semibold">{STEP_LABELS[step.key]} · {step.key === "visitors" ? "visitors" : "accounts"}</span>
          <span className="text-xl font-bold tabular-nums">{step.count.toLocaleString("en-US")}</span>
        </div>
      ))}
      {view.revenue.length > 0 && (
        <p className="pt-3 text-base font-semibold text-green-700 dark:text-green-400">
          {view.revenue.map((r) => money(r.amount, r.currency)).join(" + ")} paid in this range
        </p>
      )}
    </div>
  )
}
