/**
 * Provider-snap useEffect tests.
 *
 * Each provider-aware config panel has a fail-safe `useEffect([currentProvider])`
 * (CLAUDE.md "Provider Enum Sync" step 12b) that:
 *   - SNAPS `data.<field>` to the first valid option when the cached value
 *     isn't in the new provider's option set.
 *   - CLEARS `data.<field>` (sets undefined) when the new provider doesn't
 *     expose the lever at all.
 *
 * Without this, persisted workflow data or admin defaults carry stale values
 * across provider switches, the dropdown silently hides them, and the
 * backend route's Zod enum rejects the request at generate-time.
 *
 * These tests render with deliberately mismatched (provider, value) pairs and
 * assert `onUpdate` was called with the expected snap or clear.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { GenerateImageConfig, ModifyImageConfig, UpscaleImageConfig } from "../image-configs"
import { ImageToVideoConfig, SpeechToVideoConfig, TextToVideoConfig, GenerateVideoConfig, GenerateVideoProConfig, VideoDepthConfig, VideoToVideoConfig } from "../video-configs"
import { LipSyncConfig } from "../audio-configs"
import { GVP_PROVIDERS, VIDEO_DURATION_OPTIONS, VIDEO_GEN_MODELS, VIDEO_I2V_MODELS, VIDEO_T2V_MODELS, VIDEO_V2V_MODELS, getAspectRatiosForVideoModel, getVideoResolutionOptions, gvpVideoResolutionOptions } from "../model-options"
import { getModelIdentifier } from "../helpers"
import { WiredSettingsScope } from "../wired-settings-context"
import { __resetSurfaceAvailabilityForTests } from "@/lib/surface-availability"
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { MODEL_CATALOG, VIDEO_DURATION_AUTO, isAutoVideoDuration } from "@nodaro/shared/model-catalog"
import { SEEDANCE_EDIT_REF_VIDEO_SEC, applyVideoAudioToggle, getVideoAudioCapability, isVeoProvider, refVideoRunRendersRequestedLength, supportsAutoVideoDuration, videoAudioIntent } from "@nodaro/shared/models"
import { generateVideoQuoteLane, gvpRenderResolution, videoEditRunSize, videoRunLength, videoRunSize } from "@nodaro/render-rules"
import type { ComponentProps, ReactElement } from "react"
import type * as LabelUi from "@/components/ui/label"
import type * as TextareaUi from "@/components/ui/textarea"
import type * as InputUi from "@/components/ui/input"
import type * as ButtonUi from "@/components/ui/button"
import type * as SelectUi from "@/components/ui/select"
import type * as CachedImageUi from "@/components/ui/cached-image"
import type * as TabsUi from "@/components/ui/tabs"
import type * as TooltipUi from "@/components/ui/tooltip"
import type * as MappableFieldModule from "@/components/editor/config-panels/mappable-field"
import type * as AspectRatioSelectorModule from "@/components/editor/config-panels/aspect-ratio-selector"
import type * as ModelSelectOptionModule from "@/components/editor/config-panels/model-select-option"
import type {
  GenerateImageData,
  GenerateVideoNodeData,
  GenerateVideoProNodeData,
  ImageToVideoData,
  LipSyncData,
  ModifyImageData,
  SpeechToVideoData,
  TextToVideoData,
  UpscaleImageData,
  VideoDepthData,
  VideoToVideoData,
  WorkflowEdge,
  WorkflowNode,
} from "@/types/nodes"
import type { OnUpdate } from "@/test-utils/typed-mocks"

const { configProps, dataFactory, mergedUpdates, sourceInfo, workflowNode, workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

// =============================================================================
// Module-level mocks — keep these as thin as possible. We only care about the
// useEffect firing; rendered UI is incidental.
// =============================================================================

// The filter checkbox's lock (`nsfw-filter-checkbox.tsx`) reads the server: no admin lock here.
vi.mock("@/hooks/queries/use-provider-safety-locks", () => ({ useFilterForcedOn: () => false, useProviderSafetyLocks: () => ({ data: [] }) }))
vi.mock("@/components/ui/label", () => ({
  Label: ({ children, ...props }: ComponentProps<typeof LabelUi.Label>) => <label {...props}>{children}</label>,
}))
vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: ComponentProps<typeof TextareaUi.Textarea>) => <textarea {...props} />,
}))
vi.mock("@/components/ui/input", () => ({
  Input: (props: ComponentProps<typeof InputUi.Input>) => <input {...props} />,
}))
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: ComponentProps<typeof ButtonUi.Button>) => <button {...props}>{children}</button>,
}))
vi.mock("@/components/ui/separator", () => ({
  Separator: () => <hr />,
}))
vi.mock("@/components/ui/select", () => ({
  // `disabled` and `value` ride along as attributes so a test can find a
  // locked control and what it shows; a click on an option chooses it.
  Select: ({ children, disabled, value, onValueChange }: ComponentProps<typeof SelectUi.Select>) => (
    <div
      role="presentation"
      data-select-disabled={disabled ? "true" : "false"}
      data-value={value}
      onClick={(e) => {
        const chosen = (e.target as HTMLElement).getAttribute("value")
        if (!disabled && chosen !== null) onValueChange?.(chosen)
      }}
    >
      {children}
    </div>
  ),
  SelectContent: ({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <div>{children}</div>,
  SelectItem: ({ children, value, disabled }: ComponentProps<typeof SelectUi.SelectItem>) => <option value={value} disabled={disabled}>{children}</option>,
  SelectItemWithMeta: ({ children, value, disabled }: ComponentProps<typeof SelectUi.SelectItemWithMeta>) => <option value={value} disabled={disabled}>{children}</option>,
  SelectTrigger: ({ children }: ComponentProps<typeof SelectUi.SelectTrigger>) => <div>{children}</div>,
  SelectValue: () => <span />,
}))
vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageUi.CachedImage>) => <img src={props.src} alt={props.alt} />,
}))
vi.mock("@/components/ui/slider", () => ({
  Slider: () => <div data-testid="slider" />,
}))
vi.mock("@/components/ui/switch", () => ({
  Switch: () => <input type="checkbox" />,
}))
vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: () => <input type="checkbox" />,
}))
vi.mock("@/components/ui/tabs", () => ({
  Tabs: ({ children }: ComponentProps<typeof TabsUi.Tabs>) => <div>{children}</div>,
  TabsContent: ({ children }: ComponentProps<typeof TabsUi.TabsContent>) => <div>{children}</div>,
  TabsList: ({ children }: ComponentProps<typeof TabsUi.TabsList>) => <div>{children}</div>,
  TabsTrigger: ({ children }: ComponentProps<typeof TabsUi.TabsTrigger>) => <div>{children}</div>,
}))
vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: ({ children }: ComponentProps<typeof TooltipUi.Tooltip>) => <div>{children}</div>,
  TooltipContent: ({ children }: ComponentProps<typeof TooltipUi.TooltipContent>) => <div>{children}</div>,
  TooltipProvider: ({ children }: ComponentProps<typeof TooltipUi.TooltipProvider>) => <div>{children}</div>,
  TooltipTrigger: ({ children }: ComponentProps<typeof TooltipUi.TooltipTrigger>) => <div>{children}</div>,
}))

// Editor sub-components — render to nothing so we can focus on the effect.
vi.mock("@/components/editor/config-panels/tag-textarea", () => ({
  TagTextarea: () => <textarea />,
}))
vi.mock("@/components/editor/config-panels/mappable-field", () => ({
  MappableField: ({ children }: ComponentProps<typeof MappableFieldModule.MappableField>) => <div>{children}</div>,
}))
vi.mock("@/components/editor/config-panels/aspect-ratio-selector", () => ({
  AspectRatioSelector: ({ disabled, value }: ComponentProps<typeof AspectRatioSelectorModule.AspectRatioSelector>) => <div data-testid="aspect-ratio-selector" data-disabled={disabled ? "true" : "false"} data-value={value} />,
}))
vi.mock("@/components/editor/config-panels/reference-image-list", () => ({
  ReferenceImageList: () => <div />,
}))
vi.mock("@/components/editor/config-panels/injected-reference-list", () => ({
  InjectedReferenceList: () => <div />,
}))
vi.mock("@/lib/picker-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/picker-ui")>()),
  PromptEditor: () => <div />,
  CameraMotionPicker: () => null,
}))
vi.mock("@/components/editor/config-panels/reference-support-warning", () => ({
  ReferenceSupportWarning: () => <div />,
}))
vi.mock("@/components/editor/config-panels/connected-media-list", () => ({
  ConnectedMediaList: () => <div />,
  getSourceThumbnail: () => undefined,
}))
// Inline final-view: mock ONLY the assembly hook so the real cinematography
// walkers aren't pulled in under the partial cinematography-hints mock above.
// This covers image-configs AND video-configs (both now consume the hook for
// their inline final-view; the standalone FinalPromptPreview was removed in
// Task 4). prompt-field-final-view is left UNMOCKED — the toggle (label-row →
// not mounted via the mocked MappableField) / final-view (edit is the default)
// never render in these provider-snap cases anyway, so its lucide Pencil import
// is never exercised.
vi.mock("@/components/editor/config-panels/use-final-prompt-segments", () => ({
  useFinalPromptSegments: () => ({
    promptSegments: [], negativeSegments: [], promptText: "", negativeText: "",
    copyText: "", negativeRouting: null, cineHints: [], refBlock: "",
  }),
  negativeRoutingCaption: () => undefined,
}))
vi.mock("@/components/editor/config-panels/connected-cinematography-sources", () => ({
  ConnectedCinematographySources: () => <div />,
}))
vi.mock("@/components/editor/config-panels/final-audio-prompt-preview", () => ({
  FinalAudioPromptPreview: () => <div />,
}))
vi.mock("@/components/editor/config-panels/connected-audio-sources", () => ({
  ConnectedAudioSources: () => <div />,
}))
vi.mock("@/components/editor/config-panels/prompt-helper-button", () => ({
  PromptHelperButton: () => null,
}))
vi.mock("@/components/editor/config-panels/snippet-menu-button", () => ({
  SnippetMenuButton: () => null,
}))
vi.mock("@/hooks/queries/use-prompt-snippets-queries", () => ({
  useSnippetPool: () => [],
}))
vi.mock("@/components/editor/config-panels/model-select-option", () => ({
  ModelSelectOption: ({ value, label }: ComponentProps<typeof ModelSelectOptionModule.ModelSelectOption>) => <option value={value}>{label}</option>,
}))
vi.mock("@/components/editor/config-panels/model-description-hint", () => ({
  ModelDescriptionHint: () => null,
}))
vi.mock("@/components/editor/config-panels/multi-provider-picker", () => ({
  MultiProviderPicker: () => null,
}))
vi.mock("@/components/editor/media-editor", () => ({
  useMediaEditor: () => ({ open: vi.fn(), close: vi.fn() }),
  MediaEditorModal: () => null,
}))

// Hooks / stores — useWorkflowStore is used BOTH as a hook (selector) AND
// statically (`.getState()`). Provide both APIs on the mock.
// The graph the store holds — a test may wire clips in (the panel reads the
// reference clips' lengths from it, as the node's price does).
const storeGraph = vi.hoisted(() => {
  const graph: { nodes: WorkflowNode[]; edges: WorkflowEdge[] } = { nodes: [], edges: [] }
  return graph
})
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    characterDefinitions: [],
    addCharacterDefinition: vi.fn(),
    addNode: vi.fn(),
    selectNode: vi.fn(),
    deleteEdge: vi.fn(),
    get nodes() { return storeGraph.nodes },
    get edges() { return storeGraph.edges },
  }),
}))
vi.mock("@/ee/hooks/use-model-credits", () => ({
  prefetchModelCredits: vi.fn(),
  getCachedCredits: () => undefined,
  useModelCredits: () => ({ data: null, isLoading: false }),
}))
vi.mock("@/lib/cinematography-hints", () => ({
  hasConnectedStyleNode: () => false,
}))
vi.mock("@/lib/multi-provider/intersect-model-options", () => ({
  intersectModelOptions: () => ({
    aspectRatios: [],
    resolutions: [],
    qualities: [],
    supportsReferenceImage: false,
  }),
}))
vi.mock("@/lib/lazy-with-retry", () => ({
  // A no-op component that won't crash Suspense, whatever it is asked to load.
  lazyWithRetry: () => () => null,
}))

// Misc
vi.mock("sonner", () => ({
  toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock("lucide-react", () => new Proxy({}, {
  // Any icon name resolves to a null component — the real package (rich lane)
  // imports icons this test cannot enumerate (Dog, Car, ...).
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))

// =============================================================================
// Helpers
// =============================================================================

const baseGenerateImageData = dataFactory<GenerateImageData>({
  label: "Generate Image",
  prompt: "test",
  provider: "nano-banana-pro",
  model: "",
  style: "",
  aspectRatio: "1:1",
  negativePrompt: "",
  fieldMappings: {},
})

const baseModifyImageData = dataFactory<ModifyImageData>({
  label: "Modify Image",
  prompt: "test",
  provider: "nano-banana",
  style: "",
  fieldMappings: {},
})

const baseImageToVideoData = dataFactory<ImageToVideoData>({
  label: "Image to Video",
  prompt: "test",
  provider: "seedance-2-fast",
  model: "",
  duration: 5,
  fieldMappings: {},
})

const baseTextToVideoData = dataFactory<TextToVideoData>({
  label: "Text to Video",
  prompt: "test",
  negativePrompt: "",
  provider: "seedance-2-fast",
  aspectRatio: "16:9",
  duration: 5,
  fieldMappings: {},
})

const baseGenerateVideoData = dataFactory<GenerateVideoNodeData>({
  label: "Generate Video",
  prompt: "test",
  provider: "seedance-2-fast",
  duration: 5,
  fieldMappings: {},
})

/** Overrides every legacy video panel's data takes (Image to Video, Text to Video). */
type LegacyVideoPanelData = Partial<ImageToVideoData> & Partial<TextToVideoData>
/** Overrides every video panel's data takes (the legacy two and Generate Video). */
type VideoPanelData = LegacyVideoPanelData & Partial<GenerateVideoNodeData>

const baseLipSyncData = dataFactory<LipSyncData>({
  label: "Lip Sync",
  prompt: "",
  provider: "kling-avatar",
  resolution: "720p",
  fieldMappings: {},
})

function commonProps<T>(onUpdate: OnUpdate, data: T) {
  return {
    ...configProps(data, {
      onUpdate,
      edges: [],
      nodeRefs: [],
      refMap: new Map<string, string>(),
      // Was "names", which is no display mode; "annotated" takes the same branch (anything but "raw").
      variableDisplayMode: "annotated",
    }),
    nodeId: "n1",
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  storeGraph.nodes = []
  storeGraph.edges = []
})

// =============================================================================
// GenerateImageConfig
// =============================================================================

