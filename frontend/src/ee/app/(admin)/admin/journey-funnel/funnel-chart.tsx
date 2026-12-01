import { money, ratioSentence } from "@/ee/components/admin/journey/format"
import type { FunnelView } from "@/ee/components/admin/journey/types"
import { barWidths, STEP_LABELS, STEP_VERBS } from "./funnel-copy"

/** Blue that lightens step by step, and green for the payment. */
export const BAR_TONES = ["bg-blue-700", "bg-blue-600", "bg-blue-500", "bg-blue-400", "bg-blue-300 text-blue-950", "bg-green-600"]

export function FunnelChart({ view }: { readonly view: FunnelView }) {
  const counts = view.steps.map((s) => s.count)
  const widths = barWidths(counts)
  const drop = view.biggestDrop
  return (
    <div className="rounded-lg border bg-card p-6 flex flex-col items-center" role="list" aria-label="Funnel">
      {view.steps.map((step, i) => {
        const next = view.steps[i + 1]
        const isDrop = drop !== null && next !== undefined && drop.from === step.key && drop.to === next.key
        return (
          <div key={step.key} role="listitem" className="w-full flex flex-col items-center" style={{ width: `${widths[i]}%`, minWidth: "14rem" }}>
            <div className={`w-full h-14 rounded-md flex items-center justify-between px-4 text-white ${BAR_TONES[i] ?? "bg-blue-400"}`}>
              <span className="text-sm font-semibold truncate">{STEP_LABELS[step.key]}</span>
              <span className="text-xl font-bold tabular-nums">{step.count.toLocaleString("en-US")}</span>
            </div>
            {next && (
              <p className={`py-2 text-sm ${isDrop ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                {ratioSentence(next.count, step.count, STEP_VERBS[next.key])}
              </p>
            )}
          </div>
        )
      })}
      {view.revenue.length > 0 && (
        <p className="pt-3 text-base font-semibold text-green-700 dark:text-green-400">
          {view.revenue.map((r) => money(r.amount, r.currency)).join(" + ")} paid in this range
        </p>
      )}
    </div>
  )
}
