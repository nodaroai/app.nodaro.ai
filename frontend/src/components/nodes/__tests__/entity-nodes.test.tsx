import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as XyFlow from "@xyflow/react"
import type * as PopoverUi from "@/components/ui/popover"
import type * as BaseNodeModule from "../base-node"
import type * as RunNodeButtonModule from "../run-node-button"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { CharacterNodeData, FaceNodeData, LocationNodeData, ObjectNodeData, WorkflowEdge } from "@/types/nodes"
import { dataFactory, nodeProps, workflowEdge } from "@/test-utils/typed-mocks"

const { workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

vi.mock("@xyflow/react", () => ({
  Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
  Handle: ({ type, position, id }: ComponentProps<typeof XyFlow.Handle>) => (
    <div data-testid={`handle-${type}-${id}`} data-type={type} data-position={position} />
  ),
  NodeResizer: () => null,
  useStore: vi.fn(() => 1),
  useNodeId: vi.fn(() => "test-node"),
  useUpdateNodeInternals: vi.fn(() => () => {}),
  useConnection: vi.fn(() => ({ inProgress: false, fromHandle: null, fromNode: null })),
}))

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: ComponentProps<typeof PopoverUi.Popover>) => <>{children}</>,
  PopoverAnchor: ({ children }: ComponentProps<typeof PopoverUi.PopoverAnchor>) => <>{children}</>,
  PopoverContent: () => null,
  PopoverTrigger: ({ children }: ComponentProps<typeof PopoverUi.PopoverTrigger>) => <>{children}</>,
}))

vi.mock("@/hooks/use-handle-connections", () => ({
  useHandleConnections: () => [],
}))

vi.mock("../base-node", () => ({
  BaseNode: ({ children, label, category, credits, id, isRunning, handles }: ComponentProps<typeof BaseNodeModule.BaseNode>) => (
    <div data-testid="base-node" data-label={label} data-category={category} data-credits={credits} data-id={id} data-is-running={String(isRunning)}>
      {handles?.filter((h) => !h.external).map((h) => (
        <div key={`${h.type}-${h.id}`} data-testid={`handle-${h.type}-${h.id}`} data-type={h.type} data-position={h.position} />
      ))}
      {children}
    </div>
  ),
}))

vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("lucide-react")>()
  const Icon = (props: Record<string, unknown>) => <span data-testid="mock-icon" {...props} />
  // Stub every real lucide export by name, so any icon pulled in later by an
  // imported component (e.g. the Asset Picker's Library / Globe / PawPrint)
  // already exists on the mock — no hand-listing, no future drift.
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) out[k] = Icon
  // Keep the dedicated test-ids this file's assertions rely on.
  out.Loader2 = (props: Record<string, unknown>) => <span data-testid="icon-Loader2" {...props} />
  out.AlertCircle = (props: Record<string, unknown>) => <span data-testid="icon-AlertCircle" {...props} />
  return out
})

vi.mock("../run-node-button", () => ({
  RunNodeButton: (props: ComponentProps<typeof RunNodeButtonModule.RunNodeButton>) => <div data-testid="run-node-button" data-credits={props.credits} />,
}))

const setCharacterStudioNodeIdMock = vi.fn<WorkflowState["setCharacterStudioNodeId"]>()
const setObjectStudioNodeIdMock = vi.fn<WorkflowState["setObjectStudioNodeId"]>()
const setLocationStudioNodeIdMock = vi.fn<WorkflowState["setLocationStudioNodeId"]>()
const updateNodeDataMock = vi.fn<WorkflowState["updateNodeData"]>()
// Mutable edges for tests that flip the type-handle wire on/off so the
// useConnectionCount selector picks them up.
let mockEdges: WorkflowEdge[] = []
vi.mock("@/hooks/use-workflow-store", () => ({
  // Getters: the factory runs before this file's own declarations, and tests
  // replace `mockEdges` before they render.
  useWorkflowStore: workflowStore({
    get updateNodeData() {
      return updateNodeDataMock
    },
    runSingleNode: () => {},
    get setCharacterStudioNodeId() {
      return setCharacterStudioNodeIdMock
    },
    get setObjectStudioNodeId() {
      return setObjectStudioNodeIdMock
    },
    get setLocationStudioNodeId() {
      return setLocationStudioNodeIdMock
    },
    nodes: [],
    get edges() {
      return mockEdges
    },
  }),
}))

