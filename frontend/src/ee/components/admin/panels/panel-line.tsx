import { Fragment, useId, type ReactNode } from "react"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import type { PanelBlock, PanelLineField } from "@/ee/lib/admin-panels-types"
import { PanelActionButton } from "./panel-action-button"
import type { PanelBlockContext } from "./panel-blocks"
import { NumberControl, SelectControl, TextControl } from "./panel-controls"
import { FileField } from "./panel-fields"
import { PanelLinkText } from "./panel-link"
import { listOf, sentencePartOf, stableKeys, type LinePart, type SentencePart } from "./panel-values"
import { CHECK_ACCENT, CHIP, FIELD_WIDTH, FOCUS_RING, LABEL_TEXT, LINE_LABEL_WIDTH, NUMBER_WIDTH, SELECT_WIDTH, TALL_INPUT, TONE_CHIP, TONE_TEXT, widthOf } from "./panel-style"

/**
 * One line of a panel (`sentence`): words, fields, buttons, chips and links,
 * side by side or as running text (`flow: "text"`), with groups of parts kept
 * together when the line breaks, and parts sent to the line's end.
 */

/**
 * A field inside a line. A select, number, text or file field has no label of
 * its own (the words around it are), and is named by its `label` for a screen
 * reader; a checkbox shows its label beside it, which toggles it. A select's
 * and a text field's `width` set their width (a wide text field takes most of
 * its line).
 */
function LineField({ field, ctx }: { readonly field: PanelLineField; readonly ctx: PanelBlockContext }) {
  const id = useId()
  const value = ctx.values[field.name]
  if (field.kind === "checkbox") {
    return (
      <span className="flex min-h-11 items-center gap-2">
        <Checkbox id={id} className={cn("size-5", CHECK_ACCENT, FOCUS_RING)} checked={value === true} onCheckedChange={(checked) => ctx.onField(field.name, checked === true)} />
        <label htmlFor={id} className={cn(LABEL_TEXT, "flex min-h-11 cursor-pointer items-center")}>
          {field.label}
        </label>
      </span>
    )
  }
  if (field.kind === "file") return <FileField field={field} value={value} onFile={ctx.onFile} chrome={ctx.chrome} inLine />
  const control = { value, onChange: ctx.onField, ariaLabel: field.label }
  if (field.kind === "select") {
    const width = widthOf(field.width)
    return <SelectControl {...control} field={field} className={width ? SELECT_WIDTH[width] : "min-w-24 max-w-full"} />
  }
  if (field.kind === "number") {
    const width = widthOf(field.width)
    // Never wider than its line: the box gives way, its suffix beside it.
    return (
      <span className="flex min-w-0 max-w-full items-center gap-1.5">
        <NumberControl {...control} field={field} className={cn(width ? NUMBER_WIDTH[width] : "w-24", "min-w-0", TALL_INPUT)} />
      </span>
    )
  }
  const wide = field.wide === true
  const width = widthOf(field.width)
  return (
    <span className={cn(wide && "flex min-w-[220px] flex-[1_1_220px]")}>
      <TextControl {...control} field={field} className={cn(wide ? "w-full" : width ? FIELD_WIDTH[width] : "w-48", TALL_INPUT)} />
    </span>
  )
}

/** One part of a line as drawn (never a group). */
function LinePartView({ part, ctx }: { readonly part: LinePart; readonly ctx: PanelBlockContext }) {
  switch (part.kind) {
    case "words":
      return (
        <span data-tone={part.tone} className={cn(part.tone && TONE_TEXT[part.tone], part.strong && "font-semibold", part.label && LINE_LABEL_WIDTH)}>
          {part.text}
        </span>
      )
    case "field":
      return <LineField field={part.field} ctx={ctx} />
    case "button":
      return <PanelActionButton button={part.button} busy={ctx.busy} onAction={ctx.onAction} size="sm" />
    case "chip": {
      const tone = part.chip.tone ?? "muted"
      return (
        <span data-tone={tone} className={cn(CHIP, TONE_CHIP[tone])}>
          {part.chip.text}
        </span>
      )
    }
    case "link":
      return <PanelLinkText link={part.link} newTab={ctx.chrome.newTab} />
  }
}

/**
 * Parts one after another as running text, a space between them: words break
 * where text breaks, any other part is one piece (a chip, a field, a button, a
 * link never split), and a group is one piece too, moving to the next line
 * whole (it breaks inside only when it is longer than the line).
 */
