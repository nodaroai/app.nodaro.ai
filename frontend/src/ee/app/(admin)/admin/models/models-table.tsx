import { useState, useCallback } from "react"
import { Link } from "react-router-dom"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { Cpu, Loader2, Save, Check, ArrowLeft } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { PriceNotChargeableError, useAdminModels, useUpdateModelPricingMutation } from "@/ee/hooks/queries/use-admin-queries"
import {
  ChargedPricesNote,
  FixedPriceCell,
  NearestPriceOffer,
  inChargedPrices,
  priceSetByPlatform,
  refusalShown,
  type PriceRefusal,
} from "./charged-cells"

interface ModelPricing {
  readonly id: string
  readonly model_identifier: string
  readonly display_name: string
  readonly category: string
  /** The stored price; where the server answers in charged prices, what a run is charged (null: it cannot be priced). */
  readonly credit_cost: number | null
  readonly is_enabled: boolean
  readonly tier_restriction: string | null
  readonly updated_at: string
  /**
   * Sent only by a server that answers in charged prices (a deployment that
   * hides its provider details): the price is typed here; false, the platform
   * sets it and it cannot be changed here.
   */
  readonly price_editable?: boolean
}

// ── Category detection by model ID pattern ──────────────────────────

type Category = "image" | "video" | "audio" | "processing" | "other"

const CATEGORY_PATTERNS: ReadonlyArray<readonly [Category, ReadonlyArray<string>]> = [
  ["image", ["nano", "flux", "grok", "gpt-image", "recraft"]],
  ["video", ["veo", "kling", "minimax", "wan", "grok-i2v", "runway", "pika"]],
  ["audio", ["suno", "elevenlabs", "infinitalk", "tango", "musicgen", "audioldm", "bark"]],
  ["processing", ["ffmpeg", "topaz"]],
]

function detectCategory(modelId: string): Category {
  const lower = modelId.toLowerCase()
  for (const [category, patterns] of CATEGORY_PATTERNS) {
    if (patterns.some((p) => lower.includes(p))) return category
  }
  return "other"
}

const CATEGORY_LABELS: Record<Category, string> = {
  image: "Image Generation",
  video: "Video Generation",
  audio: "Audio / TTS / Music",
  processing: "Processing",
  other: "Other",
}

const CATEGORY_HEADER_COLORS: Record<Category, string> = {
  image: "text-blue-500",
  video: "text-purple-500",
  audio: "text-amber-500",
  processing: "text-slate-500",
  other: "text-gray-500",
}

const TIER_OPTIONS = [
  { value: "none", label: "None" },
  { value: "free", label: "Free" },
  { value: "basic", label: "Basic" },
  { value: "starter", label: "Starter" },
  { value: "standard", label: "Standard" },
  { value: "pro", label: "Pro" },
  { value: "business", label: "Business" },
]

// ── Summary Cards ────────────────────────────────────────────────────

function SummaryCards({ models }: { readonly models: ReadonlyArray<ModelPricing> }) {
  const totalModels = models.length
  const enabledModels = models.filter((m) => m.is_enabled).length
  // Over the rows with a price: a row that cannot be priced (charged prices only) is no 0.
  const costs = models.flatMap((m) => (m.credit_cost === null ? [] : [m.credit_cost]))
  const avgCost =
    costs.length > 0
      ? (costs.reduce((sum, cost) => sum + cost, 0) / costs.length).toFixed(1)
      : "0"
  const tierRestricted = models.filter(
    (m) => m.tier_restriction && m.tier_restriction !== "none" && m.tier_restriction !== "free"
  ).length

  const cards = [
    { label: "Total Models", value: totalModels, color: "text-foreground" },
    { label: "Enabled", value: enabledModels, color: "text-green-500" },
    { label: "Avg Credit Cost", value: avgCost, color: "text-blue-500" },
    { label: "Tier-Restricted", value: tierRestricted, color: "text-amber-500" },
  ]

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
      {cards.map((c) => (
        <div key={c.label} className="border rounded-lg p-4 bg-card">
          <p className="text-xs text-muted-foreground">{c.label}</p>
          <p className={`text-2xl font-bold font-mono ${c.color}`}>{c.value}</p>
        </div>
      ))}
    </div>
  )
}

