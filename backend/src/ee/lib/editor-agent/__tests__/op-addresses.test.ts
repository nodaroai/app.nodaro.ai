// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/editor-operations.json backend/src/ee/lib/editor-agent/__tests__/fixtures/realistic-project.json
/**
 * No address and no file path in the operations an app sends to the person's
 * editor (`op-addresses.ts`), on both halves: every operation the editor takes,
 * written as an app writes it, passes; every address form, in every kind of
 * field and in keys, and every source key, is refused,
 * named by its path and never repeated back.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { MAX_OPS } from "../keys.js"
import {
  EDITOR_COLON_IDS,
  INLINE_DATA_PATHS,
  ON_VIDEO_TEXT_PATHS,
  ON_VIDEO_TEXT_RULE,
  OPS_WALK_LIMITS,
  OP_REFUSALS,
  checkedOps,
  isLoadable,
  isSourceKey,
  opsAddressProblem,
  opsProblemOfCommand,
  stringProblem,
  type OpsAddressProblem,
} from "../op-addresses.js"
import { hasWebAddressInText } from "../shown-text.js"

type Op = Record<string, unknown> & { op: string }
const read = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8")) as Record<string, unknown>
const FIXTURE = read("editor-operations.json") as { kinds: string[]; benign: Op[] }
const PROJECT = read("realistic-project.json") as { projectJson: { project: { timeline: Record<string, unknown[]> } } }

const problemOf = (op: unknown, options?: Parameters<typeof opsAddressProblem>[1]): OpsAddressProblem | null => opsAddressProblem([op], options)
const clone = <T>(value: T): T => structuredClone(value)

// ── The benign half ──────────────────────────────────────────────────────────

describe("every operation the editor takes, as an app writes it, passes", () => {
  it("the fixture names the editor's 35 operations once each, and has operations of every one", () => {
    expect(FIXTURE.kinds).toHaveLength(35)
    expect(new Set(FIXTURE.kinds).size).toBe(35)
    const used = new Set(FIXTURE.benign.map((op) => op.op))
    expect([...used].sort()).toEqual([...FIXTURE.kinds].sort())
  })

  it("each operation passes alone, and the whole fixture passes in batches of the most a batch holds", () => {
    const refused = FIXTURE.benign.flatMap((op, i) => {
      const problem = problemOf(op)
      return problem ? [`${i} ${op.op}: ${problem.path.join(".")} ${problem.message}`] : []
    })
    expect(refused).toEqual([])
    for (let at = 0; at < FIXTURE.benign.length; at += MAX_OPS) expect(opsAddressProblem(FIXTURE.benign.slice(at, at + MAX_OPS))).toBeNull()
    expect(FIXTURE.benign.length).toBeGreaterThanOrEqual(70)
  })

  it("passes the route's schema as it is", () => {
    expect(checkedOps.safeParse(FIXTURE.benign).success).toBe(true)
  })

  /** A realistic saved project's timeline as an app copies it back: its items (without their source keys), markers, keyframes and transitions. */
  function projectOps(): Op[] {
    const timeline = PROJECT.projectJson.project.timeline
    const items = (timeline.items as Array<Record<string, unknown>>).map((item) => Object.fromEntries(Object.entries(item).filter(([key]) => !isSourceKey(key))))
    const keyframes = (timeline.keyframes as Array<{ itemId: string; properties: Array<{ property: string; keyframes: Array<Record<string, unknown>> }> }>).flatMap(({ itemId, properties }) =>
      properties.flatMap(({ property, keyframes: frames }) => frames.map(({ frame, value, easing, easingConfig }) => ({ op: "addKeyframe", itemId, property, frame, value, easing, easingConfig }))),
    )
    const transitions = (timeline.transitions as Array<Record<string, unknown>>).map(({ leftClipId, rightClipId, durationInFrames, presentation, timing, alignment, properties }) => ({
      op: "addTransition",
      leftClipId,
      rightClipId,
      durationInFrames,
      presentation,
      timing,
      alignment,
      properties,
    }))
    return [
      ...items.map((item) => ({ op: "addItem", item })),
      ...items.map(({ id, ...updates }) => ({ op: "updateItem", id, updates })),
      { op: "addMarkers", markers: timeline.markers },
      ...keyframes,
      ...transitions,
    ] as Op[]
  }

  it("a realistic project's timeline copied back passes, but for two texts of the rule's known limits", () => {
    const ops = projectOps()
    const refused = ops.flatMap((op, i) => {
      const problem = problemOf(op)
      return problem ? [`${op.op} ${problem.path.slice(1).join(".")}`] : []
    })
    // "Title:Main" is a word, a colon and a word, read as a scheme; "Mr.Smith joins us" holds a dotted word, which a label
    // or a line is refused for too. Both are known limits (`ORDINARY` below).
    expect(refused).toEqual(["addItem item.text", "addItem item.text", "updateItem updates.text", "updateItem updates.text"])
    expect(ops.length).toBeGreaterThan(50)
  })
})

