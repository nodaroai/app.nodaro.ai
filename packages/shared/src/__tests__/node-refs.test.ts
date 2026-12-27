import {
  NODE_REF_PATTERN,
  RESOLVED_AT_MOST,
  extractReferencedLabels,
  nodeRefTokens,
  replaceNodeRefTokens,
  resolveNodeRefs,
  parseNodeRef,
  unresolvedRefTokens,
  REFERENCE_HANDLE_MAP,
  referenceModalityForHandle,
  wiredVideoStart,
} from "../node-refs.js"

// ---------------------------------------------------------------------------
// NODE_REF_PATTERN
// ---------------------------------------------------------------------------
describe("NODE_REF_PATTERN", () => {
  it("matches {text} references", () => {
    const matches = Array.from("hello {World} foo".matchAll(NODE_REF_PATTERN))
    expect(matches).toHaveLength(1)
    expect(matches[0][1]).toBe("World")
  })

  it("matches multiple refs in one string", () => {
    const matches = Array.from("{A} and {B}".matchAll(NODE_REF_PATTERN))
    expect(matches).toHaveLength(2)
    expect(matches[0][1]).toBe("A")
    expect(matches[1][1]).toBe("B")
  })

  it("does not match empty braces {}", () => {
    const matches = Array.from("{}".matchAll(NODE_REF_PATTERN))
    expect(matches).toHaveLength(0)
  })
})

describe("nodeRefTokens and replaceNodeRefTokens", () => {
  const PARTS = ["{", "}", "{}", "a", " ", "||", "{A}", "{b || c}", "\n", "@kira:1", "{image:1}"]
  const TEXTS = Array.from({ length: 2_000 }, (_, seed) => Array.from({ length: 1 + (seed % 9) }, (_, i) => PARTS[(seed * 7 + i * i * 13 + Math.floor(seed / 11) * i) % PARTS.length]).join(""))

  it("find and replace what the pattern does", () => {
    const replacer = (token: string, body: string) => `<${body.length}:${token}>`
    for (const text of TEXTS) {
      expect([...nodeRefTokens(text)].map((m) => [m.index, m[0], m[1]]), text).toEqual([...text.matchAll(NODE_REF_PATTERN)].map((m) => [m.index, m[0], m[1]]))
      expect(replaceNodeRefTokens(text, replacer), text).toBe(text.replace(NODE_REF_PATTERN, replacer))
    }
  })

  it("take a text of a million open brackets in a moment", () => {
    const open = "{".repeat(1_000_000)
    const names = { resolvable: new Set<string>(), known: new Set<string>() }
    expect([...nodeRefTokens(open)]).toEqual([])
    expect([...extractReferencedLabels(`{A} ${open}`)]).toEqual(["a"])
    expect(unresolvedRefTokens(`{A} ${open}`, names)).toEqual(["A"])
    expect(resolveNodeRefs(`{A} ${open}`, new Map([["a", "dog"]]))).toBe(`dog ${open}`)
  })
})

