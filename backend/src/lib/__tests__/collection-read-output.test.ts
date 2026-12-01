/**
 * A Read Collection job stores its records (`json`) and the digest format it
 * was asked for (`textFormat`), never the digest itself: every reader derives
 * `text` / `generatedText` from the records. A row written before that keeps
 * the text it stored.
 */
import { describe, it, expect } from "vitest"
import { collectionRecordsDigest } from "@nodaro/shared/nodes"
import { collectionReadOutputText, withCollectionReadJobText, withCollectionReadText } from "@nodaro/render-rules"

const records = [
  { id: "r1", title: "Telegram turns ten", text: "The body.", url: "https://t.me/telegram/441", createdAt: "2026-10-06T09:00:00.000Z" },
  { id: "r2", title: "Second", text: "Second body.", url: null, createdAt: "2026-10-06T08:00:00.000Z" },
]
const trimmed = (textFormat?: string) => ({ json: records, count: 2, since: "2026-10-04T09:00:00.000Z", usage: "all", collectionName: "News", ...(textFormat ? { textFormat } : {}) })

describe("collectionReadOutputText", () => {
  it("derives the digest from the records in the stored format when no text is stored", () => {
    expect(collectionReadOutputText(trimmed("headlines"))).toBe(collectionRecordsDigest(records, "headlines"))
    expect(collectionReadOutputText(trimmed("full"))).toBe(collectionRecordsDigest(records, "full"))
    // A format the row does not name (or one it does not know) reads as headlines, the route's default.
    expect(collectionReadOutputText(trimmed())).toBe(collectionRecordsDigest(records, "headlines"))
    expect(collectionReadOutputText(trimmed("bogus"))).toBe(collectionRecordsDigest(records, "headlines"))
  })

  it("an empty window derives empty text (a string, the nothing-new path)", () => {
    expect(collectionReadOutputText({ json: [], count: 0, textFormat: "full" })).toBe("")
  })

  it("keeps the text an older row stored, even when it differs from the digest", () => {
    expect(collectionReadOutputText({ ...trimmed("headlines"), text: "stored", generatedText: "stored" })).toBe("stored")
    expect(collectionReadOutputText({ ...trimmed("headlines"), generatedText: "only generated" })).toBe("only generated")
    // An old empty window stored "": kept, not re-derived.
    expect(collectionReadOutputText({ ...trimmed("headlines"), text: "", generatedText: "" })).toBe("")
  })

  it("is undefined for a row with neither text nor records", () => {
    expect(collectionReadOutputText({ count: 0 })).toBeUndefined()
  })
})

describe("withCollectionReadText", () => {
  it("fills both text keys on a trimmed row, as an older row had them, without touching the input", () => {
    const row = trimmed("full")
    const filled = withCollectionReadText(row)
    const digest = collectionRecordsDigest(records, "full")
    expect(filled).toEqual({ ...row, text: digest, generatedText: digest })
    expect(row).not.toHaveProperty("text")
  })

  it("returns an older row as stored", () => {
    const row = { ...trimmed("headlines"), text: "stored", generatedText: "stored" }
    expect(withCollectionReadText(row)).toBe(row)
  })

  it("leaves a value that is not an object, or holds no records, as it came", () => {
    expect(withCollectionReadText(null)).toBeNull()
    const noRecords = { count: 0 }
    expect(withCollectionReadText(noRecords)).toBe(noRecords)
  })
})

describe("withCollectionReadJobText (a job row)", () => {
  it("fills a Read Collection job's output and leaves every other job alone", () => {
    const job = { id: "j", job_type: "collection-read", status: "completed", output_data: trimmed("headlines") }
    const filled = withCollectionReadJobText(job)
    expect(filled.output_data).toMatchObject({ text: collectionRecordsDigest(records, "headlines"), generatedText: collectionRecordsDigest(records, "headlines") })
    const other = { id: "k", job_type: "llm-chat", output_data: { json: records } }
    expect(withCollectionReadJobText(other)).toBe(other)
    const stored = { id: "j", job_type: "collection-read", output_data: { ...trimmed("headlines"), text: "stored", generatedText: "stored" } }
    expect(withCollectionReadJobText(stored)).toBe(stored)
  })
})
