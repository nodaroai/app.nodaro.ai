import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { NodeDataByType, SceneNodeDataType, SceneNodeFrontendData } from "@/types/nodes"
import { configProps } from "@/test-utils/typed-mocks"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: null }), getCachedUserId: () => null }))
vi.mock("@/ee/hooks/use-model-credits", () => ({ prefetchModelCredits: () => undefined, useModelCredits: () => undefined }))
vi.mock("@/hooks/use-scene-helper", () => ({
  useSceneHelper: () => ({ state: { status: "idle" }, invoke: vi.fn(), reset: vi.fn() }),
}))

import { SceneNodeConfig } from "../scene-node-config"
import { isDirectorSceneData } from "../scene-configs"

/** A legacy scene as the script's scene expansion writes it (SceneNodeDataType), before the scene's defaults existed. */
const LEGACY_SCENE: SceneNodeDataType = {
  label: "Scene 1", sceneName: "Opening at the harbour", sceneNumber: 1, duration: 5, summary: "The ferry arrives at dawn",
  characters: [], dialogue: [], locations: [], objects: [],
  timeOfDay: "morning", weather: "clear", lighting: "natural", aspectRatio: "16:9",
  shotType: "wide", cameraAngle: "eye-level", cameraMovement: "static", depthOfField: "deep", lensType: "normal",
  mood: [], colorPalette: [], visualStyle: "cinematic", narration: "", musicMood: "", soundEffects: [],
  transitionIn: "cut", transitionOut: "cut", directorNotes: "", referenceUrls: [], generatedPrompt: "",
  executionStatus: "idle", generatedResults: [], activeResultIndex: 0, generatedImageUrl: "", fieldMappings: {},
  sourceScriptNodeId: "script_1", sourceSceneIndex: 0, autoSyncWithScript: true, audioAssignments: [],
  videoProvider: "", generatedVideoResults: [], activeVideoResultIndex: 0, generatedVideoUrl: "", videoExecutionStatus: "idle",
}

/** A scene the Scene Director planned, with an empty shot list. */
const DIRECTOR_SCENE: SceneNodeFrontendData = {
  label: "Scene 2", scene_index: 2, description: "A planned scene", emotional_beat: "setup", duration_seconds: 4,
  shot_input_mode: "first_frame", cast_keys: [], location_key: "", object_keys: [], continuity_from_prev: "hard_cut",
  image_model: "gpt-image-2", video_model: "kling", shots: [], scene_anchor_keyframe: null,
  generated_keyframes: [], generated_clips: [], composite_video: null, last_frame: null, scene_audio_track: null,
}

const renderPanel = (data: NodeDataByType["scene"]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SceneNodeConfig {...configProps(data)} nodeId="n1" />
    </QueryClientProvider>,
  )

describe("isDirectorSceneData", () => {
  it("is a scene the Scene Director planned", () => {
    expect(isDirectorSceneData(DIRECTOR_SCENE)).toBe(true)
  })

  it("is a legacy scene laid over the scene's defaults, as Expand Storyboard makes it", () => {
    expect(isDirectorSceneData({ ...DIRECTOR_SCENE, ...LEGACY_SCENE })).toBe(true)
  })

  it("is not a legacy scene saved before those defaults: it carries no shot list", () => {
    expect(isDirectorSceneData(LEGACY_SCENE)).toBe(false)
  })
})

describe("SceneNodeConfig (decided 2026-12-01)", () => {
  it("shows a legacy scene's own content in the legacy scene panel, where it can be edited", () => {
    renderPanel(LEGACY_SCENE)
    expect(screen.getByDisplayValue("Opening at the harbour")).toBeInTheDocument()
    expect(screen.getByDisplayValue("The ferry arrives at dawn")).toBeInTheDocument()
  })

  it("gives a scene with a shot list the Scene Director's panel", () => {
    renderPanel(DIRECTOR_SCENE)
    expect(screen.getByDisplayValue("A planned scene")).toBeInTheDocument()
    expect(screen.queryByDisplayValue("Opening at the harbour")).toBeNull()
  })
})
