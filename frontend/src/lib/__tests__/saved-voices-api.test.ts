/**
 * The editor's calls around a saved designed voice: the list of the account's
 * own voices (with whether a designed voice can be saved here) and the save.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mockGetSession = vi.fn()
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getSession: mockGetSession },
  }),
}))

import { getVoiceCloneList, saveDesignedVoice } from "../api"
import { SAVED_VOICE_REASON_KEY_BY_CODE } from "../api-error-copy"
import { en } from "../i18n/en"
import { useLocaleStore } from "../locale-store"

const JOB = "11111111-2222-4333-8444-555555555555"
const VOICE = { id: "row-1", name: "Narrator", elevenlabsVoiceId: "pNInz6obpgDQGcFmaJgB", source: "design", createdAt: "2026-12-01T10:00:00.000Z" }

function mockFetchJson(data: unknown, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

beforeEach(() => {
  mockGetSession.mockResolvedValue({ data: { session: { access_token: "token" } } })
  useLocaleStore.setState({ locale: "en" })
})

afterEach(() => {
  vi.unstubAllGlobals()
  useLocaleStore.setState({ locale: "en" })
})

describe("getVoiceCloneList", () => {
  it("answers the account's own voices and whether a designed voice can be saved here", async () => {
    const fetchMock = mockFetchJson({ voiceClones: [VOICE], savedVoices: { enabled: true, limit: 2, used: 1 } })
    expect(await getVoiceCloneList()).toEqual({ voiceClones: [VOICE], savedVoices: { enabled: true, limit: 2, used: 1 } })
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/v1\/voice-clones$/)
  })

  it("reads a server older than saved voices as one that cannot save", async () => {
    mockFetchJson({ voiceClones: [VOICE] })
    expect(await getVoiceCloneList()).toEqual({ voiceClones: [VOICE], savedVoices: { enabled: false, limit: 0, used: 0 } })
  })

  it("reads a failed list as no voices and nothing to save", async () => {
    mockFetchJson({ error: { code: "internal_error", message: "boom" } }, 500)
    expect(await getVoiceCloneList()).toEqual({ voiceClones: [], savedVoices: { enabled: false, limit: 0, used: 0 } })
  })
})

describe("saveDesignedVoice", () => {
  it("posts the job and the name, and answers the saved voice", async () => {
    const fetchMock = mockFetchJson(VOICE, 201)
    expect(await saveDesignedVoice(JOB, "Narrator")).toEqual(VOICE)
    const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; body: string }]
    expect(url).toMatch(/\/v1\/voice-clones\/from-design$/)
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ jobId: JOB, name: "Narrator" })
  })

  it("in English, a refusal reads as the server worded it", async () => {
    const message = "You can keep at most 2 saved designed voices. Delete one you no longer use, then save this one."
    mockFetchJson({ error: { code: "limit_reached", message } }, 409)
    await expect(saveDesignedVoice(JOB, "Narrator")).rejects.toThrow(message)
  })

  it("in another language, a refusal reads as the headline and this route's own reason for the code", async () => {
    useLocaleStore.setState({ locale: "de" })
    mockFetchJson({ error: { code: "limit_reached", message: "You can keep at most 2 saved designed voices." } }, 409)
    const failure = (await saveDesignedVoice(JOB, "Narrator").catch((err: unknown) => err)) as Error
    expect(failure.message).toContain("Die Stimme konnte nicht gespeichert werden.")
    expect(failure.message).toContain("Dein Konto hat die Höchstzahl gespeicherter Stimmen erreicht.")
    expect(failure.message).not.toContain("You can keep")
  })

  it("every reason it words a code with is a sentence of the dictionary", () => {
    for (const key of Object.values(SAVED_VOICE_REASON_KEY_BY_CODE)) {
      expect((en as Record<string, string>)[key], key).toBeTruthy()
    }
  })
})