vi.mock("@/ee/hooks/use-model-credits", () => ({
  useModelCredits: () => 1,
}))

vi.mock("@/components/ui/delete-confirmation-dialog", () => ({
  DeleteConfirmationDialog: () => null,
}))

vi.mock("@/components/ui/image-lightbox", () => ({
  ImageLightbox: () => null,
}))

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageModule.CachedImage>) => <img data-testid="cached-image" src={props.src} alt={props.alt} />,
}))

vi.mock("@/components/editor/save-to-library-button", () => ({
  SaveToLibraryButton: () => null,
}))

import { CharacterNode } from "../character-node"
import { FaceNode } from "../face-node"
import { ObjectNode } from "../object-node"
import { LocationNode } from "../location-node"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Each factory's defaults are this test's own, then (marked) each field the
// data type requires that they leave out: required by the type, absent from
// this test's defaults, given the node's own defaultData value, which the node
// reads the same as the field left out (empty, idle, none). One exception,
// `category` on Object and Location: no category reads as nothing, but every
// category the type allows is a labelled one, so the metadata row shows
// "Other" where it showed nothing; no case reads that row.

const characterData = dataFactory<CharacterNodeData>({
  label: "Character",
  style: "realistic",
  gender: "male",
  characterName: "Hero",
  characters: [],
  objects: [],
  // required by CharacterNodeData, absent from this test's defaults
  characterDbId: "",
  description: "",
  sourceImageUrl: "",
  baseOutfit: "",
  characterSheet: null,
  projectId: "",
  createdAt: "",
  executionStatus: "idle",
  generatedResults: [],
  activeResultIndex: 0,
  fieldMappings: {},
  expressionSheet: "",
  poseSheet: "",
  lightingSheet: "",
  anglesSheet: "",
  expressions: [],
  poses: [],
  lightingVariations: [],
  angles: [],
  bodyAngles: [],
  expressionStatus: "idle",
  poseStatus: "idle",
  lightingStatus: "idle",
  anglesStatus: "idle",
  bodyAnglesStatus: "idle",
  customVariations: [],
  motions: [],
  motionStatus: "idle",
  voice: null,
  personality: null,
})

const faceData = dataFactory<FaceNodeData>({
  label: "Face",
  style: "realistic",
  faceName: "Face 1",
  // required by FaceNodeData, absent from this test's defaults
  faceDbId: "",
  description: "",
  sourceImageUrl: "",
  projectId: "",
  createdAt: "",
  executionStatus: "idle",
  generatedResults: [],
  activeResultIndex: 0,
  fieldMappings: {},
})

