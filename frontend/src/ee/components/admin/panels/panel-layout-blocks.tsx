import { Fragment, useId, type MouseEvent } from "react"
import { cn } from "@/lib/utils"
import type { PanelBlock, PanelDetailCard, PanelJump, PanelTone } from "@/ee/lib/admin-panels-types"
import type { PanelBlockContext } from "./panel-blocks"
import { PanelHeading } from "./panel-heading"
import { listOf, str } from "./panel-values"
import { CHIP, FOCUS_RING, MUTED_TEXT, SECTION_SURFACE, TONE_CHIP, TONE_TEXT, toneOf } from "./panel-style"

/**
 * The layouts the panels' approved designs draw beyond the first kinds: cards
 * side by side (`detail-cards`), links that bring a block of the view into
 * sight (`jumps`), and a large heading inside the screen (`heading`). A line
 * (`sentence`) is drawn in panel-line.tsx.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

type DetailItem = PanelDetailCard["items"][number]

const isDetailItem = (value: unknown): value is DetailItem => isRecord(value) && typeof value.label === "string" && typeof value.value === "string"

const isDetailCard = (value: unknown): value is PanelDetailCard => isRecord(value) && typeof value.title === "string"

/**
 * One card: its title as a heading (none where it is empty), its toned status
 * beside it, and its items as a list of terms and values, a value bold where
 * `strong`. Framed thick in blue where `selected`, which a screen reader
 * hears as `selectedText` (and `aria-current`), not by the frame's colour.
 */
function DetailCard({ card, depth, selectedText, compact }: { readonly card: PanelDetailCard; readonly depth: number; readonly selectedText: string; readonly compact: boolean }) {
  const id = useId()
  const title = str(card.title)
  const status = isRecord(card.status) && str(card.status.text) ? card.status : null
  const tone: PanelTone = toneOf(status?.tone) ?? "muted"
  const items = listOf(card.items).filter(isDetailItem)
  const selected = card.selected === true
  const Frame = title ? "section" : "div"
  return (
    <Frame
      aria-labelledby={title ? id : undefined}
      aria-current={selected ? "true" : undefined}
      data-selected={selected || undefined}
      className={cn(
        compact ? "flex min-w-0 flex-col gap-1 px-3.5 py-3" : "flex min-w-0 flex-col gap-3.5 px-6 py-5",
        selected ? "rounded-xl border-2 border-[#1F4FB8] bg-[#F5F8FF] dark:border-blue-400 dark:bg-blue-950/40" : SECTION_SURFACE,
      )}
    >
      {selected && <span className="sr-only">{selectedText}</span>}
      {(title || status) && (
        <div className={cn("flex flex-wrap items-center justify-between", compact ? "gap-2" : "gap-3")}>
          {title && (
            <PanelHeading id={id} depth={depth} className={compact ? "text-base font-medium" : "text-xl"}>
              {title}
            </PanelHeading>
          )}
          {status && (
            // A compact card's status is small toned words; any other's a chip.
            <span data-tone={tone} className={compact ? cn("text-xs", TONE_TEXT[tone]) : cn(CHIP, TONE_CHIP[tone])}>
              {status.text}
            </span>
          )}
        </div>
      )}
      {items.length > 0 && (
        <dl className={cn("m-0 grid grid-cols-[minmax(0,1fr)_auto] text-[15px]", compact ? "gap-x-3 gap-y-1.5" : "gap-x-4 gap-y-2.5")}>
          {items.map((item, i) => {
            const itemTone = toneOf(item.tone)
            return (
              <Fragment key={`${item.label}-${i}`}>
                <dt className={MUTED_TEXT}>{item.label}</dt>
                <dd data-tone={itemTone} className={cn("m-0 break-words", itemTone && itemTone !== "muted" && TONE_TEXT[itemTone], item.strong === true && "font-bold")}>
                  {item.value}
                </dd>
              </Fragment>
            )
          })}
        </dl>
      )}
    </Frame>
  )
}

/** Cards side by side, as many as fit at about 300px each; one under another on a narrow screen. */
export function DetailCardsBlock({ block, depth, selectedText }: { readonly block: Extract<PanelBlock, { kind: "detail-cards" }>; readonly depth: number; readonly selectedText: string }) {
  const cards = listOf(block.cards).filter(isDetailCard)
  if (cards.length === 0) return null
  const compact = block.compact === true
  return (
    <div className={cn("grid [grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))]", compact ? "gap-3" : "gap-4")}>
      {cards.map((card, i) => (
        <DetailCard key={`${card.title}-${i}`} card={card} depth={depth} selectedText={selectedText} compact={compact} />
      ))}
    </div>
  )
}

/**
 * A large heading inside the screen (the item opened below a list), at the
 * level of the blocks beside it but drawn larger than their headings, as large
 * as the page's title.
 */
export function HeadingBlock({ block, depth }: { readonly block: Extract<PanelBlock, { kind: "heading" }>; readonly depth: number }) {
  const id = useId()
  const text = str(block.text)
  if (!text) return null
  return (
    <PanelHeading id={id} depth={depth} size="screen" className="mt-2">
      {text}
    </PanelHeading>
  )
}

const isJump = (value: unknown): value is PanelJump => isRecord(value) && typeof value.to === "string" && value.to !== "" && typeof value.label === "string"

/** Brings the element into sight (smoothly, unless motion is reduced) and moves the focus to it; false when there is none. */
function jumpToElement(elementId: string): boolean {
  const target = document.getElementById(elementId)
  if (!target) return false
  const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" })
  target.focus({ preventScroll: true })
  return true
}

const PILL = "inline-flex min-h-11 items-center rounded-full border border-[#C9CED6] bg-white px-3 text-sm text-[#16181D] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"

/**
 * Links to blocks of the view, after its label: each brings the block whose
 * `id` it names into sight and moves the focus to it (a keyboard and a screen
 * reader then go on from there). A link naming no block of the view shows its
 * label alone.
 */
export function JumpsBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "jumps" }>; readonly ctx: PanelBlockContext }) {
  const labelId = useId()
  const label = str(block.label)
  const links = listOf(block.links).filter(isJump)
  if (links.length === 0) return null
  const jump = (elementId: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (jumpToElement(elementId)) e.preventDefault()
  }
  return (
    <nav aria-labelledby={label ? labelId : undefined} aria-label={label ? undefined : ctx.chrome.jumpTo} className="flex flex-wrap items-center gap-2">
      {label && (
        <span id={labelId} className={cn("text-sm", MUTED_TEXT)}>
          {label}
        </span>
      )}
      {links.map((link, i) => {
        const elementId = ctx.anchors?.ofTarget(link.to)
        return elementId ? (
          <a key={`${link.to}-${i}`} href={`#${elementId}`} onClick={jump(elementId)} className={cn(PILL, "no-underline hover:bg-[#F7F8FA] dark:hover:bg-zinc-800", FOCUS_RING)}>
            {link.label}
          </a>
        ) : (
          <span key={`${link.to}-${i}`} className={cn(PILL, MUTED_TEXT)}>
            {link.label}
          </span>
        )
      })}
    </nav>
  )
}
