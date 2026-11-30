/**
 * A trend's per-person face mask variants (lib/trends/face-mask-variants.ts,
 * decided 2026-10-27): which people are marked, the sets a run can leave
 * empty, each variant's boxes and key, its state, the run's pick (compose.ts),
 * the publish gate (publish-check.ts) and the slot-mark validation
 * (schemas.ts). The variant routes are pinned in
 * routes/__tests__/admin-trends-face-mask-variants.test.ts.
 */
import { describe, expect, it } from "vitest"
import { VIDEO_MASK_RECIPE } from "@nodaro/shared/media"
import { storedFaceMaskFor } from "../face-mask.js"
import type { FaceMaskMark } from "@nodaro/render-rules"
import { composeTrendRun, TrendRunError } from "../compose.js"
import { faceMaskSettingsKey } from "../face-mask.js"
import {
  emptiableOptionalPeople,
  emptiablePeople,
  faceMaskVariantBoxes,
  faceMaskVariantFor,
  faceMaskVariantKey,
  faceMaskVariantSets,
  faceMaskVariantsApply,
  faceMaskVariantsOverCap,
  faceMaskVariantsState,
  keptVariantsFor,
  markedPeople,
  withCurrentVariants,
} from "../face-mask-variants.js"
import { publishBlockers } from "../publish-check.js"
import { trendVersionDataSchema } from "../schemas.js"
import type { EngineEnvironment } from "../../engine-environments.js"
import type { TrendFaceMask, TrendFaceMaskVariant, TrendSlot, TrendVersionData, TrendPreviewClip } from "../types.js"

const SRC = "https://cdn.example.com/trends/t-1/source.mp4"
/**
 * A preview input clip current for the fixture's source at start 0, carrying
 * the matching cut of the data's current stored face mask when it has one:
 * publishing needs one (preview-clip.test.ts holds its rules).
 */
function previewClipFor(d: Pick<TrendVersionData, "source" | "faceMasking" | "faceMask" | "slots">): TrendPreviewClip {
  const mask = storedFaceMaskFor(d)
  return {
    videoUrl: "https://cdn.example/trends/t1/preview.mp4", durationSec: 5, width: 240, height: 320, frames: 150, sha256: "a".repeat(64),
    sourceVideoUrl: SRC, startSec: 0, recipe: "2", madeAt: "2026-10-27T10:00:00.000Z",
    ...(mask ? { faceMask: { url: "https://cdn.example/trends/t1/preview-mask.mp4", frames: 150, sha256: "b".repeat(64), sourceMaskUrl: mask.url } } : {}),
  }
}
const MASKING = { mode: "always" as const, threshold: 0.4 }
const box = (leftPct: number, from = 0, to = 359) => ({ fromFrame: from, toFrame: to, leftPct, topPct: 10, rightPct: leftPct + 20, bottomPct: 60 })
const slotMark = (slot: string, leftPct: number): FaceMaskMark => ({ label: { slot }, ...box(leftPct) })
const ERASED: FaceMaskMark = { label: "erased", ...box(0) }

const person = (key: string, required: boolean): TrendSlot => ({ key, kind: "person", label: { en: key }, required, roleName: `the ${key}` })

/** A trend with no examples: a lead (required) and three optional people. */
function data(marks: FaceMaskMark[], over: Partial<TrendVersionData> = {}): TrendVersionData {
  const d: TrendVersionData = {
    name: { en: "Dance" },
    source: {
      videoUrl: SRC,
      durationSec: 12,
      display: { videoUrl: "https://cdn.example.com/display.mp4", posterUrl: "https://cdn.example.com/poster.png", width: 240, height: 320, durationSec: 12 },
    },
    previewStart: 0,
    slots: [person("lead", true), person("amy", false), person("ben", false), person("cat", false)],
    references: [],
    examples: [],
    faceMasking: { ...MASKING, ...(marks.length > 0 ? { marks } : {}) },
    ...over,
  }
  const withMask = { ...d, faceMask: over.faceMask ?? baseMask(d) }
  return { ...withMask, previewClip: previewClipFor(withMask) }
}

function baseMask(d: TrendVersionData, over: Partial<TrendFaceMask> = {}): TrendFaceMask {
  return {
    url: "https://cdn.example.com/trends/t-1/mask.mp4",
    frames: 360,
    recipe: { core: VIDEO_MASK_RECIPE, plugin: "1" },
    settingsKey: faceMaskSettingsKey(d)!,
    jobId: "fm-1",
    stats: { shots: 1, heldFrames: 0, coverage: 0.04, droppedRegions: 0 },
    approvedAt: "2026-10-27T10:00:00.000Z",
    approvedBy: "admin",
    rawMaskUrl: "https://cdn.example.com/trends/t-1/raw.mp4",
    baseKey: "v2:base",
    baseStats: { shots: 1, heldFrames: 0, coverage: 0.05, droppedRegions: 0 },
    ...over,
  }
}

/** `d` with an approved, up-to-date variant for each of `sets` (`url` absent for the ones in `empty`). */
function withVariants(d: TrendVersionData, sets: string[][], empty: string[][] = []): TrendVersionData {
  const variants: TrendFaceMaskVariant[] = sets.map((set, i) => ({
    emptySlots: set,
    key: faceMaskVariantKey(d, set)!,
    ...(empty.some((e) => e.join() === set.join()) ? {} : { url: `https://cdn.example.com/trends/t-1/v${i}.mp4` }),
    frames: 360,
    jobId: `var-${i}`,
    stats: { coverage: 0.02, erasedRegions: 3 },
    approvedAt: "2026-10-27T11:00:00.000Z",
  }))
  return { ...d, faceMask: { ...d.faceMask!, variants } }
}

