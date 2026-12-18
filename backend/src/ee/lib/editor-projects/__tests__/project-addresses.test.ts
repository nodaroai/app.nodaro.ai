// The address rule on a project file a connected app saves (`project-addresses.ts`): what it refuses, what it leaves
// alone, and how a refusal names the field. The routes that hold every save and restore to it are in
// `routes/__tests__/editor-projects-app-addresses.test.ts`.
// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/realistic-project.json
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  ADDRESS_REFUSALS,
  ADDRESS_RULE_MAX_DEPTH,
  addressRefusalMessage,
  projectAddressProblem,
  refuseOutsideAddresses,
} from "../project-addresses.js"
import { EditorProjectRefusal } from "../refusal.js"
import { EDITOR_COLON_IDS } from "../../editor-agent/op-addresses.js"
import { LOTTIE_SLOT_ID } from "../../editor-agent/source-keys.js"
import { editorSavedForm } from "./editor-saved-form.js"

const OWN = "https://media.example.com"
const RULE = { ownStorage: { publicUrl: OWN, fallbackDomain: "" } } as const

const FIXTURE = fileURLToPath(new URL("../../editor-agent/__tests__/fixtures/realistic-project.json", import.meta.url))
const saved = () => editorSavedForm(JSON.parse(readFileSync(FIXTURE, "utf8"))) as { format: 1; projectJson: Record<string, unknown>; media: Record<string, Record<string, unknown>> }

const problemOf = (doc: unknown) => projectAddressProblem(doc, RULE)
const envelopeWith = (media: Record<string, unknown>, projectJson: unknown = { project: {} }) => ({ format: 1, projectJson, media })

describe("a media entry's assetUrl", () => {
  it("absent, null, or an address on this deployment's storage, is accepted", () => {
    expect(problemOf(envelopeWith({ m1: { ref: "", name: "a.mp4", type: "video/mp4", deviceOnly: true } }))).toBeNull()
    // The page reads an entry whose address is not a string as a file on the person's device: it fetches nothing.
    expect(problemOf(envelopeWith({ m1: { ref: "", name: "a.mp4", type: "video/mp4", assetUrl: null, deviceOnly: true } }))).toBeNull()
    expect(problemOf(envelopeWith({ m1: { ref: "", name: "a.mp4", type: "video/mp4", assetUrl: null } }))).toBeNull()
    expect(problemOf(envelopeWith({ m1: { ref: "r", name: "a.mp4", type: "video/mp4", assetUrl: `${OWN}/user-uploads/a.mp4`, assetId: "asset-1" } }))).toBeNull()
  })

  it("the fallback host is this deployment's storage too", () => {
    const rule = { ownStorage: { publicUrl: OWN, fallbackDomain: "files.example.net" } }
    expect(projectAddressProblem(envelopeWith({ m1: { assetUrl: "https://files.example.net/a.mp4" } }), rule)).toBeNull()
  })

  const REFUSED: ReadonlyArray<[string, unknown]> = [
    ["another host", "https://planted.example/x.mp4"],
    ["a look-alike host", "https://media.example.com.planted.example/x.mp4"],
    ["plain http on our host", "http://media.example.com/x.mp4"],
    ["credentials", "https://user:pass@media.example.com/x.mp4"],
    ["a backslash", "https://media.example.com\\@planted.example/x.mp4"],
    ["the content network's transforms", `${OWN}/cdn-cgi/image/fit=cover/https://planted.example/x.png`],
    ["a blob", "blob:https://media.example.com/3f1c2b9e-1111-4aaa-8bbb-000000000001"],
    ["inline data", "data:video/mp4;base64,AAAA"],
    ["a relative path", "/user-uploads/x.mp4"],
    ["empty", ""],
    ["a number", 5],
    ["an object", { url: `${OWN}/x.mp4` }],
    ["a list", [`${OWN}/x.mp4`]],
    ["a boolean", true],
  ]
  for (const [what, assetUrl] of REFUSED) {
    it(`${what} is refused, at the entry's path`, () => {
      expect(problemOf(envelopeWith({ "m-1": { ref: "", name: "x.mp4", type: "video/mp4", assetUrl } }))).toEqual({ path: ["media", "m-1", "assetUrl"], message: ADDRESS_REFUSALS.mediaAddress })
    })
  }
})

