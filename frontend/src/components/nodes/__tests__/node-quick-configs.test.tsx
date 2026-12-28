import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as SelectUi from "@/components/ui/select"
import type * as PopoverUi from "@/components/ui/popover"
import type { WorkflowState } from "@/hooks/use-workflow-store"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

const updateNodeData = vi.fn<WorkflowState["updateNodeData"]>()
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    // A getter: the factory runs before this file's own declarations.
    get updateNodeData() {
      return updateNodeData
    },
  }),
}))

// Stub the Radix Select to plain elements so we can assert render-vs-hide and
// the self-correcting effect without portals/pointer plumbing.
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value }: ComponentProps<typeof SelectUi.Select>) => (
    <div data-testid="select" data-value={value ?? ""}>{children}</div>
  ),
  SelectTrigger: ({ children }: ComponentProps<typeof SelectUi.SelectTrigger>) => <div data-testid="select-trigger">{children}</div>,
  SelectContent: ({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <div>{children}</div>,
  SelectItem: ({ children, value }: ComponentProps<typeof SelectUi.SelectItem>) => <div data-testid={`item-${value}`}>{children}</div>,
  SelectValue: ({ children }: ComponentProps<typeof SelectUi.SelectValue>) => <span>{children}</span>,
}))

// Stub the popover the same way (the custom-range editor lives in it) — the
// mock renders content unconditionally; Radix's real open-gating is not under
// test here, the slider/input wiring is.
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: ComponentProps<typeof PopoverUi.Popover>) => <div data-testid="popover">{children}</div>,
  PopoverAnchor: ({ children }: ComponentProps<typeof PopoverUi.PopoverAnchor>) => <>{children}</>,
  PopoverContent: ({ children }: ComponentProps<typeof PopoverUi.PopoverContent>) => <div data-testid="popover-content">{children}</div>,
}))

import { QuickConfigSelect, getQuickConfigs, quickConfigSnapPatch, type NodeQuickConfigControl, type QuickConfigContext, type QuickConfigControl } from "../node-quick-configs"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { VIDEO_GEN_MODELS, VIDEO_V2V_MODELS } from "@/components/editor/config-panels/model-options"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import { videoEditRunSize } from "@nodaro/render-rules"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { VIDEO_DEPTH_COLORMAPS, VIDEO_DEPTH_MODEL_SIZES, VIDEO_DEPTH_PROVIDERS, VIDEO_DEPTH_RESOLUTIONS } from "@nodaro/shared/media"

/** A control's fixed option list; options that depend on the data fail the test. */
const fixedOptions = (c: QuickConfigControl) => {
  if (typeof c.options === "function") throw new Error(`${c.field}: options depend on the data`)
  return c.options
}
/** A control's options as a function of the data; a fixed list fails the test. */
const optionsByData = (c: QuickConfigControl) => {
  if (typeof c.options !== "function") throw new Error(`${c.field}: options are a fixed list`)
  return c.options
}

// A provider-aware control mirroring video-to-video's resolution: runway-aleph
// has no resolution lever (returns []), every other provider gets 720p/1080p.
const control: NodeQuickConfigControl = {
  nodeType: "test-node",
  field: "v2vResolution",
  ariaLabel: "Resolution",
  options: (data) =>
    data.provider === "runway-aleph"
      ? []
      : [
          { value: "720p", label: "720p" },
          { value: "1080p", label: "1080p" },
        ],
}

beforeEach(() => updateNodeData.mockClear())

// ===========================================================================
// ai-avatar quick-config registration
// ===========================================================================
describe("ai-avatar NODE_QUICK_CONFIGS registration", () => {
  it("registers 4 controls: avatarSource, engine, resolution, speechMode", () => {
    const controls = getQuickConfigs("ai-avatar")
    expect(controls).toHaveLength(4)
    expect(controls.map((c) => c.field)).toEqual([
      "avatarSource",
      "engine",
      "resolution",
      "speechMode",
    ])
  })

  it("source control has 'Catalog avatar' and 'From image' labels (always visible)", () => {
    const [sourceControl] = getQuickConfigs("ai-avatar")
    const opts = typeof sourceControl.options === "function"
      ? sourceControl.options({})
      : sourceControl.options
    expect(opts.map((o) => o.value)).toEqual(["avatar", "image"])
    expect(opts.map((o) => o.label)).toContain("Catalog avatar")
    expect(opts.map((o) => o.label)).toContain("From image")
  })

  it("engine control has 'HeyGen Avatar V' and 'HeyGen Avatar IV' labels", () => {
    const [, engineControl] = getQuickConfigs("ai-avatar")
    const opts = typeof engineControl.options === "function"
      ? engineControl.options({})
      : engineControl.options
    expect(opts.map((o) => o.label)).toContain("HeyGen Avatar V")
    expect(opts.map((o) => o.label)).toContain("HeyGen Avatar IV")
  })

  it("engine control keeps underlying values as 'avatar-v' and 'avatar-iv'", () => {
    const [, engineControl] = getQuickConfigs("ai-avatar")
    const opts = typeof engineControl.options === "function"
      ? engineControl.options({})
      : engineControl.options
    expect(opts.map((o) => o.value)).toContain("avatar-v")
    expect(opts.map((o) => o.value)).toContain("avatar-iv")
  })

  it("resolution control returns options for avatar-v engine", () => {
    const [, , resControl] = getQuickConfigs("ai-avatar")
    const opts = typeof resControl.options === "function"
      ? resControl.options({ engine: "avatar-v" })
      : resControl.options
    expect(opts.length).toBeGreaterThan(0)
    expect(opts.map((o) => o.value)).toContain("1080p")
  })

  it("resolution control returns options for avatar-iv engine (same set today)", () => {
    const [, , resControl] = getQuickConfigs("ai-avatar")
    const opts = typeof resControl.options === "function"
      ? resControl.options({ engine: "avatar-iv" })
      : resControl.options
    expect(opts.length).toBeGreaterThan(0)
    expect(opts.map((o) => o.value)).toContain("720p")
  })

  it("speechMode control has 'Text (TTS)' and 'Wired Audio' labels", () => {
    const [, , , modeControl] = getQuickConfigs("ai-avatar")
    const opts = typeof modeControl.options === "function"
      ? modeControl.options({})
      : modeControl.options
    expect(opts.map((o) => o.label)).toContain("Text (TTS)")
    expect(opts.map((o) => o.label)).toContain("Wired Audio")
  })

  it("engine control returns [] in image-source mode (no IV/V lever there)", () => {
    const [, engineControl] = getQuickConfigs("ai-avatar")
    const opts = typeof engineControl.options === "function"
      ? engineControl.options({ avatarSource: "image" })
      : engineControl.options
    expect(opts).toHaveLength(0)
  })

  it("engine control still returns options in avatar-source mode", () => {
    const [, engineControl] = getQuickConfigs("ai-avatar")
    const opts = typeof engineControl.options === "function"
      ? engineControl.options({ avatarSource: "avatar" })
      : engineControl.options
    expect(opts.length).toBeGreaterThan(0)
  })

  it("engine control is preserveOnHide (image mode keeps the stored engine value)", () => {
    const [, engineControl] = getQuickConfigs("ai-avatar")
    expect(engineControl.preserveOnHide).toBe(true)
  })
})