const objectData = dataFactory<ObjectNodeData>({
  label: "Object",
  style: "realistic",
  objectName: "Sword",
  // required by ObjectNodeData, absent from this test's defaults
  objectDbId: "",
  description: "",
  category: "other",
  sourceImageUrl: "",
  projectId: "",
  createdAt: "",
  executionStatus: "idle",
  generatedResults: [],
  activeResultIndex: 0,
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

const locationData = dataFactory<LocationNodeData>({
  label: "Location",
  style: "realistic",
  locationName: "Forest",
  // required by LocationNodeData, absent from this test's defaults
  locationDbId: "",
  description: "",
  category: "other",
  sourceImageUrl: "",
  projectId: "",
  createdAt: "",
  executionStatus: "idle",
  generatedResults: [],
  activeResultIndex: 0,
  fieldMappings: {},
  timeOfDay: [],
  weather: [],
  angles: [],
  lighting: [],
  lightingStatus: "idle",
  seasons: [],
  seasonsStatus: "idle",
  atmosphereMotions: [],
  atmosphereStatus: "idle",
  referencePhotos: [],
  canonicalDescription: "",
  styleLock: true,
  timeOfDayStatus: "idle",
  weatherStatus: "idle",
  anglesStatus: "idle",
  customVariations: [],
})

// Each renders its node with `data` in place of the defaults (not merged over them).

function renderCharacterNode({ data = characterData() }: { data?: CharacterNodeData } = {}) {
  return render(<CharacterNode {...nodeProps({ id: "node-1", type: "character", data })} />)
}

function renderFaceNode({ data = faceData() }: { data?: FaceNodeData } = {}) {
  return render(<FaceNode {...nodeProps({ id: "node-1", type: "face", data })} />)
}

function renderObjectNode({ data = objectData() }: { data?: ObjectNodeData } = {}) {
  return render(<ObjectNode {...nodeProps({ id: "node-1", type: "object", data })} />)
}

function renderLocationNode({ data = locationData() }: { data?: LocationNodeData } = {}) {
  return render(<LocationNode {...nodeProps({ id: "node-1", type: "location", data })} />)
}

// ---------------------------------------------------------------------------
// CharacterNode
// ---------------------------------------------------------------------------

describe("CharacterNode", () => {
  beforeEach(() => {
    setCharacterStudioNodeIdMock.mockClear()
  })

  it("renders without crashing in idle state", () => {
    renderCharacterNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct label to BaseNode", () => {
    renderCharacterNode({ data: characterData({ label: "My Character" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "My Character")
  })

  it("passes correct category to BaseNode", () => {
    renderCharacterNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "character")
  })

  it("has correct handles (assets + in + characterRef + image)", () => {
    renderCharacterNode()
    const inHandle = screen.getByTestId("handle-target-in")
    expect(inHandle).toHaveAttribute("data-type", "target")
    expect(inHandle).toHaveAttribute("data-position", "left")

    // Element/asset injection target (the handle must actually render — P1
    // registered it in the data array but omitted its HandleWithPopover).
    const assetsHandle = screen.getByTestId("handle-target-assets")
    expect(assetsHandle).toHaveAttribute("data-type", "target")
    expect(assetsHandle).toHaveAttribute("data-position", "left")

    const refHandle = screen.getByTestId("handle-source-characterRef")
    expect(refHandle).toHaveAttribute("data-type", "source")
    expect(refHandle).toHaveAttribute("data-position", "right")

    // Plain-image output handle (in addition to the identity Character handle)
    const imageHandle = screen.getByTestId("handle-source-image")
    expect(imageHandle).toHaveAttribute("data-type", "source")
    expect(imageHandle).toHaveAttribute("data-position", "right")
  })

  it("shows portrait placeholder with border-dashed element when no sourceImageUrl", () => {
    const { container } = renderCharacterNode()
    const placeholder = container.querySelector(".border-dashed")
    expect(placeholder).toBeInTheDocument()
  })

  it("shows spinner when running", () => {
    renderCharacterNode({ data: characterData({ executionStatus: "running" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
  })

  it("shows spinner when an asset (motion) is generating", () => {
    renderCharacterNode({ data: characterData({ motionStatus: "running" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
  })

  it("shows style and gender", () => {
    renderCharacterNode()
    expect(screen.getByText("realistic · male")).toBeInTheDocument()
  })

  it("shows characterName text", () => {
    renderCharacterNode()
    expect(screen.getByText("Hero")).toBeInTheDocument()
  })

  it("falls back to 'Unnamed' when no characterName", () => {
    // Deliberately no name (the type requires one): the fallback must hold for an unnamed character.
    renderCharacterNode({ data: characterData({ characterName: undefined }) })
    expect(screen.getByText("Unnamed")).toBeInTheDocument()
  })

  it("shows asset badge counts (Expr / Poses / Motions)", () => {
    renderCharacterNode({
      data: characterData({
        expressions: [{ name: "a", url: "x" }, { name: "b", url: "y" }],
        poses: [{ name: "p", url: "z" }],
        motions: [{ name: "m", url: "v" }, { name: "m2", url: "v2" }, { name: "m3", url: "v3" }],
      }),
    })
    expect(screen.getByText("Expr 2")).toBeInTheDocument()
    expect(screen.getByText("Poses 1")).toBeInTheDocument()
    expect(screen.getByText("Motions 3")).toBeInTheDocument()
  })

  it("renders the Studio button and opens the studio for this node on click", () => {
    renderCharacterNode()
    const btn = screen.getByRole("button", { name: "Open Character Studio" })
    expect(btn).toBeInTheDocument()
    fireEvent.click(btn)
    expect(setCharacterStudioNodeIdMock).toHaveBeenCalledWith("node-1")
  })
})

// ---------------------------------------------------------------------------
// FaceNode
// ---------------------------------------------------------------------------

describe("FaceNode", () => {
  it("renders without crashing in idle state", () => {
    renderFaceNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct label to BaseNode", () => {
    renderFaceNode({ data: faceData({ label: "My Face" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "My Face")
  })

  it("passes correct category to BaseNode", () => {
    renderFaceNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "face")
  })

  it("has correct handles (in + faceRef)", () => {
    renderFaceNode()
    const inHandle = screen.getByTestId("handle-target-in")
    expect(inHandle).toHaveAttribute("data-type", "target")
    expect(inHandle).toHaveAttribute("data-position", "left")

    const refHandle = screen.getByTestId("handle-source-faceRef")
    expect(refHandle).toHaveAttribute("data-type", "source")
    expect(refHandle).toHaveAttribute("data-position", "right")
  })

  it("shows idle placeholder with border-dashed element", () => {
    const { container } = renderFaceNode()
    const placeholder = container.querySelector(".border-dashed")
    expect(placeholder).toBeInTheDocument()
  })

  it("shows spinner when running", () => {
    renderFaceNode({ data: faceData({ executionStatus: "running" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
  })

  it("shows Failed text in failed state", () => {
    renderFaceNode({ data: faceData({ executionStatus: "failed" }) })
    expect(screen.getByText("Failed")).toBeInTheDocument()
  })

  it("shows style label", () => {
    renderFaceNode()
    expect(screen.getByText("Realistic")).toBeInTheDocument()
  })

  it("shows faceName text", () => {
    renderFaceNode()
    expect(screen.getByText("Face 1")).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// ObjectNode
// ---------------------------------------------------------------------------

describe("ObjectNode", () => {
  beforeEach(() => {
    setObjectStudioNodeIdMock.mockClear()
    updateNodeDataMock.mockClear()
    mockEdges = []
  })

  it("renders without crashing in idle state", () => {
    renderObjectNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct label to BaseNode", () => {
    renderObjectNode({ data: objectData({ label: "My Object" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "My Object")
  })

  it("passes correct category to BaseNode", () => {
    renderObjectNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "object")
  })

  it("has correct handles (in + type + objectRef)", () => {
    renderObjectNode()
    const inHandle = screen.getByTestId("handle-target-in")
    expect(inHandle).toHaveAttribute("data-type", "target")
    expect(inHandle).toHaveAttribute("data-position", "left")

    const typeHandle = screen.getByTestId("handle-target-type")
    expect(typeHandle).toHaveAttribute("data-type", "target")
    expect(typeHandle).toHaveAttribute("data-position", "left")

    const refHandle = screen.getByTestId("handle-source-objectRef")
    expect(refHandle).toHaveAttribute("data-type", "source")
    expect(refHandle).toHaveAttribute("data-position", "right")
  })

  it("shows idle placeholder with border-dashed element", () => {
    const { container } = renderObjectNode()
    const placeholder = container.querySelector(".border-dashed")
    expect(placeholder).toBeInTheDocument()
  })

  it("shows spinner when running", () => {
    renderObjectNode({ data: objectData({ executionStatus: "running" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
  })

  it("shows Failed text in failed state", () => {
    renderObjectNode({ data: objectData({ executionStatus: "failed" }) })
    expect(screen.getByText("Failed")).toBeInTheDocument()
  })

  it("shows style label", () => {
    renderObjectNode()
    expect(screen.getByText("Realistic")).toBeInTheDocument()
  })

  it("shows objectName text", () => {
    renderObjectNode()
    expect(screen.getByText("Sword")).toBeInTheDocument()
  })

  // ---- Phase E3 — Studio integration -------------------------------------
  it("renders the Studio button and opens the studio for this node on click", () => {
    renderObjectNode()
    const btn = screen.getByRole("button", { name: "Open Object/Props Studio" })
    expect(btn).toBeInTheDocument()
    fireEvent.click(btn)
    expect(setObjectStudioNodeIdMock).toHaveBeenCalledWith("node-1")
  })

  it("shows all 5 asset badges with correct counts (Angles/Materials/Variations/Motion/Refs)", () => {
    renderObjectNode({
      data: objectData({
        angles: [{ name: "front", url: "a" }, { name: "side", url: "b" }],
        materials: [{ name: "gold", url: "c" }],
        variations: [{ name: "v1", url: "d" }, { name: "v2", url: "e" }, { name: "v3", url: "f" }],
        motionClips: [{ name: "spin", url: "g" }, { name: "swing", url: "h" }, { name: "rotate", url: "i" }, { name: "drop", url: "j" }],
        referencePhotos: [{ url: "x", kind: "front" }],
      }),
    })
    expect(screen.getByText("Angles 2")).toBeInTheDocument()
    expect(screen.getByText("Materials 1")).toBeInTheDocument()
    expect(screen.getByText("Variations 3")).toBeInTheDocument()
    expect(screen.getByText("Motion 4")).toBeInTheDocument()
    expect(screen.getByText("Refs 1")).toBeInTheDocument()
  })

  it("Motion badge uses amber tint (video variant) when populated", () => {
    renderObjectNode({
      data: objectData({
        motionClips: [{ name: "spin", url: "g" }],
      }),
    })
    const motionBadge = screen.getByText("Motion 1").parentElement as HTMLElement
    expect(motionBadge).toBeTruthy()
    expect(motionBadge.className).toMatch(/bg-amber/)
    expect(motionBadge.className).toMatch(/text-amber/)
  })

  it("image badges use emerald tint (default image variant) when populated", () => {
    renderObjectNode({
      data: objectData({
        angles: [{ name: "front", url: "a" }],
      }),
    })
    const anglesBadge = screen.getByText("Angles 1").parentElement as HTMLElement
    expect(anglesBadge).toBeTruthy()
    expect(anglesBadge.className).toMatch(/bg-emerald/)
    expect(anglesBadge.className).toMatch(/text-emerald/)
  })

  it("caps badge counts at '99+' when count exceeds 99", () => {
    const manyAngles = Array.from({ length: 100 }, (_, i) => ({ name: `a${i}`, url: `u${i}` }))
    renderObjectNode({
      data: objectData({
        angles: manyAngles,
      }),
    })
    expect(screen.getByText("Angles 99+")).toBeInTheDocument()
  })

  it("shows spinner when motionStatus is running (asset-level)", () => {
    renderObjectNode({
      data: objectData({
        motionStatus: "running",
      }),
    })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
  })

  it("auto-clears legacyPickerSelection when a type-handle edge wires for the first time", () => {
    // Set the edge BEFORE render so the selector picks up typeConnectionCount=1
    // on the initial commit, then the useEffect fires once.
    mockEdges = [workflowEdge("picker-1", "node-1", { targetHandle: "type" })]
    renderObjectNode({
      data: objectData({
        legacyPickerSelection: { kind: "animal", id: "wolf" },
      }),
    })
    expect(updateNodeDataMock).toHaveBeenCalledWith("node-1", { legacyPickerSelection: null })
  })

  it("does NOT auto-clear when type handle has no connection (typeConnectionCount=0)", () => {
    mockEdges = []
    renderObjectNode({
      data: objectData({
        legacyPickerSelection: { kind: "animal", id: "wolf" },
      }),
    })
    expect(updateNodeDataMock).not.toHaveBeenCalled()
  })

  it("does NOT re-trigger auto-clear when legacyPickerSelection is already null (user dismissed)", () => {
    mockEdges = [workflowEdge("picker-1", "node-1", { targetHandle: "type" })]
    renderObjectNode({
      data: objectData({
        legacyPickerSelection: null,
      }),
    })
    expect(updateNodeDataMock).not.toHaveBeenCalled()
  })

  it("does NOT auto-clear when legacyPickerSelection is undefined (no migration breadcrumb)", () => {
    mockEdges = [workflowEdge("picker-1", "node-1", { targetHandle: "type" })]
    renderObjectNode({
      data: objectData({
        // legacyPickerSelection intentionally omitted (undefined)
      }),
    })
    expect(updateNodeDataMock).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// LocationNode
// ---------------------------------------------------------------------------

describe("LocationNode", () => {
  it("renders without crashing in idle state", () => {
    renderLocationNode()
    expect(screen.getByTestId("base-node")).toBeInTheDocument()
  })

  it("passes correct label to BaseNode", () => {
    renderLocationNode({ data: locationData({ label: "My Location" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-label", "My Location")
  })

  it("passes correct category to BaseNode", () => {
    renderLocationNode()
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-category", "location")
  })

  it("has correct handles (in + locationRef)", () => {
    renderLocationNode()
    const inHandle = screen.getByTestId("handle-target-in")
    expect(inHandle).toHaveAttribute("data-type", "target")
    expect(inHandle).toHaveAttribute("data-position", "left")

    const refHandle = screen.getByTestId("handle-source-locationRef")
    expect(refHandle).toHaveAttribute("data-type", "source")
    expect(refHandle).toHaveAttribute("data-position", "right")
  })

  it("shows idle placeholder with border-dashed element", () => {
    const { container } = renderLocationNode()
    const placeholder = container.querySelector(".border-dashed")
    expect(placeholder).toBeInTheDocument()
  })

  it("shows spinner when running", () => {
    renderLocationNode({ data: locationData({ executionStatus: "running" }) })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
  })

  it("shows Failed text in failed state", () => {
    renderLocationNode({ data: locationData({ executionStatus: "failed" }) })
    expect(screen.getByText("Failed")).toBeInTheDocument()
  })

  it("shows style label", () => {
    renderLocationNode()
    expect(screen.getByText("Realistic")).toBeInTheDocument()
  })

  it("shows locationName text", () => {
    renderLocationNode()
    expect(screen.getByText("Forest")).toBeInTheDocument()
  })

  it("shows all 6 asset badges with correct counts (TOD/Weather/Seasons/Angles/Lighting/Motion)", () => {
    renderLocationNode({
      data: locationData({
        timeOfDay: [{ name: "dawn", url: "x" }, { name: "noon", url: "y" }],
        weather: [{ name: "rain", url: "z" }],
        seasons: [{ name: "fall", url: "a" }, { name: "winter", url: "b" }, { name: "spring", url: "c" }],
        angles: [{ name: "wide", url: "d" }],
        lighting: [{ name: "warm", url: "e" }, { name: "cool", url: "f" }],
        atmosphereMotions: [{ name: "rainfall", url: "v1" }, { name: "fog", url: "v2" }, { name: "wind", url: "v3" }, { name: "snow", url: "v4" }],
      }),
    })
    expect(screen.getByText("TOD 2")).toBeInTheDocument()
    expect(screen.getByText("Weather 1")).toBeInTheDocument()
    expect(screen.getByText("Seasons 3")).toBeInTheDocument()
    expect(screen.getByText("Angles 1")).toBeInTheDocument()
    expect(screen.getByText("Lighting 2")).toBeInTheDocument()
    expect(screen.getByText("Motion 4")).toBeInTheDocument()
  })

  it("Motion badge uses amber tint (video variant) when populated", () => {
    renderLocationNode({
      data: locationData({
        atmosphereMotions: [{ name: "rainfall", url: "v1" }],
      }),
    })
    const motionBadge = screen.getByText("Motion 1").parentElement as HTMLElement
    expect(motionBadge).toBeTruthy()
    expect(motionBadge.className).toMatch(/bg-amber/)
    expect(motionBadge.className).toMatch(/text-amber/)
  })

  it("image badges use cyan tint (default image variant) when populated", () => {
    renderLocationNode({
      data: locationData({
        timeOfDay: [{ name: "dawn", url: "x" }],
      }),
    })
    const todBadge = screen.getByText("TOD 1").parentElement as HTMLElement
    expect(todBadge).toBeTruthy()
    expect(todBadge.className).toMatch(/bg-cyan/)
    expect(todBadge.className).toMatch(/text-cyan/)
  })

  it("shows spinner when atmosphereStatus is running (asset-level)", () => {
    renderLocationNode({
      data: locationData({
        atmosphereStatus: "running",
      }),
    })
    expect(screen.getByTestId("base-node")).toHaveAttribute("data-is-running", "true")
  })
})