const trend = (d: TrendVersionData) => ({ id: "t-1", slug: "dance", version: 1, data: d })
const img = (n: string) => `https://cdn.example.com/${n}.jpg`

describe("which people are marked, and which sets a run can leave empty", () => {
  it("counts only optional people with a slot mark, each once, sorted", () => {
    const d = data([slotMark("ben", 50), ERASED, slotMark("amy", 10), slotMark("ben", 60)])
    expect(markedPeople(d)).toEqual(["amy", "ben"])
    expect(markedPeople(data([ERASED]))).toEqual([])
    // A trend that does not mask has nobody marked.
    expect(markedPeople({ ...d, faceMasking: { mode: "off", marks: d.faceMasking!.marks } })).toEqual([])
  })

  it("one set per non-empty subset (2^k − 1), by size then key", () => {
    expect(faceMaskVariantSets(data([slotMark("amy", 10)]))).toEqual([["amy"]])
    expect(faceMaskVariantSets(data([slotMark("amy", 10), slotMark("ben", 40)]))).toEqual([["amy"], ["ben"], ["amy", "ben"]])
    const three = faceMaskVariantSets(data([slotMark("cat", 70), slotMark("amy", 10), slotMark("ben", 40)]))
    expect(three).toHaveLength(7)
    expect(three).toEqual([["amy"], ["ben"], ["cat"], ["amy", "ben"], ["amy", "cat"], ["ben", "cat"], ["amy", "ben", "cat"]])
  })

  it("with examples, applies only to the marked people some example has no pictures for", () => {
    const d = data([slotMark("amy", 10)])
    expect(faceMaskVariantsApply(d)).toBe(true)
    const ex = (slots: Record<string, string[]>) => ({ videoUrl: img("ex"), width: 720, height: 1280, durationSec: 12, sourceJobId: "j", slots })
    // Every example has amy: an empty slot takes the example's person, so no run leaves her empty.
    const filled = { ...d, examples: [ex({ lead: [img("x")], amy: [img("xa")] })] }
    expect(faceMaskVariantsApply(filled)).toBe(false)
    expect(faceMaskVariantSets(filled)).toEqual([])
    // An example without amy keeps her as in the clip: her variant is needed.
    const kept = { ...d, examples: [ex({ lead: [img("x")], amy: [img("xa")] }), ex({ lead: [img("y")] })] }
    expect(faceMaskVariantsApply(kept)).toBe(true)
    expect(faceMaskVariantSets(kept)).toEqual([["amy"]])
  })

  it("with examples, the sets are each example's empty marked people and their subsets, each once", () => {
    const three = data([slotMark("amy", 10), slotMark("ben", 40), slotMark("cat", 70)])
    const ex = (slots: Record<string, string[]>) => ({ videoUrl: img("ex"), width: 720, height: 1280, durationSec: 12, sourceJobId: "j", slots })
    const d = {
      ...three,
      examples: [
        ex({ lead: [img("x")], cat: [img("xc")] }), // amy and ben kept
        ex({ lead: [img("y")], amy: [img("ya")], ben: [img("yb")] }), // cat kept
        ex({ lead: [img("z")], ben: [img("zb")], cat: [img("zc")] }), // amy kept (already a set)
      ],
    }
    expect(faceMaskVariantSets(d)).toEqual([["amy"], ["ben"], ["cat"], ["amy", "ben"]])
  })

  it("has no sets over the cap of 3 marked people", () => {
    const four = data([slotMark("amy", 10), slotMark("ben", 30), slotMark("cat", 50), slotMark("dan", 70)], {
      slots: [person("lead", true), person("amy", false), person("ben", false), person("cat", false), person("dan", false)],
    })
    expect(faceMaskVariantsOverCap(four)).toBe(true)
    expect(faceMaskVariantSets(four)).toEqual([])
  })
})

