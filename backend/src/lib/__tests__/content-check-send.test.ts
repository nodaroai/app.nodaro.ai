/**
 * The content check at a supplier's send (`lib/content-check-send.ts`,
 * decided 2026-12-08): inert with no checker or an exempt send, the items it
 * builds from what is really sent, the texts it answers going back in their
 * own fields, the job it names, and a block that stops the send as a final,
 * refunded error. The run itself is stubbed: its own tests are
 * `content-check-run.test.ts`. Every fixture is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const run = vi.hoisted(() => ({
  active: vi.fn(async (_hook: string, _supplier?: string) => true),
  check: vi.fn(),
  /** The request hook's mode where a supplier is on, and the default provider's own. */
  mode: "enforce" as "record" | "enforce",
  kie: "enforce" as "off" | "record" | "enforce",
}))
const db = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, reads: 0, status: "processing" }))

vi.mock("@/lib/content-check-run.js", () => ({
  contentCheckActive: run.active,
  contentCheckRequestModes: async (supplier: string) => {
    const on = await run.active("request", supplier)
    const kie = run.kie
    return { mode: !on ? "off" : supplier === "kie" ? kie : run.mode, kie }
  },
  // A run that checked says the mode it ran in (the supplier's own); in record, as the run does, it
  // sends the request's own texts, never an answer.
  checkSupplierRequest: async (input: { supplier: string; items: Array<{ kind: string; text?: string }> }) => {
    const out = await run.check(input)
    if (!out || out.decision === null || out.mode !== undefined) return out
    const mode = input.supplier === "kie" ? run.kie : run.mode
    return mode === "record" ? { ...out, mode, texts: input.items.flatMap((i) => (i.kind === "text" ? [i.text!] : [])) } : { ...out, mode }
  },
}))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            db.reads++
            return { data: db.row, error: null }
          },
          // The job's own state, read by the cancellation check.
          single: async () => ({ data: { status: db.status, stop_requested_at: null }, error: null }),
        }),
      }),
    }),
  },
}))

import { clearContentChecker, registerContentChecker } from "../content-check.js"
import {
  ContentCheckBlockedError,
  checkKieSend,
  checkSupplierSend,
  checkSupplierSendOutcome,
  isContentCheckBlocked,
  routedContentCheckBlock,
  sendCheckItems,
  kieSendInert,
  sendJobIdOf,
  supplierSendInert,
  withSlotTexts,
} from "../content-check-send.js"
import { defaultContentCheckSettings, forgetCurrentContentCheckSettings, noteCurrentContentCheckSettings, parseContentCheckSettings } from "../content-check-settings.js"
import { _preparedRequestsHeldForTests, _resetPreparedRequestsForTests } from "../content-check-prepared.js"
import { runWithJobCancellation } from "../job-cancellation.js"
import { isDeterministicJobError } from "../deterministic-job-error.js"
import { jobBlockHintOf } from "../safety-block.js"

const JOB = "00000000-0000-4000-8000-0000000000a1"
const USER = "00000000-0000-4000-8000-0000000000b2"

const pass = (texts: string[]) => ({ decision: "pass", texts, block: null, checkId: "row-1" })

function useChecker() {
  registerContentChecker({ id: "example-checker", settingFields: [], onFailure: "block", maxWaitMs: 60_000, suppliers: ["alternate-route", "fal", "replicate", "kie"], check: async () => ({ verdict: "pass" }) as never })
}

beforeEach(() => {
  run.active.mockReset()
  run.active.mockResolvedValue(true)
  run.mode = "enforce"
  run.kie = "enforce"
  run.check.mockReset()
  db.row = null
  db.reads = 0
  db.status = "processing"
})

afterEach(() => {
  clearContentChecker()
  _resetPreparedRequestsForTests()
})

