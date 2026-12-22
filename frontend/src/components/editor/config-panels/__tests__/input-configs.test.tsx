import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import { TextPromptConfig, LoopConfig } from "../input-configs"
import type * as LabelUi from "@/components/ui/label"
import type * as TextareaUi from "@/components/ui/textarea"
import type * as InputUi from "@/components/ui/input"
import type * as ButtonUi from "@/components/ui/button"
import type * as SelectUi from "@/components/ui/select"
import type * as CachedImageUi from "@/components/ui/cached-image"
import type * as TagTextareaModule from "@/components/editor/config-panels/tag-textarea"
import type * as DndCore from "@dnd-kit/core"
import type * as DndSortable from "@dnd-kit/sortable"
import type { ConfigProps } from "../types"
import type { LoopNodeData, TextPromptData } from "@/types/nodes"
import type { OnUpdate } from "@/test-utils/typed-mocks"

const { configProps, dataFactory, workflowStore } = await vi.hoisted(() => import("@/test-utils/typed-mocks"))

vi.mock("@/components/ui/label", () => ({
  Label: ({ children, ...props }: ComponentProps<typeof LabelUi.Label>) => <label {...props}>{children}</label>,
}))

vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: ComponentProps<typeof TextareaUi.Textarea>) => <textarea {...props} />,
}))

vi.mock("@/components/editor/config-panels/tag-textarea", () => ({
  TagTextarea: ({ value, onChange, placeholder, className, rows }: ComponentProps<typeof TagTextareaModule.TagTextarea>) => (
    <textarea
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={className}
      rows={rows}
    />
  ),
}))

vi.mock("@/components/ui/input", () => ({
  Input: (props: ComponentProps<typeof InputUi.Input>) => <input {...props} />,
}))

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: ComponentProps<typeof ButtonUi.Button>) => <button {...props}>{children}</button>,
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

vi.mock("@/lib/api", () => ({
  uploadAudio: vi.fn(),
  fetchYouTubeOEmbed: vi.fn(),
  extractYouTubeAudioApi: vi.fn(),
  getJobStatusLean: vi.fn(),
  startVideoDownload: vi.fn(),
}))

// Zustand store mock — LoopConfig subscribes to `edges` and `nodes` selectors.
vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: workflowStore({
    edges: [],
    nodes: [],
  }),
}))

// Any of these may be imported transitively from input-configs.
vi.mock("@/components/editor/workflow-editor/node-input-resolver", () => ({
  resolveEdgeValuesForTableColumn: () => null,
}))

vi.mock("@/ee/components/credits/StorageExceededModal", () => ({
  StorageExceededModal: () => null,
}))

vi.mock("@/hooks/use-file-upload", () => ({
  useFileUpload: () => ({
    upload: vi.fn(),
    uploadId: "upload-test",
    isUploading: false,
    progress: null,
    failedFile: null,
    cancel: vi.fn(),
    retry: vi.fn(),
    uploadError: null,
    clearError: vi.fn(),
    storageExceeded: { exceeded: false, usedBytes: 0, quotaBytes: 0, tier: "" },
    clearStorageExceeded: vi.fn(),
  }),
}))

vi.mock("sonner", () => ({
  toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children }: ComponentProps<typeof DndCore.DndContext>) => <div>{children}</div>,
  closestCenter: vi.fn(),
  KeyboardSensor: vi.fn(),
  PointerSensor: vi.fn(),
  useSensor: vi.fn(),
  useSensors: vi.fn(() => []),
}))

vi.mock("@dnd-kit/sortable", () => ({
  SortableContext: ({ children }: ComponentProps<typeof DndSortable.SortableContext>) => <div>{children}</div>,
  sortableKeyboardCoordinates: vi.fn(),
  verticalListSortingStrategy: vi.fn(),
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    transition: "",
    isDragging: false,
  }),
  arrayMove: <T,>(arr: T[]): T[] => arr,
}))

vi.mock("@dnd-kit/utilities", () => ({
  CSS: { Transform: { toString: () => "" } },
}))

