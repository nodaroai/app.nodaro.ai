import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A table read as the resolver writes it: every filter is applied to the rows
 * held here, so a test shows what the QUERY lets through (ownership is a filter
 * of the read, not a check after it).
 */
type Row = Record<string, unknown>
const tables: Record<string, Row[]> = { jobs: [], assets: [] }
const reads: Array<{ table: string; filters: string[] }> = []
let failing: string | null = null

function query(table: string) {
  let rows = [...(tables[table] ?? [])]
  const filters: string[] = []
  reads.push({ table, filters })
  const chain = {
    select: () => chain,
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
    then: (resolve: (v: unknown) => unknown) =>
      resolve(failing === table ? { data: null, error: { message: "down" } } : { data: rows, error: null }),
  }
  return chain
}

vi.mock("../../supabase.js", () => ({ supabase: { from: (table: string) => query(table) } }))

const { resolveEditorMedia, editorMimeOf } = await import("../editor-media.js")

const ME = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"
const id = (n: number) => `aaaaaaa${n}-0000-4000-8000-00000000000${n}`
const CDN = "https://media.example.com"

beforeEach(() => {
  tables.jobs = []
  tables.assets = []
  reads.length = 0
  failing = null
})

describe("resolveEditorMedia", () => {
  it("resolves an upload to its stored address, name and type", async () => {
    tables.assets = [{ id: id(1), user_id: ME, type: "video", filename: "interview.mov", mime_type: "video/quicktime", r2_url: `${CDN}/uploads/video/x.mov` }]
    const out = await resolveEditorMedia(ME, [id(1)])
    expect(out).toEqual({ items: [{ assetId: id(1), url: `${CDN}/uploads/video/x.mov`, name: "interview.mov", mime: "video/quicktime", madeName: "video-aaaaaaa1.mov" }], refused: [] })
  })

  it("resolves a finished generation to its result, named by its type", async () => {
    tables.jobs = [{ id: id(2), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `${CDN}/images/${id(2)}.webp` } }]
    const out = await resolveEditorMedia(ME, [id(2)])
    expect(out.items).toEqual([{ assetId: id(2), url: `${CDN}/images/${id(2)}.webp`, name: `generate-image-aaaaaaa2.webp`, mime: "image/webp", madeName: `generate-image-aaaaaaa2.webp` }])
  })

  it("a name it makes ends in a media file's extension, never a type's own word, so the editor's text rule takes it", async () => {
    tables.jobs = [
      { id: id(1), user_id: ME, job_type: "text-to-audio", output_data: { audioUrl: `${CDN}/audios/a1` } },
      { id: id(2), user_id: ME, job_type: "generate-video", output_data: { videoUrl: `${CDN}/videos/v2` } },
      { id: id(3), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `${CDN}/images/i3.bin` } },
      { id: id(4), user_id: ME, job_type: "generate-video", output_data: { videoUrl: `${CDN}/videos/v4.mov` } },
    ]
    tables.assets = [{ id: id(5), user_id: ME, type: "video", filename: null, mime_type: "video/quicktime", r2_url: `${CDN}/uploads/video/x5` }]
    const out = await resolveEditorMedia(ME, [id(1), id(2), id(3), id(4), id(5)])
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
      { id: id(1), user_id: ME, type: "video", filename: "site.com - clip.mp4", mime_type: "video/mp4", r2_url: `${CDN}/uploads/video/x1.mp4` },
      { id: id(2), user_id: ME, type: "image", filename: "photo.jfif", mime_type: "image/jpeg", r2_url: `${CDN}/uploads/image/x2.jfif` },
    ]
    const out = await resolveEditorMedia(ME, [id(1), id(2)])
    expect(out.items.map(({ name, madeName }) => ({ name, madeName }))).toEqual([
      { name: "site.com - clip.mp4", madeName: "video-aaaaaaa1.mp4" },
      { name: "photo.jfif", madeName: "image-aaaaaaa2.jpg" },
    ])
  })

  it("a generation with a video and its sound goes in as the video", async () => {
    tables.jobs = [{ id: id(3), user_id: ME, job_type: "voice-changer", output_data: { videoUrl: `${CDN}/videos/v.mp4`, audioUrl: `${CDN}/audios/a.mp3` } }]
    const out = await resolveEditorMedia(ME, [id(3)])
    expect(out.items[0]).toMatchObject({ url: `${CDN}/videos/v.mp4`, mime: "video/mp4" })
  })

  it("another account's file reads exactly like one that does not exist, and ownership is a filter of each read", async () => {
    tables.assets = [{ id: id(1), user_id: OTHER, type: "image", filename: "theirs.png", mime_type: "image/png", r2_url: `${CDN}/u/theirs.png` }]
    tables.jobs = [{ id: id(2), user_id: OTHER, job_type: "generate-image", output_data: { imageUrl: `${CDN}/i.png` } }]
    const theirs = await resolveEditorMedia(ME, [id(1), id(2)])
    const missing = await resolveEditorMedia(ME, [id(4), id(5)])
    expect(theirs.refused.map((r) => r.reason)).toEqual(["not_found", "not_found"])
    expect(missing.refused.map((r) => r.reason)).toEqual(["not_found", "not_found"])
    for (const read of reads) expect(read.filters).toContain("eq:user_id")
  })

  it("a file in the Trash or under a content restriction is not found", async () => {
    tables.jobs = [
      { id: id(1), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `${CDN}/a.png` }, deleted_at: "2026-12-01" },
      { id: id(2), user_id: ME, job_type: "generate-image", output_data: { imageUrl: `${CDN}/b.png` }, restricted_at: "2026-12-01" },
    ]
    tables.assets = [{ id: id(3), user_id: ME, type: "image", filename: "c.png", mime_type: "image/png", r2_url: `${CDN}/c.png`, restricted_at: "2026-12-01" }]
    const out = await resolveEditorMedia(ME, [id(1), id(2), id(3)])
    expect(out.items).toEqual([])
    expect(out.refused.map((r) => r.reason)).toEqual(["not_found", "not_found", "not_found"])
  })

  it("a generation with no image, video or audio yet, and an upload that is not one, are refused with their reason", async () => {
    tables.jobs = [{ id: id(1), user_id: ME, job_type: "generate-image", output_data: null }]
    tables.assets = [
      { id: id(2), user_id: ME, type: "document", filename: "a.pdf", mime_type: "application/pdf", r2_url: `${CDN}/a.pdf` },
      { id: id(3), user_id: ME, type: "image", filename: "gone.png", mime_type: "image/png", r2_url: null },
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
      { id: id(1), user_id: ME, type: "audio", filename: "a.mp3", mime_type: "audio/mpeg", r2_url: `${CDN}/a.mp3` },
      { id: id(2), user_id: ME, type: "image", filename: "b.png", mime_type: "image/png", r2_url: `${CDN}/b.png` },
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