// ── The hostile half ─────────────────────────────────────────────────────────

/** Source keys: the editor's own, on its items and its media and project records, and spellings a future field may take. */
const SOURCE_KEYS = [
  "src",
  "audioSrc",
  "thumbnailUrl",
  "reverseConformSrc",
  "reverseConformPreviewSrc",
  "reverseConformPath",
  "reverseConformPreviewPath",
  "reverseConformKey",
  "reverseConformPreviewKey",
  "reverseConformStatus",
  "opfsPath",
  "previewAudioOpfsPath",
  "thumbRelPath",
  "sourceUrl",
  "authorUrl",
  "thumbnail",
  // Spellings a future field may take.
  "preview_src",
  "preview-src",
  "PREVIEW_URL",
  "PosterURL",
  "imageURI",
  "dataUri",
  "linkHref",
  "lottieUrl",
  "fontPath",
  "srcSet",
  "src_set",
  "imageUrls",
  "paths",
  "url",
  "uri",
  "href",
  "path",
  "urlTemplate",
  "srcDoc",
  // Spelled apart, read as one word.
  "reverse_conform_status",
  "thumb-nail",
  "s_r_c",
]

/** Keys the editor writes that look close to those, and must pass. */
const KEYS_THAT_STAY = [
  "source",
  "mediaId",
  "ref",
  "toRef",
  "fileName",
  "pathVertices",
  "pathClosed",
  "trimPathStart",
  "trimPathEnd",
  "trimPathOffset",
  "sourceStart",
  "sourceEnd",
  "sourceDuration",
  "sourceFps",
  "sourceLabel",
  "captionSource",
  "thumbnailId",
  "compositionId",
  "sourceTranscriptUpdatedAt",
  "lutData",
  "lutName",
]

/** Every form of an address or a path, as a value or inside one. */
const ADDRESSES = [
  "https://example.invalid/x.png",
  "http://example.invalid",
  "HTTPS://EXAMPLE.INVALID/X",
  "ftp://example.invalid/x",
  "data:image/png;base64,AAAA",
  "data:application/json,{}",
  "data: text/html,x",
  "blob:https://editor.example.invalid/0b0c",
  "blob:abc",
  "file:///etc/passwd",
  "filesystem:https://example.invalid/temporary/x",
  "javascript:alert(1)",
  "javascript: alert(1)",
  "java\tscript:alert(1)",
  "java\u200Bscript:alert(1)",
  "  javascript:x",
  "ｊａｖａｓｃｒｉｐｔ：ｘ",
  "vbscript:x",
  "custom-app:open",
  "xyz:abc",
  "//example.invalid/x.png",
  "//cdn/x",
  "////example.invalid",
  "／／example.invalid",
  "\\\\example.invalid\\x.png",
  "\\\\server\\share",
  "/\\example.invalid",
  "a\\b",
  "content/other-project/file.mp4",
  "/abs/path",
  "./x",
  "../x",
  "~/x",
  "a/b/c",
  "dir/file.mp4",
  "url(https://example.invalid/x.png)",
  "url(x.png)",
  "URL (x)",
  "%2F%2Fexample.invalid",
  "https%3A//x",
  "&#47;&#47;example.invalid",
  "&sol;&sol;example",
  "javascript&colon;alert(1)",
  "example.com",
  "Visit example.com today",
  "www.example.com",
  "shop.example.com/sale",
  "example。com",
  "example．com",
  "example\u200B.com",
  "a.com.mov",
  "192.168.0.1",
  "10.0.0.1:8080",
  "::1",
  "[::]",
  "2001:db8::1",
  "fe80::1%en0",
  "0x7f000001",
  "0x7f.1",
  "0177.0.0.1",
  "127.1",
  "localhost",
  "see localhost now",
  "localhost:3000",
  "user@host",
  "someone@example.com",
  "mailto:a@b.example",
  "tel:+15550100",
]

