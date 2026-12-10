/**
 * The default provider's sends through the real check (decided 2026-12-10):
 * the KIE client's own creates (`createKieTask`, `runKieTask`), the send
 * helper, the run and the mode table, with KIE's API on a stubbed `fetch`.
 *
 * - With no checker, an exempt send, or the switch off: the request on the
 *   wire is the request as given, and nothing more is read.
 * - `enforce`: the replaced text on the wire in its own field, the caller's
 *   input unchanged, recorded under `kie`; a failing picture refused before
 *   anything is sent, as the final, refunded block.
 * - `record`: the request's own texts go out, recorded as would-rewrite.
 * - One check per request: a resend after a task KIE timed out, and the same
 *   request sent again in the job, go with the first answer and are not asked
 *   again; a request the alternate route's check answered is not asked again.
 *
 * Only the settings, the check's record, the store of the sent texts and the
 * job's row are stubbed. The checker is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const JOB = "00000000-0000-4000-8000-0000000000e3"
const USER = "00000000-0000-4000-8000-0000000000e4"

const h = vi.hoisted(() => ({
  settings: null as unknown,
  settingsReads: 0,
  recorded: [] as Array<Record<string, unknown>>,
  stored: [] as unknown[],
  tables: [] as string[],
  asked: 0,
}))

vi.mock("@/lib/config.js", async (orig) => {
  const actual = await orig<typeof import("../../lib/config.js")>()
  return { ...actual, config: { ...actual.config, KIE_API_KEY: "test-key", KIE_API_BASE_URL: "https://kie.example", NODE_ENV: "test" } }
})
vi.mock("@/lib/reconcile/fire-on-task-created.js", () => ({ fireOnTaskCreated: vi.fn(async () => {}) }))
vi.mock("@/lib/provider-safety.js", async (orig) => ({
  ...(await orig<typeof import("../../lib/provider-safety.js")>()),
  applyProviderSafety: async (_entry: unknown, input: Record<string, unknown>) => input,
}))
vi.mock("@/lib/app-settings.js", () => ({
  getAppSettings: async () => {
    h.settingsReads++
    return { content_check_settings: h.settings }
  },
}))
vi.mock("@/lib/content-check-audit.js", () => ({
  recordContentCheck: async (row: Record<string, unknown>) => {
    h.recorded.push(row)
    return "00000000-0000-4000-8000-0000000000c8"
  },
}))
vi.mock("@/lib/content-check-sent-texts.js", async (orig) => ({
  ...(await orig<typeof import("../../lib/content-check-sent-texts.js")>()),
  storeSentTexts: async (row: unknown) => {
    h.stored.push(row)
    return true
  },
}))
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      h.tables.push(table)
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { user_id: USER, job_type: "generate-image" }, error: null }),
            single: async () => ({ data: { status: "processing", stop_requested_at: null }, error: null }),
          }),
        }),
      }
    },
  },
}))

import { clearContentChecker, getContentChecker, registerContentChecker, type ContentCheckAnswer, type ContentCheckRequest } from "../../lib/content-check.js"
import { ContentCheckBlockedError, checkSupplierSendOutcome } from "../../lib/content-check-send.js"
import { _resetPreparedRequestsForTests } from "../../lib/content-check-prepared.js"
import { forgetCurrentContentCheckSettings, noteCurrentContentCheckSettings, parseContentCheckSettings } from "../../lib/content-check-settings.js"
import { runWithJobCancellation } from "../../lib/job-cancellation.js"
import { jobBlockHintOf } from "../../lib/safety-block.js"
import { isDeterministicJobError } from "../../lib/deterministic-job-error.js"
import { createKieTask, runKieTask } from "../kie/client.js"
import { KIE_IMAGE_SEND, routeAnsweredSend } from "../kie/content-check-fields.js"

const REFUSED = "This request isn't allowed under our content rules."
const PIC = "https://media.example/in.png"
const ROUGH_PIC = "https://media.example/rough.png"

/** The invented checker: a "rough" picture fails; "storm" passes with "storm" replaced by "breeze"; anything else passes. */
function useChecker(): void {
  registerContentChecker({
    id: "example-checker",
    // The default provider is asked only of a checker that lists it.
    suppliers: ["alternate-route", "fal", "replicate", "kie"],
    settingFields: [],
    onFailure: "block",
    maxWaitMs: 60_000,
    check: async (request: ContentCheckRequest): Promise<ContentCheckAnswer> => {
      h.asked++
      if (request.items.some((i) => i.kind === "image" && i.url.includes("rough"))) return { outcome: "fail" }
      const texts = request.items.flatMap((i) => (i.kind === "text" ? [i.text] : []))
      if (texts.some((t) => t.includes("storm"))) return { outcome: "pass", replacementTexts: texts.map((t) => (t.includes("storm") ? t.replaceAll("storm", "breeze") : undefined)) }
      return { outcome: "pass" }
    },
  })
}

