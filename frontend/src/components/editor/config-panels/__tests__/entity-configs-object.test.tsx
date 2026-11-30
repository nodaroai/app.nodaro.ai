import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import type { LucideProps } from "lucide-react"
import type * as CachedImageUi from "@/components/ui/cached-image"
import type * as MappableFieldModule from "../mappable-field"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { ObjectNodeData } from "@/types/nodes"
import type { OnUpdate } from "@/test-utils/typed-mocks"

const { configProps, dataFactory, workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("lucide-react")>()
  // The panels here give an icon only its className; an SVG's props do not type-check spread onto a <span>.
  const Icon = ({ className }: LucideProps) => <span data-testid="mock-icon" className={className} />
  // Stub every real lucide export by name so icons pulled in later by an
  // imported component (e.g. the Asset Picker) already exist on the mock.
  const out: Record<string, typeof Icon> = {}
  for (const k of Object.keys(actual)) out[k] = Icon
  return out
})

const { setObjectStudioNodeIdMock } = vi.hoisted(() => ({
  setObjectStudioNodeIdMock: vi.fn<WorkflowState["setObjectStudioNodeId"]>(),
}))
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    setObjectStudioNodeId: setObjectStudioNodeIdMock,
    setCharacterStudioNodeId: vi.fn(),
    setLocationStudioNodeId: vi.fn(),
    selectedNodeId: "obj-node-1",
    nodes: [],
    edges: [],
    projectId: null,
  }),
}))

vi.mock("@/components/editor/media-editor", () => ({
  useMediaEditor: () => ({ openEditor: vi.fn() }),
  MediaEditorModal: () => null,
}))

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageUi.CachedImage>) => <img alt={props.alt} src={props.src} />,
}))

vi.mock("@/hooks/queries/use-assets-queries", () => ({
  useCharacters: () => ({ data: [], isLoading: false }),
}))

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: null }),
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({
  prefetchModelCredits: vi.fn(),
  useModelCredits: () => 1,
}))

vi.mock("./model-options", () => ({
  IMAGE_GEN_MODELS: [],
  IMAGE_GEN_MODEL_IDS: [],
}))

vi.mock("./model-select-option", () => ({
  ModelSelectOption: () => null,
}))

vi.mock("./model-description-hint", () => ({
  ModelDescriptionHint: () => null,
}))

vi.mock("./mappable-field", () => ({
  MappableField: ({ children }: ComponentProps<typeof MappableFieldModule.MappableField>) => <div data-testid="mappable-field">{children}</div>,
}))

vi.mock("./entity-shared", () => ({
  LocationAssetButton: () => null,
  LocationAssetGrid: () => null,
}))

import { ObjectConfig } from "../entity-configs"
import { translate } from "@/lib/i18n"

// Copy lives in the i18n dict now — resolve the SAME key the panel renders so a
// key rename fails here instead of silently drifting the assertion.
const STUDIO_BUTTON = translate("en", "cfgext.entOpenObjectStudio")
const UNNAMED_OBJECT = translate("en", "cfgext.entUnnamedObject")
const STYLE_LOCK = translate("en", "cfgext.entStyleLock")

const objectData = dataFactory<ObjectNodeData>({
  label: "Object",
  // The Object node's defaultData values (no saved object yet).
  objectDbId: "",
  projectId: "",
  createdAt: "",
  style: "realistic",
  category: "weapon",
  objectName: "Sword",
  description: "",
  provider: "nano-banana",
  sourceImageUrl: "",
  executionStatus: "idle",
  activeResultIndex: 0,
  generatedResults: [],
  fieldMappings: {},
  angles: [],
  materials: [],
  variations: [],
  anglesStatus: "idle",
  materialsStatus: "idle",
  variationsStatus: "idle",
  customVariations: [],
  motionClips: [],
  motionStatus: "idle",
  referencePhotos: [],
  canonicalDescription: "",
  styleLock: true,
})

/** What a case changes: the node's data, the panel's `onUpdate`, its `nodeId` (an explicit undefined is kept). */
interface ObjectConfigOverrides {
  readonly data?: Partial<ObjectNodeData>
  readonly onUpdate?: OnUpdate
  readonly nodeId?: string
}

function renderObjectConfig({ data, ...overrides }: ObjectConfigOverrides = {}) {
  return render(<ObjectConfig {...configProps(objectData(data))} nodeId="obj-node-1" {...overrides} />)
}

describe("ObjectConfig (Phase E3/2 — Studio stub)", () => {
  beforeEach(() => {
    setObjectStudioNodeIdMock.mockClear()
  })

  it("renders the Open Object/Props Studio button", () => {
    renderObjectConfig()
    const btn = screen.getByRole("button", { name: STUDIO_BUTTON })
    expect(btn).toBeInTheDocument()
  })

  it("clicking the Studio button calls setObjectStudioNodeId with the nodeId", () => {
    renderObjectConfig()
    const btn = screen.getByRole("button", { name: STUDIO_BUTTON })
    fireEvent.click(btn)
    expect(setObjectStudioNodeIdMock).toHaveBeenCalledWith("obj-node-1")
  })

  it("disables the Studio button when nodeId is undefined (no-op)", () => {
    renderObjectConfig({ nodeId: undefined })
    const btn = screen.getByRole("button", { name: STUDIO_BUTTON })
    expect(btn).toBeDisabled()
    fireEvent.click(btn)
    expect(setObjectStudioNodeIdMock).not.toHaveBeenCalled()
  })

  it("shows the object name in the summary", () => {
    renderObjectConfig({ data: { objectName: "Excalibur" } })
    expect(screen.getByText("Excalibur")).toBeInTheDocument()
  })

  it("shows '(unnamed object)' when no objectName", () => {
    renderObjectConfig({ data: { objectName: "" } })
    expect(screen.getByText(UNNAMED_OBJECT)).toBeInTheDocument()
  })

  it("renders the style lock checkbox + label", () => {
    renderObjectConfig()
    expect(screen.getByLabelText(STYLE_LOCK)).toBeInTheDocument()
  })

  it("calls onUpdate when toggling style lock", () => {
    const onUpdate = vi.fn<OnUpdate>()
    renderObjectConfig({ onUpdate })
    const checkbox = screen.getByLabelText(STYLE_LOCK) as HTMLInputElement
    fireEvent.click(checkbox)
    expect(onUpdate).toHaveBeenCalledWith({ styleLock: false })
  })
})
