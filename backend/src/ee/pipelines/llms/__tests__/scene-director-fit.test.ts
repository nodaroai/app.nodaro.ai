import { describe, expect, it } from "vitest"
import { fitPlanTexts, fitText } from "../scene-director-fit.js"
import { planOfScene, SceneDirectorPlanSchema, sceneFromDirectorPlan } from "../scene-director-plan.js"

const shot = (over: Record<string, unknown> = {}) => ({
  shot_id: "shot_01",
  camera: { shot_type: "wide", angle: "eye_level", motion: "static" },
  shot_intensity_kind: "dialogue_shot",
  action: "She winds the clock.",
  dialogue_line: "Listen. It is ticking again.",
  duration_seconds: 4,
  motion_prompt: "Her hand turns the key.",
  start_state: "The clock is still.",
  end_state: "The clock ticks.",
  continuity_with_previous: null,
  shot_intent: {},
  visual_keyframe_prompt: "A clockmaker at a bench",
  ...over,
})
const plan = (shots: unknown[], over: Record<string, unknown> = {}) => ({
  scene_index: 1,
  description: "A clockmaker mends a clock",
  emotional_beat: "setup",
  duration_seconds: 4,
  shot_input_mode: "first_frame",
  cast_keys: [],
  location_key: "shop",
  object_keys: [],
  continuity_from_prev: "hard_cut",
  image_model: "nano-banana-2",
  video_model: "kling",
  shots,
  ...over,
})
const long = "The brass pendulum swings slowly across the frame. ".repeat(6)

describe("fitPlanTexts", () => {
  it("makes a plan whose descriptions run past their limit valid", () => {
    const raw = plan([shot({ motion_prompt: long, start_state: long, end_state: long, continuity_with_previous: long })])
    expect(SceneDirectorPlanSchema.safeParse(raw).success).toBe(false)
    const parsed = SceneDirectorPlanSchema.safeParse(fitPlanTexts(raw))
    expect(parsed.error?.issues).toBeUndefined()
    expect(parsed.data!.shots[0]!.end_state).toMatch(/across the frame\.$/)
  })

  it("never shortens a spoken line", () => {
    const line = "word ".repeat(60)
    const fitted = fitPlanTexts(plan([shot({ dialogue_line: line })])) as { shots: Array<{ dialogue_line: string }> }
    expect(fitted.shots[0]!.dialogue_line).toBe(line)
    expect(SceneDirectorPlanSchema.safeParse(fitted).success).toBe(false)
  })

  it("returns a plan that fits, and a value that is no plan, as they came", () => {
    const raw = plan([shot()])
    expect(fitPlanTexts(raw)).toEqual(raw)
    for (const value of [null, "text", [1], { shots: "none" }, { shots: [null, 3] }]) expect(fitPlanTexts(value)).toEqual(value)
  })
})

describe("fitText", () => {
  it.each([
    ["short", 10, "short"],
    ["One two. Three four five", 12, "One two."],
    ["A. The long second sentence", 14, "A. The long"],
    ["exact words here", 11, "exact words"],
    ["unbrokenword", 5, "unbro"],
  ])("%j in %i characters is %j", (text, max, want) => expect(fitText(text, max)).toBe(want))
})

describe("planOfScene", () => {
  it("shows a reviewer the plan, not that no speech was made yet", () => {
    const scene = sceneFromDirectorPlan(SceneDirectorPlanSchema.parse(plan([shot()])))
    expect(scene.shots[0]).toHaveProperty("has_dialogue", false)
    const shown = planOfScene(scene)
    expect(shown.shots[0]).not.toHaveProperty("has_dialogue")
    expect(shown.shots[0]!.dialogue_line).toBe("Listen. It is ticking again.")
    expect(shown.location_key).toBe("shop")
  })
})
