import { useId } from "react"
import { cn } from "@/lib/utils"
import type { PanelBlock, PanelButton, PanelCard, PanelField, PanelLink, PanelRowButton, PanelRowOpen } from "@/ee/lib/admin-panels-types"
import { PanelActionButton } from "./panel-action-button"
import { PanelFieldInput, wideField } from "./panel-fields"
import { PanelHeading as Heading } from "./panel-heading"
import { DetailCardsBlock, HeadingBlock, JumpsBlock } from "./panel-layout-blocks"
import { SentenceBlock } from "./panel-line"
import { PanelLinkText, splitAtLink } from "./panel-link"
import { TableBlock } from "./panel-table"
import { listOf, stableKeys, str, type FieldValue, type FieldValues, type PanelFileValue } from "./panel-values"
import { FOCUS_RING, MUTED_TEXT, SECTION_SURFACE, TONE_STRIPE, TONE_SURFACE, TONE_TEXT, toneOf, type PanelChrome } from "./panel-style"

/** Where a `jumps` link goes: the element id each jumped-to block is drawn under. */
export interface PanelAnchors {
  /** The element id `block` is drawn under, when a link of the view jumps to it (the first block with its id). */
  readonly ofBlock: (block: object) => string | undefined
  /** The element id of the block a link names by its `to`; undefined when the view has none. */
  readonly ofTarget: (to: string) => string | undefined
}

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
  /** Where the view's `jumps` links go (none: every link shows its label alone). */
  readonly anchors?: PanelAnchors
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

/** A box's `frame`: a grey ground with no border (a line and its note together), or a white bordered card. */
const BOX_FRAME: Readonly<Record<"grey" | "card", string>> = {
  grey: "bg-[#F4F5F7] dark:bg-zinc-800/60",
  card: "border border-[#DDE1E7] bg-white dark:border-zinc-800 dark:bg-zinc-900",
}

function BoxBlock({ block, depth, ctx }: { readonly block: Extract<PanelBlock, { kind: "box" }>; readonly depth: number; readonly ctx: PanelBlockContext }) {
  const tone = toneOf(block.tone)
  const selected = block.selected === true
  const frame = block.frame === "grey" || block.frame === "card" ? block.frame : undefined
  // An alert: a toned box with a stripe along its start side (a stripe with no tone is no frame).
  const stripe = block.frame === "stripe" && tone !== undefined && !selected
  return (
    <div
      data-tone={tone}
      data-selected={selected || undefined}
      data-frame={stripe ? "stripe" : frame}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-[10px] px-4 py-3.5",
        stripe && "gap-2 py-3",
        selected
          ? "border-2 border-[#1F4FB8] bg-[#F5F8FF] dark:border-blue-400 dark:bg-blue-950/40"
          : tone
            ? (stripe ? TONE_STRIPE : TONE_SURFACE)[tone]
            : frame
              ? BOX_FRAME[frame]
              : "border border-[#E3E6EB] dark:border-zinc-800",
      )}
    >
      <PanelBlocks blocks={block.blocks} depth={depth} ctx={ctx} />
    </div>
  )
}

/**
 * Groups of blocks side by side, as many as fit at about 220px each, one under
 * another on a narrow screen; each column its blocks one under another.
 */
function ColumnsBlock({ block, depth, ctx }: { readonly block: Extract<PanelBlock, { kind: "columns" }>; readonly depth: number; readonly ctx: PanelBlockContext }) {
  const columns = listOf(block.columns).filter((column) => listOf(column).length > 0)
  if (columns.length === 0) return null
  return (
    <div data-columns="" className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))]">
      {columns.map((column, i) => (
        <div key={i} className="flex min-w-0 flex-col">
          <PanelBlocks blocks={column} depth={depth} ctx={ctx} />
        </div>
      ))}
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

function FieldsBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "fields" }>; readonly ctx: PanelBlockContext }) {
  const fields = listOf(block.fields).filter(
    (f): f is PanelField => typeof f === "object" && f !== null && typeof (f as PanelField).name === "string" && typeof (f as PanelField).label === "string",
  )
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      {fields.map((field, i) => (
        // A wide field takes most of its line; any other keeps its own width.
        <div key={`${field.name}-${i}`} className={cn("min-w-0", wideField(field) ? "flex-[1_1_220px]" : field.kind === "radio" || (field.kind === "checkbox" && field.boxed === true) ? "w-full" : "")}>
          <PanelFieldInput field={field} value={ctx.values[field.name]} onChange={ctx.onField} onFile={ctx.onFile} dir={ctx.dir} chrome={ctx.chrome} />
        </div>
      ))}
    </div>
  )
}

const isButton = (b: unknown): b is PanelButton => typeof b === "object" && b !== null && typeof (b as PanelButton).action === "string" && typeof (b as PanelButton).label === "string"

function ButtonsBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "buttons" }>; readonly ctx: PanelBlockContext }) {
  const buttons = listOf(block.buttons).filter(isButton)
  return (
    <div className="flex flex-wrap items-center gap-3">
      {buttons.map((button, i) => {
        const statusTone = toneOf(button.status?.tone)
        return (
          <span key={`${button.action}-${i}`} className="flex flex-wrap items-center gap-3">
            <PanelActionButton button={button} busy={ctx.busy} onAction={ctx.onAction} />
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
    case "detail-cards":
      return <DetailCardsBlock block={block} depth={depth} selectedText={ctx.chrome.selected} />
    case "sentence":
      return <SentenceBlock block={block} ctx={ctx} />
    case "jumps":
      return <JumpsBlock block={block} ctx={ctx} />
    case "heading":
      return <HeadingBlock block={block} depth={depth} />
    case "columns":
      return <ColumnsBlock block={block} depth={depth} ctx={ctx} />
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
      {list.map((block, i) => {
        // A block a `jumps` link goes to is drawn under the link's element id, and takes the focus the link moves to
        // it; one that draws nothing leaves no empty place to take it (`empty:hidden`).
        const anchor = ctx.anchors?.ofBlock(block)
        return anchor ? (
          <div key={keys[i]} id={anchor} tabIndex={-1} data-jump-target="" className={cn("min-w-0 scroll-mt-4 rounded-xl empty:hidden", FOCUS_RING)}>
            <Block block={block} depth={depth} ctx={ctx} />
          </div>
        ) : (
          <Block key={keys[i]} block={block} depth={depth} ctx={ctx} />
        )
      })}
    </div>
  )
}
