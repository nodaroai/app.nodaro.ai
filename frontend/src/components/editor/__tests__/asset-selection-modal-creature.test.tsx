import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import type * as CachedImageModule from "@/components/ui/cached-image"
import type * as AssetQueries from "@/hooks/queries/use-assets-queries"
import type { DbCreature, DbObject } from "@/lib/api"

vi.mock("lucide-react", () => new Proxy({}, {
  // Any icon name resolves to a null component — the rich picker-ui package
  // imports icons a closed list cannot anticipate (Dog, Car, ...).
  get: (_t, prop) => (typeof prop === "string" && prop !== "then" ? () => null : undefined),
  has: () => true,
}))

vi.mock("@/components/ui/cached-image", () => ({
  CachedImage: (props: ComponentProps<typeof CachedImageModule.CachedImage>) => <img alt={props.alt} src={props.src} />,
}))

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}))

/** What the modal reads of an asset list query, typed by the real hook. */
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

import { AssetSelectionModal } from "../asset-selection-modal"

const FOX: DbCreature = {
  id: "cre-1",
  name: "Red Fox",
  species: "red fox",
  sourceImageUrl: "https://example.com/fox.png",
  description: "a sly fox",
  // required by DbCreature, absent from this fixture (the modal reads none of them)
  userId: "user-1",
  nodeId: "n1",
  projectId: null,
  category: null,
  style: null,
  angles: [],
  poses: [],
  variations: [],
  motionClips: [],
  referencePhotos: [],
  canonicalDescription: "",
  styleLock: false,
  voice: null,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
}

const SWORD: DbObject = {
  id: "obj-1",
  name: "Sword",
  sourceImageUrl: "https://example.com/sword.png",
  description: "",
  // required by DbObject, absent from this fixture (the modal reads none of them)
  userId: "user-1",
  nodeId: "n2",
  projectId: null,
  category: null,
  style: null,
  angles: [],
  materials: [],
  variations: [],
  motionClips: [],
  referencePhotos: [],
  canonicalDescription: "",
  styleLock: false,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
}

describe("AssetSelectionModal — creature support", () => {
  beforeEach(() => {
    useCharactersMock.mockReturnValue({ data: [], isLoading: false, error: null })
    useObjectsMock.mockReturnValue({ data: [], isLoading: false, error: null })
    useCreaturesMock.mockReturnValue({ data: [FOX], isLoading: false, error: null })
    useLocationsMock.mockReturnValue({ data: [], isLoading: false, error: null })
    useFacesMock.mockReturnValue({ data: [], isLoading: false, error: null })
  })

  it("renders an Animal/Creature filter tab with the creature count", () => {
    render(<AssetSelectionModal isOpen onClose={() => {}} onSelect={() => {}} />)
    expect(screen.getByRole("button", { name: /Animal\/Creature \(1\)/ })).toBeInTheDocument()
  })

  it("lists saved creatures as selectable assets", () => {
    render(<AssetSelectionModal isOpen onClose={() => {}} onSelect={() => {}} />)
    expect(screen.getByText("Red Fox")).toBeInTheDocument()
  })

  it("calls onSelect with type 'creature' when a creature is picked", () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()
    render(<AssetSelectionModal isOpen onClose={onClose} onSelect={onSelect} />)
    // The card button's accessible name is the creature name.
    fireEvent.click(screen.getByRole("button", { name: /Red Fox/ }))
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "cre-1",
        name: "Red Fox",
        type: "creature",
        thumbnailUrl: "https://example.com/fox.png",
      }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it("filtering to the creature tab keeps creatures and hides other types", () => {
    useObjectsMock.mockReturnValue({
      data: [SWORD],
      isLoading: false,
      error: null,
    })
    render(<AssetSelectionModal isOpen onClose={() => {}} onSelect={() => {}} />)
    // Both visible under "All".
    expect(screen.getByText("Sword")).toBeInTheDocument()
    expect(screen.getByText("Red Fox")).toBeInTheDocument()
    // Switch to the creature filter.
    fireEvent.click(screen.getByRole("button", { name: /Animal\/Creature \(1\)/ }))
    expect(screen.getByText("Red Fox")).toBeInTheDocument()
    expect(screen.queryByText("Sword")).not.toBeInTheDocument()
  })
})
