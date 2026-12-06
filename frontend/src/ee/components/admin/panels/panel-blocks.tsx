import { useId, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import type { PanelBlock, PanelButton, PanelCard, PanelCell, PanelField, PanelLink, PanelRowButton, PanelRowOpen, PanelTableRow } from "@/ee/lib/admin-panels-types"
import { PanelInputCellContent } from "./panel-cell-input"
import { PanelFieldInput } from "./panel-fields"
import { PanelLinkText, splitAtLink } from "./panel-link"
import { isInputCell, listOf, rowNameOf, stableKeys, str, type FieldValue, type FieldValues, type PanelFileValue } from "./panel-values"
import { FOCUS_RING, MUTED_TEXT, SECTION_SURFACE, TONE_ROW, TONE_SURFACE, TONE_TEXT, toneOf, type PanelChrome } from "./panel-style"

/** What the blocks of a view report back to the page, and what they need to draw. */
export interface PanelBlockContext {
  readonly values: FieldValues
  readonly dir: "rtl" | "ltr"
  readonly chrome: PanelChrome
  /** A request is in flight: buttons and row opens wait for it (a double press is one press). */
  readonly busy: boolean
  readonly onField: (name: string, value: FieldValue) => void
  readonly onFile: (name: string, file: PanelFileValue | null) => void
  readonly onAction: (action: string) => void
  readonly onOpen: (open: PanelRowOpen) => void
  readonly onRowButton: (button: PanelRowButton) => void
}

function Heading({ id, depth, children }: { readonly id: string; readonly depth: number; readonly children: ReactNode }) {
  if (depth === 0) return <h2 id={id} className="text-[19px] font-medium">{children}</h2>
  if (depth === 1) return <h3 id={id} className="text-[17px] font-medium">{children}</h3>
  return <h4 id={id} className="text-base font-medium">{children}</h4>
}

function SectionBlock({ block, depth, ctx }: { readonly block: Extract<PanelBlock, { kind: "section" }>; readonly depth: number; readonly ctx: PanelBlockContext }) {
  const id = useId()
  const title = str(block.title)
  const text = str(block.text)
  return (
    <section aria-labelledby={title ? id : undefined} className={cn(SECTION_SURFACE, "flex min-w-0 flex-col gap-4 p-4 md:p-6")}>
      {(title || text) && (
        <div className="flex flex-col gap-1">
          {title && <Heading id={id} depth={depth}>{title}</Heading>}
          {text && <p className={cn("whitespace-pre-line text-[15px] leading-relaxed", MUTED_TEXT)}>{text}</p>}
        </div>
      )}
      <PanelBlocks blocks={block.blocks} depth={depth + 1} ctx={ctx} />
    </section>
  )
}

function BoxBlock({ block, depth, ctx }: { readonly block: Extract<PanelBlock, { kind: "box" }>; readonly depth: number; readonly ctx: PanelBlockContext }) {
  const tone = toneOf(block.tone)
  const selected = block.selected === true
  return (
    <div
      data-tone={tone}
      data-selected={selected || undefined}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-[10px] px-4 py-3.5",
        selected
          ? "border-2 border-[#1F4FB8] bg-[#F5F8FF] dark:border-blue-400 dark:bg-blue-950/40"
          : tone
            ? TONE_SURFACE[tone]
            : "border border-[#E3E6EB] dark:border-zinc-800",
      )}
    >
      <PanelBlocks blocks={block.blocks} depth={depth} ctx={ctx} />
    </div>
  )
}

const isLink = (value: unknown): value is PanelLink =>
  typeof value === "object" && value !== null && typeof (value as PanelLink).href === "string" && typeof (value as PanelLink).label === "string"

function TextBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "text" }>; readonly ctx: PanelBlockContext }) {
  const tone = toneOf(block.tone)
  const text = str(block.text) ?? ""
  const link = isLink(block.link) ? block.link : null
  const { before, after, marked } = splitAtLink(text)
  return (
    <p data-tone={tone} className={cn("whitespace-pre-line text-[15px] leading-relaxed", tone && TONE_TEXT[tone], block.strong === true && "font-semibold")}>
      {link ? (
        <>
          {before}
          {!marked && before !== "" && " "}
          <PanelLinkText link={link} newTab={ctx.chrome.newTab} />
          {after}
        </>
      ) : (
        text
      )}
    </p>
  )
}