describe("a person with an original look (decided 2026-11-30)", () => {
  const ex = (slots: Record<string, string[]>) => ({ videoUrl: img("ex"), width: 720, height: 1280, durationSec: 12, sourceJobId: "j", slots })
  const marks = [slotMark("amy", 10), slotMark("ben", 40)]
  /** `d` with `looks` as the slots' own original looks (`defaultImages`). */
  const withLooks = (d: TrendVersionData, looks: Record<string, string[]>): TrendVersionData => ({
    ...d,
    slots: d.slots.map((s) => (looks[s.key] ? { ...s, defaultImages: looks[s.key] } : s)),
  })

  it("is never left empty, so the sets, the apply and who can be left empty leave them out", () => {
    const d = withLooks(data(marks), { amy: [img("amy-look")] })
    expect(markedPeople(d)).toEqual(["amy", "ben"])
    expect(emptiablePeople(d)).toEqual(["ben"])
    expect(emptiableOptionalPeople(d)).toEqual(["ben", "cat"])
    expect(faceMaskVariantsApply(d)).toBe(true)
    expect(faceMaskVariantSets(d)).toEqual([["ben"]])
    // Every marked person with a look: no run leaves one empty, so no variant applies.
    const both = withLooks(data(marks), { amy: [img("amy-look")], ben: [img("ben-look")] })
    expect(faceMaskVariantsApply(both)).toBe(false)
    expect(faceMaskVariantSets(both)).toEqual([])
    expect(faceMaskVariantsState(both)).toMatchObject({ applies: false, people: ["amy", "ben"], variants: [] })
  })

  it("only an https look counts (the only one a run sends), as the run's own rule says", () => {
    const d = withLooks(data(marks), { amy: ["http://cdn.example.com/amy-look.jpg"] })
    expect(faceMaskVariantSets(d)).toEqual([["amy"], ["ben"], ["amy", "ben"]])
  })

  it("on a trend that hides its original, the shown original's (Example 1's) pictures are the look, its own never", () => {
    const hidden = {
      ...withLooks(data(marks), { ben: [img("ben-own-look")] }),
      hideOriginal: true,
      examples: [ex({ lead: [img("x")], amy: [img("xa")] }), ex({ lead: [img("y")], ben: [img("yb")] })],
    }
    // Amy has Example 1's pictures as her look; Ben's own look is never used there, and Example 1 has none of him.
    expect(emptiablePeople(hidden)).toEqual(["ben"])
    expect(faceMaskVariantSets(hidden)).toEqual([["ben"]])
  })

  it("keeps the marks in every variant's boxes and key, so a variant made before the look still matches", () => {
    const before = withVariants(data(marks), [["amy"], ["ben"], ["amy", "ben"]])
    const after = withLooks(before, { amy: [img("amy-look")] })
    expect(faceMaskVariantBoxes(after, ["ben"])).toEqual(faceMaskVariantBoxes(before, ["ben"]))
    expect(faceMaskVariantKey(after, ["ben"])).toBe(faceMaskVariantKey(before, ["ben"]))
    expect(faceMaskVariantsState(after).variants.map((v) => [v.emptySlots, v.status])).toEqual([[["ben"], "approved"]])
    // The ones no run can use now are kept, and match again once the look goes.
    expect(withCurrentVariants(after).data.faceMask!.variants).toHaveLength(3)
    expect(faceMaskVariantsState(before).variants.map((v) => v.status)).toEqual(["approved", "approved", "approved"])
  })

  it("publishing asks only for the variants a run can use", () => {
    const ALL = { roleKinds: ["person"], fullQuality: true, resolutions: ["480p", "720p", "1080p"], trendRun: true, faceMasking: true, storedFaceMask: true, storedFaceMaskRequired: true, faceMaskRecipe: "1" }
    const env = (name: string, castSwap: Record<string, unknown> = ALL): EngineEnvironment => ({ env: name, pluginBuildId: "b", supports: { castSwap: castSwap as never }, updatedAt: "2026-10-27T00:00:00Z" })
    const ENVS = [env("staging"), env("production")]
    const REQ = ["staging", "production"]
    const d = withLooks(data(marks), { amy: [img("amy-look")] })
    const blockers = publishBlockers(d, ENVS, REQ)
    expect(blockers.map((b) => [b.code, b.slots])).toEqual([["face_mask_variant_missing", ["ben"]]])
    expect(publishBlockers(withVariants(d, [["ben"]]), ENVS, REQ)).toEqual([])
    // Every marked person with a look: no variant, and no need of an engine that refuses to mask per run for it.
    const both = withLooks(data(marks), { amy: [img("amy-look")], ben: [img("ben-look")] })
    const old = [env("staging", { ...ALL, storedFaceMaskRequired: false }), env("production")]
    expect(publishBlockers(both, old, REQ)).toEqual([])
  })

  describe("the cap counts only the marked people a run can leave empty", () => {
    const slots = [person("lead", true), person("amy", false), person("ben", false), person("cat", false), person("dan", false)]
    const fourMarks = [slotMark("amy", 10), slotMark("ben", 30), slotMark("cat", 50), slotMark("dan", 70)]
    const four = (looks: Record<string, string[]>) => withLooks(data(fourMarks, { slots }), looks)

    it("a fourth marked person with an original look is not over the cap; their marks still shape the others' variants", () => {
      const d = four({ dan: [img("dan-look")] })
      expect(markedPeople(d)).toEqual(["amy", "ben", "cat", "dan"])
      expect(faceMaskVariantsOverCap(d)).toBe(false)
      expect(faceMaskVariantSets(d)).toHaveLength(7)
      expect(faceMaskVariantSets(d).flat()).not.toContain("dan")
      expect(faceMaskVariantsState(d)).toMatchObject({ applies: true, overCap: false, people: ["amy", "ben", "cat", "dan"], emptiable: ["amy", "ben", "cat"] })
      // Dan is filled in every run, so his boxes are kept (covered) in each variant.
      expect(faceMaskVariantBoxes(d, ["amy"]).keep).toContainEqual(expect.objectContaining({ leftPct: 70 }))
    })

    it("publishes once the 7 variants a run can use are made; a fifth person a run can leave empty is over the cap", () => {
      const ALL = { roleKinds: ["person"], fullQuality: true, resolutions: ["480p", "720p", "1080p"], trendRun: true, faceMasking: true, storedFaceMask: true, storedFaceMaskRequired: true, faceMaskRecipe: "1" }
      const env = (name: string): EngineEnvironment => ({ env: name, pluginBuildId: "b", supports: { castSwap: ALL as never }, updatedAt: "2026-10-27T00:00:00Z" })
      const ENVS = [env("staging"), env("production")]
      const REQ = ["staging", "production"]
      const d = four({ dan: [img("dan-look")] })
      expect(publishBlockers(d, ENVS, REQ).map((b) => b.code)).toEqual(Array(7).fill("face_mask_variant_missing"))
      expect(publishBlockers(withVariants(d, faceMaskVariantSets(d)), ENVS, REQ)).toEqual([])
      const fiveSlots = [...slots, person("eve", false)]
      const five = withLooks(data([...fourMarks, slotMark("eve", 80)], { slots: fiveSlots }), { dan: [img("dan-look")] })
      const over = publishBlockers(five, ENVS, REQ)
      expect(over.map((b) => [b.code, b.slots])).toEqual([["face_mask_people_over_cap", ["amy", "ben", "cat", "eve"]]])
      expect(over[0]!.message).toMatch(/4 optional people with face marks can be left empty by a run; at most 3 may/)
    })

    it("keeps at most 7 variants when the look moves to another person (the schema's bound)", () => {
      const before = four({ dan: [img("dan-look")] })
      const made = withVariants(before, faceMaskVariantSets(before))
      // The look moves from Dan to Amy: the sets are now Ben, Cat and Dan's.
      const moved = { ...made, slots: made.slots.map((s) => (s.key === "dan" ? { ...s, defaultImages: undefined } : s.key === "amy" ? { ...s, defaultImages: [img("amy-look")] } : s)) }
      const held = withCurrentVariants(moved).data
      expect(held.faceMask!.variants!.length).toBeLessThanOrEqual(7)
      expect(held.faceMask!.variants!.map((v) => v.emptySlots.join(",")).sort()).toEqual(["ben", "ben,cat", "cat"])
      expect(faceMaskVariantsState(held).variants.filter((v) => v.status === "approved").map((v) => v.emptySlots.join(","))).toEqual(["ben", "cat", "ben,cat"])
      const parsed = trendVersionDataSchema.safeParse(withVariants(moved, faceMaskVariantSets(moved)))
      expect(parsed.success).toBe(true)
    })
  })

  it("every run finds its variant: the sets hold exactly what compose leaves empty, over looks, hidden originals, examples and fills", () => {
    const LOOKS: Record<string, string[] | undefined>[] = [{}, { amy: [img("amy-look")] }, { amy: ["http://cdn.example.com/amy-look.jpg"] }, { amy: [img("amy-look")], ben: [img("ben-look")] }]
    const EXAMPLES = [
      [],
      [ex({ lead: [img("x")], amy: [img("xa")] }), ex({ lead: [img("y")], ben: [img("yb")] })],
      [ex({ lead: [img("x")] }), ex({ lead: [img("y")], amy: [img("ya")], ben: [img("yb")] })],
    ]
    const OPTIONAL = ["amy", "ben", "cat"]
    const subsets = Array.from({ length: 1 << OPTIONAL.length }, (_, bits) => OPTIONAL.filter((_, i) => bits & (1 << i)))
    let runs = 0
    for (const hideOriginal of [false, true]) {
      for (const looks of LOOKS) {
        for (const examples of EXAMPLES) {
          const plain = { ...withLooks(data(marks), looks as Record<string, string[]>), examples, ...(hideOriginal ? { hideOriginal: true } : {}) }
          const sets = faceMaskVariantSets(plain)
          const d = withVariants(plain, sets)
          const reachable = new Set<string>()
          for (const example of [undefined, ...examples.map((_, i) => i + 1)]) {
            for (const filled of subsets) {
              const req = { slots: Object.fromEntries(["lead", ...filled].map((k) => [k, { images: [img(k)] }])), ...(example ? { example } : {}) }
              const where = `hide ${hideOriginal}, looks ${JSON.stringify(looks)}, ${examples.length} examples, example ${example}, filled ${filled.join("+")}`
              let run: ReturnType<typeof composeTrendRun>
              try {
                run = composeTrendRun(trend(d), req)
              } catch (e) {
                throw new Error(`${where}: ${(e as Error).message}`)
              }
              const left = run.display.slots.filter((s) => s.images.length === 0 && markedPeople(d).includes(s.key)).map((s) => s.key).sort()
              if (left.length > 0) reachable.add(left.join(","))
              runs++
            }
          }
          // No set is made that no run can use: the sets are exactly the runs' empty sets.
          expect([...reachable].sort(), JSON.stringify({ hideOriginal, looks, examples: examples.length })).toEqual(sets.map((set) => set.join(",")).sort())
        }
      }
    }
    expect(runs).toBeGreaterThan(200)
  })
})