describe("GenerateImageConfig — 'auto' keeps a wired photo's shape on every model", () => {
  // Auto with a photo wired in keeps that photo's shape — natively, or the
  // platform's nearest listed ratio on a model without a native auto — and
  // without one it is the model's default shape. So it is a real choice on
  // every model, and opening the panel must not reset it.
  it("keeps 'auto' on a model without a native auto", () => {
    for (const provider of ["seedream-5-pro", "nano-banana-pro", "flux", "qwen"] as const) {
      const onUpdate = vi.fn<OnUpdate>()
      render(<GenerateImageConfig {...commonProps(onUpdate, baseGenerateImageData({ provider, aspectRatio: "auto" }))} />)
      for (const [u] of onUpdate.mock.calls) {
        expect("aspectRatio" in u, provider).toBe(false)
      }
    }
  })

  it("keeps 'auto' with several models selected", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<GenerateImageConfig {...commonProps(onUpdate, baseGenerateImageData({ provider: "seedream-5-pro", providers: ["seedream-5-pro", "flux"], aspectRatio: "auto" }))} />)
    for (const [u] of onUpdate.mock.calls) {
      expect("aspectRatio" in u).toBe(false)
    }
  })

  it("still snaps any other stale ratio to the model's first listed ratio — never to Auto", () => {
    const onUpdate = vi.fn<OnUpdate>()
    // Seedream lists 1:1 first and has no 4:5.
    render(<GenerateImageConfig {...commonProps(onUpdate, baseGenerateImageData({ provider: "seedream-5-pro", aspectRatio: "4:5" }))} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.aspectRatio).toBe("1:1")
  })

  it("leaves a native-auto model's snap exactly as before", () => {
    const onUpdate = vi.fn<OnUpdate>()
    // GPT Image 2 lists auto first and has no 3:2.
    render(<GenerateImageConfig {...commonProps(onUpdate, baseGenerateImageData({ provider: "gpt-image-2", aspectRatio: "3:2" }))} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.aspectRatio).toBe("auto")
  })
})

describe("GenerateImageConfig — provider-snap useEffect", () => {
  it("clears resolution when provider has no resolution lever", () => {
    // nano-banana (v1) has no entry in IMAGE_RESOLUTION_OPTIONS — the lever
    // doesn't exist. A persisted "1K" must be cleared so the route Zod doesn't
    // see a stale value.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "nano-banana", resolution: "1K" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalled()
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBeUndefined()
    expect("resolution" in merged).toBe(true)
  })

  it("snaps resolution to first valid value when current value is invalid for new provider", () => {
    // flux supports 1K, 2K only. Stale "4K" must snap to "1K" (first).
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "flux", resolution: "4K" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("1K")
  })

  it("preserves resolution when current value is valid for new provider", () => {
    // nano-banana-pro supports 1K, 2K, 4K. data.resolution = "2K" is valid.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "nano-banana-pro", resolution: "2K" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    // No resolution-related update should happen.
    for (const [u] of onUpdate.mock.calls) {
      expect("resolution" in u).toBe(false)
    }
  })

  it("clears quality when provider has no quality lever", () => {
    // nano-banana-pro has no quality lever; gpt-image does.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "nano-banana-pro", quality: "high" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.quality).toBeUndefined()
    expect("quality" in merged).toBe(true)
  })

  it("snaps quality to first valid when invalid for new provider", () => {
    // gpt-image supports medium, high. Stale "premium" snaps to "medium".
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({
      provider: "gpt-image",
      quality: "premium",
      aspectRatio: "1:1", // gpt-image supports 1:1, 3:2, 2:3
    })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.quality).toBe("medium")
  })

  it("snaps aspect ratio to first valid when invalid for new provider", () => {
    // gpt-image supports 1:1, 3:2, 2:3 — "21:9" is invalid.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "gpt-image", aspectRatio: "21:9" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.aspectRatio).toBe("1:1")
  })

  // GPT Image 2 renders every ratio it offers at every size, Auto and 1:1
  // included (no `resolutionsByAspectRatio`): the panel leaves its size alone,
  // an unset ratio (Auto, as the run sends it) too.
  it.each([["auto", "2K"], ["auto", "4K"], ["1:1", "4K"], ["1:1", "2K"], ["16:9", "4K"], [undefined, "4K"]])("keeps gpt-image-2's size at every ratio (%s, %s)", (aspectRatio, resolution) => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "gpt-image-2", aspectRatio, resolution })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    for (const [u] of onUpdate.mock.calls) expect("resolution" in u).toBe(false)
  })

  it("a size gpt-image-2 does not list at all still snaps to its first; 8K lands on its largest (decided 2026-11-23)", () => {
    const snapOf = (resolution: string) => {
      const onUpdate = vi.fn<OnUpdate>()
      render(<GenerateImageConfig {...commonProps(onUpdate, baseGenerateImageData({ provider: "gpt-image-2", aspectRatio: "1:1", resolution }))} />)
      return mergedUpdates(onUpdate).resolution
    }
    expect(snapOf("3K")).toBe("1K")
    expect(snapOf("8K")).toBe("4K")
  })

  it.each(["27:16", "16:27", "9:8", "8:9"])("snaps GPT Image 2.5's 4K to 1K at %s, the only size it renders there", (aspectRatio) => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "gpt-image-2-5-flare", aspectRatio, resolution: "4K" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("1K")
  })

  it("keeps GPT Image 2.5's 4K at a ratio that renders it", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "gpt-image-2-5-flare", aspectRatio: "21:9", resolution: "4K" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    for (const [u] of onUpdate.mock.calls) expect("resolution" in u).toBe(false)
  })

  it("does not snap when stable provider state is consistent", () => {
    // nano-banana-pro + 2K + 16:9 — all valid. No effect-driven onUpdate calls.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({
      provider: "nano-banana-pro",
      resolution: "2K",
      aspectRatio: "16:9",
    })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    // We expect NO calls, but accept that the legacy referenceImageUrl→urls
    // migration may fire. Assert no resolution/quality/aspectRatio churn:
    for (const [u] of onUpdate.mock.calls) {
      expect("resolution" in u).toBe(false)
      expect("quality" in u).toBe(false)
      expect("aspectRatio" in u).toBe(false)
    }
  })

  it("flux-2-max with no resolution → snaps to '2 MP' (not 0.5 MP options[0])", () => {
    // flux-2-max options are ["0.5 MP","1 MP","2 MP","4 MP"]. Without the
    // flux-2-aware override, options[0] = "0.5 MP". We want "2 MP".
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "flux-2-max" }) // no resolution field
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("2 MP")
  })

  it("flux-2-max with stale '2K' resolution → snaps to '2 MP'", () => {
    // Switching from a provider that had "2K" (e.g. nano-banana-pro) to
    // flux-2-max; "2K" is invalid for flux-2-max, must snap to "2 MP".
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "flux-2-max", resolution: "2K" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("2 MP")
  })

  it("flux-2-pro with no resolution → snaps to '2 MP'", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "flux-2-pro" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("2 MP")
  })

  it("minimax-h3-image with no resolution → writes '2K', the size it renders (not options[0] 1K)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "minimax-h3-image" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("2K")
  })

  it("minimax-h3-image with a stale '2 MP' → snaps to '2K'; a valid '1K' is kept", () => {
    const stale = vi.fn<OnUpdate>()
    render(<GenerateImageConfig {...commonProps(stale, baseGenerateImageData({ provider: "minimax-h3-image", resolution: "2 MP" }))} />)
    expect(mergedUpdates(stale).resolution).toBe("2K")
    const kept = vi.fn<OnUpdate>()
    render(<GenerateImageConfig {...commonProps(kept, baseGenerateImageData({ provider: "minimax-h3-image", resolution: "1K" }))} />)
    expect(kept.mock.calls.some(([u]) => "resolution" in u)).toBe(false)
  })

  it("flux-2-klein with no resolution → snaps to '1 MP'", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "flux-2-klein" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("1 MP")
  })

  it("flux-2-max with valid '4 MP' → preserves it", () => {
    // User explicitly picked "4 MP" — do not overwrite.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateImageData({ provider: "flux-2-max", resolution: "4 MP" })
    render(<GenerateImageConfig {...commonProps(onUpdate, data)} />)
    for (const [u] of onUpdate.mock.calls) {
      expect("resolution" in u).toBe(false)
    }
  })
})

// =============================================================================
// UpscaleImageConfig
// =============================================================================

describe("UpscaleImageConfig — upscale factor snap useEffect", () => {
  const upscaleData = dataFactory<UpscaleImageData>({ label: "Upscale Image", provider: "recraft-upscale", fieldMappings: {} })

  it("clears a Nodaro Image Upscale 8x left on Recraft, which takes no factor", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<UpscaleImageConfig {...commonProps(onUpdate, upscaleData({ provider: "recraft-upscale", upscaleFactor: "8" }))} />)
    const merged = mergedUpdates(onUpdate)
    expect("upscaleFactor" in merged).toBe(true)
    expect(merged.upscaleFactor).toBeUndefined()
  })

  it("snaps a Nodaro Image Upscale 8x left on Topaz to 2, the factor its run renders", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<UpscaleImageConfig {...commonProps(onUpdate, upscaleData({ provider: "topaz-image-upscale", upscaleFactor: "8" }))} />)
    expect(mergedUpdates(onUpdate).upscaleFactor).toBe("2")
  })

  it("keeps a factor the model takes, and writes nothing on a model with no factor stored", () => {
    for (const data of [
      upscaleData({ provider: "nodaro-image-upscale", upscaleFactor: "8" }),
      upscaleData({ provider: "topaz-image-upscale", upscaleFactor: "4" }),
      upscaleData({ provider: "recraft-upscale" }),
      // A saved Recraft node's own 4 is not rewritten when its panel is viewed.
      upscaleData({ provider: "recraft-upscale", upscaleFactor: "4" }),
    ]) {
      const onUpdate = vi.fn<OnUpdate>()
      render(<UpscaleImageConfig {...commonProps(onUpdate, data)} />)
      expect("upscaleFactor" in mergedUpdates(onUpdate), String(data.provider)).toBe(false)
    }
  })
})

// =============================================================================
// ModifyImageConfig
// =============================================================================

describe("ModifyImageConfig — provider-snap useEffect", () => {
  it("clears resolution when nano-banana-edit (no resolution lever)", () => {
    // nano-banana-edit explicitly forces resolutionOptions to undefined.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({ provider: "nano-banana-edit", resolution: "2K" })
    render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBeUndefined()
    expect("resolution" in merged).toBe(true)
  })

  it("snaps GPT Image 2.5's 2K to 1K at 9:8, the only size it renders there", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({ provider: "gpt-image-2-5-sunburst-i2i", aspectRatio: "9:8", resolution: "2K" })
    render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("1K")
  })

  it("clears quality when nano-banana-edit (no quality lever)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({ provider: "nano-banana-edit", quality: "high" })
    render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.quality).toBeUndefined()
    expect("quality" in merged).toBe(true)
  })

  it("snaps invalid resolution to first valid for flux-i2i", () => {
    // flux-i2i supports 1K, 2K only.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({ provider: "flux-i2i", resolution: "4K" })
    render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("1K")
  })

  it("keeps gpt-image-2-i2i's 4K at 1:1, at Auto and at an unset ratio", () => {
    for (const aspectRatio of ["1:1", "auto", undefined] as const) {
      const onUpdate = vi.fn<OnUpdate>()
      render(<ModifyImageConfig {...commonProps(onUpdate, baseModifyImageData({ provider: "gpt-image-2-i2i", aspectRatio, resolution: "4K" }))} />)
      for (const [u] of onUpdate.mock.calls) expect("resolution" in u, String(aspectRatio)).toBe(false)
    }
  })

  // Modify Image transforms a source photo, so "auto" (keep the photo's shape)
  // is valid on EVERY model here — the platform resolves it to the model's
  // nearest ratio where the model has no native auto. Opening the panel must
  // not reset it.
  it("keeps 'auto' on a model without a native auto", () => {
    for (const provider of ["seedream-5-pro-i2i", "nano-banana-edit", "flux-kontext", "qwen-edit"] as const) {
      const onUpdate = vi.fn<OnUpdate>()
      render(<ModifyImageConfig {...commonProps(onUpdate, baseModifyImageData({ provider, aspectRatio: "auto" }))} />)
      for (const [u] of onUpdate.mock.calls) {
        expect("aspectRatio" in u, provider).toBe(false)
      }
    }
  })

  it("still snaps any other stale ratio to the model's first listed ratio — never to Auto", () => {
    const onUpdate = vi.fn<OnUpdate>()
    // Seedream lists 1:1 first and has no 4:5.
    render(<ModifyImageConfig {...commonProps(onUpdate, baseModifyImageData({ provider: "seedream-5-pro-i2i", aspectRatio: "4:5" }))} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.aspectRatio).toBe("1:1")
  })

  it("leaves a native-auto model's snap exactly as before", () => {
    const onUpdate = vi.fn<OnUpdate>()
    // GPT Image 2 (I2I) lists auto first and has no 3:2.
    render(<ModifyImageConfig {...commonProps(onUpdate, baseModifyImageData({ provider: "gpt-image-2-i2i", aspectRatio: "3:2" }))} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.aspectRatio).toBe("auto")
  })

  it("clears maskUrl when provider does not support mask", () => {
    // nano-banana (default) is not in I2I_MASK_SUPPORT.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({
      provider: "nano-banana",
      maskUrl: "https://example.com/mask.png",
    })
    render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.maskUrl).toBeUndefined()
    expect("maskUrl" in merged).toBe(true)
  })

  for (const provider of ["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i", "ideogram-edit", "flux-fill", "nano-banana-3"] as const) {
    it(`${provider} takes a mask: the mask section shows and a painted mask is kept`, () => {
      const onUpdate = vi.fn<OnUpdate>()
      const data = baseModifyImageData({ provider, maskUrl: "https://example.com/mask.png" })
      const { getByText, getByAltText } = render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
      for (const [u] of onUpdate.mock.calls) expect("maskUrl" in u, provider).toBe(false)
      expect(getByText("Inpainting Mask")).toBeTruthy()
      expect(getByAltText("Mask")).toBeTruthy()
    })
  }

  // Nano Banana 3's mask (its catalog `maskedEdit`, decided 2026-12-19): the
  // panel says what a masked run does, and leaves the stored ratio and
  // background as they are (the run is fitted on the server).
  it("nano-banana-3 with a mask: says it runs at Auto with no background and 13 images, and keeps the stored settings", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({ provider: "nano-banana-3", maskUrl: "https://example.com/mask.png", aspectRatio: "16:9", background: "transparent" })
    const { getByTestId } = render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    const note = getByTestId("masked-edit-note").textContent ?? ""
    expect(note).toContain("Nano Banana 3 keeps the photo's shape")
    expect(note).toContain("no background setting")
    expect(note).toContain("up to 13 input images")
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect("aspectRatio" in merged).toBe(false)
    expect("background" in merged).toBe(false)
  })

  it("nano-banana-3 with a wired mask shows the note too", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const props = commonProps(onUpdate, baseModifyImageData({ provider: "nano-banana-3" }))
    const { getByTestId } = render(<ModifyImageConfig {...props} edges={[{ id: "e1", source: "gm", target: "n1", targetHandle: "mask" }]} />)
    expect(getByTestId("masked-edit-note")).toBeTruthy()
  })

  it("nano-banana-3 with a mask says it takes no video reference", () => {
    const data = baseModifyImageData({ provider: "nano-banana-3", maskUrl: "https://example.com/mask.png" })
    const { getByTestId } = render(<ModifyImageConfig {...commonProps(vi.fn<OnUpdate>(), data)} />)
    expect(getByTestId("masked-edit-note").textContent).toContain("no video reference with a mask")
  })

  // A wired Video Reference (decided 2026-12-23): the panel says what the model
  // takes, or why the Run will be refused before anything is sent.
  describe("the video reference note", () => {
    const VIDEO_EDGE = { id: "ev", source: "uv", target: "n1", targetHandle: "videoReference" }

    it("on Nano Banana 3: one file, its formats, length and size", () => {
      const props = commonProps(vi.fn<OnUpdate>(), baseModifyImageData({ provider: "nano-banana-3" }))
      const { getByTestId } = render(<ModifyImageConfig {...props} edges={[VIDEO_EDGE]} />)
      expect(getByTestId("video-reference-note").textContent).toBe(
        "Nano Banana 3 reads the wired video as a reference: one video file (MP4, MOV, WebM), up to 10 minutes and 100 MB.",
      )
    })

    it("beside a mask on Modify Image: the run is refused, and says why", () => {
      const props = commonProps(vi.fn<OnUpdate>(), baseModifyImageData({ provider: "nano-banana-3", maskUrl: "https://example.com/mask.png" }))
      const { getByTestId } = render(<ModifyImageConfig {...props} edges={[VIDEO_EDGE]} />)
      expect(getByTestId("video-reference-note").textContent).toContain("cannot use a video together with a mask")
    })

    it("on a model that takes no video, on either node: names the model and the one that does", () => {
      const mod = render(<ModifyImageConfig {...commonProps(vi.fn<OnUpdate>(), baseModifyImageData({ provider: "gpt-image-2-6-flare-i2i" }))} edges={[VIDEO_EDGE]} />)
      expect(mod.getByTestId("video-reference-note").textContent).toMatch(/takes no video reference; only Nano Banana 3 does/)
      mod.unmount()
      const gen = render(<GenerateImageConfig {...commonProps(vi.fn<OnUpdate>(), baseGenerateImageData({ provider: "gpt-image-2" }))} edges={[VIDEO_EDGE]} />)
      expect(gen.getByTestId("video-reference-note").textContent).toMatch(/takes no video reference; only Nano Banana 3 does/)
    })

    it("no note without a wired video", () => {
      const { queryByTestId } = render(<GenerateImageConfig {...commonProps(vi.fn<OnUpdate>(), baseGenerateImageData({ provider: "nano-banana-3" }))} />)
      expect(queryByTestId("video-reference-note")).toBeNull()
    })
  })

  it("no note without a mask, or on a mask model whose mask limits nothing", () => {
    for (const data of [
      baseModifyImageData({ provider: "nano-banana-3" }),
      baseModifyImageData({ provider: "gpt-image-2-6-flare-i2i", maskUrl: "https://example.com/mask.png" }),
    ]) {
      const { queryByTestId, unmount } = render(<ModifyImageConfig {...commonProps(vi.fn<OnUpdate>(), data)} />)
      expect(queryByTestId("masked-edit-note")).toBeNull()
      unmount()
    }
  })

  for (const provider of ["gpt-image-2-6-economy-i2i", "gpt-image-2-5-flare-i2i", "gpt-image-2-i2i"] as const) {
    it(`${provider} takes no mask: no mask section, a stale mask cleared`, () => {
      const onUpdate = vi.fn<OnUpdate>()
      const data = baseModifyImageData({ provider, maskUrl: "https://example.com/mask.png" })
      const { queryByText } = render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
      const merged: Record<string, unknown> = mergedUpdates(onUpdate)
      expect("maskUrl" in merged).toBe(true)
      expect(merged.maskUrl).toBeUndefined()
      expect(queryByText("Inpainting Mask")).toBeNull()
    })
  }

  it("flux-2-pro (modify-image) with stale '2K' → snaps to '2 MP'", () => {
    // flux-2-pro is a valid modify-image provider. Stale "2K" must snap to
    // "2 MP" (the provider default), not options[0] = "0.5 MP".
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({ provider: "flux-2-pro", resolution: "2K" })
    render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("2 MP")
  })

  it("flux-2-max (modify-image) with no resolution → snaps to '2 MP'", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({ provider: "flux-2-max" })
    render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.resolution).toBe("2 MP")
  })

  it("flux-2-max (modify-image) with valid '1 MP' → preserves it", () => {
    // "1 MP" is valid for flux-2-max — do not overwrite with the default.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseModifyImageData({ provider: "flux-2-max", resolution: "1 MP" })
    render(<ModifyImageConfig {...commonProps(onUpdate, data)} />)
    for (const [u] of onUpdate.mock.calls) {
      expect("resolution" in u).toBe(false)
    }
  })
})

