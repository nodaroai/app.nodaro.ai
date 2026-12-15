// A property of the address rule (`project-addresses.ts`), over many random projects shaped as the editor saves them
// (clips, reversed clips with their copies, captions and titles whose text holds web addresses, shapes, Lottie items
// with their override maps, compositions with controls, markers, media entries on this deployment's storage):
// every one passes as it is, and with ONE hostile value planted anywhere a source key, a media address or a drawn
// field can be, every one is refused, at the planted field's path. Seeded, so a failure names its seed.
// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/realistic-project.json
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { ADDRESS_REFUSALS, projectAddressProblem } from "../project-addresses.js"
import { editorSavedForm } from "./editor-saved-form.js"

const OWN = "https://media.example.com"
const RULE = { ownStorage: { publicUrl: OWN, fallbackDomain: "" } } as const
const FIXTURE = fileURLToPath(new URL("../../editor-agent/__tests__/fixtures/realistic-project.json", import.meta.url))
const SAVED = editorSavedForm(JSON.parse(readFileSync(FIXTURE, "utf8"))) as { projectJson: { project: { timeline: { items: Item[] } } } }
const FIXTURE_ITEMS: readonly Item[] = SAVED.projectJson.project.timeline.items

type Item = Record<string, unknown>
type Rng = () => number

