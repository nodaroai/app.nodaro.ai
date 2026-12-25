/**
 * The kept original a record names beside the video it shows
 * (lib/video-record-originals.ts, decided 2026-12-25): the Download rule's
 * own answer for the preview's address, only to the owner of the job that
 * made the video, never a restricted file, and one read of the reader's jobs
 * for a whole list.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  jobs: [] as Array<Record<string, unknown>>,
  error: null as { message: string } | null,
  throws: false,
  reads: [] as Array<{ select: string; ids: string[]; filters: Array<[string, string, unknown]> }>,
  restricted: new Set<string>(),
}))

vi.mock("../config.js", () => ({ config: { R2_PUBLIC_URL: "https://cdn.test", R2_PUBLIC_FALLBACK_DOMAIN: "pub-fallback.test" } }))
vi.mock("../content-restrictions.js", () => ({ isRestrictedAddress: async (url: string) => m.restricted.has(url) }))
vi.mock("../supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "jobs") throw new Error(`unexpected table ${table}`)
      if (m.throws) throw new Error("database unreachable")
      const read = { select: "", ids: [] as string[], filters: [] as Array<[string, string, unknown]> }
      m.reads.push(read)
      const chain = {
        select: (columns: string) => ((read.select = columns), chain),
        in: (_column: string, ids: string[]) => ((read.ids = ids), chain),
        eq: (column: string, value: unknown) => (read.filters.push(["eq", column, value]), chain),
        is: (column: string, value: unknown) => (read.filters.push(["is", column, value]), chain),
        then: (resolve: (v: unknown) => void) => {
          const owner = read.filters.find(([op, column]) => op === "eq" && column === "user_id")?.[2]
          resolve({ data: m.error ? null : m.jobs.filter((j) => read.ids.includes(String(j.id)) && j.user_id === owner), error: m.error })
        },
      }
      return chain
    },
  },
}))

import { keptOriginalsOf, namedOriginalOf, withKeptOriginals, withListedOriginals } from "../video-record-originals.js"

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const preview = (n: number) => `https://cdn.test/videos/${id(n)}.mp4`
const original = (n: number, ext = "mov") => `https://cdn.test/videos/${id(n)}-master.${ext}`
const OWNER = "00000000-0000-4000-8000-0000000000aa"
const OTHER = "00000000-0000-4000-8000-0000000000bb"
const jobWithOriginal = (n: number, owner = OWNER) => ({ id: id(n), user_id: owner, videoUrl: preview(n), originalVideoUrl: original(n) })
const jobWithout = (n: number) => ({ id: id(n), user_id: OWNER, videoUrl: preview(n), originalVideoUrl: null })

beforeEach(() => {
  m.jobs = []
  m.error = null
  m.throws = false
  m.reads = []
  m.restricted = new Set()
})

describe("namedOriginalOf: the record is a view of the job itself", () => {
  it("names the original the output keeps beside the very preview, with no read", async () => {
    expect(await namedOriginalOf(preview(1), { videoUrl: preview(1), originalVideoUrl: original(1) })).toBe(original(1))
    expect(m.reads).toHaveLength(0)
  })

  it("names none for an output without an original, or one beside another preview", async () => {
    expect(await namedOriginalOf(preview(1), { videoUrl: preview(1) })).toBeUndefined()
    expect(await namedOriginalOf(preview(1), { videoUrl: preview(2), originalVideoUrl: original(2) })).toBeUndefined()
    expect(await namedOriginalOf(preview(1), { videoUrl: preview(1), originalVideoUrl: original(2) })).toBeUndefined()
    expect(await namedOriginalOf(preview(1), { videoUrl: preview(1), originalVideoUrl: "https://elsewhere.test/videos/x-master.mov" })).toBeUndefined()
  })

  it("names none when the preview or the original is restricted", async () => {
    const output = { videoUrl: preview(1), originalVideoUrl: original(1) }
    m.restricted = new Set([original(1)])
    expect(await namedOriginalOf(preview(1), output)).toBeUndefined()
    m.restricted = new Set([preview(1)])
    expect(await namedOriginalOf(preview(1), output)).toBeUndefined()
  })

  it("names none for no address or no output", async () => {
    expect(await namedOriginalOf(null, { videoUrl: preview(1), originalVideoUrl: original(1) })).toBeUndefined()
    expect(await namedOriginalOf(preview(1), null)).toBeUndefined()
    expect(await namedOriginalOf(preview(1), "text")).toBeUndefined()
  })
})

describe("keptOriginalsOf: a list of addresses", () => {
  it("names each video's original with ONE read of the jobs, whatever the list's length", async () => {
    m.jobs = Array.from({ length: 100 }, (_, n) => (n % 2 === 0 ? jobWithOriginal(n) : jobWithout(n)))
    const named = await keptOriginalsOf(Array.from({ length: 100 }, (_, n) => preview(n)), OWNER)
    expect(m.reads).toHaveLength(1)
    expect(m.reads[0]!.ids).toHaveLength(100)
    expect(named.size).toBe(50)
    expect(named.get(preview(0))).toBe(original(0))
    expect(named.has(preview(1))).toBe(false)
  })

  it("reads the two addresses only, of completed jobs out of the Trash", async () => {
    m.jobs = [jobWithOriginal(1)]
    await keptOriginalsOf([preview(1)], OWNER)
    expect(m.reads[0]!.select).toBe("id, videoUrl:output_data->>videoUrl, originalVideoUrl:output_data->>originalVideoUrl")
    expect(m.reads[0]!.filters).toEqual([
      ["eq", "user_id", OWNER],
      ["eq", "status", "completed"],
      ["is", "deleted_at", null],
    ])
  })

  it("names another person's video to no one but its owner", async () => {
    m.jobs = [jobWithOriginal(1, OTHER), jobWithOriginal(2)]
    const named = await keptOriginalsOf([preview(1), preview(2)], OWNER)
    expect([...named.keys()]).toEqual([preview(2)])
    expect((await keptOriginalsOf([preview(1)], OTHER)).get(preview(1))).toBe(original(1))
  })

  it("names none, with no read, when there is no reader", async () => {
    m.jobs = [jobWithOriginal(1)]
    expect((await keptOriginalsOf([preview(1)], null)).size).toBe(0)
    expect((await keptOriginalsOf([preview(1)], undefined)).size).toBe(0)
    expect(m.reads).toHaveLength(0)
  })

  it("makes no read when no address is a stored video's preview", async () => {
    const named = await keptOriginalsOf([
      null,
      undefined,
      "https://cdn.test/images/a.png",
      "https://cdn.test/audio/a.mp3",
      "https://cdn.test/uploads/clip.mp4",
      "https://cdn.test/videos/not-a-job.mp4",
      original(1),
      "https://elsewhere.test/videos/" + id(1) + ".mp4",
    ], OWNER)
    expect(named.size).toBe(0)
    expect(m.reads).toHaveLength(0)
  })

  it("asks one job once when several addresses name it, and names only the preview its output names", async () => {
    m.jobs = [jobWithOriginal(1)]
    const merged = `https://cdn.test/videos/${id(1)}-merged.mp4`
    const named = await keptOriginalsOf([preview(1), preview(1), merged], OWNER)
    expect(m.reads[0]!.ids).toEqual([id(1)])
    expect([...named.keys()]).toEqual([preview(1)])
  })

  it("names none for a job that is gone, in the Trash or not completed (no row answers)", async () => {
    expect((await keptOriginalsOf([preview(1)], OWNER)).size).toBe(0)
  })

  it("leaves a restricted original, and the original of a restricted preview, unnamed", async () => {
    m.jobs = [jobWithOriginal(1), jobWithOriginal(2), jobWithOriginal(3)]
    m.restricted = new Set([original(1), preview(2)])
    const named = await keptOriginalsOf([preview(1), preview(2), preview(3)], OWNER)
    expect([...named.keys()]).toEqual([preview(3)])
  })

  it("names none when the read fails or throws", async () => {
    m.jobs = [jobWithOriginal(1)]
    m.error = { message: "boom" }
    expect((await keptOriginalsOf([preview(1)], OWNER)).size).toBe(0)
    m.error = null
    m.throws = true
    expect((await keptOriginalsOf([preview(1)], OWNER)).size).toBe(0)
  })
})

describe("withKeptOriginals: records", () => {
  it("adds the field only to the records that name one, and leaves the others as they were", async () => {
    m.jobs = [jobWithOriginal(1), jobWithout(2)]
    const records = [
      { kind: "video", url: preview(1) },
      { kind: "video", url: preview(2) },
      { kind: "image", url: "https://cdn.test/images/a.png" },
    ]
    const out = await withKeptOriginals(records, (r) => (r.kind === "video" ? r.url : null), OWNER)
    expect(out[0]).toEqual({ kind: "video", url: preview(1), originalVideoUrl: original(1) })
    expect(out[1]).toBe(records[1])
    expect(out[2]).toBe(records[2])
    expect(m.reads).toHaveLength(1)
  })
})

describe("withListedOriginals: a run's clips and formats", () => {
  it("names each listed video's original in one read, and keeps every other key", async () => {
    m.jobs = [jobWithOriginal(1), jobWithout(2), jobWithOriginal(3)]
    const output = {
      videoUrl: preview(1),
      clips: [{ url: preview(1), title: "One" }, { url: preview(2), title: "Two" }, { url: "https://cdn.test/audio/c.mp3" }],
      formats: [{ format: "9:16", url: preview(3) }],
      failedClips: 0,
    }
    const out = await withListedOriginals(output, OWNER)
    expect(m.reads).toHaveLength(1)
    expect(out).toEqual({
      videoUrl: preview(1),
      clips: [{ url: preview(1), title: "One", originalVideoUrl: original(1) }, { url: preview(2), title: "Two" }, { url: "https://cdn.test/audio/c.mp3" }],
      formats: [{ format: "9:16", url: preview(3), originalVideoUrl: original(3) }],
      failedClips: 0,
    })
    expect(output.clips[0]).toEqual({ url: preview(1), title: "One" })
  })

  it("returns the output itself, with no read, when it holds no list or is no object", async () => {
    const plain = { videoUrl: preview(1), originalVideoUrl: original(1) }
    expect(await withListedOriginals(plain, OWNER)).toBe(plain)
    expect(await withListedOriginals(null, OWNER)).toBeNull()
    expect(await withListedOriginals("x", OWNER)).toBe("x")
    expect(m.reads).toHaveLength(0)
  })

  it("returns the output itself when no listed video keeps an original", async () => {
    m.jobs = [jobWithout(1)]
    const output = { clips: [{ url: preview(1) }] }
    expect(await withListedOriginals(output, OWNER)).toBe(output)
  })

  it("returns the output itself to a reader who does not own the steps' jobs", async () => {
    m.jobs = [jobWithOriginal(1)]
    const output = { clips: [{ url: preview(1) }] }
    expect(await withListedOriginals(output, OTHER)).toBe(output)
  })
})