type Mode = "off" | "record" | "enforce"
/** The request hook's mode, the default provider's own mode, and the route's switch. */
const settings = (request: Mode, kie: Mode, alternateRoute = false) => ({
  request, result: "enforce", suppliers: { alternateRoute, fal: true, replicate: true, kie }, checker: {},
})

let fetchMock: ReturnType<typeof vi.fn>
const bodies = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/createTask")).map(([, init]) => JSON.parse((init as { body: string }).body) as { model: string; input: Record<string, unknown> })
const inJob = <T,>(fn: () => Promise<T>): Promise<T> => runWithJobCancellation(JOB, USER, fn)

beforeEach(() => {
  h.settings = settings("enforce", "enforce")
  h.settingsReads = 0
  h.recorded = []
  h.stored = []
  h.tables = []
  h.asked = 0
  fetchMock = vi.fn(async (url: string) =>
    String(url).includes("/createTask")
      ? new Response(JSON.stringify({ code: 200, data: { taskId: `t-${fetchMock.mock.calls.length}` } }), { status: 200 })
      : new Response(JSON.stringify({ code: 200, data: { state: "success", resultJson: JSON.stringify({ resultUrls: ["https://x/out.png"] }) } }), { status: 200 }))
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  clearContentChecker()
  _resetPreparedRequestsForTests()
  forgetCurrentContentCheckSettings()
})

describe("nothing changes until the default provider's check is on", () => {
  it("no checker installed: the request on the wire is the request as given, and nothing is read", async () => {
    const input = { prompt: "a storm", image_urls: [PIC] }
    await inJob(() => createKieTask("example/model", input, KIE_IMAGE_SEND, { modelKey: "nano-banana-pro" }))
    expect(bodies()).toEqual([{ model: "example/model", input }])
    expect(h.settingsReads).toBe(0)
    // The job's own state, read by the cancel check every create makes before it sends: nothing more.
    expect(h.tables).toEqual(["jobs"])
    expect(h.recorded).toEqual([])
  })

  it("a checker installed, the provider's mode off (a stored row from before it): the same request, only the cached settings read", async () => {
    useChecker()
    // As getAppSettings reads such a row.
    h.settings = parseContentCheckSettings({ request: "enforce", result: "enforce", suppliers: { alternateRoute: true, fal: true, replicate: true }, checker: {} })
    const input = { prompt: "a storm", image_urls: [PIC] }
    await inJob(() => createKieTask("example/model", input, KIE_IMAGE_SEND, { modelKey: "nano-banana-pro" }))
    expect(bodies()).toEqual([{ model: "example/model", input }])
    expect(h.asked).toBe(0)
    // The cancel check's own read, as with no checker: no row read for the check, no record.
    expect(h.tables).toEqual(["jobs"])
    expect(h.recorded).toEqual([])
  })

  it("a checker installed, the provider's mode off in the settings the process holds as current: not even the settings are read", async () => {
    useChecker()
    h.settings = settings("enforce", "off")
    noteCurrentContentCheckSettings(parseContentCheckSettings(h.settings), 1_000)
    const input = { prompt: "a storm", image_urls: [PIC] }
    await inJob(() => createKieTask("example/model", input, KIE_IMAGE_SEND, { modelKey: "nano-banana-pro" }))
    expect(bodies()).toEqual([{ model: "example/model", input }])
    expect(h.settingsReads).toBe(0)
    expect(h.asked).toBe(0)
    expect(h.tables).toEqual(["jobs"])
  })

  it("an exempt send is never asked, the provider's mode on", async () => {
    useChecker()
    await inJob(() => createKieTask("example/model", { prompt: "a storm" }, { exempt: "makes no picture" }))
    expect(bodies()[0]!.input.prompt).toBe("a storm")
    expect(h.asked).toBe(0)
    expect(h.settingsReads).toBe(0)
  })
})

