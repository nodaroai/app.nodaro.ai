/**
 * The stop rule (lib/stop-rule.ts, decided 2026-12-05 for every job): a job
 * whose paid call already went out — a provider task (a route's claim
 * included), a video's send mark, or a synchronous call billed whole that has
 * started — is never cancelled or refunded by a stop; it finishes in the
 * library and is charged.
 *
 * Two halves must agree: the predicate every cancel reads
 * (`finishesWhenStopped`) and the filters every cancel's write carries
 * (`withUnsentFilters`). The last block runs those filters over an in-memory
 * table and holds them to the predicate row by row: a write never cancels a
 * row the read would leave running, and never leaves one the read would cancel.
 */
import { describe, expect, it } from "vitest"
import { ROUTABLE_VIDEO_MODELS } from "@nodaro/render-rules"
import { EXTEND_REFERENCE_IMAGE_PROVIDERS, TAIL_RECIPES } from "../extend-recipe.js"
import {
  finishesWhenStopped,
  followedLane,
  followsStartedRunToEnd,
  stopsAtSegmentBoundary,
  stoppedFinishingError,
  unstartedSegmentJob,
  withUnsentFilters,
  STOPPED_FINISHING_CODE,
  STOPPED_FINISHING_MESSAGE,
  TIMED_OUT_FINISHING_CODE,
  TIMED_OUT_FINISHING_MESSAGE,
  UNSENT_FILTER_COLUMNS,
  type StopRuleRow,
  type UnsentFilterable,
} from "../stop-rule.js"
import { memorySupabase } from "../../test/memory-tables.js"

const T0 = "2026-12-05T10:00:00Z"

describe("finishesWhenStopped — the paid call went out", () => {
  it.each<[string, StopRuleRow]>([
    ["a provider task, on any job (an image)", { job_type: "generate-image", provider_task_id: "kie-task-1" }],
    ["a provider task on a video of a model the route does not follow", { job_type: "image-to-video", model: "kling-3.0", provider_task_id: "kie-task-2" }],
    ["a route's claim (its task reference before the provider's)", { job_type: "voiced-video", provider_task_id: "alt:claimed" }],
    ["a video's send mark, before any task id", { job_type: "extend-video", video_send_started_at: T0 }],
    ["a synchronous call billed whole (speech)", { job_type: "text-to-speech", provider_kind: "elevenlabs-sync", provider_call_started_at: T0 }],
    ["a synchronous call billed whole (a voice made by a song model)", { job_type: "suno-voice", provider_kind: "kie-suno-voice-create", provider_call_started_at: T0 }],
    ["a synchronous call of a kind added later (held by default)", { job_type: "plugin-step", provider_kind: "plugin-voice-call", provider_call_started_at: T0 }],
  ])("%s", (_label, row) => {
    expect(finishesWhenStopped(row)).toBe(true)
  })
})

describe("finishesWhenStopped — nothing paid went out yet (a stop cancels and refunds)", () => {
  it.each<[string, StopRuleRow]>([
    ["a fresh row", { job_type: "generate-image" }],
    ["an empty task id", { job_type: "generate-image", provider_task_id: "" }],
    ["a null task id", { job_type: "generate-image", provider_task_id: null }],
    ["the worker's pickup beat (not a call)", { job_type: "generate-image", provider_kind: "pre-task", provider_call_started_at: T0 }],
    ["a measured LLM call (D10 settles it at its actual)", { job_type: "llm-chat", provider_kind: "anthropic-sync", provider_call_started_at: T0 }],
    ["a measured LLM stream the heartbeat watches (the same rule)", { job_type: "llm-chat", provider_kind: "anthropic-sync-heartbeat", provider_call_started_at: T0 }],
    ["a Copilot turn (measured too)", { job_type: "copilot", provider_kind: "copilot-turn", provider_call_started_at: T0 }],
    ["a synchronous kind stamped without its start", { job_type: "text-to-speech", provider_kind: "elevenlabs-sync", provider_call_started_at: null }],
    ["a call start with no kind", { job_type: "text-to-speech", provider_kind: null, provider_call_started_at: T0 }],
    ["a call start with an empty kind", { job_type: "text-to-speech", provider_kind: "", provider_call_started_at: T0 }],
    ["a followed model's lane before its task (the free cancel)", { job_type: "image-to-video", model: "seedance-2-5" }],
  ])("%s", (_label, row) => {
    expect(finishesWhenStopped(row)).toBe(false)
  })
})

