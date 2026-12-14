// @test-watches backend/src/ee/lib/editor-agent/op-addresses.ts backend/src/ee/lib/editor-agent/__tests__/fixtures/editor-operations.json frontend/src/ee/lib/freecut-ai/**/*.ts
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it, vi } from "vitest"
import type { CrewEntry } from "../../crew/crew-looks"
import { createSessionCrew } from "../agent-crew"
import { browserClock } from "../agent-stream"
import {
  CSS_URL,
  EDITOR_COLON_IDS,
  INLINE_DATA_PATHS,
  LEADING_SCRIPT_OR_DATA,
  OPS_READ_LIMITS,
  SCHEME,
  SOURCE_KEY_NAMES,
  SOURCE_KEY_PREFIXES,
  SOURCE_KEY_SUFFIXES,
  addressInOperations,
  isLoadable,
  isSourceKey,
} from "../op-addresses"
import { harness } from "./command-harness"

/**
 * The panel's second reading of an agent's batch, behind the server's: a
 * batch with a source key, or a form that loads, is
 * refused before the editor sees it, while every operation the editor takes,
 * written as an app writes it, still goes through.
 */
const ROOT = join(import.meta.dirname, "../../../../../../..")
const SERVER = readFileSync(join(ROOT, "backend/src/ee/lib/editor-agent/op-addresses.ts"), "utf8")
const FIXTURE = JSON.parse(readFileSync(join(ROOT, "backend/src/ee/lib/editor-agent/__tests__/fixtures/editor-operations.json"), "utf8")) as {
  kinds: string[]
  benign: Array<Record<string, unknown> & { op: string }>
}

/** A list the server declares (`export const NAME: readonly string[] = [...]`), as it declares it. */
const serverList = (name: string): unknown => {
  const declared = new RegExp(`export const ${name}: readonly string\\[\\] = (\\[[^\\]]*\\])`).exec(SERVER)
  if (!declared) throw new Error(`the server declares no ${name}`)
  return JSON.parse(declared[1]!)
}

describe("the panel reads a batch as the server does", () => {
  it("with the server's own key lists and patterns", () => {
    expect(SOURCE_KEY_PREFIXES).toEqual(serverList("SOURCE_KEY_PREFIXES"))
    expect(SOURCE_KEY_SUFFIXES).toEqual(serverList("SOURCE_KEY_SUFFIXES"))
    expect(SOURCE_KEY_NAMES).toEqual(serverList("SOURCE_KEY_NAMES"))
    for (const pattern of [SCHEME, LEADING_SCRIPT_OR_DATA, CSS_URL, ...EDITOR_COLON_IDS]) expect(SERVER, pattern.source).toContain(`/${pattern.source}/`)
    const inlineData = SERVER.slice(SERVER.indexOf("export const INLINE_DATA_PATHS"), SERVER.indexOf("export const INLINE_DATA_PATHS") + 400)
    for (const [kind, patterns] of Object.entries(INLINE_DATA_PATHS)) {
      expect(inlineData, kind).toContain(`${kind}: [`)
      for (const pattern of patterns) expect(inlineData, pattern.join(".")).toContain(JSON.stringify(pattern).replace(/,/g, ", "))
    }
    expect(inlineData.match(/"lutData"\]/g)?.length).toBe(Object.values(INLINE_DATA_PATHS).flat().length)
    expect(SERVER).toContain(`depth: ${OPS_READ_LIMITS.depth},`)
    expect(SERVER).toContain(`values: ${OPS_READ_LIMITS.values.toLocaleString("en-US").replace(/,/g, "_")},`)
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