describe("a variant's boxes and key", () => {
  const marks = [ERASED, slotMark("amy", 10), slotMark("ben", 40), slotMark("ben", 45)]
  it("always erases the erased (Everyone) marks, erases the empty people's, and keeps every other marked person's", () => {
    const { eraseAlways, erase, keep } = faceMaskVariantBoxes(data(marks), ["amy"])
    // "Everyone" applies in every variant exactly as in the base: keep never overrides it.
    expect(eraseAlways).toEqual([box(0)])
    expect(erase).toEqual([box(10)])
    expect(keep).toEqual([box(40), box(45)])
    const both = faceMaskVariantBoxes(data(marks), ["amy", "ben"])
    expect(both.erase).toEqual([box(10), box(40), box(45)])
    expect(both.keep).toEqual([])
    // Boxes only: no label reaches the core job.
    expect(JSON.stringify(both)).not.toContain("label")
  })

  it("changes when any slot mark changes (keep boxes are every variant's), when an erased mark or the raw mask changes; not with mark order", () => {
    const d = data(marks)
    const key = faceMaskVariantKey(d, ["amy"])!
    expect(key.startsWith("pv1:")).toBe(true)
    expect(faceMaskVariantKey(data([marks[0]!, marks[3]!, marks[2]!, marks[1]!]), ["amy"])).toBe(key)
    // Ben's marks are Amy's variant's keep boxes: editing them makes it out of date too.
    expect(faceMaskVariantKey(data([ERASED, slotMark("amy", 10), slotMark("ben", 41), slotMark("ben", 45)]), ["amy"])).not.toBe(key)
    expect(faceMaskVariantKey(data([{ ...ERASED, leftPct: 1 }, ...marks.slice(1)]), ["amy"])).not.toBe(key)
    expect(faceMaskVariantKey({ ...d, faceMask: { ...d.faceMask!, rawMaskUrl: "https://cdn.example.com/other.mp4" } }, ["amy"])).not.toBe(key)
    expect(faceMaskVariantKey(d, ["ben"])).not.toBe(key)
    // No raw mask, or no masking: no variant can be made.
    expect(faceMaskVariantKey({ ...d, faceMask: { ...d.faceMask!, rawMaskUrl: undefined } }, ["amy"])).toBeNull()
    expect(faceMaskVariantKey({ ...d, faceMasking: { mode: "off" } }, ["amy"])).toBeNull()
  })
})

