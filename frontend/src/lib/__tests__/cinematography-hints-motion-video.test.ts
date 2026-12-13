import { describe, it, expect } from "vitest"
import { getParameterPromptHint, VIDEO_TERM_WITH_HINT_PICKER_TYPES } from "@nodaro/prompts/picker-catalogs"
import { renderDirectionHints } from "@nodaro/prompts/prompt-builder"
import { collectCinematographyHints, pickerInjectionOptions, STILL_IMAGE_EXCLUDE_TYPES } from "../cinematography-hints"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"

/**
 * A wired Camera Motion / Action FX / Temporal / Loop Subject picker on a VIDEO
 * consumer honours its hint mode: `compact` injects the same `term (hint)`
 * fragment a stored `direction.<field>` folds (the direction registry's video
 * rendering); `full` injects the picker's full text, unchanged (the approved
 * camera paragraphs). Still consumers keep the picker's own mode. The backend
 * payload builder mirrors this collector: `payload-builder-prompt-hints.test.ts`
 * ("payload-builder-motion-picker-video-parity") holds the orchestrator to the
 * same rule.
 */

const n = (nodes: unknown[]) => nodes as unknown as WorkflowNode[]
const e = (edges: unknown[]) => edges as unknown as WorkflowEdge[]

const PICKS: ReadonlyArray<readonly [string, Record<string, unknown>, Record<string, unknown>]> = [
  ["camera-motion", { cameraMotion: "truck-left" }, { cameraMotion: "truck-left" }],
  ["action-fx", { actionFx: ["avalanche", "tornado"] }, { actionFx: ["avalanche", "tornado"] }],
  ["temporal", { temporalSpeed: "slow-motion" }, { temporalSpeed: "slow-motion" }],
  ["loop-subject", { loopSubject: "ocean-waves" }, { loopSubject: "ocean-waves" }],
]

function hintsFor(
  consumerType: string,
  pickerType: string,
  data: Record<string, unknown>,
  options?: Parameters<typeof collectCinematographyHints>[3],
) {
  const nodes = n([{ id: "c", type: consumerType, data: {} }, { id: "p", type: pickerType, data }])
  const edges = e([{ id: "w", source: "p", target: "c", targetHandle: "cinematography" }])
  return collectCinematographyHints("c", nodes, edges, options)
}

describe("collectCinematographyHints — motion pickers on a video consumer", () => {
  it("covers exactly the four motion picker types", () => {
    expect([...VIDEO_TERM_WITH_HINT_PICKER_TYPES].sort()).toEqual(PICKS.map(([type]) => type).sort())
  })

  for (const consumer of ["generate-video", "image-to-video", "text-to-video", "extend-video"]) {
    for (const [type, data, direction] of PICKS) {
      for (const hintMode of ["full", "compact"] as const) {
        it(`${consumer} ← ${type} (${hintMode}) = ${hintMode === "compact" ? "the direction registry's fragment" : "the picker's full text"}`, () => {
          const registry = renderDirectionHints(direction, { surface: "video" })
          expect(registry.length).toBeGreaterThan(0)
          const full = getParameterPromptHint({ id: "p", type, data: { ...data, hintMode } } as never)
          expect(full).not.toBe(registry.join(", "))
          expect(hintsFor(consumer, type, { ...data, hintMode }, { surface: "video" })).toEqual([
            hintMode === "compact" ? registry.join(", ") : full,
          ])
        })
      }
    }
  }

  it("a compact picker with no surface (or the image surface) keeps its bare term", () => {
    for (const [type, data] of PICKS) {
      const picker = { id: "p", type, data: { ...data, hintMode: "compact" } }
      const own = getParameterPromptHint(picker as never)
      expect(hintsFor("generate-video", type, picker.data), type).toEqual([own])
      expect(hintsFor("generate-video", type, picker.data, { surface: "image" }), type).toEqual([own])
    }
  })
})

describe("collectCinematographyHints — still consumers are unchanged", () => {
  for (const [type, data] of PICKS) {
    it(`generate-image ← ${type}: the picker's own (mode-driven) hint, or nothing for a video-only picker`, () => {
      const picker = { id: "p", type, data: { ...data, hintMode: "compact" } }
      const hints = hintsFor("generate-image", type, picker.data, { excludeTypes: STILL_IMAGE_EXCLUDE_TYPES })
      expect(hints).toEqual(STILL_IMAGE_EXCLUDE_TYPES.has(type) ? [] : [getParameterPromptHint(picker as never)])
    })
  }
})

describe("pickerInjectionOptions — what the picker's own previews show", () => {
  const picker = { id: "p", type: "camera-motion", data: { cameraMotion: "truck-left", hintMode: "compact" } }
  const fullPicker = { ...picker, data: { ...picker.data, hintMode: "full" } }
  const graph = (targets: ReadonlyArray<readonly [string, string, string]>, source: unknown = picker) => ({
    nodes: n([source, ...targets.map(([id, type]) => ({ id, type, data: {} }))]),
    edges: e(targets.map(([id, , handle]) => ({ id: `w-${id}`, source: "p", target: id, targetHandle: handle }))),
  })

  it("reads as the video fold when every wire is a video consumer's hint input", () => {
    const { nodes, edges } = graph([["v1", "generate-video", "cinematography"], ["v2", "image-to-video", "look"]])
    const opts = pickerInjectionOptions(picker as never, nodes, edges)
    expect(opts).toEqual({ surface: "video" })
    // …and that preview is exactly what the consumer's collector injects.
    expect(getParameterPromptHint(picker as never, { nodes, edges }, opts)).toBe(
      collectCinematographyHints("v1", nodes, edges, { surface: "video" })[0],
    )
    // A FULL picker's preview is its full text on video too: the lever works there.
    const fullNodes = n([fullPicker, ...nodes.slice(1)])
    expect(getParameterPromptHint(fullPicker as never, { nodes: fullNodes, edges }, opts)).toBe(
      getParameterPromptHint(fullPicker as never, { nodes: fullNodes, edges }),
    )
    expect(collectCinematographyHints("v1", fullNodes, edges, { surface: "video" })[0]).toBe(
      getParameterPromptHint(fullPicker as never, { nodes: fullNodes, edges }),
    )
  })

  it("keeps the picker's own mode when unwired, or when any wire is not a video hint input", () => {
    const unwired = graph([])
    expect(pickerInjectionOptions(picker as never, unwired.nodes, unwired.edges)).toBeUndefined()
    const mixed = graph([["v1", "generate-video", "cinematography"], ["t", "llm-chat", "prompt"]])
    expect(pickerInjectionOptions(picker as never, mixed.nodes, mixed.edges)).toBeUndefined()
    const still = graph([["i", "generate-image", "look"]])
    expect(pickerInjectionOptions(picker as never, still.nodes, still.edges)).toBeUndefined()
    const promptWire = graph([["v1", "generate-video", "prompt"]])
    expect(pickerInjectionOptions(picker as never, promptWire.nodes, promptWire.edges)).toBeUndefined()
  })

  it("leaves every other picker type to its own surface rule (Style keeps its image wording in its preview)", () => {
    const style = { id: "p", type: "style", data: { style: "anime" } }
    const { nodes, edges } = graph([["v1", "generate-video", "cinematography"]], style)
    expect(pickerInjectionOptions(style as never, nodes, edges)).toBeUndefined()
  })
})