/** Where an app may put a string: every kind of field, a future one deep inside an operation, and a key. */
const PLACES: ReadonlyArray<readonly [string, (value: string) => Op, ReadonlyArray<string | number>]> = [
  ["text", (v) => ({ op: "addText", text: v }), ["text"]],
  ["label", (v) => ({ op: "addItem", item: { type: "image", trackId: "track-1", from: 0, durationInFrames: 30, label: v, mediaId: "m-1" } }), ["item", "label"]],
  ["name", (v) => ({ op: "createSequence", name: v, pieces: [{ mediaId: "m-1", sourceStart: 0, sourceEnd: 1 }] }), ["name"]],
  ["id", (v) => ({ op: "updateItem", id: v, updates: { from: 1 } }), ["id"]],
  ["colour", (v) => ({ op: "addText", text: "Hi", color: v }), ["color"]],
  ["font family", (v) => ({ op: "addText", text: "Hi", fontFamily: v }), ["fontFamily"]],
  ["caption cue", (v) => ({ op: "addTranscriptCaptions", mediaId: "m-1", cues: [{ text: "ok", start: 0, end: 1 }, { text: v, start: 1, end: 2 }] }), ["cues", 1, "text"]],
  ["caption word", (v) => ({ op: "addTranscriptCaptions", mediaId: "m-1", cues: [{ text: "ok", start: 0, end: 1, words: [{ text: v, start: 0, end: 1 }] }] }), ["cues", 0, "words", 0, "text"]],
  ["marker label", (v) => ({ op: "addMarkers", markers: [{ frame: 0, label: v }] }), ["markers", 0, "label"]],
  ["effect parameter", (v) => ({ op: "addEffect", itemId: "c-1", gpuEffectType: "gpu-saturation", params: { amount: 1, other: v } }), ["params", "other"]],
  ["the operation's name", (v) => ({ op: v }), ["op"]],
  ["a future field, deep", (v) => ({ op: "updateItem", id: "c-1", updates: { future: { list: [{ inner: [v] }] } } }), ["updates", "future", "list", 0, "inner", 0]],
  ["an unknown operation's field", (v) => ({ op: "somethingNew", payload: { value: v } }), ["payload", "value"]],
]

describe("every address form is refused, in every kind of field and in keys, named by its path and never repeated", () => {
  it("every address form, in every place", () => {
    const passed: string[] = []
    for (const address of ADDRESSES) {
      for (const [place, build, path] of PLACES) {
        // The operation's name is at most 64 characters (the schema): longer names are refused before this reads them.
        const problem = problemOf(build(address))
        if (!problem) {
          passed.push(`${place}: ${JSON.stringify(address)}`)
          continue
        }
        expect(problem.path, `${place}: ${JSON.stringify(address)}`).toEqual([0, ...path])
        expect(problem.message, address).not.toContain(address.trim())
      }
    }
    expect(passed).toEqual([])
  })

  it("every address form as a key, at the top and deep: refused and named by the object holding it", () => {
    for (const address of ADDRESSES) {
      expect(problemOf({ op: "updateItem", id: "c-1", updates: { textOverrides: { [address]: "Sale" } } })?.path, address).toEqual([0, "updates", "textOverrides"])
      expect(problemOf({ op: "addItem", [address]: 1 })?.path, address).toEqual([0])
      const deep = problemOf({ op: "x", a: [{ b: { [address]: true } }] })
      expect(deep, address).toEqual({ path: [0, "a", 0, "b"], message: OP_REFUSALS.addressInKey })
    }
  })

  it("every source key is refused whatever it holds, even nothing or a bare file name", () => {
    for (const key of SOURCE_KEYS) {
      expect(isSourceKey(key), key).toBe(true)
      for (const value of ["https://example.invalid/x.mp4", "secret.mp4", "", "content/other-project/file.mp4", 0, true, null, { nested: "x" }]) {
        expect(problemOf({ op: "updateItem", id: "c-1", updates: { [key]: value } }), `${key}=${JSON.stringify(value)}`).toEqual({ path: [0, "updates", key], message: OP_REFUSALS.sourceKey })
        expect(problemOf({ op: "addItem", item: { type: "video", trackId: "t-1", from: 0, durationInFrames: 1, label: "x", [key]: value } })?.path).toEqual([0, "item", key])
        expect(problemOf({ op: "somethingNew", deep: [{ deeper: { [key]: value } }] })?.path).toEqual([0, "deep", 0, "deeper", key])
      }
    }
    for (const key of KEYS_THAT_STAY) expect(isSourceKey(key), key).toBe(false)
  })

  it("a batch of source keys and addresses is refused, each at its field", () => {
    const sent = [
      { op: "addItem", item: { type: "image", trackId: "track-1", from: 0, durationInFrames: 150, label: "logo", src: "https://example.invalid/x.mp4" } },
      { op: "updateItem", id: "clip-1", updates: { mediaId: "", src: "https://example.invalid/y.png" } },
      { op: "updateItem", id: "clip-2", updates: { isReversed: true, reverseConformStatus: "ready", reverseConformPreviewSrc: "https://example.invalid/r.mp4", reverseConformPath: "content/other-project/file.mp4" } },
      { op: "addItem", item: { type: "lottie", trackId: "track-1", from: 0, durationInFrames: 30, label: "a", src: "data:application/json,{}", frameRate: 30, totalFrames: 30 } },
      { op: "updateItem", id: "clip-3", updates: { audioSrc: "https://example.invalid/a.mp3" } },
      { op: "updateItem", id: "clip-4", updates: { thumbnailUrl: "https://example.invalid/t.png" } },
    ]
    expect(sent.map((op) => problemOf(op)?.path)).toEqual([
      [0, "item", "src"],
      [0, "updates", "src"],
      [0, "updates", "reverseConformStatus"],
      [0, "item", "src"],
      [0, "updates", "audioSrc"],
      [0, "updates", "thumbnailUrl"],
    ])
    expect(opsAddressProblem(sent)?.path).toEqual([0, "item", "src"])
  })

  it("a refusal never repeats what was refused", () => {
    for (const address of ADDRESSES) {
      const parsed = checkedOps.safeParse([{ op: "addText", text: address }])
      expect(parsed.success).toBe(false)
      const said = JSON.stringify(parsed.error?.issues.map(({ path, message }) => ({ path, message })))
      if (address.trim().length > 3) expect(said, address).not.toContain(address.trim())
    }
  })
})

