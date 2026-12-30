// @test-watches frontend/src/nodes/**
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { APP_SETTING_FIELDS, appSettingCorrection, type RouteHiddenChoices } from "@nodaro/render-rules"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"

/**
 * An app's page moves a length, a size or a shape the app was saved with and does not offer: each field's card does,
 * as soon as it is drawn. A run no page starts (the API, the SDK, the CLI, MCP) has no card, so the server moves the
 * value, by a table of what each card lists (`appSettingCorrection`, packages/render-rules app-setting-choices.ts).
 * This holds the table to the cards: every field, for every model, at values its card lists, values of another model,
 * values nothing lists and none at all, with and without the publisher's restriction.
 */

// The cards' own rules run as they are; what they draw is not looked at.
vi.mock("@/components/ui/select", async (importOriginal) => ({ ...(await importOriginal<object>()), Select: () => null }))
vi.mock("@/components/editor/config-panels/aspect-ratio-selector", async (importOriginal) => ({ ...(await importOriginal<object>()), AspectRatioSelector: () => null }))
/** The choices of a model that no path of its routing serves right now. */
const h = vi.hoisted(() => ({ hidden: {} as Record<string, unknown> }))
vi.mock("@/lib/surface-availability", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  routeHiddenChoicesOf: (model: string) => h.hidden[model] ?? null,
}))

import { NODE_DEF_MAP } from "@/types/nodes"
import { videoRunStart } from "@/components/editor/workflow-editor/video-run-start"
import { ConfigFieldRenderer } from "../config-field-renderer"
import { getExposableFields } from "../exposable-fields"
import type { RunGraph } from "../quick-field-card"

type Data = Record<string, unknown>
type Allowed = Array<string | number | boolean>

interface Case {
  readonly nodeType: string
  readonly field: string
  readonly data: Data
  /** The app's own settings, where `data` holds a model the run names in their place. */
  readonly saved?: Data
  readonly allowedValues?: Allowed
  readonly runGraph?: RunGraph
}

const NODE = "n"

/** What each case's card writes by itself when it is drawn, all of them drawn at once. */
function pageCorrections(cases: readonly Case[]): Array<Data | undefined> {
  const written: Array<Data | undefined> = cases.map(() => undefined)
  render(
    <>
      {cases.map((c, i) => (
        <ConfigFieldRenderer
          key={i}
          nodeType={c.nodeType}
          field={c.field}
          value={c.data[c.field]}
          nodeData={c.data}
          nodeId={NODE}
          runGraph={c.runGraph}
          allowedValues={c.allowedValues}
          onChange={(value) => { written[i] = { ...written[i], [c.field]: value } }}
          onPatch={(patch) => { written[i] = { ...written[i], ...patch } }}
        />
      ))}
    </>,
  )
  cleanup()
  return written
}

const serverCorrection = (c: Case): Data | undefined =>
  appSettingCorrection(
    { nodeType: c.nodeType, field: c.field, data: c.data, saved: c.saved, allowedValues: c.allowedValues },
    {
      start: () => (c.runGraph ? videoRunStart(NODE, c.runGraph.nodes, c.runGraph.edges, c.runGraph.rerunIds) : undefined),
      hiddenOf: (model) => (h.hidden[model] ?? null) as RouteHiddenChoices | null,
    },
  )

/** A field saved empty is left so by the server, where the page fills in the first choice of a tile grid or a select. */
const leftEmpty = (c: Case): boolean => (c.data[c.field] === undefined || c.data[c.field] === null || c.data[c.field] === "") && c.allowedValues === undefined

function expectAlike(cases: readonly Case[]): number {
  const page = pageCorrections(cases)
  let moved = 0
  const apart = cases.flatMap((c, i): object[] => {
    const server = serverCorrection(c)
    if (page[i] !== undefined) moved += 1
    if (leftEmpty(c)) return server === undefined || "dynamicRange" in server ? [] : [{ ...c, server }]
    return JSON.stringify(server, unset) === JSON.stringify(page[i], unset) ? [] : [{ nodeType: c.nodeType, field: c.field, data: c.data, allowedValues: c.allowedValues, page: page[i], server }]
  })
  expect(apart.slice(0, 8)).toEqual([])
  return moved
}
/** A cleared setting is written as undefined, which JSON would drop. */
const unset = (_key: string, value: unknown) => (value === undefined ? "(cleared)" : value)

