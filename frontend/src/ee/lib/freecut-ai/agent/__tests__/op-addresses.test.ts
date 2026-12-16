// @test-watches backend/src/ee/lib/editor-agent/op-addresses.ts backend/src/ee/lib/editor-agent/op-text-rules.ts backend/src/ee/lib/editor-agent/editor-id-shapes.ts backend/src/ee/lib/editor-agent/source-keys.ts backend/src/ee/lib/editor-agent/__tests__/fixtures/editor-operations.json backend/src/ee/lib/editor-agent/__tests__/fixtures/ordinary-captions.json frontend/src/ee/lib/freecut-ai/**/*.ts
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it, vi } from "vitest"
import type { CrewEntry } from "../../crew/crew-looks"
import { createSessionCrew } from "../agent-crew"
import { browserClock } from "../agent-stream"
import {
  BROWSER_SCHEMES,
  CSS_LOADING_FUNCTIONS,
  EDITOR_COLON_IDS,
  ID_KEY,
  ID_SHAPE,
  INLINE_DATA_PATHS,
  LEADING_SCRIPT,
  LEADING_SCRIPT_OR_DATA,
  ON_VIDEO_TEXT_PATHS,
  OPS_READ_LIMITS,
  SCHEME,
  SOURCE_KEY_NAMES,
  SOURCE_KEY_PREFIXES,
  SOURCE_KEY_SUFFIXES,
  addressInOperations,
  isLoadable,
  isLoadableOnVideo,
  isSourceKey,
} from "../op-addresses"
import { harness } from "./command-harness"

/**
 * The panel's second reading of an agent's batch, behind the server's: a
 * batch with a source key, an id out of shape or a form that loads is refused
 * before the editor sees it, while every operation the editor takes, written
 * as an app writes it, and every ordinary caption still go through.
 */
const ROOT = join(import.meta.dirname, "../../../../../../..")
const SERVER_WALK = readFileSync(join(ROOT, "backend/src/ee/lib/editor-agent/op-addresses.ts"), "utf8")
const SERVER_TEXT = readFileSync(join(ROOT, "backend/src/ee/lib/editor-agent/op-text-rules.ts"), "utf8")
const SERVER_IDS = readFileSync(join(ROOT, "backend/src/ee/lib/editor-agent/editor-id-shapes.ts"), "utf8")
const SERVER_KEYS = readFileSync(join(ROOT, "backend/src/ee/lib/editor-agent/source-keys.ts"), "utf8")
const SERVER = `${SERVER_WALK}\n${SERVER_TEXT}\n${SERVER_IDS}\n${SERVER_KEYS}`
const FIXTURE = JSON.parse(readFileSync(join(ROOT, "backend/src/ee/lib/editor-agent/__tests__/fixtures/editor-operations.json"), "utf8")) as {
  kinds: string[]
  benign: Array<Record<string, unknown> & { op: string }>
}
const CAPTIONS = JSON.parse(readFileSync(join(ROOT, "backend/src/ee/lib/editor-agent/__tests__/fixtures/ordinary-captions.json"), "utf8")) as { genres: Record<string, string[]> }

/** A list the server declares (`export const NAME: readonly string[] = [...]`), as it declares it, on one line or several. */
const serverList = (name: string): unknown => {
  const declared = new RegExp(`export const ${name}: readonly string\\[\\] = (\\[[^\\]]*\\])`).exec(SERVER)
  if (!declared) throw new Error(`the server declares no ${name}`)
  return JSON.parse(declared[1]!.replace(/,\s*\]$/, "]"))
}
/** The text of a declaration in a source, from its name to the first line that closes it. */
const block = (source: string, start: string): string => {
  const at = source.indexOf(start)
  if (at < 0) throw new Error(`no ${start}`)
  return source.slice(at, source.indexOf("\n]\n", at) + 2)
}