describe("enforce", () => {
  it("a replaced text goes out in its own field; the caller's input is unchanged; recorded under kie, its texts kept", async () => {
    useChecker()
    const input = { prompt: "a storm at sea", image_urls: [PIC], resolution: "2K" }
    const frozen = structuredClone(input)
    await inJob(() => createKieTask("example/model", input, KIE_IMAGE_SEND, { modelKey: "nano-banana-pro" }))
    expect(bodies()[0]!.input).toEqual({ ...frozen, prompt: "a breeze at sea" })
    expect(input).toEqual(frozen)
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "kie", hook: "request", mode: "enforce", decision: "rewritten", textReplaced: true, jobId: JOB, model: "nano-banana-pro" })
    expect(h.stored).toHaveLength(1)
  })

  it("a failing input picture refuses the request before anything is sent: final, refunded, the request's sentence", async () => {
    useChecker()
    const err = await inJob(() => createKieTask("example/model", { prompt: "a calm sea", image_urls: [ROUGH_PIC] }, KIE_IMAGE_SEND)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect((err as Error).message).toBe(REFUSED)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(jobBlockHintOf(err)).toMatchObject({ kind: "policy-block", policyId: "content-check", hookPoint: "request" })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "kie", decision: "blocked" })
  })
})

describe("a checker that does not list the default provider", () => {
  it("is never asked about it, whatever its mode; the request goes as given, with no read of its own", async () => {
    useChecker()
    const listed = getContentChecker()!
    registerContentChecker({ ...listed, suppliers: undefined })
    h.settings = settings("enforce", "enforce", true)
    const input = { prompt: "a storm", image_urls: [PIC] }
    await inJob(() => createKieTask("example/model", input, KIE_IMAGE_SEND, { modelKey: "nano-banana-pro" }))
    expect(bodies()).toEqual([{ model: "example/model", input }])
    expect(h.asked).toBe(0)
    expect(h.settingsReads).toBe(0)
    expect(h.recorded).toEqual([])
    // The route's request is still asked: it is one of the three it judges.
    await inJob(() => checkSupplierSendOutcome("alternate-route", { prompt: "a storm" }, { check: { texts: ["prompt"] } }))
    expect(h.asked).toBe(1)
  })

  it("one that lists only the default provider is never asked about the route's request", async () => {
    useChecker()
    registerContentChecker({ ...getContentChecker()!, suppliers: ["kie"] })
    h.settings = settings("enforce", "enforce", true)
    const routed = await inJob(() => checkSupplierSendOutcome("alternate-route", { prompt: "a storm" }, { check: { texts: ["prompt"] } }))
    expect(routed).toEqual({ request: { prompt: "a storm" }, checked: false })
    expect(h.asked).toBe(0)
  })
})

describe("the default provider's own mode", () => {
  it("never the request hook's: the hook off and the provider in enforce is enforced; the hook in enforce and the provider in record is recorded", async () => {
    useChecker()
    h.settings = settings("off", "enforce")
    await inJob(() => createKieTask("example/model", { prompt: "a storm" }, KIE_IMAGE_SEND))
    expect(bodies()[0]!.input.prompt).toBe("a breeze")
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "kie", mode: "enforce", decision: "rewritten" })
    _resetPreparedRequestsForTests()
    h.settings = settings("enforce", "record")
    await inJob(() => createKieTask("example/model", { prompt: "a storm" }, KIE_IMAGE_SEND))
    expect(bodies()[1]!.input.prompt).toBe("a storm")
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "kie", mode: "record", decision: "would_rewrite" })
  })
})

