/**
 * GenerateImageConfig — inpaint mask UI.
 *
 * The generate-image config panel doubles as an in-place inpaint editor: when
 * the node has a current result (`data.generatedResults[active].url`) or a
 * connected upstream image, an "Inpainting Mask" section appears. Painting a
 * mask persists BOTH `maskUrl` and `baseImageUrl` (the image the mask applies
 * to) so the worker's inpaint composite knows what to paint over.
 *
 * These tests assert the section's VISIBILITY gate (base image present vs not).
 * The mock setup mirrors provider-snap.test.tsx — every realtime/lazy/UI
 * subcomponent is stubbed so the panel renders deterministically; the mask
 * section is plain JSX (`optimizedImageUrl` is a pure function) so its copy
 * renders even with the modal lazy-stubbed.
 */

import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import { GenerateImageConfig } from "../image-configs"
import type * as LabelUi from "@/components/ui/label"
import type * as TextareaUi from "@/components/ui/textarea"
import type * as InputUi from "@/components/ui/input"
import type * as ButtonUi from "@/components/ui/button"
import type * as SelectUi from "@/components/ui/select"
import type * as CachedImageUi from "@/components/ui/cached-image"
import type * as MappableFieldModule from "@/components/editor/config-panels/mappable-field"
import type * as ModelSelectOptionModule from "@/components/editor/config-panels/model-select-option"
import type { GenerateImageData, GeneratedResult } from "@/types/nodes"

const { configProps, dataFactory, workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

// Realtime stub — frontend vitest has no global @/lib/supabase mock, so any
// component that mounts a realtime hook throws "supabaseUrl is required"
// without this. (Belt-and-suspenders: the subcomponents that mount realtime
// are also stubbed below.)
vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))

// UI primitives — render to thin DOM so we can focus on the mask section.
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
  Select: ({ children }: ComponentProps<typeof SelectUi.Select>) => <div>{children}</div>,
  SelectContent: ({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <div>{children}</div>,
  SelectItem: ({ children, value }: ComponentProps<typeof SelectUi.SelectItem>) => <option value={value}>{children}</option>,
  SelectTrigger: ({ children }: ComponentProps<typeof SelectUi.SelectTrigger>) => <div>{children}</div>,
  SelectValue: () => <span />,
}))
vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageUi.CachedImage>) => <img src={props.src} alt={props.alt} />,
}))

// Editor sub-components — render to nothing.
vi.mock("@/components/editor/config-panels/tag-textarea", () => ({
  TagTextarea: () => <textarea />,
}))
vi.mock("@/components/editor/config-panels/mappable-field", () => ({
  MappableField: ({ children }: ComponentProps<typeof MappableFieldModule.MappableField>) => <div>{children}</div>,
}))
vi.mock("@/components/editor/config-panels/aspect-ratio-selector", () => ({
  AspectRatioSelector: () => <div data-testid="aspect-ratio-selector" />,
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
vi.mock("@/components/editor/config-panels/extra-refs-section", () => ({
  ExtraRefsSection: () => <div />,
}))
// Inline final-view: the toggle lives in the label row (the mocked MappableField
// only renders `children`, so it never mounts here) and the field-body swap reads
// the mode from the store mock (no __promptFinalView → edit → editor renders). Mock
// the view + the assembly hook so the real cinematography walkers aren't pulled in.
vi.mock("@/components/editor/config-panels/prompt-field-final-view", () => ({
  PromptFieldFinalView: () => <div />,
  PromptFieldModeToggle: () => null,
}))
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

// useWorkflowStore is used BOTH as a hook (selector) AND statically
// (`.getState()`). Provide both APIs on the mock.
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    characterDefinitions: [],
    addCharacterDefinition: vi.fn(),
    addNode: vi.fn(),
    selectNode: vi.fn(),
    deleteEdge: vi.fn(),
    nodes: [],
    edges: [],
  }),
}))
vi.mock("@/ee/hooks/use-model-credits", () => ({
  prefetchModelCredits: vi.fn(),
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
// Lazy modal/asset components → no-op so Suspense doesn't try to fetch a chunk.
vi.mock("@/lib/lazy-with-retry", () => ({
  lazyWithRetry: () => () => null,
}))

vi.mock("sonner", () => ({
  toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))
vi.mock("lucide-react", () => new Proxy({}, {
  // Any icon name resolves to a null component — the real package (rich lane)
  // imports icons this test cannot enumerate (Dog, Car, ...).
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))

function commonProps(data: GenerateImageData) {
  return {
    ...configProps(data, {
      edges: [],
      nodeRefs: [],
      refMap: new Map<string, string>(),
      // Was "names", which is no display mode; the panel drew it as "resolved" (anything not "raw" nor "annotated").
      variableDisplayMode: "resolved",
    }),
    nodeId: "n1",
  }
}

const baseData = dataFactory<GenerateImageData>({
  label: "Generate Image",
  prompt: "test",
  provider: "gpt-image-2",
  model: "",
  style: "",
  aspectRatio: "1:1",
  negativePrompt: "",
  fieldMappings: {},
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe("GenerateImageConfig inpaint", () => {
  it("shows the Inpainting Mask section when a base image is available", () => {
    // generatedResults[active].url is the in-place inpaint base.
    // The panel reads only the result's url; its job and time are filler.
    const current: GeneratedResult = { url: "https://r2/cur.png", jobId: "job-1", timestamp: "2026-01-01T00:00:00.000Z" }
    const data = baseData({ generatedResults: [current], activeResultIndex: 0 })
    render(<GenerateImageConfig {...commonProps(data)} />)
    expect(screen.getByText(/Inpainting Mask/i)).toBeInTheDocument()
    expect(screen.getByText(/Paint Mask/i)).toBeInTheDocument()
  })

  it("hides the mask section when there is no base image", () => {
    render(<GenerateImageConfig {...commonProps(baseData())} />)
    expect(screen.queryByText(/Inpainting Mask/i)).not.toBeInTheDocument()
  })
})

// Ideogram 4.6 Dev's prompt expansion: the provider's switch, on unless turned
// off, offered on text to image only (the edit a run with images moves to
// takes no such switch).
describe("GenerateImageConfig: Ideogram 4.6 Dev's prompt expansion", () => {
  const box = () => document.getElementById("expandPromptIdeogram46") as HTMLInputElement | null

  it("is shown checked when the node has not chosen, and follows the node's choice", () => {
    const first = render(<GenerateImageConfig {...commonProps(baseData({ provider: "ideogram-4-6-dev" }))} />)
    expect(box()?.checked).toBe(true)
    first.unmount()
    render(<GenerateImageConfig {...commonProps(baseData({ provider: "ideogram-4-6-dev", expandPrompt: false }))} />)
    expect(box()?.checked).toBe(false)
  })

  it("is not offered once the run sends an image, nor on another model", () => {
    const withRef = render(
      <GenerateImageConfig {...commonProps(baseData({ provider: "ideogram-4-6-dev", referenceImageUrls: [{ id: "r1", url: "https://cdn.example.com/a.png" }] }))} />,
    )
    expect(box()).toBeNull()
    withRef.unmount()
    const withBase = render(<GenerateImageConfig {...commonProps(baseData({ provider: "ideogram-4-6-dev", baseImageUrl: "https://cdn.example.com/a.png" }))} />)
    expect(box()).toBeNull()
    withBase.unmount()
    render(<GenerateImageConfig {...commonProps(baseData({ provider: "gpt-image-2" }))} />)
    expect(box()).toBeNull()
  })
})