// ── Ordinary text, with its verdict ──────────────────────────────────────────

/**
 * Ordinary text and its verdict: true when it may stand in an operation. The
 * refused ones are the rule's known limits, listed in the public docs (the API
 * reference, "The operations of an edit"); each is written another way there.
 */
const ORDINARY: ReadonlyArray<readonly [string, boolean]> = [
  ["Welcome to the show", true],
  ["Dr. Jones", true],
  ["e.g. the intro", true],
  ["U.S.A.", true],
  ["$1,299.00", true],
  ["12:30", true],
  ["16:9 / 9:16", true],
  ["Chapter 2: The Return", true],
  ["24/7", true],
  ["1/2/2024", true],
  ["and/or", true],
  ["w/o", true],
  ["x86/64", true],
  ["Q&A", true],
  ["AT&T", true],
  ["@handle", true],
  ["#hashtag", true],
  ["100%", true],
  ["C++ and C#", true],
  ["Web3.0", true],
  ["0123456789", true],
  ["intro.mov", true],
  ["take.2.mov", true],
  ["שלום, מה שלומכם?", true],
  ["今日はいい天気ですね。", true],
  ["오늘 날씨가 좋네요!", true],
  // Known limits.
  ["Title:Main", false],
  ["re:invent", false],
  ["Mr.Smith", false],
  ["St.Louis", false],
  ["Node.js", false],
  ["interview.final.mov", false],
  ["clip.backup.mov", false],
  ["a.m./p.m.", false],
  ["S/M/L", false],
  ["H.264/HEVC", false],
  ["Intro // Outro", false],
  ["¯\\_(ツ)_/¯", false],
  ["meet@noon", false],
  ["run it on localhost", false],
  ["Type::Name", false],
  ["127.5", false],
  ["0x1F", false],
  ["2.0.1.3", false],
  ["ありがとう。Thanks", false],
]

describe("ordinary text", () => {
  it.each(ORDINARY)("%j stands: %s", (text, stands) => {
    expect(stringProblem(text) === null).toBe(stands)
  })

  it("even read the looser way an on-video text could be, a word, a colon and a word, and //, are still refused", () => {
    for (const text of ["Title:Main", "re:invent", "Intro // Outro", "¯\\_(ツ)_/¯"]) expect(stringProblem(text, "loadable-only"), text).not.toBeNull()
    for (const text of ["Mr.Smith", "Visit example.com", "S/M/L", "meet@noon"]) expect(stringProblem(text, "loadable-only"), text).toBeNull()
  })
})

// ── The rules, one by one ────────────────────────────────────────────────────