// =============================================================================
// ImageToVideoConfig
// =============================================================================

describe("ImageToVideoConfig — provider-snap useEffect", () => {
  // Regression: previously the Duration <Select> displayed
  // `allowedDurations[0]` when `data.duration` was invalid for the new
  // provider, but `data.duration` itself was NEVER snapped — the user saw
  // "5s" while state held "10". The stale value flowed into
  // buildVideoCreditModelIdentifier (overcharge) and into the provider API
  // (provider rejection or silent fallback).
  it("snaps duration when invalid for new provider", () => {
    // kling supports [5, 10]; minimax supports [6] only. Stale duration=10 on
    // minimax is invalid — must be snapped to 6.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "minimax", duration: 10 })
    render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.duration).toBe(6)
  })

  it("snaps invalid resolution to first valid for the current provider", () => {
    // veo3_lite supports 720p, 1080p. Stale "480p" snaps to "720p".
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "veo3_lite", resolution: "480p" })
    render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: "720p" }))
  })

  it("clears resolution when provider has no resolution lever", () => {
    // minimax has no entry in VIDEO_RESOLUTION_OPTIONS — clear stale value.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "minimax", resolution: "1080p" })
    render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: undefined }))
  })

  it("snaps stale seedance resolution to 2K when switching to minimax-h3 (two-rate lever, 2K default)", () => {
    // A node configured for seedance-2 carries resolution "720p"; minimax-h3's
    // catalog lever is ["2K", "768P"], so the fail-safe must snap the stale
    // value to opts[0] ("2K" — the KIE default and what billing collapses
    // non-768P values to anyway).
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "minimax-h3", resolution: "720p" })
    render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: "2K" }))
  })

  it("preserves a valid 768P selection on minimax-h3 (no snap)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "minimax-h3", resolution: "768P" })
    render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ resolution: expect.anything() }),
    )
  })

  it("preserves resolution when valid for the current provider", () => {
    // veo3_lite supports 720p, 1080p. data.resolution = "1080p" is valid.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "veo3_lite", resolution: "1080p" })
    render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ resolution: expect.anything() }),
    )
  })

  it("preserves resolution as undefined when provider has no lever and value already absent", () => {
    // minimax + no resolution = no-op.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "minimax" })
    render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ resolution: expect.anything() }),
    )
  })
})

describe("ImageToVideoConfig — Seedance 2 resolved-mode indicator", () => {
  // The frames-vs-references TOGGLE was removed: there is no longer a user
  // lever. The backend resolver (resolveSeedance2Inputs) decides the mode at
  // run time from the connected inputs; the panel only DISPLAYS the resolved
  // mode. These tests pin the new read-only indicator and guard against any
  // regression that re-introduces a chooser or a seedance2InputMode write.

  it("shows a read-only resolved-mode indicator for seedance-2-fast (no toggle, no write)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "seedance-2-fast" })
    // No connections → strict First Frame mode.
    const { getByText, queryByRole } = render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(getByText(/^Mode:/)).toBeTruthy()
    expect(getByText(/^Mode: First Frame/)).toBeTruthy()
    // No segmented chooser buttons.
    expect(queryByRole("button", { name: "Frames" })).toBeNull()
    expect(queryByRole("button", { name: "References" })).toBeNull()
    // Never writes the removed lever.
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ seedance2InputMode: expect.anything() }),
    )
  })

  it("resolves to Reference mode when a reference image is connected", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "seedance-2-fast" })
    const sources = [
      sourceInfo({ id: "img1", type: "upload-image", label: "Ref", targetHandle: "references" }),
    ]
    const { getByText } = render(
      <ImageToVideoConfig {...commonProps(onUpdate, data)} sources={sources} />,
    )
    expect(getByText(/^Mode: Reference/)).toBeTruthy()
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ seedance2InputMode: expect.anything() }),
    )
  })

  it("does not render the indicator for non-Seedance-2 providers", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseImageToVideoData({ provider: "minimax" })
    const { queryByText } = render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(queryByText(/^Mode:/)).toBeNull()
  })
})

describe("GenerateVideoConfig — Seedance 2 resolved-mode indicator", () => {
  // The unified generate-video node exposes the SAME read-only indicator (no
  // mode chooser, no seedance2InputMode write) — its connection signals come
  // from per-handle sources.

  it("shows a read-only resolved-mode indicator for seedance-2-fast (no toggle, no write)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "seedance-2-fast" })
    const { getByText, queryByRole } = render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    expect(getByText(/^Mode:/)).toBeTruthy()
    expect(getByText(/^Mode: First Frame/)).toBeTruthy()
    expect(queryByRole("button", { name: "Frames" })).toBeNull()
    expect(queryByRole("button", { name: "References" })).toBeNull()
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ seedance2InputMode: expect.anything() }),
    )
  })

  it("resolves to Reference mode when a reference image is connected to imageReferences", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "seedance-2-fast" })
    const sources = [
      sourceInfo({ id: "img1", type: "upload-image", label: "Ref", targetHandle: "imageReferences" }),
    ]
    const { getByText } = render(
      <GenerateVideoConfig {...commonProps(onUpdate, data)} sources={sources} />,
    )
    expect(getByText(/^Mode: Reference/)).toBeTruthy()
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ seedance2InputMode: expect.anything() }),
    )
  })

  it("does not render the indicator for non-Seedance-2 providers", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "minimax" })
    const { queryByText } = render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    expect(queryByText(/^Mode:/)).toBeNull()
  })
})