describe("inert unless a checker is registered and the send is checked", () => {
  it("with no checker: the same input, no run and no read", async () => {
    const input = { prompt: "a quiet lake" }
    expect(await checkSupplierSend("fal", input, { check: { texts: ["prompt"] } }, { jobId: JOB })).toBe(input)
    expect(run.active).not.toHaveBeenCalled()
    expect(db.reads).toBe(0)
  })

  it("an exempt send: the same input, even with a checker", async () => {
    useChecker()
    const input = { audio: "https://example.test/a.mp3" }
    expect(await checkSupplierSend("replicate", input, { exempt: "makes no picture" }, { jobId: JOB })).toBe(input)
    expect(run.active).not.toHaveBeenCalled()
  })

  it("the request hook or the supplier off: the same input, nothing read", async () => {
    useChecker()
    run.active.mockResolvedValue(false)
    const input = { prompt: "a quiet lake" }
    expect(await checkSupplierSend("fal", input, { check: { texts: ["prompt"] } }, { jobId: JOB })).toBe(input)
    expect(run.active).toHaveBeenCalledWith("request", "fal")
    expect(run.check).not.toHaveBeenCalled()
    expect(db.reads).toBe(0)
  })

  it("a send with nothing to look at is not checked", async () => {
    useChecker()
    const input = { prompt: "  ", image: "not-an-address" }
    expect(await checkSupplierSend("fal", input, { check: { texts: ["prompt"], images: ["image"] } }, { jobId: JOB })).toBe(input)
    expect(run.check).not.toHaveBeenCalled()
  })
})

describe("the items a send declares", () => {
  it("texts, pictures and videos by field, each address once, never an undeclared field", () => {
    const { items, slots } = sendCheckItems(
      {
        prompt: "a red kite",
        negative_prompt: "",
        image: "https://example.test/start.png",
        refs: ["https://example.test/r1.png", "https://example.test/start.png", 7],
        video: "https://example.test/clip.mp4",
        mask: "https://example.test/mask.png",
        audio: "https://example.test/voice.mp3",
      },
      { texts: ["prompt", "negative_prompt"], images: ["image", "refs"], videos: ["video"] },
    )
    expect(items).toEqual([
      { kind: "text", role: "prompt", text: "a red kite" },
      { kind: "image", role: "image", url: "https://example.test/start.png" },
      { kind: "image", role: "refs", url: "https://example.test/r1.png" },
      { kind: "video", role: "video", url: "https://example.test/clip.mp4" },
    ])
    expect(slots).toEqual([{ key: "prompt" }])
  })
})

describe("a checked send", () => {
  it("sends the texts the check answers, in their own fields, and keeps every other field", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["a calm kite", "no blur"]))
    const input = { prompt: "a red kite", negative_prompt: "blur", image: "https://example.test/f.png", seed: 4 }
    const sent = await checkSupplierSend("replicate", input, { check: { texts: ["prompt", "negative_prompt"], images: ["image"] }, model: "model-x" }, { jobId: JOB, model: "owner/slug" })
    expect(sent).toEqual({ prompt: "a calm kite", negative_prompt: "no blur", image: "https://example.test/f.png", seed: 4 })
    expect(input.prompt).toBe("a red kite")
    expect(run.check).toHaveBeenCalledWith(expect.objectContaining({ supplier: "replicate", jobId: JOB, model: "model-x" }))
  })

  it("the same texts back: the same input object", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["a red kite"]))
    const input = { prompt: "a red kite" }
    expect(await checkSupplierSend("fal", input, { check: { texts: ["prompt"] } }, { jobId: JOB })).toBe(input)
  })

  it("names the running job's owner from its context, and reads the row only for what the context lacks", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["x"]))
    db.row = { user_id: "someone-else", job_type: "image-to-video" }
    await runWithJobCancellation(JOB, USER, () => checkSupplierSend("fal", { prompt: "x" }, { check: { texts: ["prompt"] } }))
    expect(run.check).toHaveBeenLastCalledWith(expect.objectContaining({ jobId: JOB, userId: USER, jobType: "image-to-video" }))
    db.reads = 0
    await runWithJobCancellation(JOB, USER, () => checkSupplierSend("fal", { prompt: "x" }, { check: { texts: ["prompt"] } }, { jobType: "lip-sync" }))
    expect(db.reads).toBe(0)
    expect(run.check).toHaveBeenLastCalledWith(expect.objectContaining({ userId: USER, jobType: "lip-sync" }))
  })

  it("a job cancelled while its request was checked is not sent", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["x"]))
    db.status = "cancelled"
    await expect(
      runWithJobCancellation(JOB, USER, () => checkSupplierSend("fal", { prompt: "x" }, { check: { texts: ["prompt"] } })),
    ).rejects.toMatchObject({ name: "JobCancelledError" })
  })

  it("outside a job's context, the owner comes from the named job's row", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["x"]))
    db.row = { user_id: USER, job_type: "edit-image" }
    await checkSupplierSend("alternate-route", { prompt: "x" }, { check: { texts: ["prompt"] } }, { jobId: JOB })
    expect(run.check).toHaveBeenLastCalledWith(expect.objectContaining({ jobId: JOB, userId: USER, jobType: "edit-image" }))
  })

  it("a block stops the send: final, refunded, a policy-block hint with the block's sentence", async () => {
    useChecker()
    run.check.mockResolvedValue({ decision: "blocked", texts: ["x"], block: { message: "Not allowed here.", reason: "content-check" }, checkId: "row-2" })
    const err = await checkSupplierSend("fal", { prompt: "x" }, { check: { texts: ["prompt"] } }, { jobId: JOB }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect((err as Error).message).toBe("Not allowed here.")
    expect(isDeterministicJobError(err)).toBe(true)
    expect(isContentCheckBlocked(new Error("wrapped", { cause: err }))).toBe(true)
    expect(jobBlockHintOf(err)).toEqual({ kind: "policy-block", policyId: "content-check", reason: "Not allowed here.", hookPoint: "request" })
  })
})

