/**
 * A Read Collection job stores its records and the digest format, never the
 * digest (`text` / `generatedText`): the editor derives it when it lands a job
 * row on the node (`jobRunOutput`, read by the reload, reconcile and run-poll
 * lanes), so a run's text is the text the route answered — and never the
 * previous run's text left beside new records. An older row keeps its text.
 */
import { describe, expect, it } from "vitest"
import { collectionRecordsDigest } from "@nodaro/shared/nodes"
import { jobRunOutput, jsonRunResultPatch } from "../json-run-result"

const records = [
  { id: "r1", title: "First", text: "Body", url: "https://a.test/1", createdAt: "2026-10-06T09:00:00.000Z" },
  { id: "r2", title: "", text: "A line\nmore", url: null, createdAt: "2026-10-06T08:00:00.000Z" },
]
const trimmed = (textFormat: string, json: unknown[] = records) => ({ json, count: json.length, since: "2026-10-04T09:00:00.000Z", usage: "all", collectionName: "News", textFormat })

describe("jobRunOutput — Read Collection", () => {
  it("derives the digest from the stored records in the stored format", () => {
    expect(jobRunOutput("collection-read", trimmed("full")).text).toBe(collectionRecordsDigest(records, "full"))
    expect(jobRunOutput("collection-read", trimmed("headlines")).text).toBe(collectionRecordsDigest(records, "headlines"))
  })

  it("keeps an older row's stored text", () => {
    expect(jobRunOutput("collection-read", { ...trimmed("headlines"), text: "as stored", generatedText: "as stored" }).text).toBe("as stored")
  })

  it("an empty window lands empty text, not nothing", () => {
    expect(jobRunOutput("collection-read", trimmed("full", [])).text).toBe("")
  })
})

describe("landing a trimmed Read Collection job on a node", () => {
  it("replaces the previous run's text with this run's digest", () => {
    const node = { generatedJson: [{ id: "old", title: "Old" }], generatedText: "- Old" }
    const patch = jsonRunResultPatch("collection-read", jobRunOutput("collection-read", trimmed("headlines")), { data: node, jobId: "j1" })
    expect(patch).toEqual({ generatedJson: records, generatedText: collectionRecordsDigest(records, "headlines") })
  })

  it("an empty window replaces it with empty text", () => {
    const patch = jsonRunResultPatch("collection-read", jobRunOutput("collection-read", trimmed("headlines", [])), { data: { generatedText: "- Old" }, jobId: "j1" })
    expect(patch).toEqual({ generatedJson: [], generatedText: "" })
  })
})