function Flowing({ parts, ctx }: { readonly parts: readonly SentencePart[]; readonly ctx: PanelBlockContext }): ReactNode {
  const keys = stableKeys(parts, (part) => (part.kind === "field" ? part.field.name : undefined), (part, i) => `${part.kind}-${i}`)
  return parts.map((part, i) => (
    <Fragment key={keys[i]}>
      {i > 0 && " "}
      {part.kind === "words" ? (
        <LinePartView part={part} ctx={ctx} />
      ) : part.kind === "group" ? (
        <span data-group="" className="inline-block max-w-full align-middle">
          <Flowing parts={part.parts} ctx={ctx} />
        </span>
      ) : (
        <span className="inline-flex max-w-full align-middle">
          <LinePartView part={part} ctx={ctx} />
        </span>
      )}
    </Fragment>
  ))
}

/** A part of a line laid out side by side: a group is one item (its parts flowing inside it, so it moves to the next line whole). */
function RowPart({ part, ctx }: { readonly part: SentencePart; readonly ctx: PanelBlockContext }) {
  if (part.kind !== "group") return <LinePartView part={part} ctx={ctx} />
  return (
    <span data-group="" className="min-w-0 max-w-full">
      <Flowing parts={part.parts} ctx={ctx} />
    </span>
  )
}

/** A field words before it can name (not one at the line's end, nor a wide text field, which takes the rest of its line). */
const bindable = (part: SentencePart | undefined): boolean =>
  part?.kind === "field" && part.end !== true && !(part.field.kind === "text" && part.field.wide === true)

/** Words that name the field right after them. */
const namesNextField = (part: SentencePart, next: SentencePart | undefined): boolean => part.kind === "words" && bindable(next)

/**
 * Parts of a line side by side, words kept with the field they name: the two
 * are one item of the line (`data-bound`), moving to the next line together, so
 * a label never ends one line while its field starts the next.
 *
 * A field such words can name is always in its own wrapper, keyed by the field
 * (a box with no layout of its own while no words name it): so an answer that
 * adds or drops the words before it keeps the field the same element, the
 * focus and what is being typed in it.
 */
function RowParts({ parts, keys, ctx }: { readonly parts: readonly SentencePart[]; readonly keys: readonly string[]; readonly ctx: PanelBlockContext }): ReactNode {
  return parts.map((part, i) => {
    if (namesNextField(part, parts[i + 1])) return null
    if (!bindable(part)) return <RowPart key={keys[i]} part={part} ctx={ctx} />
    const words = i > 0 && namesNextField(parts[i - 1]!, part) ? parts[i - 1]! : undefined
    return (
      <span key={keys[i]} data-bound={words ? "" : undefined} className={words ? "flex min-w-0 max-w-full flex-wrap items-center gap-x-2.5 gap-y-2" : "contents"}>
        {words && <RowPart key="words" part={words} ctx={ctx} />}
        <RowPart key="field" part={part} ctx={ctx} />
      </span>
    )
  })
}

const FRAME: Readonly<Record<"border" | "grey", string>> = {
  border: "rounded-[10px] border border-[#E3E6EB] bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900",
  grey: "rounded-[10px] bg-[#F4F5F7] px-4 py-3.5 dark:bg-zinc-800/60",
}

/**
 * One line of parts side by side (words, bold or toned words, fields, buttons,
 * chips and links), breaking between parts on a narrow screen, a group moving
 * to the next line whole; framed in a bordered or a grey box where `frame` says
 * so. With `spread`, its first part at the line's start and the rest at its
 * end; a part that is `end` starts the line's end. With `flow: "text"`, its
 * parts flow as running text instead (no `spread` or `end`). A part the host
 * cannot draw shows nothing. A field's change and a button's press are sent as
 * any field's and button's are.
 */
export function SentenceBlock({ block, ctx }: { readonly block: Extract<PanelBlock, { kind: "sentence" }>; readonly ctx: PanelBlockContext }) {
  const parts = listOf(block.parts)
    .map(sentencePartOf)
    .filter((part): part is SentencePart => part !== null)
  if (parts.length === 0) return null
  const frame = block.frame === "border" || block.frame === "grey" ? FRAME[block.frame] : ""
  if (block.flow === "text") {
    return (
      <p data-flow="text" className={cn("m-0 text-[15px] leading-loose", frame)}>
        <Flowing parts={parts} ctx={ctx} />
      </p>
    )
  }
  // A field keeps its element by its name (two of one name keep one each); any other part by its place.
  const keys = stableKeys(parts, (part) => (part.kind === "field" ? part.field.name : undefined), (part, i) => `${part.kind}-${i}`)
  const firstEnd = block.spread === true && parts.length > 1 ? 1 : parts.findIndex((part) => part.end === true)
  const start = firstEnd >= 0 ? firstEnd : parts.length
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-2 text-[15px] leading-relaxed", frame)}>
      <RowParts parts={parts.slice(0, start)} keys={keys.slice(0, start)} ctx={ctx} />
      {firstEnd >= 0 && (
        <span key={keys[firstEnd]} data-end="" className="ms-auto flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <RowParts parts={parts.slice(firstEnd)} keys={keys.slice(firstEnd)} ctx={ctx} />
        </span>
      )}
    </div>
  )
}