// ===========================================================================
// cinematic-avatar quick-config registration
// ===========================================================================
describe("cinematic-avatar NODE_QUICK_CONFIGS registration", () => {
  const resolve = (c: NodeQuickConfigControl, data: Record<string, unknown> = {}) =>
    typeof c.options === "function" ? c.options(data) : c.options

  it("registers 3 controls: resolution, aspectRatio, duration", () => {
    const controls = getQuickConfigs("cinematic-avatar")
    expect(controls).toHaveLength(3)
    expect(controls.map((c) => c.field)).toEqual([
      "resolution",
      "aspectRatio",
      "duration",
    ])
  })

  it("resolution control offers 720p and 1080p", () => {
    const [resControl] = getQuickConfigs("cinematic-avatar")
    const opts = resolve(resControl)
    expect(opts.map((o) => o.value)).toEqual(["720p", "1080p"])
  })

  it("aspectRatio control offers 16:9, 9:16 and 1:1", () => {
    const [, aspectControl] = getQuickConfigs("cinematic-avatar")
    const opts = resolve(aspectControl)
    expect(opts.map((o) => o.value)).toEqual(["16:9", "9:16", "1:1"])
  })

  it("duration control is numeric and spans 4s..15s", () => {
    const [, , durationControl] = getQuickConfigs("cinematic-avatar")
    expect(durationControl.numeric).toBe(true)
    const opts = resolve(durationControl, { autoDuration: false })
    expect(opts.map((o) => o.value)).toEqual([
      "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15",
    ])
  })

  it("duration control returns [] (hidden) when autoDuration is on", () => {
    const [, , durationControl] = getQuickConfigs("cinematic-avatar")
    expect(resolve(durationControl, { autoDuration: true })).toHaveLength(0)
  })

  it("duration control is preserveOnHide (auto-duration keeps the stored value)", () => {
    const [, , durationControl] = getQuickConfigs("cinematic-avatar")
    expect(durationControl.preserveOnHide).toBe(true)
  })
})

// ===========================================================================
// assemble-narrated-video quick-config registration — no provider lever (pure
// ffmpeg fit logic), so all three option lists are static. Every option value
// must stay within the route's Zod bounds (voiceVolume/clipAudioVolume 0-200,
// maxSlowdown 1-2 — backend/src/routes/assemble-narrated-video.ts) or the
// route rejects a value the strip let the user pick.
// ===========================================================================
describe("assemble-narrated-video NODE_QUICK_CONFIGS registration", () => {
  const resolve = (c: NodeQuickConfigControl, data: Record<string, unknown> = {}) =>
    typeof c.options === "function" ? c.options(data) : c.options

  it("registers exactly 3 controls: voiceVolume, clipAudioVolume, maxSlowdown", () => {
    const controls = getQuickConfigs("assemble-narrated-video")
    expect(controls).toHaveLength(3)
    expect(controls.map((c) => c.field)).toEqual([
      "voiceVolume",
      "clipAudioVolume",
      "maxSlowdown",
    ])
  })

  it("all three controls are numeric (write number, not string, to node data)", () => {
    for (const control of getQuickConfigs("assemble-narrated-video")) {
      expect(control.numeric, `${control.field} should be numeric`).toBe(true)
    }
  })

  it("every voiceVolume/clipAudioVolume option value is within the route's 0-200 bound", () => {
    const [voiceControl, clipControl] = getQuickConfigs("assemble-narrated-video")
    for (const control of [voiceControl, clipControl]) {
      for (const opt of resolve(control)) {
        const n = Number(opt.value)
        expect(n, `${control.field} option ${opt.value} in range`).toBeGreaterThanOrEqual(0)
        expect(n, `${control.field} option ${opt.value} in range`).toBeLessThanOrEqual(200)
      }
    }
  })

  it("every maxSlowdown option value is within the route's 1-2 bound", () => {
    const [, , maxSlowdownControl] = getQuickConfigs("assemble-narrated-video")
    for (const opt of resolve(maxSlowdownControl)) {
      const n = Number(opt.value)
      expect(n, `maxSlowdown option ${opt.value} in range`).toBeGreaterThanOrEqual(1)
      expect(n, `maxSlowdown option ${opt.value} in range`).toBeLessThanOrEqual(2)
    }
  })

  it("each control's option set includes the node's default value (defaultData in nodes.ts)", () => {
    const [voiceControl, clipControl, maxSlowdownControl] = getQuickConfigs("assemble-narrated-video")
    expect(resolve(voiceControl).map((o) => o.value)).toContain("100")
    expect(resolve(clipControl).map((o) => o.value)).toContain("40")
    expect(resolve(maxSlowdownControl).map((o) => o.value)).toContain("1.5")
  })
})

// ===========================================================================
// generate-3d-scene quick-config registration — length + aspect on the strip,
// like generate-image / generate-video. Asserted against the SHARED sources
// (COMPOSITION_RATIOS = the panel's list = the route's Zod enum; SCENE3D_LIMITS
// = the route's duration bounds) so the strip can't offer a value the
// `/v1/3d-scene/generate` route rejects.
// ===========================================================================
import { SCENE3D_LIMITS } from "@nodaro/shared/scene3d"
import { COMPOSITION_RATIOS } from "@/components/editor/config-panels/model-options"
import { NODE_DEFINITIONS } from "@/types/nodes"

