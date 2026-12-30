/**
 * A list the run makes is counted and never written out (`video-start-rows.ts`).
 * Whatever is asked of it is what the same list, written out, answers by the
 * rules a run goes by (`resolveListFanOut`, `selectListItems`).
 */
import { describe, expect, it } from "vitest"
import { resolveListFanOut, selectListItems, type SelectorFields } from "@nodaro/shared/workflow"
import { seeded } from "../../../../../packages/render-rules/fixtures/video-start-graphs.js"
import { picked, runsOfLists, type Rows, type RowsOnInput } from "../../../../../packages/render-rules/src/video-start-rows.js"

const PICTURE = "https://cdn.example.com/a.png"
const writtenOut = (rows: Rows): string[] => ("count" in rows ? Array.from({ length: rows.count }, () => rows.item) : [...rows])

describe("a list the run makes", () => {
  it("runs a node as the same list written out does, alone and beside others, typed or made", () => {
    let made = 0
    for (let seed = 1; seed <= 4_000; seed++) {
      const random = seeded(seed)
      const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T
      const rows = (): Rows => {
        const count = 1 + Math.floor(random() * 4)
        return random() < 0.6 ? { count, item: pick([PICTURE, "made"]) } : Array.from({ length: count }, (_, i) => pick(["", `words ${i}`, `${PICTURE}?${i}`]))
      }
      const lists = Array.from({ length: 1 + Math.floor(random() * 4) }, (): RowsOnInput => ({ targetHandle: pick(["prompt", "startFrame", "imageReferences", null]), rows: rows() }))
      const nodeType = pick(["generate-video", "generate-image"])
      const runs = runsOfLists(lists, nodeType)!
      const plan = resolveListFanOut(lists.map((list) => ({ targetHandle: list.targetHandle, aligned: writtenOut(list.rows) })), nodeType)
      const items = plan?.items ?? []
      const inOrder = items.map((_, run) => run)
      expect({ count: runs.count, items: inOrder.map(runs.item), rows: inOrder.map(runs.row) }, `seed ${seed}: ${JSON.stringify(lists)}`)
        .toEqual({ count: items.length, items, rows: inOrder.map((run) => plan?.rowIndices?.[run] ?? run) })
      if (runs.made) made++
    }
    expect(made).toBeGreaterThan(400)
  })

  it("keeps as many items as a wire picks of the same list written out", () => {
    const bounds = ["", "1", "2", "3", "last", "last-1", "0", "9", "x"]
    const selectors: SelectorFields[] = [
      {},
      ...bounds.flatMap((rangeFrom) => bounds.map((rangeTo): SelectorFields => ({ selectorMode: "range", rangeFrom, rangeTo }))),
      ...["1", "2,1", "1,1,1", "last", "1..last:2", "9", "", "x"].map((listExpression): SelectorFields => ({ selectorMode: "list", listExpression })),
    ]
    // From the second to the first: a run that is handed nothing starts from words, which may cost more, so the one item is not said to be there.
    const oneOrNothing = { count: 1, item: "", open: true, priced: 1, capped: true }
    for (const count of [1, 2, 3, 7]) for (const data of selectors) {
      const rows = { count, item: PICTURE }
      const keptOf = (length: number) => selectListItems(writtenOut({ ...rows, count: length }), data).length
      const wire = { source: "list", target: "video", data }
      expect(picked(rows, wire), `${count} items, ${JSON.stringify(data)}`).toEqual({ item: PICTURE, count: keptOf(count) })
      // One that may be longer is still, but where the pick is as many of any longer one. One that nothing counts has an item at least, whatever is picked.
      const longer = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((more) => keptOf(count + more))
      expect(picked({ ...rows, open: true }, wire), `${count} items or more, ${JSON.stringify(data)}`)
        .toEqual(count === 1 ? (longer.at(-1) === 0 && longer.every((kept) => kept <= 1) ? oneOrNothing : { ...rows, open: true }) : { item: PICTURE, count: keptOf(count), open: longer.some((kept) => kept !== keptOf(count)) })
    }
  })
})
