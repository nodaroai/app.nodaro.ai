import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState, type ReactElement } from "react"

const { mockUploadFile } = vi.hoisted(() => ({ mockUploadFile: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  uploadFile: (...args: unknown[]) => mockUploadFile(...args),
}))
vi.mock("@/hooks/use-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-auth")>()),
  useAuth: () => ({ user: { id: "u" } }),
}))

import { LoopInputCard } from "../loop-input-card"
import { resetListKeys } from "@/lib/list-keys"
import { useLocaleStore } from "@/lib/locale-store"
import { UploadNotSentError } from "@/lib/upload-limits"
import { useUploadTracker } from "@/lib/upload-tracker"
import type { LoopColumn, WorkflowNode } from "@/types/nodes"

const columns: LoopColumn[] = [
  { id: "img", name: "Image", handleId: "col_img", type: "image-url" },
  { id: "txt", name: "Text", handleId: "col_txt", type: "text", splitDelimiter: "\n" },
]
const cardNode = { id: "A", type: "list", position: { x: 0, y: 0 }, data: { label: "Table", columns, rows: [] } } as unknown as WorkflowNode

let rowsNow: string[][] = []
let setRowsFromTest: (rows: string[][]) => void = () => {}

/** A published app's card, its rows held by the app as the runner holds them. */
function App({ initial }: { initial: string[][] }): ReactElement {
  const [rows, setRows] = useState(initial)
  rowsNow = rows
  setRowsFromTest = setRows
  return (
    <LoopInputCard
      node={cardNode}
      isFullscreen
      inputValues={{ A: { rows } }}
      onUpdateInput={(_id, _key, value) => setRows(value as string[][])}
      maxItems={20}
    />
  )
}

function tries() {
  const list: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = []
  mockUploadFile.mockImplementation(() => new Promise((resolve, reject) => list.push({ resolve, reject })))
  return list
}

const pickInRow = (container: HTMLElement, row: number) => {
  const inputs = container.querySelectorAll<HTMLInputElement>('input[type="file"]')
  fireEvent.change(inputs[row]!, { target: { files: [new File(["x"], "pic.png", { type: "image/png" })] } })
}
const failFirst = async (t: ReturnType<typeof tries>) => {
  await vi.waitFor(() => expect(t).toHaveLength(1))
  await act(async () => {
    t[0]!.reject(new UploadNotSentError("pic.png"))
    await new Promise((r) => setTimeout(r, 0))
  })
}

describe("published app table card: a cell's upload", () => {
  beforeEach(() => {
    resetListKeys()
    useLocaleStore.setState({ locale: "en" })
  })
  afterEach(() => {
    cleanup()
    useUploadTracker.setState({ uploads: {}, views: {} })
  })

  it("Retry after a row above was removed lands in the row it was picked for, among identical empty rows", async () => {
    const t = tries()
    const { container } = render(<App initial={[["", ""], ["", ""], ["", ""]]} />)
    pickInRow(container, 2)
    await failFirst(t)
    const [, r1, r2] = rowsNow
    act(() => setRowsFromTest([r1!, r2!]))
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsNow).toEqual([["", ""], ["https://files/pic.png", ""]])
  })

  it("follows its row when the rows are reordered while a failure waits", async () => {
    const t = tries()
    const { container } = render(<App initial={[["", "first"], ["", "second"]]} />)
    pickInRow(container, 0)
    await failFirst(t)
    const [r0, r1] = rowsNow
    act(() => setRowsFromTest([r1!, r0!]))
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsNow).toEqual([["", "second"], ["https://files/pic.png", "first"]])
  })

  it("drops the waiting failure, and writes nothing, when its row is removed", async () => {
    const t = tries()
    const { container } = render(<App initial={[["", "first"], ["", "second"]]} />)
    pickInRow(container, 1)
    await failFirst(t)
    act(() => setRowsFromTest([rowsNow[0]!]))
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(screen.queryByRole("button", { name: "Retry the upload of pic.png" })).toBeNull()
    expect(Object.keys(useUploadTracker.getState().uploads)).toEqual([])
    expect(rowsNow).toEqual([["", "first"]])
  })

  const pasteInto = (value: string, text: string) =>
    fireEvent.paste(screen.getByDisplayValue(value), { clipboardData: { getData: () => text } })

  it("a text pasted and split into new rows above keeps an upload going in a row below", async () => {
    const t = tries()
    const { container } = render(<App initial={[["", "first"], ["", "second"]]} />)
    pickInRow(container, 1)
    await vi.waitFor(() => expect(t).toHaveLength(1))
    pasteInto("first", "one\ntwo\nthree")
    expect(rowsNow.map((r) => r[1])).toEqual(["one", "two", "three", "second"])
    await act(async () => {
      t[0]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsNow[3]).toEqual(["https://files/pic.png", "second"])
  })

  it("a text pasted and split in the row itself keeps its waiting failure, and Retry lands there", async () => {
    const t = tries()
    const { container } = render(<App initial={[["", "first"], ["", "second"]]} />)
    pickInRow(container, 0)
    await failFirst(t)
    pasteInto("first", "one\ntwo")
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsNow).toEqual([["https://files/pic.png", "one"], ["", "two"], ["", "second"]])
  })

  it("typing in the row itself keeps its waiting failure, and Retry lands there", async () => {
    const t = tries()
    const { container } = render(<App initial={[["", "first"], ["", "second"]]} />)
    pickInRow(container, 1)
    await failFirst(t)
    fireEvent.change(screen.getByDisplayValue("second"), { target: { value: "second!" } })
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsNow).toEqual([["", "first"], ["https://files/pic.png", "second!"]])
  })

  it("a pasted part equal to a row below still leaves that row's waiting failure with it", async () => {
    const t = tries()
    const { container } = render(<App initial={[["", "a"], ["", "b"]]} />)
    pickInRow(container, 1)
    await failFirst(t)
    pasteInto("a", "a\nb")
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsNow).toEqual([["", "a"], ["", "b"], ["https://files/pic.png", "b"]])
  })

  it("a new row equal to the edited row's old text does not take the edited row's waiting failure", async () => {
    const t = tries()
    const { container } = render(<App initial={[["", "x"]]} />)
    pickInRow(container, 0)
    await failFirst(t)
    pasteInto("x", "y\nx")
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of pic.png" }))
    await vi.waitFor(() => expect(t).toHaveLength(2))
    await act(async () => {
      t[1]!.resolve({ url: "https://files/pic.png" })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(rowsNow).toEqual([["https://files/pic.png", "y"], ["", "x"]])
  })
})