// ── Toggle Switch (custom, no Switch component) ─────────────────────

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  readonly checked: boolean
  readonly onChange: (val: boolean) => void
  readonly disabled?: boolean
  readonly label?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`
        relative inline-flex h-6 w-11 items-center rounded-full transition-colors
        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2
        disabled:cursor-not-allowed disabled:opacity-50
        ${checked ? "bg-green-500" : "bg-gray-400 dark:bg-gray-600"}
      `}
    >
      <span
        className={`
          inline-block h-4 w-4 rounded-full bg-white transition-transform shadow-sm
          ${checked ? "translate-x-6" : "translate-x-1"}
        `}
      />
    </button>
  )
}

// ── Inline Editable Cell ─────────────────────────────────────────────

/**
 * A price this far up is more likely a typo than a price: marked, never refused
 * (the panel blocks nothing). Above the most expensive real row (the ×10
 * re-denomination took the priciest avatar tiers to 90,000), and sized in
 * dollars so it scales with the base.
 */
const USUAL_CEILING = Math.round(1000 / CREDIT_BASE_USD)

function InlineEditableCell({
  value,
  onSave,
  disabled,
}: {
  readonly value: number
  readonly onSave: (val: number) => void
  readonly disabled?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(String(value))

  const commit = () => {
    const num = Number(draft.trim())
    // Only what is not a price at all is not taken. A price past the usual ceiling is taken
    // as typed and marked beside it: the panel blocks no price.
    if (draft.trim() !== "" && Number.isInteger(num) && num >= 0) {
      onSave(num)
      if (num > USUAL_CEILING) toast.warning(`${num.toLocaleString("en-US")} is above the usual ceiling of ${USUAL_CEILING.toLocaleString("en-US")} credits. Check it before you save.`)
    } else {
      toast.error("A price is a whole number of credits, 0 or more")
      setDraft(String(value))
    }
    setEditing(false)
  }

  if (editing) {
    return (
      <Input
        type="number"
        min={0}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit()
          if (e.key === "Escape") {
            setDraft(String(value))
            setEditing(false)
          }
        }}
        disabled={disabled}
        className="h-7 w-20 text-sm font-mono"
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the field opens when the admin presses the cost to edit it
        autoFocus
      />
    )
  }

  return (
    <button
      type="button"
      onClick={() => {
        setDraft(String(value))
        setEditing(true)
      }}
      disabled={disabled}
      className="font-mono text-sm px-2 py-1 rounded hover:bg-muted transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
      title="Click to edit"
      aria-label={`Edit credit cost, current value ${value}${value > USUAL_CEILING ? ", above the usual ceiling" : ""}`}
    >
      {value}
      {value > USUAL_CEILING && <span className="ms-1.5 rounded bg-amber-100 px-1 text-xs font-sans text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">above usual ceiling</span>}
    </button>
  )
}

// ── Model Row ────────────────────────────────────────────────────────

interface PendingChange {
  creditCost?: number
  isEnabled?: boolean
  tierRestriction?: string | null
}

/**
 * What a save sends. Where the server answers in charged prices the price goes
 * only when it was changed: a price sent is a price saved (and locked), while
 * the switch and the plan limit save without it for every row, a price the
 * platform sets included. Elsewhere the body is as it always was.
 */
function pricingBody(model: ModelPricing, changes: PendingChange) {
  const rest = {
    isEnabled: changes.isEnabled ?? model.is_enabled,
    tierRestriction: changes.tierRestriction !== undefined
      ? changes.tierRestriction
      : (model.tier_restriction ?? null),
  }
  if (inChargedPrices(model)) return changes.creditCost === undefined ? rest : { creditCost: changes.creditCost, ...rest }
  return { creditCost: changes.creditCost ?? model.credit_cost, ...rest }
}