/** The models an app's user can pick on a node, and two it cannot know. */
function modelsOf(nodeType: string): Array<string | undefined> {
  const field = getExposableFields(nodeType).find((f) => f.key === "provider")
  const listed = field?.options?.map((o) => o.value) ?? []
  return listed.length > 0 ? [...listed, undefined, "no-such-model"] : [undefined]
}

/** The other settings of a node that change what a card lists. */
const BESIDE: Readonly<Record<string, readonly Data[]>> = {
  "generate-image": [{ outputFormat: "gif" }, { outputFormat: "png" }, { providers: ["nano-banana-2", "gpt-image-2"] }],
  "generate-video": [{ draft: true }, { dynamicRange: "hdr", resolution: "1080p" }, { mode: "pro" }, { kling3Mode: "4K" }, { resolution: "1440p", fps: 50 }, { sound: false }, { duration: 16 }, { providers: ["seedance-2", "veo3"] }],
  "video-to-video": [{ draft: true }],
  "video-upscale": [{ mode: "sharp" }, { mode: "transparent" }],
  "cinematic-avatar": [{ autoDuration: true }],
  "video-overlay": [{ baseFit: "contain", backgroundColor: "#000000" }],
  "lip-sync": [{ seed: 4 }],
}

const TEXT_VALUES: Readonly<Record<string, readonly unknown[]>> = {
  shape: ["16:9", "1:1", "21:9", "4:5", "3:2", "auto", "adaptive", "UHD", "source", "7:5"],
  size: ["480p", "720p", "1080p", "4k", "4K", "2K", "1K", "8K", "540p", "768P", "512P", "1080P", "1 MP", "999p", 720],
  length: [5, 8, 10, 16, 40, -1, 4.5, "5", "auto"],
}
const kindOf = (field: string) => (/aspect/i.test(field) ? "shape" : /duration/i.test(field) ? "length" : "size")

/** The publisher's restrictions a field is tried with. */
const RESTRICTIONS: Readonly<Record<string, readonly Allowed[]>> = {
  shape: [["1:1", "9:16"], ["21:9"], ["7:5"]],
  size: [["720p", "1080p", "1080", 1080, "2K"], ["4k"], ["580p"], ["999p"]],
  length: [[8, 10], [15], [99]],
}

const FIELDS = Object.entries(APP_SETTING_FIELDS).flatMap(([nodeType, fields]) => fields.map((field) => [nodeType, field] as const))

afterEach(() => { h.hidden = {} })

