import { describe, it, expect, vi, beforeEach } from "vitest"
import { Command } from "commander"
import { info, success, dim, emit } from "../../output.js"
import { castSwapCommand, videoRemakeCommand } from "../cast-swap.js"

const mocks = {
  fullQuality: vi.fn(),
  fullQualityEstimate: vi.fn(),
}

vi.mock("../../client.js", () => ({
  buildClient: () => ({ videoRemake: mocks }),
  handleError: (err: unknown) => {
    throw err
  },
}))

vi.mock("../../output.js", async () => {
  const actual = await vi.importActual<typeof import("../../output.js")>("../../output.js")
  return { ...actual, emit: vi.fn(), success: vi.fn(), dim: vi.fn(), info: vi.fn() }
})

/** Commander's own refusals (an unknown option or subcommand) throw at every level instead of exiting. */
function quiet(cmd: Command): Command {
  cmd.exitOverride().configureOutput({ writeErr: () => {}, writeOut: () => {} })
  for (const sub of cmd.commands) quiet(sub)
  return cmd
}

async function runCmd(...args: string[]): Promise<void> {
  const program = new Command()
  program.addCommand(videoRemakeCommand())
  program.addCommand(castSwapCommand(), { hidden: true })
  await quiet(program).parseAsync(["node", "test", ...args])
}

const QUOTE = { totalCredits: 12, breakdown: { castSwap: 5, seedanceHd: 7 }, availableUntil: "2026-10-28T10:00:00.000Z" }