describe("generate-3d-scene NODE_QUICK_CONFIGS registration", () => {
  const resolve = (c: NodeQuickConfigControl, data: Record<string, unknown> = {}) =>
    typeof c.options === "function" ? c.options(data) : c.options
  const defaults = NODE_DEFINITIONS.find((d) => d.type === "generate-3d-scene")!.defaultData as Record<string, unknown>

  it("registers 4 controls: llmModel, reasoningEffort, aspectRatio, durationSeconds", () => {
    expect(getQuickConfigs("generate-3d-scene").map((c) => c.field)).toEqual([
      "llmModel",
      "reasoningEffort",
      "aspectRatio",
      "durationSeconds",
    ])
  })

  it("aspect control offers exactly the panel's COMPOSITION_RATIOS (the route's enum)", () => {
    const aspect = getQuickConfigs("generate-3d-scene").find((c) => c.field === "aspectRatio")!
    expect(resolve(aspect).map((o) => o.value)).toEqual(COMPOSITION_RATIOS.map((r) => r.value))
  })

  it("duration control is numeric, writes durationSeconds, and custom-ranges over SCENE3D_LIMITS", () => {
    const duration = getQuickConfigs("generate-3d-scene").find((c) => c.field === "durationSeconds")!
    expect(duration.numeric).toBe(true)
    expect(duration.customRange?.min).toBe(SCENE3D_LIMITS.minDurationSeconds)
    expect(duration.customRange?.max).toBe(SCENE3D_LIMITS.maxDurationSeconds)
    for (const opt of resolve(duration)) {
      const n = Number(opt.value)
      expect(n, `duration preset ${opt.value} in range`).toBeGreaterThanOrEqual(SCENE3D_LIMITS.minDurationSeconds)
      expect(n, `duration preset ${opt.value} in range`).toBeLessThanOrEqual(SCENE3D_LIMITS.maxDurationSeconds)
    }
  })

  it("each control's option set includes the node's default value (defaultData in nodes.ts)", () => {
    const aspect = getQuickConfigs("generate-3d-scene").find((c) => c.field === "aspectRatio")!
    const duration = getQuickConfigs("generate-3d-scene").find((c) => c.field === "durationSeconds")!
    expect(resolve(aspect).map((o) => o.value)).toContain(defaults.aspectRatio)
    expect(resolve(duration).map((o) => o.value)).toContain(String(defaults.durationSeconds))
  })
})

// ===========================================================================
// video-analysis quick-config registration — the two "how should this run"
// levers surfaced on the bottom strip (Analysis quality tier + best-of-N Result
// selection). Both are static enums with no provider dependence. Asserted
// against the SHARED constants (not hardcoded copies) so the strip can't drift
// from the config panel's <Select>s, which read the same lists.
// ===========================================================================
import { VIDEO_ANALYSIS_TIER_ORDER, DEFAULT_VIDEO_ANALYSIS_TIER, LLM_FEATURE_DEFAULTS } from "@nodaro/shared/llm-models"

describe("video-analysis NODE_QUICK_CONFIGS registration", () => {
  const resolve = (c: NodeQuickConfigControl, data: Record<string, unknown> = {}) =>
    typeof c.options === "function" ? c.options(data) : c.options

  it("only exposes the public mode", () => {
    const controls = getQuickConfigs("video-analysis")
    expect(controls.map((c) => c.field)).toEqual(["llmModel"])
  })

  it("Analysis quality offers the shared tier list and declares the shared default", () => {
    const [tierControl] = getQuickConfigs("video-analysis")
    // defaultValue drives the unset-field label, so an untouched node shows the
    // tier it actually runs at without the strip writing on mount.
    expect(tierControl.defaultValue).toBe(DEFAULT_VIDEO_ANALYSIS_TIER)
    expect(resolve(tierControl).map((o) => o.value)).toEqual([...VIDEO_ANALYSIS_TIER_ORDER])
  })

  it("Analysis quality writes the TIER string (the field the panel writes), not a raw model id", () => {
    const [tierControl] = getQuickConfigs("video-analysis")
    expect(tierControl.field).toBe("llmModel")
    for (const opt of resolve(tierControl)) {
      expect(VIDEO_ANALYSIS_TIER_ORDER as readonly string[], `${opt.value} is a tier`).toContain(opt.value)
    }
  })

  it("exposes Lite and Smart without comparison controls", () => {
    expect(resolve(getQuickConfigs("video-analysis")[0]).map(o => o.value)).toEqual(["smart", "lite"])
    for (const c of getQuickConfigs("video-analysis")) {
      expect(resolve(c, {}), `${c.field} with empty data`).toEqual(resolve(c, { provider: "anything" }))
      expect(resolve(c).length, `${c.field} always has options`).toBeGreaterThan(0)
    }
  })
})

describe("QuickConfigSelect provider-aware fail-safe", () => {
  it("hides the control AND clears a stale value when the provider has no lever", () => {
    const { queryByTestId } = render(
      <QuickConfigSelect nodeId="n1" control={control} value="1080p" data={{ provider: "runway-aleph" }} />,
    )
    expect(queryByTestId("select")).toBeNull()
    expect(updateNodeData).toHaveBeenCalledWith("n1", { v2vResolution: undefined })
  })

  it("preserveOnHide hides the control WITHOUT clearing the stored value", () => {
    const preserveControl: NodeQuickConfigControl = {
      nodeType: "test-node",
      field: "engine",
      ariaLabel: "Engine",
      preserveOnHide: true,
      options: (data) =>
        data.avatarSource === "image"
          ? []
          : [
              { value: "avatar-iv", label: "HeyGen Avatar IV" },
              { value: "avatar-v", label: "HeyGen Avatar V" },
            ],
    }
    const { queryByTestId } = render(
      <QuickConfigSelect
        nodeId="n1"
        control={preserveControl}
        value="avatar-iv"
        data={{ avatarSource: "image" }}
      />,
    )
    // Control is hidden in image mode...
    expect(queryByTestId("select")).toBeNull()
    // ...but the stored engine value is NOT cleared (preserveOnHide).
    expect(updateNodeData).not.toHaveBeenCalled()
  })

  it("snaps an out-of-range value to the first valid option for the current provider", () => {
    render(<QuickConfigSelect nodeId="n1" control={control} value="4k" data={{ provider: "wan" }} />)
    expect(updateNodeData).toHaveBeenCalledWith("n1", { v2vResolution: "720p" })
  })

  it("leaves a valid value untouched and renders the dropdown", () => {
    const { getByTestId } = render(
      <QuickConfigSelect nodeId="n1" control={control} value="1080p" data={{ provider: "wan" }} />,
    )
    expect(getByTestId("select")).toBeInTheDocument()
    expect(updateNodeData).not.toHaveBeenCalled()
  })

  it("does not write when the field is unset (no surprise default)", () => {
    render(<QuickConfigSelect nodeId="n1" control={control} value="" data={{ provider: "wan" }} />)
    expect(updateNodeData).not.toHaveBeenCalled()
  })

  it("supports plain static option arrays (no provider awareness)", () => {
    const staticControl: NodeQuickConfigControl = {
      nodeType: "test-node",
      field: "provider",
      ariaLabel: "Model",
      options: [{ value: "minimax", label: "MiniMax" }],
    }
    const { getByTestId } = render(
      <QuickConfigSelect nodeId="n1" control={staticControl} value="minimax" data={{}} />,
    )
    expect(getByTestId("select")).toBeInTheDocument()
    expect(updateNodeData).not.toHaveBeenCalled()
  })
})