// ---------------------------------------------------------------------------
// resolveNodeRefs
// ---------------------------------------------------------------------------
describe("resolveNodeRefs", () => {
  it("stops a text whose names lead back to itself, or on to ever more names, at the most a text may be", () => {
    const itself = new Map([["a", "{a} and {a} and {a} and {a} and {a} and {a} and {a}"]])
    const onward = new Map(Array.from({ length: 11 }, (_, i): [string, string] => [`n${i}`, i === 10 ? "word" : `{n${i + 1}} `.repeat(8)]))
    for (const [text, map] of [["{a}", itself], ["{n0}", onward]] as const) {
      const resolved = resolveNodeRefs(text, map)
      expect(resolved.length).toBeGreaterThan(1_000_000)
      expect(resolved.length).toBeLessThanOrEqual(RESOLVED_AT_MOST)
    }
  })

  it("still replaces every name of a long text", () => {
    const words = "word ".repeat(200_000)
    expect(resolveNodeRefs("{Story}, {Story} and {End}", new Map([["story", words], ["end", "{Last}"], ["last", "done"]]))).toBe(`${words}, ${words} and done`)
  })

  it("resolves a simple ref", () => {
    const map = new Map([["My Node", "hello"]])
    expect(resolveNodeRefs("{My Node}", map)).toBe("hello")
  })

  it("resolves multiple refs", () => {
    const map = new Map([
      ["A", "alpha"],
      ["B", "beta"],
    ])
    expect(resolveNodeRefs("{A} and {B}", map)).toBe("alpha and beta")
  })

  it("does not replace reserved variables", () => {
    const reserved = ["name", "description", "userPrompt", "assetDescriptions", "outputCount"]
    const map = new Map(reserved.map((v) => [v, "REPLACED"]))
    for (const v of reserved) {
      expect(resolveNodeRefs(`{${v}}`, map)).toBe(`{${v}}`)
    }
  })

  it("leaves missing refs unchanged", () => {
    const map = new Map([["Known", "yes"]])
    expect(resolveNodeRefs("{Unknown}", map)).toBe("{Unknown}")
  })

  it("resolves nested refs across passes", () => {
    const map = new Map([
      ["A", "{B}"],
      ["B", "final"],
    ])
    expect(resolveNodeRefs("{A}", map)).toBe("final")
  })

  it("stops after max 10 passes on circular refs", () => {
    const map = new Map([
      ["A", "{B}"],
      ["B", "{A}"],
    ])
    // Circular: A -> B -> A -> B -> ... stops after 10 iterations
    const result = resolveNodeRefs("{A}", map)
    // After 10 passes the result will alternate between {A} and {B}.
    // The important thing is it terminates and returns one of those.
    expect(["{A}", "{B}"]).toContain(result)
  })

  it("trims whitespace in labels", () => {
    const map = new Map([["My Node", "trimmed"]])
    expect(resolveNodeRefs("{ My Node }", map)).toBe("trimmed")
  })

  it("returns text unchanged with an empty map", () => {
    const map = new Map<string, string>()
    expect(resolveNodeRefs("{Anything}", map)).toBe("{Anything}")
  })

  it("returns text unchanged when there are no refs", () => {
    const map = new Map([["A", "alpha"]])
    expect(resolveNodeRefs("no refs here", map)).toBe("no refs here")
  })
})

// ---------------------------------------------------------------------------
// parseNodeRef
// ---------------------------------------------------------------------------
describe("parseNodeRef", () => {
  it("splits on the first || and trims both sides", () => {
    expect(parseNodeRef("person || man")).toEqual({ name: "person", fallback: "man" })
    expect(parseNodeRef("person||man")).toEqual({ name: "person", fallback: "man" })
    expect(parseNodeRef("person     || ")).toEqual({ name: "person", fallback: "" })
    expect(parseNodeRef("p || a || b")).toEqual({ name: "p", fallback: "a || b" })
  })
  it("returns null fallback when there is no ||", () => {
    expect(parseNodeRef("person")).toEqual({ name: "person", fallback: null })
    expect(parseNodeRef("p|man")).toEqual({ name: "p|man", fallback: null }) // single pipe is literal
  })
  it("handles a degenerate empty name", () => {
    expect(parseNodeRef("|| man")).toEqual({ name: "", fallback: "man" })
  })
})

// ---------------------------------------------------------------------------
// resolveNodeRefs — {name || default} fallback
// ---------------------------------------------------------------------------
describe("resolveNodeRefs with fallback", () => {
  it("uses the connected node output over the fallback", () => {
    expect(resolveNodeRefs("a {person || man} b", new Map([["person", "dog"]]))).toBe("a dog b")
  })
  it("uses the fallback when the node is absent", () => {
    expect(resolveNodeRefs("a {person || man} b", new Map())).toBe("a man b")
  })
  it("falls back to empty for {person || } when absent (fallback !== null, not truthiness)", () => {
    expect(resolveNodeRefs("a {person || } b", new Map())).toBe("a  b")
  })
  it("falls back when the connected node output is empty (maps drop empty → absent)", () => {
    // Empty outputs are never inserted into the label→output map, so an empty-but-connected
    // node is indistinguishable from absent and the fallback fires.
    expect(resolveNodeRefs("a {person || man} b", new Map())).toBe("a man b")
  })
  it("leaves {name} literal when absent and there is no ||", () => {
    expect(resolveNodeRefs("a {person} b", new Map())).toBe("a {person} b")
  })
  it("leaves a reserved var with a fallback untouched", () => {
    expect(resolveNodeRefs("{name || x}", new Map())).toBe("{name || x}")
  })
})