describe("GenerateVideoConfig — Seedance 2.5 reference task type", () => {
  // The locks follow the RUN: Aspect ratio and Duration lock only while the
  // shared resolver says the declaration holds, read from the clips' lengths
  // the node's price reads (a clip of unknown length counts as the model's
  // longest, so it locks). Each explanation is ONE line, under the select.
  // Nothing rewrites the node's stored ratio or length.
  const CLIP_URL = "https://cdn.example/clip.mp4"
  const STORED = { provider: "seedance-2-5", aspectRatio: "16:9", duration: 5, resolution: "720p" } satisfies Partial<GenerateVideoNodeData>
  const EDIT_LINE = "Edit keeps the video's own shape and length."
  const EXTEND_LINE = "Extend keeps the video's own shape."
  const NOT_APPLIED = `Edit needs a reference video of ${SEEDANCE_EDIT_REF_VIDEO_SEC.min}–${SEEDANCE_EDIT_REF_VIDEO_SEC.max} seconds. This one runs as with Auto.`
  const DEFAULT_LENGTH = MODEL_CATALOG["seedance-2-5"]!.defaultDuration as number
  const EXTEND_AUTO_LINE = `Extend runs at ${DEFAULT_LENGTH} seconds when Duration is Auto.`

  /** A wired reference video whose recorded length is `sec` (undefined = not known). */
  function wireClip(sec: number | undefined) {
    storeGraph.nodes = [
      workflowNode("clip", "upload-video", { label: "Clip", url: CLIP_URL, ...(sec !== undefined ? { generatedResults: [{ url: CLIP_URL, duration: sec }] } : {}) }),
    ]
    storeGraph.edges = [{ id: "e-clip", source: "clip", target: "n1", sourceHandle: "video", targetHandle: "videoReferences" }]
    return [sourceInfo({ id: "clip", type: "upload-video", label: "Clip", targetHandle: "videoReferences" })]
  }

  function open(extra: Record<string, unknown>, clipSec: number | undefined | "none" = 6) {
    const sources = clipSec === "none" ? [] : wireClip(clipSec)
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ ...STORED, ...extra })
    const utils = render(<GenerateVideoConfig {...commonProps(onUpdate, data)} sources={sources} />)
    const ratio = () => utils.getByTestId("aspect-ratio-selector")
    // The length select: the one whose options are the model's lengths in seconds.
    const length = () => utils.container.querySelector('option[value="5"]')!.closest("[data-select-disabled]")!
    const ratioLocked = () => ratio().getAttribute("data-disabled") === "true"
    const lengthLocked = () => length().getAttribute("data-select-disabled") === "true"
    // What the panel WROTE: never an aspect ratio or a length.
    const wroteRatioOrLength = () => onUpdate.mock.calls.some(([u]) => "aspectRatio" in u || "duration" in u)
    return { ...utils, onUpdate, data, ratio, length, ratioLocked, lengthLocked, wroteRatioOrLength }
  }

  it("Edit with a 6 s clip: ratio and length locked, the Edit line once, nothing written", () => {
    const p = open({ referenceTaskType: "edit" }, 6)
    expect(p.getByText("Use the reference video as")).toBeTruthy()
    expect(p.ratioLocked()).toBe(true)
    expect(p.lengthLocked()).toBe(true)
    expect(p.getAllByText(EDIT_LINE)).toHaveLength(1)
    expect(p.queryByText(NOT_APPLIED)).toBeNull()
    expect(p.wroteRatioOrLength()).toBe(false)
  })

  it("Edit: the fixed controls show what the run takes, the clip's shape and its own length (Auto), never the stored 16:9 and 5 s", () => {
    const p = open({ referenceTaskType: "edit" }, 6)
    expect(p.ratio().getAttribute("data-value")).toBe("adaptive")
    expect(p.length().getAttribute("data-value")).toBe(String(VIDEO_DURATION_AUTO))
    // The Auto it shows is explained as Seedance 2.5 holds and settles it.
    expect(p.getByText(/^Auto: the model picks the length/)).toBeTruthy()
    expect(p.wroteRatioOrLength()).toBe(false)
  })

  // Its menu offers no Auto, so the generic Auto line (a hold refunded down to
  // the delivered length, which a 2.6 Flash edit is not) never shows on it.
  it("Seedance 2.6 Flash edit: Adaptive and Auto though its menu lists no Auto, and no generic Auto line", () => {
    const p = open({ provider: "seedance-2-6-flash", referenceTaskType: "edit", duration: 8 }, 6)
    expect(p.ratioLocked()).toBe(true)
    expect(p.lengthLocked()).toBe(true)
    expect(p.ratio().getAttribute("data-value")).toBe("adaptive")
    expect(p.length().getAttribute("data-value")).toBe(String(VIDEO_DURATION_AUTO))
    expect(p.getAllByText(EDIT_LINE)).toHaveLength(1)
    expect(p.queryByText(/^Auto: the model picks the length/)).toBeNull()
    expect(p.wroteRatioOrLength()).toBe(false)
  })

  it("a Seedance 2.5 edit at a stored Auto keeps the Auto line, which describes how its edit is held and settled", () => {
    const p = open({ referenceTaskType: "edit", duration: VIDEO_DURATION_AUTO }, 6)
    expect(p.getAllByText(EDIT_LINE)).toHaveLength(1)
    expect(p.getByText(/^Auto: the model picks the length/)).toBeTruthy()
    expect(p.length().getAttribute("data-value")).toBe(String(VIDEO_DURATION_AUTO))
  })

  // The other models whose Edit runs by the same rule (`resolveSeedanceTaskType`:
  // "adaptive" and Auto) and is held as the Auto line says: an Auto edit whose
  // length follows its clip (held at the longest clip rounded up plus a
  // second, charged what it delivers). Only Seedance 2.6 Flash's edit is
  // charged its source clip whatever comes back, and its menu offers no Auto.
  for (const provider of ["seedance-2-5-flash", "happywan", "happywan-prime"]) {
    it(`${provider} edit: Adaptive and Auto, fixed, with the Edit line and the Auto line its hold makes true`, () => {
      expect(supportsAutoVideoDuration(provider)).toBe(true)
      expect(refVideoRunRendersRequestedLength(provider, "edit")).toBe(false)
      const p = open({ provider, referenceTaskType: "edit" }, 6)
      expect(p.ratioLocked()).toBe(true)
      expect(p.lengthLocked()).toBe(true)
      expect(p.ratio().getAttribute("data-value")).toBe("adaptive")
      expect(p.length().getAttribute("data-value")).toBe(String(VIDEO_DURATION_AUTO))
      expect(p.getAllByText(EDIT_LINE)).toHaveLength(1)
      expect(p.getByText(/^Auto: the model picks the length/)).toBeTruthy()
      expect(p.wroteRatioOrLength()).toBe(false)
    })
  }

  it("Edit with a clip of unknown length locks too (the price assumes the same)", () => {
    const p = open({ referenceTaskType: "edit" }, undefined)
    expect(p.ratioLocked()).toBe(true)
    expect(p.lengthLocked()).toBe(true)
    expect(p.getAllByText(EDIT_LINE)).toHaveLength(1)
  })

  it("Edit with a 3 s clip: the run is not an edit — editable, the not-applied line once, priced at the stored length", () => {
    const p = open({ referenceTaskType: "edit" }, 3)
    expect(p.ratioLocked()).toBe(false)
    expect(p.lengthLocked()).toBe(false)
    expect(p.getAllByText(NOT_APPLIED)).toHaveLength(1)
    expect(NOT_APPLIED).toContain("4")
    expect(NOT_APPLIED).toContain("30")
    expect(p.queryByText(EDIT_LINE)).toBeNull()
    expect(p.wroteRatioOrLength()).toBe(false)
    // The run estimate (and the node's pill, generate-video-node.test.tsx) name the stored length's row.
    const node = workflowNode("n1", "generate-video", p.data)
    expect(getModelIdentifier(node, storeGraph.edges, [...storeGraph.nodes, node])).toBe(
      videoGenerationCreditId({ provider: "seedance-2-5", duration: 5, nodeType: "image-to-video", resolution: "720p", hasVideoRef: true }),
    )
  })

  it("Extend: only the ratio is locked, the Extend line once", () => {
    const p = open({ referenceTaskType: "extend" })
    expect(p.ratioLocked()).toBe(true)
    expect(p.lengthLocked()).toBe(false)
    // The fixed ratio shows the clip's shape; the length stays the stored one.
    expect(p.ratio().getAttribute("data-value")).toBe("adaptive")
    expect(p.length().getAttribute("data-value")).toBe(String(STORED.duration))
    expect(p.getAllByText(EXTEND_LINE)).toHaveLength(1)
    expect(p.queryByText(EDIT_LINE)).toBeNull()
    expect(p.queryByText(EXTEND_AUTO_LINE)).toBeNull()
    expect(p.wroteRatioOrLength()).toBe(false)
  })

  it("Extend with Duration on Auto says the length that runs, in place of the Auto hint; the stored Auto stays", () => {
    const p = open({ referenceTaskType: "extend", duration: VIDEO_DURATION_AUTO })
    expect(p.getAllByText(EXTEND_AUTO_LINE)).toHaveLength(1)
    expect(p.queryByText(/^Auto: the model picks the length/)).toBeNull()
    expect(p.length().getAttribute("data-value")).toBe(String(VIDEO_DURATION_AUTO))
    expect(p.wroteRatioOrLength()).toBe(false)
    p.unmount()
    // Auto without Extend keeps the ordinary Auto hint.
    const q = open({ duration: VIDEO_DURATION_AUTO })
    expect(q.queryByText(EXTEND_AUTO_LINE)).toBeNull()
    expect(q.getByText(/^Auto: the model picks the length/)).toBeTruthy()
  })

  it("Extend at a stored Auto with a Duration wired in from a Settings node: no Extend line (the panel shows the wired length)", () => {
    // The panel inside the scope the settings panel opens it in, with or
    // without a Duration node on the Settings input.
    const openScoped = (wiredSeconds: number | undefined) => {
      const sources = wireClip(6)
      if (wiredSeconds !== undefined) {
        storeGraph.nodes = [...storeGraph.nodes, { id: "len", type: "duration", position: { x: 0, y: 0 }, data: { label: "Length", seconds: wiredSeconds } }]
        storeGraph.edges = [...storeGraph.edges, { id: "e-len", source: "len", target: "n1", targetHandle: "settings" }]
      }
      const data = baseGenerateVideoData({ ...STORED, referenceTaskType: "extend", duration: VIDEO_DURATION_AUTO })
      return render(
        <WiredSettingsScope nodeId="n1" nodeType="generate-video" data={data}>
          <GenerateVideoConfig {...commonProps(vi.fn<OnUpdate>(), data)} sources={sources} />
        </WiredSettingsScope>,
      )
    }
    const wiredLength = (MODEL_CATALOG["seedance-2-5"]!.durations as number[]).find((d) => !isAutoVideoDuration(d) && d !== DEFAULT_LENGTH)!
    const wired = openScoped(wiredLength)
    expect(wired.queryByText(EXTEND_AUTO_LINE)).toBeNull()
    wired.unmount()
    // No Duration wired: the line is there, as before.
    storeGraph.nodes = []
    storeGraph.edges = []
    expect(openScoped(undefined).getAllByText(EXTEND_AUTO_LINE)).toHaveLength(1)
  })

  it("Edit, then back to Auto: the stored ratio and length are shown and editable", () => {
    const p = open({ referenceTaskType: "edit" })
    expect(p.ratioLocked()).toBe(true)
    p.rerender(<GenerateVideoConfig {...commonProps(p.onUpdate, baseGenerateVideoData({ ...STORED }))} sources={wireClip(6)} />)
    expect(p.ratioLocked()).toBe(false)
    expect(p.lengthLocked()).toBe(false)
    expect(p.ratio().getAttribute("data-value")).toBe(STORED.aspectRatio)
    expect(p.length().getAttribute("data-value")).toBe(String(STORED.duration))
    expect(p.queryByText(EDIT_LINE)).toBeNull()
    expect(p.wroteRatioOrLength()).toBe(false)
  })

  it("Auto and A reference lock nothing and say nothing", () => {
    for (const extra of [{}, { referenceTaskType: "reference" }]) {
      const p = open(extra)
      expect(p.ratioLocked()).toBe(false)
      expect(p.lengthLocked()).toBe(false)
      for (const line of [EDIT_LINE, EXTEND_LINE, NOT_APPLIED]) expect(p.queryByText(line)).toBeNull()
      p.unmount()
    }
  })

  it("with no reference video the select is gone, nothing is locked, and the stored choice is kept", () => {
    const p = open({ referenceTaskType: "edit" }, "none")
    expect(p.queryByText("Use the reference video as")).toBeNull()
    expect(p.ratioLocked()).toBe(false)
    expect(p.lengthLocked()).toBe(false)
    expect(p.queryByText(NOT_APPLIED)).toBeNull()
    expect(p.onUpdate.mock.calls.some(([u]) => "referenceTaskType" in u)).toBe(false)
  })

  it("with Draft on, the select is enabled and locks and explains exactly as with Draft off (a draft declares as any run)", () => {
    const cases: Array<[Record<string, unknown>, number]> = [
      [{ referenceTaskType: "edit" }, 6],
      [{ referenceTaskType: "edit" }, 3],
      [{ referenceTaskType: "extend" }, 6],
      [{ referenceTaskType: "extend", duration: VIDEO_DURATION_AUTO }, 6],
      [{ referenceTaskType: "reference" }, 6],
    ]
    const seen = (p: ReturnType<typeof open>) => ({
      // The task type select: the one whose options are its four choices.
      selectDisabled: p.getByText("The video to edit").closest("[data-select-disabled]")!.getAttribute("data-select-disabled") === "true",
      ratioLocked: p.ratioLocked(),
      lengthLocked: p.lengthLocked(),
      lines: [EDIT_LINE, EXTEND_LINE, NOT_APPLIED, EXTEND_AUTO_LINE].filter((line) => p.queryByText(line) !== null),
      wroteTaskType: p.onUpdate.mock.calls.some(([u]) => "referenceTaskType" in u),
      wroteRatioOrLength: p.wroteRatioOrLength(),
    })
    for (const [extra, clipSec] of cases) {
      const off = open({ ...extra, resolution: "480p" }, clipSec)
      const withoutDraft = seen(off)
      off.unmount()
      const on = open({ ...extra, draft: true, resolution: "480p" }, clipSec)
      expect(seen(on), JSON.stringify({ extra, clipSec })).toStrictEqual(withoutDraft)
      expect(withoutDraft.selectDisabled).toBe(false)
      on.unmount()
    }
  })

  it("is not offered on a model that takes no task type, and the panel clears a stale value", () => {
    const p = open({ provider: "seedance-2", referenceTaskType: "edit" })
    expect(p.queryByText("Use the reference video as")).toBeNull()
    expect(p.ratioLocked()).toBe(false)
    expect(p.onUpdate).toHaveBeenCalledWith(expect.objectContaining({ referenceTaskType: undefined }))
  })
})

// =============================================================================
// TextToVideoConfig
// =============================================================================

describe("TextToVideoConfig — provider-snap useEffect", () => {
  // Regression: same duration-snap gap as ImageToVideoConfig.
  it("snaps duration when invalid for new provider", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseTextToVideoData({ provider: "minimax", duration: 10 })
    render(<TextToVideoConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.duration).toBe(6)
  })

  it("snaps invalid resolution to first valid for the current provider", () => {
    // veo3_lite supports 720p, 1080p. Stale "480p" snaps to "720p".
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseTextToVideoData({ provider: "veo3_lite", resolution: "480p" })
    render(<TextToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: "720p" }))
  })

  it("clears resolution when provider has no resolution lever", () => {
    // minimax has no resolution entry.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseTextToVideoData({ provider: "minimax", resolution: "1080p" })
    render(<TextToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: undefined }))
  })

  it("preserves valid resolution for current provider", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseTextToVideoData({ provider: "veo3_lite", resolution: "1080p" })
    render(<TextToVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ resolution: expect.anything() }),
    )
  })
})

describe("ImageToVideoConfig / TextToVideoConfig — a stale Seedance 2.5 reference task type", () => {
  // The legacy panels show no "Use the reference video as" select, but both run
  // engines honour the stored value on these node types, so their provider
  // snap clears it on a model that takes none (as Generate Video's does).
  // Each case draws its own panel, so its data and its props stay one type.
  it.each<[string, (onUpdate: OnUpdate, data: LegacyVideoPanelData) => ReactElement]>([
    ["Image to Video", (onUpdate, data) => <ImageToVideoConfig {...commonProps(onUpdate, baseImageToVideoData(data))} />],
    ["Text to Video", (onUpdate, data) => <TextToVideoConfig {...commonProps(onUpdate, baseTextToVideoData(data))} />],
  ])("%s: kept on Seedance 2.5, cleared on a switch to a model that takes none", (_name, panel) => {
    const onUpdate = vi.fn<OnUpdate>()
    const wroteTaskType = () => onUpdate.mock.calls.some(([u]) => "referenceTaskType" in u)
    const on25: LegacyVideoPanelData = { provider: "seedance-2-5", referenceTaskType: "edit" }
    const { rerender } = render(panel(onUpdate, on25))
    expect(wroteTaskType()).toBe(false)
    rerender(panel(onUpdate, { ...on25, provider: "seedance-2" }))
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ referenceTaskType: undefined }))
  })
})

// =============================================================================
// LipSyncConfig
// =============================================================================

describe("LipSyncConfig — provider-snap useEffect", () => {
  it("clears resolution when switching to a Replicate provider (no resolution lever)", () => {
    // latentsync is Replicate; resolution lever doesn't apply.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider: "latentsync", resolution: "720p" })
    render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: undefined }))
  })

  it("clears resolution for a fal provider — sync-lipsync-v3 is NOT KIE (audit fix)", () => {
    // sync-lipsync-v3 is fal; without the FAL_LIP_SYNC_PROVIDERS exclusion in
    // isKie it would render the KIE resolution dropdown + persist a stale
    // data.resolution the lip-sync route's Zod enum rejects.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider: "sync-lipsync-v3", resolution: "720p" })
    render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: undefined }))
  })

  it("snaps 1080p to 720p for non-seedance KIE provider", () => {
    // kling-avatar (KIE, no 1080p support) — 1080p invalid, must snap.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider: "kling-avatar", resolution: "1080p" })
    render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: "720p" }))
  })

  it("preserves 1080p for seedance-2 (supports 1080p)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider: "seedance-2", resolution: "1080p" })
    render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ resolution: expect.anything() }),
    )
  })

  it("preserves 720p for kling-avatar (valid value)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider: "kling-avatar", resolution: "720p" })
    render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ resolution: expect.anything() }),
    )
  })

  // A saved node on a model retired from Lip Sync (decided 2026-11-12): the
  // panel says so and offers the models that run; nothing is rewritten under
  // it — not its model, not its other settings.
  // Deliberately not providers the type lists: retired models a saved node can still carry.
  it.each(["wav2lip", "video-retalking", "sadtalker"] as unknown as LipSyncData["provider"][])("a saved node on retired %s: shows it, offers the running models, rewrites nothing", (provider) => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider, resolution: "1080p", pads: "0 10 0 0", enhancer: "gfpgan" })
    const { container, getByRole } = render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(getByRole("alert").textContent).toMatch(/is no longer available for Lip Sync\. Pick another Lip Sync model\./)
    const offered = [...container.querySelectorAll("option")].map((o) => o.getAttribute("value"))
    expect(offered).toContain("latentsync")
    expect(offered).toContain("kling-avatar")
    for (const retired of ["wav2lip", "video-retalking", "sadtalker"]) expect(offered).not.toContain(retired)
    // The menu shows no running model as chosen.
    expect(container.querySelector("[data-value]")?.getAttribute("data-value")).toBe("")
  })

  it("snaps stale 1080p to 720p for seedance-2-fast (no fast 1080p SKU)", () => {
    // seedance-2-fast is 480p/720p only — a stale 1080p must snap to the default 720p.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider: "seedance-2-fast", resolution: "1080p" })
    render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ resolution: "720p" }),
    )
  })

  it("clears 1.5's 1080p, fast mode and seed on a node switched to OmniHuman 2.0 (it takes none of them)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider: "omnihuman-2-0", resolution: "1080p", fastMode: true, seed: 42 })
    render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith({ resolution: undefined, fastMode: undefined, seed: undefined })
  })

  it("keeps OmniHuman 1.5's 1080p, fast mode and seed", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseLipSyncData({ provider: "omnihuman-1-5", resolution: "1080p", fastMode: true, seed: 42 })
    render(<LipSyncConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalled()
  })
})

// =============================================================================
// GenerateVideoConfig — unified i2v + t2v config panel (Task 7.2)
// =============================================================================

describe("GenerateVideoConfig — provider-snap useEffect", () => {
  it("snaps duration when invalid for current provider (minimax → 6)", () => {
    // minimax supports [6] only — stale duration=10 must snap to 6.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "minimax", duration: 10 })
    render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.duration).toBe(6)
  })

  it("snaps invalid resolution to first valid for the current provider (veo3_lite 480p → 720p)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "veo3_lite", resolution: "480p" })
    render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: "720p" }))
  })

  it("clears resolution when provider has no resolution lever (minimax)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "minimax", resolution: "1080p" })
    render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ resolution: undefined }))
  })

  it("preserves resolution when valid for the current provider (veo3_lite + 1080p)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "veo3_lite", resolution: "1080p" })
    render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    expect(onUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({ resolution: expect.anything() }),
    )
  })

  it("shows the size Wan 2.6 renders when none is named: 1080p from text, 720p from a wired frame", () => {
    const shown = (...handles: string[]) => {
      const edges = handles.map((targetHandle) => ({ id: "f", source: "img1", target: "n1", targetHandle }))
      const nodes = [workflowNode("img1", "upload-image", { label: "Photo", url: "https://cdn.example/a.png" })]
      const { container, unmount } = render(<GenerateVideoConfig {...commonProps(vi.fn<OnUpdate>(), baseGenerateVideoData({ provider: "wan-i2v" }))} edges={edges} nodes={nodes} />)
      const value = container.querySelector('option[value="1080p"]')?.closest("[data-value]")?.getAttribute("data-value")
      unmount()
      return value
    }
    expect(shown()).toBe("1080p")
    expect(shown("startFrame")).toBe("720p")
  })

  it("renders without crashing for t2v-only providers in the unified picker (grok)", () => {
    // `grok` only appears in VIDEO_T2V_MODELS; verify GenerateVideoConfig (which
    // uses VIDEO_GEN_MODELS = i2v ∪ t2v) still mounts and reads its provider.
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "grok", duration: 6 })
    expect(() => render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)).not.toThrow()
  })

  it("Grok Imagine: an unset size shows the one its pictures make it render, and is not written to the node", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const props = commonProps(onUpdate, baseGenerateVideoData({ provider: "grok-i2v", duration: 6, resolution: undefined }))
    const wired: WorkflowEdge[] = [{ id: "e", source: "pic", target: "n1", targetHandle: "startFrame" }]
    const shown = (edges: WorkflowEdge[], url?: string) =>
      render(<GenerateVideoConfig {...props} edges={edges} nodes={[workflowNode("pic", "upload-image", { label: "Photo", url })]} />)
        .container.querySelector('option[value="480p"]')?.closest("[data-value]")?.getAttribute("data-value")
    expect(shown([])).toBe("720p")
    expect(shown(wired)).toBe("720p")
    expect(shown(wired, "https://cdn.example/a.png")).toBe("480p")
    expect(mergedUpdates(onUpdate)).not.toHaveProperty("resolution")
  })

  it("renders without crashing for i2v-only providers (kling-master)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "kling-master", duration: 5 })
    expect(() => render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)).not.toThrow()
  })
})

