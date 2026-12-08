import { describe, it, expect, vi, beforeEach } from "vitest"

const db = vi.hoisted(() => ({ rows: [] as unknown[], error: null as { message: string } | null, calls: [] as Array<[string, unknown]> }))
vi.mock("../supabase.js", () => {
  const builder = {
    select: () => builder,
    in: (col: string, v: unknown) => { db.calls.push([`in:${col}`, v]); return builder },
    eq: (col: string, v: unknown) => { db.calls.push([`eq:${col}`, v]); return Promise.resolve({ data: db.rows, error: db.error }) },
  }
  return { supabase: { from: () => builder } }
})
vi.mock("../config.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config.js")>()
  return { ...actual, config: { ...actual.config, R2_PUBLIC_URL: "https://cdn.test" } }
})

import { mashupSourcesFromRecords, storedTrackOf } from "../suno-mashup-sources.js"

const JOB = "11111111-2222-4333-8444-555555555555"
const USER = "00000000-0000-4000-8000-000000000001"
const FIRST = `https://cdn.test/audios/${JOB}.mp3`
const SECOND = `https://cdn.test/audios/${JOB}-v1.mp3`

const row = (input: Record<string, unknown>, tracks: Array<Record<string, unknown>>, kind = "kie-suno") => ({
  id: JOB,
  provider_kind: kind,
  input_data: input,
  output_data: { sunoTaskId: "task-9", sunoTracks: tracks },
})

beforeEach(() => {
  db.rows = []
  db.error = null
  db.calls = []
})

describe("storedTrackOf", () => {
  it("reads a stored track's job and which of its tracks it is", () => {
    expect(storedTrackOf(FIRST)).toEqual({ jobId: JOB, index: 0 })
    expect(storedTrackOf(SECOND)).toEqual({ jobId: JOB, index: 1 })
  })

  it("says nothing of a link that is not one of ours", () => {
    expect(storedTrackOf("https://elsewhere.example/a.mp3")).toBeUndefined()
    expect(storedTrackOf("https://cdn.test/audios/not-a-job.mp3")).toBeUndefined()
  })
})

describe("mashupSourcesFromRecords", () => {
  it("a song made as an instrumental has no singing", async () => {
    db.rows = [row({ type: "suno-generate", instrumental: true, style: "lofi" }, [{ id: "a", title: "Calm" }])]
    expect(await mashupSourcesFromRecords([FIRST], USER)).toEqual([
      { sings: false, style: { text: "lofi", from: "style" }, title: "Calm", suno: { taskId: "task-9", trackId: "a", lane: "old" } },
    ])
  })

  it("a track that kept its lyrics sings them; each track is read by its place", async () => {
    db.rows = [row({ type: "suno-generate" }, [{ id: "a", lyrics: "first words", tags: "funk" }, { id: "b", lyrics: "second words" }], "kie-suno-market")]
    const [one, two] = await mashupSourcesFromRecords([FIRST, SECOND], USER)
    expect(one).toMatchObject({ sings: true, lyrics: "first words", style: { text: "funk", from: "style" }, suno: { lane: "market" } })
    expect(two).toMatchObject({ sings: true, lyrics: "second words", suno: { trackId: "b" } })
  })

  it("an Add Vocals / Add Instrumental song says nothing of its words, so they are heard, never read off its record", async () => {
    for (const type of ["suno-add-vocals", "suno-add-instrumental"]) {
      db.rows = [row({ type, prompt: "sing it softly", style: "soul" }, [{ id: "a", lyrics: "sing it softly", title: "Take" }])]
      expect((await mashupSourcesFromRecords([FIRST], USER))[0]).toEqual({ style: { text: "soul", from: "style" }, title: "Take" })
    }
  })

  it("a custom-mode song with no kept lyrics carries the lyrics written for it", async () => {
    db.rows = [row({ type: "suno-generate", customMode: true, lyrics: "written words" }, [{ id: "a" }])]
    expect((await mashupSourcesFromRecords([FIRST], USER))[0]).toMatchObject({ writtenLyrics: "written words" })
  })

  it("a description-mode song's prompt is read as its style when it has none of its own", async () => {
    db.rows = [row({ type: "suno-generate", prompt: "a sunny surf song" }, [{ id: "a" }])]
    expect((await mashupSourcesFromRecords([FIRST], USER))[0]).toMatchObject({ style: { text: "a sunny surf song", from: "description" } })
  })

  it("asks only for the person's own rows, and says nothing of a link it cannot place", async () => {
    db.rows = [row({ type: "suno-generate" }, [{ id: "a", lyrics: "x" }])]
    const out = await mashupSourcesFromRecords([FIRST, "https://elsewhere.example/b.mp3"], USER)
    expect(out[1]).toEqual({})
    expect(db.calls).toContainEqual(["eq:user_id", USER])
    expect(db.calls).toContainEqual(["in:id", [JOB]])
  })

  it("reads nothing without a person or a stored link", async () => {
    expect(await mashupSourcesFromRecords([FIRST], undefined)).toEqual([{}])
    expect(await mashupSourcesFromRecords(["https://elsewhere.example/a.mp3"], USER)).toEqual([{}])
    expect(db.calls).toEqual([])
  })

  it("a failed lookup is an error, never read as songs with no singing", async () => {
    db.error = { message: "timeout" }
    await expect(mashupSourcesFromRecords([FIRST], USER)).rejects.toThrow(/Song lookup failed/)
  })
})
