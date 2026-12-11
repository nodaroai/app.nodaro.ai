/**
 * Admin → Content Check: the settings card. The hooks' modes are the ones the
 * server offers (`modes`, each with what it does); the suppliers' switches are
 * the platform's; the checker's own settings are drawn from what the installed
 * checker declares. This environment's settings only.
 *
 * - What a check that cannot answer does to the run, and the longest wait
 *   for an answer, are the installed checker's own: shown, never edited.
 * - The draft starts from what is SAVED (a checker setting never saved stays
 *   unsaved, and follows the checker's own default), and a save sends only
 *   settings the installed checker declares.
 * - Save needs a change and a platform operator; a non-operator admin sees
 *   the form read-only, and why. With no checker installed, the one save
 *   offered turns both hooks off (the server refuses any other).
 * - A save over a newer one (409) asks for a reload, never overwrites it.
 * - The default provider (`kie`, decided 2026-12-10) has a request mode of
 *   its own, off until an admin sets it; its results are never checked, and
 *   the Result check says which suppliers' results it reads (the server's
 *   list).
 * - Each supplier shows the name the installed plugin gives it, else its
 *   neutral label.
 * - Where the deployment hides its provider details, the server serves no
 *   supplier (no switch, no mode, no label) and a save may not name one: the
 *   card shows the two hooks and the checker's own settings, and a save
 *   leaves the stored switches as they are.
 */
import { useEffect, useId, useMemo, useState } from "react"
import { AlertTriangle, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useContentCheckSettings, useSaveContentCheckSettings } from "@/ee/hooks/queries/use-content-check"
import {
  CONTENT_CHECK_SUPPLIERS,
  ContentCheckApiError,
  type ContentCheckModeOption,
  type ContentCheckSettingField,
  type ContentCheckSettings,
  type ContentCheckSettingsView,
  type ContentCheckSupplier,
  type ContentCheckSupplierSwitches,
} from "@/ee/lib/content-check-api"
import { CheckerFields, type CheckerFieldValue } from "./checker-fields"
import { fitsField, formatSeconds, formatWhen, supplierLabelOf } from "./format"
import { servedSwitches, useSuppliersNamed } from "./supplier-labels"

interface Draft {
  request: string
  result: string
  /**
   * The three switches, and the default provider's own request mode; null
   * where the server serves none (it hides its provider details), and a save
   * then names none either.
   */
  suppliers: Required<ContentCheckSupplierSwitches> | null
  /** The checker settings set here or saved (a number as its text): a field not in it follows the checker's default. */
  checker: Record<string, CheckerFieldValue>
}

/** Each switch, by the supplier it turns on. The default provider has a mode of its own instead. */
const SUPPLIERS: ReadonlyArray<{ key: "alternateRoute" | "fal" | "replicate"; supplier: ContentCheckSupplier }> = [
  { key: "alternateRoute", supplier: "alternate-route" },
  { key: "fal", supplier: "fal" },
  { key: "replicate", supplier: "replicate" },
]

/** The suppliers whose results are checked, when an older server does not say: every one but the default provider. */
const RESULT_SUPPLIERS_BEFORE: readonly ContentCheckSupplier[] = ["alternate-route", "fal", "replicate"]

/** The suppliers a checker that lists none judges (and what an older server's checker judges). */
const JUDGED_WHEN_UNLISTED: readonly ContentCheckSupplier[] = ["alternate-route", "fal", "replicate"]

/** "a, b and c". */
function listed(words: readonly string[]): string {
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
}

const SELECT =
  "flex h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"

const STALE_TEXT = "Someone else changed these settings. Reload."

function fieldsOf(view: ContentCheckSettingsView): readonly ContentCheckSettingField[] {
  return view.checker?.settingFields ?? []
}

