/**
 * Where a node unit's wired input lands when it is not a data field (decided
 * 2026-10-18; tools/units/README.md). A JSON input (accepts "look") keeps the
 * wired value as a string. A many-wire media input (`many: true`) keeps one
 * row per upstream node, in the order of the workflow's edge list, each with
 * the upstream node's id (what Audio Sync's `sources` does by hand). An image
 * input that names no data field (decided 2026-11-27) keeps its wired picture's
 * URL, by its own id, as a JSON input keeps its string: a unit with several
 * image inputs (Long Image's product, style and subject pictures) tells them
 * apart, where an input routed by its source's type would put every picture in
 * one place. Both engines' resolvers call this, so a unit's payload.ts and its
 * exec.ts read the same `unitInputs`. Pure.
 */
import { PARAMETER_NODE_TYPES } from "@nodaro/shared/catalogs"

/** One source of a many-wire input: the upstream node, its media, and whether that media is a video or an audio. */
export interface UnitSourceRow {
  readonly id: string
  readonly url: string
  readonly kind: "video" | "audio"
}

/** What a unit input lands as: a JSON input's string, an image input's URL, or a many-wire input's rows. */
export type UnitInputValue = string | readonly UnitSourceRow[]

/** The lane an input's wires land in. */
export type UnitInputLane = "many" | "json" | "image" | "model3d"

/** The part of a unit input handle the lanes read (both kits' UnitInputHandle satisfy it). */
interface LaneInput {
  readonly id: string
  readonly accepts: ReadonlyArray<string>
  readonly many?: true
  readonly field?: string
}

/** The part of a unit definition / descriptor the lanes read. */
interface LaneUnit<H extends LaneInput> {
  readonly execution: { readonly kind: string }
  readonly handles: { readonly inputs: ReadonlyArray<H> }
}

/**
 * The input of `unit` a wire on target handle `handle` lands on. Undefined
 * for no unit, no handle, a handle the unit does not declare, or a use-case
 * unit — its inputs are routed by `routeUseCaseInput`, never by these lanes.
 */
export function unitInputHandleIn<H extends LaneInput>(unit: LaneUnit<H> | undefined, handle: string | null | undefined): H | undefined {
  if (!unit || !handle || unit.execution.kind === "use-case") return undefined
  return unit.handles.inputs.find((h) => h.id === handle)
}

/**
 * The lane an input's wires land in: "many" for an input that takes every
 * wire, "json" for a JSON input, "image" for an image input that names no
 * data field; undefined for any other input (it has a data field, and is
 * routed by its source's type). The validator lets no lane declare a field,
 * a JSON input accepts nothing but "look" and an image lane nothing but
 * "image". A 3D model input (accepts "model3d", decided 2026-12-27) is its
 * own lane: it keeps the wired model file's URL by its own id, never a data
 * field. The image and model lanes land as the JSON lane does
 * (`unitInputLanding`).
 */
export function unitInputLaneOf(h: LaneInput): UnitInputLane | undefined {
  if (h.many === true) return "many"
  if (h.accepts.includes("look")) return "json"
  if (h.accepts.includes("model3d")) return "model3d"
  return h.field === undefined && h.accepts.length > 0 && h.accepts.every((k) => k === "image") ? "image" : undefined
}

/**
 * Whether a wire from a node of `sourceType` may land in a unit lane at all.
 * A parameter picker (mood, lens, …) is an additive prompt hint, never a
 * value: both resolvers skip it before routing, unless it is also a text
 * source (Text Prompt), which carries its text like any text source.
 * `textSources` is the calling engine's text-source set (the server's
 * TEXT_SOURCE_NODE_TYPES, the editor's TEXT_PRODUCER_TYPES).
 */
export function unitLaneTakesSource(sourceType: string | undefined, textSources: ReadonlySet<string>): boolean {
  return !sourceType || !PARAMETER_NODE_TYPES.has(sourceType) || textSources.has(sourceType)
}

/**
 * Land one wire on a unit input that holds `current`.
 * - many: a row per upstream node — the first wire from a node wins, a wire
 *   whose upstream produced nothing adds no row (the input is still recorded,
 *   as `[]` when it has no row yet). The `kind ?? "video"` default is for a
 *   caller that passes no kind (it could not tell the media): it is read as
 *   video, the pricier chain, so a run is never under-quoted.
 * - json, and image (a picture's URL): the wired string; of two real wires
 *   the last wins. A wired input whose upstream produced nothing records ""
 *   so the unit refuses the run (as Edit Plan's `offsets` does), never reads
 *   it as unwired — but an empty wire never erases a real value another wire
 *   landed.
 */
export function unitInputLanding(
  current: UnitInputValue | undefined,
  input: {
    readonly many: boolean
    readonly json: boolean
    readonly sourceNodeId: string
    readonly value: string
    readonly kind: "video" | "audio" | undefined
  },
): UnitInputValue {
  if (input.many) {
    const rows: readonly UnitSourceRow[] = Array.isArray(current) ? current : []
    if (input.value === "" || rows.some((r) => r.id === input.sourceNodeId)) return rows
    return [...rows, { id: input.sourceNodeId, url: input.value, kind: input.kind ?? "video" }]
  }
  if (input.value === "") return typeof current === "string" ? current : ""
  return input.value
}

/**
 * A node's sources in its chosen order: the ids `order` lists first (each
 * once, an id no longer wired skipped), then the rest in wire order — the
 * Audio Sync rule, one row per upstream node (a second row from a node is
 * dropped, wherever it stands). The one ordering rule: both engines' code for
 * a node that orders its sources calls it — a many-wire input's rows (keyed by
 * `id`), a use-case node's recordings (`orderUseCaseMedia`, keyed by
 * `nodeId`). Pure.
 */
export function orderSourceRows<T extends { readonly id: string }>(rows: readonly T[], order: readonly string[] | undefined): T[]
export function orderSourceRows<T>(rows: readonly T[], order: readonly string[] | undefined, keyOf: (row: T) => string): T[]
export function orderSourceRows<T>(rows: readonly T[], order: readonly string[] | undefined, keyOf: (row: T) => string = (r) => (r as { readonly id: string }).id): T[] {
  const listed = [...new Set(order ?? [])]
  const ordered = [
    ...listed.flatMap((id) => {
      const row = rows.find((r) => keyOf(r) === id)
      return row === undefined ? [] : [row]
    }),
    ...rows.filter((r) => !listed.includes(keyOf(r))),
  ]
  const seen = new Set<string>()
  return ordered.filter((r) => (seen.has(keyOf(r)) ? false : (seen.add(keyOf(r)), true)))
}
