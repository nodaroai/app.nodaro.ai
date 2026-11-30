import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import { SceneConfig } from "../scene-configs"
import type { SceneNodeFrontendData } from "@/types/nodes"
import type { SceneInputMode } from "@nodaro/shared/models"
import type { ShotSpec } from "@nodaro/shared/pipeline"
import { translate } from "@/lib/i18n"
import type * as SceneHelperHook from "@/hooks/use-scene-helper"
import type * as LabelUi from "@/components/ui/label"
import type * as InputUi from "@/components/ui/input"
import type * as TextareaUi from "@/components/ui/textarea"
import type * as ButtonUi from "@/components/ui/button"
import type * as SelectUi from "@/components/ui/select"
import { configProps, type OnUpdate } from "@/test-utils/typed-mocks"
import { listWritten, selectParts } from "@/test-utils/typed-mocks-config-panels"

// Negative assertions keep their old substring breadth: an exact-string
// matcher would let a renamed or extended string satisfy "must not be present".
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const rx = (key: Parameters<typeof translate>[1]) => new RegExp(escapeRegExp(translate("en", key)), "i")

// ── Minimal mocks for heavy dependencies ────────────────────────────────────

type SceneHelper = ReturnType<typeof SceneHelperHook.useSceneHelper>

vi.mock("@/hooks/use-scene-helper", () => ({
  useSceneHelper: (): SceneHelper => ({
    state: { status: "idle" },
    invoke: vi.fn<SceneHelper["invoke"]>(),
    reset: vi.fn<SceneHelper["reset"]>(),
  }),
}))

vi.mock("../scene-helper-buttons", () => ({
  SceneHelperButtons: () => <div data-testid="scene-helper-buttons" />,
}))

vi.mock("../scene-helper-modal", () => ({
  SceneHelperModal: () => <div data-testid="scene-helper-modal" />,
}))

vi.mock("@/components/ui/label", () => ({
  Label: ({ children, htmlFor, ...props }: ComponentProps<typeof LabelUi.Label>) => (
    <label htmlFor={htmlFor} {...props}>
      {children}
    </label>
  ),
}))

vi.mock("@/components/ui/input", () => ({
  Input: (props: ComponentProps<typeof InputUi.Input>) => <input {...props} />,
}))

vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: ComponentProps<typeof TextareaUi.Textarea>) => <textarea {...props} />,
}))

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, onClick, ...props }: ComponentProps<typeof ButtonUi.Button>) => (
    <button onClick={onClick} {...props}>
      {children}
    </button>
  ),
}))

vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: ComponentProps<typeof SelectUi.Select>) => {
    // The trigger's id names the native <select> and its test id.
    const { items, trigger } = selectParts(children)
    const triggerId = trigger?.id
    return (
      <select
        id={triggerId}
        value={value ?? ""}
        onChange={(e) => onValueChange?.(e.target.value)}
        data-testid={triggerId ? `select-${triggerId}` : undefined}
      >
        {items}
      </select>
    )
  },
  SelectContent: Object.assign(({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <>{children}</>, {
    displayName: "SelectContent",
  }),
  SelectItem: ({ children, value }: ComponentProps<typeof SelectUi.SelectItem>) => <option value={value}>{children}</option>,
  SelectTrigger: Object.assign(
    ({ children, id }: ComponentProps<typeof SelectUi.SelectTrigger>) => <span data-id={id}>{children}</span>,
    { displayName: "SelectTrigger" },
  ),
  SelectValue: () => null,
}))

// ── Test helpers ─────────────────────────────────────────────────────────────

const BASE_SHOT: ShotSpec = {
  shot_id: "shot_01",
  camera: { shot_type: "medium", angle: "eye_level", motion: "static" },
  shot_intensity_kind: "action_shot",
  action: "Hero walks toward camera",
  dialogue_line: null,
  duration_seconds: 3,
  motion_prompt: "steady walk",
  start_state: "standing far",
  end_state: "standing close",
  continuity_with_previous: null,
  shot_intent: {
    needs_multishot_reference: false,
    is_loopable: false,
    needs_music_suppression: true,
    is_match_cut: false,
  },
  visual_keyframe_prompt: "hero mid-shot walking",
  has_dialogue: false,
}