function CardsBlock({ block }: { readonly block: Extract<PanelBlock, { kind: "cards" }> }) {
  const cards = listOf(block.cards).filter((c): c is PanelCard => typeof c === "object" && c !== null && typeof (c as PanelCard).label === "string")
  return (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
      {cards.map((card, i) => {
        const tone = toneOf(card.tone)
        return (
          <div key={`${card.label}-${i}`} data-tone={tone} className={cn("flex min-w-0 flex-col gap-1 rounded-[10px] px-3.5 py-3", TONE_SURFACE[tone ?? "muted"])}>
            <span className={cn("text-sm", MUTED_TEXT)}>{card.label}</span>
            <span className={cn("break-words text-2xl font-bold", tone && tone !== "muted" && TONE_TEXT[tone])}>{str(card.value) ?? ""}</span>
            {str(card.note) && <span className={cn("text-[13px] leading-normal", MUTED_TEXT)}>{card.note}</span>}
          </div>
        )
      })}
    </div>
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
  const tone = toneOf(cell.tone)
  const strong = "strong" in cell && cell.strong === true
  return (
    <span data-tone={tone} className={cn("flex flex-col gap-0.5", tone && TONE_TEXT[tone], strong && "font-semibold")}>
      <span>{str(cell.text) ?? ""}</span>
      {str(cell.sub) && <span className={cn("text-sm font-normal", MUTED_TEXT)}>{cell.sub}</span>}
    </span>
  )
}

function isCell(value: unknown): value is PanelCell {
  return typeof value === "string" || (typeof value === "object" && value !== null && typeof (value as { text?: unknown }).text === "string")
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

/** A cell's key in its row: an input cell by its field's name, any other by its place. */
const cellKeysOf = (cells: readonly PanelCell[]): string[] =>
  stableKeys(cells, (cell) => (isInputCell(cell) ? cell.field.name : undefined), (_cell, c) => String(c))

function TableBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "table" }>; readonly ctx: PanelBlockContext }) {
  const columns = listOf(block.columns).filter((c): c is string => typeof c === "string")
  const rows = listOf(block.rows).filter((r): r is PanelTableRow => typeof r === "object" && r !== null && Array.isArray((r as PanelTableRow).cells))
  // A row is kept by its name (its key, first input or first text), never by its place: a sorted answer
  // keeps a focused control in its own row.
  const rowKeys = stableKeys(rows, rowNameOf, (_row, r) => String(r))
  const opens = rows.some((row) => (row.open && typeof row.open.view === "string") || rowButtonsOf(row).length > 0)
  const sticky = block.sticky === true
  const head = cn("px-4 py-2.5", sticky && STICKY_HEAD)
  return (
    // A table wider (or, when sticky, taller) than its frame scrolls inside it, which a keyboard can reach (WCAG 2.1.1).
    <div
      role="region"
      aria-label={str(block.caption) ?? columns.join(", ")}
      tabIndex={0}
      data-sticky={sticky || undefined}
      className={cn(SECTION_SURFACE, sticky ? STICKY_FRAME : "overflow-x-auto", FOCUS_RING)}
    >
      <table className="w-full border-collapse text-[15px]">
        {str(block.caption) && <caption className={cn("px-4 py-2.5 text-start text-sm leading-relaxed", MUTED_TEXT)}>{block.caption}</caption>}
        <thead>
          <tr className={cn("bg-[#F7F8FA] text-[13px] dark:bg-zinc-950", MUTED_TEXT)}>
            {columns.map((column, i) => (
              <th key={`${column}-${i}`} scope="col" className={cn(head, "text-start font-medium")}>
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
                    <th key={cellKeys[c]} scope="row" className="px-4 py-3 text-start align-top font-medium">
                      <CellContent cell={cell} column={columns[c] ?? ""} rowName={rowName} ctx={ctx} />
                    </th>
                  ) : (
                    <td key={cellKeys[c]} className="px-4 py-3 align-top">
                      <CellContent cell={cell} column={columns[c] ?? ""} rowName={rowName} ctx={ctx} />
                    </td>
                  ),
                )}
                {opens && (
                  <td className="px-4 py-1.5 text-end align-middle">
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

function OpenButton({ open, ctx }: { readonly open: PanelRowOpen; readonly ctx: PanelBlockContext }) {
  return (
    <button
      type="button"
      aria-disabled={ctx.busy || undefined}
      onClick={() => {
        if (!ctx.busy) ctx.onOpen(open)
      }}
      className={cn("min-h-11 rounded-lg px-3 text-[15px] font-medium text-[#1F4FB8] underline-offset-4 hover:underline dark:text-blue-300", FOCUS_RING)}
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
  const style = button.style && button.style in BUTTON_STYLE ? button.style : "secondary"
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
        className={cn("min-h-11 whitespace-nowrap rounded-[10px] text-[15px] aria-disabled:cursor-wait aria-disabled:opacity-70", BUTTON_STYLE[style], FOCUS_RING)}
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

function FieldsBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "fields" }>; readonly ctx: PanelBlockContext }) {
  const fields = listOf(block.fields).filter(
    (f): f is PanelField => typeof f === "object" && f !== null && typeof (f as PanelField).name === "string" && typeof (f as PanelField).label === "string",
  )
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      {fields.map((field, i) => (
        <PanelFieldInput key={`${field.name}-${i}`} field={field} value={ctx.values[field.name]} onChange={ctx.onField} onFile={ctx.onFile} dir={ctx.dir} chrome={ctx.chrome} />
      ))}
    </div>
  )
}

const BUTTON_STYLE: Readonly<Record<NonNullable<PanelButton["style"]>, string>> = {
  primary: "border border-transparent bg-[#1F4FB8] px-6 font-medium text-white hover:bg-[#163C8C] dark:bg-blue-600 dark:hover:bg-blue-500",
  secondary: "border border-[#1F4FB8] bg-white px-4 text-[#1F4FB8] hover:bg-[#F5F8FF] dark:border-blue-400 dark:bg-transparent dark:text-blue-300",
  dashed: "border border-dashed border-[#8A909C] bg-white px-4 text-[#16181D] hover:bg-[#F7F8FA] dark:bg-transparent dark:text-zinc-100",
}

function ButtonsBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "buttons" }>; readonly ctx: PanelBlockContext }) {
  const buttons = listOf(block.buttons).filter(
    (b): b is PanelButton => typeof b === "object" && b !== null && typeof (b as PanelButton).action === "string" && typeof (b as PanelButton).label === "string",
  )
  return (
    <div className="flex flex-wrap items-center gap-3">
      {buttons.map((button, i) => {
        const style = button.style && button.style in BUTTON_STYLE ? button.style : "secondary"
        const statusTone = toneOf(button.status?.tone)
        return (
          <span key={`${button.action}-${i}`} className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              aria-disabled={ctx.busy || undefined}
              onClick={() => {
                if (!ctx.busy) ctx.onAction(button.action)
              }}
              className={cn("min-h-11 rounded-[10px] text-base aria-disabled:cursor-wait aria-disabled:opacity-70", BUTTON_STYLE[style], FOCUS_RING)}
            >
              {button.label}
            </button>
            {str(button.status?.text) && (
              <span data-tone={statusTone} className={cn("text-sm", statusTone ? TONE_TEXT[statusTone] : MUTED_TEXT)}>
                {button.status?.text}
              </span>
            )}
          </span>
        )
      })}
    </div>
  )
}

