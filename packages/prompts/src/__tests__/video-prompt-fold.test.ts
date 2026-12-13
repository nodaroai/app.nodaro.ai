import { describe, it, expect } from "vitest"
import { composeVideoPromptText, foldVideoPrompt, type VideoPromptHint } from "../assemble-video-input.js"
import { appendPromptHints } from "../hint-join.js"
import { bareDirectionKeys, compactableDirectionKeys, VIDEO_HINT_MODE_DEFAULT } from "../direction-registry.js"
import { partitionStyleClauses, composeSectionedPrompt, asBodyClauses } from "../prompt-style-section.js"
import { renderSubjectHints } from "../subject-registry.js"
import { getParameterPromptHint } from "../parameter-prompt-hint.js"
import { wiredPickerHint } from "../wired-video-hint.js"
import { getCameraMotionTerm } from "../camera-motions.js"
import { LOOP_SUBJECTS } from "../loop-subject.js"
import { getActionFxTerm } from "../action-fx.js"
import { getTemporalTerm } from "../temporal.js"
import { effectiveVideoPromptCeiling } from "../video-prompt-ceiling.js"
import { getMaxVideoPromptChars } from "@nodaro/shared/models"

/**
 * OVER THE LIMIT, SHORTEN BEFORE DROPPING (decided 2026-12-12) — a video prompt
 * over its model's limit first takes each look clause's compact form, then each
 * motion clause's bare term, then the subject's short form, and only then drops
 * hint clauses: looks first, then scene, framing and motion together (the
 * fewest picks, the camera move last), then the subject (decided 2026-12-13).
 * What fits again afterwards is put back, fuller forms included. On every
 * path: the routes (`composeVideoPromptText` with a cap), and the canvas run and
 * the editor (`foldVideoPrompt`, wired pickers included). The literal-text
 * cases are in `video-prompt-drop-order.test.ts`.
 *
 * The measured worst case: 325 characters of prose, an orbit, two Action FX,
 * two temporal picks, a style, a lighting style and a subject — about 1,500
 * characters with every motion clause in `term (hint)`, about 700 with bare
 * terms. The three limits are the short-limit models' (Kling 1000, MiniMax /
 * Hailuo 1500, Runway 1800).
 */
const PROSE = ("A lone rider crosses a windswept ridge at dusk, cloak snapping in the gusts, the horse picking its way between broken stones while storm light gathers over the valley below. ").repeat(3).slice(0, 325)
const MOTION = {
  cameraMotion: "orbit-360",
  actionFx: ["avalanche", "tornado"],
  temporalSpeed: "slow-motion",
  temporalFreeze: "bullet-time",
} as const
const LOOK = { style: "cinematic", lightingStyle: "rembrandt" } as const
const DIRECTION = { ...MOTION, ...LOOK }
const SUBJECT = { type: "woman" } as const
const MOTION_TERMS = [
  getCameraMotionTerm("orbit-360"),
  getActionFxTerm("avalanche"),
  getActionFxTerm("tornado"),
  getTemporalTerm("slow-motion"),
  getTemporalTerm("bullet-time"),
]
const ALL_BARE = new Set(bareDirectionKeys(DIRECTION, "video"))
const ALL_COMPACT = new Set(compactableDirectionKeys(DIRECTION, "video"))
/** Each look pick in its compact form: what step 1 shortens a stored look to. */
const LOOK_SHORT = partitionStyleClauses(LOOK, { surface: "video", mode: VIDEO_HINT_MODE_DEFAULT, compactRows: ALL_COMPACT }).map((c) => c.text)
/** The fold with every look row compact, every motion row in its bare term and
 *  the subject short: the shortest text before anything is dropped. */
const SHORT_CLAUSES = [
  ...asBodyClauses(renderSubjectHints(SUBJECT, { surface: "video", mode: "compact" })),
  ...partitionStyleClauses(DIRECTION, { surface: "video", mode: VIDEO_HINT_MODE_DEFAULT, bareRows: ALL_BARE, compactRows: ALL_COMPACT }),
]
const SHORTEST = composeSectionedPrompt(PROSE, SHORT_CLAUSES, "")
/** The same clauses in the order the prompt reads them: body (subject, then
 *  motion), the `[style]` film line, its scene line. With no framing pick in
 *  the bag, the drop keeps a prefix of exactly this list. */