// ---------------------------------------------------------------------------
// REFERENCE_HANDLE_MAP / referenceModalityForHandle
//
// SINGLE SOURCE OF TRUTH for reference-handle aliases. Both the legacy single-
// name ids and the canonical Generate Video ids must resolve to the same
// modality so positional `{image:N}` / `{video:N}` / `{audio:N}` token counts
// cover every handle the editor can produce.
// ---------------------------------------------------------------------------
describe("REFERENCE_HANDLE_MAP", () => {
  it("maps both legacy and canonical handle families to the same resolved-input keys", () => {
    expect(REFERENCE_HANDLE_MAP).toEqual({
      references: "referenceImageUrls",
      "reference-videos": "referenceVideoUrls",
      "reference-audio": "referenceAudioUrls",
      imageReferences: "referenceImageUrls",
      videoReferences: "referenceVideoUrls",
      audioReferences: "referenceAudioUrls",
      videoReference: "referenceVideoUrls",
    })
  })
})

describe("referenceModalityForHandle", () => {
  it("resolves all 6 reference handles to their modality (legacy + canonical aliases)", () => {
    // Legacy / i2v single-name ids
    expect(referenceModalityForHandle("references")).toBe("image")
    expect(referenceModalityForHandle("reference-videos")).toBe("video")
    expect(referenceModalityForHandle("reference-audio")).toBe("audio")
    // Canonical Generate Video ids — the alias that was silently uncounted
    expect(referenceModalityForHandle("imageReferences")).toBe("image")
    expect(referenceModalityForHandle("videoReferences")).toBe("video")
    expect(referenceModalityForHandle("audioReferences")).toBe("audio")
    // Generate Image's / Modify Image's one video reference (decided 2026-12-23)
    expect(referenceModalityForHandle("videoReference")).toBe("video")
  })

  it("returns null for a non-reference handle", () => {
    expect(referenceModalityForHandle("prompt")).toBeNull()
    expect(referenceModalityForHandle("startFrame")).toBeNull()
    expect(referenceModalityForHandle("audio")).toBeNull() // single-image-frame audio handle, NOT a ref array
    expect(referenceModalityForHandle("")).toBeNull()
  })

  it("returns null for null / undefined", () => {
    expect(referenceModalityForHandle(null)).toBeNull()
    expect(referenceModalityForHandle(undefined)).toBeNull()
  })
})

describe("wiredVideoStart: what a Generate Video node's run starts from", () => {
  const into = (targetHandle: string | null, target = "video") => [{ target, targetHandle }]
  const startOf = (...handles: Array<string | null>) => wiredVideoStart(handles.flatMap((h) => into(h)), "video")

  it("a wire into a frame input, or into its older id, is a frame, whatever else is wired", () => {
    for (const handle of ["startFrame", "endFrame", "image"]) {
      expect(startOf(handle), handle).toBe("frame")
      expect(startOf("imageReferences", "prompt", handle), handle).toBe("frame")
    }
  })

  it("a reference image or an asset alone is images", () => {
    for (const handle of ["imageReferences", "references", "assets"]) expect(startOf(handle, "prompt"), handle).toBe("images")
  })

  it("anything else is text: no wire, a prompt, a clip or sound reference, another node's frame", () => {
    expect(startOf()).toBe("text")
    for (const handle of ["prompt", "videoReferences", "audioReferences", null]) expect(startOf(handle), String(handle)).toBe("text")
    expect(wiredVideoStart(into("startFrame", "other"), "video")).toBe("text")
  })

  it("is not known with no edges given, or no node named", () => {
    expect(wiredVideoStart(undefined, "video")).toBeUndefined()
    expect(wiredVideoStart(into("startFrame"), undefined)).toBeUndefined()
  })
})
