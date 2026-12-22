import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { StorageExceededError, uploadFile, type UploadResult } from "@/lib/api"
import { SunoMidiField } from "../suno-midi-field"
import { UploadNotSentError } from "@/lib/upload-limits"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: null }) }))
vi.mock("@/ee/components/credits/StorageExceededModal", () => ({
  StorageExceededModal: () => <div role="dialog" />,
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  uploadFile: vi.fn(async () => ({ url: "https://example.com/new.mid" })),
}))

function midi(name: string, bytes: Uint8Array) {
  const file = new File([new Uint8Array(bytes)], name)
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer })
  return file
}

const good = new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107, 0, 0, 0, 4, 0, 255, 47, 0])

describe("Suno MIDI input", () => {
  it("keeps the attachment when the model or mode changes", async () => {
    const onChange = vi.fn()
    const { rerender } = render(<SunoMidiField model="V6_1" custom={false} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText("MIDI"), { target: { files: [midi("song.midi", good)] } })
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("https://example.com/new.mid"))
    rerender(<SunoMidiField model="V6" custom value="https://example.com/new.mid" onChange={onChange} />)
    expect(screen.getByText("new.mid")).toBeTruthy()
    expect(onChange).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button"))
    expect(onChange).toHaveBeenLastCalledWith("")
  })
  it("shows storage recovery on quota failure and keeps the previous reference", async () => {
    vi.mocked(uploadFile).mockRejectedValueOnce(new StorageExceededError("Full", 100, 100, 0, "free"))
    const onChange = vi.fn()
    render(<SunoMidiField model="V6_1" custom={false} value="https://example.com/old.mid" onChange={onChange} />)
    fireEvent.change(screen.getByLabelText("MIDI"), { target: { files: [midi("song.mid", good)] } })
    expect(await screen.findByRole("dialog")).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText("old.mid")).toBeTruthy()
  })
  it.each([midi("big.mid", new Uint8Array(262145)), midi("bad.mid", new Uint8Array(14)), midi("wrong.mp3", good)])("refuses $name before upload", async (file) => {
    vi.mocked(uploadFile).mockClear()
    const onChange = vi.fn()
    render(<SunoMidiField model="V6_1" custom={false} value="https://example.com/old.mid" onChange={onChange} />)
    fireEvent.change(screen.getByLabelText("MIDI"), { target: { files: [file] } })
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(uploadFile).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })
  it("shows the upload's progress, keeps a failure with Retry, and Retry attaches the same file", async () => {
    let fail: (err: unknown) => void = () => {}
    vi.mocked(uploadFile)
      .mockImplementationOnce((_file, _user, options) => new Promise<UploadResult>((_resolve, reject) => {
        options?.onProgress?.(10, good.byteLength)
        fail = reject
      }))
      .mockImplementationOnce(async () => ({ url: "https://example.com/retried.mid" }) as UploadResult)
    const onChange = vi.fn()
    render(<SunoMidiField uploadId="node-1:midi" model="V6_1" custom={false} onChange={onChange} />)
    const file = midi("song.mid", good)
    fireEvent.change(screen.getByLabelText("MIDI"), { target: { files: [file] } })

    expect(await screen.findByRole("progressbar", { name: "Uploading song.mid" })).toBeTruthy()
    expect((screen.getByLabelText("MIDI") as HTMLInputElement).disabled).toBe(true)

    fail(new UploadNotSentError("song.mid"))
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.queryByRole("progressbar")).toBeNull()
    // The failure waits for the person: the pick is free again, nothing is attached yet.
    expect((screen.getByLabelText("MIDI") as HTMLInputElement).disabled).toBe(false)
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Retry the upload of song.mid" }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("https://example.com/retried.mid"))
    expect(vi.mocked(uploadFile).mock.lastCall?.[0]).toBe(file)
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