function makeData(
  shot_input_mode: SceneInputMode,
  shotOverride: Partial<ShotSpec> = {},
): SceneNodeFrontendData {
  return {
    scene_index: 1,
    description: "Test scene",
    emotional_beat: "tension",
    duration_seconds: 10,
    shot_input_mode,
    cast_keys: [],
    location_key: "loc_01",
    object_keys: [],
    continuity_from_prev: "hard_cut",
    image_model: "flux-1.1-pro",
    video_model: "kling-1.6",
    shots: [{ ...BASE_SHOT, ...shotOverride }],
    scene_anchor_keyframe: null,
    generated_keyframes: [],
    generated_clips: [],
    composite_video: null,
    last_frame: null,
    scene_audio_track: null,
  }
}

function renderPanel(data: SceneNodeFrontendData) {
  const onUpdate = vi.fn<OnUpdate>()
  render(<SceneConfig {...configProps(data, { onUpdate })} />)
  return { onUpdate }
}

/** `Array.isArray` alone would type the elements `any`. */
// ── Tests ─────────────────────────────────────────────────────────────────────

describe("SceneConfig per-shot editor", () => {
  it("does NOT render any per-shot section for first_frame mode", () => {
    renderPanel(makeData("first_frame"))
    expect(screen.queryByText(rx("cfgext.sceneExtendsShot"))).not.toBeInTheDocument()
    expect(screen.queryByText(rx("cfgext.sceneInterpolationKeyframes"))).not.toBeInTheDocument()
    expect(screen.queryByText(rx("cfgext.sceneCameraPath"))).not.toBeInTheDocument()
  })

  // ── Section 1: video_continuation ──────────────────────────────────────────

  it("renders 'Extends shot' select for video_continuation mode", () => {
    renderPanel(makeData("video_continuation"))
    expect(screen.getByText(translate("en", "cfgext.sceneExtendsShot"))).toBeInTheDocument()
  })

  it("shows helper text for video_continuation", () => {
    renderPanel(makeData("video_continuation"))
    expect(screen.getByText(translate("en", "cfgext.sceneContinuationHint"))).toBeInTheDocument()
  })

  it("shows warning when extends_shot_id references a missing shot", () => {
    renderPanel(
      makeData("video_continuation", { extends_shot_id: "shot_99" }),
    )
    expect(screen.getByText(translate("en", "cfgext.sceneExtendsMissing"))).toBeInTheDocument()
  })

  it("does NOT show warning when extends_shot_id is absent", () => {
    renderPanel(makeData("video_continuation"))
    expect(screen.queryByText(rx("cfgext.sceneExtendsMissing"))).not.toBeInTheDocument()
  })

  it("calls onUpdate with patched shots when extends_shot_id changes", () => {
    // Need two shots so there's an option to select.
    const data: SceneNodeFrontendData = {
      ...makeData("video_continuation"),
      shots: [
        { ...BASE_SHOT, shot_id: "shot_01" },
        { ...BASE_SHOT, shot_id: "shot_02", action: "Secondary shot action" },
      ],
    }
    const { onUpdate } = renderPanel(data)

    // The select for shot_01's extends_shot_id
    const select = screen.getByTestId("select-extends-shot_01")
    fireEvent.change(select, { target: { value: "shot_02" } })

    expect(onUpdate).toHaveBeenCalledTimes(1)
    const shots = listWritten(onUpdate, "shots")
    expect(shots[0].extends_shot_id).toBe("shot_02")
    // The second shot should be unchanged.
    expect(shots[1].shot_id).toBe("shot_02")
  })

  // ── Section 2: frame_interpolation ─────────────────────────────────────────

  it("renders 'Interpolation keyframes' section for frame_interpolation mode", () => {
    renderPanel(makeData("frame_interpolation"))
    expect(screen.getByText(translate("en", "cfgext.sceneInterpolationKeyframes"))).toBeInTheDocument()
  })

  it("shows the 'Add keyframe' button", () => {
    renderPanel(makeData("frame_interpolation"))
    expect(screen.getByRole("button", { name: translate("en", "cfgext.sceneAddKeyframe") })).toBeInTheDocument()
  })

  it("adds a keyframe row when 'Add keyframe' is clicked", () => {
    const { onUpdate } = renderPanel(makeData("frame_interpolation"))
    fireEvent.click(screen.getByRole("button", { name: translate("en", "cfgext.sceneAddKeyframe") }))

    expect(onUpdate).toHaveBeenCalledTimes(1)
    const [shot] = listWritten(onUpdate, "shots")
    expect(shot.interpolation_keyframes).toHaveLength(1)
    expect(shot.interpolation_keyframes).toHaveProperty("0", {
      timestamp_sec: 0,
      prompt: "",
    })
  })

  it("renders existing keyframe rows with timestamp and prompt inputs", () => {
    const data = makeData("frame_interpolation", {
      interpolation_keyframes: [
        { timestamp_sec: 0, prompt: "Opening frame" },
        { timestamp_sec: 2.5, prompt: "Midpoint frame" },
      ],
    })
    renderPanel(data)
    expect(
      screen.getByRole("spinbutton", {
        name: translate("en", "cfgext.sceneKeyframeTimestampAria", { n: 1 }),
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("spinbutton", {
        name: translate("en", "cfgext.sceneKeyframeTimestampAria", { n: 2 }),
      }),
    ).toBeInTheDocument()
  })

  it("removes a keyframe row when X button is clicked", () => {
    const data = makeData("frame_interpolation", {
      interpolation_keyframes: [
        { timestamp_sec: 0, prompt: "Opening frame" },
        { timestamp_sec: 2, prompt: "Second frame" },
      ],
    })
    const { onUpdate } = renderPanel(data)

    const removeFirst = screen.getByRole("button", {
      name: translate("en", "cfgext.sceneRemoveKeyframeAria", { n: 1 }),
    })
    fireEvent.click(removeFirst) // remove first keyframe

    expect(onUpdate).toHaveBeenCalledTimes(1)
    const [shot] = listWritten(onUpdate, "shots")
    expect(shot.interpolation_keyframes).toHaveLength(1)
    expect(shot.interpolation_keyframes).toHaveProperty("0.prompt", "Second frame")
  })

  it("shows helper text for frame_interpolation", () => {
    renderPanel(makeData("frame_interpolation"))
    expect(screen.getByText(translate("en", "cfgext.sceneInterpolationHint"))).toBeInTheDocument()
  })

  // ── Section 3: camera_path ──────────────────────────────────────────────────

  it("renders 'Camera path' select for camera_path mode", () => {
    renderPanel(makeData("camera_path"))
    expect(screen.getByText(translate("en", "cfgext.sceneCameraPath"))).toBeInTheDocument()
  })

  it("renders all 5 path_kind options", () => {
    renderPanel(makeData("camera_path"))
    expect(screen.getByRole("option", { name: translate("en", "cfgext.scenePathOrbit") })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: translate("en", "cfgext.scenePathDolly") })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: translate("en", "cfgext.scenePathCrane") })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: translate("en", "cfgext.scenePathArc") })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: translate("en", "cfgext.scenePathReveal") })).toBeInTheDocument()
  })

  it("renders Parameters (JSON) textarea for camera_path mode", () => {
    renderPanel(makeData("camera_path"))
    expect(screen.getByLabelText(translate("en", "cfgext.sceneParametersJson"))).toBeInTheDocument()
  })

  it("shows helper text for camera_path", () => {
    renderPanel(makeData("camera_path"))
    expect(screen.getByText(translate("en", "cfgext.sceneCameraPathHint"))).toBeInTheDocument()
  })

  it("calls onUpdate with new path_kind when select changes", () => {
    const { onUpdate } = renderPanel(makeData("camera_path"))
    const select = screen.getByTestId(`select-path-kind-shot_01`)
    fireEvent.change(select, { target: { value: "dolly" } })

    expect(onUpdate).toHaveBeenCalledTimes(1)
    const [shot] = listWritten(onUpdate, "shots")
    expect(shot.camera_path_directive).toHaveProperty("path_kind", "dolly")
  })

  it("shows orbit hint when path_kind is 'orbit'", () => {
    renderPanel(
      makeData("camera_path", {
        camera_path_directive: { path_kind: "orbit" },
      }),
    )
    expect(screen.getByText(/degrees/i)).toBeInTheDocument()
  })
})