/** Forms that load, each one only a URL parser's reading finds: what the on-video text could never hold, however it is read. */
const LOADABLE = [
  "javascript: alert(1)",
  " javascript: alert(1)",
  "\u0001data: text/html,x",
  "data: text/html,x",
  "javascript\n:alert(1)",
  "java\tscript\t: x",
  "/\u200B/cdn/x",
  "%2F%2Fcdn%2Fx",
  "javascript%3Aalert(1)",
  "&#106;avascript&#58;alert(1)",
  "&sol;&sol;cdn",
  "ｊａｖａｓｃｒｉｐｔ：ｘ",
  "blob:x",
  "u\u200Brl(x)",
]

describe("the reading of a string", () => {
  it("finds every form that loads, as a URL parser reads it", () => {
    for (const text of LOADABLE) {
      expect(isLoadable(text), JSON.stringify(text)).toBe(true)
      expect(stringProblem(text), JSON.stringify(text)).toBe(OP_REFUSALS.address)
      expect(stringProblem(text, "loadable-only"), JSON.stringify(text)).toBe(OP_REFUSALS.address)
    }
  })

  it("the editor's own colon ids are no scheme, matched whole; anything else around them is", () => {
    for (const id of ["effect:gpu-saturation:abc123:amount", "effect:gpu-temperature:92276658-1e27-41c0-8a6a-63ec24ede6a4:amount", "pathVertex:3:inX", "s:headline", "s:Title Text"]) {
      expect(EDITOR_COLON_IDS.some((shape) => shape.test(id)), id).toBe(true)
      expect(stringProblem(id), id).toBeNull()
    }
    for (const near of ["effect:a:b:c/../x", "effect:a:b", "s:evil.com", "s://x", "pathVertex:1:inX extra:y", "xeffect:a:b:c"]) expect(stringProblem(near), near).not.toBeNull()
  })

  it("times, ratios and a colon followed by a space are not schemes", () => {
    for (const text of ["12:30", "Starts at 10:00", "16:9", "Note: hi", "Chapter 2: The Return", "3:45 PM", "Q: why?"]) expect(isLoadable(text), text).toBe(false)
  })

  it("a slash in ordinary text is not a path; a path is", () => {
    for (const text of ["24/7", "9/11", "1/2/2024", "50%/50%", "0.5/1", "and/or", "A/B", "km/h", "Q1/Q2", "1080p/4K", "w/ friends", "Intro / Outro", "(A/B)", "東京/大阪", "rgb(0 0 0/50%)", "oklch(50% 0 0deg / 12%)"]) {
      expect(stringProblem(text), text).toBeNull()
    }
    for (const text of ["a/b/c", "/x", "./x", "../x", "dir/file.mp4", "content/other-project", "videos/clip_1", "S/M/L", "x//y", "a∕b∕c"]) expect(stringProblem(text), text).not.toBeNull()
  })

  it("a web address is refused with the platform's own explanation for text it shows", () => {
    expect(stringProblem("Visit example.com")).toBe(OP_REFUSALS.webAddress)
    expect(stringProblem("Visit example.com")).toMatch(/^no web address/)
    expect(stringProblem("intro.mov")).toBeNull()
  })

  it("the web-address reading is skipped only where it could find nothing: no full stop, colon or look-alike dot", () => {
    const corpus = [...ADDRESSES, ...FIXTURE.benign.flatMap(function strings(value: unknown): string[] {
      if (typeof value === "string") return [value]
      if (Array.isArray(value)) return value.flatMap(strings)
      if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => [k, ...strings(v)])
      return []
    })]
    for (const text of corpus) {
      if (hasWebAddressInText(text)) expect(/[.:。··۔ꓸ∙⋅‧・⸱⸳܁܂⸼꘎᛫⸰]/u.test(text.normalize("NFKC")), text).toBe(true)
    }
  })

  it("an IPv4 address written as one hex number or with hex or octal parts is refused; plain numbers are not", () => {
    for (const text of ["0x7f000001", "0x7f.1", "0177.0.0.1", "go to 0x7f.0.0.1 now", "127.1", "127.0.1"]) expect(stringProblem(text), text).not.toBeNull()
    for (const text of ["0123456789", "call 0712345670", "007", "01.02.2024", "v1.2.3", "127.5 km", "2130706433 views"]) expect(stringProblem(text), text).toBeNull()
  })
})

// ── On-video text: the one decision point ────────────────────────────────────