/** The saved settings as the page's editable copy. */
export function draftOf(view: ContentCheckSettingsView): Draft {
  const checker: Record<string, CheckerFieldValue> = {}
  for (const field of fieldsOf(view)) {
    if (!Object.hasOwn(view.settings.checker, field.key)) continue
    const saved = view.settings.checker[field.key]
    if (!fitsField(field, saved)) continue
    checker[field.key] = field.kind === "number" ? String(saved) : (saved as CheckerFieldValue)
  }
  const switches = servedSwitches(view)
  // A row (or a server) from before the default provider's mode: it is off.
  const suppliers = switches === null ? null : { ...switches, kie: typeof switches.kie === "string" ? switches.kie : "off" }
  return { request: view.settings.request, result: view.settings.result, suppliers, checker }
}

/** Whether two drafts' supplier settings are the same (none on either side counts as the same only on both). */
function sameSuppliers(a: Draft["suppliers"], b: Draft["suppliers"]): boolean {
  if (a === null || b === null) return a === b
  return SUPPLIERS.every(({ key }) => a[key] === b[key]) && a.kie === b.kie
}

/** The settings a save sends: the suppliers only where the server served them (it refuses a save naming one otherwise). */
function settingsToSave(draft: Draft, checker: Record<string, unknown>): ContentCheckSettings {
  const { request, result, suppliers } = draft
  return suppliers === null ? { request, result, checker } : { request, result, suppliers, checker }
}

/** The checker settings a save sends (declared fields only, each read as its kind), and what is wrong with any. */
export function checkerPayloadOf(draft: Draft, fields: readonly ContentCheckSettingField[]): { values: Record<string, unknown>; errors: Record<string, string> } {
  const values: Record<string, unknown> = {}
  const errors: Record<string, string> = {}
  for (const field of fields) {
    if (!Object.hasOwn(draft.checker, field.key)) continue
    const raw = draft.checker[field.key]
    const value = field.kind === "number" ? (String(raw).trim() === "" ? Number.NaN : Number(raw)) : raw
    if (fitsField(field, value)) values[field.key] = value
    else errors[field.key] = "Enter a value this setting takes."
  }
  return { values, errors }
}

const sorted = (o: Record<string, unknown>) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]))

function sameDraft(a: Draft, b: Draft, fields: readonly ContentCheckSettingField[]): boolean {
  return a.request === b.request
    && a.result === b.result
    && sameSuppliers(a.suppliers, b.suppliers)
    && sorted(checkerPayloadOf(a, fields).values) === sorted(checkerPayloadOf(b, fields).values)
    && Object.keys(checkerPayloadOf(a, fields).errors).length === 0
}

function ModeSelect({ label, value, modes, disabled, unavailable = [], note, onChange }: {
  label: string
  value: string
  modes: readonly ContentCheckModeOption[]
  disabled: boolean
  /** Modes shown but not choosable (the rest, `off` among them, stay choosable). */
  unavailable?: readonly string[]
  /** A line under the mode's own consequence (what the select covers, or why it cannot be changed). */
  note?: string
  onChange(next: string): void
}) {
  const id = useId()
  const chosen = modes.find((m) => m.value === value)
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <select id={id} className={`${SELECT} sm:w-56`} value={value} disabled={disabled} aria-describedby={`${id}-says`} onChange={(e) => onChange(e.target.value)}>
        {!chosen && <option value={value}>{value}</option>}
        {modes.map((m) => (
          <option key={m.value} value={m.value} disabled={unavailable.includes(m.value)}>{m.label}</option>
        ))}
      </select>
      <p id={`${id}-says`} className="text-xs text-muted-foreground">
        {chosen ? `${chosen.label}: ${chosen.consequence}` : ""}
        {note ? <span className="block">{note}</span> : null}
      </p>
    </div>
  )
}

