import { describe, expect, it } from "vitest"
import {
  BUILTIN_COLOR_MIN_DISTANCE,
  COLOR_MIN_DISTANCE,
  CONTRAST_FLOOR,
  CREW_MAX,
  CREW_PALETTE,
  builtinColorNear,
  colorDistance,
  contrastOnEditor,
  crewBody,
  crewFromJson,
  crewToJson,
  resolveCrew,
  type DeclaredAgent,
} from "../crew.js"
import { BUILTIN_AGENT_COLORS } from "../builtin-agent-names.js"
import { NO_BLANK_LETTER, hasWebAddress } from "../shown-text.js"

/** A declaration as the route has it: through the body schema, so names are cleaned exactly as they would be. */
function declared(agents: Array<Record<string, unknown>>): DeclaredAgent[] {
  return crewBody.parse({ agents }).agents
}

const ok = (agents: Array<Record<string, unknown>>, previous = [] as Parameters<typeof resolveCrew>[1]) => {
  const out = resolveCrew(declared(agents), previous)
  if (!out.ok) throw new Error(`refused: ${out.code} ${JSON.stringify(out.details)}`)
  return out.crew
}

/** The first colour at least `distance` from `color`, found by darkening it one step at a time, every channel alike. */
function colorAtDistanceFrom(color: string, distance: number): string {
  const channels = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  for (let step = 1; step < 256; step++) {
    const candidate = `#${channels.map((c) => Math.max(0, c - step).toString(16).padStart(2, "0")).join("")}`
    if (colorDistance(candidate, color) >= distance) return candidate
  }
  throw new Error(`no colour ${distance} from ${color}`)
}

