/**
 * A Read Collection job's text, derived from its records (decided 2026-11-30).
 *
 * `POST /v1/collection-read` stores `output_data = { json, count, since, usage,
 * collectionName, textFormat }`: the records once, and the digest format the
 * run asked for. It never stores the digest itself (`text` / `generatedText`),
 * which was a second and third copy of every record. Every reader of the row
 * (the orchestrator's node output, the job API and MCP job tools, the editor
 * landing a run) derives the text here, with the one digest rule
 * (`collectionRecordsDigest`), so the text read back is the text the route
 * answered. A row written before this keeps the text it stored.
 */
import { collectionRecordsDigest, type CollectionDigestFormat } from "@nodaro/shared/nodes"

/** The job type (and node type) whose output this reads. */
export const COLLECTION_READ_TYPE = "collection-read"

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

/** The format a row stored: "full", else the route's default, "headlines". */
function storedFormat(value: unknown): CollectionDigestFormat {
  return value === "full" ? "full" : "headlines"
}

/**
 * The text a Read Collection output gives: the text an older row stored (a
 * string, even ""), else the digest of its records (`json`) in its stored
 * `textFormat` — "" for an empty window. Undefined when it holds neither.
 */
export function collectionReadOutputText(output: Readonly<Record<string, unknown>>): string | undefined {
  if (typeof output.text === "string") return output.text
  if (typeof output.generatedText === "string") return output.generatedText
  if (!Array.isArray(output.json)) return undefined
  return collectionRecordsDigest(output.json as never, storedFormat(output.textFormat))
}

/**
 * A Read Collection output with `text` and `generatedText` both present, as a
 * row stored them before the trim: a copy when either was missing, else the
 * output as it came. Anything that is not an object, or holds no text and no
 * records, is returned as it came.
 */
export function withCollectionReadText<T>(output: T): T {
  if (!isRecord(output)) return output
  if (typeof output.text === "string" && typeof output.generatedText === "string") return output
  const text = collectionReadOutputText(output)
  if (text === undefined) return output
  return { ...output, text, generatedText: text } as T
}

/**
 * A job row with its Read Collection text derived (see above): a copy when the
 * row is a `collection-read` job whose `output_data` holds no text, else the
 * row as it came (any other job, or an older row that stored its text).
 */
export function withCollectionReadJobText<T extends object>(row: T): T {
  const r = row as Record<string, unknown>
  if (r.job_type !== COLLECTION_READ_TYPE) return row
  const output = withCollectionReadText(r.output_data)
  return output === r.output_data ? row : ({ ...r, output_data: output } as T)
}
