import { describe, it, expect, vi, beforeEach } from "vitest"

const record = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock("../../providers/kie/suno-track-texts.js", () => ({ readSunoTrackTexts: record.read }))

import { SUNO_REPLACE_SECTION_FALLBACK_TITLE, replaceSectionTexts } from "../suno-replace-section-texts.js"

const REQ = { taskId: "task-1", audioId: "track-2", prompt: "  the new verse  " }

beforeEach(() => {
  vi.clearAllMocks()
  record.read.mockResolvedValue([
    { id: "track-1", title: "Other", lyrics: "other words" },
    { id: "track-2", title: "The Song", lyrics: "[Verse]\nits words" },
  ])
})

describe("replaceSectionTexts", () => {
  it("keeps a request's own title and full lyrics without reading the record", async () => {
    expect(await replaceSectionTexts({ ...REQ, title: " Mine ", fullLyrics: " my words " })).toEqual({ title: "Mine", fullLyrics: "my words" })
    expect(record.read).not.toHaveBeenCalled()
  })

  it("fills what the request left out from the track it edits, read from the task's record", async () => {
    expect(await replaceSectionTexts(REQ)).toEqual({ title: "The Song", fullLyrics: "[Verse]\nits words" })
    expect(record.read).toHaveBeenCalledWith("task-1")
    expect(await replaceSectionTexts({ ...REQ, title: "Mine" })).toEqual({ title: "Mine", fullLyrics: "[Verse]\nits words" })
    expect(await replaceSectionTexts({ ...REQ, fullLyrics: "my words" })).toEqual({ title: "The Song", fullLyrics: "my words" })
  })

  it("a track the record does not describe takes the fallback title and the new section's words", async () => {
    record.read.mockResolvedValueOnce([])
    expect(await replaceSectionTexts(REQ)).toEqual({ title: SUNO_REPLACE_SECTION_FALLBACK_TITLE, fullLyrics: "the new verse" })
  })

  it("a blank title or blank lyrics count as left out", async () => {
    expect(await replaceSectionTexts({ ...REQ, title: "  ", fullLyrics: "" })).toEqual({ title: "The Song", fullLyrics: "[Verse]\nits words" })
  })
})