describe("withCurrentVariants (a save of the marks, the slots or the examples)", () => {
  it("drops the variants of sets no run can leave empty any more and the jobs for them or for older marks; keeps an out-of-date variant of a current set", () => {
    const d = withVariants(data([slotMark("amy", 10), slotMark("ben", 40)]), [["amy"], ["ben"], ["amy", "ben"]])
    const job = { emptySlots: ["amy"], key: faceMaskVariantKey(d, ["amy"])!, jobId: "a", eraseJobId: "e", startedAt: "t" }
    const failed = { emptySlots: ["ben"], key: faceMaskVariantKey(d, ["ben"])!, jobId: "b", startedAt: "t", error: { message: "x", at: "t" } }
    const before = { ...d, faceMask: { ...d.faceMask!, variantJobs: [job, failed] } }
    expect(withCurrentVariants(before)).toEqual({ data: before, abandoned: [] })
    // Ben's marks removed, Amy's moved: only Amy's set remains, her variant out of date, her job for the old marks dropped.
    const edited = { ...before, faceMasking: { ...MASKING, marks: [slotMark("amy", 12)] } }
    const { data: next, abandoned } = withCurrentVariants(edited)
    expect(next.faceMask!.variants!.map((v) => v.emptySlots)).toEqual([["amy"]])
    expect(next.faceMask!.variantJobs).toBeUndefined()
    // The failed one needs no closing; the one in the making does.
    expect(abandoned.map((j) => j.jobId)).toEqual(["a"])
    expect(faceMaskVariantsState(next).variants.map((v) => v.status)).toEqual(["out_of_date"])
  })

  it("keeps every paid variant when an example that fills some marked people is added, and asks only for the reachable sets", () => {
    const d = withVariants(data([slotMark("amy", 10), slotMark("ben", 40)]), [["amy"], ["ben"], ["amy", "ben"]])
    const example = { videoUrl: img("ex"), width: 720, height: 1280, durationSec: 12, sourceJobId: "j", slots: { lead: [img("x")], ben: [img("xb")] } }
    const withExample = { ...d, examples: [example] }
    const { data: next, abandoned } = withCurrentVariants(withExample)
    expect(next).toBe(withExample)
    expect(abandoned).toEqual([])
    expect(next.faceMask!.variants!.map((v) => v.emptySlots)).toEqual([["amy"], ["ben"], ["amy", "ben"]])
    expect(faceMaskVariantsState(next).variants.map((v) => [v.emptySlots, v.status])).toEqual([[["amy"], "approved"]])
    expect(keptVariantsFor(next, next).variants).toHaveLength(3)
    // Publishing needs only amy's, which is made.
    const ENVS: EngineEnvironment[] = ["staging", "production"].map((env) => ({
      env,
      pluginBuildId: "b",
      supports: { castSwap: { roleKinds: ["person"], fullQuality: true, resolutions: ["480p", "720p", "1080p"], trendRun: true, faceMasking: true, storedFaceMask: true, storedFaceMaskRequired: true, faceMaskRecipe: "1" } as never },
      updatedAt: "2026-10-27T00:00:00Z",
    }))
    expect(publishBlockers(next, ENVS, ["staging", "production"])).toEqual([])
    // Without amy's variant, publishing names it.
    const noAmy = { ...next, faceMask: { ...next.faceMask!, variants: next.faceMask!.variants!.filter((v) => v.emptySlots.join() !== "amy") } }
    expect(publishBlockers(noAmy, ENVS, ["staging", "production"]).map((b) => [b.code, b.slots])).toEqual([["face_mask_variant_missing", ["amy"]]])
  })

  it("never lets a change of people grow past the 7 sets: old sets go, the new ones fit", () => {
    const slots = [person("lead", true), person("amy", false), person("ben", false), person("cat", false), person("dan", false)]
    const d = withVariants(data([slotMark("amy", 10), slotMark("ben", 40)], { slots }), [["amy"], ["ben"], ["amy", "ben"]])
    const changed = { ...d, faceMasking: { ...MASKING, marks: [slotMark("amy", 10), slotMark("cat", 50), slotMark("dan", 70)] } }
    const { data: next } = withCurrentVariants(changed)
    expect(next.faceMask!.variants!.map((v) => v.emptySlots)).toEqual([["amy"]])
    expect(trendVersionDataSchema.safeParse(next).success).toBe(true)
  })
})

