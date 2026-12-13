import { describe, it, expect } from "vitest"
import {
  CAMERA_MOTIONS,
  CAMERA_MOTION_VIDEO_HINT_MAX_CHARS,
  getCameraMotionPromptHint,
  getCameraMotionTerm,
  getCameraMotionVideoHint,
  renderCameraMotionVideoHints,
} from "../camera-motions.js"
import { TEMPORALS, getTemporalPromptHint, renderTemporalVideoHints } from "../temporal.js"
import { ACTION_FX, buildActionFxVideoHints, getActionFxPromptHint } from "../action-fx.js"
import { LOOP_SUBJECTS, renderLoopSubjectVideoHints } from "../loop-subject.js"
import { hintBodyForTerm, renderTermWithHint } from "../term-with-hint.js"
import { renderDirectionHints } from "../direction-registry.js"
import { renderSubjectHints, subjectVideoHintModeFor } from "../subject-registry.js"
import { composeVideoPromptText } from "../assemble-video-input.js"

/**
 * The motion family on the VIDEO surface renders `term (hint)` — the test-backed
 * rule (in side-by-side tests a bare term did not steer the model: "truck left" rendered a pickup
 * truck, "avalanche" nothing, "bullet time" flying debris).
 */

/** Ceiling for ANY rendered motion fragment — the whole point of `videoHint`. */
const FRAGMENT_MAX_CHARS = 350

describe("renderTermWithHint — the shared shape", () => {
  it("wraps the hint body in parentheses after the term", () => {
    expect(renderTermWithHint("roll left", "camera rolls counterclockwise around the lens axis")).toBe(
      "roll left (camera rolls counterclockwise around the lens axis)",
    )
  })

  it("drops a comma item that only restates the term (hyphen- and case-insensitive)", () => {
    expect(hintBodyForTerm("dutch angle, canted tilted frame for tension", "dutch angle")).toBe(
      "canted tilted frame for tension",
    )
    expect(hintBodyForTerm("locked off static camera, no camera movement", "locked-off static camera")).toBe(
      "no camera movement",
    )
  })

  it("strips a leading `<label>:` heading", () => {
    expect(renderTermWithHint("match cut", "match cut: shapes line up")).toBe("match cut (shapes line up)")
  })

  it("renders the term alone when the hint adds nothing, and nothing for an empty term", () => {
    expect(renderTermWithHint("slow motion", "slow motion")).toBe("slow motion")
    expect(renderTermWithHint("", "anything")).toBe("")
  })
})