/** The selects whose every option is one of `values`: a model's size control, or its length control. */
const selectsOf = (container: HTMLElement, values: readonly string[]) =>
  [...container.querySelectorAll<HTMLElement>("[data-value]")].filter((select) => {
    const options = [...select.querySelectorAll("option")].map((o) => o.getAttribute("value") ?? "")
    return options.length > 0 && options.every((v) => values.includes(v))
  })
const optionsOf = (select: HTMLElement | undefined) => [...(select?.querySelectorAll("option") ?? [])].map((o) => o.getAttribute("value"))
const choose = (select: HTMLElement | undefined, value: string) => fireEvent.click(select!.querySelector(`option[value="${value}"]`)!)

/**
 * Every model: the panel has one size control when the model has several sizes,
 * and its size and length controls show the clip the run renders and is charged
 * for, from text and from a picture, whatever the node stores. What the panel
 * writes as it opens leaves that clip as it was. A new model whose sizes no
 * block of the panel shows fails here.
 */
describe("GenerateVideoConfig — the size and the length shown are the ones that run", () => {
  const PHOTO = [workflowNode("pic", "upload-image", { label: "Photo", url: "https://cdn.example/a.png" })]
  const FRAME: WorkflowEdge[] = [{ id: "e", source: "pic", target: "n1", targetHandle: "startFrame" }]
  const STORED: ReadonlyArray<Record<string, unknown>> = [{}, { resolution: "1080p", duration: 7 }, { resolution: "480p", duration: "10" }, { resolution: "4k", duration: 90 }, { resolution: "512P", duration: 6 }, { resolution: "", duration: 0 }]
  const panel = (data: Record<string, unknown>, start: "text" | "frame", onUpdate = vi.fn<OnUpdate>()) =>
    render(<GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData({ duration: undefined, ...data } as Partial<GenerateVideoNodeData>))} nodes={start === "frame" ? PHOTO : []} edges={start === "frame" ? FRAME : []} />)

  // Kling 3.0 opens its own studio panel.
  it.each(VIDEO_GEN_MODELS.map((m) => m.value).filter((p) => p !== "kling-3.0"))("%s", (provider) => {
    const sizes = (getVideoResolutionOptions(provider) ?? []).map((o) => o.value)
    const lengths = (VIDEO_DURATION_OPTIONS[provider] ?? []).map((o) => String(o.value))
    for (const start of ["text", "frame"] as const) for (const stored of STORED) {
      const lane = generateVideoQuoteLane(provider, start)
      const clipOf = (node: Record<string, unknown>) => [videoRunSize(provider, lane, node), videoRunLength(provider, lane, node)] as const
      const [size, seconds] = clipOf(stored)
      const onUpdate = vi.fn<OnUpdate>()
      const { container, unmount } = panel({ provider, ...stored }, start, onUpdate)
      const at = `${start} ${JSON.stringify(stored)}`
      expect(clipOf({ ...stored, ...mergedUpdates(onUpdate) }), `${at}: once opened`).toEqual([size, seconds])
      const shown = selectsOf(container, [...sizes, size ?? ""]).map((s) => s.dataset.value)
      // A model with one size may show it or not.
      if (sizes.length > 1 || shown.length > 0) expect(shown, `${at}: size`).toEqual([size])
      if (lengths.length > 1) expect(selectsOf(container, [...lengths, String(seconds)]).map((s) => s.dataset.value), `${at}: length`).toEqual([String(seconds)])
      unmount()
    }
  })

  it("a node that names no model shows the clip its strip and its price name: 4 s at 480p, or what it stores", () => {
    const shown = (data: Record<string, unknown>) => {
      const onUpdate = vi.fn<OnUpdate>()
      const { container, unmount } = panel(data, "text", onUpdate)
      const values = [selectsOf(container, ["480p", "720p"]), selectsOf(container, VIDEO_DURATION_OPTIONS["seedance-2-fast"]!.map((o) => String(o.value)))].map(([select]) => select?.dataset.value)
      unmount()
      return { values, written: mergedUpdates(onUpdate) }
    }
    for (const provider of [undefined, ""]) {
      expect(shown({ provider }), JSON.stringify(provider)).toEqual({ values: ["480p", "4"], written: {} })
      expect(shown({ provider, resolution: "720p", duration: 10 }).values, JSON.stringify(provider)).toEqual(["720p", "10"])
    }
    expect(shown({ provider: "seedance-2-fast" }).values).toEqual(["480p", String(videoRunLength("seedance-2-fast", "text-to-video", {}))])
  })

  it("a stored Auto length on a model that has none is its default, 10 s on LTX 2.5 Fast, before and after it is opened", () => {
    const moved: string[] = []
    for (const { value: provider } of VIDEO_GEN_MODELS) for (const start of ["text", "frame"] as const) {
      if (supportsAutoVideoDuration(provider) || provider === "kling-3.0") continue
      const stored = { provider, duration: -1 }
      const onUpdate = vi.fn<OnUpdate>()
      panel(stored, start, onUpdate).unmount()
      const [before, after] = [stored, { ...stored, ...mergedUpdates(onUpdate) }].map((node) => videoRunLength(provider, generateVideoQuoteLane(provider, start), node))
      if (after !== before) moved.push(`${provider} from ${start}: ran ${before} s, runs ${after} s once opened`)
    }
    expect(moved).toEqual([])
    expect(videoRunLength("ltx-2.5-fast", "text-to-video", { duration: -1 })).toBe(10)
  })

  it("Wan 2.7 has its size control, 720p and 1080p, as the run strip", () => {
    const [size] = selectsOf(panel({ provider: "wan-2.7-i2v" }, "text").container, ["720p", "1080p"])
    expect([size?.dataset.value, optionsOf(size)]).toEqual(["1080p", ["720p", "1080p"]])
  })

  it("Hailuo 02 Standard offers 512P from a picture only, and shows the 768P a stored one renders from text", () => {
    const sizeControl = (start: "text" | "frame") => {
      const { container, unmount } = panel({ provider: "hailuo-standard", resolution: "512P" }, start)
      const [size] = selectsOf(container, ["512P", "768P"])
      const shown = [size?.dataset.value, optionsOf(size)]
      unmount()
      return shown
    }
    expect(sizeControl("text")).toEqual(["768P", ["768P"]])
    expect(sizeControl("frame")).toEqual(["512P", ["512P", "768P"]])
  })

  it("opening keeps a size only one start renders: 1080p on Grok Imagine from text, 512P on Hailuo 02 Standard from a picture", () => {
    const opened = (stored: Record<string, unknown>, start: "text" | "frame") => {
      const onUpdate = vi.fn<OnUpdate>()
      panel(stored, start, onUpdate).unmount()
      return { ...stored, ...mergedUpdates(onUpdate) }.resolution
    }
    expect(opened({ provider: "grok-i2v", resolution: "1080p", duration: 6 }, "text")).toBe("1080p")
    expect(opened({ provider: "hailuo-standard", resolution: "512P", duration: 6 }, "frame")).toBe("512P")
  })

  it("LTX 2.3 Fast: 14 s, then a size that makes 10 s at most, then 14 s again is 14 s at 1080p", () => {
    const LENGTHS = ["6", "8", "10", "12", "14", "16", "18", "20"]
    const onUpdate = vi.fn<OnUpdate>()
    const view = panel({ provider: "ltx-2.3-fast", resolution: "1080p", duration: 14 }, "text", onUpdate)
    choose(selectsOf(view.container, ["1080p", "2k", "4k"])[0], "4k")
    expect(onUpdate).toHaveBeenLastCalledWith({ resolution: "4k" })
    view.rerender(<GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData({ provider: "ltx-2.3-fast", resolution: "4k", duration: 14, fps: 50 } as Partial<GenerateVideoNodeData>))} nodes={[]} edges={[]} />)
    const [length] = selectsOf(view.container, LENGTHS)
    expect(length?.dataset.value).toBe("10")
    choose(length, "14")
    expect(onUpdate).toHaveBeenLastCalledWith({ duration: 14, resolution: "1080p", fps: 25 })
    // A length the size makes leaves the size as it is.
    choose(length, "8")
    expect(onUpdate).toHaveBeenLastCalledWith({ duration: 8 })
  })

  it("LTX 2.3 Fast: opening the panel on a saved 16 s at 4k keeps the size, and a longer length picked there moves it to 1080p", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const view = panel({ provider: "ltx-2.3-fast", resolution: "4k", duration: 16 }, "text", onUpdate)
    expect(mergedUpdates(onUpdate)).toEqual({ duration: 10 })
    const repaint = (duration: number) => view.rerender(<GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData({ provider: "ltx-2.3-fast", resolution: "4k", duration } as Partial<GenerateVideoNodeData>))} nodes={[]} edges={[]} />)
    repaint(10)
    onUpdate.mockClear()
    repaint(14)
    expect(mergedUpdates(onUpdate)).toMatchObject({ resolution: "1080p" })
  })
})

describe("GenerateVideoProConfig — the size shown is the one that runs", () => {
  const SIZES = [...new Set(GVP_PROVIDERS.flatMap((m) => (getVideoResolutionOptions(m.value) ?? []).map((o) => o.value)))]
  const opened = (provider: string, resolution: string | undefined) => {
    const onUpdate = vi.fn<OnUpdate>()
    const { container, unmount } = render(<GenerateVideoProConfig {...commonProps(onUpdate, { label: "Generate Video Pro", prompt: "", duration: 8, fieldMappings: {}, provider, resolution } as unknown as GenerateVideoProNodeData)} />)
    const [size] = selectsOf(container, (gvpVideoResolutionOptions(provider) ?? []).map((o) => o.value))
    const seen = { shown: size?.dataset.value, stored: { resolution, ...mergedUpdates(onUpdate) }.resolution }
    unmount()
    return seen
  }

  it.each(GVP_PROVIDERS.map((m) => m.value))("%s: opening it leaves the size its run renders as it was", (provider) => {
    const listed = (getVideoResolutionOptions(provider) ?? []).map((o) => o.value)
    for (const resolution of [undefined, ...SIZES]) {
      const runs = gvpRenderResolution(provider, resolution ?? "720p")
      const { shown, stored } = opened(provider, resolution)
      if (shown !== undefined) expect(shown, `${resolution}: shown`).toBe(runs)
      expect(gvpRenderResolution(provider, stored ?? "720p"), `${resolution}: once opened`).toBe(runs)
      // A size the model lists is never rewritten, whatever tier it runs as.
      if (resolution === undefined || listed.includes(resolution)) expect(stored, `${resolution}: stored`).toBe(resolution)
    }
  })

  it("Seedance 2 Fast with a stored 1080p runs, shows and stores 720p", () => {
    expect(opened("seedance-2-fast", "1080p")).toEqual({ shown: "720p", stored: "720p" })
  })
})

// Seedance v1 (Lite, Pro) renders 480p from an image and 720p from text when no
// resolution is set, and is priced at the one it renders: the panel shows that one.
describe("GenerateVideoConfig — Seedance v1's unset resolution follows the pictures wired in", () => {
  const upload = (id: string, url: string) => workflowNode(id, "upload-image", { label: "Photo", url })
  const shownWith = (nodes: WorkflowNode[], provider: "bytedance-lite" | "bytedance-pro", ...handles: string[]) => {
    const edges: WorkflowEdge[] = handles.map((targetHandle, i) => ({ id: `e${i}`, source: `s${i}`, target: "n1", targetHandle }))
    const data = baseGenerateVideoData({ provider, resolution: undefined })
    const { container, unmount } = render(<GenerateVideoConfig {...commonProps(vi.fn<OnUpdate>(), data)} nodes={nodes} edges={edges} />)
    // The resolution select: the one that offers 1080p.
    const value = container.querySelector('option[value="1080p"]')!.closest("[data-value]")!.getAttribute("data-value")
    unmount()
    return value
  }
  const shown = (provider: "bytedance-lite" | "bytedance-pro", ...handles: string[]) =>
    shownWith(handles.map((_, i) => upload(`s${i}`, "https://cdn.example/a.png")), provider, ...handles)

  it.each(["bytedance-lite", "bytedance-pro"] as const)("%s: 720p from text, 480p once a start or end frame is wired", (provider) => {
    expect(shown(provider)).toBe("720p")
    expect(shown(provider, "imageReferences")).toBe("720p")
    expect(shown(provider, "startFrame")).toBe("480p")
    expect(shown(provider, "endFrame")).toBe("480p")
  })

  it("an upload with no file is no picture: 720p, the run from text, until it has one", () => {
    expect(shownWith([upload("s0", "")], "bytedance-pro", "startFrame")).toBe("720p")
    expect(shownWith([upload("s0", "https://cdn.example/a.png")], "bytedance-pro", "startFrame")).toBe("480p")
  })
})

// =============================================================================
// Wan 3.0 + Gemini Omni Flash — render == billed defaults
// =============================================================================
// Wan 3.0's catalog `resolutions` are ASCENDING (480p first), but its BARE
// credit identifier — and `runWan3`'s own wire default — are the 5s @ 720p
// tier. If the panel persisted `opts[0]` the node would carry 480p while the
// badge quoted (and the runner rendered) 720p. These pin the explicit persist.
//
// Gemini Omni Flash inherits the family branches from `isGeminiOmniProvider`;
// before that swap it fell through to the generic path and showed the 4s
// dropdown default while the credit id and the KIE payload both used 8s.

