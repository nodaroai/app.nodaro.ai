import { describe, it, expect } from "vitest"
import {
  composeSoundHintFromConnections,
  type SoundComposition,
} from "../sound-aggregator.js"
import type { HintGraphContext, HintNodeLike, HintEdgeLike } from "../parameter-prompt-hint.js"

function ctx(nodes: HintNodeLike[], edges: HintEdgeLike[]): HintGraphContext {
  return { nodes, edges }
}

const sunoConsumer = (data: Record<string, unknown> = {}): HintNodeLike => ({
  id: "consumer", type: "suno-generate", data,
})

function audioStyleEdge(sourceId: string): HintEdgeLike {
  return { source: sourceId, target: "consumer", sourceHandle: "out", targetHandle: "audio-style" }
}

function voiceEdge(sourceId: string): HintEdgeLike {
  return { source: sourceId, target: "consumer", sourceHandle: "out", targetHandle: "voice" }
}

describe("composeSoundHintFromConnections — empty cases", () => {
  it("returns empty composition with no edges", () => {
    const out = composeSoundHintFromConnections(sunoConsumer(), "suno-generate", ctx([], []))
    expect(out.text).toBe("")
    expect(out.fields).toEqual({})
    expect(out.warnings).toEqual([])
  })

  it("ignores edges that don't target audio-style", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer(),
      "suno-generate",
      ctx(
        [{ id: "src", type: "music-genre", data: { genre: "electronic" } }],
        [{ source: "src", target: "consumer", targetHandle: "in" }],
      ),
    )
    expect(out.text).toBe("")
  })
})

describe("composeSoundHintFromConnections — Suno Generate", () => {
  it("composes music nodes into text", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: true }),
      "suno-generate",
      ctx(
        [
          { id: "g", type: "music-genre", data: { genre: "electronic", subgenre: "synthwave" } },
          { id: "m", type: "music-mood", data: { energy: "high", emotion: "triumphant" } },
        ],
        [audioStyleEdge("g"), audioStyleEdge("m")],
      ),
    )
    expect(out.text).toContain("synthwave")
    expect(out.text).toContain("triumphant")
    expect(out.warnings).toEqual([])
  })

  it("accepts voice-character nodes (Suno V6 supports vocal description)", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: true }),
      "suno-generate",
      ctx(
        [{ id: "v", type: "voice-character", data: { timbre: "warm", gender: "female", accent: "british-rp" } }],
        [audioStyleEdge("v")],
      ),
    )
    expect(out.text).toContain("warm")
    expect(out.warnings).toEqual([])
  })

  it("extracts voice-character.gender → fields.vocalGender (male)", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: true }),
      "suno-generate",
      ctx(
        [{ id: "v", type: "voice-character", data: { gender: "male", timbre: "deep" } }],
        [audioStyleEdge("v")],
      ),
    )
    expect(out.fields.vocalGender).toBe("male")
  })

  it("extracts voice-character.gender → fields.vocalGender (female)", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: true }),
      "suno-generate",
      ctx(
        [{ id: "v", type: "voice-character", data: { gender: "female" } }],
        [audioStyleEdge("v")],
      ),
    )
    expect(out.fields.vocalGender).toBe("female")
  })

  it("does NOT extract vocalGender for androgynous (Suno's field is binary)", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: true }),
      "suno-generate",
      ctx(
        [{ id: "v", type: "voice-character", data: { gender: "androgynous", timbre: "warm" } }],
        [audioStyleEdge("v")],
      ),
    )
    expect(out.fields.vocalGender).toBeUndefined()
    // Text still includes the description
    expect(out.text).toContain("warm")
  })

  it("composes mixed music + voice nodes for Suno", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: false }),
      "suno-generate",
      ctx(
        [
          { id: "g", type: "music-genre", data: { genre: "rock" } },
          { id: "v", type: "voice-character", data: { gender: "male", timbre: "raspy" } },
          { id: "d", type: "voice-delivery", data: { emotion: "intense" } },
        ],
        [audioStyleEdge("g"), audioStyleEdge("v"), audioStyleEdge("d")],
      ),
    )
    expect(out.text).toMatch(/rock|raspy/)
    expect(out.fields.vocalGender).toBe("male")
    expect(out.warnings).toEqual([])
  })
})

