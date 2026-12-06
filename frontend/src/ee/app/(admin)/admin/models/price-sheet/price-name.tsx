import { Fragment } from "react"
import { useNumbersLanguage, type Words } from "@/ee/components/admin/numbers/language"
import type { PriceSheetRow } from "@/ee/lib/price-sheet-types"
import { categoryWords, secondsWords } from "./copy"
import { categoryOf, readingOf } from "./logic"

/**
 * How a price is named on the price sheet: by its model and, after it, the
 * request its id prices ("1080 · 10 seconds", "2K · image"); an id not read
 * whole by its model and the rest of the id; an id of no model in the
 * catalog by the id and what it makes, as before the sheet knew models.
 */

/** One part of a name: words, or a piece of an id kept as written, left to right. */
interface Part {
  readonly text: string
  readonly code: boolean
}

const words = (text: string): Part => ({ text, code: false })
const code = (text: string): Part => ({ text, code: true })

/**
 * The model (or, with none, the id), and the parts that follow it. `name` is
 * the model's name an installed plugin hands for the price, in each language:
 * said in the model's place where it is handed.
 */
function partsOf(row: PriceSheetRow, say: (words: Words) => string, name?: Words): { readonly head: Part; readonly rest: readonly Part[] } {
  const reading = readingOf(row)
  const makes = words(say(categoryWords(categoryOf(row))))
  const model = (catalog: string): Part => words(name ? say(name) : catalog)
  if (reading.by === "id") return { head: name ? model(row.id) : code(row.id), rest: [makes] }
  if (reading.by === "rest") return { head: model(reading.model), rest: [code(reading.rest)] }
  // A video's request ends in its seconds; any other in what the row makes.
  const last = reading.seconds !== null ? words(say(secondsWords(reading.seconds))) : makes
  return { head: model(reading.model), rest: [...(reading.size !== null ? [words(reading.size)] : []), last] }
}

/** The parts with a dot between them. Each stands alone in the line's direction, so a Latin name, a figure and Hebrew words keep their order in both languages. */
function Parts({ parts }: { readonly parts: readonly Part[] }) {
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && " · "}
          {part.code ? (
            <span dir="ltr" className="break-all font-mono">
              {part.text}
            </span>
          ) : (
            <bdi>{part.text}</bdi>
          )}
        </Fragment>
      ))}
    </>
  )
}

/** The price's name in one line, as its heading and its buttons say it: "Model · 1080 · 10 seconds". */
export function priceTitle(row: PriceSheetRow, say: (words: Words) => string, name?: Words): string {
  const { head, rest } = partsOf(row, say, name)
  return [head, ...rest].map((part) => part.text).join(" · ")
}

/** What stands under a name: the request in the list, and the id of a price that reads the same as another. */
const UNDER = "mt-0.5 block text-xs font-normal text-muted-foreground"

/** The id of a price that reads the same as another, under its name: in the list and under the open price's heading alike. */
function IdUnder({ id }: { readonly id: string }) {
  return (
    <span dir="ltr" className={`${UNDER} break-all font-mono`}>
      {id}
    </span>
  )
}

/** The heading of the open price. `withId` adds the id under it, for a price that reads the same as another, so it is clear which one is open. */
export function PriceHeading({ row, name, withId }: { readonly row: PriceSheetRow; readonly name?: Words; readonly withId: boolean }) {
  const { say } = useNumbersLanguage()
  const { head, rest } = partsOf(row, say, name)
  return (
    <h2 className="text-xl font-bold">
      <Parts parts={[head]} />{" "}
      {/* An id is followed by what it makes, said quietly, as before; a model by its request, as part of the name. */}
      <span className={head.code ? "text-muted-foreground" : undefined}>
        {"· "}
        <Parts parts={rest} />
      </span>
      {withId && <IdUnder id={row.id} />}
    </h2>
  )
}

/**
 * A price's cell in the list: its model, and under it its request. `withId`
 * adds the id under them, for a price that reads the same as another.
 */
export function PriceName({ row, name, withId }: { readonly row: PriceSheetRow; readonly name?: Words; readonly withId: boolean }) {
  const { say } = useNumbersLanguage()
  const { head, rest } = partsOf(row, say, name)
  return (
    <>
      {head.code ? (
        <span dir="ltr" className="break-all font-mono text-sm">
          {head.text}
        </span>
      ) : (
        <bdi>{head.text}</bdi>
      )}
      <span className={UNDER}>
        <Parts parts={rest} />
      </span>
      {withId && <IdUnder id={row.id} />}
    </>
  )
}