// ===========================================================================
// coerceQuickConfigValue — single-sourced boolean + sentinel-undefined coercion
// (QuickConfigControl is already imported at the top of this file.)
// ===========================================================================
import { coerceQuickConfigValue } from "../node-quick-configs"

const base: QuickConfigControl = { field: "x", ariaLabel: "X", options: [] }
describe("coerceQuickConfigValue", () => {
  it("sentinelUndefined match → undefined", () => {
    expect(coerceQuickConfigValue({ ...base, sentinelUndefined: "auto" }, "auto")).toBeUndefined()
  })
  it("sentinel non-match passes through", () => {
    expect(coerceQuickConfigValue({ ...base, sentinelUndefined: "auto" }, "male")).toBe("male")
  })
  it("boolean coercion", () => {
    expect(coerceQuickConfigValue({ ...base, boolean: true }, "true")).toBe(true)
    expect(coerceQuickConfigValue({ ...base, boolean: true }, "false")).toBe(false)
  })
  it("numeric coercion", () => {
    expect(coerceQuickConfigValue({ ...base, numeric: true }, "5")).toBe(5)
  })
  it("plain passthrough", () => {
    expect(coerceQuickConfigValue(base, "V5")).toBe("V5")
  })
})

import { SUNO_MODELS as SUNO_MODELS_SHARED } from "@nodaro/shared/models"
import { NODE_QUICK_CONFIGS, readQuickConfigValue } from "../node-quick-configs"

describe("suno-generate quick configs", () => {
  const controls = getQuickConfigs("suno-generate")
  it("is Model, Instrumental, Vocal", () => {
    expect(controls.map((c) => c.field)).toEqual(["model", "instrumental", "vocalGender"])
  })
  it("Instrumental is a boolean 2-option dropdown", () => {
    const instr = controls.find((c) => c.field === "instrumental")!
    expect(instr.boolean).toBe(true)
    expect(fixedOptions(instr).map((o) => o.value)).toEqual(["false", "true"])
  })
  it("Vocal: sentinel auto, preserveOnHide, hidden when instrumental, Auto-first", () => {
    const vocal = controls.find((c) => c.field === "vocalGender")!
    expect(vocal.sentinelUndefined).toBe("auto")
    expect(vocal.preserveOnHide).toBe(true)
    const optsFn = optionsByData(vocal)
    expect(optsFn({ instrumental: true })).toEqual([])
    expect(optsFn({ instrumental: false }).map((o) => o.value)).toEqual(["auto", "male", "female"])
  })
  it("other suno-* nodes keep just the model control", () => {
    expect(getQuickConfigs("suno-cover").map((c) => c.field)).toEqual(["model"])
  })

  // The strip offers every Suno version, in the shared order (V6 first). Static
  // on purpose — no per-node filtering, so the generic fail-safe snap can never
  // rewrite a saved node's version.
  it("Model: offers the shared Suno versions, V6.1 first", () => {
    const model = controls.find((c) => c.field === "model")!
    const opts = fixedOptions(model)
    expect(opts[0]?.value).toBe("V6_1")
    expect(opts.map((o) => o.value)).toEqual([...SUNO_MODELS_SHARED])
  })
})

