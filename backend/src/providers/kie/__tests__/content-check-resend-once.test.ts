/**
 * A lane that sends its task again when KIE timed the first out on its own
 * side (`retryOnProviderTaskTimeout`) checks its request ONCE, before the first
 * send, and resends exactly what was checked: the check never runs inside the
 * resend loop (decided 2026-12-10).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const checks = vi.hoisted(() => ({ inert: false, calls: [] as Array<{ input: Record<string, unknown>; declared: unknown }> }))

vi.mock("../../../lib/content-check-send.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/content-check-send.js")>()
  return {
    ...actual,
    kieSendInert: () => checks.inert,
    checkKieSend: async (input: Record<string, unknown>, declared: unknown) => {
      checks.calls.push({ input, declared })
      return { ...input, checked: true }
    },
  }
})

vi.mock("../client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../client.js")>()
  return {
    MAX_POLL_ATTEMPTS_VIDEO: 120,
    createKieTask: vi.fn(),
    pollKieTask: vi.fn(),
    createSanitizedError: (msg: string) => new Error(msg),
    retryOnProviderTaskTimeout: actual.retryOnProviderTaskTimeout,
    createUpstreamFailureError: actual.createUpstreamFailureError,
  }
})

import { createKieTask, createUpstreamFailureError, pollKieTask, type KieResultJson } from "../client.js"
import { CHECKED_BY_CALLER_SEND } from "../content-check-fields.js"
import { runGrokExtend } from "../grok-extend.js"
import { runLayerDecomposition } from "../layer-decomposition.js"
import { runPixverseExtend } from "../pixverse-extend.js"

const create = vi.mocked(createKieTask)
const poll = vi.mocked(pollKieTask)

const timedOut = () => createUpstreamFailureError("task failed: [524] generate task timeout.", "Generation", { upstreamStatus: "524" })

const LAYER_RESULT = {
  resultObject: { layers_data: [{ z_index: 0, size: "1024x1536", output_format: "png", url: "https://tf/base.png" }] },
}

const LANES: ReadonlyArray<{ name: string; run: () => Promise<unknown>; result: KieResultJson }> = [
  {
    name: "Grok extend",
    run: () => runGrokExtend({ taskId: "task-src", prompt: "the fox runs", extendAtSec: 6, extendSec: 6, sourceResolution: "480p" }),
    result: { resultUrls: ["https://tf/v.mp4"] } as KieResultJson,
  },
  {
    name: "PixVerse extend",
    run: () => runPixverseExtend({ videoUrl: "https://cdn.example/source.mp4", prompt: "keep drifting", durationSec: 5, quality: "540p", sound: true }),
    result: { resultUrls: ["https://tf/v.mp4"] } as KieResultJson,
  },
  {
    name: "Layer decomposition",
    run: () => runLayerDecomposition({ imageUrl: "https://in.png", maxImages: 4, size: "1K" }),
    result: LAYER_RESULT as KieResultJson,
  },
]

beforeEach(() => {
  checks.inert = false
  checks.calls = []
  create.mockReset()
  poll.mockReset()
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

describe("a lane that resends after KIE timed its task out", () => {
  for (const lane of LANES) {
    it(`${lane.name}: asks once, before the first send, and resends the checked request`, async () => {
      create.mockResolvedValueOnce({ taskId: "t1" }).mockResolvedValueOnce({ taskId: "t2" })
      poll.mockRejectedValueOnce(timedOut()).mockResolvedValueOnce({ resultJson: lane.result, taskId: "t2" })
      await lane.run()
      expect(checks.calls).toHaveLength(1)
      expect(create).toHaveBeenCalledTimes(2)
      for (const call of create.mock.calls) {
        // What was checked is what goes out, both times; the create itself never asks again.
        expect(call[1]).toMatchObject({ checked: true })
        expect(call[2]).toBe(CHECKED_BY_CALLER_SEND)
      }
      expect(create.mock.calls[1]![1]).toEqual(create.mock.calls[0]![1])
    })

    it(`${lane.name}: with checking off, nothing is asked and the request goes out as built`, async () => {
      checks.inert = true
      create.mockResolvedValueOnce({ taskId: "t1" })
      poll.mockResolvedValueOnce({ resultJson: lane.result, taskId: "t1" })
      await lane.run()
      expect(checks.calls).toHaveLength(0)
      expect(create.mock.calls[0]![1]).not.toHaveProperty("checked")
    })
  }
})