describe("withUnsentFilters — the write half", () => {
  interface Recorder extends UnsentFilterable<Recorder> {
    readonly calls: Array<[string, unknown[]]>
  }
  function recorder(): Recorder {
    const calls: Array<[string, unknown[]]> = []
    const q: Recorder = {
      calls,
      is: (column: string, value: null) => (calls.push(["is", [column, value]]), q),
      or: (filters: string) => (calls.push(["or", [filters]]), q),
    }
    return q
  }

  it("names no task, no billed synchronous start, and no send mark", () => {
    expect(withUnsentFilters(recorder(), true).calls).toEqual([
      ["is", ["provider_task_id", null]],
      ["or", ["provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(pre-task,anthropic-sync,anthropic-sync-heartbeat,copilot-turn)"]],
      ["is", ["video_send_started_at", null]],
    ])
  })

  it("leaves the send mark out on a database that does not have the column yet", () => {
    expect(withUnsentFilters(recorder(), false).calls).toEqual([
      ["is", ["provider_task_id", null]],
      ["or", ["provider_call_started_at.is.null,provider_kind.is.null,provider_kind.in.(pre-task,anthropic-sync,anthropic-sync-heartbeat,copilot-turn)"]],
    ])
  })
})

describe("the read and the write agree, row by row", () => {
  // The task ids a writer stores (none stores an empty one: the predicate's
  // guard against it is defensive, and the write's `is null` leaves it).
  const taskStates = [{}, { provider_task_id: "task-1" }, { provider_task_id: "alt:claimed" }]
  const callStates = [
    {},
    { provider_kind: "pre-task", provider_call_started_at: T0 },
    { provider_kind: "anthropic-sync", provider_call_started_at: T0 },
    { provider_kind: "anthropic-sync-heartbeat", provider_call_started_at: T0 },
    { provider_kind: "copilot-turn", provider_call_started_at: T0 },
    { provider_kind: "elevenlabs-sync", provider_call_started_at: T0 },
    { provider_kind: "kie-suno-voice-create", provider_call_started_at: T0 },
    { provider_kind: "elevenlabs-sync" },
    { provider_call_started_at: T0 },
  ]
  const sendStates = [{}, { video_send_started_at: T0 }]
  const rows = taskStates.flatMap((task, a) =>
    callStates.flatMap((call, b) =>
      sendStates.map((send, c) => ({
        id: `r-${a}-${b}-${c}`, status: "processing", job_type: "generate-image",
        provider_task_id: null, provider_kind: null, provider_call_started_at: null, video_send_started_at: null,
        ...task, ...call, ...send,
      }) as Record<string, unknown>),
    ),
  )

  type Replay = Record<string, (...args: unknown[]) => Replay> & UnsentFilterable<Replay>

  it("a cancel's write flips exactly the rows the rule would cancel", async () => {
    const db = memorySupabase({ tables: { jobs: rows.map((r) => ({ ...r })) } })
    const write = withUnsentFilters((db.from("jobs") as unknown as Replay).update!({ status: "cancelled" }), true)
    const { data } = await (write.select!(`id, ${UNSENT_FILTER_COLUMNS}`) as unknown as PromiseLike<{ data: Array<{ id: string }> | null }>)
    const flipped = new Set((data ?? []).map((r) => r.id))
    for (const row of rows) {
      expect({ id: row.id, flipped: flipped.has(row.id as string) }).toEqual({ id: row.id, flipped: !finishesWhenStopped(row) })
    }
    expect(flipped.size).toBeGreaterThan(0)
    expect(flipped.size).toBeLessThan(rows.length)
  })
})

