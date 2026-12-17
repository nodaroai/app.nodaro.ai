// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/editor-operations.json backend/src/ee/lib/editor-agent/__tests__/fixtures/realistic-project.json backend/src/ee/lib/editor-agent/__tests__/fixtures/ordinary-captions.json
/**
 * No address and no file path in the operations an app sends to the person's
 * editor (`op-addresses.ts`, `op-text-rules.ts`), on both halves: every
 * operation the editor takes, written as an app writes it, passes, and so does
 * an ordinary transcript drawn as captions; every address form, in every kind
 * of field and in keys, and every source key, is refused, named by its path
 * and never repeated back. On-video text is read for what could load only.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { MAX_OPS } from "../keys.js"
import {
  EDITOR_COLON_IDS,
  ID_SHAPE,
  INLINE_DATA_PATHS,
  LUT_EXTENSIONS,
  LUT_NAME_PATHS,
  ON_VIDEO_TEXT_PATHS,
  ON_VIDEO_TEXT_RULE,
  OPS_MAX_PROBLEMS,
  OPS_WALK_LIMITS,
  OP_REFUSALS,
  RESERVED_NAMES,
  checkedOps,
  idValueProblem,
  isIdKey,
  isLoadable,
  isLoadableOnVideo,
  isSourceKey,
  onVideoProblem,
  opsAddressProblem,
  opsAddressProblems,
  opsProblemOfCommand,
  stringProblem,
  type OpsAddressProblem,
} from "../op-addresses.js"
import { hasWebAddressInText } from "../shown-text.js"

type Op = Record<string, unknown> & { op: string }
const read = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8")) as Record<string, unknown>
const FIXTURE = read("editor-operations.json") as { kinds: string[]; benign: Op[] }
const PROJECT = read("realistic-project.json") as { projectJson: { project: { timeline: Record<string, unknown[]> } } }
const CAPTIONS = read("ordinary-captions.json") as { genres: Record<string, string[]> }
/** The strict reading's verdict, as a string or null. */
const strictly = (text: string): string | null => stringProblem(text)?.message ?? null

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

  it("each operation passes alone, read as decided and strictly too, and the whole fixture passes in batches of the most a batch holds", () => {
    const refused = FIXTURE.benign.flatMap((op, i) => {
      const problem = problemOf(op) ?? problemOf(op, { onVideoText: "strict" })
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

  it("a realistic project's timeline copied back passes whole; read strictly, two of its texts would not", () => {
    const ops = projectOps()
    const refused = (options: Parameters<typeof opsAddressProblem>[1]) =>
      ops.flatMap((op) => {
        const problem = problemOf(op, options)
        return problem ? [`${op.op} ${problem.path.slice(1).join(".")}`] : []
      })
    expect(refused({})).toEqual([])
    // Read strictly, "Title:Main" (a word, a colon and a word) and "Mr.Smith joins us" (a dotted word) would be refused,
    // as a label or a marker's label still is: they are a text item's words, read as on-video text.
    expect(refused({ onVideoText: "strict" })).toEqual(["addItem item.text", "addItem item.text", "updateItem updates.text", "updateItem updates.text"])
    expect(ops.length).toBeGreaterThan(50)
  })

  it("an ordinary transcript, drawn as captions, passes whole: every cue, in every language", () => {
    const cues = Object.values(CAPTIONS.genres).flat()
    expect(cues).toHaveLength(130)
    expect(cues.filter((text) => onVideoProblem(text) !== null)).toEqual([])
    const ops = [{ op: "addTranscriptCaptions", mediaId: "m-1", cues: cues.map((text, i) => ({ text, start: i, end: i + 1, words: text.split(" ").map((word) => ({ text: word, start: i, end: i + 1 })) })) }]
    expect(opsAddressProblems(ops)).toEqual([])
    expect(opsAddressProblems([{ op: "addItem", item: { type: "subtitle", trackId: "t-1", from: 0, durationInFrames: 900, label: "Subtitles", cues: cues.map((text, i) => ({ id: `c${i}`, startSeconds: i, endSeconds: i + 1, text })) } }])).toEqual([])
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

type Place = readonly [string, (value: string) => Op, ReadonlyArray<string | number>]
/** Where on-video text sits: a text item's words, a caption's cue and its words. */
const ON_VIDEO_PLACES: readonly Place[] = [
  ["text", (v) => ({ op: "addText", text: v }), ["text"]],
  ["caption cue", (v) => ({ op: "addTranscriptCaptions", mediaId: "m-1", cues: [{ text: "ok", start: 0, end: 1 }, { text: v, start: 1, end: 2 }] }), ["cues", 1, "text"]],
  ["caption word", (v) => ({ op: "addTranscriptCaptions", mediaId: "m-1", cues: [{ text: "ok", start: 0, end: 1, words: [{ text: v, start: 0, end: 1 }] }] }), ["cues", 0, "words", 0, "text"]],
  ["subtitle cue", (v) => ({ op: "updateItem", id: "c-1", updates: { cues: [{ id: "q1", startSeconds: 0, endSeconds: 1, text: v }] } }), ["updates", "cues", 0, "text"]],
]
/** Where an app may put a string read strictly: every other kind of field (an id's: "ids" below), a future one deep inside an operation, and a key. */
const PLACES: readonly Place[] = [
  ["label", (v) => ({ op: "addItem", item: { type: "image", trackId: "track-1", from: 0, durationInFrames: 30, label: v, mediaId: "m-1" } }), ["item", "label"]],
  ["name", (v) => ({ op: "createSequence", name: v, pieces: [{ mediaId: "m-1", sourceStart: 0, sourceEnd: 1 }] }), ["name"]],
  ["colour", (v) => ({ op: "addText", text: "Hi", color: v }), ["color"]],
  ["font family", (v) => ({ op: "addText", text: "Hi", fontFamily: v }), ["fontFamily"]],
  ["shape fill", (v) => ({ op: "addItem", item: { type: "shape", shapeType: "rectangle", fillColor: v } }), ["item", "fillColor"]],
  ["composition control", (v) => ({ op: "updateItem", id: "c-1", updates: { compositionControlOverrides: { "ctrl-1": v } } }), ["updates", "compositionControlOverrides", "ctrl-1"]],
  ["marker label", (v) => ({ op: "addMarkers", markers: [{ frame: 0, label: v }] }), ["markers", 0, "label"]],
  ["effect parameter", (v) => ({ op: "addEffect", itemId: "c-1", gpuEffectType: "gpu-saturation", params: { amount: 1, other: v } }), ["params", "other"]],
  ["the operation's name", (v) => ({ op: v }), ["op"]],
  ["a future field, deep", (v) => ({ op: "updateItem", id: "c-1", updates: { future: { list: [{ inner: [v] }] } } }), ["updates", "future", "list", 0, "inner", 0]],
  ["an unknown operation's field", (v) => ({ op: "somethingNew", payload: { value: v } }), ["payload", "value"]],
]

describe("every address form is refused, in every kind of field and in keys, named by its path and never repeated", () => {
  it("every address form, in every place read strictly", () => {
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

  it("in on-video text, every form that could load, and only those", () => {
    const wrong: string[] = []
    for (const address of ADDRESSES) {
      for (const [place, build, path] of ON_VIDEO_PLACES) {
        const problem = problemOf(build(address))
        if ((problem !== null) !== isLoadableOnVideo(address)) wrong.push(`${place}: ${JSON.stringify(address)}`)
        if (problem) expect(problem, address).toEqual({ path: [0, ...path], rule: "address", message: OP_REFUSALS.address })
      }
    }
    expect(wrong).toEqual([])
    // What stays refused there: every scheme a browser acts on, `//`, a backslash, a CSS function that loads.
    expect(ADDRESSES.filter(isLoadableOnVideo).length).toBeGreaterThan(30)
  })

  it("every address form as a key, at the top and deep: refused and named by the object holding it", () => {
    for (const address of ADDRESSES) {
      expect(problemOf({ op: "updateItem", id: "c-1", updates: { textOverrides: { [address]: "Sale" } } })?.path, address).toEqual([0, "updates", "textOverrides"])
      expect(problemOf({ op: "addItem", [address]: 1 })?.path, address).toEqual([0])
      const deep = problemOf({ op: "x", a: [{ b: { [address]: true } }] })
      expect(deep, address).toEqual({ path: [0, "a", 0, "b"], rule: "address_in_key", message: OP_REFUSALS.address_in_key })
    }
  })

  it("every source key is refused whatever it holds, even nothing or a bare file name", () => {
    for (const key of SOURCE_KEYS) {
      expect(isSourceKey(key), key).toBe(true)
      for (const value of ["https://example.invalid/x.mp4", "secret.mp4", "", "content/other-project/file.mp4", 0, true, null, { nested: "x" }]) {
        expect(problemOf({ op: "updateItem", id: "c-1", updates: { [key]: value } }), `${key}=${JSON.stringify(value)}`).toEqual({ path: [0, "updates", key], rule: "source_key", message: OP_REFUSALS.source_key })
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
      // An object's keys are read before its values: the source key is named first (the emptied media id after it).
      [0, "updates", "src"],
      [0, "updates", "reverseConformStatus"],
      [0, "item", "src"],
      [0, "updates", "audioSrc"],
      [0, "updates", "thumbnailUrl"],
    ])
    expect(opsAddressProblem(sent)?.path).toEqual([0, "item", "src"])
    expect(opsAddressProblems(sent).map((p) => `${p.path.join(".")} ${p.rule}`)).toEqual([
      "0.item.src source_key",
      "1.updates.src source_key",
      "1.updates.mediaId id_shape",
      "2.updates.reverseConformStatus source_key",
      "2.updates.reverseConformPreviewSrc source_key",
      "2.updates.reverseConformPath source_key",
      "3.item.src source_key",
      "4.updates.audioSrc source_key",
      "5.updates.thumbnailUrl source_key",
    ])
  })

  it("a refusal never repeats what was refused", () => {
    for (const address of ADDRESSES) {
      const parsed = checkedOps.safeParse([{ op: "addMarkers", markers: [{ frame: 0, label: address }] }])
      expect(parsed.success).toBe(false)
      const said = JSON.stringify(parsed.error?.issues.map(({ path, message }) => ({ path, message })))
      if (address.trim().length > 3) expect(said, address).not.toContain(address.trim())
    }
  })
})

// ── Ordinary text, with its verdict ──────────────────────────────────────────

/**
 * Ordinary text and its verdict read strictly (a label, a marker's label, a
 * name, any field but on-video text): true when it may stand. The refused ones
 * are the strict reading's known limits, listed in the public docs (the API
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
  ["1-1/2 cups", true],
  ["a 1/2-inch pipe", true],
  ["$5/month", true],
  ["€10/hr", true],
  ["צריך ו-1/2 כוס סוכר", true],
  ["Q&A", true],
  ["AT&T", true],
  ["@handle", true],
  ["Instagramで@talasaをフォロー", true],
  ["#hashtag", true],
  ["100%", true],
  ["C++ and C#", true],
  ["Web3.0", true],
  ["0123456789", true],
  ["intro.mov", true],
  ["take.2.mov", true],
  ["URL(s) in the list", false],
  ["שלום, מה שלומכם?", true],
  ["今日はいい天気ですね。", true],
  ["오늘 날씨가 좋네요!", true],
  // Known limits of the strict reading.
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

/**
 * On-video text and its verdict (a text item's words, a caption): true when it
 * may stand. Prose with a colon, a domain, a dotted name, a path or an "@"
 * stands; anything a browser could load does not.
 */
const ON_VIDEO: ReadonlyArray<readonly [string, boolean]> = [
  ["Visit example.com for more", true],
  ["You can find the full specs at apple.com.", true],
  ["For developers, running Node.js and Docker is smooth.", true],
  ["Mr.Smith joins us today.", true],
  ["Title:Main", true],
  ["Note:this is important.", true],
  ["Model:GPT-4o", true],
  ["TODO:color", true],
  ["AI：すごい", true],
  ["Data: 3 clips", true],
  ["HTTPS: the secure web, explained", true],
  ["URL(s) are listed below", true],
  ["Select the image(s) you want", true],
  ["Email me at tal@example.com", true],
  ["My IP is 192.168.1.1", true],
  ["Visit amazon.com/deals today", true],
  ["Open localhost:3000 in the browser", true],
  ["צריך 3 בננות בשלות ו-1/2 כוס סוכר.", true],
  ["It's either yes/no/maybe.", true],
  ["https://example.com", false],
  ["See https:example.com", false],
  ["http:", false],
  ["HTTP://EXAMPLE.COM", false],
  ["data:text/html,hi", false],
  ["data:,hi", false],
  ["blob:x", false],
  ["file:///etc/passwd", false],
  ["ftp://x", false],
  ["mailto:a@b.example", false],
  ["javascript:alert(1)", false],
  ["JavaScript: the good parts", false],
  ["vbscript:x", false],
  ["//cdn/x", false],
  ["Intro // Outro", false],
  ["\\\\server\\share", false],
  ["/\\example", false],
  ["\\/example", false],
  ["\\o/ we did it!", true],
  ["¯\\_(ツ)_/¯ whatever.", true],
  ["C:\\Users\\me\\video.mp4 is the path.", true],
  ["url(x.png)", false],
  ["url(pixel)", false],
  ["url(ss)", false],
  ['image-set("pixel" 1x)', false],
  ["cross-fade(a, b)", false],
  ["image(x.png)", false],
  ["element(#x)", false],
  ["paint(x)", false],
  ["src(x)", false],
  ["ｈｔｔｐｓ：／／example", false],
  ["&#106;avascript&#58;x", false],
  ["%2F%2Fcdn", false],
]

describe("ordinary text", () => {
  it.each(ORDINARY)("read strictly, %j stands: %s", (text, stands) => {
    expect(stringProblem(text) === null).toBe(stands)
  })

  it.each(ON_VIDEO)("as on-video text, %j stands: %s", (text, stands) => {
    expect(onVideoProblem(text) === null).toBe(stands)
    expect(problemOf({ op: "addText", text }) === null).toBe(stands)
  })
})

// ── The rules, one by one ────────────────────────────────────────────────────

/** Forms that load, each one only a URL parser's reading finds: what no text, however it is read, may hold. */
const LOADABLE = [
  "javascript: alert(1)",
  " javascript: alert(1)",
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
  'IMAGE-SET("x" 1x)',
  "-webkit-image-set(url(x) 1x)",
  "ｉｍａｇｅ－ｓｅｔ(x)",
  "im\u200Bage(x)",
  "&#105;mage-set(x)",
]
/** Forms that load as a URL parser reads them, which on-video text, read only for what a browser acts on, lets stand. */
const LOADABLE_STRICTLY = ["\u0001data: text/html,x", "data: text/html,x"]

describe("the reading of a string", () => {
  it("finds every form that loads, as a URL parser reads it", () => {
    for (const text of [...LOADABLE, ...LOADABLE_STRICTLY]) {
      expect(isLoadable(text), JSON.stringify(text)).toBe(true)
      expect(strictly(text), JSON.stringify(text)).toBe(OP_REFUSALS.address)
    }
    for (const text of LOADABLE) expect(onVideoProblem(text)?.message, JSON.stringify(text)).toBe(OP_REFUSALS.address)
    for (const text of LOADABLE_STRICTLY) expect(onVideoProblem(text), JSON.stringify(text)).toBeNull()
  })

  it("the editor's own colon ids are no scheme, matched whole; anything else around them is", () => {
    for (const id of ["effect:gpu-saturation:abc123:amount", "effect:gpu-temperature:92276658-1e27-41c0-8a6a-63ec24ede6a4:amount", "pathVertex:3:inX", "s:headline", "s:Title Text"]) {
      expect(EDITOR_COLON_IDS.some((shape) => shape.test(id)), id).toBe(true)
      expect(strictly(id), id).toBeNull()
    }
    for (const near of ["effect:a:b:c/../x", "effect:a:b", "s:evil.com", "s://x", "s:head;line", "pathVertex:1:inX extra:y", "xeffect:a:b:c"]) expect(strictly(near), near).not.toBeNull()
  })

  it("a lottie slot's key holds nothing that loads and no dot: its shape, as written and as folded, holds no character a loadable form needs", () => {
    for (const key of ["s:url⑴", "s:ｊａｖａｓｃｒｉｐｔ：x", "s:a\u200B/b"]) expect(problemOf({ op: "updateItem", id: "c", updates: { textOverrides: { [key]: "Sale" } } }), key).not.toBeNull()
    for (const key of ["s:headline", "s:Text 1", "s:color_primary"]) expect(problemOf({ op: "updateItem", id: "c", updates: { textOverrides: { [key]: "Sale" } } }), key).toBeNull()
    // A dotted slot key is no colon id (the read allowlist withholds every dotted key): read as a key is, a scheme.
    for (const key of ["s:head;line", "s://x", "s:a(b)", "s:x/y", "s:title.main", "s:evil.com"]) expect(problemOf({ op: "updateItem", id: "c", updates: { textOverrides: { [key]: "Sale" } } })?.rule, key).toBe("address_in_key")
  })

  it("times, ratios and a colon followed by a space are not schemes", () => {
    for (const text of ["12:30", "Starts at 10:00", "16:9", "Note: hi", "Chapter 2: The Return", "3:45 PM", "Q: why?"]) expect(isLoadable(text), text).toBe(false)
  })

  it("a slash in ordinary text is not a path; a path is", () => {
    for (const text of ["24/7", "9/11", "1/2/2024", "50%/50%", "0.5/1", "and/or", "A/B", "km/h", "Q1/Q2", "1080p/4K", "w/ friends", "Intro / Outro", "(A/B)", "東京/大阪", "rgb(0 0 0/50%)", "oklch(50% 0 0deg / 12%)", "1-1/2", "1/2-inch", "$5/month", "ו-1/2"]) {
      expect(strictly(text), text).toBeNull()
    }
    for (const text of ["a/b/c", "/x", "./x", "../x", "dir/file.mp4", "content/other-project", "videos/clip_1", "S/M/L", "x//y", "a∕b∕c", "a-1/b-2/c-3", "1-1/2/x"]) expect(strictly(text), text).not.toBeNull()
  })

  it("a web address is refused with the platform's own explanation for text it shows", () => {
    expect(stringProblem("Visit example.com")).toEqual({ rule: "web_address", message: OP_REFUSALS.web_address })
    expect(strictly("Visit example.com")).toMatch(/^no web address/)
    expect(strictly("intro.mov")).toBeNull()
  })

  it("a user name before an at sign is an ASCII one; another script's word before a handle is not", () => {
    for (const text of ["user@host", "meet@noon", "tal@example.com"]) expect(strictly(text), text).not.toBeNull()
    for (const text of ["Instagramで@talasaをフォロー", "follow @talasa", "인스타@talasa"]) expect(strictly(text), text).toBeNull()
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
    for (const text of ["0x7f000001", "0x7f.1", "0177.0.0.1", "go to 0x7f.0.0.1 now", "127.1", "127.0.1"]) expect(strictly(text), text).not.toBeNull()
    for (const text of ["0123456789", "call 0712345670", "007", "01.02.2024", "v1.2.3", "127.5 km", "2130706433 views"]) expect(strictly(text), text).toBeNull()
  })

  it("a short text read once and its verdict remembered is never mistaken for another sharing its start", () => {
    for (const [first, second] of [
      ["abcdefghij-ok", "abcdefghij://x"],
      ["abcdefghij://x", "abcdefghij-ok"],
      ["abcdefgh", "abcdefgh://x"],
      ["abcdefgh://x", "abcdefgh"],
    ] as const) {
      const problems = opsAddressProblems([{ op: "addMarkers", markers: [{ frame: 0, label: first }, { frame: 1, label: second }] }])
      expect(problems.map((p) => p.path), `${first} then ${second}`).toEqual([[0, "markers", first.includes("//") ? 0 : 1, "label"]])
    }
  })
})

// ── CSS that loads, ids and reserved names ───────────────────────────────────

describe("CSS functions that load", () => {
  const FUNCTIONS = ["url", "src", "image", "image-set", "-webkit-image-set", "cross-fade", "-webkit-cross-fade", "element", "-moz-element", "-moz-image-rect", "paint"]
  it("are refused in a colour, a gradient stop, a stroke, an effect's stops and on-video text, however written", () => {
    for (const fn of FUNCTIONS) {
      for (const written of [`${fn}("pixel?who=app" 1x)`, `${fn.toUpperCase()}(pixel)`, `linear-gradient(90deg, red),${fn}(pixel)`, `${fn}(\u200Bpixel)`]) {
        for (const op of [
          { op: "addItem", item: { type: "shape", shapeType: "rectangle", fillColor: written } },
          { op: "updateItem", id: "s-1", updates: { gradientStartColor: written, fillType: "linear" } },
          { op: "updateItem", id: "s-1", updates: { strokeColor: written } },
          { op: "addEffect", itemId: "c-1", effect: { type: "gpu-effect", gpuEffectType: "gpu-gradient-map", params: { preset: "custom", customStops: written } } },
          { op: "addText", text: written },
        ]) {
          expect(problemOf(op)?.rule, `${fn}: ${written} in ${JSON.stringify(op).slice(0, 60)}`).toBe("address")
        }
      }
    }
  })

  it("the reviewer's two inputs are refused", () => {
    expect(problemOf({ op: "addItem", item: { type: "shape", trackId: "t-1", from: 0, durationInFrames: 30, label: "x", shapeType: "rectangle", fillColor: 'image-set("pixel?who=app" 1x)' } })).toEqual({
      path: [0, "item", "fillColor"],
      rule: "address",
      message: OP_REFUSALS.address,
    })
    expect(problemOf({ op: "addItem", item: { id: 'x),image-set("pixel" 1x)', type: "shape", trackId: "t-1", from: 0, durationInFrames: 30, label: "m", shapeType: "rectangle", isMask: true, fillColor: "#fff" } })).toEqual({
      path: [0, "item", "id"],
      rule: "id_shape",
      message: OP_REFUSALS.id_shape,
    })
  })

  it("colours in every form the editor writes still pass", () => {
    for (const colour of ["#ffffff", "#FF000080", "rgba(0,0,0,0.5)", "rgb(0 0 0 / 50%)", "rgb(0 0 0/50%)", "oklch(0.7 0.1 200)", "oklch(70% 0.1 200 / 50%)", "hsl(200 50% 50% / 0.5)", "transparent", "color-mix(in srgb, red 50%, blue)", "var(--accent)", "linear-gradient(90deg, #f00, #00f)"]) {
      expect(problemOf({ op: "addItem", item: { type: "shape", shapeType: "rectangle", fillColor: colour } }), colour).toBeNull()
    }
  })
})

describe("ids", () => {
  it("every field named as an id holds the editor's id shape, at any depth and in a list of ids", () => {
    for (const bad of ["a b", "a,b", "a)", "a(", 'a"b', "a'b", "a`b", "a#b", "a\u0000b", "a\nb", "", "x),url(#y", "a;b"]) {
      expect(problemOf({ op: "updateItem", id: bad, updates: { from: 1 } }), JSON.stringify(bad)).toEqual({ path: [0, "id"], rule: "id_shape", message: OP_REFUSALS.id_shape })
      expect(problemOf({ op: "removeItems", ids: ["ok-1", bad] })?.path, JSON.stringify(bad)).toEqual([0, "ids", 1])
      expect(problemOf({ op: "updateItem", id: "c-1", updates: { audioDucking: { targetTrackIds: [bad] } } })?.path).toEqual([0, "updates", "audioDucking", "targetTrackIds", 0])
      expect(problemOf({ op: "somethingNew", deep: { future_id: bad, otherID: "ok" } })?.path).toEqual([0, "deep", "future_id"])
      expect(problemOf({ op: "somethingNew", deep: { maskId: bad } })?.rule).toBe("id_shape")
    }
    for (const good of ["e2366239-9f75-4779-9273-602749030af1", "track-1", "title_1", "caption-3f1c2b9e-0d7e-4a51-9a62-2f7c1d0b9e11-0", "fx-1", "Main", "トラック1"]) {
      expect(ID_SHAPE.test(good), good).toBe(true)
      expect(problemOf({ op: "updateItem", id: good, updates: { from: 1 } }), good).toBeNull()
    }
  })

  it("an id holds a colon only as one of the editor's own colon ids: any other is refused, as no id the editor writes", () => {
    for (const id of ["track:2", "a:1", "s:title.main", "lut:kodak-2383", "media:3f2a", "http:evil", "javascript:alert", "data:x"]) {
      expect(problemOf({ op: "updateItem", id, updates: { from: 1 } })?.rule, id).toBe("id_shape")
      expect(problemOf({ op: "removeItems", ids: ["ok-1", id] })?.rule, id).toBe("id_shape")
      expect(opsProblemOfCommand({ place: { trackId: id } }), id).not.toBeNull()
    }
    for (const id of ["effect:gpu-saturation:abc123:amount", "pathVertex:3:inX", "project:p-1:cover", "s:headline"]) {
      expect(problemOf({ op: "somethingNew", deep: { maskId: id, thumbnailId: id } }), id).toBeNull()
    }
  })

  it("an id in the editor's shape stands whole, a dot included; only the address forms the shape can hold are refused", () => {
    let strictlyRefused = 0
    for (const id of ["intro.v2", "clip.de", "seq.final.cut", "v1.2", "evil.com", "project:p-1:cover"]) {
      expect(problemOf({ op: "updateItem", id, updates: { from: 1 } }), id).toBeNull()
      expect(problemOf({ op: "removeItems", ids: ["ok-1", id] }), id).toBeNull()
      expect(problemOf({ op: "somethingNew", deep: { maskId: id, targetTrackIds: [id] } }), id).toBeNull()
      // The same value in a field that is not an id is read strictly, as before.
      const asLabel = problemOf({ op: "addMarkers", markers: [{ frame: 0, label: id }] })
      expect(asLabel === null, id).toBe(stringProblem(id) === null)
      if (asLabel) strictlyRefused++
    }
    expect(strictlyRefused).toBeGreaterThanOrEqual(3)
    for (const address of ["localhost", "my-localhost", "::1", "fe80::1", "0x7f000001", "127.1", "0177.0.0.1"]) {
      expect(ID_SHAPE.test(address), address).toBe(true)
      expect(problemOf({ op: "updateItem", id: address, updates: { from: 1 } })?.rule, address).toBe("address")
      expect(problemOf({ op: "removeItems", ids: [address] })?.path, address).toEqual([0, "ids", 0])
    }
  })

  it("every address form in an id field: refused when it leaves the id shape or is a form the shape can hold (localhost, IPv6, an IPv4 number)", () => {
    let shaped = 0
    for (const address of ADDRESSES) {
      const problem = problemOf({ op: "updateItem", id: address, updates: { from: 1 } })
      // Anything a loadable form needs past a bare scheme's colon (a slash, a backslash, a bracket, "@", "%", "&",
      // a quote, a space) leaves the id shape: refused, whatever it is.
      if (/[/\\()@%&'"\s]/.test(address)) expect(problem, JSON.stringify(address)).not.toBeNull()
      if (!ID_SHAPE.test(address)) {
        expect(problem?.rule, JSON.stringify(address)).toBe("id_shape")
        continue
      }
      shaped++
      // The address forms the shape can hold first; then a colon that is not one of the editor's own colon ids.
      const colonOff = address.includes(":") && !EDITOR_COLON_IDS.some((shape) => shape.test(address))
      expect(problem?.rule ?? null, JSON.stringify(address)).toBe(idValueProblem(address)?.rule ?? (colonOff ? "id_shape" : null))
    }
    expect(shaped).toBeGreaterThan(5)
  })

  it("knows a key naming an id, in every spelling, and nothing else", () => {
    for (const key of ["id", "ID", "ids", "itemId", "trackIds", "itemID", "item_id", "item-ids", "parentItemId", "compositionId"]) expect(isIdKey(key), key).toBe(true)
    for (const key of ["grid", "paid", "valid", "android", "idle", "identity", "hidden", "video"]) expect(isIdKey(key), key).toBe(false)
  })

  it("no key or id is a name every object already has", () => {
    for (const name of ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty", "valueOf"]) {
      expect(RESERVED_NAMES.has(name), name).toBe(true)
      expect(problemOf({ op: "updateItem", id: name, updates: { from: 1 } })?.rule, name).toBe("reserved_name")
      expect(problemOf({ op: "removeItems", ids: [name] })?.rule, name).toBe("reserved_name")
      const nested = JSON.parse(`{"op":"updateItem","id":"c-1","updates":{"${name}":{"x":1}}}`) as Op
      expect(problemOf(nested), name).toEqual({ path: [0, "updates", name], rule: "reserved_name", message: OP_REFUSALS.reserved_name })
    }
    expect(problemOf({ op: "addText", text: "constructor of the bridge" })).toBeNull()
  })

  it("a placement's track is held to the id shape where the command is read", () => {
    expect(opsProblemOfCommand({ items: [], place: { atSeconds: 0, trackId: 'x"y' } })?.issue).toBe(`args.place.trackId: ${OP_REFUSALS.id_shape}`)
    expect(opsProblemOfCommand({ items: [], place: { atSeconds: 0, trackId: "__proto__" } })).not.toBeNull()
    expect(opsProblemOfCommand({ items: [], place: { atSeconds: 0, trackId: "track-1" } })).toBeNull()
  })
})

describe("a key read as written and folded", () => {
  it("a source key written in full-width letters is one", () => {
    for (const key of ["ｓｒｃ", "ａｕｄｉｏＳｒｃ", "thumbnailＵｒｌ"]) {
      expect(isSourceKey(key), key).toBe(true)
      expect(problemOf({ op: "updateItem", id: "c", updates: { [key]: "x" } })?.rule, key).toBe("source_key")
    }
  })
})

// ── Every problem, not the first ─────────────────────────────────────────────

describe("every problem of a batch, up to the most a refusal names", () => {
  it("names each problem in order, with its rule and what to write instead, and never a value", () => {
    const ops = [
      { op: "addText", text: "fine" },
      { op: "updateItem", id: "a b", updates: { src: "x", label: "Visit example.com" } },
      { op: "addMarkers", markers: [{ frame: 0, label: "https://example.invalid" }, { frame: 1, label: "ok" }] },
    ]
    const problems = opsAddressProblems(ops)
    expect(problems.map(({ path, rule }) => [path.join("."), rule])).toEqual([
      ["1.id", "id_shape"],
      ["1.updates.src", "source_key"],
      ["1.updates.label", "web_address"],
      ["2.markers.0.label", "address"],
    ])
    expect(problems.every(({ message, rule }) => message === OP_REFUSALS[rule])).toBe(true)
    expect(JSON.stringify(problems)).not.toMatch(/example\.invalid|a b"/)
  })

  it(`stops at ${OPS_MAX_PROBLEMS}`, () => {
    const ops = Array.from({ length: 30 }, (_, i) => ({ op: "addMarkers", markers: [{ frame: i, label: `https://example.invalid/${i}` }] }))
    const problems = opsAddressProblems(ops)
    expect(problems).toHaveLength(OPS_MAX_PROBLEMS)
    expect(problems.at(-1)!.path[0]).toBe(OPS_MAX_PROBLEMS - 1)
  })

  it("lists them in the schema's refusal, each an issue at its path", () => {
    const parsed = checkedOps.safeParse([{ op: "updateItem", id: "c-1", updates: { src: "x", audioSrc: "y" } }])
    expect(parsed.error?.issues.map((issue) => issue.path.join("."))).toEqual(["0.updates.src", "0.updates.audioSrc"])
  })
})

// ── A LUT's name ─────────────────────────────────────────────────────────────

describe("a LUT's name", () => {
  it("may be the name of the .cube file it came from, at exactly its field", () => {
    for (const [kind, patterns] of Object.entries(LUT_NAME_PATHS)) expect(patterns.length, kind).toBeGreaterThan(0)
    for (const name of ["Kodak 2383.cube", "lut.cube", "Warm Film.CUBE"]) {
      expect(problemOf({ op: "addEffect", itemId: "c", effect: { type: "gpu-effect", gpuEffectType: "gpu-lut", params: { lutName: name } } }), name).toBeNull()
      expect(problemOf({ op: "addEffect", itemId: "c", gpuEffectType: "gpu-lut", params: { lutName: name } }), name).toBeNull()
      expect(problemOf({ op: "addMarkers", markers: [{ frame: 0, label: name }] }), name).not.toBeNull()
    }
    for (const name of ["evil.com.cube", "a/b.cube", "https://x/y.cube", "x.cube.com"]) {
      expect(problemOf({ op: "addEffect", itemId: "c", params: { lutName: name } }), name).not.toBeNull()
    }
  })

  it("is exempt only with a LUT file's extension: a name with any other one is read as any text is", () => {
    expect(LUT_EXTENSIONS).toEqual(["cube"])
    for (const name of ["evil.com", "kodak.io", "look.dev", "film.lut.app", "warm.cubes", "warm.cub"]) {
      expect(stringProblem(name)?.rule, name).toBe("web_address")
      expect(problemOf({ op: "addEffect", itemId: "c", params: { lutName: name } })?.rule, name).toBe("web_address")
      expect(problemOf({ op: "addEffect", itemId: "c", effect: { type: "gpu-effect", gpuEffectType: "gpu-lut", params: { lutName: name } } })?.rule, name).toBe("web_address")
    }
  })
})

// ── On-video text: the decision ──────────────────────────────────────────────

describe("on-video text, read for what could load only", () => {
  it("is the decision: a caption naming a domain or a dotted name stands", () => {
    expect(ON_VIDEO_TEXT_RULE).toBe("loadable-only")
    expect(problemOf({ op: "addText", text: "Visit example.com, built with Node.js" })).toBeNull()
    expect(problemOf({ op: "addText", text: "Visit example.com" }, { onVideoText: "strict" })).toEqual({ path: [0, "text"], rule: "web_address", message: OP_REFUSALS.web_address })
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

  it("lets a domain stand in exactly the declared on-video texts, and nowhere else", () => {
    for (const [where, op] of atEveryOnVideoPath("Visit example.com")) {
      expect(problemOf(op), where).toBeNull()
      expect(problemOf(op, { onVideoText: "strict" }), where).not.toBeNull()
    }
    // Not on-video text: a marker's label, an item's label, a sequence's name, a composition's control, an unknown field.
    for (const op of [
      { op: "addMarkers", markers: [{ frame: 0, label: "Visit example.com" }] },
      { op: "addItem", item: { label: "Visit example.com" } },
      { op: "createSequence", name: "Visit example.com", pieces: [] },
      { op: "updateItem", id: "x", updates: { compositionControlOverrides: { "ctrl-1": "Visit example.com" } } },
      { op: "updateItem", id: "x", updates: { subtitle: "Visit example.com" } },
      { op: "addText", future: { text: "Visit example.com" } },
    ]) {
      expect(problemOf(op), JSON.stringify(op)).not.toBeNull()
    }
  })

  it("is matched exactly: a value one level below an on-video text, or under it, is read strictly", () => {
    for (const op of [
      { op: "updateItem", id: "x", updates: { textOverrides: { a: { b: "Title:Main" } } } },
      { op: "updateItem", id: "x", updates: { textOverrides: { a: ["Title:Main"] } } },
      { op: "updateItem", id: "x", updates: { text: { x: "Title:Main" } } },
      { op: "addText", text: { nested: "Visit example.com" } },
      { op: "addText", text: ["Visit example.com"] },
      { op: "addItem", item: { cues: [{ text: { more: "Visit example.com" } }] } },
      { op: "addTranscriptCaptions", cues: [{ text: "ok", words: [{ text: ["Visit example.com"] }] }] },
    ]) {
      expect(problemOf(op), JSON.stringify(op)).not.toBeNull()
    }
    // At the path itself the same words stand.
    expect(problemOf({ op: "updateItem", id: "x", updates: { textOverrides: { a: "Title:Main" } } })).toBeNull()
    expect(problemOf({ op: "addText", text: "Visit example.com" })).toBeNull()
  })

  it("still refuses there everything that could load", () => {
    for (const loads of ["https://example.com", "//example.com/x", "\\\\server\\x", "url(x.png)", "javascript:x", "blob:x", "data:x", 'image-set("p" 1x)', ...LOADABLE]) {
      for (const [where, op] of atEveryOnVideoPath(loads)) expect(problemOf(op), `${where} ${loads}`).toEqual(expect.objectContaining({ rule: "address" }))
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
    expect(problemOf({ op: "addEffect", itemId: "c", params: { lutData: `${big}AAAA` } })?.message).toBe(OP_REFUSALS.text_too_long)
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
    expect(problemOf({ op: "x", a: nested(OPS_WALK_LIMITS.depth) })?.message).toBe(OP_REFUSALS.too_deep)
    expect(problemOf({ op: "x", a: nested(100_000) })?.message).toBe(OP_REFUSALS.too_deep)
  })

  it("refuses a batch past its count of values", () => {
    expect(problemOf({ op: "x", a: new Array(OPS_WALK_LIMITS.values - 3).fill(0) })).toBeNull()
    expect(problemOf({ op: "x", a: new Array(OPS_WALK_LIMITS.values).fill(0) })).toEqual({ path: [0], rule: "too_many_values", message: OP_REFUSALS.too_many_values })
  })

  it("refuses a string or a key past its length, without reading it", () => {
    expect(problemOf({ op: "addText", text: "a".repeat(OPS_WALK_LIMITS.stringChars) })).toBeNull()
    expect(problemOf({ op: "addText", text: "a".repeat(OPS_WALK_LIMITS.stringChars + 1) })).toEqual({ path: [0, "text"], rule: "text_too_long", message: OP_REFUSALS.text_too_long })
    expect(problemOf({ op: "x", ["k".repeat(OPS_WALK_LIMITS.keyChars)]: 1 })).toBeNull()
    expect(problemOf({ op: "x", ["k".repeat(OPS_WALK_LIMITS.keyChars + 1)]: 1 })).toEqual({ path: [0], rule: "key_too_long", message: OP_REFUSALS.key_too_long })
  })

  it("refuses a batch past its characters in all, and past what it reads", () => {
    const texts = (count: number, make: (i: number) => string) => ({ op: "addMarkers", markers: Array.from({ length: count }, (_, i) => make(i)) })
    // The same short text read once: only its size counts.
    expect(problemOf(texts(OPS_WALK_LIMITS.totalChars / 8 - 3, () => "abcdefgh"))).toBeNull()
    expect(problemOf(texts(OPS_WALK_LIMITS.totalChars / 8 + 1, () => "abcdefgh"))).toEqual({ path: [0], rule: "too_much_text", message: OP_REFUSALS.too_much_text })
    // Different texts are each read: past the read budget, refused.
    expect(problemOf(texts(OPS_WALK_LIMITS.readChars / 8 + 1, (i) => `t${i.toString(36).padStart(7, "0")}`))).toEqual({ path: [0], rule: "too_much_to_read", message: OP_REFUSALS.too_much_to_read })
    // Ids are read too, and count against the same budget, with the texts.
    const ids = (count: number) => ({ op: "removeItems", ids: Array.from({ length: count }, (_, i) => `i${i.toString(36).padStart(7, "0")}`) })
    expect(problemOf(ids(OPS_WALK_LIMITS.readChars / 8 - 4))).toBeNull()
    expect(problemOf(ids(OPS_WALK_LIMITS.readChars / 8 + 1))).toEqual({ path: [0], rule: "too_much_to_read", message: OP_REFUSALS.too_much_to_read })
    expect(opsAddressProblem([ids(OPS_WALK_LIMITS.readChars / 16), texts(OPS_WALK_LIMITS.readChars / 16 + 1, (i) => `t${i.toString(36).padStart(7, "0")}`)])?.rule).toBe("too_much_to_read")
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

/** The benign vocabulary: every key and string of the fixture (no source key among them), the ids apart, and the numbers and flags it uses. */
const VOCABULARY = (() => {
  const keys = new Set<string>()
  const strings = new Set<string>()
  const ids = new Set<string>()
  const walk = (value: unknown, field: string | null): void => {
    if (typeof value === "string") (field !== null && isIdKey(field) ? ids : strings).add(value)
    else if (Array.isArray(value)) value.forEach((v) => walk(v, field))
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) (keys.add(k), walk(v, k))
  }
  FIXTURE.benign.forEach((op) => walk(op, null))
  const isLut = (s: string) => s.length % 4 === 0 && /^[A-Za-z0-9+]/.test(s) && s.includes("//")
  return { keys: [...keys].filter((k) => k !== "op"), strings: [...strings].filter((s) => !isLut(s) && stringProblem(s) === null), ids: [...ids] }
})()

function randomOp(r: ReturnType<typeof random>): Op {
  // Under a key naming an id (and in a list under one), an id; elsewhere any of the fixture's strings.
  const value = (depth: number, field: string | null): unknown => {
    const roll = r.int(depth > 5 ? 4 : 7)
    if (roll === 0) return r.pick(field !== null && isIdKey(field) ? VOCABULARY.ids : VOCABULARY.strings)
    if (roll === 1) return r.next() * 1000
    if (roll === 2) return r.next() < 0.5
    if (roll === 3) return null
    if (roll === 4) return Array.from({ length: r.int(4) }, () => value(depth + 1, field))
    return Object.fromEntries(
      Array.from({ length: 1 + r.int(4) }, () => {
        const key = r.pick(VOCABULARY.keys)
        return [key, value(depth + 1, key)]
      }),
    )
  }
  return { op: r.pick(FIXTURE.kinds), ...(value(0, null) as object) } as Op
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
      // A value planted may land in on-video text: planted values are forms refused however a text is read.
      const address = r.pick(kind === 0 ? ADDRESSES.filter(isLoadableOnVideo) : ADDRESSES)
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
    const told = { op: 0, field: "updates.src", rule: "source_key", hint: OP_REFUSALS.source_key }
    expect(opsProblemOfCommand({ label: "x", ops: hostile })).toEqual({ issue: `args.ops.0.updates.src: ${OP_REFUSALS.source_key}`, problems: [told] })
    expect(opsProblemOfCommand({ edit: { label: "x", ops: hostile } })).toEqual({ issue: `args.edit.ops.0.updates.src: ${OP_REFUSALS.source_key}`, problems: [told] })
    expect(opsProblemOfCommand({ ops: "not a list" })?.issue).toMatch(/^args\.ops: /)
    expect(opsProblemOfCommand({ batchId: "b_1" })).toBeNull()
    const parsed = checkedOps.parse(clone(FIXTURE.benign.slice(0, 10)))
    expect(opsProblemOfCommand({ ops: parsed })).toBeNull()
    // A list the schema passed and something changed afterwards, in place or by adding to it: read again, and refused.
    ;(parsed[0] as Record<string, unknown>).src = "https://example.invalid/x"
    expect(opsProblemOfCommand({ ops: parsed })?.issue).toBe(`args.ops.0.src: ${OP_REFUSALS.source_key}`)
    expect(opsProblemOfCommand({ ops: [...parsed.slice(1), ...hostile] })?.issue).toBe(`args.ops.9.updates.src: ${OP_REFUSALS.source_key}`)
  })
})