describe("GenerateVideoConfig — Wan 3 / Gemini Omni Flash defaults", () => {
  const optionValues = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll("option")).map((o) => o.getAttribute("value") ?? "")

  for (const provider of ["wan-3", "wan-3-prime"] as const) {
    it(`${provider}: persists duration 5 + resolution "720p" + aspectRatio "adaptive" when all are unset`, () => {
      const onUpdate = vi.fn<OnUpdate>()
      const data = baseGenerateVideoData({ provider, duration: undefined, resolution: undefined, aspectRatio: undefined })
      render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
      const merged: Record<string, unknown> = mergedUpdates(onUpdate)
      expect(merged.duration).toBe(5)
      expect(merged.resolution).toBe("720p")
      // The backend DAG path fills "adaptive" for an untouched Wan node, so the
      // panel must too — otherwise a single-node run and a workflow run submit
      // different aspect ratios for the same untouched node.
      expect(merged.aspectRatio).toBe("adaptive")
    })

    it(`${provider}: an UNSUPPORTED resolution lands on 720p, not opts[0] (480p)`, () => {
      // Same rule the shared credit identifier applies: unsupported and omitted
      // both collapse to the declared 720p default, so a stale "2K" carried in
      // from minimax-h3 must not silently become the cheapest 480p tier.
      const onUpdate = vi.fn<OnUpdate>()
      const data = baseGenerateVideoData({ provider, duration: 5, resolution: "2K" })
      render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
      const merged: Record<string, unknown> = mergedUpdates(onUpdate)
      expect(merged.resolution).toBe("720p")
    })

    it(`${provider}: preserves an explicitly picked valid resolution (480p)`, () => {
      const onUpdate = vi.fn<OnUpdate>()
      const data = baseGenerateVideoData({ provider, duration: 8, resolution: "480p" })
      render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
      for (const [u] of onUpdate.mock.calls) {
        expect("resolution" in u).toBe(false)
      }
    })

    it(`${provider}: preserves "adaptive" (its catalog default ratio)`, () => {
      const onUpdate = vi.fn<OnUpdate>()
      const data = baseGenerateVideoData({ provider, duration: 5, resolution: "720p", aspectRatio: "adaptive" })
      render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
      for (const [u] of onUpdate.mock.calls) {
        expect("aspectRatio" in u).toBe(false)
      }
    })

    it(`${provider}: renders its own resolution lever (the isWan3 block exists)`, () => {
      // GenerateVideoConfigImpl has NO generic resolution control — every
      // family owns a bespoke block. Without one, Wan 3 would ship with no
      // resolution UI at all and every run would take the wire default.
      const { container } = render(
        <GenerateVideoConfig {...commonProps(vi.fn<OnUpdate>(), baseGenerateVideoData({ provider, duration: 5, resolution: "720p" }))} />,
      )
      const values = optionValues(container)
      expect(values).toEqual(expect.arrayContaining(["480p", "720p", "1080p"]))
    })

    it(`${provider}: offers the full contiguous 2-30s duration ladder`, () => {
      const { container } = render(
        <GenerateVideoConfig {...commonProps(vi.fn<OnUpdate>(), baseGenerateVideoData({ provider, duration: 5, resolution: "720p" }))} />,
      )
      const values = optionValues(container)
      for (const d of [2, 5, 15, 30]) expect(values).toContain(String(d))
    })
  }

  it("gemini-omni-flash: persists the 8s default when duration is unset", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "gemini-omni-flash", duration: undefined })
    render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(merged.duration).toBe(8)
  })

  it("gemini-omni-flash: renders the family resolution block from its OWN catalog row", () => {
    // Pins the two hardcoded `"gemini-omni-video"` arguments that used to sit
    // inside this block: the gate alone would render the SIBLING's option list.
    const { container } = render(
      <GenerateVideoConfig
        {...commonProps(vi.fn<OnUpdate>(), baseGenerateVideoData({ provider: "gemini-omni-flash", duration: 8, resolution: "1080p" }))}
      />,
    )
    const values = optionValues(container)
    for (const r of (getVideoResolutionOptions("gemini-omni-flash") ?? [])) {
      expect(values).toContain(r.value)
    }
  })

  it("gemini-omni-flash: preserves a valid 4K resolution", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "gemini-omni-flash", duration: 8, resolution: "4k" })
    render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    for (const [u] of onUpdate.mock.calls) {
      expect("resolution" in u).toBe(false)
    }
  })
})

// =============================================================================
// Aspect-ratio snap on provider switch (adaptive-default safety net)
// =============================================================================
// Seedance 2 defaults aspectRatio to "adaptive" and also exposes the wider
// fixed set (21:9 / 4:3 / 3:4). When a node carrying one of those values is
// switched to a provider whose aspect set lacks it, the fail-safe useEffect
// MUST snap it to that provider's first valid option — otherwise the backend
// route's Zod aspect enum rejects the run at generate-time. The snap reads the
// SAME option source the dropdown renders (getAspectRatiosForVideoModel), so we
// assert against that rather than hardcoding the target ratio.
describe("video configs — aspectRatio snap on provider switch", () => {
  const MINIMAX_FIRST = getAspectRatiosForVideoModel("minimax")[0]!.value

  // Each case draws its own panel, so its data and its props stay one type.
  const cases: Array<[string, (onUpdate: OnUpdate, data: VideoPanelData) => ReactElement]> = [
    ["ImageToVideoConfig", (onUpdate, data) => <ImageToVideoConfig {...commonProps(onUpdate, baseImageToVideoData(data))} />],
    ["TextToVideoConfig", (onUpdate, data) => <TextToVideoConfig {...commonProps(onUpdate, baseTextToVideoData(data))} />],
    ["GenerateVideoConfig", (onUpdate, data) => <GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData(data))} />],
  ]

  for (const [name, panel] of cases) {
    it(`${name}: snaps stale "adaptive" → first valid option when switching to a non-Seedance provider`, () => {
      // minimax has no "adaptive" (only the generic VIDEO_RATIOS fallback /
      // its own catalog set). A defaulted-adaptive Seedance node switched to
      // minimax must snap so the t2v/i2v Zod enum accepts the value.
      const onUpdate = vi.fn<OnUpdate>()
      render(panel(onUpdate, { provider: "minimax", aspectRatio: "adaptive", duration: 5 }))
      const merged: Record<string, unknown> = mergedUpdates(onUpdate)
      expect(merged.aspectRatio).toBe(MINIMAX_FIRST)
      // sanity: the snapped value is actually valid for minimax
      expect(getAspectRatiosForVideoModel("minimax").some((o) => o.value === merged.aspectRatio)).toBe(true)
    })

    it(`${name}: snaps stale "21:9" → first valid option when switching to minimax`, () => {
      const onUpdate = vi.fn<OnUpdate>()
      render(panel(onUpdate, { provider: "minimax", aspectRatio: "21:9", duration: 5 }))
      const merged: Record<string, unknown> = mergedUpdates(onUpdate)
      expect(merged.aspectRatio).toBe(MINIMAX_FIRST)
    })

    it(`${name}: preserves a valid Seedance ratio ("21:9" on seedance-2-fast)`, () => {
      // 21:9 IS valid for Seedance 2 — must not be snapped/cleared.
      const onUpdate = vi.fn<OnUpdate>()
      render(panel(onUpdate, { provider: "seedance-2-fast", aspectRatio: "21:9", duration: 5 }))
      for (const [u] of onUpdate.mock.calls) {
        expect("aspectRatio" in u).toBe(false)
      }
    })

    it(`${name}: leaves aspectRatio untouched when unset (undefined stays undefined)`, () => {
      // An unset value must NOT be snapped — it resolves to the provider's own
      // run default (adaptive for Seedance, undefined for others). Snapping it
      // would persist a value the run-default logic deliberately leaves open.
      const onUpdate = vi.fn<OnUpdate>()
      render(panel(onUpdate, { provider: "minimax", duration: 5, aspectRatio: undefined }))
      for (const [u] of onUpdate.mock.calls) {
        expect("aspectRatio" in u).toBe(false)
      }
    })
  }
})

describe("ImageToVideoConfig / TextToVideoConfig — the size and the length shown are the ones that run", () => {
  const STORED: ReadonlyArray<Record<string, unknown>> = [{}, { duration: undefined }, { resolution: "1080p", duration: 7 }, { resolution: "4k", duration: 16 }, { resolution: "2K", duration: 10 }]
  it.each([
    ["ImageToVideoConfig", "image-to-video", VIDEO_I2V_MODELS, (data: Record<string, unknown>, onUpdate: OnUpdate) => <ImageToVideoConfig {...commonProps(onUpdate, baseImageToVideoData(data as Partial<ImageToVideoData>))} />],
    ["TextToVideoConfig", "text-to-video", VIDEO_T2V_MODELS, (data: Record<string, unknown>, onUpdate: OnUpdate) => <TextToVideoConfig {...commonProps(onUpdate, baseTextToVideoData(data as Partial<TextToVideoData>))} />],
  ] as const)("%s, every model and none, once opened", (_name, lane, models, panel) => {
    const wrong: string[] = []
    for (const provider of [undefined, ...models.map((m) => m.value)]) {
      const model = provider ?? "seedance-2-fast"
      const sizes = (getVideoResolutionOptions(model) ?? []).map((o) => o.value)
      const lengths = (VIDEO_DURATION_OPTIONS[model] ?? []).map((o) => String(o.value))
      for (const stored of STORED) {
        const node = { duration: 5, ...stored, provider }
        const onUpdate = vi.fn<OnUpdate>()
        render(panel(node, onUpdate)).unmount()
        const { container, unmount } = render(panel({ ...node, ...mergedUpdates(onUpdate) }, vi.fn()))
        const [size, seconds] = [videoRunSize(provider, lane, node), videoRunLength(provider, lane, node)]
        // A lever the older panel has no control for shows nothing.
        for (const [name, values, runs] of [["size", sizes, size], ["length", lengths, String(seconds)]] as const) {
          for (const select of values.length > 1 ? selectsOf(container, [...values, runs ?? ""]) : []) {
            if (select.dataset.value !== runs) wrong.push(`${provider} ${JSON.stringify(stored)}: ${name} ${runs}, shown ${select.dataset.value}`)
          }
        }
        unmount()
      }
    }
    expect(wrong).toEqual([])
  })

  it("a node that names no model and stores no length: 4 s", () => {
    for (const panel of [
      <ImageToVideoConfig key="i" {...commonProps(vi.fn(), baseImageToVideoData({ provider: undefined, duration: undefined }))} />,
      <TextToVideoConfig key="t" {...commonProps(vi.fn(), baseTextToVideoData({ provider: undefined, duration: undefined }))} />,
    ]) {
      const { container, unmount } = render(panel)
      expect(selectsOf(container, VIDEO_DURATION_OPTIONS["seedance-2-fast"]!.map((o) => String(o.value))).map((select) => select.dataset.value)).toEqual(["4"])
      unmount()
    }
  })
})

/**
 * Opened on a node, the older panels change neither its clip nor its price: a
 * size or a length the model does not list moves to the one its run makes. The
 * videos a story's scenes are laid out as are such nodes: VEO 3.1 Lite, each as
 * many seconds as its scene, of which it makes 4, 6 or 8.
 */
describe("ImageToVideoConfig / TextToVideoConfig — opening a node keeps the clip its run makes", () => {
  const STORED: ReadonlyArray<Record<string, unknown>> = [{ duration: 7 }, { resolution: "1080p", duration: 7 }, { resolution: "4k", duration: 90 }, { resolution: "2K", duration: 11 }, { resolution: "512P", duration: 1 }]
  it.each([
    ["ImageToVideoConfig", "image-to-video", VIDEO_I2V_MODELS, (onUpdate: OnUpdate, data: Record<string, unknown>) => <ImageToVideoConfig {...commonProps(onUpdate, baseImageToVideoData(data as Partial<ImageToVideoData>))} />],
    ["TextToVideoConfig", "text-to-video", VIDEO_T2V_MODELS, (onUpdate: OnUpdate, data: Record<string, unknown>) => <TextToVideoConfig {...commonProps(onUpdate, baseTextToVideoData(data as Partial<TextToVideoData>))} />],
  ] as const)("%s, every model", (_name, lane, models, panel) => {
    const moved: string[] = []
    for (const { value: provider } of models) for (const stored of STORED) {
      const onUpdate = vi.fn<OnUpdate>()
      render(panel(onUpdate, { provider, ...stored })).unmount()
      const [before, after] = [stored, { ...stored, ...mergedUpdates(onUpdate) }].map((node) => `${videoRunSize(provider, lane, node)} ${videoRunLength(provider, lane, node)} s`)
      if (after !== before) moved.push(`${provider} ${JSON.stringify(stored)}: ran ${before}, runs ${after} once opened`)
    }
    expect(moved).toEqual([])
  })
})

describe("ImageToVideoConfig / TextToVideoConfig — Wan 3.0 parity with the unified panel", () => {
  // `wan-3` / `wan-3-prime` are listed in BOTH VIDEO_I2V_MODELS and
  // VIDEO_T2V_MODELS, so the two dedicated nodes must be able to configure
  // them. Two regressions are pinned here:
  //   1. the generic fail-safe snap wrote `opts[0]` = "480p" — the CHEAPEST
  //      tier — for a stale resolution, while the credit identifier, the DAG
  //      payload fill and `runWan3` all resolve an unset value to 720p. The
  //      snap now routes through the shared `uiResolutionFill`.
  //   2. neither panel had a wan block at all, so the model rendered at wire
  //      defaults with no visible resolution / aspect / audio control.
  const optionValues = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll("option")).map((o) => o.getAttribute("value") ?? "")

  for (const provider of ["wan-3", "wan-3-prime"] as const) {
    it(`${provider}: ImageToVideoConfig snaps a stale resolution to 720p, never opts[0] (480p)`, () => {
      const onUpdate = vi.fn<OnUpdate>()
      const data = baseImageToVideoData({ provider, resolution: "2K" })
      render(<ImageToVideoConfig {...commonProps(onUpdate, data)} />)
      const merged: Record<string, unknown> = mergedUpdates(onUpdate)
      expect(merged.resolution).toBe("720p")
    })

    it(`${provider}: TextToVideoConfig snaps a stale resolution to 720p, never opts[0] (480p)`, () => {
      const onUpdate = vi.fn<OnUpdate>()
      const data = baseTextToVideoData({ provider, resolution: "2K" })
      render(<TextToVideoConfig {...commonProps(onUpdate, data)} />)
      const merged: Record<string, unknown> = mergedUpdates(onUpdate)
      expect(merged.resolution).toBe("720p")
    })

    it(`${provider}: ImageToVideoConfig renders the full resolution ladder`, () => {
      const { container } = render(
        <ImageToVideoConfig {...commonProps(vi.fn<OnUpdate>(), baseImageToVideoData({ provider, resolution: "720p" }))} />,
      )
      expect(optionValues(container)).toEqual(expect.arrayContaining(["480p", "720p", "1080p"]))
    })

    it(`${provider}: TextToVideoConfig renders the full resolution ladder`, () => {
      const { container } = render(
        <TextToVideoConfig {...commonProps(vi.fn<OnUpdate>(), baseTextToVideoData({ provider, resolution: "720p" }))} />,
      )
      expect(optionValues(container)).toEqual(expect.arrayContaining(["480p", "720p", "1080p"]))
    })

    it(`${provider}: both panels preserve an explicitly picked 480p`, () => {
      const panels: Array<(onUpdate: OnUpdate, data: LegacyVideoPanelData) => ReactElement> = [
        (onUpdate, data) => <ImageToVideoConfig {...commonProps(onUpdate, baseImageToVideoData(data))} />,
        (onUpdate, data) => <TextToVideoConfig {...commonProps(onUpdate, baseTextToVideoData(data))} />,
      ]
      for (const panel of panels) {
        const onUpdate = vi.fn<OnUpdate>()
        render(panel(onUpdate, { provider, resolution: "480p" }))
        for (const [u] of onUpdate.mock.calls) {
          expect("resolution" in u).toBe(false)
        }
      }
    })
  }
})

// =============================================================================
// Start/end frame handling — frameFit / frameDelivery fail-safe + indicator
// =============================================================================