const SHORT_RENDERED = [
  ...SHORT_CLAUSES.filter((c) => c.slot === "body"),
  ...SHORT_CLAUSES.filter((c) => c.slot === "film"),
  ...SHORT_CLAUSES.filter((c) => c.slot === "scene"),
]
const SUBJECT_SHORT = renderSubjectHints(SUBJECT, { surface: "video", mode: "compact" })
const SUBJECT_FULL = renderSubjectHints(SUBJECT, { surface: "video", mode: "full" })
/** The same clauses with the subject in its full form, which step 4 gives back when it fits again. */
const withFullSubject = (clauses: readonly { text: string; slot: "body" | "film" | "scene" }[]) => [
  ...asBodyClauses(SUBJECT_FULL),
  ...clauses.filter((c) => !SUBJECT_SHORT.includes(c.text)),
]

describe("the measured worst case at 1000 / 1500 / 1800", () => {
  const full = composeVideoPromptText(PROSE, DIRECTION, undefined, { subject: SUBJECT })!

  it("overflows the two shorter limits in full, and fits all three once short (non-vacuity)", () => {
    expect(full.length).toBeGreaterThan(1000)
    expect(full.length).toBeGreaterThan(1500)
    expect(full.length).toBeLessThanOrEqual(1800)
    expect(SHORTEST.length).toBeLessThan(1000)
    for (const term of MOTION_TERMS) expect(term.length).toBeGreaterThan(0)
    expect(LOOK_SHORT).toEqual(["rembrandt lighting", "cinematic"])
  })

  for (const cap of [1000, 1500, 1800]) {
    it(`fits ${cap}, keeps every motion pick (at least its term) and every look pick (at least its compact form)`, () => {
      const out = composeVideoPromptText(PROSE, DIRECTION, undefined, { subject: SUBJECT, subjectHintMode: "full", cap })!
      expect(out.length).toBeLessThanOrEqual(cap)
      expect(out.startsWith(PROSE.trim())).toBe(true)
      for (const term of MOTION_TERMS) expect(out).toContain(term)
      for (const look of LOOK_SHORT) expect(out.toLowerCase()).toContain(look)
      expect(out).toContain("[style]:")
    })
  }

  it("is the full fold, byte for byte, where it fits", () => {
    expect(composeVideoPromptText(PROSE, DIRECTION, undefined, { subject: SUBJECT, cap: 1800 })).toBe(full)
  })

  it("keeps as much description as fits: a tighter limit never keeps more", () => {
    const at = (cap: number) => composeVideoPromptText(PROSE, DIRECTION, undefined, { subject: SUBJECT, cap })!.length
    expect(at(1000)).toBeLessThanOrEqual(at(1500))
    expect(at(1500)).toBeLessThanOrEqual(at(1800))
    // At 1500 one temporal clause is enough: the camera move and both Action FX
    // keep their descriptions.
    const out1500 = composeVideoPromptText(PROSE, DIRECTION, undefined, { subject: SUBJECT, cap: 1500 })!
    expect(out1500).toContain(`${getCameraMotionTerm("orbit-360")} (`)
    expect(out1500).toContain(`${getActionFxTerm("avalanche")} (`)
    expect(out1500).toContain(`${getActionFxTerm("tornado")} (`)
  })

  it("never ends worse than the short fold: at the short fold's own length it is exactly that", () => {
    const out = composeVideoPromptText(PROSE, DIRECTION, undefined, { subject: SUBJECT, subjectHintMode: "full", cap: SHORTEST.length })
    expect(out).toBe(SHORTEST)
    // One character less and the shed takes over from the short fold — never
    // from the long one: it drops the clause that reads LAST in exactly that
    // text, here the scene line's lighting clause; the room it leaves gives
    // the subject back its full form.
    const under = composeVideoPromptText(PROSE, DIRECTION, undefined, { subject: SUBJECT, subjectHintMode: "full", cap: SHORTEST.length - 1 })
    expect(SHORT_RENDERED[SHORT_RENDERED.length - 1]!.slot).toBe("scene")
    expect(under).toBe(composeSectionedPrompt(PROSE, withFullSubject(SHORT_RENDERED.slice(0, SHORT_RENDERED.length - 1)), ""))
  })
})

