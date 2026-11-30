import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import type { ComponentProps } from "react"
import { SceneConfig } from "../scene-configs"
import type { SceneNodeFrontendData } from "@/types/nodes"
import type { MatchCutVerdict, ShotSpec } from "@nodaro/shared/pipeline"
import { translate } from "@/lib/i18n"
import type * as SceneHelperHook from "@/hooks/use-scene-helper"
import type * as PipelinesApi from "@/lib/pipelines-api"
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
  Button: ({ children, onClick, disabled, ...props }: ComponentProps<typeof ButtonUi.Button>) => (
    <button onClick={onClick} disabled={disabled} {...props}>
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

// Mock the pipelinesApi — only the acceptMatchCutBreak call is tested here.
type AcceptMatchCutBreak = typeof PipelinesApi.pipelinesApi.acceptMatchCutBreak
const mockAcceptMatchCutBreak = vi.fn<AcceptMatchCutBreak>()
vi.mock("@/lib/pipelines-api", () => ({
  pipelinesApi: {
    acceptMatchCutBreak: (...args: Parameters<AcceptMatchCutBreak>) => mockAcceptMatchCutBreak(...args),
  },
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

const MATCH_CUT_SHOT: ShotSpec = {
  ...BASE_SHOT,
  shot_id: "shot_01",
  shot_intent: { ...BASE_SHOT.shot_intent, is_match_cut: true },
  keyframe_url: "https://example.com/shot01.jpg",
}

const NEXT_SHOT: ShotSpec = {
  ...BASE_SHOT,
  shot_id: "shot_02",
  action: "Villain turns around",
  keyframe_url: "https://example.com/shot02.jpg",
}

function makeDataWithMatchCut(
  shotOverride: Partial<ShotSpec> = {},
): SceneNodeFrontendData {
  return {
    scene_index: 1,
    description: "Test scene",
    emotional_beat: "tension",
    duration_seconds: 10,
    shot_input_mode: "first_frame",
    cast_keys: [],
    location_key: "loc_01",
    object_keys: [],
    continuity_from_prev: "hard_cut",
    image_model: "flux-1.1-pro",
    video_model: "kling-1.6",
    shots: [
      { ...MATCH_CUT_SHOT, ...shotOverride },
      { ...NEXT_SHOT },
    ],
    scene_anchor_keyframe: null,
    generated_keyframes: [],
    generated_clips: [],
    composite_video: null,
    last_frame: null,
    scene_audio_track: null,
    pipeline_id: "pipe_01",
    pipeline_entity_id: "entity_01",
  }
}

const STRONG_VERDICT: MatchCutVerdict = {
  shot_pair: ["shot_01", "shot_02"],
  match_strength: "strong",
  suggested_adjustments: "No changes needed.",
  checked_at: "2026-05-20T00:00:00.000Z",
}

const BREAK_VERDICT: MatchCutVerdict = {
  shot_pair: ["shot_01", "shot_02"],
  match_strength: "break",
  suggested_adjustments: "Consider adjusting framing for continuity.",
  checked_at: "2026-05-20T00:00:00.000Z",
}

function renderPanel(
  data: SceneNodeFrontendData,
  stageOutput?: ComponentProps<typeof SceneConfig>["stageOutput"],
) {
  const onUpdate = vi.fn<OnUpdate>()
  render(<SceneConfig {...configProps(data, { onUpdate })} stageOutput={stageOutput} />)
  return { onUpdate }
}

/** `Array.isArray` alone would type the elements `any`. */
// ── Tests ─────────────────────────────────────────────────────────────────────

describe("SceneConfig match-cut verdict surface (Phase 1D.1)", () => {
  beforeEach(() => {
    mockAcceptMatchCutBreak.mockReset()
  })

  // ── Test 1: side-by-side thumbnails ─────────────────────────────────────────

  it("renders side-by-side thumbnails for is_match_cut shots", () => {
    renderPanel(makeDataWithMatchCut(), {
      match_cut_verdicts: { shot_01: STRONG_VERDICT },
    })

    const images = screen.getAllByRole("img")
    const shot01Img = images.find((img) => img.getAttribute("src") === "https://example.com/shot01.jpg")
    const shot02Img = images.find((img) => img.getAttribute("src") === "https://example.com/shot02.jpg")

    expect(shot01Img).toBeDefined()
    expect(shot02Img).toBeDefined()
  })

  // ── Test 2: red chip + accept button when match_strength=break ──────────────

  it("shows 'break' chip and Accept break button when match_strength=break", () => {
    renderPanel(makeDataWithMatchCut(), {
      match_cut_verdicts: { shot_01: BREAK_VERDICT },
    })

    // Red chip with 'break' text
    expect(screen.getByText("break")).toBeInTheDocument()
    // Accept break button visible
    expect(screen.getByRole("button", { name: translate("en", "cfgext.sceneAcceptBreak") })).toBeInTheDocument()
    // Suggested adjustments text
    expect(
      screen.getByText(/Consider adjusting framing for continuity/i),
    ).toBeInTheDocument()
  })

  // ── Test 3: calls acceptMatchCutBreak on button click ───────────────────────

  it("calls acceptMatchCutBreak when Accept break button is clicked", async () => {
    mockAcceptMatchCutBreak.mockResolvedValueOnce({ ok: true, pendingRemaining: 0 })

    const { onUpdate } = renderPanel(makeDataWithMatchCut(), {
      match_cut_verdicts: { shot_01: BREAK_VERDICT },
    })

    fireEvent.click(screen.getByRole("button", { name: translate("en", "cfgext.sceneAcceptBreak") }))

    expect(mockAcceptMatchCutBreak).toHaveBeenCalledWith("pipe_01", "entity_01", "shot_01")

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(1)
    })

    const [shot] = listWritten(onUpdate, "shots")
    expect(shot.accepted_match_cut_break).toBe(true)
  })

  // ── Test 4: shows 'Break accepted' pill when accepted_match_cut_break=true ──

  it("shows 'Break accepted' pill when accepted_match_cut_break is true", () => {
    renderPanel(
      makeDataWithMatchCut({ accepted_match_cut_break: true }),
      { match_cut_verdicts: { shot_01: BREAK_VERDICT } },
    )

    expect(screen.getByText(translate("en", "cfgext.sceneBreakAccepted"))).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: rx("cfgext.sceneAcceptBreak") })).not.toBeInTheDocument()
  })

  // ── Bonus test: pending state when stageOutput has no verdict ───────────────

  it("shows pending text when stageOutput is absent", () => {
    renderPanel(makeDataWithMatchCut())

    expect(screen.getByText(translate("en", "cfgext.scenePendingVerdict"))).toBeInTheDocument()
  })
})