// ===========================================================================
// LLM-backed quick configs — reasoningEffortControl registration + options
// ===========================================================================
describe("LLM-backed quick configs — reasoningEffortControl", () => {
  it("generate-script/qa-check/image-to-text/image-critic/motion-graphics/3d-title register [llmModel, reasoningEffort]", () => {
    for (const type of ["generate-script", "qa-check", "image-to-text", "image-critic", "motion-graphics", "3d-title"]) {
      expect(NODE_QUICK_CONFIGS()[type].map((c) => c.field), type).toEqual(["llmModel", "reasoningEffort"])
    }
  })

  it("describe-to-picker registers [llmModel, reasoningEffort] via the vision-model control", () => {
    expect(getQuickConfigs("describe-to-picker").map((c) => c.field)).toEqual(["llmModel", "reasoningEffort"])
  })

  it("forced-alignment has NO quick-config entry (fixed-price node — ForcedAlignmentData has no llmModel/reasoningEffort field)", () => {
    expect(NODE_QUICK_CONFIGS()["forced-alignment"]).toBeUndefined()
  })

  it("returns [] for a model with no declared reasoning levels (control self-hides)", () => {
    const effortControl = getQuickConfigs("generate-script").find((c) => c.field === "reasoningEffort")!
    const opts = typeof effortControl.options === "function" ? effortControl.options({ llmModel: "gpt-5.2" }) : effortControl.options
    expect(opts).toEqual([])
  })

  it("returns [] when no llmModel is set on the node yet", () => {
    const effortControl = getQuickConfigs("qa-check").find((c) => c.field === "reasoningEffort")!
    const opts = typeof effortControl.options === "function" ? effortControl.options({}) : effortControl.options
    expect(opts).toEqual([])
  })

  it("returns Auto + the model's declared reasoning levels with friendly labels", () => {
    const effortControl = getQuickConfigs("generate-script").find((c) => c.field === "reasoningEffort")!
    const opts = typeof effortControl.options === "function" ? effortControl.options({ llmModel: "gpt-5.6-terra" }) : effortControl.options
    expect(opts.map((o) => o.value)).toEqual(["auto", "none", "low", "medium", "high", "xhigh", "max"])
    // Auto is the sentinel (unset ⇒ vendor default); levels use the shared friendly labels
    expect(effortControl.sentinelUndefined).toBe("auto")
    expect(opts[0]).toEqual({ value: "auto", label: "Auto" })
    // No price answer yet: the bare level, true in either pricing mode.
    expect(opts.find((o) => o.value === "max")?.label).toBe("Max")
  })

  it("the effort labels say what a level costs in the pricing mode the server's LAST answer showed — a rollback mid-session included", async () => {
    const { notePricingAnswer, forgetLlmPricingMode } = await import("@/hooks/use-llm-pricing-mode")
    const effortControl = getQuickConfigs("generate-script").find((c) => c.field === "reasoningEffort")!
    const optsOf = () => (typeof effortControl.options === "function" ? effortControl.options({ llmModel: "gpt-5.6-terra" }) : effortControl.options)
    try {
      notePricingAnswer({ estimates: ["llm-chat:gpt-5.6-terra"] })
      expect(optsOf().find((o) => o.value === "max")?.label).toBe("Max (the most reasoning tokens, charged per token)")
      expect(optsOf().find((o) => o.value === "xhigh")?.label).toBe("Very high (more reasoning tokens, charged per token)")
      // The rollback: the next answer reports a metered key `missing` — the tier wording.
      notePricingAnswer({ missing: ["generate-script:claude-opus-5.5"] })
      expect(optsOf().find((o) => o.value === "max")?.label).toBe("Max (may bill one tier up)")
      // An answer about other ids only (a tier row, an image composite) says nothing about the mode.
      notePricingAnswer({ missing: ["llm-chat:premium", "gpt-image:high"] })
      expect(optsOf().find((o) => o.value === "max")?.label).toBe("Max (may bill one tier up)")
      // Metered again: per-token wording, never the tier's.
      notePricingAnswer({ estimates: ["llm-chat:gpt-5.6-terra"], missing: ["speech:100c"] })
      expect(optsOf().find((o) => o.value === "max")?.label).toBe("Max (the most reasoning tokens, charged per token)")
    } finally {
      forgetLlmPricingMode()
    }
  })

  it("a strip already on screen re-words its effort levels when an answer changes the pricing mode (no remount)", async () => {
    const { notePricingAnswer, forgetLlmPricingMode } = await import("@/hooks/use-llm-pricing-mode")
    const { act } = await import("@testing-library/react")
    const effortControl = getQuickConfigs("generate-script").find((c) => c.field === "reasoningEffort")!
    const { getByTestId } = render(<QuickConfigSelect nodeId="n1" control={effortControl} value="max" data={{ llmModel: "gpt-5.6-terra", reasoningEffort: "max" }} />)
    try {
      expect(getByTestId("item-max").textContent).toBe("Max")
      act(() => notePricingAnswer({ estimates: ["llm-chat:gpt-5.6-terra"] }))
      expect(getByTestId("item-max").textContent).toBe("Max (the most reasoning tokens, charged per token)")
      act(() => notePricingAnswer({ missing: ["llm-chat:gpt-5.6-terra"] }))
      expect(getByTestId("item-max").textContent).toBe("Max (may bill one tier up)")
    } finally {
      act(() => forgetLlmPricingMode())
    }
  })

  it("the other LLM nodes keep their effort control as it was: an unset effort reads unset, whatever the model", () => {
    const effortControl = getQuickConfigs("qa-check").find((c) => c.field === "reasoningEffort")!
    expect(readQuickConfigValue(effortControl, {})).toBe("")
    expect(readQuickConfigValue(effortControl, { llmModel: "gpt-5.6-terra" })).toBe("")
  })
})

// Decided 2026-10-20: describe-to-picker defaults to Gemini 3.8 Flash at Auto;
// Opus 5.5 keeps its 2026-10-09 recipe, effort high, when chosen. The node
// stores neither the default model nor the recipe effort — both come from the
// shared defaults, so a later default move reaches every saved node — so the
// strip must SHOW them: an untouched node runs Gemini 3.8 Flash at Auto, not
// "the first model, no effort lever".
describe("describe-to-picker quick configs — the strip shows the default the run uses", () => {
  const [modelControl, effortControl] = getQuickConfigs("describe-to-picker")
  const optionsOf = (control: NodeQuickConfigControl, data: Record<string, unknown>) =>
    typeof control.options === "function" ? control.options(data) : control.options

  it("an untouched node shows the default model, which the strip offers", () => {
    expect(modelControl.defaultValue).toBe(LLM_FEATURE_DEFAULTS["describe-to-picker"])
    expect(optionsOf(modelControl, {}).map((o) => o.value)).toContain(modelControl.defaultValue)
  })

  // Metered LLM pricing (2026-10-20): each read is charged what it really
  // costs, so Claude Fable 5 — withheld earlier the same day by the cost
  // audit — is offered again, and a node naming it keeps it.
  it("offers Claude Fable 5 again, and keeps a node that names it", () => {
    expect(optionsOf(modelControl, {}).map((o) => o.value)).toContain("claude-fable-5")
    render(<QuickConfigSelect nodeId="n1" control={modelControl} value="claude-fable-5" data={{ llmModel: "claude-fable-5" }} />)
    // An offered value is never snapped: the fail-safe writes nothing.
    expect(updateNodeData).not.toHaveBeenCalled()
  })

  it("choosing the default model from the strip leaves the field unset; choosing another stores it", () => {
    expect(modelControl.write?.(LLM_FEATURE_DEFAULTS["describe-to-picker"])).toEqual({ llmModel: undefined })
    expect(modelControl.write?.("claude-opus-5.5")).toEqual({ llmModel: "claude-opus-5.5" })
  })

  // Decided 2026-10-09: no Auto on the recipe model. An omitted effort runs at
  // High there, so Auto would be a second name for the recipe.
  it("Opus 5.5 offers its effort levels, without Auto, and reads High", () => {
    expect(optionsOf(effortControl, { llmModel: "claude-opus-5.5" }).map((o) => o.value)).toEqual(["low", "medium", "high", "xhigh", "max"])
    expect(readQuickConfigValue(effortControl, { llmModel: "claude-opus-5.5" })).toBe("high")
  })

  it("a stale stored effort on the recipe model snaps to the recipe, High — not to the lowest level", () => {
    // "none" is no Opus 5.5 level (a leftover from a model that offers it).
    expect(effortControl.snap?.("none", { llmModel: "claude-opus-5.5" })).toBe("high")
    render(<QuickConfigSelect nodeId="n1" control={effortControl} value="none" data={{ llmModel: "claude-opus-5.5", reasoningEffort: "none" }} />)
    expect(updateNodeData).toHaveBeenCalledWith("n1", { reasoningEffort: "high" })
  })

  it("a chosen effort reads as chosen, so the user can lower it", () => {
    expect(readQuickConfigValue(effortControl, { llmModel: "claude-opus-5.5", reasoningEffort: "low" })).toBe("low")
  })

  it("an untouched node, or another model, with no effort reads unset (Auto): the recipe effort never follows a model switch", () => {
    expect(optionsOf(effortControl, {}).map((o) => o.value)).toEqual(["auto", "low", "high"])
    expect(readQuickConfigValue(effortControl, {})).toBe("")
    expect(optionsOf(effortControl, { llmModel: "gemini-3.8-flash" }).map((o) => o.value)).toEqual(["auto", "low", "high"])
    expect(readQuickConfigValue(effortControl, { llmModel: "gemini-3.8-flash" })).toBe("")
    expect(readQuickConfigValue(effortControl, { llmModel: "claude-opus-5" })).toBe("")
  })

  it("rendered on an untouched node, the model reads Gemini 3.8 Flash and the effort Auto, and nothing is written", () => {
    const model = render(<QuickConfigSelect nodeId="n1" control={modelControl} value={readQuickConfigValue(modelControl, {})} data={{}} />)
    expect(model.getByTestId("select-trigger").textContent).toContain("Gemini 3.8 Flash")
    model.unmount()
    const effort = render(<QuickConfigSelect nodeId="n1" control={effortControl} value={readQuickConfigValue(effortControl, {})} data={{}} />)
    expect(effort.getByTestId("select-trigger").textContent).toContain("Auto")
    expect(updateNodeData).not.toHaveBeenCalled()
  })
})