/** The installed checker's own behaviour, read-only. */
function CheckerBehaviour({ checker }: { checker: NonNullable<ContentCheckSettingsView["checker"]> }) {
  return (
    <dl aria-label="The checker's behaviour" className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3">
      <dt className="text-muted-foreground">When a check cannot answer:</dt>
      <dd>{checker.onFailure === "block" ? "the run is stopped" : "the run continues"}</dd>
      <dt className="text-muted-foreground">Longest wait:</dt>
      <dd className="tabular-nums">{formatSeconds(checker.maxWaitMs)}</dd>
    </dl>
  )
}

function SupplierSwitch({ label, checked, disabled, notJudged, onChange }: { label: string; checked: boolean; disabled: boolean; notJudged: boolean; onChange(next: boolean): void }) {
  const id = useId()
  return (
    <div className="flex items-center gap-3">
      {/* A supplier the installed checker does not judge can be turned off, never on. */}
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled || (notJudged && !checked)} aria-describedby={notJudged ? `${id}-not-judged` : undefined} />
      <label htmlFor={id} className="text-sm">{label}</label>
      {notJudged && <span id={`${id}-not-judged`} className="text-xs text-muted-foreground">not checked by the installed checker</span>}
    </div>
  )
}

export function SettingsCard() {
  const { data, isLoading, isError, error, refetch } = useContentCheckSettings()
  const save = useSaveContentCheckSettings()
  const suppliersNamed = useSuppliersNamed()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [stale, setStale] = useState(false)

  useEffect(() => {
    if (data) setDraft(draftOf(data))
  }, [data])

  const fields = useMemo(() => (data ? fieldsOf(data) : []), [data])
  const payload = draft ? checkerPayloadOf(draft, fields) : { values: {}, errors: {} }

  if (isLoading || (data && !draft)) {
    return (
      <section aria-label="Settings" className="rounded-lg border p-4">
        <Loader2 className="size-5 animate-spin" aria-label="Loading the settings" />
      </section>
    )
  }
  if (isError || !data || !draft) {
    return (
      <section aria-label="Settings" className="rounded-lg border p-4 text-sm text-destructive">
        {error instanceof Error && error.message !== "" ? error.message : "Could not load the content check settings."}
      </section>
    )
  }

  const readOnly = !data.canSave
  const noChecker = data.checker === null
  const changed = !sameDraft(draft, draftOf(data), fields)
  const hasErrors = Object.keys(payload.errors).length > 0
  // With no checker installed, a save may only turn every check off (a mode the server did not serve is not sent).
  const blockedByNoChecker = noChecker && !(draft.request === "off" && draft.result === "off" && (draft.suppliers?.kie ?? "off") === "off")
  // The switches the card draws: only where the page names suppliers and the server served them.
  const switches = suppliersNamed ? draft.suppliers : null
  const kieLabel = supplierLabelOf("kie", data.supplierLabels)
  // The suppliers the installed checker does not judge (an older server: derived from the list it serves,
  // else every one but the original three).
  const notJudged: readonly ContentCheckSupplier[] = data.notJudged
    ?? (data.checker === null ? [] : CONTENT_CHECK_SUPPLIERS.filter((s) => !(data.checker!.suppliers ?? JUDGED_WHEN_UNLISTED).includes(s)))
  const kieNotJudged = notJudged.includes("kie")
  const set = (patch: Partial<Draft>) => setDraft((prev) => (prev ? { ...prev, ...patch } : prev))

  async function onSave() {
    if (!draft || !data) return
    setStale(false)
    try {
      await save.mutateAsync({
        settings: settingsToSave(draft, payload.values),
        expectedUpdatedAt: data.updatedAt,
      })
      toast.success("Saved. Every process uses it within a few seconds.")
    } catch (e) {
      if (e instanceof ContentCheckApiError && e.status === 409 && e.code === "stale_settings") setStale(true)
      else toast.error(e instanceof Error && e.message !== "" ? e.message : "Could not save")
    }
  }

  return (
    <section aria-labelledby="content-check-settings" className="space-y-5 rounded-lg border p-4">
      <header className="space-y-1">
        <h2 id="content-check-settings" className="text-lg font-semibold">Settings</h2>
        <p className="text-sm text-muted-foreground">
          This environment&apos;s ({data.environment}).{" "}
          {data.updatedAt ? `Last saved ${formatWhen(data.updatedAt)}.` : "Never saved here: everything is off."}
        </p>
      </header>

      {noChecker && (
        <p role="status" className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            No content checker is installed on this deployment.
            {data.canSave ? " Until one is, a save can only turn every check off." : ""}
          </span>
        </p>
      )}
      {!data.canSave && (
        <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
          Only a platform operator can change these settings.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <ModeSelect label="Request check" value={draft.request} modes={data.modes} disabled={readOnly} onChange={(request) => set({ request })} />
        <div className="flex flex-col gap-1">
          <ModeSelect label="Result check" value={draft.result} modes={data.modes} disabled={readOnly} onChange={(result) => set({ result })} />
          {switches !== null && (
            <p className="text-xs text-muted-foreground" data-testid="result-suppliers">
              {`Checks results from ${listed((data.resultSuppliers ?? RESULT_SUPPLIERS_BEFORE).map((s) => supplierLabelOf(s, data.supplierLabels)))} only.`}
            </p>
          )}
        </div>
        {switches !== null && (
          <ModeSelect
            label={`${kieLabel} requests`}
            value={switches.kie}
            modes={data.modes}
            disabled={readOnly}
            // Off can always be chosen and saved; only the modes that check are out of reach.
            unavailable={kieNotJudged ? data.modes.map((m) => m.value).filter((v) => v !== "off") : []}
            note={kieNotJudged
              ? `The installed checker does not check ${kieLabel}, so its requests are never checked here.`
              : `Its own mode: the Request check does not apply to ${kieLabel}. Results from ${kieLabel} are never checked.`}
            onChange={(kie) => set({ suppliers: { ...switches, kie } })}
          />
        )}
      </div>

      {switches !== null && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Suppliers checked</legend>
          <div className="flex flex-wrap gap-6">
            {SUPPLIERS.map(({ key, supplier }) => (
              <SupplierSwitch
                key={key}
                label={supplierLabelOf(supplier, data.supplierLabels)}
                checked={switches[key]}
                disabled={readOnly}
                notJudged={notJudged.includes(supplier)}
                onChange={(next) => set({ suppliers: { ...switches, [key]: next } })}
              />
            ))}
          </div>
        </fieldset>
      )}

      {data.checker !== null && <CheckerBehaviour checker={data.checker} />}

      {fields.length > 0 && (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Checker settings</legend>
          <CheckerFields
            fields={fields}
            values={Object.fromEntries(fields.map((f) => {
              const shown = Object.hasOwn(draft.checker, f.key) ? draft.checker[f.key]! : data.checkerSettings[f.key]
              return [f.key, f.kind === "number" ? String(shown ?? "") : (shown as CheckerFieldValue)]
            }))}
            errors={payload.errors}
            disabled={readOnly}
            onChange={(key, value) => set({ checker: { ...draft.checker, [key]: value } })}
          />
        </fieldset>
      )}

      {stale && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-400">
          {STALE_TEXT}
          <Button type="button" variant="outline" size="sm" onClick={() => { setStale(false); void refetch() }}>
            Reload
          </Button>
        </div>
      )}

      <div className="flex items-center gap-3">
        <Button type="button" onClick={() => void onSave()} disabled={readOnly || !changed || hasErrors || blockedByNoChecker || save.isPending}>
          {save.isPending ? <Loader2 className="me-2 size-4 animate-spin" aria-hidden="true" /> : null}
          Save
        </Button>
        {!readOnly && !changed && <span className="text-xs text-muted-foreground">No changes</span>}
        {!readOnly && changed && blockedByNoChecker && (
          <span className="text-xs text-muted-foreground">With no checker installed, set every check to Off to save.</span>
        )}
      </div>
    </section>
  )
}
