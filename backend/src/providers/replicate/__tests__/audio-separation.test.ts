/**
 * ReplicateAudioSeparationProvider (Demucs / ryan5453) tests.
 * Covers (mode, quality) → model/stem selection, output-key mapping
 * (no_vocals → instrumental), version pinning, no reconcile hook that persists
 * anything, the no-recognized-stems guard, and the create sent once: a gateway
 * answer to it ends the call marked as work that may have started, and nothing
 * is sent again once a prediction exists or when the create may have reached
 * Replicate.
 */

import { describe, it, expect, vi, beforeEach } from "vitest"

const runReplicatePrediction = vi.fn()
vi.mock("../client.js", () => ({
  runReplicatePrediction: (...args: unknown[]) => runReplicatePrediction(...args),
  extractUrl: (item: unknown) => (typeof item === "string" ? item : String(item)),
}))

import { DemucsCreateUnconfirmedError, ReplicateAudioSeparationProvider } from "../audio-separation.js"
import { PROVIDER_SEND_UNCONFIRMED_MESSAGE, ProviderTransportError } from "../../transport-error.js"
import { mayHaveStartedProviderWork } from "../../../lib/network-errors.js"

function lastCallInput() {
  return runReplicatePrediction.mock.calls[0][0] as {
    version: string
    input: Record<string, unknown>
    reconcileOpts?: unknown
    costModelKey?: string
  }
}

describe("ReplicateAudioSeparationProvider.separateAudio", () => {
  beforeEach(() => runReplicatePrediction.mockReset())

  it("vocal_instrumental maps no_vocals → instrumental and sends stem=vocals", async () => {
    runReplicatePrediction.mockResolvedValue({
      output: { vocals: "https://r/vocals.mp3", no_vocals: "https://r/inst.mp3" },
      cost: 0.01,
      predictionId: "p1",
    })
    const res = await new ReplicateAudioSeparationProvider().separateAudio(
      "https://in/song.mp3",
      { mode: "vocal_instrumental", quality: "auto" },
    )
    expect(res.vocals).toBe("https://r/vocals.mp3")
    expect(res.instrumental).toBe("https://r/inst.mp3")
    expect(res.cost).toBe(0.01)

    const arg = lastCallInput()
    expect(arg.input.stem).toBe("vocals")
    expect(arg.input.model).toBe("htdemucs")
    expect(arg.input.output_format).toBe("mp3")
    expect(arg.version).toMatch(/^[0-9a-f]{64}$/) // pinned, not floating
    // crash → fail+refund, not recovered: the only hook is the retry's own flag, which persists nothing.
    expect(Object.keys(arg.reconcileOpts as object)).toEqual(["onTaskCreated"])
    expect(arg.costModelKey).toBe("demucs")
  })

  it("stems + auto uses htdemucs_6s with stem=none and maps every stem", async () => {
    runReplicatePrediction.mockResolvedValue({
      output: { vocals: "v", drums: "d", bass: "b", other: "o", guitar: "g", piano: "p" },
      cost: 0.02,
      predictionId: "p2",
    })
    const res = await new ReplicateAudioSeparationProvider().separateAudio("a", {
      mode: "stems",
      quality: "auto",
    })
    expect(res).toMatchObject({ vocals: "v", drums: "d", bass: "b", other: "o", guitar: "g", piano: "p" })
    const arg = lastCallInput()
    expect(arg.input.stem).toBe("none")
    expect(arg.input.model).toBe("htdemucs_6s")
  })

  it("best quality uses htdemucs_ft", async () => {
    runReplicatePrediction.mockResolvedValue({
      output: { vocals: "v", no_vocals: "i" },
      cost: null,
      predictionId: "p3",
    })
    await new ReplicateAudioSeparationProvider().separateAudio("a", {
      mode: "vocal_instrumental",
      quality: "best",
    })
    expect(lastCallInput().input.model).toBe("htdemucs_ft")
  })

  it("stems + best stays on htdemucs_6s (6 stems), never downgrades to 4-stem htdemucs_ft", async () => {
    runReplicatePrediction.mockResolvedValue({
      output: { vocals: "v", drums: "d", bass: "b", other: "o", guitar: "g", piano: "p" },
      cost: null,
      predictionId: "p6",
    })
    await new ReplicateAudioSeparationProvider().separateAudio("a", {
      mode: "stems",
      quality: "best",
    })
    expect(lastCallInput().input.model).toBe("htdemucs_6s")
  })

  it("fast quality uses base htdemucs even in stems mode", async () => {
    runReplicatePrediction.mockResolvedValue({
      output: { vocals: "v", drums: "d", bass: "b", other: "o" },
      cost: null,
      predictionId: "p5",
    })
    await new ReplicateAudioSeparationProvider().separateAudio("a", {
      mode: "stems",
      quality: "fast",
    })
    expect(lastCallInput().input.model).toBe("htdemucs")
  })

  it("throws when the output has no recognized stems", async () => {
    runReplicatePrediction.mockResolvedValue({ output: { junk: "x" }, cost: null, predictionId: "p4" })
    await expect(
      new ReplicateAudioSeparationProvider().separateAudio("a", { mode: "stems", quality: "fast" }),
    ).rejects.toThrow(/no recognized stems/)
  })
})