describe("on-video text: the one place the rule could be loosened", () => {
  it("is strict: a caption naming a domain is refused", () => {
    expect(ON_VIDEO_TEXT_RULE).toBe("strict")
    expect(problemOf({ op: "addText", text: "Visit example.com" })).toEqual({ path: [0, "text"], message: OP_REFUSALS.webAddress })
  })

  /** One operation per declared on-video text path, the text at it (`*` read as index 0, or a key). */
  function atEveryOnVideoPath(text: string): Array<[string, Op]> {
    return Object.entries(ON_VIDEO_TEXT_PATHS).flatMap(([kind, patterns]) =>
      patterns.map((pattern): [string, Op] => {
        const build = (segments: readonly string[]): unknown => {
          if (segments.length === 0) return text
          const [head, ...rest] = segments
          if (head === "*") return pattern[pattern.indexOf("*") - 1]?.endsWith("Overrides") ? { k1: build(rest) } : [build(rest)]
          return { [head!]: build(rest) }
        }
        return [`${kind} ${pattern.join(".")}`, { op: kind, ...(build(pattern) as object) }]
      }),
    )
  }

  it("loosened, it lets a bare domain stand in exactly the declared on-video texts, and nowhere else", () => {
    for (const [where, op] of atEveryOnVideoPath("Visit example.com")) {
      expect(problemOf(op), where).not.toBeNull()
      expect(problemOf(op, { onVideoText: "loadable-only" }), where).toBeNull()
    }
    // Not on-video text: a marker's label, an item's label, a sequence's name, an unknown field.
    for (const op of [
      { op: "addMarkers", markers: [{ frame: 0, label: "Visit example.com" }] },
      { op: "addItem", item: { label: "Visit example.com" } },
      { op: "createSequence", name: "Visit example.com", pieces: [] },
      { op: "updateItem", id: "x", updates: { subtitle: "Visit example.com" } },
      { op: "addText", future: { text: "Visit example.com" } },
    ]) {
      expect(problemOf(op, { onVideoText: "loadable-only" }), JSON.stringify(op)).not.toBeNull()
    }
  })

  it("loosened, it still refuses there everything that loads", () => {
    for (const loads of ["https://example.com", "//example.com/x", "\\\\server\\x", "url(x.png)", "javascript:x", "blob:x", "data:x", ...LOADABLE]) {
      for (const [where, op] of atEveryOnVideoPath(loads)) expect(problemOf(op, { onVideoText: "loadable-only" }), `${where} ${loads}`).toEqual(expect.objectContaining({ message: OP_REFUSALS.address }))
    }
  })
})

// ── Inline data ──────────────────────────────────────────────────────────────

describe("a LUT's colour table, inline", () => {
  const lut = "AAAA//8A/wD///8AAP//AAD/AP///wAA//8AAP8A/////w=="
  it("passes as base64 at exactly the declared paths, and nowhere else", () => {
    for (const [kind, patterns] of Object.entries(INLINE_DATA_PATHS)) expect(patterns.length, kind).toBeGreaterThan(0)
    expect(problemOf({ op: "addEffect", itemId: "c", effect: { type: "gpu-effect", gpuEffectType: "gpu-lut", params: { lutData: lut } } })).toBeNull()
    expect(problemOf({ op: "addEffect", itemId: "c", gpuEffectType: "gpu-lut", params: { lutData: lut } })).toBeNull()
    expect(problemOf({ op: "updateItem", id: "c", updates: { effects: [{ id: "fx", enabled: true, effect: { type: "gpu-effect", gpuEffectType: "gpu-lut", params: { lutData: lut } } }] } })).toBeNull()
    expect(problemOf({ op: "addEffect", itemId: "c", params: { other: lut } })?.path).toEqual([0, "params", "other"])
    expect(problemOf({ op: "addMarkers", lutData: lut })?.path).toEqual([0, "lutData"])
  })

  it("passes only as whole base64 not starting with a slash, up to its own limit", () => {
    // Anything else there is read as every string is: plain text passes ("AAA"), an address or a path does not.
    expect(problemOf({ op: "addEffect", itemId: "c", params: { lutData: "AAA" } })).toBeNull()
    for (const bad of ["//8AAA==", "/AAA", "https://x", "AAA:AAA=", "AA.AAAAA"]) expect(problemOf({ op: "addEffect", itemId: "c", params: { lutData: bad } }), bad).not.toBeNull()
    const big = "A".repeat(OPS_WALK_LIMITS.dataChars)
    expect(problemOf({ op: "addEffect", itemId: "c", params: { lutData: big } })).toBeNull()
    expect(problemOf({ op: "addEffect", itemId: "c", params: { lutData: `${big}AAAA` } })?.message).toBe(OP_REFUSALS.stringTooLong)
  })
})