describe("step 3 drops by rank: looks, then framing and motion, then the subject", () => {
  const at = (cap: number) => composeVideoPromptText(PROSE, DIRECTION, undefined, { subject: SUBJECT, subjectHintMode: "full", cap })!
  const bodyOnly = SHORT_RENDERED.filter((c) => c.slot === "body")
  const NO_LOOKS = composeSectionedPrompt(PROSE, bodyOnly, "")

  it("drops every look clause before any motion clause", () => {
    const out = at(NO_LOOKS.length)
    expect(out).toBe(NO_LOOKS)
    expect(out).not.toContain("[style]")
    for (const term of MOTION_TERMS) expect(out).toContain(term)
    for (const clause of SUBJECT_SHORT) expect(out).toContain(clause)
    // The film line outlives the scene line: with room for one look clause it is `style`.
    const filmClause = SHORT_RENDERED.find((c) => c.slot === "film")!
    const oneLook = composeSectionedPrompt(PROSE, [...bodyOnly, filmClause], "")
    expect(at(oneLook.length)).toBe(oneLook)
  })

  it("then drops the fewest motion picks that fit, effects before the camera move, and the subject last of all", () => {
    // One character under the no-look text: one pick must go. Any one would
    // do; the first to go is an effect, the one latest in the text — the
    // freeze's term — never by its length, and never the camera move.
    const freeze = getTemporalTerm("bullet-time")
    const out = at(NO_LOOKS.length - 1)
    // The room the freeze leaves gives the subject back its full form.
    expect(out).toBe(composeSectionedPrompt(PROSE, withFullSubject(bodyOnly.filter((c) => c.text !== freeze)), ""))
    expect(out).not.toContain(freeze)
    expect(out).toContain(getActionFxTerm("tornado"))
    expect(out).toContain(getCameraMotionTerm("orbit-360"))
    // Room for the prose and the subject only: every motion clause has gone, the subject stays.
    const subjectOnly = composeSectionedPrompt(PROSE, asBodyClauses(SUBJECT_SHORT), "")
    const tight = at(subjectOnly.length)
    expect(tight).toBe(subjectOnly)
    for (const term of MOTION_TERMS) expect(tight).not.toContain(term)
  })

  it("the canvas fold drops the same way: a wired motion picker ranks with the stored motion clauses", () => {
    const node = { id: "cm", type: "camera-motion", data: { cameraMotion: "dolly-in", hintMode: "compact" } }
    const wired = wiredPickerHint(node, { nodes: [node], edges: [] }, "video")!
    expect(wired.group).toBe("camera")
    const lead = appendPromptHints(PROSE, [wired.shorter!.at(-1)!])
    const noLooks = composeSectionedPrompt(lead, bodyOnly, "")
    const fold = (cap: number) => foldVideoPrompt({ prompt: PROSE, hints: [wired], direction: DIRECTION, subject: SUBJECT, subjectHintMode: "full", cap })
    expect(fold(noLooks.length)).toBe(noLooks)
    // Room for the subject and one short motion clause: the fewest drops that
    // fit leave one. The effects go before any camera move, and of the two
    // camera moves the stored orbit, later in the text, goes first — which is
    // also the only set of five that fits. The subject outlasts them all.
    const wiredAndSubject = composeSectionedPrompt(lead, asBodyClauses(SUBJECT_SHORT), "")
    expect(fold(wiredAndSubject.length)).toBe(wiredAndSubject)
    // One character less and the wired pick goes too; the room it leaves takes
    // back, most important first, the first dropped clause that fits again —
    // the camera moves and the first Action FX term do not, the second does.
    expect(fold(wiredAndSubject.length - 1)).toBe(
      composeSectionedPrompt(PROSE, [...asBodyClauses(SUBJECT_SHORT), { text: getActionFxTerm("tornado"), slot: "body" }], ""),
    )
    expect(fold(10)).toBe(PROSE)
  })
})