// Thousands of cards are drawn for a field: every model, at every value.
describe("the server moves a saved value where the app's page does", { timeout: scaledTimeout(20_000) }, () => {
  it.each(FIELDS)("%s: %s", (nodeType, field) => {
    const kind = kindOf(field)
    const values = [undefined, null, "", ...TEXT_VALUES[kind]!]
    const cases: Case[] = []
    for (const provider of modelsOf(nodeType)) {
      const model = provider === undefined ? {} : { provider }
      for (const value of values) {
        const data = { ...model, ...(value === undefined ? {} : { [field]: value }) }
        cases.push({ nodeType, field, data }, ...RESTRICTIONS[kind]!.map((allowedValues) => ({ nodeType, field, data, allowedValues })))
      }
      for (const beside of BESIDE[nodeType] ?? []) {
        for (const value of values.slice(3)) cases.push({ nodeType, field, data: { ...model, ...beside, [field]: value } })
      }
    }
    // The field has a card, and the card moves something: neither side is quietly doing nothing.
    expect(getExposableFields(nodeType).some((f) => f.key === field)).toBe(true)
    expect(expectAlike(cases)).toBeGreaterThan(0)
  })

  it.each(FIELDS.filter(([nodeType]) => modelsOf(nodeType).length > 1))("%s: %s, for a model its user picks in place of the app's own", (nodeType, field) => {
    const kind = kindOf(field)
    const models = modelsOf(nodeType)
    const own = [models[0], models[Math.floor(models.length / 2)]]
    const cases = own.flatMap((saved) => models.filter((model) => model !== undefined).flatMap((provider) => RESTRICTIONS[kind]!.flatMap((allowedValues) =>
      [undefined, TEXT_VALUES[kind]![1], TEXT_VALUES[kind]![3]].map((value): Case => {
        const held = value === undefined ? {} : { [field]: value }
        return { nodeType, field, data: { provider, ...held }, saved: { ...(saved === undefined ? {} : { provider: saved }), ...held }, allowedValues }
      }))))
    const written = (data: Data, patch: Data | undefined): Data => ({ ...data, ...patch })
    // The server: what the run names over the app's own, moved until nothing moves.
    const made = cases.map((c) => {
      let data = c.data
      for (let patch = serverCorrection(c), rounds = 0; patch && rounds < 5; patch = serverCorrection({ ...c, data }), rounds++) data = written(data, patch)
      return data
    })
    // Drawn over what the run is made with, no card moves anything.
    expect(pageCorrections(cases.map((c, i) => ({ ...c, data: made[i]! }))).filter((patch) => patch !== undefined)).toEqual([])
    // The page: opened on the app's own settings, then drawn again with the model picked.
    const opened = pageCorrections(cases.map((c) => ({ ...c, data: c.saved! })))
    const picked = cases.map((c, i) => ({ ...c, data: written(written(c.saved!, opened[i]), { provider: c.data.provider }) }))
    const page = pageCorrections(picked).map((patch, i) => written(picked[i]!.data, patch))
    // Where the picked model takes none of the publisher's values there is nothing to choose from: both hold the same.
    const none = cases.map((c) => {
      const goesTo = (allowedValues?: Allowed) => appSettingCorrection({ nodeType, field, data: { ...c.data, [field]: "none of them" }, allowedValues })?.[field]
      return goesTo() !== undefined && goesTo(c.allowedValues) === undefined
    })
    const apart = cases.flatMap((c, i) => (!none[i] || made[i]![field] === page[i]![field] ? [] : [{ saved: c.saved, data: c.data, allowedValues: c.allowedValues, page: page[i], server: made[i] }]))
    expect(apart.slice(0, 8)).toEqual([])
    expect(none).toContain(true)
  })

  it("follows what the video starts from: a picture on its start frame, words alone, or a page that does not say", () => {
    const nodes = (data: Data) => [{ id: "p", type: "upload-image", position: { x: 0, y: 0 }, data: { url: "https://cdn.example.com/p.png" } }, { id: NODE, type: "generate-video", position: { x: 0, y: 0 }, data }]
    const wires = { frame: [{ id: "e", source: "p", target: NODE, sourceHandle: "image", targetHandle: "startFrame" }], words: [] }
    const cases = modelsOf("generate-video").flatMap((provider) =>
      [undefined, "480p", "512P", "768P", "1080P", "999p"].flatMap((resolution) => {
        const data = { prompt: "waves", ...(provider === undefined ? {} : { provider }), ...(resolution === undefined ? {} : { resolution }) }
        const base = { nodeType: "generate-video", field: "resolution", data }
        return [base, ...Object.values(wires).map((edges) => ({ ...base, runGraph: { nodes: nodes(data), edges, rerunIds: new Set([NODE]) } as unknown as RunGraph }))]
      }),
    )
    expect(expectAlike(cases)).toBeGreaterThan(0)
    // Hailuo 02 Standard renders 512P from a picture only.
    const hailuo = { nodeType: "generate-video", field: "resolution", data: { prompt: "waves", provider: "hailuo-standard", resolution: "999p" }, allowedValues: ["512P"] }
    const starts = Object.values(wires).map((edges) => ({ ...hailuo, runGraph: { nodes: nodes(hailuo.data), edges, rerunIds: new Set([NODE]) } as unknown as RunGraph }))
    expect(starts.map(serverCorrection)).toEqual([{ resolution: "512P" }, { resolution: undefined }])
    expectAlike(starts)
  })

  it("keeps one its model is not offered right now, and never moves one onto such a value", () => {
    h.hidden = { "seedance-2-5": { resolution: ["480p", "1080p"], duration: ["5", "auto"] }, "kling-4-5-preview": { resolution: ["720p"] } }
    const cases = ["seedance-2-5", "kling-4-5-preview", "seedance-2"].flatMap((provider) =>
      ["resolution", "duration"].flatMap((field) =>
        [...TEXT_VALUES[kindOf(field)]!, undefined].flatMap((value) =>
          [{}, { sound: false }, { draft: true }, { referenceTaskType: "edit" }].flatMap((beside) => {
            const c = { nodeType: "generate-video", field, data: { provider, ...beside, ...(value === undefined ? {} : { [field]: value }) } }
            return [c, ...RESTRICTIONS[kindOf(field)]!.map((allowedValues) => ({ ...c, allowedValues }))]
          }))))
    expect(expectAlike(cases)).toBeGreaterThan(0)
    expect(serverCorrection({ nodeType: "generate-video", field: "resolution", data: { provider: "seedance-2-5", resolution: "1080p" } })).toBeUndefined()
    expect(serverCorrection({ nodeType: "generate-video", field: "resolution", data: { provider: "seedance-2-5", resolution: "999p" } })).toEqual({ resolution: "720p" })
  })
})

