/**
 * The content check at Replicate's sends (decided 2026-12-08): every create
 * in `../client.ts` sends the texts the check answers, in their own fields; a
 * block stops it before the SDK is called, and reaches the caller as the
 * block (final, refunded), never as an API failure; an exempt send is never
 * checked. The run itself is stubbed. Every fixture is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const sdk = vi.hoisted(() => ({
  create: vi.fn(),
  wait: vi.fn(),
  run: vi.fn(),
  train: vi.fn(),
}))
const check = vi.hoisted(() => vi.fn())

vi.mock("replicate", () => ({
  default: class {
    predictions = { create: sdk.create }
    trainings = { create: sdk.train }
    wait = sdk.wait
    run = sdk.run
  },
}))
vi.mock("@/lib/config.js", () => ({ config: { REPLICATE_API_TOKEN: "test-token" } }))
vi.mock("@/lib/reconcile/fire-on-task-created.js", () => ({ fireOnTaskCreated: vi.fn(async () => {}) }))
vi.mock("@/lib/content-check-run.js", () => ({
  contentCheckActive: async () => true,
  contentCheckRequestModes: async () => ({ mode: "record", kie: "off" }),
  checkSupplierRequest: check,
}))

import { clearContentChecker, registerContentChecker } from "../../../lib/content-check.js"
import { ContentCheckBlockedError } from "../../../lib/content-check-send.js"
import { createReplicateTraining, runReplicateModel, runReplicatePrediction } from "../client.js"

const blocked = { decision: "blocked", texts: [], block: { message: "Not allowed here.", reason: "content-check" }, checkId: "row-1" }

beforeEach(() => {
  sdk.create.mockReset()
  sdk.create.mockResolvedValue({ id: "pred-1" })
  sdk.wait.mockReset()
  sdk.wait.mockResolvedValue({ output: "https://example.test/out.mp4", metrics: {} })
  sdk.run.mockReset()
  sdk.run.mockResolvedValue("https://example.test/out.mp3")
  sdk.train.mockReset()
  sdk.train.mockResolvedValue({ id: "train-1" })
  check.mockReset()
  registerContentChecker({ id: "example-checker", settingFields: [], onFailure: "block", maxWaitMs: 60_000, check: async () => ({ verdict: "pass" }) as never })
})

afterEach(() => clearContentChecker())

describe("a prediction", () => {
  it("is created with the texts the check answers, in their own fields", async () => {
    check.mockResolvedValue({ decision: "pass", texts: ["a calm kite", "no blur"], block: null, checkId: "row-1" })
    await runReplicatePrediction({
      model: "owner/model",
      input: { prompt: "a red kite", negative_prompt: "blur", image: "https://example.test/f.png", mask: "https://example.test/m.png" },
      label: "[replicate:test]",
      contentCheck: { check: { texts: ["prompt", "negative_prompt"], images: ["image"] }, model: "model-x" },
    })
    expect(sdk.create).toHaveBeenCalledWith({
      model: "owner/model",
      input: { prompt: "a calm kite", negative_prompt: "no blur", image: "https://example.test/f.png", mask: "https://example.test/m.png" },
    })
    const items = check.mock.calls[0]![0].items
    expect(items.map((i: { role: string }) => i.role)).toEqual(["prompt", "negative_prompt", "image"])
    expect(check.mock.calls[0]![0]).toMatchObject({ supplier: "replicate", model: "model-x" })
  })

  it("a block: never created, and the caller gets the block itself", async () => {
    check.mockResolvedValue(blocked)
    const err = await runReplicatePrediction({
      version: "v1",
      input: { prompt: "a red kite" },
      label: "[replicate:test]",
      contentCheck: { check: { texts: ["prompt"] } },
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect((err as Error).message).toBe("Not allowed here.")
    expect(sdk.create).not.toHaveBeenCalled()
  })

  it("an exempt send is never checked", async () => {
    await runReplicatePrediction({ version: "v1", input: { audio: "https://example.test/a.mp3" }, label: "[replicate:test]", contentCheck: { exempt: "makes no picture" } })
    expect(check).not.toHaveBeenCalled()
    expect(sdk.create).toHaveBeenCalledWith({ version: "v1", input: { audio: "https://example.test/a.mp3" } })
  })
})

describe("a model run and a training", () => {
  it("a model run sends the answered text; a block never runs it", async () => {
    check.mockResolvedValueOnce({ decision: "pass", texts: ["soft rain"], block: null, checkId: "row-1" })
    await runReplicateModel("owner/model:abc", { input: { prompt: "rain" }, contentCheck: { check: { texts: ["prompt"] } } })
    expect(sdk.run).toHaveBeenCalledWith("owner/model:abc", { input: { prompt: "soft rain" } })
    check.mockResolvedValueOnce(blocked)
    await expect(runReplicateModel("owner/model:abc", { input: { prompt: "rain" }, contentCheck: { check: { texts: ["prompt"] } } })).rejects.toBeInstanceOf(ContentCheckBlockedError)
    expect(sdk.run).toHaveBeenCalledTimes(1)
  })

  it("an exempt training is created as it came", async () => {
    const options = { destination: "acme/char" as const, input: { input_images: "https://example.test/set.zip" } }
    await createReplicateTraining("owner", "trainer", "v1", options, { exempt: "trains a model, makes no picture" })
    expect(check).not.toHaveBeenCalled()
    expect(sdk.train).toHaveBeenCalledWith("owner", "trainer", "v1", options)
  })
})