describe("the lanes and the error", () => {
  it("a resume leaves a started lane to finish only on a model whose route follows it", () => {
    expect(followsStartedRunToEnd("seedance-2-5")).toBe(true)
    expect(followsStartedRunToEnd("magi-2")).toBe(true)
    expect(followsStartedRunToEnd("kling-3.0")).toBe(false)
    // Every model a route may take follows a started run (decided 2026-12-09).
    for (const model of ROUTABLE_VIDEO_MODELS) expect({ model, follows: followsStartedRunToEnd(model) }).toEqual({ model, follows: true })
    expect(followedLane({ job_type: "image-to-video", model: "kling-4" })).toBe(true)
    expect(followedLane({ job_type: "image-to-video", model: "seedance-2" })).toBe(true)
    expect(followedLane({ inputType: "extend-video", model: "seedance-2-5-flash" })).toBe(true)
    expect(followedLane({ job_type: "image-to-video", model: "kling-3.0" })).toBe(false)
    expect(followedLane({ job_type: "generate-image", model: "seedance-2-5" })).toBe(false)
  })

  // An Extend Video provider is followed when its recipe's continuation is made by a
  // routable model through that model's own send, which marks it on either route,
  // and not when the recipe runs on a lane of its own (`transport`), whose send
  // nothing marks (decided 2026-12-09). Read from the recipe table, so a new
  // recipe takes its answer from its data.
  it("an Extend Video provider follows its recipe's generation model through that model's send, and no other lane", () => {
    const recipes = Object.entries(TAIL_RECIPES)
    expect(recipes.length).toBeGreaterThan(0)
    for (const [provider, recipe] of recipes) {
      const follows = recipe.transport === undefined && ROUTABLE_VIDEO_MODELS.includes(recipe.genModel)
      expect({ provider, follows: followsStartedRunToEnd(provider) }).toEqual({ provider, follows })
      expect({ provider, lane: followedLane({ job_type: "extend-video", model: provider }) }).toEqual({ provider, lane: follows })
    }
    // What that reads today, by name, so a recipe that joins or leaves either
    // side is a change this test is told of: every Seedance 2.x extend,
    // HappyWan's, HappyWan Prime's, Kling 4.0's and Muse Video 2.0's (Seedance 2.6
    // Flash's on its route alone, which cannot cancel a run either); not Gemini
    // Omni Flash 1.2's (its own lane).
    expect(recipes.filter(([p]) => followsStartedRunToEnd(p)).map(([p]) => p).sort()).toEqual([
      "happywan-extend",
      "happywan-prime-extend",
      "kling-4-extend",
      "muse-video-2-extend",
      "seedance-2-0-extend",
      "seedance-2-5-extend",
      "seedance-2-5-flash-extend",
      "seedance-2-6-flash-extend",
    ])
    expect(recipes.filter(([p]) => !followsStartedRunToEnd(p)).map(([p]) => p)).toEqual(["gemini-omni-flash-1-2-extend"])
  })

  it("the Seedance extends, listed by id before, are followed as before; a retired id is not", () => {
    expect(EXTEND_REFERENCE_IMAGE_PROVIDERS.length).toBeGreaterThan(0)
    for (const provider of EXTEND_REFERENCE_IMAGE_PROVIDERS) expect({ provider, follows: followsStartedRunToEnd(provider) }).toEqual({ provider, follows: true })
    expect(followsStartedRunToEnd("seedance-2-extend")).toBe(false)
  })

  it("a segmented video job stops at its boundary; one that has not started is a free cancel", () => {
    for (const type of ["generate-video-pro", "edit-video-pro", "ugc-clip"]) {
      expect(stopsAtSegmentBoundary({ job_type: type })).toBe(true)
      expect(unstartedSegmentJob({ job_type: type, status: "queued" })).toBe(true)
      expect(unstartedSegmentJob({ job_type: type, status: "pending" })).toBe(true)
      expect(unstartedSegmentJob({ job_type: type, status: "processing" })).toBe(false)
      expect(unstartedSegmentJob({ job_type: type, status: "queued", video_send_started_at: T0 })).toBe(false)
      expect(unstartedSegmentJob({ job_type: type, status: "queued", provider_task_id: "task-1" })).toBe(false)
    }
    expect(stopsAtSegmentBoundary({ job_type: "image-to-video" })).toBe(false)
    expect(unstartedSegmentJob({ job_type: "image-to-video", status: "queued" })).toBe(false)
  })

  it("the node's error says it was sent and will be charged, with its own code for a Stop and a timeout", () => {
    expect(stoppedFinishingError(false)).toMatchObject({ message: STOPPED_FINISHING_MESSAGE, errorCode: STOPPED_FINISHING_CODE })
    expect(stoppedFinishingError(true)).toMatchObject({ message: TIMED_OUT_FINISHING_MESSAGE, errorCode: TIMED_OUT_FINISHING_CODE })
    expect(STOPPED_FINISHING_CODE).toBe("stopped_finishing")
    expect(TIMED_OUT_FINISHING_CODE).toBe("timed_out_finishing")
  })
})
