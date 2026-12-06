import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { PanelField, PanelOption } from "@/ee/lib/admin-panels-types"
import { listOf, str, textOf, type FieldValue } from "./panel-values"
import { CONTROL, FOCUS_RING, LABEL_TEXT } from "./panel-style"

/**
 * The controls a panel field is typed into, drawn the same in a fields block
 * (beside its own `<label>`, by `id`) and in a table row (named by
 * `ariaLabel`, its column's header being its visible label). A change goes to
 * `onChange` under the field's name; the caller sizes the control.
 */
export interface ControlProps<F extends PanelField> {
  readonly field: F
  readonly value: FieldValue | undefined
  readonly onChange: (name: string, value: FieldValue) => void
  readonly id?: string
  readonly ariaLabel?: string
  readonly describedBy?: string
  /** The control's width. */
  readonly className?: string
}

/** A select's or a radio's options the host can show (a value and a label each). */
export function optionsOf(field: { readonly options?: unknown }): readonly PanelOption[] {
  return listOf(field.options).filter(
    (o): o is PanelOption => typeof o === "object" && o !== null && typeof (o as PanelOption).value === "string" && typeof (o as PanelOption).label === "string",
  )
}

export function SelectControl({ field, value, onChange, id, ariaLabel, describedBy, className }: ControlProps<Extract<PanelField, { kind: "select" }>>) {
  return (
    <select
      id={id}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      className={cn(CONTROL, FOCUS_RING, className)}
      value={textOf(value)}
      onChange={(e) => onChange(field.name, e.target.value)}
    >
      {optionsOf(field).map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

/** A number box and its suffix. Its value is kept as typed ("1." can be typed); an empty box sends null. */
export function NumberControl({ field, value, onChange, id, ariaLabel, describedBy, className }: ControlProps<Extract<PanelField, { kind: "number" }>>) {
  return (
    <>
      <Input
        id={id}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        type="number"
        inputMode="decimal"
        className={cn(CONTROL, FOCUS_RING, "h-auto md:text-[15px]", className)}
        value={textOf(value)}
        min={typeof field.min === "number" ? field.min : undefined}
        step={typeof field.step === "number" ? field.step : "any"}
        placeholder={str(field.placeholder)}
        onChange={(e) => onChange(field.name, e.target.value)}
      />
      {str(field.suffix) && <span className={LABEL_TEXT}>{field.suffix}</span>}
    </>
  )
}

export function TextControl({ field, value, onChange, id, ariaLabel, describedBy, className }: ControlProps<Extract<PanelField, { kind: "text" }>>) {
  return (
    <Input
      id={id}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      type="text"
      dir="auto"
      className={cn(CONTROL, FOCUS_RING, "h-auto md:text-[15px]", className)}
      value={textOf(value)}
      placeholder={str(field.placeholder)}
      onChange={(e) => onChange(field.name, e.target.value)}
    />
  )
}
