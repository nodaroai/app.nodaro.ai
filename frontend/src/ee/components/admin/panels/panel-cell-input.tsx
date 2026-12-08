import { useId } from "react"
import { cn } from "@/lib/utils"
import type { PanelInputCell } from "@/ee/lib/admin-panels-types"
import { NumberControl, SelectControl, TextControl } from "./panel-controls"
import { listOf, str, type FieldValue } from "./panel-values"
import { MUTED_TEXT, NUMBER_WIDTH, TONE_TEXT, toneOf, widthOf } from "./panel-style"

export interface PanelInputCellProps {
  readonly cell: PanelInputCell
  /** The field's current value, as a fields block's field keeps it. */
  readonly value: FieldValue | undefined
  /** The header of the cell's column: the field's visible label ("" when the column has none). */
  readonly column: string
  /** The text of the row's first cell. */
  readonly rowName: string
  readonly onChange: (name: string, value: FieldValue) => void
}

/**
 * An input cell: its field drawn in the table row with no label of its own.
 * Its column's header is its visible label, so its accessible name starts with
 * that header (WCAG 2.5.3) and ends with the row ("Price: Model A"), so the
 * same field in every row says which; the field's `label` stands in only for a
 * column with no header. Its `sub` shows under it, in the cell's tone (else
 * muted), and its `subLines` under that, each on its own line, muted; they all
 * describe it. A change goes where a fields block's change goes.
 */
export function PanelInputCellContent({ cell, value, column, rowName, onChange }: PanelInputCellProps) {
  const subId = useId()
  const { field } = cell
  const label = str(column) ?? field.label
  const name = rowName !== "" ? `${label}: ${rowName}` : label
  const sub = str(cell.sub)
  const subLines = listOf(cell.subLines).filter((line): line is string => typeof line === "string" && line !== "")
  const describedBy = [sub ? subId : null, ...subLines.map((_, i) => `${subId}-${i}`)].filter(Boolean).join(" ") || undefined
  const control = { value, onChange, ariaLabel: name, describedBy }
  const tone = toneOf(cell.tone)
  const width = field.kind === "number" ? widthOf(field.width) : undefined
  return (
    <span data-tone={tone} className="flex flex-col gap-1">
      {field.kind === "select" ? (
        <SelectControl {...control} field={field} className="min-w-32 max-w-full" />
      ) : field.kind === "number" ? (
        <span className="flex items-center gap-1.5">
          <NumberControl {...control} field={field} className={cn(width ? NUMBER_WIDTH[width] : "w-24", "min-h-[50px]")} />
        </span>
      ) : (
        <TextControl {...control} field={field} className="w-48" />
      )}
      {sub && (
        <span id={subId} className={cn("text-sm", tone && tone !== "muted" ? TONE_TEXT[tone] : MUTED_TEXT)}>
          {sub}
        </span>
      )}
      {subLines.map((line, i) => (
        <span key={`${line}-${i}`} id={`${subId}-${i}`} className={cn("text-sm", MUTED_TEXT)}>
          {line}
        </span>
      ))}
    </span>
  )
}