vi.mock("./prompt-helper-button", () => ({
  PromptHelperButton: () => null,
}))
vi.mock("@/components/editor/config-panels/snippet-menu-button", () => ({
  SnippetMenuButton: () => null,
}))
vi.mock("@/hooks/queries/use-prompt-snippets-queries", () => ({
  useSnippetPool: () => [],
}))

vi.mock("lucide-react", () => ({
  X: () => <span data-testid="x-icon" />,
  Plus: () => <span data-testid="plus-icon" />,
  Loader2: () => <span data-testid="loader-icon" />,
  Check: () => <span data-testid="check-icon" />,
  Download: () => <span data-testid="download-icon" />,
  AlertCircle: () => <span data-testid="alert-icon" />,
  Sparkles: () => <span data-testid="sparkles-icon" />,
  Upload: () => <span data-testid="upload-icon" />,
  Film: () => <span data-testid="film-icon" />,
  Music: () => <span data-testid="music-icon" />,
  Link: () => <span data-testid="link-icon" />,
  GripVertical: () => <span data-testid="grip-icon" />,
  Scissors: () => <span data-testid="scissors-icon" />,
  // PromptFieldModeToggle (Edit⇄Final) + PromptFieldFinalView copy button icons.
  Eye: () => <span data-testid="eye-icon" />,
  Pencil: () => <span data-testid="pencil-icon" />,
  Copy: () => <span data-testid="copy-icon" />,
}))

const textPromptData = dataFactory<TextPromptData>({ label: "Text Prompt", text: "initial text", variables: {} })

function createDefaultProps(overrides: Partial<ConfigProps<TextPromptData>> = {}) {
  return configProps(textPromptData(), overrides)
}

/** A List node's data; it renders neither its label nor its field mappings. */
const loopData = dataFactory<LoopNodeData>({ label: "List", columns: [], rows: [], fieldMappings: {} })
/** LoopConfig's `onUpdate`. */
type LoopOnUpdate = ComponentProps<typeof LoopConfig>["onUpdate"]

describe("TextPromptConfig", () => {
  it("renders textarea with current text value", () => {
    render(<TextPromptConfig {...createDefaultProps()} />)
    const textarea = screen.getByPlaceholderText("Enter your story prompt...")
    expect(textarea).toHaveValue("initial text")
  })

  it("renders the Prompt Text label", () => {
    render(<TextPromptConfig {...createDefaultProps()} />)
    expect(screen.getByText("Prompt Text")).toBeInTheDocument()
  })

  it("calls onUpdate when textarea value changes", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<TextPromptConfig {...createDefaultProps({ onUpdate })} />)
    const textarea = screen.getByPlaceholderText("Enter your story prompt...")
    fireEvent.change(textarea, { target: { value: "new prompt text" } })
    expect(onUpdate).toHaveBeenCalledWith({ text: "new prompt text" })
  })

  it("calls onUpdate with empty string when textarea is cleared", () => {
    const onUpdate = vi.fn<OnUpdate>()
    render(<TextPromptConfig {...createDefaultProps({ onUpdate })} />)
    const textarea = screen.getByPlaceholderText("Enter your story prompt...")
    fireEvent.change(textarea, { target: { value: "" } })
    expect(onUpdate).toHaveBeenCalledWith({ text: "" })
  })

  it("renders textarea with correct rows", () => {
    render(<TextPromptConfig {...createDefaultProps()} />)
    const textarea = screen.getByPlaceholderText("Enter your story prompt...")
    expect(textarea).toHaveAttribute("rows", "5")
  })

  it("renders with empty text data", () => {
    const props = createDefaultProps({
      data: textPromptData({ text: "" }),
    })
    render(<TextPromptConfig {...props} />)
    const textarea = screen.getByPlaceholderText("Enter your story prompt...")
    expect(textarea).toHaveValue("")
  })

  it("renders the Prompt Text label element", () => {
    render(<TextPromptConfig {...createDefaultProps()} />)
    const label = screen.getByText("Prompt Text")
    expect(label).toBeInTheDocument()
  })
})