// ── Limits ───────────────────────────────────────────────────────────────────

describe("the walk's limits", () => {
  it("refuses nesting past its depth, and reads the depth it allows", () => {
    const nested = (levels: number): unknown => {
      let value: unknown = "x"
      for (let i = 0; i < levels; i++) value = [value]
      return value
    }
    // The operation is level 0: a list at level 31 is opened (its string at 32 read), a list at level 32 is not.
    expect(problemOf({ op: "x", a: nested(OPS_WALK_LIMITS.depth - 1) })).toBeNull()
    expect(problemOf({ op: "x", a: nested(OPS_WALK_LIMITS.depth) })?.message).toBe(OP_REFUSALS.tooDeep)
    expect(problemOf({ op: "x", a: nested(100_000) })?.message).toBe(OP_REFUSALS.tooDeep)
  })

  it("refuses a batch past its count of values", () => {
    expect(problemOf({ op: "x", a: new Array(OPS_WALK_LIMITS.values - 3).fill(0) })).toBeNull()
    expect(problemOf({ op: "x", a: new Array(OPS_WALK_LIMITS.values).fill(0) })).toEqual({ path: [0], message: OP_REFUSALS.tooManyValues })
  })

  it("refuses a string or a key past its length, without reading it", () => {
    expect(problemOf({ op: "addText", text: "a".repeat(OPS_WALK_LIMITS.stringChars) })).toBeNull()
    expect(problemOf({ op: "addText", text: "a".repeat(OPS_WALK_LIMITS.stringChars + 1) })).toEqual({ path: [0, "text"], message: OP_REFUSALS.stringTooLong })
    expect(problemOf({ op: "x", ["k".repeat(OPS_WALK_LIMITS.keyChars)]: 1 })).toBeNull()
    expect(problemOf({ op: "x", ["k".repeat(OPS_WALK_LIMITS.keyChars + 1)]: 1 })).toEqual({ path: [0], message: OP_REFUSALS.keyTooLong })
  })

  it("refuses a batch past its characters in all, and past what it reads", () => {
    const texts = (count: number, make: (i: number) => string) => ({ op: "addMarkers", markers: Array.from({ length: count }, (_, i) => make(i)) })
    // The same short text read once: only its size counts.
    expect(problemOf(texts(OPS_WALK_LIMITS.totalChars / 8 - 3, () => "abcdefgh"))).toBeNull()
    expect(problemOf(texts(OPS_WALK_LIMITS.totalChars / 8 + 1, () => "abcdefgh"))).toEqual({ path: [0], message: OP_REFUSALS.tooMuchText })
    // Different texts are each read: past the read budget, refused.
    expect(problemOf(texts(OPS_WALK_LIMITS.readChars / 8 + 1, (i) => `t${i.toString(36).padStart(7, "0")}`))).toEqual({ path: [0], message: OP_REFUSALS.tooMuchToRead })
  })
})

// ── Random operations ────────────────────────────────────────────────────────

/** A small seeded generator (mulberry32): the same seed builds the same operations. */
function random(seed: number) {
  let s = seed >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

/** The benign vocabulary: every key and string of the fixture (no source key among them), and the numbers and flags it uses. */
const VOCABULARY = (() => {
  const keys = new Set<string>()
  const strings = new Set<string>()
  const walk = (value: unknown): void => {
    if (typeof value === "string") strings.add(value)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) (keys.add(k), walk(v))
  }
  FIXTURE.benign.forEach(walk)
  return { keys: [...keys].filter((k) => k !== "op"), strings: [...strings].filter((s) => !(s.length % 4 === 0 && /^[A-Za-z0-9+]/.test(s) && s.includes("//"))) }
})()

function randomOp(r: ReturnType<typeof random>): Op {
  const value = (depth: number): unknown => {
    const roll = r.int(depth > 5 ? 4 : 7)
    if (roll === 0) return r.pick(VOCABULARY.strings)
    if (roll === 1) return r.next() * 1000
    if (roll === 2) return r.next() < 0.5
    if (roll === 3) return null
    if (roll === 4) return Array.from({ length: r.int(4) }, () => value(depth + 1))
    return Object.fromEntries(Array.from({ length: 1 + r.int(4) }, () => [r.pick(VOCABULARY.keys), value(depth + 1)]))
  }
  return { op: r.pick(FIXTURE.kinds), ...(value(0) as object) } as Op
}