describe("the Demucs create is sent once", () => {
  const ok = { output: { vocals: "v", no_vocals: "i" }, cost: null, predictionId: "p" }
  const gateway = (status = 502, words = "Bad Gateway") => Object.assign(new Error("Audio separation failed."), { internalDetails: `Request to https://api.replicate.com/v1/predictions failed with status ${status} ${words}` })
  const separate = () => new ReplicateAudioSeparationProvider().separateAudio("a", { mode: "vocal_instrumental", quality: "auto" })
  beforeEach(() => {
    runReplicatePrediction.mockReset()
  })

  it.each([
    [502, "Bad Gateway"],
    [503, "Service Unavailable"],
    [504, "Gateway Timeout"],
  ])("a %i answered to the create is never sent again: it ends once, marked as work that may have started", async (status, words) => {
    runReplicatePrediction.mockRejectedValueOnce(gateway(status, words)).mockResolvedValueOnce(ok)
    const err = await separate().then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(DemucsCreateUnconfirmedError)
    expect(mayHaveStartedProviderWork(err)).toBe(true)
    expect((err as Error).message).toBe(PROVIDER_SEND_UNCONFIRMED_MESSAGE)
    // The stored detail names what happened to the create, never a host.
    expect((err as DemucsCreateUnconfirmedError).internalDetails).toBe(`create outcome unknown: HTTP ${status}`)
    expect(runReplicatePrediction).toHaveBeenCalledTimes(1)
  })

  it("an answer that is not a gateway error passes through as it came", async () => {
    const refused = Object.assign(new Error("These settings were rejected."), { internalDetails: "Request to https://api.replicate.com/v1/predictions failed with status 422 Unprocessable Entity" })
    runReplicatePrediction.mockRejectedValueOnce(refused)
    await expect(separate()).rejects.toBe(refused)
    expect(runReplicatePrediction).toHaveBeenCalledTimes(1)
  })

  it("never sends again once the prediction exists (its wait failed): a second create would bill the same separation", async () => {
    runReplicatePrediction.mockImplementationOnce(async (args: { reconcileOpts?: { onTaskCreated?: (id: string) => Promise<void> } }) => {
      await args.reconcileOpts?.onTaskCreated?.("p1")
      throw gateway()
    })
    await expect(separate()).rejects.toThrow("Audio separation failed.")
    expect(runReplicatePrediction).toHaveBeenCalledTimes(1)
  })

  it("never sends again a create that may have reached Replicate in the network", async () => {
    const transport = new ProviderTransportError({ provider: "replicate", operation: "replicate/v1/predictions" }, Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" }) }), { createsWork: true })
    // Its words would read as a gateway answer: only the mark keeps it from being sent again.
    const dropped = Object.assign(new Error("Audio separation failed.", { cause: transport }), { internalDetails: "status 502 Bad Gateway" })
    runReplicatePrediction.mockRejectedValueOnce(dropped)
    await expect(separate()).rejects.toBe(dropped)
    expect(runReplicatePrediction).toHaveBeenCalledTimes(1)
  })
})