describe("LoopConfig — Split button", () => {
  it("calls onUpdate with split rows when Split button is clicked", () => {
    const onUpdate = vi.fn<LoopOnUpdate>()
    const columnId = "col-1"
    const data = loopData({
      columns: [
        {
          id: columnId,
          name: "Items",
          handleId: `col_${columnId}`,
          type: "text" as const,
          splitDelimiter: ",",
        },
      ],
      rows: [["apple,banana,cherry"]],
    })

    render(
      <LoopConfig
        data={data}
        onUpdate={onUpdate}
        nodeId="n1"
      />,
    )

    // "Split" button rendered by DelimiterSelect (only present when delimiter is truthy)
    const splitButton = screen.getByRole("button", { name: /split/i })
    fireEvent.click(splitButton)

    expect(onUpdate).toHaveBeenCalledWith({
      rows: [["apple"], ["banana"], ["cherry"]],
    })
  })
})

describe("LoopConfig — List vs Table UI derived from column count", () => {
  const col = (id: string, name: string) => ({
    id,
    name,
    handleId: `col_${id}`,
    type: "text" as const,
  })

  it("renders the single-column List UI when there is one column", () => {
    // rows:[] keeps the table free of per-row remove (X) buttons so the only X
    // icons that could appear are the per-column remove buttons under test.
    render(
      <LoopConfig
        data={loopData({ columns: [col("c1", "Items")] })}
        onUpdate={() => {}}
        nodeId="n1"
      />,
    )

    // Label reads "List", and the "Add Column" affordance + per-column remove (X) are hidden.
    expect(screen.getByText("List")).toBeInTheDocument()
    expect(screen.queryByText("Table")).not.toBeInTheDocument()
    expect(screen.queryByText("Add Column")).not.toBeInTheDocument()
    expect(screen.queryByTestId("x-icon")).not.toBeInTheDocument()
  })

  it("offers the Add Column affordance when there are zero columns (broken/bootstrap state)", () => {
    // 0 columns is a degenerate state (e.g. an empty Table migrated to a list
    // with columns:[]). The canvas "+" quick-add handle is the only other path,
    // so the config panel MUST offer an Add Column affordance here to recover.
    render(
      <LoopConfig
        data={loopData()}
        onUpdate={() => {}}
        nodeId="n1"
      />,
    )

    expect(screen.getByText("List")).toBeInTheDocument()
    expect(screen.getByText("Add Column")).toBeInTheDocument()
  })

  it("calls onUpdate with a new column when Add Column is clicked at zero columns", () => {
    const onUpdate = vi.fn<LoopOnUpdate>()
    render(
      <LoopConfig
        data={loopData()}
        onUpdate={onUpdate}
        nodeId="n1"
      />,
    )

    fireEvent.click(screen.getByText("Add Column"))

    expect(onUpdate).toHaveBeenCalledTimes(1)
    const patch = onUpdate.mock.calls[0][0]
    expect(patch.columns).toHaveLength(1)
    expect(patch.columns?.[0]).toMatchObject({ name: "Column 1", type: "text" })
    expect(patch.rows).toEqual([])
  })

  it("renders the multi-column Table UI when there are two or more columns", () => {
    // rows:[] isolates the per-column remove (X) buttons (no per-row X confound).
    render(
      <LoopConfig
        data={loopData({ columns: [col("c1", "Name"), col("c2", "Age")] })}
        onUpdate={() => {}}
        nodeId="n1"
      />,
    )

    // Label reads "Table", and the "Add Column" affordance + per-column remove (X) are visible.
    expect(screen.getByText("Table")).toBeInTheDocument()
    expect(screen.queryByText("List")).not.toBeInTheDocument()
    expect(screen.getByText("Add Column")).toBeInTheDocument()
    // One remove (X) button per column.
    expect(screen.getAllByTestId("x-icon")).toHaveLength(2)
  })
})