// ── Pipeline-managed vs. manually-placed gating (Bug 3) ──────────────────────

describe("SceneConfig pipeline-managed vs manual gating", () => {
  it("shows the read-only 'pipeline-managed' message when pipeline_owned=true", () => {
    const data: SceneNodeFrontendData = {
      ...makeData("first_frame"),
      pipeline_owned: true,
    }
    renderPanel(data)
    expect(screen.getByTestId("pipeline-managed-message")).toBeInTheDocument()
    // Editable label/description inputs MUST NOT be rendered.
    expect(screen.queryByLabelText(rx("configPanel.label"))).not.toBeInTheDocument()
    expect(screen.queryByLabelText(rx("settings.descriptionTab"))).not.toBeInTheDocument()
  })

  it("does NOT show the read-only message for a manually-placed scene (no pipeline_owned)", () => {
    renderPanel(makeData("first_frame"))
    expect(screen.queryByTestId("pipeline-managed-message")).not.toBeInTheDocument()
  })

  it("renders editable Label / Description / Beat / Duration inputs for a manual scene", () => {
    renderPanel(makeData("first_frame"))
    // Labels are wired to the inputs via htmlFor — getByLabelText resolves them.
    expect(screen.getByLabelText(translate("en", "configPanel.label"))).toBeInTheDocument()
    expect(screen.getByLabelText(translate("en", "cfgext.sceneIndex"))).toBeInTheDocument()
    expect(screen.getByLabelText(translate("en", "settings.descriptionTab"))).toBeInTheDocument()
    expect(screen.getByLabelText(translate("en", "cfgext.sceneEmotionalBeat"))).toBeInTheDocument()
    expect(screen.getByLabelText(translate("en", "scriptcfg.durationS"))).toBeInTheDocument()
    expect(screen.getByLabelText(translate("en", "pipe.imageModel"))).toBeInTheDocument()
    expect(screen.getByLabelText(translate("en", "pipe.videoModel"))).toBeInTheDocument()
  })

  it("calls onUpdate when the Description textarea is edited (manual scene)", () => {
    const { onUpdate } = renderPanel(makeData("first_frame"))
    const desc = screen.getByLabelText(translate("en", "settings.descriptionTab"))
    fireEvent.change(desc, { target: { value: "An updated description" } })
    expect(onUpdate).toHaveBeenCalledWith({ description: "An updated description" })
  })

  it("does NOT show the read-only message when pipeline_owned is undefined but pipeline_id is set", () => {
    // A stray `pipeline_id` alone (e.g. a half-initialized node) must NOT
    // silently lock the scene. Only `pipeline_owned === true` does.
    const data: SceneNodeFrontendData = {
      ...makeData("first_frame"),
      pipeline_id: "some-pipeline-uuid",
    }
    renderPanel(data)
    expect(screen.queryByTestId("pipeline-managed-message")).not.toBeInTheDocument()
    expect(screen.getByLabelText(translate("en", "configPanel.label"))).toBeInTheDocument()
  })

  it("hides the Helpers block on manually-placed scenes (backend routes require a parent pipeline)", () => {
    renderPanel(makeData("first_frame"))
    expect(screen.queryByTestId("scene-helper-buttons")).not.toBeInTheDocument()
  })

  it("shows the Helpers block on pipeline-managed scenes", () => {
    const data: SceneNodeFrontendData = {
      ...makeData("first_frame"),
      pipeline_owned: true,
    }
    renderPanel(data)
    expect(screen.getByTestId("scene-helper-buttons")).toBeInTheDocument()
  })
})
