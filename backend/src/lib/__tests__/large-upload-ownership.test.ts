/**
 * Everything the large-upload lane stores is the uploader's own under the
 * platform's ownership proof (lib/key-ownership.ts), so `editor_add_media`
 * and an app's project save take it, and nobody else's call does: the file
 * (named by its Media record and by its folder) and its poster (named by no
 * record — only its folder proves it). The keys and the row are the ones the
 * lane writes (lib/large-upload-keys.ts, the funnel's `uploadedMediaRow`).
 */
import { describe, it, expect, vi } from "vitest"

vi.mock("../supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../relay-possible.js", () => ({ relayPossible: () => false }))
vi.mock("../config.js", () => ({ config: { R2_PUBLIC_URL: "https://cdn.test", R2_PUBLIC_FALLBACK_DOMAIN: "" } }))

import { judgeUrlsForRecording, recordedReferenceByShape } from "../key-ownership.js"
import { largeUploadObjectKey, largeUploadPosterKey } from "../large-upload-keys.js"
import { uploadedMediaRow } from "../upload-media.js"

const SELF = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const FILE_ID = "44444444-4444-4444-8444-444444444444"

type Row = Record<string, unknown>

/** A read-only `jobs` + `assets` pair answering the proof's lookups. */
function client(assets: Row[]) {
  return {
    from: (table: string) => {
      const tests: Array<(r: Row) => boolean> = []
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), chain),
        in: (c: string, vs: unknown[]) => (tests.push((r) => vs.includes(r[c])), chain),
        gt: () => chain,
        order: () => chain,
        limit: () => chain,
        then: (resolve: (v: unknown) => unknown) => {
          const rows = table === "assets" ? assets.filter((r) => tests.every((t) => t(r))) : []
          return Promise.resolve({ data: rows, error: null }).then(resolve)
        },
      }
      return chain
    },
  } as never
}

/** The lane's row for a file stored under `key`, with the flag the database stamps at insert. */
function laneRow(key: string): Row {
  const row = uploadedMediaRow(
    {
      userId: SELF,
      assetId: FILE_ID,
      category: "video",
      mime: "video/mp4",
      r2Key: key,
      publicUrl: `https://cdn.test/${key}`,
      filename: "talk.mp4",
      originalFilename: "talk.mp4",
      sourceColumns: { source: "api", source_detail: null },
    },
    { sizeBytes: 3 * 1024 ** 3, metadata: null, thumbnailUrl: `https://cdn.test/${largeUploadPosterKey(key)}` },
  )
  return { ...row, job_id: null, recorded_reference: recordedReferenceByShape(row) }
}

async function verdicts(userId: string, key: string, rows: Row[]) {
  const file = `https://cdn.test/${key}`
  const poster = `https://cdn.test/${largeUploadPosterKey(key)}`
  const answers = await judgeUrlsForRecording(userId, [file, poster], client(rows), { publicUrl: "https://cdn.test", fallbackDomain: "" })
  return { file: answers.get(file)?.kind, poster: answers.get(poster)?.kind }
}

describe("the large-upload lane's files pass the ownership proof as the uploader's own", () => {
  const key = largeUploadObjectKey(SELF, "video", FILE_ID, "mp4")

  it("stores in the uploader's folder, the poster beside the file", () => {
    expect(key).toBe(`uploads/video/${SELF}/${FILE_ID}.mp4`)
    expect(largeUploadPosterKey(key)).toBe(`uploads/video/${SELF}/${FILE_ID}_thumb.png`)
    expect(largeUploadObjectKey(SELF.toUpperCase(), "audio", FILE_ID, "wav")).toBe(`uploads/audio/${SELF}/${FILE_ID}.wav`)
  })

  it("its Media record is the storing record (not a recorded reference)", () => {
    expect(laneRow(key).recorded_reference).toBe(false)
  })

  it("the file and its poster are the uploader's: recorded as owned", async () => {
    expect(await verdicts(SELF, key, [laneRow(key)])).toEqual({ file: "owned", poster: "owned" })
  })

  it("…even before the record exists (between storing and recording)", async () => {
    expect(await verdicts(SELF, key, [])).toEqual({ file: "owned", poster: "owned" })
  })

  it("and never another account's, whatever rows that account holds", async () => {
    const theirs = { ...laneRow(key), id: "x", user_id: OTHER }
    expect(await verdicts(OTHER, key, [laneRow(key), theirs])).toEqual({ file: "refused", poster: "refused" })
  })

  it("the web upload's shape (the fallback for an account id that is not a uuid) proves the file through the record, never the poster", async () => {
    const flat = largeUploadObjectKey("not-a-uuid", "video", FILE_ID, "mp4")
    expect(flat).toBe(`uploads/videos/${FILE_ID}.mp4`)
    expect(await verdicts(SELF, flat, [laneRow(flat)])).toEqual({ file: "owned", poster: "refused" })
  })
})
