import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { StorageExceededError, uploadFile } from "@/lib/api"
import { SunoMidiField } from "../suno-midi-field"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: null }) }))
vi.mock("@/ee/components/credits/StorageExceededModal", () => ({
  StorageExceededModal: () => <div role="dialog" />,
}))
vi.mock("@/lib/api", () => ({ StorageExceededError: class extends Error {}, uploadFile: vi.fn(async () => ({ url: "https://example.com/new.mid" })) }))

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
})
