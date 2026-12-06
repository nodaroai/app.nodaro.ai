import { cn } from "@/lib/utils"
import type { PanelBlock, PanelCell, PanelRowButton, PanelRowOpen, PanelTableRow, PanelTextCell } from "@/ee/lib/admin-panels-types"
import type { PanelBlockContext } from "./panel-blocks"
import { PanelInputCellContent } from "./panel-cell-input"
import { isInputCell, listOf, rowNameOf, stableKeys, str } from "./panel-values"
import { CHIP, COLUMN_MIN_WIDTH, FOCUS_RING, MUTED_TEXT, SECTION_SURFACE, TONE_CHIP, TONE_ROW, TONE_TEXT, buttonLookOf, buttonToneOf, openStyleOf, toneOf, widthOf } from "./panel-style"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** A chip the answer gave (a text, and a tone the host knows or muted), or null. */
function chipOf(value: unknown): { readonly text: string; readonly tone: NonNullable<ReturnType<typeof toneOf>> } | null {
  return isRecord(value) && str(value.text) ? { text: value.text as string, tone: toneOf(value.tone) ?? "muted" } : null
}

/**
 * A text cell: its text (a chip of its tone where `chip`), words beside it on
 * its line (`aside`), then a line (`sub`) or a chip (`chipUnder`) under it.
 */
function TextCellContent({ cell }: { readonly cell: PanelTextCell }) {
  const tone = toneOf(cell.tone)
  const strong = cell.strong === true
  const text = str(cell.text) ?? ""
  const aside = isRecord(cell.aside) && str(cell.aside.text) ? { text: cell.aside.text as string, tone: toneOf(cell.aside.tone) } : null
  const under = chipOf(cell.chipUnder)
  return (
    <span data-tone={tone} className={cn("flex flex-col", !cell.chip && tone && TONE_TEXT[tone], strong && "font-semibold")}>
      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        {cell.chip === true && text !== "" ? <span className={cn(CHIP, TONE_CHIP[tone ?? "muted"])}>{text}</span> : <span>{text}</span>}
        {aside && (
          <span data-tone={aside.tone} className={cn("text-[13px] font-normal", aside.tone ? TONE_TEXT[aside.tone] : MUTED_TEXT)}>
            {aside.text}
          </span>
        )}
      </span>
      {str(cell.sub) && <span className={cn("text-sm font-normal leading-snug", MUTED_TEXT)}>{cell.sub}</span>}
      {under && <span className="h-1" aria-hidden="true" />}
      {under && <span className={cn(CHIP, "self-start font-normal", TONE_CHIP[under.tone])}>{under.text}</span>}
    </span>
  )
}

/**
 * One cell: a text, or an input cell's field (named by its column's header and
 * its row). A cell of a kind this host does not draw, or holding a field a
 * cell may not hold, shows its text, as an older host shows it.
 */
function CellContent({ cell, column, rowName, ctx }: { readonly cell: PanelCell; readonly column: string; readonly rowName: string; readonly ctx: PanelBlockContext }) {
  if (typeof cell === "string") return <>{cell}</>
  if (isInputCell(cell)) {
    return <PanelInputCellContent cell={cell} value={ctx.values[cell.field.name]} column={column} rowName={rowName} onChange={ctx.onField} />
  }
  return <TextCellContent cell={cell as PanelTextCell} />
}

function isCell(value: unknown): value is PanelCell {
  return typeof value === "string" || (typeof value === "object" && value !== null && typeof (value as { text?: unknown }).text === "string")
}

/** A cell the panel marks (`selected`): framed in blue on a light ground. */
const SELECTED_CELL = "bg-[#F5F8FF] shadow-[inset_0_0_0_2px_#1F4FB8] dark:bg-blue-950/40 dark:shadow-[inset_0_0_0_2px_#60A5FA]"
const isSelected = (cell: PanelCell): boolean => typeof cell === "object" && !isInputCell(cell) && (cell as PanelTextCell).selected === true