describe("faceMaskVariantsState", () => {
  const d = data([slotMark("amy", 10), slotMark("ben", 40)])
  it("missing, then approved per set; out of date once a mark moves; making and failed from the job", () => {
    expect(faceMaskVariantsState(d).variants.map((v) => v.status)).toEqual(["missing", "missing", "missing"])
    const made = withVariants(d, [["amy"], ["ben"], ["amy", "ben"]])
    expect(faceMaskVariantsState(made).variants.map((v) => v.status)).toEqual(["approved", "approved", "approved"])
    const moved = { ...made, faceMasking: { ...MASKING, marks: [slotMark("amy", 11), slotMark("ben", 40)] } }
    // Amy's box moved: every variant has it (erased or kept), so all three are out of date.
    expect(faceMaskVariantsState(moved).variants.map((v) => v.status)).toEqual(["out_of_date", "out_of_date", "out_of_date"])
    const key = faceMaskVariantKey(d, ["amy"])!
    const job = { emptySlots: ["amy"], key, jobId: "a", eraseJobId: "e", startedAt: "t" }
    const making = { ...d, faceMask: { ...d.faceMask!, variantJobs: [job] } }
    expect(faceMaskVariantsState(making).variants[0]!.status).toBe("making")
    const failed = { ...d, faceMask: { ...d.faceMask!, variantJobs: [{ ...job, error: { message: "boom", at: "t" } }] } }
    expect(faceMaskVariantsState(failed).variants[0]!.status).toBe("failed")
    // A job for older marks is not this set's making.
    const stale = { ...d, faceMask: { ...d.faceMask!, variantJobs: [{ ...job, key: "pv1:old" }] } }
    expect(faceMaskVariantsState(stale).variants[0]!.status).toBe("missing")
  })

  it("says why the approved mask cannot make variants", () => {
    expect(faceMaskVariantsState({ ...d, faceMask: undefined }).baseProblem).toBe("no_base")
    expect(faceMaskVariantsState({ ...d, faceMask: { ...d.faceMask!, rawMaskUrl: undefined } }).baseProblem).toBe("no_raw_mask")
    expect(faceMaskVariantsState({ ...d, faceMask: { ...d.faceMask!, settingsKey: "v2:other" } }).baseProblem).toBe("base_out_of_date")
    const depth = data([slotMark("amy", 10)], { faceMasking: { ...MASKING, fill: "depth", marks: [slotMark("amy", 10)] } })
    expect(faceMaskVariantsState(depth).baseProblem).toBe("no_raw_mask")
    expect(faceMaskVariantsState(d).baseProblem).toBeNull()
  })

  it("keptVariantsFor keeps only the variants still made from the new base and marks", () => {
    const made = withVariants(d, [["amy"], ["ben"]])
    expect(keptVariantsFor(made, made).variants).toHaveLength(2)
    const newBase = { ...made, faceMask: { ...made.faceMask!, rawMaskUrl: "https://cdn.example.com/raw2.mp4", variants: undefined } }
    expect(keptVariantsFor(newBase, made)).toEqual({})
  })
})

