import { describe, it, expect, vi, afterEach } from "vitest"
import { resolveDirectVoiceId, stripAudioTags, isKnownPremadeVoiceRef, directElevenLabsTTS } from "../direct-tts.js"

vi.mock("../../../lib/config.js", () => ({
  config: { ELEVENLABS_API_KEY: "test-key" },
  // surface-profile.ts (reached via the B4c policy-owned default-voice fallback)
  // calls these; default false → unrestricted → the fallback is Rachel as before.
  isBusiness: () => false,
  isCloud: () => false,
}))

describe("resolveDirectVoiceId", () => {
  it("maps known premade voice names to ElevenLabs UUIDs", () => {
    expect(resolveDirectVoiceId("Rachel")).toBe("21m00Tcm4TlvDq8ikWAM")
    expect(resolveDirectVoiceId("George")).toBe("JBFqnCBsd6RMkjVDRZzb")
    expect(resolveDirectVoiceId("Bill")).toBe("pqHfZKP75CvOlQylNhV4")
    // B4c: Adam + Harry are premade voices whose catalog voice_id is a UUID, so
    // they lacked a name→id entry — the policy-owned default returns a NAME, so
    // the name must resolve on the direct API too.
    expect(resolveDirectVoiceId("Adam")).toBe("pNInz6obpgDQGcFmaJgB")
    expect(resolveDirectVoiceId("Harry")).toBe("SOYHLrjzK2X1ezoPC6cr")
  })

  it("passes through anything that isn't a known name (UUIDs, custom voices)", () => {
    expect(resolveDirectVoiceId("21m00Tcm4TlvDq8ikWAM")).toBe("21m00Tcm4TlvDq8ikWAM")
    expect(resolveDirectVoiceId("custom-uuid-here")).toBe("custom-uuid-here")
  })

  it("defaults to Rachel's UUID when voice is undefined", () => {
    expect(resolveDirectVoiceId(undefined)).toBe("21m00Tcm4TlvDq8ikWAM")
  })
})

describe("stripAudioTags", () => {
  it("removes bracketed audio tags and collapses whitespace", () => {
    expect(stripAudioTags("Hello [laughs] world")).toBe("Hello world")
    expect(stripAudioTags("[whispers] secret [pause] ok")).toBe("secret ok")
  })

  it("leaves text without tags unchanged", () => {
    expect(stripAudioTags("Plain sentence.")).toBe("Plain sentence.")
  })
})

describe("isKnownPremadeVoiceRef", () => {
  it("recognizes premade names and their UUIDs", () => {
    expect(isKnownPremadeVoiceRef("Rachel")).toBe(true)
    expect(isKnownPremadeVoiceRef("21m00Tcm4TlvDq8ikWAM")).toBe(true)
  })
  it("rejects unknown ids (library voices, clones, arbitrary strings)", () => {
    expect(isKnownPremadeVoiceRef("V55PLkF0YuZYdHsom49R")).toBe(false)
    expect(isKnownPremadeVoiceRef("My Clone")).toBe(false)
  })
})