describe("foldVideoPrompt — the canvas and editor fold", () => {
  const cameraNode = { id: "cm", type: "camera-motion", data: { cameraMotion: "orbit-360", hintMode: "compact" } }
  const fxNode = { id: "fx", type: "action-fx", data: { actionFx: ["avalanche", "tornado"], hintMode: "compact" } }
  const temporalNode = { id: "tp", type: "temporal", data: { temporalSpeed: "slow-motion", temporalFreeze: "bullet-time", hintMode: "compact" } }
  const wired: VideoPromptHint[] = [cameraNode, fxNode, temporalNode].map((node) => wiredPickerHint(node, { nodes: [node], edges: [] }, "video")!)

  it("under the limit is the steps it replaces, byte for byte", () => {
    const steps = composeVideoPromptText(
      `${appendPromptHints(PROSE, wired.map((h) => h.text))} identity lock.`,
      LOOK,
      undefined,
      { subject: SUBJECT },
    )
    expect(foldVideoPrompt({ prompt: PROSE, hints: wired, identityClause: "identity lock.", direction: LOOK, subject: SUBJECT })).toBe(steps)
    expect(foldVideoPrompt({ prompt: PROSE, hints: wired, identityClause: "identity lock.", direction: LOOK, subject: SUBJECT, cap: steps!.length })).toBe(steps)
  })

  it("passes the prompt back untouched when nothing folds", () => {
    expect(foldVideoPrompt({ prompt: undefined })).toBeUndefined()
    expect(foldVideoPrompt({ prompt: "  as typed  ", cap: 5 })).toBe("  as typed  ")
  })

  it("wired compact motion pickers read their bare term over the limit, and drop with motion", () => {
    for (const h of wired) expect(h.shorter!.at(-1)!.length).toBeLessThan(h.text.length)
    for (const cap of [1000, 1500, 1800]) {
      const out = foldVideoPrompt({ prompt: PROSE, hints: wired, direction: LOOK, subject: SUBJECT, subjectHintMode: "full", cap })!
      expect(out.length).toBeLessThanOrEqual(cap)
      for (const term of MOTION_TERMS) expect(out).toContain(term)
      for (const look of LOOK_SHORT) expect(out.toLowerCase()).toContain(look)
    }
    // A limit nothing can meet: every wired pick goes, the prose stays.
    expect(foldVideoPrompt({ prompt: PROSE, hints: wired, direction: LOOK, cap: 10 })).toBe(PROSE)
  })

  it("never drops a hint with no group — the Motion setting, a character's element", () => {
    const own: VideoPromptHint[] = [{ text: "subtle, gentle motion with slow, minimal movement" }, { text: "holding a red umbrella" }]
    expect(foldVideoPrompt({ prompt: PROSE, hints: [...own, ...wired], direction: LOOK, cap: 10 })).toBe(
      appendPromptHints(PROSE, own.map((h) => h.text)),
    )
  })

  it("measures through the frame", () => {
    const tail = " Use @image_1 as the rider.".repeat(10)
    const frame = (b: string | undefined) => (b === undefined ? b : `${b}${tail}`)
    const out = foldVideoPrompt({ prompt: PROSE, hints: wired, direction: LOOK, cap: 1000, frame })!
    expect(frame(out)!.length).toBeLessThanOrEqual(1000)
    for (const term of MOTION_TERMS) expect(out).toContain(term)
  })
})

