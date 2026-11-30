import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps, PropsWithChildren } from "react"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type * as InputUi from "@/components/ui/input"
import type * as AssetQueries from "@/hooks/queries/use-assets-queries"
import type { WorkflowState } from "@/hooks/use-workflow-store"
import type { DbCreature } from "@/lib/api"
import type { WorkflowNode } from "@/types/nodes"

const { workflowStoreSplit } = await vi.hoisted(() => import("@/test-utils/typed-mocks-nodes"))

vi.mock("lucide-react", () => new Proxy({}, {
  // Any icon name resolves to a null component — the rich picker-ui package
  // imports icons a closed list cannot anticipate (Dog, Car, ...).
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageModule.CachedImage>) => <img alt={props.alt} src={props.src} />,
}))

vi.mock("@/components/ui/input", () => ({
  Input: (props: ComponentProps<typeof InputUi.Input>) => <input {...props} />,
}))

// Stub the shadcn Select so the project-filter dropdown is inert.
vi.mock("@/components/ui/select", () => {
  const Passthrough = ({ children }: PropsWithChildren) => <div>{children}</div>
  return {
    Select: Passthrough,
    SelectContent: Passthrough,
    SelectItem: Passthrough,
    SelectTrigger: Passthrough,
    SelectValue: Passthrough,
  }
})

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}))

// React Query: the component calls useQueryClient + useQuery (projects list).
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: () => ({ data: [] }),
}))

vi.mock("@/lib/supabase", () => ({ createClient: () => ({}) }))
// clientApps.list() is read at module-load by use-client-apps-queries (imported
// via the project-filter visibility rule), so the mock must expose it.
vi.mock("@/lib/query-keys", () => ({
  queryKeys: { assets: { all: ["assets"] }, clientApps: { list: () => ["clientApps", "list"] } },
}))
vi.mock("@/lib/asset-to-node", () => ({ assetToUploadNode: () => null }))
vi.mock("../library-media-browser", () => ({ LibraryMediaBrowser: () => <div data-testid="media-browser" /> }))
vi.mock("../character-page-modal", () => ({ CharacterPageModal: () => null }))
vi.mock("../object-page-modal", () => ({ ObjectPageModal: () => null }))
vi.mock("../creature-studio/creature-studio-modal", () => ({ default: () => <div data-testid="creature-studio" /> }))
vi.mock("../location-studio/location-studio-modal", () => ({ default: () => null }))

const { addNodeMock, updateNodeDataMock, selectNodeMock } = vi.hoisted(() => ({
  addNodeMock: vi.fn<WorkflowState["addNode"]>(() => "new-node-1"),
  updateNodeDataMock: vi.fn<WorkflowState["updateNodeData"]>(),
  selectNodeMock: vi.fn<WorkflowState["selectNode"]>(),
}))
let mockNodes: WorkflowNode[] = []

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStoreSplit(
    {
      get nodes() {
        return mockNodes
      },
      selectNode: selectNodeMock,
      addNode: addNodeMock,
      updateNodeData: updateNodeDataMock,
    },
    {
      get nodes() {
        return mockNodes
      },
      addNode: addNodeMock,
      selectNode: selectNodeMock,
    },
  ),
}))

/** What the library reads of an asset list query, typed by the real hook. */
type ListRead<Hook extends (...args: never[]) => { data: unknown; isLoading: boolean; error: unknown }> =
  Pick<ReturnType<Hook>, "data" | "isLoading" | "error">
const useCharactersMock = vi.fn<() => ListRead<typeof AssetQueries.useCharacters>>(() => ({ data: [], isLoading: false, error: null }))
const useObjectsMock = vi.fn<() => ListRead<typeof AssetQueries.useObjects>>(() => ({ data: [], isLoading: false, error: null }))
const useCreaturesMock = vi.fn<() => ListRead<typeof AssetQueries.useCreatures>>(() => ({ data: [], isLoading: false, error: null }))
const useLocationsMock = vi.fn<() => ListRead<typeof AssetQueries.useLocations>>(() => ({ data: [], isLoading: false, error: null }))
const useFacesMock = vi.fn<() => ListRead<typeof AssetQueries.useFaces>>(() => ({ data: [], isLoading: false, error: null }))

vi.mock("@/hooks/queries/use-assets-queries", () => ({
  useCharacters: () => useCharactersMock(),
  useObjects: () => useObjectsMock(),
  useCreatures: () => useCreaturesMock(),
  useLocations: () => useLocationsMock(),
  useFaces: () => useFacesMock(),
}))

import { UnifiedAssetLibraryModal } from "../unified-asset-library"

const FOX: DbCreature = {
  id: "cre-1",
  name: "Red Fox",
  species: "red fox",
  category: "wild",
  style: "realistic",
  sourceImageUrl: "https://example.com/fox.png",
  description: "a sly fox",
  projectId: "proj-1",
  angles: [],
  poses: [{ name: "sitting", url: "https://example.com/pose.png" }],
  variations: [],
  // required by DbCreature, absent from this fixture (the library reads none of them)
  userId: "user-1",
  nodeId: "n1",
  motionClips: [],
  referencePhotos: [],
  canonicalDescription: "",
  styleLock: false,
  voice: null,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
}

describe("UnifiedAssetLibraryModal — Creatures tab", () => {
  beforeEach(() => {
    addNodeMock.mockClear()
    updateNodeDataMock.mockClear()
    selectNodeMock.mockClear()
    mockNodes = []
    useCharactersMock.mockReturnValue({ data: [], isLoading: false, error: null })
    useObjectsMock.mockReturnValue({ data: [], isLoading: false, error: null })
    useCreaturesMock.mockReturnValue({ data: [FOX], isLoading: false, error: null })
    useLocationsMock.mockReturnValue({ data: [], isLoading: false, error: null })
    useFacesMock.mockReturnValue({ data: [], isLoading: false, error: null })
  })

  it("renders a Creatures filter tab with the creature count", () => {
    render(<UnifiedAssetLibraryModal open onClose={() => {}} />)
    const tab = screen.getByRole("button", { name: /Creatures/ })
    expect(tab).toBeInTheDocument()
    expect(tab).toHaveTextContent("(1)")
  })

  it("clicking the Creatures tab shows the saved creature card", () => {
    render(<UnifiedAssetLibraryModal open onClose={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: /Creatures/ }))
    expect(screen.getByText("Red Fox")).toBeInTheDocument()
  })

  it("clicking a creature card (not on canvas) adds a creature node with the creature delta fields", () => {
    render(<UnifiedAssetLibraryModal open onClose={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: /Creatures/ }))
    fireEvent.click(screen.getByTitle("View Red Fox"))

    expect(addNodeMock).toHaveBeenCalledWith("creature", expect.any(Object))
    expect(updateNodeDataMock).toHaveBeenCalledWith(
      "new-node-1",
      expect.objectContaining({
        creatureDbId: "cre-1",
        creatureName: "Red Fox",
        species: "red fox",
        poses: [{ name: "sitting", url: "https://example.com/pose.png" }],
      }),
    )
  })
})
