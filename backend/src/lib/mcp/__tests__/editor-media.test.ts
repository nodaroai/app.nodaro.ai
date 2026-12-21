import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A table read as the resolver and the ownership judgment write it: every
 * filter is applied to the rows held here, so a test shows what the QUERY lets
 * through (ownership of the row is a filter of the read, not a check after
 * it). The judgment's own reads (lib/key-ownership.ts) run for real against
 * the same rows, so whose a file is comes from the platform's proof itself.
 */
type Row = Record<string, unknown>
const tables: Record<string, Row[]> = { jobs: [], assets: [] }
const reads: Array<{ table: string; filters: string[] }> = []
let failing: string | null = null
/** When set, a read carrying this filter fails (the judgment's read by key, not the read by id). */
let failingOn: string | null = null
/** A database before migration 528: a read naming `recorded_reference` fails as Postgres answers it. */
let noFlagColumn = false

function query(table: string) {
  let rows = [...(tables[table] ?? [])]
  const filters: string[] = []
  let columns = ""
  reads.push({ table, filters })
  const chain = {
    select: (cols: string) => {
      columns = cols
      return chain
    },
    in: (col: string, values: unknown[]) => {
      filters.push(`in:${col}`)
      rows = rows.filter((r) => values.includes(r[col]))
      return chain
    },
    eq: (col: string, value: unknown) => {
      filters.push(`eq:${col}`)
      rows = rows.filter((r) => r[col] === value)
      return chain
    },
    is: (col: string, value: unknown) => {
      filters.push(`is:${col}`)
      rows = rows.filter((r) => (r[col] ?? null) === value)
      return chain
    },
    then: (resolve: (v: unknown) => unknown) => {
      if (failing === table || (failingOn !== null && filters.includes(failingOn))) return resolve({ data: null, error: { message: "down" } })
      if (noFlagColumn && table === "assets" && columns.includes("recorded_reference")) {
        return resolve({ data: null, error: { code: "42703", message: "column assets.recorded_reference does not exist" } })
      }
      return resolve({ data: rows, error: null })
    },
  }
  return chain
}

vi.mock("../../supabase.js", () => ({ supabase: { from: (table: string) => query(table) } }))

const { resolveEditorMedia, editorMimeOf } = await import("../editor-media.js")
const { _resetRecordedReferenceColumnForTests } = await import("../../key-ownership.js")