// ===========================================================================
// generate-video-pro quick configs — strip parity (aspect default + custom
// duration range)
// ===========================================================================
describe("generate-video-pro quick configs", () => {
  const gvp = getQuickConfigs("generate-video-pro")!

  it("registers model · aspect · duration · resolution, in generate-video's order", () => {
    expect(gvp.map((c) => c.field)).toEqual(["provider", "aspectRatio", "duration", "resolution"])
  })

  it("aspect defaults to adaptive (the runtime default sits LAST in the shared list)", () => {
    const aspect = gvp.find((c) => c.field === "aspectRatio")!
    expect(aspect.defaultValue).toBe("adaptive")
    // PROVIDER-AWARE since 2026-08-05 (the pro node opened past Seedance-2):
    // a static list here would be a superset of what VEO/Grok render and let
    // the strip write an aspect the model rejects at generate time.
    expect(typeof aspect.options).toBe("function")
    const optionsFor = optionsByData(aspect)
    expect(optionsFor({ provider: "seedance-2" }).map((o) => o.value)).toContain("adaptive")
  })

  it("aspect options track the selected provider (no cross-model superset)", () => {
    const aspect = gvp.find((c) => c.field === "aspectRatio")!
    const optionsFor = optionsByData(aspect)
    const seedance = optionsFor({ provider: "seedance-2" }).map((o) => o.value)
    const veo = optionsFor({ provider: "veo3" }).map((o) => o.value)
    // Seedance's set is a strict superset — the exact reason a static list was
    // a Zod-reject trap once veo3 became selectable.
    expect(seedance).toContain("21:9")
    expect(veo).not.toContain("21:9")
    // Unset provider still falls back to the node's own default SKU.
    expect(optionsFor({}).map((o) => o.value)).toEqual(seedance)
  })

  it("duration carries the 4–120s custom range on top of the long-form presets", () => {
    const duration = gvp.find((c) => c.field === "duration")!
    expect(duration.numeric).toBe(true)
    expect(duration.customRange).toEqual({ min: 4, max: 120, unit: "s" })
    const values = fixedOptions(duration).map((o) => o.value)
    expect(values).toEqual(["8", "15", "20", "30", "45", "60", "90", "120"])
  })
})

describe("QuickConfigSelect customRange (slider + manual input)", () => {
  const durationControl: NodeQuickConfigControl = {
    nodeType: "test-node",
    field: "duration",
    ariaLabel: "Duration",
    numeric: true,
    options: [
      { value: "8", label: "8s" },
      { value: "15", label: "15s" },
    ],
    customRange: { min: 4, max: 120, unit: "s" },
  }

  it("an in-range non-preset value is NOT snapped and labels the trigger directly", () => {
    const { getByTestId } = render(
      <QuickConfigSelect nodeId="n1" control={durationControl} value="46" data={{}} />,
    )
    expect(updateNodeData).not.toHaveBeenCalled()
    expect(getByTestId("select-trigger").textContent).toContain("46s")
  })

  it("an out-of-range value still snaps to the first preset", () => {
    render(<QuickConfigSelect nodeId="n1" control={durationControl} value="999" data={{}} />)
    expect(updateNodeData).toHaveBeenCalledWith("n1", { duration: 8 })
  })

  it("renders the Custom… item alongside the presets", () => {
    const { getByTestId } = render(
      <QuickConfigSelect nodeId="n1" control={durationControl} value="8" data={{}} />,
    )
    expect(getByTestId("item-__custom__").textContent).toContain("Custom…")
  })

  it("the popover slider writes the picked value as a NUMBER", () => {
    const { getByLabelText } = render(
      <QuickConfigSelect nodeId="n1" control={durationControl} value="8" data={{}} />,
    )
    fireEvent.change(getByLabelText("Duration (custom)"), { target: { value: "46" } })
    expect(updateNodeData).toHaveBeenCalledWith("n1", { duration: 46 })
  })

  // Commit-on-blur: the input must NOT write (or clamp) per keystroke — with a
  // 4s floor that turned the "1" of "12" into "4" before the "2" could land,
  // making every two-digit length untypeable (2026-09-16).
  it("the popover number input keeps the draft while typing and clamps on blur", () => {
    const { getByLabelText } = render(
      <QuickConfigSelect nodeId="n1" control={durationControl} value="8" data={{}} />,
    )
    const input = getByLabelText("Duration (custom value)") as HTMLInputElement
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: "1" } })
    expect(updateNodeData).not.toHaveBeenCalled()
    expect(input.value).toBe("1")
    fireEvent.change(input, { target: { value: "12" } })
    expect(updateNodeData).not.toHaveBeenCalled()
    fireEvent.blur(input)
    expect(updateNodeData).toHaveBeenCalledWith("n1", { duration: 12 })

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: "500" } })
    fireEvent.blur(input)
    expect(updateNodeData).toHaveBeenLastCalledWith("n1", { duration: 120 })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: "1" } })
    fireEvent.blur(input)
    expect(updateNodeData).toHaveBeenLastCalledWith("n1", { duration: 4 })
  })

  it("controls WITHOUT customRange render no Custom… item and no popover editor", () => {
    const { queryByTestId } = render(
      <QuickConfigSelect nodeId="n1" control={control} value="720p" data={{ provider: "wan" }} />,
    )
    expect(queryByTestId("item-__custom__")).toBeNull()
    expect(queryByTestId("popover-content")).toBeNull()
  })
})