/** What a screen reader reads of a marked cell's frame, which the eye sees by its colour and border alone. */
function SelectedMark({ cell, ctx }: { readonly cell: PanelCell; readonly ctx: PanelBlockContext }) {
  return isSelected(cell) ? <span className="sr-only"> {ctx.chrome.selected}</span> : null
}

/**
 * A long table (`sticky`) scrolls inside a frame at most three quarters of the
 * window high, its header cells pinned to the frame's top on their own ground
 * (a row's colour does not paint behind a pinned cell). The frame scrolls a
 * control it brings into view below the pinned header (`scroll-pt`), so
 * Shift+Tab never leaves the focused control hidden under it. Any other table
 * grows with its rows and scrolls only sideways.
 */
const STICKY_FRAME = "max-h-[75vh] overflow-auto scroll-pt-12"
const STICKY_HEAD = "sticky top-0 z-10 bg-[#F7F8FA] dark:bg-zinc-950"

/** A column's least width (`columnWidths`, by its place): a table wider than its frame scrolls sideways rather than squeezing its cells. */
const minWidthOf = (widths: unknown, column: number): string | undefined => {
  const width = widthOf(listOf(widths)[column])
  return width ? COLUMN_MIN_WIDTH[width] : undefined
}

/** A cell's key in its row: an input cell by its field's name, any other by its place. */
const cellKeysOf = (cells: readonly PanelCell[]): string[] =>
  stableKeys(cells, (cell) => (isInputCell(cell) ? cell.field.name : undefined), (_cell, c) => String(c))

function OpenButton({ open, ctx }: { readonly open: PanelRowOpen; readonly ctx: PanelBlockContext }) {
  const style = openStyleOf(open.style)
  return (
    <button
      type="button"
      aria-disabled={ctx.busy || undefined}
      onClick={() => {
        if (!ctx.busy) ctx.onOpen(open)
      }}
      className={cn(
        "min-h-11 whitespace-nowrap text-[15px] font-medium",
        style ?? "rounded-lg px-3 text-[#1F4FB8] underline-offset-4 hover:underline dark:text-blue-300",
        FOCUS_RING,
      )}
    >
      {str(open.label) ?? open.view}
    </button>
  )
}

/** The text a cell reads as (a row's first cell names the row). */
function cellText(cell: PanelCell | undefined): string {
  if (cell === undefined) return ""
  return typeof cell === "string" ? cell : (str(cell.text) ?? "")
}

function rowButtonsOf(row: PanelTableRow): readonly PanelRowButton[] {
  return listOf(row.buttons).filter(
    (b): b is PanelRowButton => typeof b === "object" && b !== null && typeof (b as PanelRowButton).action === "string" && typeof (b as PanelRowButton).label === "string",
  )
}

/**
 * A button of one table row: pressed, it sends its action as a buttons block's
 * button does, with its own state merged in. Its accessible name is its label
 * and the row it is in, so a "Remove" in every row says which.
 */
function RowButton({ button, rowName, ctx }: { readonly button: PanelRowButton; readonly rowName: string; readonly ctx: PanelBlockContext }) {
  const statusTone = toneOf(button.status?.tone)
  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <button
        type="button"
        aria-disabled={ctx.busy || undefined}
        aria-label={rowName !== "" ? `${button.label}: ${rowName}` : undefined}
        onClick={() => {
          if (!ctx.busy) ctx.onRowButton(button)
        }}
        data-tone={buttonToneOf(button)}
        className={cn("min-h-11 whitespace-nowrap rounded-[10px] text-[15px] aria-disabled:cursor-wait aria-disabled:opacity-70", buttonLookOf(button), FOCUS_RING)}
      >
        {button.label}
      </button>
      {str(button.status?.text) && (
        <span data-tone={statusTone} className={cn("text-[13px]", statusTone ? TONE_TEXT[statusTone] : MUTED_TEXT)}>
          {button.status?.text}
        </span>
      )}
    </span>
  )
}