describe("the start sites' helpers", () => {
  it("the job a provider send names: a routed video's, else a routed image's", () => {
    expect(sendJobIdOf(undefined)).toBeNull()
    expect(sendJobIdOf({ routeJob: { jobId: "v" } } as never)).toBe("v")
    expect(sendJobIdOf({ imageRouteJob: { jobId: "i" } } as never)).toBe("i")
  })

  it("a routed run's block keeps its sentence and is marked as the run's end", () => {
    const err = routedContentCheckBlock(new ContentCheckBlockedError("Not allowed here."))
    expect(err.message).toBe("Not allowed here.")
    expect(err.routedFailure).toBe(true)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(isContentCheckBlocked(err)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// The default provider (decided 2026-12-10)
// ---------------------------------------------------------------------------

describe("the synchronous test a send runs before the check", () => {
  it("inert for an exempt send and with no checker: a send then skips the check with no await", () => {
    expect(supplierSendInert({ exempt: "makes no picture" })).toBe(true)
    expect(supplierSendInert({ check: { texts: ["prompt"] } })).toBe(true)
    useChecker()
    expect(supplierSendInert({ check: { texts: ["prompt"] } })).toBe(false)
    expect(supplierSendInert({ exempt: "makes no picture" })).toBe(true)
  })
})

describe("the default provider's synchronous test", () => {
  afterEach(() => forgetCurrentContentCheckSettings())
  const on = parseContentCheckSettings({ request: "off", suppliers: { kie: "record" } })

  it("inert while the settings this process holds as current have the provider's own mode off; asks otherwise", () => {
    useChecker()
    const declared = { check: { texts: ["prompt"] } } as const
    // Nothing held as current: the send asks the settings (the async path).
    expect(kieSendInert(declared)).toBe(false)
    noteCurrentContentCheckSettings(defaultContentCheckSettings(), 1_000)
    expect(kieSendInert(declared)).toBe(true)
    // The request hook's mode never applies to the default provider: only its own.
    noteCurrentContentCheckSettings(parseContentCheckSettings({ request: "enforce", suppliers: { fal: true, replicate: true, alternateRoute: true } }), 1_000)
    expect(kieSendInert(declared)).toBe(true)
    noteCurrentContentCheckSettings(on, 1_000)
    expect(kieSendInert(declared)).toBe(false)
    expect(kieSendInert({ exempt: "makes no picture" })).toBe(true)
  })

  it("held settings past their window are not trusted", () => {
    vi.useFakeTimers()
    try {
      useChecker()
      noteCurrentContentCheckSettings(defaultContentCheckSettings(), 1_000)
      expect(kieSendInert({ check: { texts: ["prompt"] } })).toBe(true)
      vi.advanceTimersByTime(1_001)
      expect(kieSendInert({ check: { texts: ["prompt"] } })).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("fields in a list (`list[].field`)", () => {
  const input = {
    prompt: "a hall",
    dialogue_turns: [{ speaker_id: "s1", text: "first line" }, { speaker_id: "s2", text: "" }, "not an object", { speaker_id: "s1", text: "third line" }],
    elements: [{ image_urls: ["https://example.test/e1.png", "https://example.test/e2.png"] }, { video_url: "https://example.test/e.mp4" }],
  }

  it("reads each object's field, in order, and skips what is not one", () => {
    const { items, slots } = sendCheckItems(input, { texts: ["prompt", "dialogue_turns[].text"], images: ["elements[].image_urls"], videos: ["elements[].video_url"] })
    expect(items).toEqual([
      { kind: "text", role: "prompt", text: "a hall" },
      { kind: "text", role: "dialogue_turns[].text", text: "first line" },
      { kind: "text", role: "dialogue_turns[].text", text: "third line" },
      { kind: "image", role: "elements[].image_urls", url: "https://example.test/e1.png" },
      { kind: "image", role: "elements[].image_urls", url: "https://example.test/e2.png" },
      { kind: "video", role: "elements[].video_url", url: "https://example.test/e.mp4" },
    ])
    expect(slots.map((slot) => slot.nested?.index ?? null)).toEqual([null, 0, 3])
  })

  it("puts each answered text back into its own object, in a copy; the input is never changed", () => {
    const { slots } = sendCheckItems(input, { texts: ["prompt", "dialogue_turns[].text"] })
    const frozen = structuredClone(input)
    const sent = withSlotTexts(input, slots, ["a hall", "first line", "a calm line"])
    expect(sent).not.toBe(input)
    expect(sent.dialogue_turns).toEqual([{ speaker_id: "s1", text: "first line" }, { speaker_id: "s2", text: "" }, "not an object", { speaker_id: "s1", text: "a calm line" }])
    expect(sent.elements).toBe(input.elements)
    expect(input).toEqual(frozen)
    expect(withSlotTexts(input, slots, ["a hall", "first line", "third line"])).toBe(input)
  })

  it("a list of strings is one text per item, each answered back into its place", () => {
    const list = { prompt: "split", layer_prompts: ["the room", " ", "the lamp"] }
    const { items, slots } = sendCheckItems(list, { texts: ["prompt", "layer_prompts"] })
    expect(items.map((i) => i.kind === "text" && i.text)).toEqual(["split", "the room", "the lamp"])
    const sent = withSlotTexts(list, slots, ["split", "the room", "the desk lamp"])
    expect(sent).toEqual({ prompt: "split", layer_prompts: ["the room", " ", "the desk lamp"] })
    expect(list.layer_prompts).toEqual(["the room", " ", "the lamp"])
    expect(withSlotTexts(list, slots, ["split", "the room", "the lamp"])).toBe(list)
  })
})

describe("a declared limit on a text", () => {
  it("is handed to the run for each text item, by its field", async () => {
    useChecker()
    run.check.mockResolvedValue(pass(["a", "b", "c"]))
    const input = { text: "a", dialogue_turns: [{ text: "b" }, { text: "c" }] }
    await runWithJobCancellation(JOB, USER, () => checkSupplierSend("kie", input, { check: { texts: ["text", "dialogue_turns[].text"], maxChars: { "dialogue_turns[].text": 10 } } }))
    expect(run.check.mock.calls[0]![0]).toMatchObject({ supplier: "kie", textFields: ["text", "dialogue_turns[].text", "dialogue_turns[].text"], textCaps: [undefined, 10, 10] })
  })
})

describe("one check per request at the default provider's send", () => {
  const DECLARED = { check: { texts: ["prompt"], images: ["image_urls"] } } as const
  const first = { prompt: "a storm", image_urls: ["https://example.test/a.png"] }

  beforeEach(() => {
    useChecker()
    run.check.mockImplementation(async (req: { items: Array<{ kind: string; text?: string }> }) =>
      pass(req.items.flatMap((i) => (i.kind === "text" ? [i.text!.replace("storm", "breeze")] : []))))
  })

  it("the same request sent again in the job goes with the first answer, and is not asked again", async () => {
    const one = await runWithJobCancellation(JOB, USER, () => checkKieSend(first, DECLARED))
    const again = await runWithJobCancellation(JOB, USER, () => checkKieSend({ ...first, aspect_ratio: "adaptive" }, DECLARED))
    expect(one.prompt).toBe("a breeze")
    expect(again).toEqual({ ...first, aspect_ratio: "adaptive", prompt: "a breeze" })
    expect(run.check).toHaveBeenCalledOnce()
  })

  it("a request that already carries the answered texts is not asked again", async () => {
    await runWithJobCancellation(JOB, USER, () => checkKieSend(first, DECLARED))
    const carried = { ...first, prompt: "a breeze" }
    expect(await runWithJobCancellation(JOB, USER, () => checkKieSend(carried, DECLARED))).toBe(carried)
    expect(run.check).toHaveBeenCalledOnce()
  })

  it("another text, or a picture the first check never saw, is a request of its own", async () => {
    await runWithJobCancellation(JOB, USER, () => checkKieSend(first, DECLARED))
    await runWithJobCancellation(JOB, USER, () => checkKieSend({ ...first, prompt: "a calm sea" }, DECLARED))
    await runWithJobCancellation(JOB, USER, () => checkKieSend({ ...first, image_urls: ["https://example.test/other.png"] }, DECLARED))
    expect(run.check).toHaveBeenCalledTimes(3)
  })

  it("another job's same request is a request of its own", async () => {
    await runWithJobCancellation(JOB, USER, () => checkKieSend(first, DECLARED))
    await runWithJobCancellation("00000000-0000-4000-8000-0000000000a9", USER, () => checkKieSend(first, DECLARED))
    expect(run.check).toHaveBeenCalledTimes(2)
  })

  it("the alternate route's check of the job's request stands for the default provider's send of the same request", async () => {
    const routeShape = { prompt: "a storm", firstFrameUrl: "https://example.test/a.png" }
    const routed = await runWithJobCancellation(JOB, USER, () => checkSupplierSendOutcome("alternate-route", routeShape, { check: { texts: ["prompt"], images: ["firstFrameUrl"] } }))
    expect(routed).toEqual({ request: { ...routeShape, prompt: "a breeze" }, checked: true, mode: "enforce" })
    // The fallback: the same prompt and the same picture, in the default provider's own fields.
    const sent = await runWithJobCancellation(JOB, USER, () => checkKieSend({ prompt: "a storm", first_frame_url: "https://example.test/a.png" }, { check: { texts: ["prompt"], images: ["first_frame_url"] } }))
    expect(sent.prompt).toBe("a breeze")
    expect(run.check).toHaveBeenCalledOnce()
  })

  it("a fallback that carries a picture the route's check never saw (another, or one more) is checked as its own request", async () => {
    await runWithJobCancellation(JOB, USER, () => checkSupplierSendOutcome("alternate-route", { prompt: "a storm", firstFrameUrl: "https://example.test/a.png" }, { check: { texts: ["prompt"], images: ["firstFrameUrl"] } }))
    const fields = { check: { texts: ["prompt"], images: ["first_frame_url", "last_frame_url"] } } as const
    await runWithJobCancellation(JOB, USER, () => checkKieSend({ prompt: "a storm", first_frame_url: "https://example.test/a.png", last_frame_url: "https://example.test/extra.png" }, fields))
    await runWithJobCancellation(JOB, USER, () => checkKieSend({ prompt: "a storm", first_frame_url: "https://example.test/route-copy.jpg" }, fields))
    expect(run.check).toHaveBeenCalledTimes(3)
    expect(run.check.mock.calls.slice(1).map(([req]) => (req as { supplier: string }).supplier)).toEqual(["kie", "kie"])
    // Asked of its own items: the prompt as the job wrote it, and every picture it carries.
    expect((run.check.mock.calls[1]![0] as { items: unknown[] }).items).toEqual([
      { kind: "text", role: "prompt", text: "a storm" },
      { kind: "image", role: "first_frame_url", url: "https://example.test/a.png" },
      { kind: "image", role: "last_frame_url", url: "https://example.test/extra.png" },
    ])
  })

  it("with the route's switch off its check is not asked, so the default provider's send is checked as its own", async () => {
    run.active.mockImplementation(async (_hook: string, supplier?: string) => supplier !== "alternate-route")
    const routed = await runWithJobCancellation(JOB, USER, () => checkSupplierSendOutcome("alternate-route", { prompt: "a storm" }, { check: { texts: ["prompt"] } }))
    expect(routed.checked).toBe(false)
    await runWithJobCancellation(JOB, USER, () => checkKieSend({ prompt: "a storm" }, { check: { texts: ["prompt"] } }))
    expect(run.check).toHaveBeenCalledOnce()
    expect(run.check.mock.calls[0]![0]).toMatchObject({ supplier: "kie" })
  })

  // The default provider's own mode against the mode the earlier check ran in (decided 2026-12-10):
  // enforce covers enforce and record, record covers record only; a send in record never takes an answer.
  describe("the mode the earlier check ran in", () => {
    const ROUTE = { check: { texts: ["prompt"], images: ["firstFrameUrl"] } } as const
    const KIE = { check: { texts: ["prompt"], images: ["first_frame_url"] } } as const
    const routeShape = { prompt: "a storm", firstFrameUrl: "https://example.test/a.png" }
    const fallback = { prompt: "a storm", first_frame_url: "https://example.test/a.png" }
    const viaRoute = () => runWithJobCancellation(JOB, USER, () => checkSupplierSendOutcome("alternate-route", routeShape, ROUTE))
    const viaKie = (input: Record<string, unknown> = fallback) => runWithJobCancellation(JOB, USER, () => checkKieSend(input, KIE))

    it("route in enforce, the default provider in record: not asked again, and the send keeps its own texts", async () => {
      run.mode = "enforce"
      run.kie = "record"
      expect((await viaRoute()).request.prompt).toBe("a breeze")
      expect((await viaKie()).prompt).toBe("a storm")
      expect(run.check).toHaveBeenCalledOnce()
    })

    it("route in record, the default provider in enforce: the default provider's send is checked as its own", async () => {
      run.mode = "record"
      run.kie = "enforce"
      await viaRoute()
      expect((await viaKie()).prompt).toBe("a breeze")
      expect(run.check).toHaveBeenCalledTimes(2)
      expect(run.check.mock.calls[1]![0]).toMatchObject({ supplier: "kie" })
    })

    it("the same mode: enforce goes with the route's answer, record with its own texts; neither is asked again", async () => {
      run.mode = "enforce"
      run.kie = "enforce"
      await viaRoute()
      expect((await viaKie()).prompt).toBe("a breeze")
      expect(run.check).toHaveBeenCalledOnce()
      _resetPreparedRequestsForTests()
      run.check.mockClear()
      run.mode = "record"
      run.kie = "record"
      await viaRoute()
      expect((await viaKie()).prompt).toBe("a storm")
      expect(run.check).toHaveBeenCalledOnce()
    })

    it("a send's own check in record, then the provider set to enforce: checked again, as its own", async () => {
      run.kie = "record"
      expect((await viaKie()).prompt).toBe("a storm")
      run.kie = "enforce"
      expect((await viaKie()).prompt).toBe("a breeze")
      expect(run.check).toHaveBeenCalledTimes(2)
    })

    it("nothing is kept while the default provider is not checked: the route's check is not written down", async () => {
      run.kie = "off"
      await viaRoute()
      expect(_preparedRequestsHeldForTests()).toEqual({ jobs: 0, bytes: 0 })
      run.kie = "enforce"
      await viaKie()
      expect(run.check).toHaveBeenCalledTimes(2)
    })
  })

  it("a send with no job to name is checked each time (nothing to tell its sends apart by)", async () => {
    await checkKieSend(first, DECLARED, { jobId: null })
    await checkKieSend(first, DECLARED, { jobId: null })
    expect(run.check).toHaveBeenCalledTimes(2)
  })
})