describe("camera motion — video hints", () => {
  it("authors a concise videoHint for every row whose promptHint is too long to fold", () => {
    const missing = CAMERA_MOTIONS.filter(
      (m) => m.promptHint.length > CAMERA_MOTION_VIDEO_HINT_MAX_CHARS && !m.videoHint,
    ).map((m) => m.id)
    expect(missing).toEqual([])
  })

  it("keeps every videoHint short, single-line, clause-shaped and shorter than its paragraph", () => {
    for (const m of CAMERA_MOTIONS) {
      if (m.videoHint === undefined) continue
      expect(m.videoHint.length, m.id).toBeLessThanOrEqual(CAMERA_MOTION_VIDEO_HINT_MAX_CHARS)
      expect(m.videoHint.length, m.id).toBeLessThan(m.promptHint.length)
      expect(m.videoHint, m.id).not.toMatch(/[\n()]/)
      expect(m.videoHint, m.id).not.toMatch(/\.$/)
    }
  })

  it("leaves promptHint untouched for other surfaces — the videoHint is additive", () => {
    const crane = CAMERA_MOTIONS.find((m) => m.id === "crane-up")!
    expect(getCameraMotionPromptHint("crane-up")).toBe(crane.promptHint)
    expect(crane.promptHint.length).toBeGreaterThan(1000)
    expect(getCameraMotionVideoHint("crane-up")).toBe(crane.videoHint)
    // A short row has no videoHint and reads its promptHint.
    expect(getCameraMotionVideoHint("roll-left")).toBe(getCameraMotionPromptHint("roll-left"))
    expect(getCameraMotionVideoHint("auto")).toBe("")
  })

  it("renders no camera fragment longer than ~350 characters", () => {
    const over = CAMERA_MOTIONS.map((m) => renderCameraMotionVideoHints([m.id])[0] ?? "").filter(
      (f) => f.length > FRAGMENT_MAX_CHARS,
    )
    expect(over).toEqual([])
  })

  it("renders the two side-by-side failures as `term (videoHint)`", () => {
    const [crane] = renderCameraMotionVideoHints(["crane-up"])
    expect(crane).toBe(`crane up (${getCameraMotionVideoHint("crane-up")})`)
    expect(crane).toContain("tilts steadily downward")
    expect(crane).toContain("no zoom")
    const [truck] = renderCameraMotionVideoHints(["truck-left"])
    expect(truck).toBe(`truck left (${getCameraMotionVideoHint("truck-left")})`)
    expect(truck).toContain("slides sideways to the left")
    expect(truck).toContain("never turning")
  })

  // The rows whose approved camera injection is a paragraph got a condensed
  // videoHint. Each must keep the fix that was approved for that row, or the
  // condensation undoes it.
  it.each([
    ["static", [/never moves/, /no zoom/]],
    ["handheld", [/holds its position/, /only jitters in place/, /never travels/]],
    ["steadicam", [/no shake/, /framing holds/]],
    ["handheld-vlog", [/staying broadly in place/, /no smooth stabilised glide/]],
    ["gentle-drift", [/hovering almost in place/, /no travel/]],
    ["parallax", [/parallax gradient/, /barely moves/, /no push or pull/]],
    ["dutch-angle", [/stops at a fixed/, /no continuous spinning/, /no return to level/]],
    ["spin-360", [/one full 360/, /back at level/, /no reversal/]],
    ["screen-tap", [/No object, hand, finger, or UI element/]],
    ["phone-flip", [/no object, hand, phone or UI element/, /never a slow or continuous carousel spin/]],
    ["pov", [/walking pace/, /no body parts, hands or feet/]],
    ["fly-over", [/one constant height/, /no descending/, /no climbing/]],
    ["aerial", [/sinks straight down/, /horizon stays pinned/, /no tilting down/]],
    ["rack-focus", [/locked in place/, /clearly opposite/]],
    ["over-the-shoulder", [/from the very first frame/, /no push-in/, /no dialogue/]],
  ] as const)("%s keeps its approved fix in the video fragment", (id, patterns) => {
    const [fragment] = renderCameraMotionVideoHints([id])
    for (const pattern of patterns) expect(fragment, id).toMatch(pattern)
  })

  it("renders nothing for auto or an unknown id", () => {
    expect(renderCameraMotionVideoHints(["auto", "__nope__"])).toEqual([])
  })

  it("never renders a bare term for a row that has a hint", () => {
    for (const m of CAMERA_MOTIONS) {
      if (!m.promptHint) continue
      const [fragment] = renderCameraMotionVideoHints([m.id])
      expect(fragment, m.id).toMatch(new RegExp(`^${escape(getCameraMotionTerm(m.id))} \\(.+\\)$`, "s"))
    }
  })
})

describe("temporal — video hints", () => {
  it("renders `term (hint)` and drops the restated term item", () => {
    expect(renderTemporalVideoHints(["slow-motion"])).toEqual([
      "slow motion (footage slowed down with smooth deliberate movement)",
    ])
    // An item that restates the term with extra words is kept (not a fuzzy match).
    expect(renderTemporalVideoHints(["bullet-time"])).toEqual([`bullet time (${getTemporalPromptHint("bullet-time")})`])
    expect(renderTemporalVideoHints(["bullet-time"])[0]).toContain("(bullet time effect, subject completely frozen mid-motion")
  })

  it("keeps every temporal fragment short", () => {
    for (const t of TEMPORALS) {
      const [f] = renderTemporalVideoHints([t.id])
      expect(f!.length, t.id).toBeLessThanOrEqual(FRAGMENT_MAX_CHARS)
    }
  })
})