describe("the run's pick (composeTrendRun)", () => {
  const marks = [slotMark("amy", 10), slotMark("ben", 40)]
  const d = withVariants(data(marks), [["amy"], ["ben"], ["amy", "ben"]], [["amy", "ben"]])
  const fill = (...keys: string[]) => ({ slots: Object.fromEntries(["lead", ...keys].map((k) => [k, { images: [img(k)] }])) })

  it("sends the variant for exactly the marked people left empty, required", () => {
    const amyEmpty = composeTrendRun(trend(d), fill("ben", "cat"))
    expect(amyEmpty.body.storedFaceMask).toEqual({ url: "https://cdn.example.com/trends/t-1/v0.mp4", frames: 360, required: true })
    expect(amyEmpty.needs.storedFaceMask).toBe(true)
    expect(amyEmpty.body.faceMasking).toMatchObject({ mode: "always", threshold: 0.4 })
    // Cat has no marks: leaving her empty changes nothing.
    expect(composeTrendRun(trend(d), fill("ben")).body.storedFaceMask).toEqual(amyEmpty.body.storedFaceMask)
    expect(composeTrendRun(trend(d), fill("amy", "cat")).body.storedFaceMask).toMatchObject({ url: "https://cdn.example.com/trends/t-1/v1.mp4" })
  })

  it("sends no masking at all when the variant left nothing to cover", () => {
    const { body, needs, maskingZoneLeftOut } = composeTrendRun(trend(d), fill("cat"))
    expect(body).not.toHaveProperty("faceMasking")
    expect(body).not.toHaveProperty("storedFaceMask")
    expect(needs).toMatchObject({ faceMasking: false, faceMaskTarget: null, storedFaceMask: false })
    expect(maskingZoneLeftOut).toBe(false)
  })

  it("refuses a run whose variant is missing or out of date (face_mask_required)", () => {
    const none = data(marks)
    expect(() => composeTrendRun(trend(none), fill("ben"))).toThrow(TrendRunError)
    const moved = { ...d, faceMasking: { ...MASKING, marks: [slotMark("amy", 12), slotMark("ben", 40)] } }
    try {
      composeTrendRun(trend(moved), fill("ben"))
      throw new Error("expected a refusal")
    } catch (e) {
      expect((e as TrendRunError).code).toBe("face_mask_required")
    }
  })

  it("leaves the body byte-identical to before slot marks when every marked person is filled", () => {
    // A person's chips with none chosen (the slot's kind's defaults).
    const CHIPS = { body: "new", outfit: "new", hair: "new" }
    const { body, needs } = composeTrendRun(trend(d), fill("amy", "ben"))
    expect(body).toStrictEqual({
      videoUrl: SRC,
      roles: [
        { kind: "person", name: "the lead", images: [img("lead")], ...CHIPS },
        { kind: "person", name: "the amy", images: [img("amy")], ...CHIPS },
        { kind: "person", name: "the ben", images: [img("ben")], ...CHIPS },
        { kind: "person", name: "the cat", images: [], ...CHIPS },
      ],
      references: [],
      faceMasking: { mode: "always", threshold: 0.4, zone: { leftPct: 10, rightPct: 10, topPct: 0, bottomPct: 0 } },
      storedFaceMask: { url: "https://cdn.example.com/trends/t-1/mask.mp4", frames: 360 },
      // Resolved, and dropped for an engine that does not declare prompt styles (prompt-style.test.ts).
      promptStyle: "precise",
      preview: false,
      previewStart: 0,
      resolution: "480p",
      // Plain 480p, the default (a draft only with `draft: true`).
      draft: false,
      // Which input the run edits (compose.ts); dropped for an engine that does not take a prepared preview (run-helpers.ts).
      sourceAsset: { kind: "full", durationSec: 12 },
      trendRun: {
        display: {
          trend: { id: "t-1", slug: "dance", version: 1, name: "Dance" },
          example: 0,
          slots: [
            { key: "lead", label: "lead", kind: "person", images: [img("lead")], fromExample: false, ...CHIPS },
            { key: "amy", label: "amy", kind: "person", images: [img("amy")], fromExample: false, ...CHIPS },
            { key: "ben", label: "ben", kind: "person", images: [img("ben")], fromExample: false, ...CHIPS },
            { key: "cat", label: "cat", kind: "person", images: [], fromExample: false, ...CHIPS },
          ],
        },
      },
    })
    expect(needs.storedFaceMask).toBe(false)
    // The same trend with no slot marks at all sends exactly that.
    const plain = { ...data([]), faceMask: baseMask(data([])) }
    expect(composeTrendRun(trend(plain), fill("amy", "ben")).body).toStrictEqual(body)
  })

  it("a trend with examples never picks a variant: an empty slot takes the example's person", () => {
    const example = { videoUrl: img("ex"), width: 720, height: 1280, durationSec: 12, sourceJobId: "j", slots: { lead: [img("x")], amy: [img("xa")], ben: [img("xb")], cat: [img("xc")] } }
    const withExample = { ...d, examples: [example] }
    const { body } = composeTrendRun(trend(withExample), fill())
    expect(body.storedFaceMask).toEqual({ url: "https://cdn.example.com/trends/t-1/mask.mp4", frames: 360 })
  })

  it("a marked person with an original look is never left empty: it fills them, and the run sends the base mask", () => {
    const look = "https://cdn.example.com/trends/t-1/amy-look.png"
    const withLook = { ...d, slots: d.slots.map((s) => (s.key === "amy" ? { ...s, defaultImages: [look] } : s)) }
    const { body, display } = composeTrendRun(trend(withLook), fill("ben"))
    expect(display.slots.find((s) => s.key === "amy")).toMatchObject({ images: [look], fromExample: false, fromDefault: true })
    expect(body.storedFaceMask).toEqual({ url: "https://cdn.example.com/trends/t-1/mask.mp4", frames: 360 })
    // Amy and ben both empty: only ben is left empty, so ben's own variant goes.
    expect(composeTrendRun(trend(withLook), fill()).body.storedFaceMask).toMatchObject({ url: "https://cdn.example.com/trends/t-1/v1.mp4", required: true })
  })

  it("a trend whose chosen example has no pictures for a marked person sends that person's variant", () => {
    const example = { videoUrl: img("ex"), width: 720, height: 1280, durationSec: 12, sourceJobId: "j", slots: { lead: [img("x")], ben: [img("xb")] } }
    const withExample = { ...d, examples: [example] }
    const { body, display } = composeTrendRun(trend(withExample), fill())
    // Amy is kept as in the clip (no pictures, not from the example); ben takes the example's.
    expect(display.slots.map((s) => [s.key, s.images, s.fromExample])).toEqual([
      ["lead", [img("lead")], false],
      ["amy", [], false],
      ["ben", [img("xb")], true],
      ["cat", [], false],
    ])
    expect(body.storedFaceMask).toEqual({ url: "https://cdn.example.com/trends/t-1/v0.mp4", frames: 360, required: true })
  })

  it("faceMaskVariantFor reads the set in any order", () => {
    expect(faceMaskVariantFor(d, ["ben", "amy"])).toBe("unmasked")
    expect(faceMaskVariantFor(d, ["cat"])).toBeNull()
  })
})

