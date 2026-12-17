import { mkdtempSync, unlinkSync, rmdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Command } from "commander"
import { describe, expect, it, vi } from "vitest"
import { nodesCommand } from "../nodes.js"

const run = vi.hoisted(() => vi.fn())
vi.mock("../../client.js", () => ({
  buildClient: () => ({ nodes: { run } }),
  handleError: (err: unknown) => { throw err },
}))
vi.mock("../../output.js", async (load) => ({
  ...await load<typeof import("../../output.js")>(),
  emit: vi.fn(),
}))

async function submit(type: string, ...args: string[]) {
  run.mockReset().mockResolvedValue({ jobId: "job" })
  const program = new Command().exitOverride()
  program.addCommand(nodesCommand())
  await program.parseAsync(["node", "test", "nodes", "run", type, ...args, "--json"])
  expect(run).toHaveBeenCalledTimes(1)
}

describe("nodes run with Suno parameters", () => {
  it("passes a signed MIDI link without adding a prompt or changing modes", async () => {
    const midiUrl = "https://cdn.example/theme.mid?sig=a=b"
    await submit("suno-generate", "--param", "model=V6_1_WILD", "--param", `midiUrl=${midiUrl}`, "--param", "instrumental=true")
    expect(run).toHaveBeenCalledWith("suno-generate", { model: "V6_1_WILD", midiUrl, instrumental: true })
  })

  it("keeps script mode, zero variety and a disabled backing track", async () => {
    await submit("suno-speech", "--param", "model=V6_WILD", "--param", "mode=script", "--param", "script=Train arriving.",
      "--param", "variety=0", "--param", "backgroundMusic=false")
    expect(run).toHaveBeenCalledWith("suno-speech", {
      model: "V6_WILD", mode: "script", script: "Train arriving.", variety: 0, backgroundMusic: false,
    })
  })

  it.each([
    ["suno-generate", { prompt: "jazz", customMode: true, instrumental: true, style: "jazz", title: "Dawn" }],
    ["suno-replace-section", { taskId: "song", audioId: "take", infillStartS: 10, infillEndS: 20, prompt: "piano", tags: "jazz" }],
    ["suno-mashup", { uploadUrlList: ["https://cdn.example/a.mp3", "https://cdn.example/b.mp3"], vocals: "songs" }],
  ] as const)("reads %s JSON and applies a Max Mode override", async (type, fields) => {
    const dir = mkdtempSync(join(tmpdir(), "nodes-suno-"))
    const file = join(dir, "body.json")
    const body = { ...fields, model: "V6_1", maxMode: false }
    writeFileSync(file, JSON.stringify(body))
    try {
      await submit(type, "--params-file", file, "--param", "maxMode=true")
      expect(run).toHaveBeenCalledWith(type, { ...body, maxMode: true })
    } finally {
      unlinkSync(file)
      rmdirSync(dir)
    }
  })
})