// Regression: the typed-handle split gave suno-generate three pips
// (prompt / audio-style / voice). A descriptive voice-character picker dropped
// onto the "Voice" pip must STILL fold into the output — before, suno had one
// picker handle and "any picker, any pip" worked. The voice pip's persona
// producers (suno-voice / voice-design) carry no prompt hint, so they're
// skipped here and still route to personaId via the input-resolver.
describe("composeSoundHintFromConnections — Suno Generate, voice pip", () => {
  it("folds a voice-character picker wired to the VOICE handle (not just audio-style)", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: false }),
      "suno-generate",
      ctx(
        [{ id: "v", type: "voice-character", data: { timbre: "warm", gender: "female", accent: "british-rp" } }],
        [voiceEdge("v")],
      ),
    )
    expect(out.text).toContain("warm")
    expect(out.fields.vocalGender).toBe("female")
  })

  it("collects pickers from audio-style AND voice pips together", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: false }),
      "suno-generate",
      ctx(
        [
          { id: "g", type: "music-genre", data: { genre: "electronic", subgenre: "synthwave" } },
          { id: "v", type: "voice-character", data: { timbre: "raspy", gender: "male" } },
        ],
        [audioStyleEdge("g"), voiceEdge("v")],
      ),
    )
    expect(out.text).toContain("synthwave")
    expect(out.text).toContain("raspy")
    expect(out.fields.vocalGender).toBe("male")
  })

  it("ignores a suno-voice persona on the voice pip (no hint, no crash)", () => {
    const out = composeSoundHintFromConnections(
      sunoConsumer({ customMode: false }),
      "suno-generate",
      ctx(
        [{ id: "p", type: "suno-voice", data: { voiceId: "abc", personaModel: "voice_persona" } }],
        [voiceEdge("p")],
      ),
    )
    expect(out.text).toBe("")
    expect(out.warnings).toEqual([])
  })
})

describe("composeSoundHintFromConnections — Generate Music (MiniMax)", () => {
  const minimaxConsumer = (data: Record<string, unknown> = { provider: "minimax" }): HintNodeLike => ({
    id: "consumer", type: "generate-music", data,
  })

  it("populates typed fields when provider=minimax", () => {
    const out = composeSoundHintFromConnections(
      minimaxConsumer(),
      "generate-music",
      ctx(
        [
          { id: "g", type: "music-genre", data: { genre: "electronic" } },
          { id: "m", type: "music-mood", data: { emotion: "triumphant" } },
          { id: "i", type: "instrumentation", data: { vocalPresence: "instrumental" } },
        ],
        [audioStyleEdge("g"), audioStyleEdge("m"), audioStyleEdge("i")],
      ),
    )
    expect(out.fields?.genre).toBeTruthy()
    expect(out.fields?.mood).toBeTruthy()
    expect(out.fields?.instrumental).toBe(true)
  })

  it("falls back to prompt-only for non-minimax providers", () => {
    const out = composeSoundHintFromConnections(
      { id: "consumer", type: "generate-music", data: { provider: "musicgen" } },
      "generate-music",
      ctx(
        [{ id: "g", type: "music-genre", data: { genre: "electronic" } }],
        [audioStyleEdge("g")],
      ),
    )
    expect(out.fields?.genre).toBeUndefined()
    expect(out.text).toContain("electronic")
  })

  it("accepts voice nodes (music with vocals benefits from voice description)", () => {
    const out = composeSoundHintFromConnections(
      minimaxConsumer(),
      "generate-music",
      ctx(
        [{ id: "v", type: "voice-character", data: { gender: "female", timbre: "smooth" } }],
        [audioStyleEdge("v")],
      ),
    )
    expect(out.text).toContain("smooth")
    expect(out.fields.vocalGender).toBe("female")
    expect(out.warnings).toEqual([])
  })
})

describe("composeSoundHintFromConnections — Voice Design", () => {
  const voiceConsumer: HintNodeLike = { id: "consumer", type: "voice-design", data: {} }

  it("composes voice nodes into voiceDescription", () => {
    const out = composeSoundHintFromConnections(
      voiceConsumer,
      "voice-design",
      ctx(
        [
          { id: "vc", type: "voice-character", data: { age: "middle-aged", gender: "male", timbre: "warm" } },
          { id: "vd", type: "voice-delivery", data: { archetype: "documentary-narrator", emotion: "reassuring" } },
        ],
        [audioStyleEdge("vc"), audioStyleEdge("vd")],
      ),
    )
    expect(out.text).toContain("warm")
    expect(out.text).toContain("documentary narrator")
    expect(out.fields?.voiceDescription).toBe(out.text)
  })

  it("warns on music nodes", () => {
    const out = composeSoundHintFromConnections(
      voiceConsumer,
      "voice-design",
      ctx(
        [{ id: "g", type: "music-genre", data: { genre: "electronic" } }],
        [audioStyleEdge("g")],
      ),
    )
    expect(out.warnings.length).toBeGreaterThan(0)
  })
})