function ModelRow({
  model,
  pending,
  refusal,
  onFieldChange,
  onSave,
  saving,
}: {
  readonly model: ModelPricing
  readonly pending: PendingChange | undefined
  /** The save of the price in the cell was refused (it cannot be charged exactly); absent otherwise. */
  readonly refusal: PriceRefusal | undefined
  readonly onFieldChange: (identifier: string, field: keyof PendingChange, value: unknown) => void
  readonly onSave: (identifier: string, model: ModelPricing) => void
  readonly saving: boolean
}) {
  const hasPending = pending !== undefined
  const currentCost = pending?.creditCost ?? model.credit_cost
  const fixed = priceSetByPlatform(model)
  const currentEnabled = pending?.isEnabled ?? model.is_enabled
  const currentTier = pending?.tierRestriction !== undefined
    ? (pending.tierRestriction ?? "none")
    : (model.tier_restriction ?? "none")

  return (
    <tr className="border-b last:border-b-0 hover:bg-muted/30 transition-colors">
      {/* Model ID */}
      <td className="py-3 px-4">
        <div className="flex flex-col gap-0.5">
          <span className="font-mono text-sm">{model.model_identifier}</span>
          {model.display_name && model.display_name !== model.model_identifier && (
            <span className="text-xs text-muted-foreground">{model.display_name}</span>
          )}
        </div>
      </td>

      {/* Credit Cost (inline editable) */}
      <td className="py-3 px-4">
        {fixed || currentCost === null ? (
          <FixedPriceCell value={model.credit_cost} />
        ) : (
          <InlineEditableCell
            value={currentCost}
            onSave={(val) => onFieldChange(model.model_identifier, "creditCost", val)}
            disabled={saving}
          />
        )}
        {refusal && <NearestPriceOffer refusal={refusal} onPick={(val) => onFieldChange(model.model_identifier, "creditCost", val)} />}
      </td>

      {/* Enabled toggle */}
      <td className="py-3 px-4">
        <ToggleSwitch
          checked={currentEnabled}
          onChange={(val) => onFieldChange(model.model_identifier, "isEnabled", val)}
          disabled={saving}
          label={`Enable ${model.model_identifier}`}
        />
      </td>

      {/* Tier Restriction */}
      <td className="py-3 px-4">
        <Select
          value={currentTier}
          onValueChange={(val) => onFieldChange(model.model_identifier, "tierRestriction", val === "none" ? null : val)}
          disabled={saving}
        >
          <SelectTrigger className="h-7 w-28 text-xs" aria-label="Tier restriction">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TIER_OPTIONS.map((t) => (
              <SelectItem key={t.value} value={t.value}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </td>

      {/* Actions */}
      <td className="py-3 px-4">
        {hasPending ? (
          <Button
            size="sm"
            onClick={() => onSave(model.model_identifier, model)}
            disabled={saving}
            className="h-7 px-3 text-xs"
          >
            {saving ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <>
                <Save className="h-3 w-3 mr-1" />
                Save
              </>
            )}
          </Button>
        ) : (
          <Badge variant="outline" className="text-xs text-green-600 dark:text-green-400 border-green-500/30">
            <Check className="h-3 w-3 mr-1" />
            Saved
          </Badge>
        )}
      </td>
    </tr>
  )
}

// ── Main Page ────────────────────────────────────────────────────────

/**
 * Every row of the price list, grouped by category: its price, its on/off
 * switch and the plan it is limited to. Where there are credits, Admin →
 * Models opens on the price sheet, and this table is a link away
 * (`priceSheetHref`); without credits it is the page. Where the server answers
 * in charged prices (a deployment that hides its provider details), every
 * price is what a run is charged, a price the platform sets cannot be changed
 * here, and a price that cannot be charged exactly is refused with the nearest
 * prices that can be.
 */
export function ModelsTable({ priceSheetHref }: { readonly priceSheetHref?: string }) {
  const { data: modelsResult, isLoading: loading } = useAdminModels()
  const models: ReadonlyArray<ModelPricing> = (() => {
    const raw = modelsResult?.data ?? modelsResult
    return (Array.isArray(raw) ? raw : []) as ReadonlyArray<ModelPricing>
  })()
  const [pendingChanges, setPendingChanges] = useState<Record<string, PendingChange>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  /** By model: the last save refused for its price (charged prices only). Shown while that price is still the one in the cell. */
  const [refusals, setRefusals] = useState<Record<string, PriceRefusal>>({})
  const updatePricingMut = useUpdateModelPricingMutation()
  const chargedPrices = models.some(inChargedPrices)

  const handleFieldChange = useCallback(
    (identifier: string, field: keyof PendingChange, value: unknown) => {
      setPendingChanges((prev) => ({
        ...prev,
        [identifier]: {
          ...prev[identifier],
          [field]: value,
        },
      }))
    },
    []
  )

  const handleSave = useCallback(
    async (identifier: string, model: ModelPricing) => {
      const changes = pendingChanges[identifier]
      if (!changes) return

      setSavingId(identifier)
      const price = changes.creditCost
      try {
        await updatePricingMut.mutateAsync({
          modelId: identifier,
          pricing: pricingBody(model, changes),
        })
        toast.success(`Updated ${identifier}`)
        setPendingChanges((prev) => {
          const { [identifier]: _removed, ...rest } = prev
          return rest
        })
      } catch (err) {
        // A charged price that cannot be charged exactly: told under its cell, with the nearest prices to put in its place.
        if (err instanceof PriceNotChargeableError && price !== undefined) {
          setRefusals((prev) => ({ ...prev, [identifier]: { price, nearest: err.nearest } }))
        } else {
          toast.error(err instanceof Error ? err.message : "Failed to save")
        }
      } finally {
        setSavingId(null)
      }
    },
    [pendingChanges, updatePricingMut]
  )

  // ── Group models by detected category ──────────────────────────────

  const groupedModels = models.reduce<Record<Category, ReadonlyArray<ModelPricing>>>(
    (acc, model) => {
      const cat = detectCategory(model.model_identifier)
      return { ...acc, [cat]: [...(acc[cat] ?? []), model] }
    },
    { image: [], video: [], audio: [], processing: [], other: [] }
  )

  const categoryOrder: ReadonlyArray<Category> = ["image", "video", "audio", "processing", "other"]

  // ── Render ─────────────────────────────────────────────────────────

  if (loading && models.length === 0) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="p-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-2 mb-6">
        <Cpu className="h-5 w-5 text-primary-ink" />
        <h1 className="text-xl font-bold">Model Pricing</h1>
        <span className="text-xs text-muted-foreground ml-2">
          {models.length} models
        </span>
        {priceSheetHref && (
          <Link
            to={priceSheetHref}
            className="ml-auto text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 transition-colors"
          >
            <ArrowLeft className="h-3 w-3" />
            Price list
          </Link>
        )}
        <Link
          to="/admin/pricing"
          className={`${priceSheetHref ? "ml-4" : "ml-auto"} text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 transition-colors`}
        >
          <ArrowLeft className="h-3 w-3" />
          Pricing overview
        </Link>
      </div>

      {chargedPrices && <ChargedPricesNote />}

      {/* Summary Cards */}
      <SummaryCards models={models} />

      {/* Empty state */}
      {models.length === 0 && (
        <div className="border rounded-lg p-8 bg-card text-center">
          <Cpu className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
          <p className="text-muted-foreground">No model pricing configured.</p>
        </div>
      )}

      {/* Grouped tables */}
      {categoryOrder.map((cat) => {
        const group = groupedModels[cat]
        if (!group || group.length === 0) return null

        return (
          <div key={cat} className="mb-8">
            {/* Section header */}
            <h2 className={`text-sm font-semibold uppercase tracking-wider mb-3 ${CATEGORY_HEADER_COLORS[cat]}`}>
              {CATEGORY_LABELS[cat]}
              <span className="ml-2 text-muted-foreground font-normal normal-case">
                ({group.length})
              </span>
            </h2>

            {/* Table */}
            <div className="border rounded-lg bg-card overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-xs text-muted-foreground uppercase tracking-wider">
                    <th className="text-left py-2 px-4 font-medium">Model ID</th>
                    <th className="text-left py-2 px-4 font-medium">Credit Cost</th>
                    <th className="text-left py-2 px-4 font-medium">Enabled</th>
                    <th className="text-left py-2 px-4 font-medium">Tier Restriction</th>
                    <th className="text-left py-2 px-4 font-medium w-24">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {group.map((model) => (
                    <ModelRow
                      key={model.id}
                      model={model}
                      pending={pendingChanges[model.model_identifier]}
                      refusal={refusalShown(refusals[model.model_identifier], pendingChanges[model.model_identifier]?.creditCost)}
                      onFieldChange={handleFieldChange}
                      onSave={handleSave}
                      saving={savingId === model.model_identifier}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}
    </div>
  )
}