describe("publishing (publishBlockers)", () => {
  const ALL = {
    roleKinds: ["person"],
    fullQuality: true,
    resolutions: ["480p", "720p", "1080p"],
    trendRun: true,
    faceMasking: true,
    storedFaceMask: true,
    storedFaceMaskRequired: true,
    faceMaskRecipe: "1",
  }
  const env = (name: string, castSwap: Record<string, unknown> = ALL): EngineEnvironment => ({
    env: name,
    pluginBuildId: "b",
    supports: { castSwap: castSwap as never },
    updatedAt: "2026-10-27T00:00:00Z",
  })
  const ENVS = [env("staging"), env("production")]
  const REQ = ["staging", "production"]
  const codes = (d: TrendVersionData, envs = ENVS) => publishBlockers(d, envs, REQ).map((b) => b.code)
  const marks = [slotMark("amy", 10), slotMark("ben", 40)]

  it("needs every variant made and up to date", () => {
    const d = data(marks)
    const blockers = publishBlockers(d, ENVS, REQ)
    expect(blockers.map((b) => b.code)).toEqual(["face_mask_variant_missing", "face_mask_variant_missing", "face_mask_variant_missing"])
    expect(blockers.map((b) => b.slots)).toEqual([["amy"], ["ben"], ["amy", "ben"]])
    const made = withVariants(d, [["amy"], ["ben"], ["amy", "ben"]])
    expect(codes(made)).toEqual([])
    const moved = { ...made, faceMasking: { ...MASKING, marks: [slotMark("amy", 12), slotMark("ben", 40)] } }
    expect(codes(moved)).toEqual(["face_mask_variant_out_of_date", "face_mask_variant_out_of_date", "face_mask_variant_out_of_date"])
  })

  it("refuses more than 3 marked people a run can leave empty; none once examples fill them (decided 2026-11-30)", () => {
    const slots = [person("lead", true), person("amy", false), person("ben", false), person("cat", false), person("dan", false)]
    const four = data([slotMark("amy", 10), slotMark("ben", 30), slotMark("cat", 50), slotMark("dan", 70)], { slots })
    const blockers = publishBlockers(four, ENVS, REQ)
    expect(blockers.map((b) => b.code)).toEqual(["face_mask_people_over_cap"])
    expect(blockers[0]!.slots).toEqual(["amy", "ben", "cat", "dan"])
    expect(blockers[0]!.message).toMatch(/at most 3/)
    // An example with pictures for everyone: no run leaves anyone empty, so no variant and no cap.
    const withExample = { ...four, examples: [{ videoUrl: img("ex"), width: 720, height: 1280, durationSec: 12, sourceJobId: "j", slots: Object.fromEntries(slots.map((s) => [s.key, [img(s.key)]])) }] }
    expect(codes(withExample)).not.toContain("face_mask_people_over_cap")
    expect(codes(withExample)).toEqual([])
  })

  it("asks for no variant on a trend with examples (slot marks there have no run effect)", () => {
    const slots = data(marks).slots
    const withExample = { ...data(marks), examples: [{ videoUrl: img("ex"), width: 720, height: 1280, durationSec: 12, sourceJobId: "j", slots: Object.fromEntries(slots.map((s) => [s.key, [img(s.key)]])) }] }
    expect(codes(withExample)).toEqual([])
  })

  it("says the approved mask cannot make variants when it kept no raw mask; says nothing of variants while the base is out of date", () => {
    const d = data(marks)
    const noRaw = { ...d, faceMask: { ...d.faceMask!, rawMaskUrl: undefined } }
    expect(codes(noRaw)).toEqual(["face_mask_variant_missing"])
    // A stale mask is sent with no run, so the preview clip (cut with it) goes stale too: re-cut for the check.
    const staleMask = { ...d, faceMask: { ...d.faceMask!, settingsKey: "v2:old" } }
    const stale = { ...staleMask, previewClip: previewClipFor(staleMask) }
    expect(codes(stale)).toEqual(["face_mask_out_of_date"])
  })

  it("needs an engine that refuses to mask per run (storedFaceMaskRequired) once runs can be sent a variant", () => {
    const made = withVariants(data(marks), [["amy"], ["ben"], ["amy", "ben"]])
    const old = [env("staging", { ...ALL, storedFaceMaskRequired: false }), env("production")]
    expect(publishBlockers(made, old, REQ)).toEqual([{ code: "engine_unsupported", env: "staging", need: "storedFaceMaskRequired" }])
  })
})

describe("slot marks in the trend schema", () => {
  const valid = (d: TrendVersionData) => trendVersionDataSchema.safeParse(d)
  it("takes a slot mark naming an optional person of the same version", () => {
    expect(valid(data([slotMark("amy", 10), ERASED])).success).toBe(true)
  })

  it("refuses one naming an unknown slot, a required person or a slot of another kind, at the mark's label", () => {
    const place: TrendSlot = { key: "place", kind: "location", label: { en: "Place" }, required: false, roleName: "the floor" }
    for (const [slot, why] of [["nobody", /names no slot/], ["lead", /required person/], ["place", /not a person/]] as const) {
      const d = data([slotMark(slot, 10)], { slots: [...data([]).slots, place] })
      const r = valid(d)
      expect(r.success).toBe(false)
      const issue = r.error!.issues.find((i) => i.path.join(".") === "faceMasking.marks.0.label")
      expect(issue?.message).toMatch(why)
      expect(issue?.message).toMatch(/Remove that person's face marks first/)
    }
  })

  it("refuses making a marked slot required, or deleting it, while it has marks", () => {
    const d = data([slotMark("amy", 10)])
    expect(valid({ ...d, slots: d.slots.map((s) => (s.key === "amy" ? { ...s, required: true } : s)) }).success).toBe(false)
    expect(valid({ ...d, slots: d.slots.filter((s) => s.key !== "amy") }).success).toBe(false)
  })

  it("holds erased and slot marks to one cap of 50", () => {
    const fifty = Array.from({ length: 25 }, () => ERASED).concat(Array.from({ length: 25 }, () => slotMark("amy", 10)))
    expect(valid(data(fifty)).success).toBe(true)
    expect(valid(data([...fifty, slotMark("ben", 40)])).success).toBe(false)
    // A label of neither shape is refused.
    expect(valid(data([{ ...ERASED, label: { slot: "amy", extra: 1 } as never }])).success).toBe(false)
    expect(valid(data([{ ...ERASED, label: { person: "amy" } as never }])).success).toBe(false)
  })
})