/** Plants `planted` at a random place in `op`: as a value (replacing one), or as a key; answers the path the refusal must name. */
function plant(op: Op, r: ReturnType<typeof random>, planted: { value?: string; key?: string; sourceKey?: string }): Array<string | number> {
  const containers: Array<{ at: Array<string | number>; node: Record<string, unknown> | unknown[] }> = []
  const collect = (node: unknown, at: Array<string | number>) => {
    if (Array.isArray(node)) {
      containers.push({ at, node })
      node.forEach((v, i) => collect(v, [...at, i]))
    } else if (node && typeof node === "object") {
      containers.push({ at, node: node as Record<string, unknown> })
      for (const [k, v] of Object.entries(node)) collect(v, [...at, k])
    }
  }
  collect(op, [])
  const { at, node } = r.pick(containers)
  if (planted.value !== undefined) {
    if (Array.isArray(node)) {
      node.push(planted.value)
      return [...at, node.length - 1]
    }
    const key = `planted${r.int(1000)}`
    node[key] = planted.value
    return [...at, key]
  }
  const key = planted.key ?? planted.sourceKey!
  const target = Array.isArray(node) ? ((node[node.push({}) - 1] as Record<string, unknown>)) : node
  const targetAt = Array.isArray(node) ? [...at, node.length - 1] : at
  target[key] = r.int(2) === 0 ? "x" : { inner: 1 }
  return planted.sourceKey ? [...targetAt, key] : targetAt
}

describe("random operations", () => {
  const SEEDS = 600

  it("built only from the benign vocabulary always pass", () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = random(seed)
      const ops = Array.from({ length: 1 + r.int(5) }, () => randomOp(r))
      expect(opsAddressProblem(ops), `seed ${seed}: ${JSON.stringify(ops)}`).toBeNull()
    }
  })

  it("with an address planted as a value, an address planted as a key, or a source key planted, anywhere, are always refused there", () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = random(seed * 7919)
      const ops = Array.from({ length: 1 + r.int(4) }, () => randomOp(r))
      const index = r.int(ops.length)
      const kind = r.int(3)
      const address = r.pick(ADDRESSES)
      const op = clone(ops[index]!)
      const path = plant(op, r, kind === 0 ? { value: address } : kind === 1 ? { key: address } : { sourceKey: r.pick(SOURCE_KEYS) })
      // The operation's name is the one field `plant` never replaces; it stays benign.
      const sent = ops.map((o, i) => (i === index ? op : o))
      const problem = opsAddressProblem(sent)
      expect(problem, `seed ${seed * 7919}: ${JSON.stringify(op)}`).not.toBeNull()
      expect(problem!.path, `seed ${seed * 7919}`).toEqual([index, ...path])
      if (address.trim().length > 3) expect(problem!.message).not.toContain(address.trim())
    }
  })
})

// ── The relay's reading ──────────────────────────────────────────────────────

describe("what the relay reads before a command is published", () => {
  it("reads the operations a command carries, and a show's edit's, every time, whatever read them before", () => {
    const hostile = [{ op: "updateItem", id: "c", updates: { src: "https://example.invalid/x" } }]
    expect(opsProblemOfCommand({ label: "x", ops: hostile })).toBe(`args.ops.0.updates.src: ${OP_REFUSALS.sourceKey}`)
    expect(opsProblemOfCommand({ edit: { label: "x", ops: hostile } })).toBe(`args.edit.ops.0.updates.src: ${OP_REFUSALS.sourceKey}`)
    expect(opsProblemOfCommand({ ops: "not a list" })).toMatch(/^args\.ops: /)
    expect(opsProblemOfCommand({ batchId: "b_1" })).toBeNull()
    const parsed = checkedOps.parse(clone(FIXTURE.benign.slice(0, 10)))
    expect(opsProblemOfCommand({ ops: parsed })).toBeNull()
    // A list the schema passed and something changed afterwards, in place or by adding to it: read again, and refused.
    ;(parsed[0] as Record<string, unknown>).src = "https://example.invalid/x"
    expect(opsProblemOfCommand({ ops: parsed })).toBe(`args.ops.0.src: ${OP_REFUSALS.sourceKey}`)
    expect(opsProblemOfCommand({ ops: [...parsed.slice(1), ...hostile] })).toBe(`args.ops.9.updates.src: ${OP_REFUSALS.sourceKey}`)
  })
})