describe("every length, size and shape the page moves is in the table", { timeout: scaledTimeout(20_000) }, () => {
  /** A setting's name as a node's data spells it. `modelSize` is how big a depth model is, not its picture. */
  const ofThisKind = (field: string) => /aspect|resolution|duration|size$|ratio/i.test(field) && field !== "modelSize"

  const lacking = [...NODE_DEF_MAP.keys()].flatMap((nodeType) =>
    getExposableFields(nodeType).filter((f) => ofThisKind(f.key) && !APP_SETTING_FIELDS[nodeType]?.includes(f.key)).map((f) => ({ nodeType, field: f.key, options: f.options?.map((o) => o.value) ?? [] })))

  it("a field of this kind that the table lacks is one whose card moves nothing, restricted or not", () => {
    const cases = lacking.flatMap(({ nodeType, field, options }) => modelsOf(nodeType).flatMap((provider) =>
      ["999p", "7:5", 9999, undefined, ...TEXT_VALUES[kindOf(field)]!].flatMap((value): Case[] => {
        const c = { nodeType, field, data: { ...(provider === undefined ? {} : { provider }), ...(value === undefined ? {} : { [field]: value }) } }
        // The first of its own choices alone, too: what a publisher restricts such a field to.
        return [c, ...[...RESTRICTIONS[kindOf(field)]!, options.slice(0, 1)].map((allowedValues) => ({ ...c, allowedValues }))]
      })))
    const page = pageCorrections(cases)
    expect([...new Set(cases.flatMap((c, i) => (page[i] === undefined ? [] : [`${c.nodeType}.${c.field}`])))]).toEqual([])
    expect(cases.length).toBeGreaterThan(0)
  })

  it("those are named in docs/embed-app-guide.md, as the ones that keep the value the app was saved with", () => {
    expect(lacking.map(({ nodeType, field }) => `${nodeType}.${field}`).sort()).toEqual([
      "ai-avatar.resolution",
      "cinematic-avatar.aspectRatio",
      "cinematic-avatar.resolution",
      "generate-music.duration",
      "generate-video-pro.duration",
      "long-image.resolution",
      "segment-objects.resolution",
      "speaker-view.targetAspect",
      "split-into-layers.size",
      "text-to-audio.duration",
      "texture-a-mesh.textureResolution",
      "ugc-script.targetDurationSec",
      "video-retake.aspectRatio",
    ])
  })
})