describe("the order the clauses shorten in", () => {
  const A: VideoPromptHint = { text: `a ${"x".repeat(98)}`, shorter: ["a"] }
  const B: VideoPromptHint = { text: `b ${"y".repeat(58)}`, shorter: ["b"] }
  const B2: VideoPromptHint = { text: `c ${"y".repeat(58)}`, shorter: ["c"] }
  const lengthOf = (hints: VideoPromptHint[]) => foldVideoPrompt({ prompt: "P", hints })!.length

  it("takes the swap that saves the least of those that fit", () => {
    const full = lengthOf([A, B])
    const out = foldVideoPrompt({ prompt: "P", hints: [A, B], cap: full - 40 })
    expect(out).toBe(appendPromptHints("P", [A.text, "b"]))
  })

  it("takes the only swap that fits, however large", () => {
    const full = lengthOf([A, B])
    const out = foldVideoPrompt({ prompt: "P", hints: [A, B], cap: full - 70 })
    expect(out).toBe(appendPromptHints("P", ["a", B.text]))
  })

  it("when none fits alone, takes the largest and goes on", () => {
    const full = lengthOf([A, B])
    const out = foldVideoPrompt({ prompt: "P", hints: [A, B], cap: full - 120 })
    expect(out).toBe(appendPromptHints("P", ["a", "b"]))
  })

  it("breaks a tie toward the clause later in the prompt", () => {
    const full = lengthOf([B, B2])
    const out = foldVideoPrompt({ prompt: "P", hints: [B, B2], cap: full - 10 })
    expect(out).toBe(appendPromptHints("P", [B.text, "c"]))
  })

  it("shortens every look and motion clause before the subject, and the subject before any drop", () => {
    const subject = { type: "woman", ethnicity: "east-asian", hairBase: "base-short-straight", makeup: "makeup-smoky" } as const
    const fullSubject = renderSubjectHints(subject, { surface: "video", mode: "full" })
    const shortSubject = renderSubjectHints(subject, { surface: "video", mode: "compact" })
    expect(fullSubject.join("").length).toBeGreaterThan(shortSubject.join("").length)
    const allShort = composeSectionedPrompt(PROSE, [
      ...asBodyClauses(shortSubject),
      ...partitionStyleClauses(DIRECTION, { surface: "video", mode: VIDEO_HINT_MODE_DEFAULT, bareRows: ALL_BARE, compactRows: ALL_COMPACT }),
    ], "")
    const out = composeVideoPromptText(PROSE, DIRECTION, undefined, { subject, subjectHintMode: "full", cap: allShort.length })
    expect(out).toBe(allShort)
    // With room for the full subject, the subject keeps it while looks and motion are short.
    const motionShort = composeSectionedPrompt(PROSE, [
      ...asBodyClauses(fullSubject),
      ...partitionStyleClauses(DIRECTION, { surface: "video", mode: VIDEO_HINT_MODE_DEFAULT, bareRows: ALL_BARE, compactRows: ALL_COMPACT }),
    ], "")
    expect(composeVideoPromptText(PROSE, DIRECTION, undefined, { subject, subjectHintMode: "full", cap: motionShort.length })).toBe(motionShort)
  })
})

describe("bare forms", () => {
  it("lists the motion rows with a shorter form, in table order, picks only", () => {
    expect(bareDirectionKeys(DIRECTION, "video")).toEqual(["cameraMotion", "actionFx", "temporalSpeed", "temporalFreeze"])
    expect(bareDirectionKeys({ transition: "cross-dissolve", style: "cinematic" }, "video")).toEqual([])
    expect(bareDirectionKeys(DIRECTION, "image")).toEqual([])
    expect(bareDirectionKeys(undefined, "video")).toEqual([])
  })

  it("a wired compact motion picker's bare term is what it reads off video", () => {
    const nodes = [
      { id: "1", type: "camera-motion", data: { cameraMotion: "dolly-in" } },
      { id: "2", type: "action-fx", data: { actionFx: ["avalanche", "tornado"] } },
      { id: "3", type: "temporal", data: { temporalSpeed: "slow-motion" } },
      { id: "4", type: "loop-subject", data: { loopSubject: LOOP_SUBJECTS.find((o) => o.id)!.id } },
    ]
    for (const base of nodes) {
      for (const hintMode of ["compact", "full"] as const) {
        const node = { ...base, data: { ...base.data, hintMode } }
        const ctx = { nodes: [node], edges: [] }
        const bare = getParameterPromptHint(node, ctx, { surface: "video", bareMotionTerms: true })
        expect(bare.length).toBeGreaterThan(0)
        expect(bare).toBe(hintMode === "compact" ? getParameterPromptHint(node, ctx) : getParameterPromptHint(node, ctx, { surface: "video" }))
      }
    }
  })
})

describe("effectiveVideoPromptCeiling, read from one place", () => {
  it("is the model cap with no negative prompt", () => {
    expect(effectiveVideoPromptCeiling("kling", undefined)).toBe(getMaxVideoPromptChars("kling"))
  })
})