describe("composeSoundHintFromConnections — Voice Remix", () => {
  const remixConsumer: HintNodeLike = { id: "consumer", type: "voice-remix", data: {} }

  it("composes voice nodes into voiceDescription (mirrors voice-design)", () => {
    const out = composeSoundHintFromConnections(
      remixConsumer,
      "voice-remix",
      ctx(
        [
          { id: "vc", type: "voice-character", data: { age: "young-adult", gender: "female", timbre: "bright" } },
          { id: "vd", type: "voice-delivery", data: { archetype: "friendly-host" } },
        ],
        [audioStyleEdge("vc"), audioStyleEdge("vd")],
      ),
    )
    expect(out.text).toContain("bright")
    expect(out.fields.voiceDescription).toBe(out.text)
    expect(out.warnings).toEqual([])
  })

  it("warns on music nodes (Voice Remix is voice-only)", () => {
    const out = composeSoundHintFromConnections(
      remixConsumer,
      "voice-remix",
      ctx(
        [{ id: "g", type: "music-genre", data: { genre: "electronic" } }],
        [audioStyleEdge("g")],
      ),
    )
    expect(out.text).toBe("")
    expect(out.warnings.length).toBeGreaterThan(0)
    expect(out.warnings[0]).toContain("Voice Remix")
  })
})

describe("composeSoundHintFromConnections — minimax multi-emotion", () => {
  const minimaxConsumer = (): HintNodeLike => ({
    id: "consumer", type: "generate-music", data: { provider: "minimax" },
  })

  it("joins multiple emotions into fields.mood for minimax", () => {
    const out = composeSoundHintFromConnections(
      minimaxConsumer(),
      "generate-music",
      ctx(
        [{ id: "m", type: "music-mood", data: { emotion: ["bittersweet", "mysterious"] } }],
        [audioStyleEdge("m")],
      ),
    )
    expect(out.fields.mood).toContain("bittersweet")
    expect(out.fields.mood).toContain("mysterious")
  })

  it("handles single-string emotion for minimax (back-compat)", () => {
    const out = composeSoundHintFromConnections(
      minimaxConsumer(),
      "generate-music",
      ctx(
        [{ id: "m", type: "music-mood", data: { emotion: "ethereal" } }],
        [audioStyleEdge("m")],
      ),
    )
    expect(out.fields.mood).toContain("ethereal")
  })
})

describe("composeSoundHintFromConnections — Text to Audio", () => {
  it("accepts music nodes, warns on voice nodes", () => {
    const out = composeSoundHintFromConnections(
      { id: "consumer", type: "text-to-audio", data: {} },
      "text-to-audio",
      ctx(
        [
          { id: "g", type: "music-genre", data: { genre: "electronic" } },
          { id: "v", type: "voice-character", data: { timbre: "warm" } },
        ],
        [audioStyleEdge("g"), audioStyleEdge("v")],
      ),
    )
    expect(out.text).toContain("electronic")
    expect(out.warnings.length).toBeGreaterThan(0)
  })
})

describe("composeSoundHintFromConnections — words on Audio Style", () => {
  const picker = { id: "genre", type: "music-genre", data: { genre: "electronic" } }

  it("stand behind what the pickers say, and alone where there is none", () => {
    const beside = composeSoundHintFromConnections(sunoConsumer(), "suno-generate", ctx([picker], [audioStyleEdge("genre")]))
    const both = composeSoundHintFromConnections(sunoConsumer(), "suno-generate", ctx([picker], [audioStyleEdge("genre")]), [" slow strings ", ""])
    expect(both.text).toBe(`${beside.text}, slow strings`)
    expect(composeSoundHintFromConnections(sunoConsumer(), "suno-generate", ctx([], []), ["slow strings"]).text).toBe("slow strings")
  })

  it("describe the voice of a voice step", () => {
    const voice = { id: "consumer", type: "voice-design", data: {} }
    expect(composeSoundHintFromConnections(voice, "voice-design", ctx([], []), ["a warm low voice"]).fields.voiceDescription).toBe("a warm low voice")
  })
})