describe("a refusal", () => {
  it("names the path, never the value; a key that is not id-shaped is named <key>", () => {
    const planted = "https://planted.example/x.mp4"
    const problem = problemOf(envelopeWith({ m1: { ref: "", name: "x.mp4", type: "video/mp4", deviceOnly: true } }, { project: { [`${planted} title`]: { src: planted } } }))
    expect(problem?.path).toEqual(["projectJson", "project", "<key>", "src"])
    const message = addressRefusalMessage(problem!)
    expect(message).toBe(`projectJson.project.<key>.src: ${ADDRESS_REFUSALS.sourceField}`)
    expect(message).not.toContain("planted")
  })

  it("is thrown as 422 address_not_allowed with that message", () => {
    let thrown: unknown
    try {
      refuseOutsideAddresses(envelopeWith({ m1: { assetUrl: "https://planted.example/x" } }), RULE)
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(EditorProjectRefusal)
    expect(thrown).toMatchObject({ status: 422, code: "address_not_allowed", detail: `media.m1.assetUrl: ${ADDRESS_REFUSALS.mediaAddress}` })
  })

  it("content nested past any project's depth is refused without recursion", () => {
    let deep: unknown = { leaf: 1 }
    for (let i = 0; i < 100_000; i++) deep = [deep]
    expect(problemOf({ format: 1, projectJson: deep, media: {} })?.message).toBe(ADDRESS_REFUSALS.tooDeep)
    let fine: unknown = { leaf: 1 }
    for (let i = 0; i < ADDRESS_RULE_MAX_DEPTH - 3; i++) fine = [fine]
    expect(problemOf({ format: 1, projectJson: fine, media: {} })).toBeNull()
  })
})

describe("the whole content is read, whatever its shape", () => {
  it("an assetUrl anywhere but a media entry is a source field like any other", () => {
    expect(problemOf({ format: 1, projectJson: { media: { m1: { assetUrl: `${OWN}/x.mp4` } } }, media: {} })?.path).toEqual(["projectJson", "media", "m1", "assetUrl"])
    expect(problemOf([{ assetUrl: `${OWN}/x.mp4` }])?.path).toEqual([0, "assetUrl"])
  })

  it("a bare value, or content with no field that loads, passes", () => {
    for (const doc of [null, 1, "https://example.org", [], {}, { title: "See https://example.org" }]) expect(problemOf(doc)).toBeNull()
  })
})

describe("the realistic project, as the editor page saves it", () => {
  it("passes", () => {
    expect(problemOf(saved())).toBeNull()
  })

  it("the fixture as written (with what the editor keeps only in memory) is refused, at each value no save writes", () => {
    // Each is removed by the save (editor-saved-form.ts): the first refusal is named, so take them out one by one.
    const raw = JSON.parse(readFileSync(FIXTURE, "utf8")) as { projectJson: { project: Record<string, unknown> & { timeline: { items: Array<Record<string, unknown>> } } } }
    const found: string[] = []
    for (let guard = 0; guard < 20; guard++) {
      const problem = problemOf(raw)
      if (!problem) break
      found.push(problem.path.join("."))
      const path = problem.path as Array<string | number>
      let at: Record<string | number, unknown> = raw as unknown as Record<string, unknown>
      for (const segment of path.slice(0, -1)) at = at[segment] as Record<string | number, unknown>
      delete at[path.at(-1)!]
    }
    // Its inline cover is a raster picture, which may stay (a save that writes the cover id clears it).
    expect(found).toEqual([
      "projectJson.project.timeline.items.0.src",
      "projectJson.project.timeline.items.0.thumbnailUrl",
      "projectJson.project.timeline.items.1.src",
      "projectJson.project.timeline.items.1.thumbnailUrl",
      "projectJson.project.timeline.items.2.src",
      "projectJson.project.timeline.items.3.src",
      "projectJson.project.timeline.items.20.src",
    ])
  })
})

/** A reversed clip as the editor saves one, with its copy ready (`reverse-conform-service.ts`, `item-actions.ts`). */
const REVERSED_CLIP = {
  id: "5d0b5c55-6a0a-4d3e-9a51-0d2e1b7b6c01",
  type: "video",
  trackId: "t1",
  mediaId: "8d116ece-1738-47d9-bd9c-172411e20b8f",
  src: "",
  isReversed: true,
  reverseConformStatus: "ready",
  reverseConformSrc: "blob:https://editor.example.com/0b8f2a1e-5c3d-4e6f-8a9b-1c2d3e4f5a6b",
  reverseConformPath: "media/8d116ece-1738-47d9-bd9c-172411e20b8f/cache/reverse-conform/v2__full__source__8d116ece_0_300_300_30_30_1.mp4",
  reverseConformKey: "v2__full__source__8d116ece-1738-47d9-bd9c-172411e20b8f__media_8d116ece__0__300__300__30__30__1",
  reverseConformPreviewSrc: "blob:https://editor.example.com/7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928",
  reverseConformPreviewPath: "media/8d116ece-1738-47d9-bd9c-172411e20b8f/cache/reverse-conform/v3-source__proxy__8d116ece__1280x720__900__30__hash-abc.mp4",
  reverseConformPreviewKey: "v3-source__proxy__8d116ece-1738-47d9-bd9c-172411e20b8f__1280x720__900__30__hash-abc",
  reverseConformPreviewUsesProxy: true,
  reverseConformPreviewIsSourceLevel: true,
  reverseConformPreviewSourceDuration: 900,
  reverseConformPreviewFps: 30,
  reverseConformLocalStart: 0,
}
const withItem = (item: Record<string, unknown>) => ({ format: 1, projectJson: { project: { timeline: { items: [item], compositions: [{ id: "c1", items: [item] }] } } }, media: {} })
/** Where `withItem`'s item is read first: keys are read in the canonical order, and "compositions" sorts before "items". */
const ITEM_AT = ["projectJson", "project", "timeline", "compositions", 0, "items", 0] as const

describe("the forms the editor writes under a source key", () => {
  it("a reversed clip with its copy, a clip whose source is absent or empty, and a project's inline raster cover pass", () => {
    expect(problemOf(withItem(REVERSED_CLIP))).toBeNull()
    expect(problemOf(withItem({ id: "a", type: "video", mediaId: "m" }))).toBeNull()
    expect(problemOf(withItem({ id: "a", type: "audio", mediaId: "m", src: "", audioSrc: "" }))).toBeNull()
    expect(problemOf(withItem({ id: "a", type: "audio", compositionId: "c", src: "" }))).toBeNull()
    expect(problemOf({ format: 1, projectJson: { project: { thumbnail: "data:image/jpeg;base64,/9j/4AAQSkZJRg==" } }, media: {} })).toBeNull()
  })

  it("a Lottie's override maps are keyed by its own slot ids, whatever they spell", () => {
    const lottie = { id: "l", type: "lottie", mediaId: "m", src: "", textOverrides: { "s:url": "Visit our site", "0": "Hello https://example.org" }, colorOverrides: { "s:imagePath": "#ff0000", c3: "#00ff00" }, slotOverrides: { url: 0.5, href: [1, 2], "Brand scale": 1 } }
    expect(problemOf(withItem(lottie))).toBeNull()
    expect(problemOf({ format: 1, projectJson: {}, media: { thumbnail: { ref: "", name: "a", type: "image/png", deviceOnly: true } } })).toBeNull()
  })

  it("the reversed copy's fields on a clip that is not reversed are refused", () => {
    const { isReversed: _r, ...notReversed } = REVERSED_CLIP
    expect(problemOf(withItem(notReversed))?.path).toEqual([...ITEM_AT, "reverseConformPath"])
    expect(problemOf(withItem({ ...REVERSED_CLIP, isReversed: false }))?.message).toBe(ADDRESS_REFUSALS.sourceField)
  })

  // Each alone, planted on the reversed clip: every value is one the editor never writes there.
  const PLANTED: ReadonlyArray<[string, unknown]> = [
    ["src", "https://planted.example/x.mp4"],
    ["src", "blob:https://editor.example.com/0b8f2a1e-5c3d-4e6f-8a9b-1c2d3e4f5a6b"],
    ["src", "media/x/cache/reverse-conform/a.mp4"],
    ["audioSrc", "https://planted.example/x.mp3"],
    ["audioSrc", "//planted.example/x.mp3"],
    ["thumbnailUrl", "data:image/png;base64,AAAA"],
    ["thumbnailUrl", "https://planted.example/x.png"],
    ["reverseConformSrc", "https://planted.example/x.mp4"],
    ["reverseConformSrc", "blob:https://planted.example/not-a-uuid"],
    ["reverseConformSrc", "blob:null/0b8f2a1e-5c3d-4e6f-8a9b-1c2d3e4f5a6b"],
    ["reverseConformPreviewSrc", "data:video/mp4;base64,AAAA"],
    ["reverseConformPath", "media/../../secrets/x.mp4"],
    ["reverseConformPath", "/media/m/cache/reverse-conform/a.mp4"],
    ["reverseConformPath", "https://planted.example/media/m/cache/reverse-conform/a.mp4"],
    ["reverseConformPreviewPath", "media/m/cache/other/a.mp4"],
    ["reverseConformKey", "a/b"],
    ["reverseConformPreviewKey", "a/b"],
    ["reverseConformPreviewKey", "x".repeat(181)],
    ["reverseConformStatus", "https://planted.example"],
    ["thumbnail", "data:image/svg+xml;base64,PHN2Zz4="],
    ["thumbnail", "https://planted.example/cover.png"],
    ["src", ["https://planted.example/x.mp4"]],
    ["src", { url: "https://planted.example/x.mp4" }],
    ["posterUrl", "https://planted.example/x.png"],
    ["imageSrc", "x.png"],
    ["href", "javascript:alert(1)"],
    ["SRC", "https://planted.example/x.mp4"],
    ["audio_src", "https://planted.example/x.mp3"],
    ["srcset", "https://planted.example/x.png 1x"],
    ["maskPath", "M 0 0 L 1 1"],
  ]
  for (const [key, value] of PLANTED) {
    it(`${key} = ${JSON.stringify(value).slice(0, 48)} is refused, at its path`, () => {
      expect(problemOf(withItem({ ...REVERSED_CLIP, [key]: value }))).toEqual({ path: [...ITEM_AT, key], message: ADDRESS_REFUSALS.sourceField })
    })
  }
})

describe("a source key never holds a file of this deployment's storage", () => {
  // Whose a file is, is asked only of the media entries' addresses (own-media.ts): a file of our own storage named under
  // a source key would never be asked. So every source key refuses one, on a reversed clip (where the forms that read
  // the clip are most permissive), each key alone, whatever spelling and whichever host of our storage.
  const rule = { ownStorage: { publicUrl: OWN, fallbackDomain: "files.example.net" } }
  const SOURCE_KEYS = [
    "src",
    "audioSrc",
    "thumbnailUrl",
    "thumbnail",
    "reverseConformSrc",
    "reverseConformPreviewSrc",
    "reverseConformPath",
    "reverseConformPreviewPath",
    "reverseConformKey",
    "reverseConformPreviewKey",
    "reverseConformStatus",
    "posterUrl",
    "imageSrc",
    "videoUrl",
    "audio_src",
  ]
  for (const key of SOURCE_KEYS) {
    for (const url of [`${OWN}/user-uploads/x.mp4`, "https://files.example.net/user-uploads/x.mp4", `${OWN}/media/m/cache/reverse-conform/a.mp4`]) {
      it(`${key} = ${url} is refused, at its path`, () => {
        expect(projectAddressProblem(withItem({ ...REVERSED_CLIP, [key]: url }), rule)).toEqual({ path: [...ITEM_AT, key], message: ADDRESS_REFUSALS.sourceField })
      })
    }
  }

  it("each of a reversed copy's fields that reads the clip is refused on a clip that is not reversed, each alone", () => {
    for (const key of ["reverseConformSrc", "reverseConformPreviewSrc", "reverseConformPath", "reverseConformPreviewPath"] as const) {
      const item = { id: "v1", type: "video", mediaId: "m", src: "", isReversed: false, [key]: REVERSED_CLIP[key] }
      expect(problemOf(withItem(item)), key).toEqual({ path: [...ITEM_AT, key], message: ADDRESS_REFUSALS.sourceField })
    }
  })
})

describe("the fields the editor draws with", () => {
  const shape = (fields: Record<string, unknown>) => withItem({ id: "s1", type: "shape", shapeType: "rectangle", fillColor: "#ffcc0055", ...fields })

  it("every colour form the editor writes passes", () => {
    for (const colour of ["#fff", "#ffcc", "#3b82f6", "#ffcc0055", "#FFD400", "rgba(0,0,0,0.6)", "rgba(0, 0, 0, 0.6)", "rgb(255 0 0 / 50%)", "oklch(0.65 0.20 250)", "hsl(210deg 50% 50%)", "color(display-p3 1 0 0)", "transparent", "white", "currentColor", ""]) {
      expect(problemOf(shape({ fillColor: colour, strokeColor: colour, gradientStartColor: colour, gradientEndColor: colour })), colour).toBeNull()
    }
    expect(problemOf(withItem({ id: "t1", type: "text", text: "Hi", color: "#ffffff", backgroundColor: "rgba(0,0,0,0.5)", textShadow: { color: "rgba(0,0,0,0.6)" }, stroke: { color: "#000" }, textSpans: [{ text: "a", color: "#f00" }] }))).toBeNull()
  })

  const LOADING = [
    "url(https://planted.example/x.png)",
    "#fff), url(https://planted.example/x.png",
    "image-set(\"https://planted.example/x.png\" 1x)",
    "-webkit-image-set(url(x.png) 1x)",
    "cross-fade(url(a.png), url(b.png), 50%)",
    "element(#x)",
    "paint(worklet)",
    "image(\"x.png\")",
    "rgb(0 0 0) url(x)",
    "u\\72l(https://planted.example/x)",
    "var(--x)",
    "red; background: url(x)",
  ]
  for (const key of ["fillColor", "strokeColor", "gradientStartColor", "gradientEndColor", "backgroundColor", "highlight-color", "COLOR"]) {
    for (const value of LOADING) {
      it(`${key} = ${value.slice(0, 40)} is refused`, () => {
        expect(problemOf(shape({ [key]: value }))).toEqual({ path: [...ITEM_AT, key], message: ADDRESS_REFUSALS.style })
      })
    }
  }

  it("a marker's, a track's, the project's and a composition's colours are held too", () => {
    const planted = "url(https://planted.example/x.png)"
    const doc = (where: Record<string, unknown>) => ({ format: 1, projectJson: { project: { metadata: { backgroundColor: "#000000" }, timeline: { items: [], ...where } } }, media: {} })
    expect(problemOf(doc({ markers: [{ id: "m", frame: 1, color: planted }] }))?.path).toEqual(["projectJson", "project", "timeline", "markers", 0, "color"])
    expect(problemOf(doc({ tracks: [{ id: "t", color: planted }] }))?.path).toEqual(["projectJson", "project", "timeline", "tracks", 0, "color"])
    expect(problemOf(doc({ compositions: [{ id: "c", items: [], backgroundColor: planted }] }))?.path).toEqual(["projectJson", "project", "timeline", "compositions", 0, "backgroundColor"])
    expect(problemOf({ format: 1, projectJson: { project: { metadata: { backgroundColor: planted } } }, media: {} })?.message).toBe(ADDRESS_REFUSALS.style)
  })

  it("a gradient map's stops are hex colours; a mask's feather is a number", () => {
    const effect = (customStops: unknown) => shape({ effects: [{ id: "e", enabled: true, effect: { type: "gpu-effect", gpuEffectType: "gpu-gradient-map", params: { preset: "custom", customStops } } }] })
    expect(problemOf(effect("#241634, #c2456b,#ffd9a0"))).toBeNull()
    expect(problemOf(effect("#000, url(https://planted.example/x.png)"))?.message).toBe(ADDRESS_REFUSALS.style)
    expect(problemOf(shape({ isMask: true, maskType: "alpha", maskFeather: 10 }))).toBeNull()
    for (const feather of ["10", "1px) url(https://planted.example/f.svg#a) blur(1", [1], { v: 1 }, true]) {
      expect(problemOf(shape({ isMask: true, maskFeather: feather }))?.path.at(-1), JSON.stringify(feather)).toBe("maskFeather")
    }
  })

  it("a font family is a font's name; an id is an id", () => {
    expect(problemOf(withItem({ id: "t1", type: "text", fontFamily: "Noto Sans JP" }))).toBeNull()
    expect(problemOf(withItem({ id: "t1", type: "text", fontFamily: "Inter&text=x" }))?.message).toBe(ADDRESS_REFUSALS.style)
    expect(problemOf(withItem({ id: "t1", type: "text", textSpans: [{ text: "a", fontFamily: "Inter:wght@900&family=Other" }] }))?.message).toBe(ADDRESS_REFUSALS.style)
    expect(problemOf({ format: 1, projectJson: { project: { id: "6513270e-269e-4d37-b2a7-4de452e6b438", thumbnailId: "project:6513270e:cover" } }, media: {} })).toBeNull()
    expect(problemOf(shape({ id: "a),url(https://planted.example/m.svg" }))?.path.at(-1)).toBe("id")
    expect(problemOf(shape({ id: "a b" }))?.message).toBe(ADDRESS_REFUSALS.style)
  })

  it("a composition control that sets a colour holds a colour, in its default and in every override of it; one that sets text holds any text", () => {
    const controls = [
      { id: "ctl-text", name: "Headline", targetItemId: "t1", property: "text.text", kind: "text", defaultValue: "See https://example.org" },
      { id: "ctl-fill", name: "Accent", targetItemId: "s1", property: "shape.fillColor", kind: "color", defaultValue: "#ff3366" },
    ]
    const doc = (override: Record<string, string>, defaults: Partial<Record<string, string>> = {}) => ({
      format: 1,
      projectJson: {
        project: {
          timeline: {
            items: [{ id: "c1", type: "composition", compositionId: "comp", compositionControlOverrides: override }],
            compositions: [{ id: "comp", items: [], compositionControls: { version: 1, controls: controls.map((c) => ({ ...c, ...(defaults[c.id] === undefined ? {} : { defaultValue: defaults[c.id] }) })) } }],
          },
        },
      },
      media: {},
    })
    expect(problemOf(doc({ "ctl-text": "Visit https://example.org", "ctl-fill": "#00ff00" }))).toBeNull()
    expect(problemOf(doc({ "ctl-fill": "url(https://planted.example/x.png)" }))).toEqual({ path: ["projectJson", "project", "timeline", "items", 0, "compositionControlOverrides", "ctl-fill"], message: ADDRESS_REFUSALS.style })
    expect(problemOf(doc({}, { "ctl-fill": "url(https://planted.example/x.png)" }))?.path.at(-1)).toBe("defaultValue")
    // A control whose id is a number names the same override as its text.
    const numeric = doc({ "7": "url(https://planted.example/x.png)" })
    ;(numeric.projectJson.project.timeline.compositions[0]!.compositionControls.controls[1] as Record<string, unknown>).id = 7
    expect(problemOf(numeric)?.path.at(-1)).toBe("7")
    // A control with a property the editor does not know is taken to set a colour.
    const unknown = doc({ "ctl-text": "url(https://planted.example/x.png)" })
    ;(unknown.projectJson.project.timeline.compositions[0]!.compositionControls.controls[0] as Record<string, unknown>).property = "shape.unknown"
    expect(problemOf(unknown)?.message).toBe(ADDRESS_REFUSALS.style)
  })

  it("text is never held: captions, labels and names may carry web addresses", () => {
    const text = "See https://example.org or www.example.com, url(https://example.org) and <font color=\"red\">this</font>"
    expect(problemOf(withItem({ id: "t1", type: "text", label: text, text, textSpans: [{ text }], cues: [{ text }] }))).toBeNull()
    expect(problemOf({ format: 1, projectJson: { project: { name: text, description: text, timeline: { markers: [{ id: "m", label: text }] } } }, media: { m1: { ref: "", name: text, type: "video/mp4", deviceOnly: true } } })).toBeNull()
  })
})

describe("maps keyed by ids: their keys are ids, and their values are read by the map's own rule", () => {
  it("agent slot keys fit saved projects, which also accept dotted animation slot names", () => {
    const projectSlot = new RegExp(`^s:${LOTTIE_SLOT_ID}$`, "u")
    const agentSlot = (key: string) => EDITOR_COLON_IDS.some((shape) => shape.test(key))
    for (const id of ["Brand scale", "色_2-A", "x".repeat(128)]) {
      expect(agentSlot(`s:${id}`)).toBe(true)
      expect(projectSlot.test(`s:${id}`)).toBe(true)
    }
    for (const dot of [".", "\uA78F", "\u02D1", "\u1427", "\uA4F8"]) {
      const key = `s:Brand${dot}scale`
      expect(agentSlot(key)).toBe(false)
      expect(problemOf(withMapEntry("textOverrides", key, "Title"))).toBeNull()
    }
    for (const id of ["", "x".repeat(129), "a/b", "a:b"]) {
      expect(agentSlot(`s:${id}`)).toBe(false)
      expect(projectSlot.test(`s:${id}`)).toBe(false)
    }
  })

  /** Content with `entry` under key `key` of the map `map` (or of a map the walk does not know), as JSON text parsed, so `__proto__` is an own key. */
  function withMapEntry(map: string, key: string, entry: unknown): unknown {
    const at = (inner: string) => `{${JSON.stringify(key)}:${inner}}`
    const value = JSON.stringify(entry)
    const lottie = (field: string) => `{"id":"l1","type":"lottie","mediaId":"m","src":"","${field}":${at(value)}}`
    const timeline = (item: string) => `{"format":1,"media":{},"projectJson":{"project":{"timeline":{"items":[${item}],"compositions":[{"id":"comp","items":[],"compositionControls":{"version":1,"controls":[{"id":"ctl-fill","targetItemId":"s","property":"shape.fillColor","kind":"color","defaultValue":"#fff"}]}}]}}}}`
    const text =
      map === "media"
        ? `{"format":1,"projectJson":{},"media":${at(value)}}`
        : map === "compositionControlOverrides"
          ? timeline(`{"id":"c1","type":"composition","compositionId":"comp","compositionControlOverrides":${at(value)}}`)
          : map === "unknown"
            ? timeline(`{"id":"x1","type":"shape","someMap":${at(value)}}`)
            : timeline(lottie(map))
    return JSON.parse(text)
  }
  /** A key each map takes (the editor's shape for it). */
  const KEY: Readonly<Record<string, string>> = { media: "m-1", textOverrides: "0", colorOverrides: "c2", slotOverrides: "scale", compositionControlOverrides: "ctl-fill", unknown: "entry" }
  const MAPS = Object.keys(KEY)
  const NESTED = [
    ["a source key", { src: "https://planted.example/x.mp4" }],
    ["an outside address", { assetUrl: "https://planted.example/x.mp4" }],
    ["a loading CSS function", { fillColor: "url(https://planted.example/x.png)" }],
  ] as const

  for (const map of MAPS) {
    for (const [what, entry] of NESTED) {
      it(`${map}: ${what} nested under an entry is refused`, () => {
        const problem = problemOf(withMapEntry(map, KEY[map]!, entry))
        expect(problem, JSON.stringify(entry)).not.toBeNull()
        expect(problem!.path.join(".")).toContain(map === "media" ? "media.m-1" : `${map === "unknown" ? "someMap" : map}.${KEY[map]}`)
      })
    }
  }

  for (const map of MAPS.filter((m) => m !== "unknown")) {
    for (const reserved of ["__proto__", "constructor", "prototype"]) {
      it(`${map}: the key ${reserved} is refused`, () => {
        const entry = map === "media" ? { ref: "", name: "a", type: "video/mp4", deviceOnly: true } : map === "slotOverrides" ? 1 : "#ffffff"
        expect(problemOf(withMapEntry(map, reserved, entry))?.message).toBe(ADDRESS_REFUSALS.idKey)
      })
    }
    for (const key of ["https://planted.example", "a/b", "a)b", "", "x".repeat(200)]) {
      it(`${map}: a key not of the editor's id shape (${key.slice(0, 24) || "empty"}) is refused`, () => {
        const entry = map === "media" ? { ref: "", name: "a", type: "video/mp4", deviceOnly: true } : map === "slotOverrides" ? 1 : "#ffffff"
        expect(problemOf(withMapEntry(map, key, entry))?.message).toBe(ADDRESS_REFUSALS.idKey)
      })
    }
  }

  // A value placed directly under each map, held to what that map holds.
  const DIRECT: ReadonlyArray<[map: string, value: unknown, accepted: boolean]> = [
    ["media", "https://planted.example/x.mp4", false],
    ["media", ["https://planted.example/x.mp4"], false],
    ["textOverrides", "Visit https://example.org", true], // Lottie text: drawn as glyphs, loads nothing
    ["textOverrides", 5, false],
    ["textOverrides", ["a"], false],
    ["colorOverrides", "#ff0000", true],
    ["colorOverrides", "url(https://planted.example/x.png)", false],
    ["colorOverrides", "red; background: url(x)", false],
    ["slotOverrides", 0.5, true],
    ["slotOverrides", [1, 2], true],
    ["slotOverrides", "https://planted.example/x.png", false],
    ["slotOverrides", "", false],
    ["slotOverrides", [1, 2, 3], false],
    ["slotOverrides", ["1", "2"], false],
    ["compositionControlOverrides", "#00ff00", true],
    ["compositionControlOverrides", "url(https://planted.example/x.png)", false],
    ["compositionControlOverrides", 7, false],
  ]
  for (const [map, value, accepted] of DIRECT) {
    it(`${map}: ${JSON.stringify(value).slice(0, 40)} directly under it is ${accepted ? "accepted" : "refused"}`, () => {
      const problem = problemOf(withMapEntry(map, KEY[map]!, value))
      if (accepted) expect(problem).toBeNull()
      else expect(problem?.path.at(-1)).toBe(KEY[map])
    })
  }

  it("a map name holding anything but an object is refused", () => {
    for (const map of ["textOverrides", "colorOverrides", "slotOverrides", "compositionControlOverrides"]) {
      expect(problemOf(withItem({ id: "l", type: "lottie", [map]: ["url(https://planted.example/x.png)"] }))?.message, map).toBe(ADDRESS_REFUSALS.idKeyedValue)
    }
    expect(problemOf({ format: 1, projectJson: {}, media: ["https://planted.example/x.mp4"] })?.message).toBe(ADDRESS_REFUSALS.mediaAddress)
  })

  it("a control override that names no control holds only what is safe as either text or a colour", () => {
    const orphan = (value: string) => withMapEntry("compositionControlOverrides", "ctl-removed", value)
    // The editor keeps an override after its control is removed: such an override is never drawn.
    expect(problemOf(orphan("See you next week!"))).toBeNull()
    expect(problemOf(orphan("#ff3366"))).toBeNull()
    expect(problemOf(orphan("url(https://planted.example/x.png)"))?.message).toBe(ADDRESS_REFUSALS.style)
    expect(problemOf(orphan("u\\72l(x)"))?.message).toBe(ADDRESS_REFUSALS.style)
  })
})