describe("QuickConfigSelect defaultValue (unset-field display)", () => {
  const aspectControl: NodeQuickConfigControl = {
    nodeType: "test-node",
    field: "aspectRatio",
    ariaLabel: "Aspect",
    options: [
      { value: "16:9", label: "16:9 (Landscape)" },
      { value: "adaptive", label: "Adaptive" },
    ],
    defaultValue: "adaptive",
  }

  it("an unset field displays the declared default, NOT the first option, and writes nothing", () => {
    const { getByTestId } = render(
      <QuickConfigSelect nodeId="n1" control={aspectControl} value="" data={{}} />,
    )
    expect(getByTestId("select-trigger").textContent).toContain("Adaptive")
    expect(getByTestId("select-trigger").textContent).not.toContain("16:9")
    expect(updateNodeData).not.toHaveBeenCalled()
  })

  it("an explicit value still wins over the default", () => {
    const { getByTestId } = render(
      <QuickConfigSelect nodeId="n1" control={aspectControl} value="16:9" data={{}} />,
    )
    expect(getByTestId("select-trigger").textContent).toContain("16:9 (Landscape)")
  })
})

// ===========================================================================
// video-to-video quick-config registration
// ===========================================================================
describe("video-to-video NODE_QUICK_CONFIGS registration", () => {
  const resolve = (c: NodeQuickConfigControl, data: Record<string, unknown> = {}) =>
    typeof c.options === "function" ? c.options(data) : c.options

  it("registers 3 controls: provider, v2vResolution, draft", () => {
    const controls = getQuickConfigs("video-to-video")
    expect(controls.map((c) => c.field)).toEqual(["provider", "v2vResolution", "draft"])
  })

  it("Draft lever: shown only for a draft-capable model; on writes 480p; resolution locks to 480p", () => {
    const controls = getQuickConfigs("video-to-video")
    const draft = controls.find((c) => c.field === "draft")!
    const res = controls.find((c) => c.field === "v2vResolution")!
    expect(resolve(draft, { provider: "wan" })).toEqual([])
    expect(resolve(draft, { provider: "seedance-2-5" }).map((o) => o.value)).toEqual(["full", "draft"])
    expect(draft.write?.("draft")).toEqual({ draft: true, v2vResolution: "480p" })
    expect(draft.write?.("full")).toEqual({ draft: undefined })
    expect(draft.read?.({ draft: true })).toBe("draft")
    expect(resolve(res, { provider: "seedance-2-5", draft: true }).map((o) => o.value)).toEqual(["480p"])
    expect(resolve(res, { provider: "seedance-2-5" }).length).toBeGreaterThan(1)
  })

  it("Generate Video carries the same Draft lever on its own resolution field", () => {
    const draft = getQuickConfigs("generate-video").find((c) => c.field === "draft")!
    expect(resolve(draft, { provider: "seedance-2-fast" })).toEqual([])
    expect(draft.write?.("draft")).toEqual({ draft: true, resolution: "480p" })
  })

  it("offers every model the NODE supports — incl. the Seedance edit lane", () => {
    const [providerControl] = getQuickConfigs("video-to-video")
    const values = resolve(providerControl).map((o) => o.value)
    expect(values).toEqual(VIDEO_V2V_MODELS.map((m) => m.value))
    expect(values).toContain("seedance-2-5")
  })

  it("resolution is provider-aware: Seedance adds 480p, route providers do not", () => {
    const [, resolutionControl] = getQuickConfigs("video-to-video")
    // Seedance EDIT lane — straight off MODEL_CATALOG, so 480p is offered.
    expect(resolve(resolutionControl, { provider: "seedance-2-5" }).map((o) => o.value)).toEqual(
      MODEL_CATALOG["seedance-2-5"]?.resolutions,
    )
    // A route provider must NEVER be offered 480p — the /v1/video-to-video Zod
    // enum rejects it (the recurring provider-sync trap).
    expect(resolve(resolutionControl, { provider: "wan" }).map((o) => o.value)).toEqual(["720p", "1080p"])
    // runway-aleph and luma-modify have no resolution lever at all → hidden + cleared.
    for (const provider of ["runway-aleph", "luma-modify"]) expect(resolve(resolutionControl, { provider }), provider).toEqual([])
  })

  it("shows the size the run renders: unset, the model's default; one of another model, what it runs as", () => {
    const [, resolutionControl] = getQuickConfigs("video-to-video")
    const shown = (value: string, provider: string) => resolutionControl.shown?.(value, { provider })
    expect([shown("", "wan"), shown("", "wan-flash"), shown("", "wan-videoedit"), shown("720p", "wan")]).toEqual(["1080p", "1080p", "1080p", "720p"])
    expect([shown("", "seedance-2-5"), shown("", "happywan"), shown("", "happyhorse-edit")]).toEqual(["480p", "720p", "720p"])
    expect([shown("480p", "wan"), shown("4k", "wan"), shown("480p", "wan-videoedit"), shown("1080p", "seedance-2-5-flash")]).toEqual(["720p", "1080p", "1080p", "720p"])
  })

  it("every model shows the size its run renders, whatever the node stores", () => {
    const [, resolutionControl] = getQuickConfigs("video-to-video")
    const wrong: string[] = []
    for (const { value: provider } of VIDEO_V2V_MODELS) for (const v2vResolution of [undefined, "", "480p", "720p", "720P", "1080p", "1440p", "4k", "8k"]) for (const draft of [undefined, true]) {
      const data = { provider, v2vResolution, draft }
      const runs = videoEditRunSize(provider, data)
      const shown = resolutionControl.shown?.(readQuickConfigValue(resolutionControl, data), data)
      if (runs !== undefined && shown !== runs) wrong.push(`${JSON.stringify(data)}: shows ${shown}, runs ${runs}`)
    }
    expect(wrong).toEqual([])
    // An empty text is a size the model does not list, not an unset one.
    expect([undefined, ""].map((v2vResolution) => resolutionControl.shown?.("", { provider: "seedance-2-5", v2vResolution }))).toEqual(["480p", "720p"])
  })

  it("a stale size moves to the one its run renders, and an unset one stays unset", () => {
    const [, resolutionControl] = getQuickConfigs("video-to-video")
    const snap = (value: string, provider: string) => quickConfigSnapPatch(resolutionControl, value, resolve(resolutionControl, { provider }), { provider, v2vResolution: value || undefined })
    expect([snap("4k", "wan"), snap("480p", "wan"), snap("480p", "wan-videoedit"), snap("1080p", "seedance-2-5-flash")])
      .toEqual([{ v2vResolution: "1080p" }, { v2vResolution: "720p" }, { v2vResolution: "1080p" }, { v2vResolution: "720p" }])
    expect(snap("", "wan")).toBeUndefined()
    expect(snap("720p", "luma-modify")).toEqual({ v2vResolution: undefined })
  })
})