describe("directElevenLabsTTS", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function audioResponse(): Response {
    return new Response(new ArrayBuffer(4), { status: 200 })
  }

  it("omits voice_settings when the caller sets no sliders (voice's stored settings apply)", async () => {
    const calls: Array<{ url: string; body?: unknown }> = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return audioResponse()
    }))

    await directElevenLabsTTS("hi", "Aaa111Bbb222Ccc333Dd", undefined, { allowDefaultVoiceFallback: false })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toContain("/v1/text-to-speech/Aaa111Bbb222Ccc333Dd")
    expect((calls[0]!.body as Record<string, unknown>).voice_settings).toBeUndefined()
  })

  it("merges explicit sliders over the voice's stored settings (keeps speaker boost)", async () => {
    const calls: Array<{ url: string; body?: unknown }> = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url)
      calls.push({ url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (u.endsWith("/settings")) {
        return new Response(JSON.stringify({
          stability: 0.3, similarity_boost: 0.9, style: 0.2, use_speaker_boost: true, speed: 1,
        }), { status: 200 })
      }
      return audioResponse()
    }))

    await directElevenLabsTTS("hi", "Ddd444Eee555Fff666Gg", undefined, { speed: 1.1 })

    const tts = calls.find((c) => c.url.includes("/v1/text-to-speech/"))!
    expect((tts.body as { voice_settings: unknown }).voice_settings).toEqual({
      stability: 0.3, similarity_boost: 0.9, style: 0.2, use_speaker_boost: true, speed: 1.1,
    })
  })

  it("falls back to Rachel on voice_not_found ONLY when allowDefaultVoiceFallback is set (an internal pipeline)", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url)
      urls.push(u)
      if (u.includes("Ggg777Hhh888Iii999Jj")) {
        return new Response(JSON.stringify({ detail: { status: "voice_not_found" } }), { status: 404 })
      }
      return audioResponse()
    }))

    await directElevenLabsTTS("hi", "Ggg777Hhh888Iii999Jj", undefined, { allowDefaultVoiceFallback: true })
    expect(urls.some((u) => u.includes("21m00Tcm4TlvDq8ikWAM"))).toBe(true)
  })

  it("never falls back for a library or custom voice, even where the fallback is on; a premade-typed guess still does", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url)
      urls.push(u)
      if (u.includes("Ttt333Uuu444Vvv555Ww")) {
        return new Response(JSON.stringify({ detail: { status: "voice_not_found" } }), { status: 404 })
      }
      return audioResponse()
    }))
    for (const voiceType of ["library", "custom"] as const) {
      await expect(
        directElevenLabsTTS("hi", "Ttt333Uuu444Vvv555Ww", undefined, { allowDefaultVoiceFallback: true, voiceType }),
      ).rejects.toThrow(/was not found. It may have been removed/)
    }
    expect(urls.some((u) => u.includes("21m00Tcm4TlvDq8ikWAM"))).toBe(false)
    await directElevenLabsTTS("hi", "Ttt333Uuu444Vvv555Ww", undefined, { allowDefaultVoiceFallback: true, voiceType: "premade" })
    expect(urls.some((u) => u.includes("21m00Tcm4TlvDq8ikWAM"))).toBe(true)
  })

  it("fails loudly on voice_not_found for user-picked voices (no fallback flag)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ detail: { status: "voice_not_found" } }), { status: 404 }),
    ))

    await expect(
      directElevenLabsTTS("hi", "Kkk000Lll111Mmm222Nn", undefined, undefined),
    ).rejects.toThrow(/was not found. It may have been removed/)
  })

  it("aborts and throws a named timeout error when the TTS generation call hangs", async () => {
    vi.useFakeTimers()
    try {
      // A fetch that only settles when the abort signal fires (mimics real fetch).
      vi.stubGlobal("fetch", vi.fn((_url: string, opts?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))
        }),
      ))

      const pending = directElevenLabsTTS("hi", "Ooo333Ppp444Qqq555Rr", undefined, undefined)
      const assertion = expect(pending).rejects.toThrow("ElevenLabs TTS timed out after 300s")
      await vi.advanceTimersByTimeAsync(300_000)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })

  it("doesn't fail the main TTS call when fetchStoredVoiceSettings times out (falls back to API defaults)", async () => {
    vi.useFakeTimers()
    try {
      const calls: Array<{ url: string; body?: unknown }> = []
      vi.stubGlobal("fetch", vi.fn((url: string, opts?: { signal?: AbortSignal; body?: unknown }) => {
        const u = String(url)
        if (u.endsWith("/settings")) {
          // Never resolves on its own — only rejects when the caller's timeout aborts it.
          return new Promise((_resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))
          })
        }
        calls.push({ url: u, body: opts?.body ? JSON.parse(String(opts.body)) : undefined })
        return Promise.resolve(audioResponse())
      }))

      // Explicit slider forces the fetchStoredVoiceSettings lookup.
      const pending = directElevenLabsTTS("hi", "Sss666Ttt777Uuu888Vv", undefined, { speed: 1.1 })
      await vi.advanceTimersByTimeAsync(15_000)
      await pending

      expect(calls).toHaveLength(1)
      // Stored-settings lookup failed silently (timeout, not error) → merge falls back to
      // API defaults, not stored values — same semantic as any other lookup failure.
      expect((calls[0]!.body as { voice_settings: Record<string, unknown> }).voice_settings).toEqual({
        stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1.1,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it("normalizes a 639-3 languageCode to 639-1 before it reaches the wire", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    })
    vi.stubGlobal("fetch", fetchMock)

    await directElevenLabsTTS("shalom", "Rachel", "elevenlabs-v3", { languageCode: "heb" })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.language_code).toBe("he")
  })

  // Byte-identity pin: a plain ISO 639-1 code on a non-multilingual model
  // must reach the wire unchanged.
  it("passes a two-letter languageCode through unchanged on elevenlabs-turbo", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    })
    vi.stubGlobal("fetch", fetchMock)

    await directElevenLabsTTS("hi", "Rachel", "elevenlabs-turbo", { languageCode: "en" })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.language_code).toBe("en")
  })

  it("omits language_code entirely on elevenlabs-multilingual", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    })
    vi.stubGlobal("fetch", fetchMock)

    await directElevenLabsTTS("hola", "Rachel", "elevenlabs-multilingual", { languageCode: "spa" })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body).not.toHaveProperty("language_code")
  })
})