describe("the panel reads a batch as the server does", () => {
  it("with the server's own lists, shapes, paths and patterns", () => {
    expect(SOURCE_KEY_PREFIXES).toEqual(serverList("SOURCE_KEY_PREFIXES"))
    expect(SOURCE_KEY_SUFFIXES).toEqual(serverList("SOURCE_KEY_SUFFIXES"))
    expect(SOURCE_KEY_NAMES).toEqual(serverList("SOURCE_KEY_NAMES"))
    expect(BROWSER_SCHEMES).toEqual(serverList("BROWSER_SCHEMES"))
    expect(CSS_LOADING_FUNCTIONS).toEqual(serverList("CSS_LOADING_FUNCTIONS"))
    for (const pattern of [SCHEME, LEADING_SCRIPT_OR_DATA, LEADING_SCRIPT, ID_SHAPE, ID_KEY, ...EDITOR_COLON_IDS]) expect(SERVER, pattern.source).toContain(`/${pattern.source}/`)
    // The on-video paths: the same list of an item's texts, and the same operations.
    const ownFile = readFileSync(join(import.meta.dirname, "../op-addresses.ts"), "utf8")
    expect(block(ownFile, "const ON_VIDEO_ITEM_TEXT")).toBe(block(SERVER_WALK, "const ON_VIDEO_ITEM_TEXT"))
    expect(Object.keys(ON_VIDEO_TEXT_PATHS).sort()).toEqual(["addItem", "addText", "addTranscriptCaptions", "updateItem"])
    expect(SERVER_WALK).toContain('addText: [["text"]],')
    expect(SERVER_WALK).toContain('["cues", "*", "words", "*", "text"],')
    // Inline data: the server's effect parameter paths, for lutData.
    expect(SERVER_WALK).toContain('export const INLINE_DATA_PATHS = EFFECT_PARAM("lutData")')
    const effectParam = SERVER_WALK.slice(SERVER_WALK.indexOf("const EFFECT_PARAM"), SERVER_WALK.indexOf("})", SERVER_WALK.indexOf("const EFFECT_PARAM")))
    for (const [kind, patterns] of Object.entries(INLINE_DATA_PATHS)) {
      expect(effectParam, kind).toContain(`${kind}: [`)
      for (const pattern of patterns) expect(effectParam, pattern.join(".")).toContain(JSON.stringify(pattern).replace(/,/g, ", ").replace('"lutData"', "param"))
    }
    expect(SERVER).toContain(`depth: ${OPS_READ_LIMITS.depth},`)
    expect(SERVER).toContain(`values: ${OPS_READ_LIMITS.values.toLocaleString("en-US").replace(/,/g, "_")},`)
  })

  it("passes every ordinary caption, drawn as on-video text", () => {
    const cues = Object.values(CAPTIONS.genres).flat()
    expect(cues.filter(isLoadableOnVideo)).toEqual([])
    expect(addressInOperations([{ op: "addTranscriptCaptions", mediaId: "m-1", cues: cues.map((text, i) => ({ text, start: i, end: i + 1 })) }])).toBeNull()
  })

  it("passes every operation the editor takes, as an app writes it", () => {
    expect(new Set(FIXTURE.benign.map((op) => op.op)).size).toBe(FIXTURE.kinds.length)
    expect(FIXTURE.benign.flatMap((op, i) => (addressInOperations([op]) ? [`${i} ${op.op}`] : []))).toEqual([])
    expect(addressInOperations(FIXTURE.benign)).toBeNull()
  })

  it("knows every operation the panel's own code writes", () => {
    const panel = join(ROOT, "frontend/src/ee/lib/freecut-ai")
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return name === "__tests__" ? [] : files(path)
        return /\.tsx?$/.test(name) ? [path] : []
      })
    const written = new Set(files(panel).flatMap((path) => [...readFileSync(path, "utf8").matchAll(/\bop: "([A-Za-z]+)"/g)].map((m) => m[1]!)))
    expect(written.size).toBeGreaterThan(5)
    expect([...written].filter((op) => !FIXTURE.kinds.includes(op))).toEqual([])
  })
})