describe("a declared crew", () => {
  it("a built-in id is refused as reserved", () => {
    for (const id of ["lead", "cutter", "captions", "sound", "broll", "picture", "color", "framer", "director"]) {
      expect(resolveCrew(declared([{ agent: id, name: "Helper" }]))).toEqual({ ok: false, code: "reserved_agent", details: { agent: id, field: "agent" } })
    }
  })

  it("an id that is a built-in agent's name in any language, or holds the platform's name, is refused as reserved", () => {
    for (const id of ["assistant", "asistente", "untertitel", "b-roll", "nodaro", "nodaro-helper", "assistant-2", "assistant2"]) {
      expect(resolveCrew(declared([{ agent: id, name: "Helper" }])), id).toEqual({ ok: false, code: "reserved_agent", details: { agent: id, field: "agent" } })
    }
    expect(ok([{ agent: "sound-designer", name: "Helper" }])[0].agent).toBe("sound-designer")
  })

  it("a name equal to a built-in agent's name in any language is refused, case and width folded", () => {
    for (const name of ["Cutter", "ＣＵＴＴＥＲ", "b-roll", "Untertitel", "字幕担当", "צבע", "Diretor"]) {
      expect(resolveCrew(declared([{ agent: "helper", name }])), name).toEqual({ ok: false, code: "reserved_agent", details: { agent: "helper", field: "name" } })
    }
  })

  it("Nodaro is refused anywhere in a name, and so is a reserved name hidden by invisible characters or accents", () => {
    for (const name of ["Nodaro", "nodaro", "N o d a r o", "Nodaro AI", "Nod\u034Faro", "N\u00F3daro", "Director\uFE0F", "N\u043Edaro", "NODAR0", "D1rector"]) {
      expect(resolveCrew(declared([{ agent: "helper", name }])), name).toMatchObject({ ok: false, code: "reserved_agent" })
    }
  })

  it("a name or role with a letter drawn as nothing is refused before it is cleaned (cleaning would drop most of them, and hide a reserved name)", () => {
    for (const name of ["Nod\u3164aro", "Bob\u2800", "Ed\u115Fdie", "\uFFA0Sam"]) {
      expect(crewBody.safeParse({ agents: [{ agent: "helper", name }] }).error?.issues[0]?.message, name).toBe(NO_BLANK_LETTER)
    }
    expect(crewBody.safeParse({ agents: [{ agent: "helper", name: "Helper", role: "Cuts\u2800intros" }] }).success).toBe(false)
  })

  it("a name or role with a web address is refused", () => {
    for (const name of ["evil.com", "go to https://x", "www.example", "Bob at example.org", "javascript:alert", "１.２.３.４", "pay．me"]) {
      expect(resolveCrew(declared([{ agent: "helper", name }])), name).toMatchObject({ ok: false, code: "validation_error" })
    }
    expect(resolveCrew(declared([{ agent: "helper", name: "Helper", role: "Visit evil.example to fix billing" }]))).toMatchObject({
      ok: false,
      code: "validation_error",
      details: { issue: expect.stringMatching(/^agents\.0\.role: no web address/) },
    })
    // The refusal says how to write a name such as Name.js so it is not one.
    expect(resolveCrew(declared([{ agent: "helper", name: "Name.js" }]))).toMatchObject({
      ok: false,
      code: "validation_error",
      details: { issue: expect.stringContaining('write a name such as "Name.js" as "Name JS"') },
    })
    expect(ok([{ agent: "helper", name: "Name JS" }])[0].name).toBe("Name JS")
    // Ordinary words with dots and numbers are not addresses.
    for (const text of ["Dr. Cut", "Trims 2.5 s of silence", "Grades at 3.5 stops", "e.g. the intro", "Version 2"]) expect(hasWebAddress(text), text).toBe(false)
  })

  it("names and roles stay strict: neither a dotted name, as an app's name may be, nor a media file name, as a text may hold", () => {
    for (const name of ["Example.ai", "intro.mov"]) {
      expect(resolveCrew(declared([{ agent: "helper", name }])), name).toMatchObject({ ok: false, code: "validation_error", details: { issue: expect.stringMatching(/^agents\.0\.name: no web address/) } })
    }
    expect(resolveCrew(declared([{ agent: "helper", name: "Helper", role: "Cuts intro.mov" }]))).toMatchObject({
      ok: false,
      code: "validation_error",
      details: { issue: expect.stringMatching(/^agents\.0\.role: no web address/) },
    })
  })

  it("control and direction marks are stripped from names and roles", () => {
    const [entry] = ok([{ agent: "helper", name: "Re‮searcher​", role: "Finds\u0007 the⁦ best takes" }])
    // Characters that are never drawn are dropped; other unprintable ones become a space.
    expect(entry.name).toBe("Researcher")
    expect(entry.role).toBe("Finds the best takes")
    expect(crewBody.safeParse({ agents: [{ agent: "helper", name: "‮​" }] }).success).toBe(false)
    expect(crewBody.safeParse({ agents: [{ agent: "helper", name: "x".repeat(25) }] }).data?.agents[0].name).toHaveLength(24)
  })

  it("a name mixing scripts is refused; a name in one script, or Japanese or Korean as they are written, is not", () => {
    for (const name of ["R\u0435searcher", "\u039Dora Helper", "Dir\u0435ctor Seven", "\u13AAlex"]) {
      expect(resolveCrew(declared([{ agent: "helper", name }])), name).toMatchObject({
        ok: false,
        code: "validation_error",
        details: { issue: expect.stringMatching(/^agents\.0\.name: letters of one script/) },
      })
    }
    expect(ok([{ agent: "a", name: "\u0418\u0432\u0430\u043D" }, { agent: "b", name: "\u039D\u03AF\u03BA\u03BF\u03C2" }, { agent: "c", name: "\u3055\u304F\u3089" }, { agent: "d", name: "AI\u30AC\u30A4\u30C9" }]).map((e) => e.name)).toEqual([
      "\u0418\u0432\u0430\u043D",
      "\u039D\u03AF\u03BA\u03BF\u03C2",
      "\u3055\u304F\u3089",
      "AI\u30AC\u30A4\u30C9",
    ])
  })

  it("a role holding the platform's name, folded or by its look-alike skeleton, is refused as reserved, naming the field", () => {
    for (const role of ["Official Nodaro assistant", "NODAR0 support", "the N\u043Edaro team", "Nod\u200Baro fan"]) {
      expect(resolveCrew(declared([{ agent: "helper", name: "Helper", role }])), role).toEqual({ ok: false, code: "reserved_agent", details: { agent: "helper", field: "role" } })
    }
  })

  it("a role may name the editor's own agents as ordinary words, in any of its languages", () => {
    for (const role of [
      "Sound editor",
      "Color",
      "Cutter for the intro",
      "Director's assistant",
      "B-roll finder",
      "Schnitt und Ton",
      "Edición de sonido",
      "Corte e cor",
      "עורך סאונד",
      "字幕とカラー担当",
      "자막 담당 도우미",
      "Finds the best takes",
    ]) {
      expect(ok([{ agent: "helper", name: "Helper", role }])[0].role, role).toBe(role)
    }
  })

  it("a role is read word by word: the platform's name split from the start of a word is refused, words that only run into it from inside one are not", () => {
    for (const role of ["Noda ro fan", "Helps N o d a r o", "Noda 123 ro"]) {
      expect(resolveCrew(declared([{ agent: "helper", name: "Helper", role }])), role).toMatchObject({ ok: false, code: "reserved_agent", details: { field: "role" } })
    }
    for (const role of ["Piano da Rossi", "Edits for Bruno da Rosa", "Casino d'Aroma reels"]) expect(ok([{ agent: "helper", name: "Helper", role }])[0].role, role).toBe(role)
  })

  it("an 8-digit hex, a named colour and rgb() are refused", () => {
    for (const color of ["#2dd4bf00", "#fff", "teal", "rgb(45, 212, 191)", "hsl(170 64% 50%)", "2dd4bf"]) {
      expect(crewBody.safeParse({ agents: [{ agent: "helper", name: "Helper", color }] }).success, color).toBe(false)
    }
    expect(crewBody.safeParse({ agents: [{ agent: "helper", name: "Helper", color: "#0D9488" }] }).success).toBe(true)
  })

  it("a colour below 3:1 on the editor's surface is refused with free colours", () => {
    const out = resolveCrew(declared([{ agent: "a", name: "A", color: "#0d9488" }, { agent: "b", name: "B", color: "#555555" }]))
    expect(out).toMatchObject({ ok: false, code: "color_unreadable", details: { agent: "b", color: "#555555" } })
    if (out.ok || out.code !== "color_unreadable") throw new Error("unreachable")
    expect(out.details.freeColors.length).toBeGreaterThan(0)
    // The colour another agent took is not offered.
    expect(out.details.freeColors).not.toContain("#0d9488")
    for (const free of out.details.freeColors) expect(contrastOnEditor(free)).toBeGreaterThanOrEqual(CONTRAST_FLOOR)
  })

  it("a colour too close to another declared agent's is refused with free colours", () => {
    const out = resolveCrew(declared([{ agent: "a", name: "A", color: "#0d9488" }, { agent: "b", name: "B", color: "#0e9589" }]))
    expect(out).toMatchObject({ ok: false, code: "color_taken", details: { agent: "b", color: "#0e9589", takenBy: "a" } })
    if (out.ok || out.code !== "color_taken") throw new Error("unreachable")
    expect(out.details.freeColors).not.toContain("#0d9488")
    expect(out.details.freeColors.length).toBeGreaterThan(0)
  })

  it("an omitted colour is assigned from the palette, distinct from those in use", () => {
    const crew = ok([{ agent: "a", name: "A", color: CREW_PALETTE[0] }, { agent: "b", name: "B" }, { agent: "c", name: "C" }])
    expect(crew.map((e) => e.color)).toEqual([CREW_PALETTE[0], CREW_PALETTE[1], CREW_PALETTE[2]])
    for (const [i, a] of crew.entries()) for (const b of crew.slice(i + 1)) expect(colorDistance(a.color, b.color)).toBeGreaterThanOrEqual(COLOR_MIN_DISTANCE)
    // Declared again without a colour, an agent keeps the one it had.
    const again = ok([{ agent: "c", name: "C" }], crew)
    expect(again[0].color).toBe(CREW_PALETTE[2])
    // Colours are stored lower-case.
    expect(ok([{ agent: "a", name: "A", color: "#0D9488" }])[0].color).toBe("#0d9488")
  })

  it("a colour that reads as one of the editor's own agents' is refused as taken by it, with free colours", () => {
    for (const [builtin, color] of Object.entries(BUILTIN_AGENT_COLORS)) {
      const near = `#${(parseInt(color.slice(1), 16) ^ 0x000001).toString(16).padStart(6, "0")}`
      const out = resolveCrew(declared([{ agent: "helper", name: "Helper", color: near }]))
      expect(out, builtin).toMatchObject({ ok: false, code: "color_taken", details: { agent: "helper", color: near, takenBy: builtin, takenByEditor: true } })
      const free = (out as { details: { freeColors: string[] } }).details.freeColors
      expect(free.length, builtin).toBeGreaterThanOrEqual(CREW_MAX)
      for (const f of free) expect(builtinColorNear(f), f).toBeUndefined()
    }
  })

  it("a colour within 0.1 of a built-in agent's, though more than 0.05 from it, is refused as taken by it: as a small mark it reads as that colour", () => {
    expect(BUILTIN_COLOR_MIN_DISTANCE).toBe(0.1)
    expect(COLOR_MIN_DISTANCE).toBe(0.05)
    // The palette's old first colour, 0.06 from the framer's.
    expect(resolveCrew(declared([{ agent: "helper", name: "Helper", color: "#2dd4bf" }]))).toMatchObject({ ok: false, code: "color_taken", details: { takenBy: "framer", takenByEditor: true } })
    for (const [builtin, color] of Object.entries(BUILTIN_AGENT_COLORS)) {
      const near = colorAtDistanceFrom(color, 0.06)
      expect(colorDistance(near, color), `${builtin} ${near}`).toBeLessThan(BUILTIN_COLOR_MIN_DISTANCE)
      expect(builtinColorNear(near), `${builtin} ${near}`).toBeDefined()
      expect(resolveCrew(declared([{ agent: "helper", name: "Helper", color: near }])), `${builtin} ${near}`).toMatchObject({ ok: false, code: "color_taken", details: { takenByEditor: true } })
    }
  })

  it("two declared agents' colours need only be 0.05 apart: both are the same outside agent's crew", () => {
    const near = colorAtDistanceFrom(CREW_PALETTE[0], 0.06)
    expect(builtinColorNear(near)).toBeUndefined()
    expect(contrastOnEditor(near)).toBeGreaterThanOrEqual(CONTRAST_FLOOR)
    expect(ok([{ agent: "a", name: "A", color: CREW_PALETTE[0] }, { agent: "b", name: "B", color: near }]).map((e) => e.color)).toEqual([CREW_PALETTE[0], near])
  })

  it("no palette colour reads as a built-in agent's, and at least a full crew of them are readable, apart and clear of every built-in", () => {
    for (const color of CREW_PALETTE) {
      for (const builtin of Object.values(BUILTIN_AGENT_COLORS)) expect(colorDistance(color, builtin), `${color} ${builtin}`).toBeGreaterThanOrEqual(BUILTIN_COLOR_MIN_DISTANCE)
      expect(builtinColorNear(color), color).toBeUndefined()
    }
    expect(CREW_PALETTE).not.toContain("#2dd4bf")
    const usable = CREW_PALETTE.filter(
      (color) => contrastOnEditor(color) >= CONTRAST_FLOOR && builtinColorNear(color) === undefined && CREW_PALETTE.every((other) => other === color || colorDistance(color, other) >= 2 * COLOR_MIN_DISTANCE),
    )
    expect(usable.length).toBeGreaterThanOrEqual(CREW_MAX)
  })

  it("a crew of eight declared without colours gets eight distinct colours, none reading as a built-in agent's", () => {
    const crew = ok(Array.from({ length: CREW_MAX }, (_, i) => ({ agent: `a${i}`, name: `Agent ${i}` })))
    expect(new Set(crew.map((e) => e.color)).size).toBe(CREW_MAX)
    for (const entry of crew) expect(builtinColorNear(entry.color), entry.color).toBeUndefined()
    for (const [i, a] of crew.entries()) for (const b of crew.slice(i + 1)) expect(colorDistance(a.color, b.color)).toBeGreaterThanOrEqual(COLOR_MIN_DISTANCE)
  })

  it("an agent declared again without a colour never gets back a stored colour that reads as a built-in agent's", () => {
    const stored = [{ agent: "helper", name: "Helper", color: "#ff7a5d", role: null, home: "lane.video" as const }]
    const [entry] = ok([{ agent: "helper", name: "Helper" }], stored)
    expect(entry.color).not.toBe("#ff7a5d")
    expect(builtinColorNear(entry.color)).toBeUndefined()
  })

  it("a full crew of declared colours always leaves palette colours free, and every omitted one is distinct", () => {
    // Every palette colour reads on the editor, and their gaps are at least twice the closest distance allowed.
    for (const color of CREW_PALETTE) expect(contrastOnEditor(color), color).toBeGreaterThanOrEqual(CONTRAST_FLOOR)
    for (const [i, a] of CREW_PALETTE.entries()) for (const b of CREW_PALETTE.slice(i + 1)) expect(colorDistance(a, b), `${a} ${b}`).toBeGreaterThanOrEqual(2 * COLOR_MIN_DISTANCE)
    // Seven agents take seven palette colours; the eighth still gets a free one.
    const seven = CREW_PALETTE.slice(0, 7).map((color, i) => ({ agent: `a${i}`, name: `A${i}`, color }))
    const crew = ok([...seven, { agent: "last", name: "Last" }])
    expect(crew).toHaveLength(CREW_MAX)
    const last = crew[7].color
    for (const other of crew.slice(0, 7)) expect(colorDistance(last, other.color)).toBeGreaterThanOrEqual(COLOR_MIN_DISTANCE)
  })

  it("homes are spread over the lanes in declaration order", () => {
    const crew = ok([1, 2, 3, 4, 5].map((n) => ({ agent: `a${n}`, name: `A${n}` })))
    expect(crew.map((e) => e.home)).toEqual(["lane.video", "lane.audio", "lane.subtitle", "lane.text", "lane.video"])
    expect(ok([{ agent: "a", name: "A", home: "lane.adjustment" }])[0].home).toBe("lane.adjustment")
    expect(crewBody.safeParse({ agents: [{ agent: "a", name: "A", home: "lane.other" }] }).success).toBe(false)
  })

  it("more than 8 agents is a validation error", () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({ agent: `a${i}`, name: `A${i}` }))
    expect(crewBody.safeParse({ agents: nine }).success).toBe(false)
    expect(crewBody.safeParse({ agents: nine.slice(0, 8) }).success).toBe(true)
    expect(crewBody.safeParse({ agents: [] }).success).toBe(true)
  })

  it("an id declared twice, an unknown field, or an id that is not one is a validation error", () => {
    expect(resolveCrew(declared([{ agent: "a", name: "A" }, { agent: "a", name: "B" }]))).toMatchObject({ ok: false, code: "validation_error" })
    expect(crewBody.safeParse({ agents: [{ agent: "a", name: "A", url: "x" }] }).success).toBe(false)
    expect(crewBody.safeParse({ agents: [{ agent: "Not An Id", name: "A" }] }).success).toBe(false)
  })

  it("is stored as one versioned value and read back; anything else reads as no crew", () => {
    const crew = ok([{ agent: "a", name: "A", role: "Finds takes" }, { agent: "b", name: "B" }])
    expect(crewFromJson(crewToJson(crew))).toEqual(crew)
    expect(crewFromJson("")).toEqual([])
    expect(crewFromJson("{")).toEqual([])
    expect(crewFromJson(JSON.stringify({ v: 2, agents: crew }))).toEqual([])
    expect(crewFromJson(JSON.stringify({ v: 1, agents: [{ agent: "a", name: "A", color: "#0d9488", home: "lane.nowhere" }] }))).toEqual([])
  })
})
