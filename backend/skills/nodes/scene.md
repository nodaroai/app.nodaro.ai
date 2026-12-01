---
node_type: scene
generated_at: 2026-12-01T01:09:08.904Z
generated_from: 243217f00c
---

# Scene

<!-- AUTO-GEN:START node-data-shape -->
**Type:** `scene`
**Category:** scene
**Credit cost:** `0` charged on Nodaro Cloud — the price a run is charged is `GET /v1/credits/model-cost?model=<model id>` (MCP: `list_models`); `GET /v1/nodes` gives this node's figure live.
**Inputs (target handles):** `characters`, `location`, `objects`, `prev_last_frame`
**Outputs (source handles):** `video`, `last_frame`, `audio_track`

**Optional data fields:**
- `scene_index?: number`
- `description?: string`
- `emotional_beat?: string`
- `duration_seconds?: number`
- `shot_input_mode?: "text" | "first_frame" | "first_last_frame" | "ref_images" | "multi_shot" | "video_continuation" | "frame_interpolation" | "camera_path"`
- `cast_keys?: string[]`
- `location_key?: string`
- `object_keys?: string[]`
- `continuity_from_prev?: "hard_cut" | "match_last_frame" | "dissolve"`
- `image_model?: string`
- `video_model?: string`
- `shots?: { shot_id: …; camera: …; shot_intensity_kind: …; action: …; dialogue_line: …; duration_seconds: …; motion_prompt: …; start_state: …; end_state: …; continuity_with_previous: …; shot_intent: …; visual_keyframe_prompt: …; has_dialogue: …; end_keyframe_prompt?: …; extends_shot_id?: …; bridge_image_prompt?: …; interpolation_keyframes?: …; interpolation_keyframe_urls?: …; camera_path_directive?: …; keyframe_asset_id?: …; keyframe_url?: …; video_asset_id?: …; video_url?: …; last_frame_asset_id?: …; last_frame_url?: …; audio_asset_id?: …; audio_url?: …; lipsynced_asset_id?: …; lipsynced_url?: …; bridged_frame_url?: …; accepted_match_cut_break?: …; actual_audio_duration_sec?: …; dialogue_no_cut_zone?: …; cut_decision?: …; }[]`
- `scene_anchor_keyframe?: { asset_id: string; url: string; } | null`
- `generated_keyframes?: { asset_id: string; url: string; }[]`
- `generated_clips?: { asset_id: string; url: string; }[]`
- `composite_video?: { asset_id: string; url: string; } | null`
- `last_frame?: { asset_id: string; url: string; } | null`
- `scene_audio_track?: { asset_id: string; url: string; } | null`
- `style_directives?: { visualStyle?: string; colorPalette?: string; lighting?: string; cameraLanguage?: string; avoid?: string; }`
- `composite_video_asset_id?: string`
- `composite_video_url?: string`
- `label?: string`
- `pipeline_id?: string`
- `pipeline_entity_id?: string`
- `pipeline_owned?: boolean`
- `pipeline_state?: PipelineState`
- `is_stale?: boolean`
- `view_mode?: "default" | "storyboard" | "video" | "scripting"`
- `sceneName?: string`
- `sceneNumber?: number`
- `duration?: number`
- `summary?: string`
- `characters?: SceneCharacterEntry[]`
- `dialogue?: SceneDialogueEntry[]`
- `locations?: SceneLocationEntry[]`
- `timeOfDay?: "dawn" | "morning" | "noon" | "afternoon" | "sunset" | "evening" | "night"`
- `weather?: "clear" | "cloudy" | "rainy" | "stormy" | "foggy" | "snowy"`
- `lighting?: "natural" | "artificial" | "dramatic" | "soft" | "harsh" | "backlit"`
- `objects?: SceneObjectEntry[]`
- `aspectRatio?: "16:9" | "9:16" | "1:1" | "4:3" | "21:9" | "4:5"`
- `shotType?: "extreme-wide" | "wide" | "medium-wide" | "medium" | "medium-close" | "close-up" | "extreme-close-up"`
- `cameraAngle?: "eye-level" | "low-angle" | "high-angle" | "birds-eye" | "worms-eye" | "dutch"`
- `cameraMovement?: "static" | "pan" | "tilt" | "dolly" | "tracking" | "crane" | "handheld" | "zoom"`
- `depthOfField?: "deep" | "medium" | "shallow"`
- `lensType?: "wide" | "normal" | "telephoto"`
- `mood?: string[]`
- `colorPalette?: string[]`
- `visualStyle?: "realistic" | "cinematic" | "anime" | "cartoon" | "noir" | "vintage" | "fantasy" | "sci-fi"`
- `narration?: string`
- `musicMood?: string`
- `soundEffects?: string[]`
- `transitionIn?: "cut" | "fade" | "dissolve" | "wipe"`
- `transitionOut?: "cut" | "fade" | "dissolve" | "wipe"`
- `directorNotes?: string`
- `referenceUrls?: string[]`
- `generatedPrompt?: string`
- `executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"`
- `currentJobProgress?: number`
- `errorMessage?: string`
- `generatedResults?: GeneratedResult[]`
- `activeResultIndex?: number`
- `generatedImageUrl?: string`
- `fieldMappings?: FieldMappings`
- `sourceScriptNodeId?: string`
- `sourceSceneIndex?: number`
- `autoSyncWithScript?: boolean`
- `audioAssignments?: AudioAssignment[]`
- `videoProvider?: string`
- `generatedVideoResults?: GeneratedResult[]`
- `activeVideoResultIndex?: number`
- `generatedVideoUrl?: string`
- `videoExecutionStatus?: "idle" | "running" | "completed" | "failed"`

**Default data:**
```json
{}
```
<!-- AUTO-GEN:END node-data-shape -->

## When to use

(Add prose here. Auto-gen will preserve it across regenerations.)

<!-- AUTO-GEN:START mcp-call -->
<!-- AUTO-GEN:END mcp-call -->

## Common gotchas

(Add prose here.)

<!-- AUTO-GEN:START examples -->
## Worked example

```json
{
  "id": "scene-1",
  "type": "scene",
  "position": {
    "x": 0,
    "y": 0
  },
  "data": {}
}
```
<!-- AUTO-GEN:END examples -->