describe("video-remake full-quality", () => {
  beforeEach(() => {
    for (const m of Object.values(mocks)) m.mockReset()
    vi.mocked(info).mockReset()
    vi.mocked(success).mockReset()
    vi.mocked(dim).mockReset()
    vi.mocked(emit).mockReset()
  })

  it("says only a Nodaro Prism draft has Full Quality, without listing the engines that have none", () => {
    const fullQuality = videoRemakeCommand().commands.find((c) => c.name() === "full-quality")!
    const text = fullQuality.description()
    expect(text).toContain("Nodaro Prism draft")
    expect(text).toContain("no other engine makes drafts")
    // A list of the engines without drafts goes stale with every new engine (Nodaro Wave has none either).
    expect(text).not.toMatch(/Nodaro (Pulse|Wave)/)
  })

  it("estimate quotes the draft and never starts it", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce(QUOTE)
    await runCmd("video-remake", "full-quality", "estimate", "draft-1")
    expect(mocks.fullQualityEstimate).toHaveBeenCalledWith("draft-1")
    expect(mocks.fullQuality).not.toHaveBeenCalled()
    expect(info).toHaveBeenCalledWith(expect.stringContaining("about 12 credits"))
    expect(vi.mocked(dim).mock.calls.flat().join("\n")).toContain("2026-10-28T10:00:00.000Z")
  })

  it("estimate --json emits the quote with its parts' neutral names (an older engine's old ones renamed)", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce(QUOTE)
    await runCmd("video-remake", "full-quality", "estimate", "draft-1", "--json")
    expect(emit).toHaveBeenCalledWith({ ...QUOTE, breakdown: { base: 5, motionHd: 7 } }, expect.objectContaining({ json: true }))
    mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, breakdown: { base: 5, motionHd: 7 } })
    await runCmd("video-remake", "full-quality", "estimate", "draft-1", "--json")
    expect(emit).toHaveBeenLastCalledWith({ ...QUOTE, breakdown: { base: 5, motionHd: 7 } }, expect.objectContaining({ json: true }))
  })

  it("estimate --json names nothing of how a size is made: an older server's earlier fields dropped, its size delivered kept", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, resolution: "1080p", outputResolution: "4k", upscale: "next", upscaleOffered: true })
    await runCmd("video-remake", "full-quality", "estimate", "draft-1", "--json")
    const emitted = vi.mocked(emit).mock.calls.at(-1)![0] as Record<string, unknown>
    expect(emitted).toEqual({ ...QUOTE, breakdown: { base: 5, motionHd: 7 }, resolution: "4k" })
    expect(JSON.stringify(emitted).toLowerCase()).not.toContain("upscale")
  })

  it("reads the base fee from base, else castSwap (0.396.0 sends both, 0.397.0 base only), and never prints castSwap", async () => {
    for (const breakdown of [{ castSwap: 5, motionHd: 7 }, { base: 5, motionHd: 7 }, { base: 5, castSwap: 99, motionHd: 7 }]) {
      mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, breakdown })
      await runCmd("video-remake", "full-quality", "estimate", "draft-1", "--json")
      expect(emit).toHaveBeenLastCalledWith({ ...QUOTE, breakdown: { base: 5, motionHd: 7 } }, expect.objectContaining({ json: true }))
      vi.mocked(dim).mockReset()
      mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, breakdown })
      await runCmd("video-remake", "full-quality", "estimate", "draft-1")
      const out = vi.mocked(dim).mock.calls.flat().join("\n")
      expect(out).toContain("Video Remake: 5")
      expect(out).not.toMatch(/castSwap|99/)
    }
  })

  it("estimate says a Nodaro Pulse run's Full Quality is a new take, and lists every part by its label, never a vendor name", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce({ kind: "new-take", totalCredits: 420, breakdown: { castSwap: 40, kling: 380 }, availableUntil: "2026-10-28T10:00:00.000Z" })
    await runCmd("video-remake", "full-quality", "estimate", "run-720")
    const out = vi.mocked(dim).mock.calls.flat().join("\n")
    expect(out).toMatch(/new take/i)
    expect(out).toContain("video: 380")
    expect(out).toContain("Video Remake: 40")
    expect(out).not.toMatch(/kling|seedance|Motion (Pro|Lite)\b/i)
    expect(out).not.toMatch(/reuse/i)
  })

  it("estimate says a quote with no kind (an older engine) is the same take", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce(QUOTE)
    await runCmd("video-remake", "full-quality", "estimate", "draft-1")
    expect(vi.mocked(dim).mock.calls.flat().join("\n")).toContain("the same take at 1080p")
  })

  it("estimate says when an earlier render is reused", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, totalCredits: 5, breakdown: { castSwap: 5, seedanceHd: 0 } })
    await runCmd("video-remake", "full-quality", "estimate", "draft-1")
    const out = vi.mocked(dim).mock.calls.flat().join("\n")
    expect(out).toMatch(/reuse/i)
    expect(out).toContain("1080p render: 0")
    expect(out).not.toMatch(/seedance|Motion (Pro|Lite)\b/i)
  })

  it("estimate never names the step that makes the render larger: an older server's line is folded into the render's", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, totalCredits: 14, breakdown: { base: 5, motionHd: 7, upscale: 2 } })
    await runCmd("video-remake", "full-quality", "estimate", "draft-1")
    const out = [...vi.mocked(info).mock.calls, ...vi.mocked(dim).mock.calls].flat().join("\n")
    expect(out).toContain("about 14 credits")
    expect(out).toContain("1080p render: 9")
    expect(out).not.toMatch(/upscal|topaz/i)
    mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, totalCredits: 14, breakdown: { base: 5, motionHd: 7, upscale: 2 } })
    await runCmd("video-remake", "full-quality", "estimate", "draft-1", "--json")
    expect(emit).toHaveBeenLastCalledWith({ ...QUOTE, totalCredits: 14, breakdown: { base: 5, motionHd: 9 } }, expect.objectContaining({ json: true }))
  })

  it("estimate still says a reused render is reused when an older server answers a step line beside it", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, totalCredits: 7, breakdown: { base: 5, motionHd: 0, upscale: 2 } })
    await runCmd("video-remake", "full-quality", "estimate", "draft-1")
    const out = vi.mocked(dim).mock.calls.flat().join("\n")
    expect(out).toMatch(/reuse/i)
    expect(out).not.toMatch(/upscal|topaz/i)
  })

  it("estimate reads the server's renderReused where it answers one, else a render line of 0", async () => {
    // A newer server: the step folded into motionHd, the render reused all the same.
    mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, totalCredits: 7, breakdown: { base: 5, motionHd: 2 }, renderReused: true })
    await runCmd("video-remake", "full-quality", "estimate", "draft-1")
    expect(vi.mocked(dim).mock.calls.flat().join("\n")).toMatch(/reuse/i)
    vi.mocked(dim).mockReset()
    // A newer server that says it is not reused is believed over a 0 line.
    mocks.fullQualityEstimate.mockResolvedValueOnce({ ...QUOTE, totalCredits: 5, breakdown: { base: 5, motionHd: 0 }, renderReused: false })
    await runCmd("video-remake", "full-quality", "estimate", "draft-1")
    expect(vi.mocked(dim).mock.calls.flat().join("\n")).not.toMatch(/reuse/i)
  })

  it("estimate takes no --session: refused before anything is sent", async () => {
    await expect(runCmd("video-remake", "full-quality", "estimate", "draft-1", "--session", "s-1")).rejects.toThrow(/--session/)
    expect(mocks.fullQualityEstimate).not.toHaveBeenCalled()
    expect(mocks.fullQuality).not.toHaveBeenCalled()
  })

  it("run starts Full Quality with the session and prints the job to follow", async () => {
    mocks.fullQuality.mockResolvedValueOnce({ jobId: "fq-1" })
    await runCmd("video-remake", "full-quality", "run", "draft-1", "--session", "s-1")
    expect(mocks.fullQuality).toHaveBeenCalledWith("draft-1", { sessionId: "s-1" })
    expect(mocks.fullQualityEstimate).not.toHaveBeenCalled()
    expect(success).toHaveBeenCalledWith(expect.stringContaining("fq-1"))
    expect(dim).toHaveBeenCalledWith("follow it: nodaro jobs get fq-1")
  })

  it("run starts without a session when none is given", async () => {
    mocks.fullQuality.mockResolvedValueOnce({ jobId: "fq-1" })
    await runCmd("video-remake", "full-quality", "run", "draft-1")
    expect(mocks.fullQuality).toHaveBeenCalledWith("draft-1", {})
  })

  it("run says when the draft's Full Quality already exists", async () => {
    mocks.fullQuality.mockResolvedValueOnce({ jobId: "fq-0", existing: true })
    await runCmd("video-remake", "full-quality", "run", "draft-1")
    expect(success).not.toHaveBeenCalled()
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/already.*fq-0/))
  })

  it("run --json emits the run's answer", async () => {
    mocks.fullQuality.mockResolvedValueOnce({ jobId: "fq-1" })
    await runCmd("video-remake", "full-quality", "run", "draft-1", "--json")
    expect(emit).toHaveBeenCalledWith({ jobId: "fq-1" }, expect.objectContaining({ json: true }))
  })

  it("run prints the server's job id terminal-safe", async () => {
    mocks.fullQuality.mockResolvedValueOnce({ jobId: "fq-1\u001b[2Jx" })
    await runCmd("video-remake", "full-quality", "run", "draft-1")
    mocks.fullQuality.mockResolvedValueOnce({ jobId: "fq-0\u001b[2Jx", existing: true })
    await runCmd("video-remake", "full-quality", "run", "draft-1")
    const printed = [success, info, dim].flatMap((fn) => vi.mocked(fn).mock.calls.flat()).join("\n")
    expect(printed).not.toContain("\u001b")
    expect(printed).toContain("fq-1\uFFFD[2Jx")
    expect(printed).toContain("fq-0\uFFFD[2Jx")
  })

  it("a bare full-quality <jobId> spends nothing: the subcommand must be named", async () => {
    await expect(runCmd("video-remake", "full-quality", "draft-1")).rejects.toThrow(/unknown command 'draft-1'/)
    expect(mocks.fullQuality).not.toHaveBeenCalled()
    expect(mocks.fullQualityEstimate).not.toHaveBeenCalled()
  })

  it("the command's former name, cast-swap, runs the same commands and is hidden from the help", async () => {
    mocks.fullQualityEstimate.mockResolvedValueOnce(QUOTE)
    await runCmd("cast-swap", "full-quality", "estimate", "draft-1")
    expect(mocks.fullQualityEstimate).toHaveBeenCalledWith("draft-1")
    const program = new Command()
    program.addCommand(videoRemakeCommand())
    program.addCommand(castSwapCommand(), { hidden: true })
    const help = program.helpInformation()
    expect(help).toContain("video-remake")
    expect(help).not.toContain("cast-swap")
  })
})