/** A table: its caption (shown, or read by a screen reader alone where `captionHidden`), its header row, and its rows with their opens and buttons. */
export function TableBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "table" }>; readonly ctx: PanelBlockContext }) {
  const columns = listOf(block.columns).filter((c): c is string => typeof c === "string")
  const rows = listOf(block.rows).filter((r): r is PanelTableRow => typeof r === "object" && r !== null && Array.isArray((r as PanelTableRow).cells))
  // A row is kept by its name (its key, first input or first text), never by its place: a sorted answer
  // keeps a focused control in its own row.
  const rowKeys = stableKeys(rows, rowNameOf, (_row, r) => String(r))
  const opens = rows.some((row) => (row.open && typeof row.open.view === "string") || rowButtonsOf(row).length > 0)
  const sticky = block.sticky === true
  const head = cn("px-4 py-2.5", sticky && STICKY_HEAD)
  const caption = str(block.caption)
  // `frame: "none"`: no frame of its own, its header strip and rows straight on the card around it.
  const bare = block.frame === "none"
  return (
    // A table wider (or, when sticky, taller) than its frame scrolls inside it, which a keyboard can reach (WCAG 2.1.1).
    <div
      role="region"
      aria-label={caption ?? columns.join(", ")}
      tabIndex={0}
      data-sticky={sticky || undefined}
      data-frame={bare ? "none" : undefined}
      className={cn(bare ? "rounded-sm" : SECTION_SURFACE, sticky ? STICKY_FRAME : "overflow-x-auto", FOCUS_RING)}
    >
      <table className="w-full border-collapse text-[15px] leading-snug">
        {caption && <caption className={block.captionHidden === true ? "sr-only" : cn("px-4 py-2.5 text-start text-sm leading-relaxed", MUTED_TEXT)}>{caption}</caption>}
        <thead>
          <tr className={cn("bg-[#F7F8FA] text-[13px] dark:bg-zinc-950", MUTED_TEXT)}>
            {columns.map((column, i) => (
              <th key={`${column}-${i}`} scope="col" className={cn(head, "text-start font-medium", minWidthOf(block.columnWidths, i))}>
                {column}
              </th>
            ))}
            {opens && (
              <th scope="col" className={head}>
                <span className="sr-only">{ctx.chrome.rowAction}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => {
            const tone = toneOf(row.tone)
            const cells = row.cells.filter(isCell)
            const cellKeys = cellKeysOf(cells)
            const rowName = cellText(cells[0])
            return (
              <tr key={rowKeys[r]} data-tone={tone} className={cn("border-t border-[#EEF0F3] dark:border-zinc-800", tone && TONE_ROW[tone])}>
                {cells.map((cell, c) =>
                  c === 0 ? (
                    <th key={cellKeys[c]} scope="row" data-selected={isSelected(cell) || undefined} className={cn("px-4 py-3 text-start align-top font-medium", isSelected(cell) && SELECTED_CELL)}>
                      <CellContent cell={cell} column={columns[c] ?? ""} rowName={rowName} ctx={ctx} />
                      <SelectedMark cell={cell} ctx={ctx} />
                    </th>
                  ) : (
                    <td key={cellKeys[c]} data-selected={isSelected(cell) || undefined} className={cn("px-4 py-3 align-top", isSelected(cell) && SELECTED_CELL)}>
                      <CellContent cell={cell} column={columns[c] ?? ""} rowName={rowName} ctx={ctx} />
                      <SelectedMark cell={cell} ctx={ctx} />
                    </td>
                  ),
                )}
                {opens && (
                  <td className="px-4 py-2 text-end align-middle">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {row.open && typeof row.open.view === "string" && <OpenButton open={row.open} ctx={ctx} />}
                      {rowButtonsOf(row).map((button, b) => (
                        <RowButton key={`${button.action}-${b}`} button={button} rowName={rowName} ctx={ctx} />
                      ))}
                    </div>
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