/** mulberry32: a small seeded generator, so every run (and every failure) is repeatable. */
function rngOf(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const pick = <T>(rng: Rng, from: readonly T[]): T => from[Math.floor(rng() * from.length)]!
const hex = (rng: Rng, n: number) => Array.from({ length: n }, () => "0123456789abcdef"[Math.floor(rng() * 16)]).join("")
const uuid = (rng: Rng) => `${hex(rng, 8)}-${hex(rng, 4)}-4${hex(rng, 3)}-8${hex(rng, 3)}-${hex(rng, 12)}`

/** Colours in every form the editor writes. */
const COLOURS = ["#ffffff", "#3b82f6", "#ffcc0055", "#FFD400", "#fff", "rgba(0,0,0,0.6)", "rgba(0, 0, 0, 0.5)", "oklch(0.65 0.20 250)", "transparent", ""]
/** Text a person types, web addresses and loading-looking text included: never held to the rule. */
const TEXTS = ["Welcome!", "See https://example.org for more", "www.example.com", "Mr.Smith at 9.30", "url(https://example.org)", "A/B and/or", "16:9", "こんにちは", "<font color=\"red\">hi</font>", "javascript:void(0) is not run"]
const FONTS = ["Inter", "Inter Tight", "Bebas Neue", "Noto Sans JP", "Playfair Display"]

/** A random project as the editor saves one. */
function project(rng: Rng): Record<string, unknown> {
  const media: Record<string, Record<string, unknown>> = {}
  const items: Item[] = []
  const count = 3 + Math.floor(rng() * 12)
  for (let n = 0; n < count; n++) {
    const base = structuredClone(pick(rng, FIXTURE_ITEMS))
    base.id = uuid(rng)
    if (typeof base.label === "string") base.label = pick(rng, TEXTS)
    if (typeof base.text === "string") base.text = pick(rng, TEXTS)
    if (typeof base.color === "string") base.color = pick(rng, COLOURS)
    if (typeof base.fontFamily === "string") base.fontFamily = pick(rng, FONTS)
    if (typeof base.mediaId === "string") {
      const mediaId = uuid(rng)
      base.mediaId = mediaId
      // A clip's source is "" or absent once saved.
      if (rng() < 0.5) delete base.src
      media[mediaId] = rng() < 0.8 ? { ref: uuid(rng), name: pick(rng, TEXTS), type: "video/mp4", assetUrl: `${OWN}/user-uploads/${uuid(rng)}.mp4`, assetId: uuid(rng) } : { ref: "", name: "local.mov", type: "video/quicktime", deviceOnly: true }
      if (base.type === "video" && rng() < 0.3) {
        Object.assign(base, {
          isReversed: true,
          reverseConformStatus: "ready",
          reverseConformSrc: `blob:https://editor.example.com/${uuid(rng)}`,
          reverseConformPath: `media/${mediaId}/cache/reverse-conform/v2__full__source__${mediaId}__0__300.mp4`,
          reverseConformKey: `v2__full__source__${mediaId}__0__300`,
          reverseConformPreviewUsesProxy: rng() < 0.5,
          reverseConformPreviewFps: 30,
        })
      }
    }
    items.push(base)
  }
  items.push({ id: uuid(rng), type: "shape", shapeType: "rectangle", fillColor: pick(rng, COLOURS), strokeColor: pick(rng, COLOURS), gradientStartColor: pick(rng, COLOURS), isMask: rng() < 0.5, maskFeather: Math.floor(rng() * 100) })
  items.push({ id: uuid(rng), type: "lottie", mediaId: uuid(rng), src: "", textOverrides: { "s:url": pick(rng, TEXTS) }, colorOverrides: { "s:imagePath": "#ff0000" }, slotOverrides: { href: [1, 2], scale: 0.5 } })
  const fill = uuid(rng)
  const text = uuid(rng)
  items.push({ id: uuid(rng), type: "composition", compositionId: "comp", compositionControlOverrides: { [fill]: pick(rng, COLOURS.filter((c) => c !== "")), [text]: pick(rng, TEXTS) } })
  return {
    format: 1,
    projectJson: {
      version: "1.0",
      project: {
        id: uuid(rng),
        name: pick(rng, TEXTS),
        description: pick(rng, TEXTS),
        metadata: { width: 1920, height: 1080, fps: 30, backgroundColor: "#000000" },
        timeline: {
          tracks: [{ id: uuid(rng), name: pick(rng, TEXTS), color: pick(rng, COLOURS) }],
          items,
          markers: [{ id: uuid(rng), frame: 30, label: pick(rng, TEXTS), color: pick(rng, COLOURS) }],
          compositions: [
            {
              id: "comp",
              items: [],
              backgroundColor: pick(rng, COLOURS),
              compositionControls: {
                version: 1,
                controls: [
                  { id: fill, name: "Accent", targetItemId: "x", property: "shape.fillColor", kind: "color", defaultValue: "#ff3366" },
                  { id: text, name: "Headline", targetItemId: "y", property: "text.text", kind: "text", defaultValue: pick(rng, TEXTS) },
                ],
              },
            },
          ],
        },
      },
      mediaReferences: Object.keys(media).map((id) => ({ id, fileName: pick(rng, TEXTS), mimeType: "video/mp4" })),
    },
    media,
  }
}

const MAP_NAMES = ["textOverrides", "colorOverrides", "slotOverrides", "compositionControlOverrides"]

/** Every object of `doc` a field could be planted in, with its path: never a map keyed by ids (its keys are ids). */
function objectsOf(doc: unknown): Array<{ path: Array<string | number>; at: Record<string, unknown> }> {
  const found: Array<{ path: Array<string | number>; at: Record<string, unknown> }> = []
  for (const { path, at } of everyObject(doc)) if (!isIdKeyedMap(path)) found.push({ path, at })
  return found
}

/** Every map keyed by ids in `doc` but the media map (planted into as "media"), with its path. */
function mapsOf(doc: unknown): Array<{ path: Array<string | number>; at: Record<string, unknown>; name: string }> {
  return everyObject(doc)
    .filter(({ path }) => isIdKeyedMap(path) && path.length > 1)
    .map(({ path, at }) => ({ path, at, name: String(path.at(-1)) }))
}

const isIdKeyedMap = (path: Array<string | number>): boolean => MAP_NAMES.includes(String(path.at(-1))) || (path.length === 1 && path[0] === "media")

function everyObject(doc: unknown): Array<{ path: Array<string | number>; at: Record<string, unknown> }> {
  const found: Array<{ path: Array<string | number>; at: Record<string, unknown> }> = []
  const walk = (value: unknown, path: Array<string | number>) => {
    if (Array.isArray(value)) return value.forEach((v, i) => walk(v, [...path, i]))
    if (typeof value !== "object" || value === null) return
    found.push({ path, at: value as Record<string, unknown> })
    for (const [k, v] of Object.entries(value)) walk(v, [...path, k])
  }
  walk(doc, [])
  return found
}

/** A new key each map takes (the editor's shape for it), and a value no such map holds. */
const MAP_PLANT_KEY: Readonly<Record<string, string>> = { textOverrides: "99", colorOverrides: "c99", slotOverrides: "planted", compositionControlOverrides: "ctl-planted" }

/** Source keys, as the editor names them and spelled otherwise. */
const SOURCE_KEYS = ["src", "audioSrc", "thumbnailUrl", "thumbnail", "reverseConformSrc", "reverseConformPreviewSrc", "reverseConformPath", "reverseConformPreviewPath", "posterUrl", "href", "srcset", "SRC", "audio_src", "imageURI", "maskPath"]
/** Values no source key, media entry or drawn field may hold: every one names somewhere else, or loads. */
const HOSTILE_ADDRESSES = [
  "https://planted.example/x.mp4",
  "http://planted.example/x.mp4",
  "//planted.example/x.mp4",
  "HTTPS://PLANTED.EXAMPLE/X",
  " https://planted.example/x",
  "blob:https://planted.example/x",
  "data:image/svg+xml;base64,PHN2Zz4=",
  "javascript:alert(1)",
  "https://media.example.com.planted.example/x",
  "https://user@media.example.com/x",
  "../planted/x.mp4",
]
const HOSTILE_STYLES = ["url(https://planted.example/x.png)", "#fff), url(https://planted.example/x.png", "image-set(\"https://planted.example/x.png\" 1x)"]
const COLOUR_KEYS = ["fillColor", "strokeColor", "gradientEndColor", "color", "backgroundColor", "shadowColor"]

const RUNS = 400

describe("random projects as the editor saves them", () => {
  it(`${RUNS} of them pass as they are`, () => {
    for (let seed = 1; seed <= RUNS; seed++) expect(projectAddressProblem(project(rngOf(seed)), RULE), `seed ${seed}`).toBeNull()
  })

  it(`${RUNS} of them, each with one hostile value planted anywhere, are each refused at the planted field`, () => {
    const kinds = { source: 0, media: 0, style: 0, map: 0 }
    for (let seed = 1; seed <= RUNS; seed++) {
      const rng = rngOf(seed * 7919)
      const doc = project(rng)
      const kind = pick(rng, ["source", "source", "media", "style", "map"] as const)
      let path: Array<string | number>
      let message: string
      if (kind === "media") {
        const ids = Object.keys(doc.media as Record<string, unknown>)
        if (ids.length === 0) continue
        const id = pick(rng, ids)
        ;(doc.media as Record<string, Record<string, unknown>>)[id]!.assetUrl = pick(rng, HOSTILE_ADDRESSES)
        path = ["media", id, "assetUrl"]
        message = ADDRESS_REFUSALS.mediaAddress
      } else if (kind === "map") {
        // Under a map keyed by ids: an entry holding a source key, an outside address or a loading CSS function.
        const map = pick(rng, mapsOf(doc))
        const key = MAP_PLANT_KEY[map.name]!
        map.at[key] = pick(rng, [{ src: pick(rng, HOSTILE_ADDRESSES) }, { assetUrl: pick(rng, HOSTILE_ADDRESSES) }, { fillColor: pick(rng, HOSTILE_STYLES) }, [pick(rng, HOSTILE_ADDRESSES)]])
        path = [...map.path, key]
        message = ADDRESS_REFUSALS.idKeyedValue
      } else {
        const target = pick(rng, objectsOf(doc))
        const key = kind === "source" ? pick(rng, SOURCE_KEYS) : pick(rng, COLOUR_KEYS)
        target.at[key] = kind === "source" ? pick(rng, HOSTILE_ADDRESSES) : pick(rng, HOSTILE_STYLES)
        path = [...target.path, key]
        message = kind === "source" ? ADDRESS_REFUSALS.sourceField : ADDRESS_REFUSALS.style
      }
      kinds[kind] += 1
      expect(projectAddressProblem(doc, RULE), `seed ${seed}: ${kind} at ${path.join(".")}`).toEqual({ path, message })
    }
    // Every kind was planted, many times.
    for (const count of Object.values(kinds)) expect(count).toBeGreaterThan(50)
  })
})