describe("GenerateVideoConfig / ImageToVideoConfig — frame handling fail-safe", () => {
  const frame = [sourceInfo({ id: "img1", type: "upload-image", label: "Start", targetHandle: "startFrame" })]

  it("clears frameDelivery on a model with no reference-image support (the lever does not exist)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "kling-turbo", frameDelivery: "reference" })
    render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect("frameDelivery" in merged).toBe(true)
    expect(merged.frameDelivery).toBeUndefined()
  })

  it("preserves frameDelivery on a reference-capable model", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "seedance-2", frameDelivery: "reference" })
    render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    for (const [u] of onUpdate.mock.calls) expect("frameDelivery" in u).toBe(false)
  })

  it("clears a frameFit value the select cannot render (stale / injected), on both panels", () => {
    // Deliberately not a frameFit the type allows: the stale value the panel must clear.
    const STALE_FRAME_FIT = "stretch" as unknown as ImageToVideoData["frameFit"]
    const panels: Array<(onUpdate: OnUpdate, data: VideoPanelData) => ReactElement> = [
      (onUpdate, data) => <GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData(data))} />,
      (onUpdate, data) => <ImageToVideoConfig {...commonProps(onUpdate, baseImageToVideoData(data))} />,
    ]
    for (const panel of panels) {
      const onUpdate = vi.fn<OnUpdate>()
      render(panel(onUpdate, { provider: "seedance-2-5", frameFit: STALE_FRAME_FIT }))
      const merged: Record<string, unknown> = mergedUpdates(onUpdate)
      expect("frameFit" in merged).toBe(true)
      expect(merged.frameFit).toBeUndefined()
    }
  })

  it("leaves both fields alone when unset", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData({ provider: "kling-turbo" }))} />)
    for (const [u] of onUpdate.mock.calls) {
      expect("frameFit" in u).toBe(false)
      expect("frameDelivery" in u).toBe(false)
    }
  })

  it("mounts the controls only while a frame is wired", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const data = baseGenerateVideoData({ provider: "seedance-2-5" })
    const bare = render(<GenerateVideoConfig {...commonProps(onUpdate, data)} />)
    expect(bare.queryByText("Frame fit")).toBeNull()
    bare.unmount()
    const wired = render(<GenerateVideoConfig {...commonProps(onUpdate, data)} sources={frame} />)
    expect(wired.getByText("Frame fit")).toBeTruthy()
    expect(wired.getByText("Send frames as")).toBeTruthy()
  })

  it("the resolved-mode indicator follows auto → reference on the Seedance 2.0 family, not on 2.5", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const s20 = render(<GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData({ provider: "seedance-2-fast" }))} sources={frame} />)
    expect(s20.getByText(/^Mode: Reference/)).toBeTruthy()
    expect(s20.getByText(/Use @image_1 as the opening \(first\) frame/)).toBeTruthy()
    s20.unmount()
    const s25 = render(<GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData({ provider: "seedance-2-5" }))} sources={frame} />)
    expect(s25.getByText(/^Mode: First Frame/)).toBeTruthy()
    s25.unmount()
    // An explicit frame choice on the 2.0 family keeps the exact-frame mode.
    const forced = render(<GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData({ provider: "seedance-2-fast", frameDelivery: "frame" }))} sources={frame} />)
    expect(forced.getByText(/^Mode: First Frame/)).toBeTruthy()
  })
})

// =============================================================================
// Kling 3 Omni — sound is priced, so its box shows what the run is priced at,
// whichever field an older node or another model left the setting in.
// =============================================================================

describe("ImageToVideoConfig / GenerateVideoConfig — the Kling 3 Omni sound box", () => {
  type SoundLevers = { generateAudio?: boolean; sound?: boolean; kling3Sound?: boolean }
  const levers: Array<[SoundLevers, boolean]> = [
    [{}, true],
    [{ generateAudio: true }, true],
    [{ generateAudio: false }, false],
    [{ sound: false }, false],
    [{ kling3Sound: false }, false],
    [{ generateAudio: true, sound: false }, true],
    [{ generateAudio: false, sound: true }, false],
  ]

  it.each(levers)("%o → ticked: %s, as its price id says", (lever, on) => {
    const omni = { provider: "kling-3-omni" as const, resolution: "720p", ...lever }
    const i2v = baseImageToVideoData(omni)
    const unified = baseGenerateVideoData(omni)
    const panels: Array<[WorkflowNode, () => ReactElement]> = [
      [workflowNode("n1", "image-to-video", i2v), () => <ImageToVideoConfig {...commonProps(vi.fn<OnUpdate>(), i2v)} />],
      [workflowNode("n1", "generate-video", unified), () => <GenerateVideoConfig {...commonProps(vi.fn<OnUpdate>(), unified)} />],
    ]
    for (const [node, panel] of panels) {
      const { container, unmount } = render(panel())
      expect(container.querySelector<HTMLInputElement>('input[id$="kling3OmniAudio"]')!.checked, node.type).toBe(on)
      expect(getModelIdentifier(node, [], [node]), node.type).toBe(`kling-3-omni:5s:720p${on ? ":audio" : ""}`)
      unmount()
    }
  })
})

// =============================================================================
// Kling 2.6 — silent unless its sound is turned on, and its box says so.
// =============================================================================

describe("ImageToVideoConfig / TextToVideoConfig / GenerateVideoConfig — the Kling 2.6 sound box", () => {
  type SoundLevers = { sound?: boolean; kling3Sound?: boolean }
  const panelsOf = (levers: SoundLevers, onUpdate: OnUpdate): Array<[WorkflowNode, ReactElement]> => {
    const kling = { provider: "kling" as const, duration: 5, ...levers }
    const [i2v, t2v, unified] = [baseImageToVideoData(kling), baseTextToVideoData(kling), baseGenerateVideoData(kling)]
    return [
      [workflowNode("n1", "image-to-video", i2v), <ImageToVideoConfig key="i2v" {...commonProps(onUpdate, i2v)} />],
      [workflowNode("n1", "text-to-video", t2v), <TextToVideoConfig key="t2v" {...commonProps(onUpdate, t2v)} />],
      [workflowNode("n1", "generate-video", unified), <GenerateVideoConfig key="gv" {...commonProps(onUpdate, unified)} />],
    ]
  }
  const states: Array<[SoundLevers, boolean]> = [
    [{}, false],
    [{ sound: true }, true],
    [{ sound: false }, false],
    [{ kling3Sound: true }, true],
    [{ sound: false, kling3Sound: true }, false],
  ]

  it.each(states)("%o → ticked: %s, as its price id says; a click takes effect", (levers, on) => {
    const onUpdate = vi.fn<OnUpdate>()
    for (const [node, panel] of panelsOf(levers, onUpdate)) {
      const { container, unmount } = render(panel)
      const box = container.querySelector<HTMLInputElement>('input[id$="lingSound"]')!
      expect(box.checked, node.type).toBe(on)
      expect(getModelIdentifier(node), node.type).toBe(`kling:5s${on ? ":audio" : ""}`)
      onUpdate.mockClear()
      fireEvent.click(box)
      const after = { ...node, data: { ...node.data, ...mergedUpdates(onUpdate) } } as WorkflowNode
      expect(getModelIdentifier(after), node.type).toBe(`kling:5s${on ? "" : ":audio"}`)
      unmount()
    }
  })
})

// =============================================================================
// The other models with a sound switch: on unless turned off, and the run reads
// a name another model left on the node before the one the box used to write.
// =============================================================================

describe("ImageToVideoConfig / TextToVideoConfig / GenerateVideoConfig — a sound box shows and sets the sound that runs", () => {
  type SoundLevers = { generateAudio?: boolean; sound?: boolean; kling3Sound?: boolean }
  const STORED: SoundLevers[] = [
    {}, { generateAudio: true }, { generateAudio: false }, { sound: true }, { sound: false }, { kling3Sound: true }, { kling3Sound: false },
    { generateAudio: true, sound: false }, { generateAudio: false, sound: true }, { generateAudio: true, kling3Sound: false }, { generateAudio: false, kling3Sound: true },
  ]
  const PANELS = {
    "image-to-video": (data: VideoPanelData, onUpdate: OnUpdate) => <ImageToVideoConfig {...commonProps(onUpdate, baseImageToVideoData(data))} />,
    "text-to-video": (data: VideoPanelData, onUpdate: OnUpdate) => <TextToVideoConfig {...commonProps(onUpdate, baseTextToVideoData(data))} />,
    "generate-video": (data: VideoPanelData, onUpdate: OnUpdate) => <GenerateVideoConfig {...commonProps(onUpdate, baseGenerateVideoData(data))} />,
  }
  /** The models whose sound is on unless it is turned off, per panel. Kling 2.6 and 3.0 read `sound` alone, and have boxes of their own. */
  const switched = (models: ReadonlyArray<{ readonly value: string }>) =>
    models.map((m) => m.value).filter((m) => isVeoProvider(m) || ![undefined, "sound"].includes(getVideoAudioCapability(m).field))
  const CASES = [
    ...switched(VIDEO_I2V_MODELS).map((m) => ["image-to-video", m] as const),
    // Vidu Q4 needs a picture: this panel offers none of its settings. It has no sound box for VEO.
    ...switched(VIDEO_T2V_MODELS).filter((m) => m !== "vidu-q4" && !isVeoProvider(m)).map((m) => ["text-to-video", m] as const),
    ...switched(VIDEO_GEN_MODELS).map((m) => ["generate-video", m] as const),
  ]
  /** Whether the clip has sound: the switch its request carries, else its own default. VEO takes no switch: its run takes the sound off. */
  const runsWithSound = (provider: string, { sound, kling3Sound, generateAudio }: SoundLevers) => {
    const asked = { sound: sound ?? kling3Sound, generateAudio }
    if (isVeoProvider(provider)) return videoAudioIntent(provider, asked) !== false
    const body: Record<string, unknown> = {}
    applyVideoAudioToggle(body, provider, asked)
    return Object.values(body)[0] !== false
  }
  const soundBoxes = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].filter((box) => [...(box.labels ?? [])].some((l) => /^generate audio/i.test(l.textContent ?? "")))
  const opened = (type: keyof typeof PANELS, data: Record<string, unknown>) => {
    const onUpdate = vi.fn<OnUpdate>()
    const { container, unmount } = render(PANELS[type](data as VideoPanelData, onUpdate))
    onUpdate.mockClear()
    return { container, onUpdate, unmount }
  }

  // Kling 4.5 Preview shows its box only where a silent clip is offered.
  beforeEach(() => __resetSurfaceAvailabilityForTests({ nodes: [], models: [], klingPreview: { draft: true, silent: true } }))
  afterEach(() => __resetSurfaceAvailabilityForTests(null))

  it.each(CASES)("%s, %s", (type, provider) => {
    const wrong: string[] = []
    for (const stored of STORED) {
      const { container, onUpdate, unmount } = opened(type, { provider, ...stored })
      const boxes = soundBoxes(container)
      expect(boxes, JSON.stringify(stored)).toHaveLength(1)
      const runs = runsWithSound(provider, stored)
      if (boxes[0]!.checked !== runs) wrong.push(`${JSON.stringify(stored)}: sound ${runs}, box ${boxes[0]!.checked}`)
      fireEvent.click(boxes[0]!)
      if (runsWithSound(provider, { ...stored, ...mergedUpdates(onUpdate) }) === runs) wrong.push(`${JSON.stringify(stored)}: a click changes nothing`)
      unmount()
    }
    expect(wrong).toEqual([])
  })

  it.each(["image-to-video", "text-to-video", "generate-video"] as const)("%s: a silent Kling 4.5 Preview keeps its box at 480p and 3 s, and offers neither, whichever name holds the sound", (type) => {
    for (const silent of [{ generateAudio: false }, { sound: false }, { kling3Sound: false }] as SoundLevers[]) {
      for (const held of [{ resolution: "480p" }, { duration: 3 }]) {
        const { container, unmount } = opened(type, { provider: "kling-4-5-preview", duration: 5, resolution: "1080p", ...silent, ...held })
        expect(soundBoxes(container).map((box) => box.checked), JSON.stringify({ ...silent, ...held })).toEqual([false])
        unmount()
      }
      const { container, unmount } = opened(type, { provider: "kling-4-5-preview", duration: 5, resolution: "1080p", ...silent })
      expect(optionsOf(selectsOf(container, ["480p", "1080p"])[0]), JSON.stringify(silent)).toEqual(["1080p"])
      const lengths = VIDEO_DURATION_OPTIONS["kling-4-5-preview"]!.map((o) => String(o.value))
      expect(optionsOf(selectsOf(container, lengths)[0]), JSON.stringify(silent)).toEqual(lengths.filter((n) => n !== "3"))
      unmount()
    }
  })
})

// =============================================================================
// VideoDepthConfig — colormap is per provider (fal: five; Replicate: grayscale
// + inferno); resolution / side-by-side / output fps are fal-only.
// =============================================================================

const baseVideoDepthData = dataFactory<VideoDepthData>({
  label: "Video Depth",
  provider: "video-depth-anything",
  modelSize: "large",
  fieldMappings: {},
})

describe("VideoDepthConfig — provider-snap useEffect", () => {
  // Deliberately not a resolution the type allows: a stale value the panel must snap.
  const STALE_DEPTH_RESOLUTION = "4k" as unknown as VideoDepthData["resolution"]

  it("switching fal → Replicate snaps a turbo colormap to grayscale and clears the fal-only levers", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const fal = baseVideoDepthData({ colormap: "turbo", resolution: "720p", sideBySide: true })
    const view = render(<VideoDepthConfig {...commonProps(onUpdate, fal)} />)
    // Valid fal data → nothing to fix.
    expect(onUpdate).not.toHaveBeenCalled()
    view.rerender(<VideoDepthConfig {...commonProps(onUpdate, { ...fal, provider: "depth-anything-frames" })} />)
    // Strict: every cleared lever must be PRESENT as undefined — a plain
    // toHaveBeenCalledWith treats `{ resolution: undefined }` as `{}`.
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onUpdate.mock.calls.at(-1)![0]).toStrictEqual({
      colormap: "grayscale",
      resolution: undefined,
      sideBySide: undefined,
    })
  })

  it("keeps inferno on Replicate (it offers grayscale and inferno)", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<VideoDepthConfig {...commonProps(onUpdate, baseVideoDepthData({ provider: "depth-anything-frames", colormap: "inferno" }))} />)
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("never invents a colormap the node does not carry", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<VideoDepthConfig {...commonProps(onUpdate, baseVideoDepthData({ provider: "depth-anything-frames" }))} />)
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("snaps a stale resolution on fal to auto", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<VideoDepthConfig {...commonProps(onUpdate, baseVideoDepthData({ resolution: STALE_DEPTH_RESOLUTION }))} />)
    expect(onUpdate).toHaveBeenCalledWith({ resolution: "auto" })
  })
})

// =============================================================================
// VideoToVideoConfig — Seed follows the catalog's seed capability
// =============================================================================

const baseVideoToVideoData = dataFactory<VideoToVideoData>({
  label: "Video to Video",
  prompt: "make it black and white",
  provider: "seedance-2-5",
  duration: 5,
  fieldMappings: {},
})