function Block({ block, depth, ctx }: { readonly block: PanelBlock; readonly depth: number; readonly ctx: PanelBlockContext }) {
  switch (block.kind) {
    case "section":
      return <SectionBlock block={block} depth={depth} ctx={ctx} />
    case "box":
      return <BoxBlock block={block} depth={depth} ctx={ctx} />
    case "text":
      return <TextBlock block={block} ctx={ctx} />
    case "cards":
      return <CardsBlock block={block} />
    case "table":
      return <TableBlock block={block} ctx={ctx} />
    case "fields":
      return <FieldsBlock block={block} ctx={ctx} />
    case "buttons":
      return <ButtonsBlock block={block} ctx={ctx} />
    default:
      // A kind this host does not know (a newer plugin): skipped, never a crash.
      return null
  }
}

/** The blocks of a view, in order. `depth` is the nesting of sections (it picks the heading level). */
export function PanelBlocks({ blocks, depth = 0, ctx }: { readonly blocks: unknown; readonly depth?: number; readonly ctx: PanelBlockContext }) {
  const list = listOf(blocks).filter((b): b is PanelBlock => typeof b === "object" && b !== null && typeof (b as { kind?: unknown }).kind === "string")
  if (list.length === 0) return null
  // A block is kept by its `id` where it has one (it keeps its place when blocks around it come and go), else by its kind and place.
  const keys = stableKeys(list, (block) => str(block.id), (block, i) => `${block.kind}-${i}`)
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {list.map((block, i) => (
        <Block key={keys[i]} block={block} depth={depth} ctx={ctx} />
      ))}
    </div>
  )
}