// A subject's name is read, never replaced (decided 2026-12-10).
describe("a name, read and never replaced", () => {
  const NAMED = { check: { texts: ["prompt", "elements[].name"], images: ["elements[].image_urls"], fixedTexts: ["elements[].name"] } } as const

  it("enforce: a name the check would replace refuses the request; nothing is sent", async () => {
    useChecker()
    const err = await inJob(() => createKieTask("model/k", { prompt: "a calm sea", elements: [{ name: "storm_rider", image_urls: [PIC] }] }, NAMED)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect((err as Error).message).toBe(REFUSED)
    expect(isDeterministicJobError(err)).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "kie", decision: "blocked", textReplaced: false })
  })

  it("enforce: a failing prompt beside a passing name is still rewritten; the name goes as it is", async () => {
    useChecker()
    await inJob(() => createKieTask("model/k", { prompt: "a storm", elements: [{ name: "Ada", image_urls: [PIC] }] }, NAMED))
    expect(bodies()[0]!.input).toEqual({ prompt: "a breeze", elements: [{ name: "Ada", image_urls: [PIC] }] })
  })

  it("record: unchanged, the request's own texts go out", async () => {
    useChecker()
    h.settings = settings("record", "record")
    await inJob(() => createKieTask("model/k", { prompt: "a calm sea", elements: [{ name: "storm_rider", image_urls: [PIC] }] }, NAMED))
    expect(bodies()[0]!.input).toEqual({ prompt: "a calm sea", elements: [{ name: "storm_rider", image_urls: [PIC] }] })
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "kie", mode: "record", decision: "would_rewrite" })
  })
})

describe("record", () => {
  it("the request's own texts go out, recorded as a rewrite that would have been made", async () => {
    useChecker()
    h.settings = settings("record", "record")
    await inJob(() => createKieTask("example/model", { prompt: "a storm" }, KIE_IMAGE_SEND))
    expect(bodies()[0]!.input.prompt).toBe("a storm")
    expect(h.recorded.at(-1)).toMatchObject({ supplier: "kie", mode: "record", decision: "would_rewrite" })
  })
})