const ME = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"
const id = (n: number) => `aaaaaaa${n}-0000-4000-8000-00000000000${n}`
const fileId = (n: number) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`
const CDN = "https://media.example.com"
/** The key `POST /v1/upload` mints for an upload to Media. */
const uploadKey = (n: number, ext = "mp4") => `uploads/videos/${fileId(n)}.${ext}`

/** The storing row an upload to `user`'s Media writes (an origin row: proof the file is theirs). */
function uploaded(user: string, assetId: string, key: string, more: Row = {}): Row {
  return { id: assetId, user_id: user, type: "video", filename: null, mime_type: "video/mp4", r2_key: key, r2_url: `${CDN}/${key}`, upload_source: "manual_upload", size_bytes: 1000, job_id: null, pipeline_id: null, pipeline_entity_id: null, relay_job_id: null, recorded_reference: false, ...more }
}

/** A library save: a row that only records a file's address (`recorded_reference`), proof of nothing. */
function librarySave(user: string, assetId: string, key: string, more: Row = {}): Row {
  return { id: assetId, user_id: user, type: "video", filename: "saved.mp4", mime_type: "video/mp4", r2_key: key, r2_url: `${CDN}/${key}`, upload_source: "library", size_bytes: null, job_id: null, pipeline_id: null, pipeline_entity_id: null, relay_job_id: null, recorded_reference: true, ...more }
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

const ORIGINAL_PUBLIC_URL = process.env.R2_PUBLIC_URL
const ORIGINAL_FALLBACK = process.env.R2_PUBLIC_FALLBACK_DOMAIN

beforeEach(() => {
  tables.jobs = []
  tables.assets = []
  reads.length = 0
  failing = null
  failingOn = null
  noFlagColumn = false
  _resetRecordedReferenceColumnForTests()
  // The hosts the editor session route reads an address against (`ownStorageHosts`).
  process.env.R2_PUBLIC_URL = CDN
  process.env.R2_PUBLIC_FALLBACK_DOMAIN = ""
  return () => {
    restoreEnv("R2_PUBLIC_URL", ORIGINAL_PUBLIC_URL)
    restoreEnv("R2_PUBLIC_FALLBACK_DOMAIN", ORIGINAL_FALLBACK)
  }
})

describe("resolveEditorMedia", () => {
  it("resolves an upload to its stored address, name and type", async () => {
    tables.assets = [uploaded(ME, id(1), uploadKey(1, "mov"), { filename: "interview.mov", mime_type: "video/quicktime" })]
    const out = await resolveEditorMedia(ME, [id(1)])
    expect(out).toEqual({ items: [{ assetId: id(1), url: `${CDN}/${uploadKey(1, "mov")}`, name: "interview.mov", mime: "video/quicktime", madeName: "video-aaaaaaa1.mov" }], refused: [] })
  })

  it("resolves a finished generation to its result, named by its type", async () => {
    tables.jobs = [{ id: id(2), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `${CDN}/images/${id(2)}.webp` } }]
    const out = await resolveEditorMedia(ME, [id(2)])
    expect(out.items).toEqual([{ assetId: id(2), url: `${CDN}/images/${id(2)}.webp`, name: `generate-image-aaaaaaa2.webp`, mime: "image/webp", madeName: `generate-image-aaaaaaa2.webp` }])
  })

  it("a name it makes ends in a media file's extension, never a type's own word, so the editor's text rule takes it", async () => {
    tables.jobs = [
      { id: id(1), user_id: ME, job_type: "text-to-audio", output_data: { audioUrl: `${CDN}/audios/${id(1)}` } },
      { id: id(2), user_id: ME, job_type: "generate-video", output_data: { videoUrl: `${CDN}/videos/${id(2)}` } },
      { id: id(3), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `${CDN}/images/${id(3)}.bin` } },
      { id: id(4), user_id: ME, job_type: "generate-video", output_data: { videoUrl: `${CDN}/videos/${id(4)}.mov` } },
    ]
    tables.assets = [uploaded(ME, id(5), `uploads/video/${ME}/${fileId(5)}`, { mime_type: "video/quicktime" })]
    const out = await resolveEditorMedia(ME, [id(1), id(2), id(3), id(4), id(5)])
    expect(out.refused).toEqual([])
    expect(out.items.map((item) => item.name)).toEqual([
      "text-to-audio-aaaaaaa1.mp3",
      "generate-video-aaaaaaa2.mp4",
      "generate-image-aaaaaaa3.png",
      "generate-video-aaaaaaa4.mov",
      "video-aaaaaaa5.mov",
    ])
  })

  it("keeps the person's own file name as stored, whatever it reads as, and makes a name beside it for the route to use instead", async () => {
    tables.assets = [
      uploaded(ME, id(1), uploadKey(1), { filename: "site.com - clip.mp4" }),
      uploaded(ME, id(2), `uploads/images/${fileId(2)}.jfif`, { type: "image", filename: "photo.jfif", mime_type: "image/jpeg" }),
    ]
    const out = await resolveEditorMedia(ME, [id(1), id(2)])
    expect(out.items.map(({ name, madeName }) => ({ name, madeName }))).toEqual([
      { name: "site.com - clip.mp4", madeName: "video-aaaaaaa1.mp4" },
      { name: "photo.jfif", madeName: "image-aaaaaaa2.jpg" },
    ])
  })

  it("a generation with a video and its sound goes in as the video", async () => {
    tables.jobs = [{ id: id(3), user_id: ME, job_type: "voice-changer", output_data: { videoUrl: `${CDN}/videos/${id(3)}.mp4`, audioUrl: `${CDN}/audios/${id(3)}.mp3` } }]
    const out = await resolveEditorMedia(ME, [id(3)])
    expect(out.items[0]).toMatchObject({ url: `${CDN}/videos/${id(3)}.mp4`, mime: "video/mp4" })
  })

  it("another account's file reads exactly like one that does not exist, and ownership is a filter of each read by id", async () => {
    tables.assets = [uploaded(OTHER, id(1), uploadKey(1))]
    tables.jobs = [{ id: id(2), user_id: OTHER, job_type: "generate-image", output_data: { imageUrl: `${CDN}/images/${id(2)}.png` } }]
    const theirs = await resolveEditorMedia(ME, [id(1), id(2)])
    const theirReads = reads.splice(0)
    const missing = await resolveEditorMedia(ME, [id(4), id(5)])
    expect(theirs.refused.map((r) => r.reason)).toEqual(["not_found", "not_found"])
    expect(missing.refused.map((r) => r.reason)).toEqual(["not_found", "not_found"])
    expect(theirReads).toEqual(reads)
    expect(theirReads.map((r) => r.table)).toEqual(["jobs", "assets"])
    for (const read of theirReads) expect(read.filters).toContain("eq:user_id")
  })

  describe("only files the person made or uploaded", () => {
    it("accepts their upload, their job's output, their agent upload (both upload lanes), and a library save of their own generation", async () => {
      const MY_JOB = id(9)
      tables.jobs = [
        { id: id(2), user_id: ME, job_type: "generate-video", output_data: { videoUrl: `${CDN}/videos/${id(2)}-1.mp4` } },
        // Not offered for adding (finished elsewhere): only the job whose output the library save names.
        { id: MY_JOB, user_id: ME, job_type: "generate-image", output_data: null, deleted_at: "2026-12-01" },
      ]
      tables.assets = [
        uploaded(ME, id(1), uploadKey(1)),
        uploaded(ME, id(3), `uploads/video/${ME}/${fileId(3)}.mp4`),
        uploaded(ME, id(4), `uploads/handoff/video/${ME}/${fileId(4)}`),
        librarySave(ME, id(5), `images/${MY_JOB}.webp`, { type: "image", mime_type: "image/webp" }),
      ]
      const out = await resolveEditorMedia(ME, [id(1), id(2), id(3), id(4), id(5)])
      expect(out.refused).toEqual([])
      expect(out.items.map((i) => i.url)).toEqual([
        `${CDN}/${uploadKey(1)}`,
        `${CDN}/videos/${id(2)}-1.mp4`,
        `${CDN}/uploads/video/${ME}/${fileId(3)}.mp4`,
        `${CDN}/uploads/handoff/video/${ME}/${fileId(4)}`,
        `${CDN}/images/${MY_JOB}.webp`,
      ])
    })

    it("refuses a library save of another person's file exactly as an id that names nothing", async () => {
      tables.assets = [uploaded(OTHER, fileId(90), uploadKey(2)), librarySave(ME, id(1), uploadKey(2))]
      const saved = await resolveEditorMedia(ME, [id(1)])
      tables.assets = []
      const missing = await resolveEditorMedia(ME, [id(1)])
      expect(saved).toEqual({ items: [], refused: [{ assetId: id(1), reason: "not_found" }] })
      expect(saved).toEqual(missing)
    })

    it("a library save of another person's generation, or of their agent upload, is refused too", async () => {
      const THEIR_JOB = id(8)
      tables.jobs = [{ id: THEIR_JOB, user_id: OTHER, job_type: "generate-video", output_data: { videoUrl: `${CDN}/videos/${THEIR_JOB}.mp4` } }]
      tables.assets = [librarySave(ME, id(1), `videos/${THEIR_JOB}.mp4`), librarySave(ME, id(2), `uploads/video/${OTHER}/${fileId(2)}.mp4`)]
      const out = await resolveEditorMedia(ME, [id(1), id(2)])
      expect(out.refused).toEqual([{ assetId: id(1), reason: "not_found" }, { assetId: id(2), reason: "not_found" }])
    })

    it("the judgment reads the same tables whether the saved file is another person's or nobody's", async () => {
      tables.assets = [uploaded(OTHER, fileId(90), uploadKey(2)), librarySave(ME, id(1), uploadKey(2))]
      await resolveEditorMedia(ME, [id(1)])
      const another = reads.splice(0).map((r) => r.table)
      tables.assets = [librarySave(ME, id(1), uploadKey(3))]
      await resolveEditorMedia(ME, [id(1)])
      expect(reads.map((r) => r.table)).toEqual(another)
    })

    it("judges a generation's output too: one that repeats another person's file is not found", async () => {
      tables.assets = [uploaded(OTHER, fileId(90), uploadKey(2))]
      tables.jobs = [{ id: id(1), user_id: ME, job_type: "generate-video", output_data: { videoUrl: `${CDN}/${uploadKey(2)}` } }]
      const out = await resolveEditorMedia(ME, [id(1)])
      expect(out).toEqual({ items: [], refused: [{ assetId: id(1), reason: "not_found" }] })
    })

    it("a file of theirs kept off this deployment's storage is not found", async () => {
      tables.jobs = [{ id: id(1), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `https://provider.example/images/${id(1)}.png` } }]
      const out = await resolveEditorMedia(ME, [id(1)])
      expect(out.refused).toEqual([{ assetId: id(1), reason: "not_found" }])
    })

    it("reads the address against the hosts the editor session route reads it against", async () => {
      tables.assets = [uploaded(ME, id(1), uploadKey(1))]
      process.env.R2_PUBLIC_URL = "https://elsewhere.example"
      const out = await resolveEditorMedia(ME, [id(1)])
      expect(out.refused).toEqual([{ assetId: id(1), reason: "not_found" }])
    })

    it("on a database without the recorded_reference column, reads each row's shape instead", async () => {
      noFlagColumn = true
      tables.assets = [
        uploaded(OTHER, fileId(90), uploadKey(2)),
        librarySave(ME, id(1), uploadKey(2)),
        uploaded(ME, id(2), uploadKey(1)),
      ]
      for (const row of tables.assets) delete row.recorded_reference
      const out = await resolveEditorMedia(ME, [id(1), id(2)])
      expect(out.refused).toEqual([{ assetId: id(1), reason: "not_found" }])
      expect(out.items.map((i) => i.assetId)).toEqual([id(2)])
    })

    it("asks once for every id of the call", async () => {
      tables.assets = [uploaded(ME, id(1), uploadKey(1)), uploaded(ME, id(2), uploadKey(2)), librarySave(ME, id(3), uploadKey(3))]
      await resolveEditorMedia(ME, [id(1), id(2), id(3), id(1)])
      // The two reads by id, then one judgment of the three addresses: jobs by the ids the keys could carry, assets by key.
      expect(reads.map((r) => `${r.table}:${r.filters[0]}`)).toEqual(["jobs:in:id", "assets:in:id", "jobs:in:id", "assets:in:r2_key"])
    })

    it("an extracted audio and a GIF conversion stored at their job's slot pass; the same kinds under the older keys do not", async () => {
      const HASH = "c".repeat(64)
      tables.jobs = [
        { id: id(1), user_id: ME, job_type: "extract-youtube-audio", output_data: { audioUrl: `${CDN}/audios/${id(1)}.mp3` } },
        { id: id(2), user_id: ME, job_type: "gif-to-video", output_data: { videoUrl: `${CDN}/videos/${id(2)}.mp4` } },
        { id: id(3), user_id: ME, job_type: "extract-youtube-audio", output_data: { audioUrl: `${CDN}/audios/yt-extract-${fileId(3)}.mp3` } },
        { id: id(4), user_id: ME, job_type: "gif-to-video", output_data: { videoUrl: `${CDN}/videos/gif2mp4/${HASH}.mp4` } },
      ]
      const out = await resolveEditorMedia(ME, [id(1), id(2), id(3), id(4)])
      expect(out.items.map((i) => i.url)).toEqual([`${CDN}/audios/${id(1)}.mp3`, `${CDN}/videos/${id(2)}.mp4`])
      expect(out.refused).toEqual([{ assetId: id(3), reason: "not_found" }, { assetId: id(4), reason: "not_found" }])
    })

    it("hands the editor the address as judged: the canonical one, never the stored spelling", async () => {
      tables.assets = [uploaded(ME, id(1), uploadKey(1), { r2_url: `${CDN}/${uploadKey(1)}?v=2#t=3` })]
      const out = await resolveEditorMedia(ME, [id(1)])
      expect(out.items.map((i) => i.url)).toEqual([`${CDN}/${uploadKey(1)}`])
    })

    it("throws when the judgment cannot read, so nothing is added", async () => {
      tables.assets = [uploaded(ME, id(1), uploadKey(1))]
      failingOn = "in:r2_key"
      await expect(resolveEditorMedia(ME, [id(1)])).rejects.toThrow(/Failed to read the files/)
    })
  })

  it("a file in the Trash or under a content restriction is not found", async () => {
    tables.jobs = [
      { id: id(1), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `${CDN}/images/${id(1)}.png` }, deleted_at: "2026-12-01" },
      { id: id(2), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `${CDN}/images/${id(2)}.png` }, restricted_at: "2026-12-01" },
    ]
    tables.assets = [uploaded(ME, id(3), uploadKey(3), { restricted_at: "2026-12-01" })]
    const out = await resolveEditorMedia(ME, [id(1), id(2), id(3)])
    expect(out.items).toEqual([])
    expect(out.refused.map((r) => r.reason)).toEqual(["not_found", "not_found", "not_found"])
  })

  it("a generation with no image, video or audio yet, and an upload that is not one, are refused with their reason", async () => {
    tables.jobs = [{ id: id(1), user_id: ME, job_type: "generate-image", output_data: null }]
    tables.assets = [
      uploaded(ME, id(2), `uploads/datas/${fileId(2)}.pdf`, { type: "document", filename: "a.pdf", mime_type: "application/pdf" }),
      uploaded(ME, id(3), uploadKey(3), { type: "image", r2_url: null }),
    ]
    const out = await resolveEditorMedia(ME, [id(1), id(2), id(3)])
    expect(out.refused).toEqual([
      { assetId: id(1), reason: "no_media_yet" },
      { assetId: id(2), reason: "not_media" },
      { assetId: id(3), reason: "not_found" },
    ])
  })

  it("an id that is not a uuid is not found without a read", async () => {
    const out = await resolveEditorMedia(ME, ["../x", "https://evil.example/a.mp4"])
    expect(out.refused.map((r) => r.reason)).toEqual(["not_found", "not_found"])
    expect(reads).toEqual([])
  })

  it("keeps the order asked, and an id named twice is added twice", async () => {
    tables.assets = [
      uploaded(ME, id(1), `uploads/audios/${fileId(1)}.mp3`, { type: "audio", filename: "a.mp3", mime_type: "audio/mpeg" }),
      uploaded(ME, id(2), `uploads/images/${fileId(2)}.png`, { type: "image", filename: "b.png", mime_type: "image/png" }),
    ]
    const out = await resolveEditorMedia(ME, [id(2), id(1), id(2)])
    expect(out.items.map((i) => i.assetId)).toEqual([id(2), id(1), id(2)])
  })

  it("throws when the files cannot be read", async () => {
    failing = "jobs"
    await expect(resolveEditorMedia(ME, [id(1)])).rejects.toThrow(/Failed to read the files/)
  })
})

describe("editorMimeOf", () => {
  it("keeps a stored type of the file's kind, else takes the extension's, else the kind's usual one", () => {
    expect(editorMimeOf("image", "image/jpeg", "a.png")).toBe("image/jpeg")
    expect(editorMimeOf("image", "application/octet-stream", "a.png")).toBe("image/png")
    expect(editorMimeOf("audio", null, "a.webm")).toBe("audio/webm")
    expect(editorMimeOf("video", null, "noextension")).toBe("video/mp4")
    expect(editorMimeOf("audio", "video/mp4", "a.m4a")).toBe("audio/mp4")
  })
})
