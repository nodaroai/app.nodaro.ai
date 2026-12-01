/**
 * Publishing keeps a node's configuration and strips what it holds (`isHeldKey`, @nodaro/render-rules
 * node-settings.ts), reading the configuration as an allowlist from the fields its data type
 * declares (`NODE_DATA_FIELDS`). So a declared field that is really a run's output, a file's address
 * or an asset id would be kept as configuration unless a held rule names it: an author's renders and
 * assets would ride along in a published app.
 *
 * This census fails a declared field NAMED like one (an address, an asset id, a `generated…` or
 * `composite_…` output, a scene's frames, clips and tracks, a pipeline's pointer or state) that no
 * held rule covers. Name it in the run-result registry (run-result-keys.ts), the held lists
 * (node-settings.ts: `HELD_RESULT_KEYS_BY_TYPE`, `PIPELINE_ENTITY_KEYS`) or, for a node unit, an
 * output handle's `from` in its manifest; or, when a publish must keep it, in `CONFIGURED_BY_DESIGN`
 * below with the reason.
 */
import { describe, expect, it } from "vitest"
import { NODE_DATA_FIELDS, isHeldKey } from "@nodaro/render-rules"

/** Named like an output, an address or an asset id, or a pipeline's pointer or state. */
const LOOKS_HELD =
  /(?:_url|_urls|Url|Urls)$|(?:_asset_id|_asset_ids|AssetId|AssetIds)$|^generated|^composite_|_keyframes?$|_clips$|_track$|^last_frame$|^pipeline_|^is_stale$/

/** `type.field` declared fields named like one that a publish keeps, each with why. */
const CONFIGURED_BY_DESIGN: Readonly<Record<string, string>> = {
  "generative-pipeline.pipeline_id":
    "the node's own pipeline, read as its output while the pipeline runs (execution-graph.ts); not a node the pipeline manages",
}

describe("a declared field named like a result, an address or an asset id is held", () => {
  it("every such field is covered by a held rule (or listed as configuration with its reason)", () => {
    const unheld = Object.entries(NODE_DATA_FIELDS).flatMap(([type, { fields }]) =>
      fields
        .filter((field) => LOOKS_HELD.test(field) && !isHeldKey(field, type) && !Object.hasOwn(CONFIGURED_BY_DESIGN, `${type}.${field}`))
        .map((field) => `${type}.${field}`),
    )
    expect(unheld, "name each in run-result-keys.ts or HELD_RESULT_KEYS_BY_TYPE (node-settings.ts), so a publish strips it").toEqual([])
  })

  it("a pipeline's pointers and state are held on every node it manages", () => {
    for (const type of ["scene", "character", "location", "object", "creature"]) {
      for (const key of ["pipeline_id", "pipeline_entity_id", "pipeline_owned", "pipeline_state", "is_stale"]) {
        if (NODE_DATA_FIELDS[type]?.fields.includes(key)) expect(isHeldKey(key, type), `${type}.${key}`).toBe(true)
      }
    }
  })

  it("a node unit's run outputs are held from its own manifest", () => {
    expect(isHeldKey("generatedFirstFrames", "shot-cuts")).toBe(true)
    expect(isHeldKey("generatedLayerData", "split-into-layers")).toBe(true)
  })

  it("the pattern is not vacuous: it finds the scene's renders, and they are held", () => {
    const scene = NODE_DATA_FIELDS["scene"]!.fields.filter((field) => LOOKS_HELD.test(field))
    expect(scene).toEqual(expect.arrayContaining(["composite_video", "generated_clips", "generated_keyframes", "last_frame", "scene_audio_track"]))
    for (const field of scene) expect(isHeldKey(field, "scene"), field).toBe(true)
  })

  it("lists no configuration that is gone or already held", () => {
    for (const key of Object.keys(CONFIGURED_BY_DESIGN)) {
      const [type, field] = [key.slice(0, key.indexOf(".")), key.slice(key.indexOf(".") + 1)]
      expect(NODE_DATA_FIELDS[type]?.fields, key).toContain(field)
      expect(isHeldKey(field, type), key).toBe(false)
    }
  })
})
