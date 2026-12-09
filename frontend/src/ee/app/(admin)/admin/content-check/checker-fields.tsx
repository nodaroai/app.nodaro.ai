/**
 * Admin → Content Check: the installed checker's own settings, drawn from
 * what it declares (`settingFields`): each one's label, help, kind and range
 * come from the server at run time, and nothing about any of them is written
 * here. A number is edited as text (so a half-typed value is not snapped), and
 * a value its field does not take is said under it.
 */
import { useId } from "react"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import type { ContentCheckSettingField } from "@/ee/lib/content-check-api"

/** A field's shown value: a number as the text in its box, the rest as they are. */
export type CheckerFieldValue = string | boolean

const LABEL = "text-sm font-medium"
const HELP = "text-xs text-muted-foreground"
const SELECT =
  "flex h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"

function rangeText(field: Extract<ContentCheckSettingField, { kind: "number" }>): string | null {
  const whole = field.integer ? "a whole number" : "a number"
  if (field.min !== undefined && field.max !== undefined) return `${whole} from ${field.min} to ${field.max}`
  if (field.min !== undefined) return `${whole} of ${field.min} or more`
  if (field.max !== undefined) return `${whole} of ${field.max} or less`
  return null
}

function CheckerField({
  field,
  value,
  error,
  disabled,
  onChange,
}: {
  field: ContentCheckSettingField
  value: CheckerFieldValue
  error: string | undefined
  disabled: boolean
  onChange(value: CheckerFieldValue): void
}) {
  const id = useId()
  const helpId = `${id}-help`
  const errorId = `${id}-error`
  const describedBy = [field.help ? helpId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined
  const help = field.help ? <p id={helpId} className={HELP}>{field.help}</p> : null
  const problem = error ? <p id={errorId} role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p> : null

  if (field.kind === "boolean") {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-3">
          <Switch id={id} checked={value === true} onCheckedChange={(next) => onChange(next)} disabled={disabled} aria-describedby={describedBy} />
          <label htmlFor={id} className={LABEL}>{field.label}</label>
        </div>
        {help}
        {problem}
      </div>
    )
  }

  if (field.kind === "select") {
    const known = field.options.some((o) => o.value === value)
    return (
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className={LABEL}>{field.label}</label>
        <select id={id} className={SELECT} value={String(value)} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)}>
          {!known && <option value={String(value)}>{String(value)}</option>}
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        {help}
        {problem}
      </div>
    )
  }

  const range = rangeText(field)
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{field.label}</label>
      <Input
        id={id}
        type="number"
        inputMode={field.integer ? "numeric" : "decimal"}
        className="h-10 sm:w-40"
        value={String(value)}
        min={field.min}
        max={field.max}
        step={field.integer ? 1 : "any"}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
      />
      {range && <p className={HELP}>Takes {range}.</p>}
      {help}
      {problem}
    </div>
  )
}

export function CheckerFields({
  fields,
  values,
  errors,
  disabled,
  onChange,
}: {
  fields: readonly ContentCheckSettingField[]
  values: Readonly<Record<string, CheckerFieldValue>>
  errors: Readonly<Record<string, string>>
  disabled: boolean
  onChange(key: string, value: CheckerFieldValue): void
}) {
  if (fields.length === 0) return null
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map((field) => (
        <CheckerField
          key={field.key}
          field={field}
          value={values[field.key] ?? ""}
          error={errors[field.key]}
          disabled={disabled}
          onChange={(value) => onChange(field.key, value)}
        />
      ))}
    </div>
  )
}