// What Video to Video sends, and is priced at, for a size another model left or a length stored as a number.
describe("VideoToVideoConfig — the size and the length shown are the ones that run", () => {
  const panel = (data: Record<string, unknown>) => {
    const onUpdate = vi.fn<OnUpdate>()
    const { container } = render(<VideoToVideoConfig {...commonProps(onUpdate, baseVideoToVideoData(data as Partial<VideoToVideoData>))} />)
    return { container, written: mergedUpdates(onUpdate) }
  }

  it("moves a size the model does not offer to the one its run renders", () => {
    expect(panel({ provider: "wan", v2vResolution: "4k" }).written.v2vResolution).toBe("1080p")
    expect(panel({ provider: "wan", v2vResolution: "480p" }).written.v2vResolution).toBe("720p")
    expect(panel({ provider: "seedance-2-5-flash", v2vResolution: "1080p" }).written.v2vResolution).toBe("720p")
    expect(panel({ provider: "happyhorse-edit", v2vResolution: "480p" }).written.v2vResolution).toBe("720p")
    expect(panel({ provider: "wan", v2vResolution: "720p" }).written).not.toHaveProperty("v2vResolution")
  })

  it("opening it leaves the size every model runs at as it was, whatever the node stores", () => {
    const moved: string[] = []
    for (const { value: provider } of VIDEO_V2V_MODELS) for (const v2vResolution of [undefined, "", "480p", "720p", "720P", " 720p ", "1080p", "1080P", "4k", "8k"]) {
      const stored = { provider, v2vResolution }
      // HappyWan Prime makes 4K on a new clip only: its edit at 4K is refused, so nothing runs to keep.
      if (v2vResolution === "4k" && provider === "happywan-prime") continue
      const [before, after] = [stored, { ...stored, ...panel(stored).written }].map((node) => videoEditRunSize(provider, node))
      if (after !== before) moved.push(`${provider} ${JSON.stringify(v2vResolution)}: ran ${before}, runs ${after} once opened`)
    }
    expect(moved).toEqual([])
    // Written as the menu names it.
    for (const v2vResolution of ["720P", " 720p "]) expect(panel({ provider: "wan-videoedit", v2vResolution }).written.v2vResolution).toBe("720p")
  })

  it("Wan shows the length that runs, stored as a number or one it does not list, and its size", () => {
    const shown = (data: Record<string, unknown>) => {
      const { container } = panel({ provider: "wan", ...data })
      return [selectsOf(container, ["5", "10", "15"])[0]?.dataset.value, selectsOf(container, ["720p", "1080p"])[0]?.dataset.value]
    }
    expect(shown({})).toEqual(["5", "1080p"])
    expect(shown({ v2vDuration: 10 })).toEqual(["10", "1080p"])
    expect(shown({ v2vDuration: "15", v2vResolution: "480p" })).toEqual(["10", "720p"])
  })

  it("Wan 2.7 VideoEdit keeps a length stored as a number, as its text", () => {
    expect(panel({ provider: "wan-videoedit", v2vResolution: "1080p", videoEditDuration: 10 }).written.videoEditDuration).toBe("10")
    expect(panel({ provider: "wan-videoedit", v2vResolution: "1080p", videoEditDuration: "7" }).written.videoEditDuration).toBe("0")
    expect(panel({ provider: "wan-videoedit", v2vResolution: "1080p", videoEditDuration: "5" }).written).not.toHaveProperty("videoEditDuration")
  })
})

/**
 * Speech to Video's number fields keep to what the server takes and the model
 * renders: a number typed outside the range becomes its nearest on leaving the
 * field, where the button used to show a price and the run was refused.
 */
describe("SpeechToVideoConfig — the number fields keep to the model's range", () => {
  const baseSpeechToVideoData = dataFactory<SpeechToVideoData>({ label: "Speech to Video", prompt: "she talks", resolution: "480p", fieldMappings: {} } as SpeechToVideoData)
  const FRAMES = "Num Frames (40-80)"
  const RATE = "FPS (8-24)"
  const STEPS = "Inference Steps (2-40)"
  /** Types `typed` in the field and leaves it: what was written (null: nothing). */
  const typeIn = (name: string, typed: string, data: Partial<SpeechToVideoData> = {}) => {
    const onUpdate = vi.fn<OnUpdate>()
    const { unmount } = render(<SpeechToVideoConfig {...commonProps(onUpdate, baseSpeechToVideoData(data))} />)
    openAdvanced()
    const input = screen.getByRole("spinbutton", { name })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: typed } })
    fireEvent.blur(input)
    const written = onUpdate.mock.calls.at(-1)?.[0] ?? null
    unmount()
    return written
  }
  const shown = (name: string, data: Partial<SpeechToVideoData>) => {
    const { unmount } = render(<SpeechToVideoConfig {...commonProps(vi.fn<OnUpdate>(), baseSpeechToVideoData(data))} />)
    openAdvanced()
    const { value } = screen.getByRole("spinbutton", { name }) as HTMLInputElement
    unmount()
    return value
  }
  /** The number fields sit under the panel's own "Advanced" switch. */
  const openAdvanced = () => {
    if (screen.queryByRole("spinbutton", { name: FRAMES })) return
    fireEvent.click(screen.getByRole("button", { name: /advanced/i }))
  }

  it("frames and frame rate move to the nearest the model renders, frames 4 at a time", () => {
    expect(typeIn(FRAMES, "120")).toEqual({ numFrames: 80 })
    expect(typeIn(FRAMES, "50")).toEqual({ numFrames: 52 })
    expect(typeIn(FRAMES, "8")).toEqual({ numFrames: 40 })
    expect(typeIn(RATE, "3")).toEqual({ fps: 8 })
    expect(typeIn(RATE, "30")).toEqual({ fps: 24 })
  })

  it("so do steps, guidance and shift", () => {
    expect(typeIn(STEPS, "80")).toEqual({ inferenceSteps: 40 })
    expect(typeIn("Guidance Scale (0-20)", "30")).toEqual({ guidanceScale: 20 })
    expect(typeIn("Guidance Scale (0-20)", "3.5")).toEqual({ guidanceScale: 3.5 })
    expect(typeIn("Shift (0-20)", "-1")).toEqual({ shift: 0 })
  })

  it("a cleared field is unset, and a number in range is kept", () => {
    expect(typeIn(FRAMES, "", { numFrames: 60 })).toEqual({ numFrames: undefined })
    expect(typeIn(RATE, "12")).toEqual({ fps: 12 })
  })

  it("a saved number outside the range shows as the one that runs", () => {
    expect(shown(FRAMES, { numFrames: 120 })).toBe("80")
    expect(shown(RATE, { fps: 3 })).toBe("8")
    expect([shown(FRAMES, { numFrames: 0 }), shown(RATE, { fps: 0 })]).toEqual(["40", "8"])
    expect([50, 1, 27].map((inferenceSteps) => shown(STEPS, { inferenceSteps }))).toEqual(["40", "2", "27"])
    expect([shown(FRAMES, {}), shown(STEPS, {})]).toEqual(["", ""])
  })

  it("so does a saved size the model does not render", () => {
    const sizeShown = (resolution: unknown) => {
      const { container, unmount } = render(<SpeechToVideoConfig {...commonProps(vi.fn<OnUpdate>(), baseSpeechToVideoData({ resolution } as Partial<SpeechToVideoData>))} />)
      const [size] = selectsOf(container, ["480p", "580p", "720p"])
      unmount()
      return size?.dataset.value
    }
    expect([sizeShown("720p"), sizeShown("1080p"), sizeShown("")]).toEqual(["720p", "480p", "480p"])
  })
})

describe("VideoToVideoConfig — seed on a model that takes none", () => {
  // Seedance 2.5 Edit runs on the text-to-video lane and KIE refuses a seed on
  // Seedance 2.5, so a Seed field there is a lever that does nothing. The
  // panel reads `modelTakesSeed` (MODEL_CATALOG `noSeed`) rather than a list.
  it("shows no Seed field for Seedance 2.5 Edit", () => {
    const view = render(<VideoToVideoConfig {...commonProps(vi.fn<OnUpdate>(), baseVideoToVideoData())} />)
    expect(view.container.querySelector('input[type="number"][placeholder="Random"]')).toBeNull()
  })

  it("clears a stale seed carried onto Seedance 2.5 Edit", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<VideoToVideoConfig {...commonProps(onUpdate, baseVideoToVideoData({ seed: 42 }))} />)
    const merged: Record<string, unknown> = mergedUpdates(onUpdate)
    expect(Object.prototype.hasOwnProperty.call(merged, "seed")).toBe(true)
    expect(merged.seed).toBeUndefined()
  })

  it("clears the seed when the provider switches to Seedance 2.5 Edit", () => {
    const onUpdate = vi.fn<OnUpdate>()
    const view = render(<VideoToVideoConfig {...commonProps(onUpdate, baseVideoToVideoData({ provider: "runway-aleph", seed: 42 }))} />)
    expect(onUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ seed: undefined }))
    view.rerender(<VideoToVideoConfig {...commonProps(onUpdate, baseVideoToVideoData({ provider: "seedance-2-5", seed: 42 }))} />)
    const last = onUpdate.mock.calls.at(-1)![0]
    expect(Object.prototype.hasOwnProperty.call(last, "seed")).toBe(true)
    expect(last.seed).toBeUndefined()
  })

  it("leaves the seed alone on a provider that takes one", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<VideoToVideoConfig {...commonProps(onUpdate, baseVideoToVideoData({ provider: "wan-videoedit", seed: 42 }))} />)
    for (const [u] of onUpdate.mock.calls) {
      expect(Object.prototype.hasOwnProperty.call(u, "seed")).toBe(false)
    }
  })
})

// =============================================================================
// GPT Image 2.6's output format (PNG, JPEG, WebP, an animated GIF, an SVG)
// =============================================================================

describe("Image panels — the output format", () => {
  const merged = (onUpdate: ReturnType<typeof vi.fn>): Record<string, unknown> =>
    mergedUpdates(onUpdate)
  const option = (container: HTMLElement, value: string) =>
    container.querySelector<HTMLOptionElement>(`option[value="${value}"]`)
  const gen = (data: Partial<GenerateImageData>) => {
    const onUpdate = vi.fn<OnUpdate>()
    const view = render(<GenerateImageConfig {...commonProps(onUpdate, baseGenerateImageData({ provider: "gpt-image-2-6-flare", ...data }))} />)
    return { ...view, onUpdate }
  }
  const mod = (data: Partial<ModifyImageData>) => {
    const onUpdate = vi.fn<OnUpdate>()
    const view = render(<ModifyImageConfig {...commonProps(onUpdate, baseModifyImageData({ provider: "gpt-image-2-6-flare-i2i", ...data }))} />)
    return { ...view, onUpdate }
  }

  it("offers Format only on one model that writes several", () => {
    expect(option(gen({}).container, "svg")).not.toBeNull()
    expect(option(gen({ provider: "gpt-image-2" }).container, "svg")).toBeNull()
    expect(option(gen({ providers: ["gpt-image-2-6-flare", "nano-banana-pro"] }).container, "svg")).toBeNull()
    expect(option(mod({}).container, "svg")).not.toBeNull()
    expect(option(mod({ provider: "gpt-image-2-i2i" }).container, "svg")).toBeNull()
  })

  it("a GIF shows its frames and speed and hides the ratio and size, which stay on the node", () => {
    for (const open of [gen, mod]) {
      const { getByLabelText, queryByTestId, container, getByText, onUpdate, unmount } = open({ outputFormat: "gif", aspectRatio: "16:9", resolution: "2K" })
      expect(getByLabelText("GIF Frames")).toHaveProperty("type", "range")
      expect(getByLabelText("GIF Frames")).toHaveProperty("value", "9")
      expect(getByLabelText("GIF Speed (ms per frame)")).toHaveProperty("value", "200")
      expect(getByText(/A GIF is square, 512×512 a frame/)).toBeTruthy()
      expect(queryByTestId("aspect-ratio-selector")).toBeNull()
      expect(option(container, "2K")).toBeNull()
      const m = merged(onUpdate)
      expect("aspectRatio" in m).toBe(false)
      expect("resolution" in m).toBe(false)
      unmount()
    }
  })

  it("PNG shows the ratio and size and no GIF or SVG lever", () => {
    const { queryByLabelText, queryByTestId, container } = gen({ outputFormat: "png", gifFrames: 4, svgLevel: "max" })
    expect(queryByTestId("aspect-ratio-selector")).not.toBeNull()
    expect(option(container, "2K")).not.toBeNull()
    expect(queryByLabelText("GIF Frames")).toBeNull()
    expect(option(container, "detailed")).toBeNull()
  })

  it("Economy's GIF takes 4, 9 or 16 frames: a select, not a slider", () => {
    const { queryByLabelText, container } = gen({ provider: "gpt-image-2-6-economy", outputFormat: "gif" })
    expect(queryByLabelText("GIF Frames")).toBeNull()
    for (const n of ["4", "9", "16"]) expect(option(container, n)).not.toBeNull()
  })

  it("an SVG shows its level and no background setting", () => {
    for (const open of [gen, mod]) {
      const { container, unmount } = open({ outputFormat: "svg" })
      expect(option(container, "detailed")).not.toBeNull()
      expect(option(container, "transparent")).toBeNull()
      unmount()
    }
  })

  it("Transparent is greyed with JPEG and GIF, and offered with PNG and WebP", () => {
    for (const [outputFormat, disabled] of [["jpeg", true], ["gif", true], ["png", false], ["webp", false]] as const) {
      const { container, unmount } = gen({ outputFormat })
      expect(option(container, "transparent")?.disabled, outputFormat).toBe(disabled)
      unmount()
    }
  })

  it("the provider-switch fail-safe clears a format the new model does not write", () => {
    for (const { onUpdate } of [
      gen({ provider: "gpt-image-2", outputFormat: "gif" }),
      gen({ providers: ["gpt-image-2-6-flare", "nano-banana-pro"], outputFormat: "jpeg" }),
      mod({ provider: "gpt-image-2-6-economy-i2i", outputFormat: "svg" }),
    ]) {
      const m = merged(onUpdate)
      expect("outputFormat" in m).toBe(true)
      expect(m.outputFormat).toBeUndefined()
    }
  })

  it("keeps a GIF's levers in range and moves a transparent background to auto", () => {
    const g = merged(gen({ outputFormat: "gif", gifFrames: 40, gifFrameDurationMs: 5, background: "transparent", resolution: "2K" }).onUpdate)
    expect(g).toMatchObject({ gifFrames: 16, gifFrameDurationMs: 20, background: "auto" })
    // The transparent background's 1K-only rule no longer applies, so the size stays.
    expect("resolution" in g).toBe(false)
    expect(merged(mod({ outputFormat: "jpeg", background: "transparent" }).onUpdate)).toMatchObject({ background: "auto" })
    // Kept, out of range, while PNG is the file written: the run ignores them.
    const p = merged(gen({ outputFormat: "png", gifFrames: 40, svgLevel: "ultra" }).onUpdate)
    expect("gifFrames" in p).toBe(false)
    expect("svgLevel" in p).toBe(false)
  })

  it("warns that a GIF or an SVG refuses a mask, and keeps the mask", () => {
    for (const outputFormat of ["gif", "svg"]) {
      const { getByText, onUpdate, unmount } = gen({ outputFormat, maskUrl: "https://cdn.nodaro.ai/m.png" })
      expect(getByText(/can't be made with an inpainting mask/)).toBeTruthy()
      expect("maskUrl" in merged(onUpdate)).toBe(false)
      unmount()
    }
    const { queryByText } = gen({ outputFormat: "png", maskUrl: "https://cdn.nodaro.ai/m.png" })
    expect(queryByText(/can't be made with an inpainting mask/)).toBeNull()
  })
})

describe("GenerateImageConfig: 8K on a model that does not list it", () => {
  it("lands on the model's largest size; every other stale size keeps its snap", () => {
    const merged = (data: Partial<GenerateImageData>) => {
      const onUpdate = vi.fn<OnUpdate>()
      render(<GenerateImageConfig {...commonProps(onUpdate, baseGenerateImageData(data))} />)
      return mergedUpdates(onUpdate)
    }
    expect(merged({ provider: "nano-banana-pro", resolution: "8K", aspectRatio: "1:1" }).resolution).toBe("4K")
    // A stale size that is not 8K still snaps to the first listed one.
    expect(merged({ provider: "nano-banana-pro", resolution: "3K", aspectRatio: "1:1" }).resolution).toBe("1K")
  })

  it("with several models selected, 8K is kept: each model runs it at its own largest size", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<GenerateImageConfig {...commonProps(onUpdate, baseGenerateImageData({ provider: "nano-banana-pro", providers: ["nano-banana-pro", "seedream-5-pro"], resolution: "8K", aspectRatio: "1:1" }))} />)
    for (const [u] of onUpdate.mock.calls) expect("resolution" in u).toBe(false)
  })
})