describe("generate-video: the size and the length an app's card shows are the ones its run is priced at", () => {
  /** What a card shows for a node (QuickFieldCard): the control's reading of the value it stores, then what the run makes of it. */
  const shownFor = (field: string, data: Record<string, unknown>, ctx: QuickConfigContext) => {
    const c = getQuickConfigs("generate-video").find((q) => q.field === field)!
    return c.shown!(readQuickConfigValue(c, data), data, ctx)
  }
  /** Nothing; a size of another model, or an empty text; a length no model lists, one past every list and one stored as text; both; Kling 3.0's quality beside another size. */
  const STORED: ReadonlyArray<Record<string, unknown>> = [
    {},
    ...["", "480p", "512P", "720p", "1080p", "1080P", "2K", "4k", "8k"].map((resolution) => ({ resolution })),
    ...["", 0, 1, 5.5, 7, 11, 90, "10", "7"].map((duration) => ({ duration })),
    { resolution: "4k", duration: 16 },
    { resolution: "720P", mode: "pro" },
    { resolution: "1080P", kling3Mode: "std" },
    { mode: "4K" },
  ]

  it.each(["text", "frame"] as const)("every model, from a %s, whatever the node stores", (start) => {
    const picture = workflowNode("pic", "upload-image", { url: "https://cdn.example/a.png" })
    const edges = start === "frame" ? [workflowEdge("pic", "v", { targetHandle: "startFrame" })] : []
    const wrong: string[] = []
    for (const { value: provider } of VIDEO_GEN_MODELS) for (const stored of STORED) {
      const data = { provider, prompt: "a fox", ...stored }
      const nodes = [picture, workflowNode("v", "generate-video", data)]
      const id = getModelIdentifier(nodes[1]!, edges, nodes) ?? ""
      const [size, seconds] = ["resolution", "duration"].map((field) => shownFor(field, data, { nodeId: "v", nodes, edges }))
      const named = { size: /:(\d+p|\dk)(?=[:-]|$)/i.exec(id)?.[1]?.toLowerCase(), seconds: /:(\d+)s(?=:|$)/.exec(id)?.[1] }
      if ((named.size !== undefined && size !== "" && size!.toLowerCase() !== named.size) || (named.seconds !== undefined && seconds !== named.seconds)) {
        wrong.push(`${provider} ${JSON.stringify(stored)}: shows ${size} ${seconds}s, priced ${id}`)
      }
    }
    expect(wrong).toEqual([])
  })
})

describe("video-depth NODE_QUICK_CONFIGS registration", () => {
  const resolve = (c: NodeQuickConfigControl, data: Record<string, unknown> = {}) =>
    (typeof c.options === "function" ? c.options(data) : c.options).map((o) => o.value)
  const control = (field: string) => getQuickConfigs("video-depth").find((c) => c.field === field)!

  it("registers provider, modelSize, colormap, resolution, sideBySide", () => {
    expect(getQuickConfigs("video-depth").map((c) => c.field)).toEqual([
      "provider", "modelSize", "colormap", "resolution", "sideBySide",
    ])
  })

  it("offers every Video Depth provider and every model size", () => {
    expect(resolve(control("provider"))).toEqual([...VIDEO_DEPTH_PROVIDERS])
    expect(resolve(control("modelSize"))).toEqual([...VIDEO_DEPTH_MODEL_SIZES])
  })

  it("fal (video-depth-anything) offers all five colormaps, every resolution and side-by-side", () => {
    const data = { provider: "video-depth-anything" }
    expect(resolve(control("colormap"), data)).toEqual([...VIDEO_DEPTH_COLORMAPS])
    expect(resolve(control("resolution"), data)).toEqual([...VIDEO_DEPTH_RESOLUTIONS])
    expect(resolve(control("sideBySide"), data)).toEqual(["false", "true"])
  })

  it("Replicate (depth-anything-frames) offers grayscale + inferno only and hides resolution / side-by-side", () => {
    const data = { provider: "depth-anything-frames" }
    expect(resolve(control("colormap"), data)).toEqual(["grayscale", "inferno"])
    expect(resolve(control("resolution"), data)).toEqual([])
    expect(resolve(control("sideBySide"), data)).toEqual([])
  })

  it("an unset provider reads as the default (fal)", () => {
    expect(resolve(control("colormap"), {})).toEqual([...VIDEO_DEPTH_COLORMAPS])
  })
})

describe("Generate Image's ratio control — 'auto' on every model", () => {
  const aspect = () => getQuickConfigs("generate-image").find((c) => c.field === "aspectRatio")!
  const optionsFor = (provider: string) => {
    const o = aspect().options
    return typeof o === "function" ? o({ provider }) : o
  }

  it("lists Auto first on every Generate Image model, once", async () => {
    const { IMAGE_GEN_MODELS } = await import("@/components/editor/config-panels/model-options")
    for (const { value: provider } of IMAGE_GEN_MODELS) {
      const values = optionsFor(provider).map((o) => o.value)
      expect(values[0], provider).toBe("auto")
      expect(values.filter((v) => v === "auto"), provider).toHaveLength(1)
    }
  })

  it("keeps a stored 'auto' on a model without a native auto", () => {
    render(<QuickConfigSelect nodeId="n1" control={aspect()} value="auto" data={{ provider: "seedream-5-pro" }} />)
    expect(updateNodeData).not.toHaveBeenCalled()
  })

  it("snaps any other stale ratio to the model's first listed ratio — never to Auto", () => {
    render(<QuickConfigSelect nodeId="n1" control={aspect()} value="4:5" data={{ provider: "seedream-5-pro" }} />)
    expect(updateNodeData).toHaveBeenCalledWith("n1", { aspectRatio: "1:1" })
  })

  it("leaves a native-auto model's snap as before", () => {
    render(<QuickConfigSelect nodeId="n1" control={aspect()} value="3:2" data={{ provider: "gpt-image-2" }} />)
    expect(updateNodeData).toHaveBeenCalledWith("n1", { aspectRatio: "auto" })
  })
})