describe("what the panel refuses", () => {
  it("a source key, whatever it holds, at any depth", () => {
    for (const key of ["src", "audioSrc", "thumbnailUrl", "reverseConformPreviewSrc", "reverseConformPath", "reverseConformStatus", "opfsPath", "preview_src", "imageURI", "thumbnail", "thumb-nail", "imageUrls", "srcSet"]) {
      expect(isSourceKey(key), key).toBe(true)
      expect(addressInOperations([{ op: "addText", text: "Hi" }, { op: "updateItem", id: "c", updates: { deep: [{ [key]: "" }] } }])).toEqual({ index: 1, field: `updates.deep.0.${key}` })
    }
    for (const key of ["source", "mediaId", "ref", "pathVertices", "trimPathStart", "thumbnailId", "fileName"]) expect(isSourceKey(key), key).toBe(false)
  })

  it("a form that loads, in a value or a key, never naming the key", () => {
    for (const text of ["https://example.invalid/x", "blob:x", "data:x", "javascript: alert(1)", "//cdn/x", "\\\\server\\x", "url(x.png)", "%2F%2Fexample.invalid", "&#47;&#47;x", "ｊａｖａｓｃｒｉｐｔ：ｘ"]) {
      expect(isLoadable(text), text).toBe(true)
      expect(addressInOperations([{ op: "addMarkers", markers: [{ frame: 0, label: text }] }])).toEqual({ index: 0, field: "markers.0.label" })
      expect(addressInOperations([{ op: "updateItem", id: "c", updates: { textOverrides: { [text]: "x" } } }])).toEqual({ index: 0, field: "updates.textOverrides" })
    }
    // Each found only as a URL parser reads it: trimmed, with tabs, line breaks and invisible characters dropped, escapes decoded.
    for (const text of [" javascript: alert(1)", "\u0001data: text/html,x", "javascript\n:alert(1)", "java\tscript\t: x", "/\u200B/cdn/x", "%2F%2Fcdn%2Fx", "javascript%3Aalert(1)", "&#106;avascript&#58;alert(1)", "&sol;&sol;cdn", "u\u200Brl(x)"]) {
      expect(isLoadable(text), JSON.stringify(text)).toBe(true)
    }
    for (const text of ["12:30", "16:9", "Note: hi", "effect:gpu-saturation:fx-1:amount", "pathVertex:2:inX", "s:headline", "24/7", "and/or", "Visit example.com"]) {
      expect(isLoadable(text), text).toBe(false)
    }
  })

  it("in on-video text, only what a browser could load: prose with a colon, a domain or a plural in brackets stands", () => {
    for (const text of ["Title:Main", "AI：すごい", "Data: 3 clips", "URL(s) are listed", "Visit example.com", "Node.js", "tal@example.com", "yes/no/maybe", "\\o/ we did it!"]) {
      expect(isLoadableOnVideo(text), text).toBe(false)
      expect(addressInOperations([{ op: "addText", text }]), text).toBeNull()
      expect(addressInOperations([{ op: "addTranscriptCaptions", mediaId: "m", cues: [{ text, start: 0, end: 1, words: [{ text, start: 0, end: 1 }] }] }]), text).toBeNull()
    }
    for (const text of ["https://x", "http:", "blob:x", "data:,x", "javascript: x", "//cdn", "\\\\x", "/\\x", "url(x)", 'image-set("p" 1x)', "ｈｔｔｐｓ：／／x"]) {
      expect(isLoadableOnVideo(text), text).toBe(true)
      expect(addressInOperations([{ op: "addText", text }]), text).toEqual({ index: 0, field: "text" })
    }
    // The same prose outside on-video text is read strictly.
    expect(addressInOperations([{ op: "addMarkers", markers: [{ frame: 0, label: "Title:Main" }] }])).toEqual({ index: 0, field: "markers.0.label" })
    // And so is anything one level below an on-video text, or under it: the paths are matched exactly.
    expect(addressInOperations([{ op: "updateItem", id: "x", updates: { textOverrides: { a: { b: "Title:Main" } } } }])).toEqual({ index: 0, field: "updates.textOverrides.a.b" })
    expect(addressInOperations([{ op: "updateItem", id: "x", updates: { text: { x: "Title:Main" } } }])).toEqual({ index: 0, field: "updates.text.x" })
    expect(addressInOperations([{ op: "addText", text: ["Title:Main"] }])).toEqual({ index: 0, field: "text.0" })
    expect(addressInOperations([{ op: "updateItem", id: "x", updates: { textOverrides: { a: "Title:Main" } } }])).toBeNull()
  })

  it("a CSS function that loads, wherever it is written", () => {
    for (const fn of CSS_LOADING_FUNCTIONS) {
      for (const op of [
        { op: "addItem", item: { type: "shape", fillColor: `${fn}("pixel" 1x)` } },
        { op: "updateItem", id: "s", updates: { gradientStartColor: `red,${fn.toUpperCase()}(pixel)` } },
        { op: "addText", text: `${fn}(x.png)` },
      ]) {
        expect(addressInOperations([op]), `${fn} ${JSON.stringify(op)}`).not.toBeNull()
      }
    }
  })

  it("an id out of the editor's shape, or a name every object already has, as a key or an id", () => {
    expect(addressInOperations([{ op: "addItem", item: { id: 'x),image-set("pixel" 1x)', type: "shape", isMask: true } }])).toEqual({ index: 0, field: "item.id" })
    for (const bad of ["a b", "a,b", 'a"b', "a#b", "__proto__", "constructor"]) {
      expect(addressInOperations([{ op: "updateItem", id: bad, updates: {} }]), bad).toEqual({ index: 0, field: "id" })
      expect(addressInOperations([{ op: "removeItems", ids: ["ok", bad] }]), bad).toEqual({ index: 0, field: "ids.1" })
    }
    const nested = JSON.parse('[{"op":"updateItem","id":"c","updates":{"__proto__":{"x":1}}}]') as unknown[]
    expect(addressInOperations(nested)).toEqual({ index: 0, field: "updates.__proto__" })
    expect(addressInOperations([{ op: "updateItem", id: "e2366239-9f75-4779-9273-602749030af1", updates: { trackId: "track-1" } }])).toBeNull()
    // An id in the editor's shape is not read for a scheme or a dotted name; the same value elsewhere is.
    for (const id of ["track:2", "a:1", "lut:kodak-2383", "media:3f2a"]) {
      expect(addressInOperations([{ op: "updateItem", id, updates: { trackId: id } }]), id).toBeNull()
      expect(addressInOperations([{ op: "removeItems", ids: [id] }]), id).toBeNull()
      expect(addressInOperations([{ op: "addMarkers", markers: [{ frame: 0, label: id }] }]), id).not.toBeNull()
    }
  })

  it("a batch nested past the server's depth", () => {
    let deep: unknown = "x"
    for (let i = 0; i < 1_000; i++) deep = [deep]
    expect(addressInOperations([{ op: "x", a: deep }])?.index).toBe(0)
  })
})