describe("one check per request", () => {
  it("runKieTask's resend after a task KIE timed out goes with the same answered texts, asked once", async () => {
    useChecker()
    vi.useFakeTimers()
    let created = 0
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("/createTask")) return new Response(JSON.stringify({ code: 200, data: { taskId: `t-${++created}` } }), { status: 200 })
      const id = /taskId=([\w-]+)/.exec(String(url))![1]
      const data = id === "t-1"
        ? { taskId: id, state: "fail", failCode: "524", failMsg: "generate task timeout." }
        : { taskId: id, state: "success", resultJson: JSON.stringify({ resultUrls: ["https://x/out.png"] }) }
      return new Response(JSON.stringify({ code: 200, data }), { status: 200 })
    })
    const pending = inJob(() => runKieTask("example/model", { prompt: "a storm" }, KIE_IMAGE_SEND, 3))
    await vi.advanceTimersByTimeAsync(60_000)
    await pending
    expect(bodies().map((b) => b.input.prompt)).toEqual(["a breeze", "a breeze"])
    expect(h.asked).toBe(1)
    expect(h.recorded).toHaveLength(1)
  })

  it("the same request sent again in the job (an edit resend, another model) goes with the first answer, asked once", async () => {
    useChecker()
    await inJob(() => createKieTask("model/a", { prompt: "a storm", image_urls: [PIC] }, KIE_IMAGE_SEND))
    await inJob(() => createKieTask("model/b", { prompt: "a storm", input_urls: [PIC], aspect_ratio: "adaptive" }, KIE_IMAGE_SEND))
    expect(bodies().map((b) => b.input.prompt)).toEqual(["a breeze", "a breeze"])
    expect(h.asked).toBe(1)
  })

  it("a request the alternate route's check answered goes with that answer and is not asked again as the default provider's", async () => {
    useChecker()
    h.settings = settings("enforce", "enforce", true)
    const routed = await inJob(() => checkSupplierSendOutcome("alternate-route", { prompt: "a storm", firstFrameUrl: PIC }, { check: { texts: ["prompt"], images: ["firstFrameUrl"] } }))
    expect(routed.request.prompt).toBe("a breeze")
    // The route fell back: its default request carries the answer (or the job's own texts, when it went unanswered here).
    await inJob(() => createKieTask("model/v", { prompt: "a storm", first_frame_url: PIC }, { check: { texts: ["prompt"], images: ["first_frame_url"] } }))
    await inJob(() => createKieTask("model/v", { prompt: "a breeze", first_frame_url: PIC }, routeAnsweredSend({ check: { texts: ["prompt"], images: ["first_frame_url"] } })))
    expect(bodies().map((b) => b.input.prompt)).toEqual(["a breeze", "a breeze"])
    expect(h.asked).toBe(1)
    expect(h.recorded.map((r) => r.supplier)).toEqual(["alternate-route"])
  })

  // A send carrying the route's answered texts declares the lane's media only (decided 2026-12-10).
  describe("a send carrying the texts the route's check answered", () => {
    const LANE = { check: { texts: ["prompt"], images: ["first_frame_url"] } } as const
    const asked: ContentCheckRequest[] = []
    const watch = () => {
      asked.length = 0
      const checker = getContentChecker()!
      registerContentChecker({ ...checker, check: async (request, tools) => (asked.push(request), checker.check(request, tools)) })
    }

    it("in another process (nothing kept here): its pictures alone are asked, its answered texts never", async () => {
      useChecker()
      watch()
      await inJob(() => createKieTask("model/v", { prompt: "a storm", first_frame_url: PIC }, routeAnsweredSend(LANE)))
      expect(asked).toHaveLength(1)
      expect(asked[0]!.items).toEqual([{ kind: "image", role: "first_frame_url", url: PIC }])
      expect(bodies()[0]!.input.prompt).toBe("a storm")
    })

    it("with a picture the route's check never saw (the route's own copy of it): only the media is checked, once", async () => {
      useChecker()
      h.settings = settings("enforce", "enforce", true)
      await inJob(() => checkSupplierSendOutcome("alternate-route", { prompt: "a storm", firstFrameUrl: PIC }, { check: { texts: ["prompt"], images: ["firstFrameUrl"] } }))
      watch()
      const copy = "https://example.test/route-copy.jpg"
      await inJob(() => createKieTask("model/v", { prompt: "a breeze", first_frame_url: copy }, routeAnsweredSend(LANE)))
      expect(asked.map((r) => r.items)).toEqual([[{ kind: "image", role: "first_frame_url", url: copy }]])
      expect(bodies()[0]!.input.prompt).toBe("a breeze")
    })

    it("a picture that fails there refuses the send, before anything is sent", async () => {
      useChecker()
      const err = await inJob(() => createKieTask("model/v", { prompt: "a breeze", first_frame_url: ROUGH_PIC }, routeAnsweredSend(LANE))).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ContentCheckBlockedError)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it("a lane with no picture or video declares nothing to ask", () => {
      expect(routeAnsweredSend({ check: { texts: ["prompt"] } })).toEqual({ exempt: expect.stringMatching(/no picture or video/) })
      expect(routeAnsweredSend({ exempt: "makes no picture" })).toEqual({ exempt: "makes no picture" })
    })
  })

  it("a fallback with a picture the route's check never saw is checked as the default provider's own request", async () => {
    useChecker()
    h.settings = settings("enforce", "enforce", true)
    await inJob(() => checkSupplierSendOutcome("alternate-route", { prompt: "a storm", firstFrameUrl: PIC }, { check: { texts: ["prompt"], images: ["firstFrameUrl"] } }))
    const err = await inJob(() => createKieTask("model/v", { prompt: "a storm", first_frame_url: PIC, last_frame_url: ROUGH_PIC }, { check: { texts: ["prompt"], images: ["first_frame_url", "last_frame_url"] } })).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ContentCheckBlockedError)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(h.recorded.map((r) => r.supplier)).toEqual(["alternate-route", "kie"])
  })
})
