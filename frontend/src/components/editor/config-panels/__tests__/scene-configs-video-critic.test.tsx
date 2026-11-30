import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import type { ComponentProps } from "react"
import { SceneConfig } from "../scene-configs"
import type { SceneNodeFrontendData } from "@/types/nodes"
import type { ShotSpec, VideoCriticShotFields, VideoCriticVerdict } from "@nodaro/shared/pipeline"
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
  Button: ({ children, onClick, disabled, title, ...props }: ComponentProps<typeof ButtonUi.Button>) => (
    <button onClick={onClick} disabled={disabled} title={title} {...props}>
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

type PipelinesApiClient = typeof PipelinesApi.pipelinesApi
const mockSkipShotVideoCriticFailure = vi.fn<PipelinesApiClient["skipShotVideoCriticFailure"]>()
const mockRetryShotVideoGeneration = vi.fn<PipelinesApiClient["retryShotVideoGeneration"]>()
vi.mock("@/lib/pipelines-api", () => ({
  pipelinesApi: {
    acceptMatchCutBreak: vi.fn<PipelinesApiClient["acceptMatchCutBreak"]>(),
    skipShotVideoCriticFailure: (...args: Parameters<PipelinesApiClient["skipShotVideoCriticFailure"]>) =>
      mockSkipShotVideoCriticFailure(...args),
    retryShotVideoGeneration: (...args: Parameters<PipelinesApiClient["retryShotVideoGeneration"]>) =>
      mockRetryShotVideoGeneration(...args),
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

type IssueRecord = VideoCriticVerdict["issues"][number]

const PASSING_FINDING: IssueRecord = {
  severity: "warning",
  category: "visual_artifacts",
  description: "Mild banding in sky gradient",
  suggested_fix: "Lower compression / re-render",
}

const BLOCKING_FINDING: IssueRecord = {
  severity: "blocking",
  category: "motion_glitch",
  description: "Hero's right hand snaps between frames 12 and 13",
  suggested_fix: "Re-generate with steadier motion prompt",
}

/** A shot as the panel reads it: the plan's fields plus the critic's (`ShotWithVideoCritic` in the panel). */
type ShotWithVideoCritic = ShotSpec & VideoCriticShotFields

function makeDataWithShot(shotPatch: Partial<ShotWithVideoCritic> = {}): SceneNodeFrontendData {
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
    shots: [{ ...BASE_SHOT, ...shotPatch }],
    scene_anchor_keyframe: null,
    generated_keyframes: [],
    generated_clips: [],
    composite_video: null,
    last_frame: null,
    scene_audio_track: null,
    pipeline_id: "pipe_01",
    pipeline_entity_id: "entity_01",
    // Video-critic findings only surface on pipeline-managed scenes (the
    // critic is a Stage 7 sub-step). The read-only display gate keyed on
    // `pipeline_owned` is what suppresses the editable manual-mode fields
    // here (which would otherwise inject "Continuity from previous" into
    // the rendered DOM and break the `queryByText(/continuity/i)` assertion).
    pipeline_owned: true,
  }
}

function renderPanel(data: SceneNodeFrontendData) {
  const onUpdate = vi.fn<OnUpdate>()
  render(<SceneConfig {...configProps(data, { onUpdate })} />)
  return { onUpdate }
}

/** `Array.isArray` alone would type the elements `any`. */
// ── Tests ─────────────────────────────────────────────────────────────────────

describe("SceneConfig video-critic findings surface (Phase 1D.2c-b-ii)", () => {
  beforeEach(() => {
    mockSkipShotVideoCriticFailure.mockReset()
    mockRetryShotVideoGeneration.mockReset()
  })

  // ── Test 1: no findings → nothing rendered ─────────────────────────────────

  it("does not render the video-critic block when no findings are present", () => {
    renderPanel(makeDataWithShot())

    expect(screen.queryByTestId("video-critic-shot_01")).not.toBeInTheDocument()
    expect(screen.queryByText(rx("cfgext.sceneVideoCritic"))).not.toBeInTheDocument()
  })

  // ── Test 2: passing critic renders informational ──────────────────────────

  it("renders the block with pass styling when findings exist and video_critic_failed=false", () => {
    renderPanel(
      makeDataWithShot({
        video_critic_findings: [PASSING_FINDING],
        video_critic_failed: false,
        video_critic_score: 8,
        video_critic_identified_action: "Hero walks toward camera in a wide shot",
      }),
    )

    const block = screen.getByTestId("video-critic-shot_01")
    expect(block).toBeInTheDocument()
    expect(screen.getByText(translate("en", "cfgext.sceneVideoCritic"))).toBeInTheDocument()
    expect(screen.getByText(
        translate("en", "cfgext.sceneCriticScore", {
          verdict: translate("en", "cfgext.scenePassVerdict"),
          score: 8,
        }),
      )).toBeInTheDocument()
    // The identified-action text lives inside the video-critic block
    expect(block.textContent ?? "").toMatch(/Hero walks toward camera/i)
    expect(screen.getByText("warning")).toBeInTheDocument()
    expect(screen.getByText("visual_artifacts")).toBeInTheDocument()
    expect(screen.getByText(/Mild banding/i)).toBeInTheDocument()
    expect(screen.getByText(
      translate("en", "cfgext.sceneCriticFix", { fix: "Lower compression / re-render" }),
    )).toBeInTheDocument()

    // No Skip / Regenerate buttons when not failed
    expect(screen.queryByRole("button", { name: rx("pipe.skip") })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: rx("pipe.regenerate") })).not.toBeInTheDocument()
  })

  // ── Test 3: failed critic renders wired Skip + Regenerate buttons (J1) ────

  it("renders Skip and Regenerate buttons (enabled, wired) when video_critic_failed=true", () => {
    renderPanel(
      makeDataWithShot({
        video_critic_findings: [BLOCKING_FINDING],
        video_critic_failed: true,
        video_critic_score: 3,
        video_critic_continuity_score: 4,
        video_critic_retry_count: 1,
        video_critic_last_attempted_url: "https://example.com/last.mp4",
      }),
    )

    expect(screen.getByTestId("video-critic-shot_01")).toBeInTheDocument()
    expect(screen.getByText(
      translate("en", "cfgext.sceneCriticScore", {
        verdict: translate("en", "exec.statusFailed"),
        score: 3,
      }),
    )).toBeInTheDocument()
    expect(screen.getByText(translate("en", "cfgext.sceneContinuityScore", { score: 4 }))).toBeInTheDocument()
    expect(screen.getByText(translate("en", "cfgext.sceneRetriesUsed", { count: 1 }))).toBeInTheDocument()
    expect(screen.getByText("blocking")).toBeInTheDocument()
    expect(screen.getByText("motion_glitch")).toBeInTheDocument()

    // Skip + Regenerate buttons rendered, enabled (pipelineId + sceneEntityId
    // are present in the test data), no placeholder tooltip.
    const skipBtn = screen.getByRole("button", { name: translate("en", "pipe.skip") })
    const regenBtn = screen.getByRole("button", { name: translate("en", "pipe.regenerate") })
    expect(skipBtn).toBeInTheDocument()
    expect(regenBtn).toBeInTheDocument()
    expect(skipBtn).not.toBeDisabled()
    expect(regenBtn).not.toBeDisabled()
  })

  // ── Test 4: multiple findings render in order ─────────────────────────────

  it("renders multiple findings in array order", () => {
    renderPanel(
      makeDataWithShot({
        video_critic_findings: [BLOCKING_FINDING, PASSING_FINDING],
        video_critic_failed: true,
        video_critic_score: 4,
      }),
    )

    const blockingDesc = screen.getByText(/Hero's right hand snaps/i)
    const warningDesc = screen.getByText(/Mild banding/i)
    expect(blockingDesc).toBeInTheDocument()
    expect(warningDesc).toBeInTheDocument()

    // Document order check: blocking appears before warning
    const docHtml = document.body.innerHTML
    expect(docHtml.indexOf("Hero's right hand")).toBeLessThan(
      docHtml.indexOf("Mild banding"),
    )
  })

  // ── Test 5: continuity_score null → no continuity chip ────────────────────

  it("does not render the continuity chip when video_critic_continuity_score is null", () => {
    renderPanel(
      makeDataWithShot({
        video_critic_findings: [],
        video_critic_failed: false,
        video_critic_score: 9,
        video_critic_continuity_score: null,
      }),
    )

    expect(screen.queryByText(/continuity/i)).not.toBeInTheDocument()
  })

  // ── Test 6: Skip button calls skipShotVideoCriticFailure + flips flag ─────

  it("calls skipShotVideoCriticFailure and flips video_critic_failed to false", async () => {
    mockSkipShotVideoCriticFailure.mockResolvedValueOnce({ ok: true })

    const { onUpdate } = renderPanel(
      makeDataWithShot({
        video_critic_findings: [BLOCKING_FINDING],
        video_critic_failed: true,
        video_critic_score: 3,
      }),
    )

    fireEvent.click(screen.getByRole("button", { name: translate("en", "pipe.skip") }))

    expect(mockSkipShotVideoCriticFailure).toHaveBeenCalledWith(
      "pipe_01",
      "entity_01",
      "shot_01",
    )

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(1)
    })

    const [shot] = listWritten(onUpdate, "shots")
    expect(shot.video_critic_failed).toBe(false)
    // Findings preserved (audit trail mirrors the server-side behavior).
    expect(shot.video_critic_findings).toBeDefined()
    expect(shot.video_critic_score).toBe(3)
  })

  // ── Test 7: Regenerate button calls retryShotVideoGeneration + strips fields

  it("calls retryShotVideoGeneration and strips every video_critic_* field", async () => {
    mockRetryShotVideoGeneration.mockResolvedValueOnce({ ok: true })

    const { onUpdate } = renderPanel(
      makeDataWithShot({
        video_critic_findings: [BLOCKING_FINDING],
        video_critic_failed: true,
        video_critic_score: 3,
        video_critic_continuity_score: 5,
        video_critic_retry_count: 2,
        video_critic_last_attempted_url: "https://example.com/last.mp4",
        // Non-critic field that must survive.
        motion_prompt: "steady walk",
      }),
    )

    fireEvent.click(screen.getByRole("button", { name: translate("en", "pipe.regenerate") }))

    expect(mockRetryShotVideoGeneration).toHaveBeenCalledWith(
      "pipe_01",
      "entity_01",
      "shot_01",
    )

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(1)
    })

    const [patchedShot] = listWritten(onUpdate, "shots")
    // All video_critic_* gone.
    for (const key of Object.keys(patchedShot)) {
      expect(key.startsWith("video_critic_")).toBe(false)
    }
    // Non-critic field preserved.
    expect(patchedShot.shot_id).toBe("shot_01")
    expect(patchedShot.motion_prompt).toBe("steady walk")
    expect(patchedShot.action).toBe("Hero walks toward camera")
  })

  // ── Test 8: buttons disabled when pipelineId / sceneEntityId missing ──────

  it("disables Skip / Regenerate buttons when pipelineId is missing", () => {
    // Strip pipeline_id from the test data to simulate a not-yet-wired scene.
    const data = makeDataWithShot({
      video_critic_findings: [BLOCKING_FINDING],
      video_critic_failed: true,
    })
    data.pipeline_id = undefined

    renderPanel(data)

    const skipBtn = screen.getByRole("button", { name: translate("en", "pipe.skip") })
    const regenBtn = screen.getByRole("button", { name: translate("en", "pipe.regenerate") })
    expect(skipBtn).toBeDisabled()
    expect(regenBtn).toBeDisabled()
  })
})