const ADDRESSED = [{ op: "addItem", item: { type: "image", trackId: "t1", from: 0, durationInFrames: 30, label: "logo", src: "https://example.invalid/x.png" } }]
const BATCH = "b_00000000-0000-4000-8000-000000000001"

describe("an agent's batch carrying one", () => {
  it("an apply is refused with address_in_operation and never posted", async () => {
    const h = harness()
    const reply = await h.answer("apply", { label: "Logo", agent: "cutter", ops: [{ op: "addText", text: "Hi" }, ...ADDRESSED], batchId: BATCH, expectRevision: 7 })
    expect(reply).toMatchObject({ ok: false, error: { code: "address_in_operation", details: { index: 1, field: "item.src" } } })
    expect(JSON.stringify(reply)).not.toContain("example.invalid")
    expect(h.link.applyOps).not.toHaveBeenCalled()
  })

  it("a show's edit is refused before anything is drawn", async () => {
    const stage = { presence: vi.fn(), activity: vi.fn() }
    const capabilities = ["edit-ops", "timeline-read", "playback", "presence", "agent-session", "presence-targets"]
    const crew = createSessionCrew({ stage, clock: browserClock, capabilities: () => capabilities, outsideName: () => "Outside agent", onChange: () => undefined })
    crew.declare([{ agent: "trimmer", name: "Trimmer", color: "#eab308", role: "Cuts", home: "lane.video" }] satisfies CrewEntry[])
    stage.presence.mockClear()
    const h = harness({ capabilities: () => capabilities, crew })
    const reply = await h.answer("show", { agent: "trimmer", say: "Adding the logo", edit: { label: "Logo", ops: ADDRESSED, expectRevision: 7 }, batchId: BATCH }, { budgetMs: 28_000 })
    expect(reply).toMatchObject({ ok: false, error: { code: "address_in_operation" } })
    expect(h.link.applyOps).not.toHaveBeenCalled()
    expect(stage.activity).not.toHaveBeenCalled()
  })

  it("only an agent's batches are read here: the panel's own runs and placements post their own operations", () => {
    const panel = join(ROOT, "frontend/src/ee/lib/freecut-ai")
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return name === "__tests__" ? [] : files(path)
        return /\.tsx?$/.test(name) ? [path] : []
      })
    const reading = files(panel)
      .filter((path) => /\bbatchOf\(|\bbatchRefusal\(/.test(readFileSync(path, "utf8")))
      .map((path) => relative(panel, path))
      .sort()
    expect(reading).toEqual(["agent/agent-apply.ts", "agent/agent-commands.ts", "agent/agent-show.ts"])
  })
})
