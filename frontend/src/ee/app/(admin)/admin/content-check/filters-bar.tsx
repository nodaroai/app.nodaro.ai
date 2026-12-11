/**
 * Admin → Content Check: the checks' filter bar. Controlled: every change goes
 * out through `onChange` as a whole `CheckFilters`, and the page goes back to
 * the first page.
 *
 * The models offered are the range's (read once per range); a picked model
 * the range no longer has stays offered, so the select never shows a value it
 * lacks. The account filter is set from the Accounts card or a row's account,
 * and shown here with a button that clears it. Native controls, 44 px targets.
 * The Supplier filter is drawn only where the page names suppliers
 * (`showSupplier`).
 */
import { useId } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  CONTENT_CHECK_DECISIONS,
  CONTENT_CHECK_HOOKS,
  CONTENT_CHECK_SUPPLIERS,
  type ContentCheckDecision,
  type ContentCheckHook,
  type ContentCheckSupplier,
} from "@/ee/lib/content-check-api"
import { DECISION_LABELS, HOOK_LABELS } from "./format"
import { useSupplierLabel } from "./supplier-labels"

export interface CheckFilters {
  /**
   * "flagged": the four that flag a run (the default); "all": every decision;
   * one decision; or "skipped_error", the skipped checks that could not answer.
   */
  decision: "flagged" | "all" | ContentCheckDecision | "skipped_error"
  hook: "all" | ContentCheckHook
  supplier: "all" | ContentCheckSupplier
  /** A model of the range, or "" for every model. */
  model: string
  user: { id: string; label: string } | null
  severe: boolean
  disagree: boolean
  unreviewed: boolean
}

export const DEFAULT_FILTERS: CheckFilters = {
  decision: "flagged",
  hook: "all",
  supplier: "all",
  model: "",
  user: null,
  severe: false,
  disagree: false,
  unreviewed: false,
}

interface Option<T extends string> {
  value: T
  label: string
}

const DECISIONS: readonly Option<CheckFilters["decision"]>[] = [
  { value: "flagged", label: "Flagged (would block, would rewrite, rewritten, blocked)" },
  { value: "all", label: "Every decision" },
  ...CONTENT_CHECK_DECISIONS.map((d) => ({ value: d, label: DECISION_LABELS[d] })),
  { value: "skipped_error", label: "Skipped with an error" },
]
const HOOKS: readonly Option<CheckFilters["hook"]>[] = [
  { value: "all", label: "Both hooks" },
  ...CONTENT_CHECK_HOOKS.map((h) => ({ value: h, label: HOOK_LABELS[h] })),
]
/** The supplier filter's options, each named as the page names it (the installed plugin's name, else the neutral label). */
function supplierOptions(labelOf: (s: ContentCheckSupplier) => string): Option<CheckFilters["supplier"]>[] {
  return [{ value: "all", label: "Every supplier" }, ...CONTENT_CHECK_SUPPLIERS.map((s) => ({ value: s, label: labelOf(s) }))]
}

const FIELD = "flex min-w-0 flex-col gap-1"
const LABEL = "text-xs font-medium text-muted-foreground"
const SELECT =
  "flex h-11 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"

function Choice<T extends string>(p: { label: string; value: T; options: readonly Option<T>[]; onChange(next: T): void; width?: string }) {
  const id = useId()
  return (
    <div className={`${FIELD} ${p.width ?? "sm:w-44"}`}>
      <label htmlFor={id} className={LABEL}>{p.label}</label>
      <select id={id} value={p.value} onChange={(e) => p.onChange(p.options.find((o) => o.value === e.target.value)?.value ?? p.value)} className={SELECT}>
        {p.options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </div>
  )
}

function Flag({ label, checked, onChange }: { label: string; checked: boolean; onChange(next: boolean): void }) {
  const id = useId()
  return (
    <div className="flex min-h-11 items-center gap-2">
      <input id={id} type="checkbox" className="size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id} className="text-sm">{label}</label>
    </div>
  )
}

/** The model select's options: every model, then the range's, with a picked one the range lacks kept. */
export function modelOptions(models: readonly string[], picked: string): Option<string>[] {
  const all = picked !== "" && !models.includes(picked) ? [...models, picked] : [...models]
  return [{ value: "", label: "Every model" }, ...all.map((m) => ({ value: m, label: m }))]
}

export function FiltersBar({ value, models, showSupplier, onChange }: {
  value: CheckFilters
  models: readonly string[]
  /** Whether to offer the Supplier filter: never where the deployment hides its provider details. */
  showSupplier: boolean
  onChange(next: CheckFilters): void
}) {
  const set = (patch: Partial<CheckFilters>) => onChange({ ...value, ...patch })
  const labelOf = useSupplierLabel()
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
        <Choice label="Decision" value={value.decision} options={DECISIONS} onChange={(decision) => set({ decision })} width="sm:w-64" />
        <Choice label="Hook" value={value.hook} options={HOOKS} onChange={(hook) => set({ hook })} />
        {showSupplier && <Choice label="Supplier" value={value.supplier} options={supplierOptions(labelOf)} onChange={(supplier) => set({ supplier })} />}
        <Choice label="Model" value={value.model} options={modelOptions(models, value.model)} onChange={(model) => set({ model })} width="sm:w-56" />
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <Flag label="The checker and the decision disagree" checked={value.disagree} onChange={(disagree) => set({ disagree })} />
        <Flag label="Not reviewed" checked={value.unreviewed} onChange={(unreviewed) => set({ unreviewed })} />
        <Flag label="Severe only" checked={value.severe} onChange={(severe) => set({ severe })} />
        {value.user !== null && (
          <span className="inline-flex min-h-11 items-center gap-1 text-sm">
            Account: <span className="max-w-56 truncate font-medium" title={value.user.label}>{value.user.label}</span>
            <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11" aria-label="Show every account" onClick={() => set({ user: null })}>
              <X className="size-4" aria-hidden="true" />
            </Button>
          </span>
        )}
      </div>
    </div>
  )
}