describe("action FX — video hints", () => {
  it("renders the event, not the scenery noun", () => {
    const [avalanche] = buildActionFxVideoHints("avalanche")
    expect(avalanche).toBe(`avalanche (${getActionFxPromptHint("avalanche")})`)
  })

  it("keeps the builder's 2-pick cap and dedupe", () => {
    expect(buildActionFxVideoHints(["avalanche", "avalanche", "tornado", "hailstorm"])).toHaveLength(2)
  })

  it("keeps every Action FX fragment short", () => {
    for (const fx of ACTION_FX) {
      const [f] = buildActionFxVideoHints(fx.id)
      expect(f!.length, fx.id).toBeLessThanOrEqual(FRAGMENT_MAX_CHARS)
    }
  })
})

describe("loop subject — video hints", () => {
  it("renders the subject noun with its loop doctrine", () => {
    const [f] = renderLoopSubjectVideoHints(["ocean-waves"])
    expect(f!.startsWith("ocean waves (")).toBe(true)
    expect(f!.endsWith(")")).toBe(true)
  })

  it("keeps every loop-subject fragment short", () => {
    for (const s of LOOP_SUBJECTS) {
      const [f] = renderLoopSubjectVideoHints([s.id])
      expect(f!.length, s.id).toBeLessThanOrEqual(FRAGMENT_MAX_CHARS)
    }
  })
})

describe("the direction fold reads the same adapters", () => {
  it("folds each motion row through its catalog's video adapter", () => {
    const hints = renderDirectionHints(
      { cameraMotion: "crane-up", actionFx: "avalanche", temporalFreeze: "bullet-time", loopSubject: "ocean-waves" },
      { surface: "video", mode: "compact" },
    )
    expect(hints).toEqual([
      ...renderCameraMotionVideoHints(["crane-up"]),
      ...buildActionFxVideoHints("avalanche"),
      ...renderTemporalVideoHints(["bullet-time"]),
      ...renderLoopSubjectVideoHints(["ocean-waves"]),
    ])
  })
})

describe("the video fold never doubles a period", () => {
  it("joins `term (hint)` clauses after prose that already ends a sentence with a single space", () => {
    const out = composeVideoPromptText("a quiet valley with calm water.", {
      actionFx: "avalanche",
      cameraMotion: "crane-up",
    })!
    expect(out.startsWith(`a quiet valley with calm water. ${renderCameraMotionVideoHints(["crane-up"])[0]}. `)).toBe(true)
    expect(out).toContain(buildActionFxVideoHints("avalanche")[0])
    expect(out).not.toContain("..")
  })
})

describe("the subject fold is lane-aware on video", () => {
  const subject = { heldProp: "coffee-cup" }

  it("resolves compact with a start frame, full without one", () => {
    expect(subjectVideoHintModeFor({ hasStartFrame: true })).toBe("compact")
    expect(subjectVideoHintModeFor({ hasStartFrame: false })).toBe("full")
  })

  it("folds the full description on a frame-less lane and the term with a start frame", () => {
    const full = renderSubjectHints(subject, { surface: "video", mode: "full" })
    const compact = renderSubjectHints(subject, { surface: "video", mode: "compact" })
    expect(full.length).toBeGreaterThan(0)
    expect(full).not.toEqual(compact)
    expect(
      composeVideoPromptText("a man", undefined, undefined, {
        subject,
        subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: false }),
      }),
    ).toBe(`a man. ${full.join(". ")}`)
    expect(
      composeVideoPromptText("a man", undefined, undefined, {
        subject,
        subjectHintMode: subjectVideoHintModeFor({ hasStartFrame: true }),
      }),
    ).toBe(`a man. ${compact.join(". ")}`)
  })
})

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
