import { describe, it, expect, beforeEach, vi } from "vitest"
import { act, render } from "@testing-library/react"
import { useJobsRealtimeSync, type JobStatusUpdate } from "../use-jobs-realtime-sync"
import { getJobStatusBatch } from "@/lib/api"

// ---------------------------------------------------------------------------
// The API read. The hook reads a finished job through GET /v1/jobs/status
// (`getJobStatusBatch`); the Realtime event only says WHICH job finished.
// By default the API answers every id asked with its own row, whose
// output_data names the API, so a test can tell the API's value from anything
// an event carried.
// ---------------------------------------------------------------------------

vi.mock("@/lib/api", () => ({
  getJobStatusBatch: vi.fn(),
}))

function apiRow(id: string, overrides: Partial<JobStatusUpdate> = {}): JobStatusUpdate {
  return { id, status: "completed", output_data: { imageUrl: `https://api.example/${id}.png` }, ...overrides }
}

function answerEveryId(overrides: Partial<JobStatusUpdate> = {}) {
  vi.mocked(getJobStatusBatch).mockImplementation(async (ids) => ({
    jobs: ids.map((id) => apiRow(id, overrides)),
  }))
}

/** Lets the API read's promise (and the hook's follow-up reads) settle. */
async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })
}

// ---------------------------------------------------------------------------
// Supabase mock — see use-location-realtime-sync.test.tsx for the same shape.
//
// Faithful to @supabase/realtime-js 2.105.1 semantics on the two behaviors
// that caused the prod studio crash (see RealtimeClient.js `channel()` and
// RealtimeChannel.js `on()` in the installed package):
//   1. `client.channel(name)` DEDUPES by topic — a second call with the same
//      name returns the EXISTING channel instance, not a fresh one.
//   2. `.on("postgres_changes", …)` THROWS once the channel instance has
//      been `subscribe()`d.
// The app shares one client (singleton in @/lib/supabase), so two hook
// instances using the same channel name collide exactly like this.
// ---------------------------------------------------------------------------

interface SubscribeRecord {
  channelName: string
  event: string
  schema: string
  table: string
  filter: string
  handler: (payload: { new: unknown }) => void
}

interface FakeChannel {
  __id: number
  __name: string
  state: "closed" | "joined"
  bindings: SubscribeRecord[]
  on: ReturnType<typeof vi.fn>
  subscribe: ReturnType<typeof vi.fn>
}

const subscribeLog: SubscribeRecord[] = []
/** Channels currently registered on the (singleton) client, keyed by name. */
const liveChannels = new Map<string, FakeChannel>()
const removeChannelMock = vi.fn()
let nextChannelId = 0

function makeChannel(channelName: string): FakeChannel {
  const id = ++nextChannelId
  const channel: FakeChannel = {
    __id: id,
    __name: channelName,
    state: "closed",
    bindings: [],
    on: vi.fn(
      (
        _event: string,
        cfg: { event: string; schema: string; table: string; filter: string },
        handler: (payload: { new: unknown }) => void,
      ) => {
        if (channel.state === "joined") {
          throw new Error(
            `cannot add \`postgres_changes\` callbacks for realtime:${channelName} after \`subscribe()\`.`,
          )
        }
        const record: SubscribeRecord = {
          channelName,
          event: cfg.event,
          schema: cfg.schema,
          table: cfg.table,
          filter: cfg.filter,
          handler,
        }
        subscribeLog.push(record)
        channel.bindings.push(record)
        return channel
      },
    ),
    subscribe: vi.fn(() => {
      channel.state = "joined"
      return channel
    }),
  }
  return channel
}

const channelFactory = vi.fn((name: string): FakeChannel => {
  const existing = liveChannels.get(name)
  if (existing) return existing
  const channel = makeChannel(name)
  liveChannels.set(name, channel)
  return channel
})

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    channel: (name: string) => channelFactory(name),
    removeChannel: (channel: FakeChannel) => {
      liveChannels.delete(channel.__name)
      channel.state = "closed"
      removeChannelMock(channel)
    },
  }),
}))

/** What a Realtime UPDATE on `jobs` carries: a browser role reads a job's id,
 *  owner and status (migration 867). `withOutput` adds an output_data field to
 *  the same event, to show the hook never reads it. */
interface RealtimeJob {
  readonly id: string
  readonly status: string
  readonly user_id: string | null
  readonly output_data?: unknown
}

/** Simulates a postgres UPDATE broadcast reaching every live subscription. */
function emitToLive(job: RealtimeJob) {
  for (const channel of liveChannels.values()) {
    for (const binding of channel.bindings) {
      binding.handler({ new: job })
    }
  }
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

interface HarnessProps {
  readonly userId: string | null | undefined
  readonly trackedJobIds: ReadonlySet<string>
  readonly onJobUpdate: (job: JobStatusUpdate) => void
}

function Harness({ userId, trackedJobIds, onJobUpdate }: HarnessProps) {
  useJobsRealtimeSync(userId, trackedJobIds, onJobUpdate)
  return null
}

function lastSubscription(): SubscribeRecord {
  if (subscribeLog.length === 0) throw new Error("No subscription captured")
  return subscribeLog[subscribeLog.length - 1]
}

/** A Realtime event as a browser role receives it now: id, owner, status. */
function makeJob(overrides: Partial<RealtimeJob> = {}): RealtimeJob {
  return {
    id: "job-1",
    status: "completed",
    user_id: "user-1",
    ...overrides,
  }
}

/** The same event with an output_data field of its own. */
function withOutput(job: RealtimeJob): RealtimeJob {
  return { ...job, output_data: { imageUrl: "https://realtime.example/stale.png" } }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("useJobsRealtimeSync", () => {
  beforeEach(() => {
    subscribeLog.length = 0
    liveChannels.clear()
    removeChannelMock.mockClear()
    channelFactory.mockClear()
    nextChannelId = 0
    vi.mocked(getJobStatusBatch).mockReset()
    answerEveryId()
  })

  it("subscribes with an instance-unique jobs:<userId>:<n> channel name and user_id-filtered postgres_changes config", () => {
    render(
      <Harness userId="user-xyz" trackedJobIds={new Set(["j1"])} onJobUpdate={vi.fn()} />,
    )

    expect(channelFactory).toHaveBeenCalledTimes(1)
    expect(channelFactory).toHaveBeenCalledWith(expect.stringMatching(/^jobs:user-xyz:\d+$/))

    const sub = lastSubscription()
    expect(sub.event).toBe("UPDATE")
    expect(sub.schema).toBe("public")
    expect(sub.table).toBe("jobs")
    expect(sub.filter).toBe("user_id=eq.user-xyz")
  })

  it("does NOT subscribe when userId is null or undefined", () => {
    const { rerender } = render(
      <Harness userId={null} trackedJobIds={new Set()} onJobUpdate={vi.fn()} />,
    )
    expect(channelFactory).not.toHaveBeenCalled()

    rerender(<Harness userId={undefined} trackedJobIds={new Set()} onJobUpdate={vi.fn()} />)
    expect(channelFactory).not.toHaveBeenCalled()
  })

  it("unsubscribes on unmount", () => {
    const { unmount } = render(
      <Harness userId="user-1" trackedJobIds={new Set(["j1"])} onJobUpdate={vi.fn()} />,
    )
    expect(removeChannelMock).not.toHaveBeenCalled()
    unmount()
    expect(removeChannelMock).toHaveBeenCalledTimes(1)
  })

  it("reads a tracked job through the API the moment Realtime says it completed, and reports the API's row", async () => {
    const onJobUpdate = vi.fn()
    render(
      <Harness
        userId="user-1"
        trackedJobIds={new Set(["job-1"])}
        onJobUpdate={onJobUpdate}
      />,
    )

    lastSubscription().handler({ new: makeJob({ id: "job-1" }) })
    // At once: no timer, no poll tick.
    expect(getJobStatusBatch).toHaveBeenCalledTimes(1)
    expect(getJobStatusBatch).toHaveBeenCalledWith(["job-1"])

    await settle()
    expect(onJobUpdate).toHaveBeenCalledTimes(1)
    expect(onJobUpdate).toHaveBeenCalledWith(apiRow("job-1"))
  })

  it("reads a tracked job through the API when Realtime says it failed", async () => {
    answerEveryId({ status: "failed", output_data: null })
    const onJobUpdate = vi.fn()
    render(<Harness userId="user-1" trackedJobIds={new Set(["job-1"])} onJobUpdate={onJobUpdate} />)

    lastSubscription().handler({ new: makeJob({ id: "job-1", status: "failed" }) })
    expect(getJobStatusBatch).toHaveBeenCalledWith(["job-1"])

    await settle()
    expect(onJobUpdate).toHaveBeenCalledTimes(1)
    expect(onJobUpdate).toHaveBeenCalledWith({ id: "job-1", status: "failed", output_data: null })
  })

  it("never takes the output from the event: with or without output_data in it, the API's row is reported", async () => {
    const withIt = vi.fn()
    const without = vi.fn()
    render(
      <>
        <Harness userId="user-1" trackedJobIds={new Set(["job-A"])} onJobUpdate={withIt} />
        <Harness userId="user-1" trackedJobIds={new Set(["job-B"])} onJobUpdate={without} />
      </>,
    )

    emitToLive(withOutput(makeJob({ id: "job-A" })))
    emitToLive(makeJob({ id: "job-B" }))
    await settle()

    expect(withIt).toHaveBeenCalledWith(apiRow("job-A"))
    expect(without).toHaveBeenCalledWith(apiRow("job-B"))
    expect(JSON.stringify(withIt.mock.calls)).not.toContain("realtime.example")
  })

  it("does not read the API for a status that is not finished", async () => {
    const onJobUpdate = vi.fn()
    render(<Harness userId="user-1" trackedJobIds={new Set(["job-1"])} onJobUpdate={onJobUpdate} />)

    for (const status of ["pending", "queued", "processing", "pending_review"]) {
      lastSubscription().handler({ new: makeJob({ id: "job-1", status }) })
    }
    await settle()

    expect(getJobStatusBatch).not.toHaveBeenCalled()
    expect(onJobUpdate).not.toHaveBeenCalled()
  })

  it("DROPS events for jobs not in the tracked set", async () => {
    const onJobUpdate = vi.fn()
    render(
      <Harness
        userId="user-1"
        trackedJobIds={new Set(["job-1"])}
        onJobUpdate={onJobUpdate}
      />,
    )

    lastSubscription().handler({ new: makeJob({ id: "job-OTHER" }) })
    await settle()

    expect(getJobStatusBatch).not.toHaveBeenCalled()
    expect(onJobUpdate).not.toHaveBeenCalled()
  })

  it("ignores events whose payload.new is null, or that name no id or status", async () => {
    const onJobUpdate = vi.fn()
    render(
      <Harness
        userId="user-1"
        trackedJobIds={new Set(["job-1"])}
        onJobUpdate={onJobUpdate}
      />,
    )

    expect(() => lastSubscription().handler({ new: null })).not.toThrow()
    expect(() => lastSubscription().handler({ new: { status: "completed" } })).not.toThrow()
    expect(() => lastSubscription().handler({ new: { id: "job-1" } })).not.toThrow()
    await settle()
    expect(getJobStatusBatch).not.toHaveBeenCalled()
    expect(onJobUpdate).not.toHaveBeenCalled()
  })

  it("keeps one API read in flight: jobs that finish meanwhile go in the next read, together", async () => {
    const resolvers: Array<() => void> = []
    vi.mocked(getJobStatusBatch).mockImplementation(
      (ids) => new Promise((resolve) => {
        resolvers.push(() => resolve({ jobs: ids.map((id) => apiRow(id)) }))
      }),
    )
    const onJobUpdate = vi.fn()
    render(<Harness userId="user-1" trackedJobIds={new Set(["job-1", "job-2", "job-3"])} onJobUpdate={onJobUpdate} />)
    const handler = lastSubscription().handler

    handler({ new: makeJob({ id: "job-1" }) })
    handler({ new: makeJob({ id: "job-2" }) })
    handler({ new: makeJob({ id: "job-3" }) })
    handler({ new: makeJob({ id: "job-2" }) })
    expect(getJobStatusBatch).toHaveBeenCalledTimes(1)
    expect(getJobStatusBatch).toHaveBeenLastCalledWith(["job-1"])

    resolvers[0]!()
    await settle()
    expect(getJobStatusBatch).toHaveBeenCalledTimes(2)
    expect(getJobStatusBatch).toHaveBeenLastCalledWith(["job-2", "job-3"])

    resolvers[1]!()
    await settle()
    expect(getJobStatusBatch).toHaveBeenCalledTimes(2)
    expect(onJobUpdate.mock.calls.map((c) => c[0].id)).toEqual(["job-1", "job-2", "job-3"])
  })

  it("drops a failed API read without throwing, and reads again on the next event", async () => {
    vi.mocked(getJobStatusBatch).mockRejectedValueOnce(new Error("network"))
    const onJobUpdate = vi.fn()
    render(<Harness userId="user-1" trackedJobIds={new Set(["job-1"])} onJobUpdate={onJobUpdate} />)
    const handler = lastSubscription().handler

    handler({ new: makeJob({ id: "job-1" }) })
    await settle()
    expect(onJobUpdate).not.toHaveBeenCalled()

    handler({ new: makeJob({ id: "job-1" }) })
    await settle()
    expect(getJobStatusBatch).toHaveBeenCalledTimes(2)
    expect(onJobUpdate).toHaveBeenCalledTimes(1)
    expect(onJobUpdate).toHaveBeenCalledWith(apiRow("job-1"))
  })

  it("reports nothing for a job the API does not return (another user's, or in the Trash)", async () => {
    vi.mocked(getJobStatusBatch).mockResolvedValue({ jobs: [] })
    const onJobUpdate = vi.fn()
    render(<Harness userId="user-1" trackedJobIds={new Set(["job-1"])} onJobUpdate={onJobUpdate} />)

    lastSubscription().handler({ new: makeJob({ id: "job-1" }) })
    await settle()

    expect(getJobStatusBatch).toHaveBeenCalledTimes(1)
    expect(onJobUpdate).not.toHaveBeenCalled()
  })

  it("drops an answer for a job no longer tracked when it lands", async () => {
    let resolve: (v: { jobs: JobStatusUpdate[] }) => void = () => {}
    vi.mocked(getJobStatusBatch).mockImplementation(() => new Promise((r) => { resolve = r }))
    const onJobUpdate = vi.fn()
    const { rerender } = render(
      <Harness userId="user-1" trackedJobIds={new Set(["job-1"])} onJobUpdate={onJobUpdate} />,
    )

    lastSubscription().handler({ new: makeJob({ id: "job-1" }) })
    // The caller stopped tracking it meanwhile (its poll resolved it first).
    rerender(<Harness userId="user-1" trackedJobIds={new Set()} onJobUpdate={onJobUpdate} />)
    resolve({ jobs: [apiRow("job-1")] })
    await settle()

    expect(onJobUpdate).not.toHaveBeenCalled()
  })

  it("drops an answer that lands after unmount", async () => {
    let resolve: (v: { jobs: JobStatusUpdate[] }) => void = () => {}
    vi.mocked(getJobStatusBatch).mockImplementation(() => new Promise((r) => { resolve = r }))
    const onJobUpdate = vi.fn()
    const { unmount } = render(
      <Harness userId="user-1" trackedJobIds={new Set(["job-1"])} onJobUpdate={onJobUpdate} />,
    )

    lastSubscription().handler({ new: makeJob({ id: "job-1" }) })
    unmount()
    resolve({ jobs: [apiRow("job-1")] })
    await settle()

    expect(onJobUpdate).not.toHaveBeenCalled()
  })

  it("uses the LATEST trackedJobIds on each event without re-opening the channel", async () => {
    const onJobUpdate = vi.fn()
    const initial = new Set(["job-1"])

    const { rerender } = render(
      <Harness userId="user-1" trackedJobIds={initial} onJobUpdate={onJobUpdate} />,
    )
    const handler = lastSubscription().handler

    // User starts tracking job-2 after the initial mount.
    rerender(
      <Harness
        userId="user-1"
        trackedJobIds={new Set(["job-1", "job-2"])}
        onJobUpdate={onJobUpdate}
      />,
    )

    // Channel should NOT have been re-opened.
    expect(channelFactory).toHaveBeenCalledTimes(1)
    expect(removeChannelMock).not.toHaveBeenCalled()

    handler({ new: makeJob({ id: "job-2" }) })
    await settle()
    expect(getJobStatusBatch).toHaveBeenCalledWith(["job-2"])
    expect(onJobUpdate).toHaveBeenCalledTimes(1)
    expect(onJobUpdate.mock.calls[0][0]).toEqual(apiRow("job-2"))
  })

  it("uses the LATEST onJobUpdate callback on each event (no stale closure)", async () => {
    const first = vi.fn()
    const second = vi.fn()

    const { rerender } = render(
      <Harness userId="user-1" trackedJobIds={new Set(["job-1"])} onJobUpdate={first} />,
    )
    const handler = lastSubscription().handler

    rerender(
      <Harness userId="user-1" trackedJobIds={new Set(["job-1"])} onJobUpdate={second} />,
    )

    handler({ new: makeJob({ id: "job-1" }) })
    await settle()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it("tears down old subscription and opens a fresh one when userId changes", () => {
    const { rerender } = render(
      <Harness userId="user-A" trackedJobIds={new Set()} onJobUpdate={vi.fn()} />,
    )
    expect(channelFactory).toHaveBeenCalledTimes(1)
    expect(channelFactory).toHaveBeenLastCalledWith(expect.stringMatching(/^jobs:user-A:\d+$/))

    rerender(<Harness userId="user-B" trackedJobIds={new Set()} onJobUpdate={vi.fn()} />)
    expect(removeChannelMock).toHaveBeenCalledTimes(1)
    expect(channelFactory).toHaveBeenCalledTimes(2)
    expect(channelFactory).toHaveBeenLastCalledWith(expect.stringMatching(/^jobs:user-B:\d+$/))
  })

  // -------------------------------------------------------------------------
  // Concurrent consumers — regression for the studio-open crash.
  //
  // The Object/Location Studio modal AND its active tab each mount this hook
  // for the same user (modal-level `sheetJobs` + the tab's own jobs hook,
  // since #3192). With supabase-js ≥2.105 channel dedupe, a shared channel
  // name makes the second mount receive the first mount's already-subscribed
  // channel and `.on()` throws:
  //   "cannot add `postgres_changes` callbacks for realtime:jobs:<userId>
  //    after `subscribe()`."
  // -------------------------------------------------------------------------

  it("supports two concurrent consumers for the same user without throwing, each receiving its events", async () => {
    const onA = vi.fn()
    const onB = vi.fn()

    expect(() =>
      render(
        <>
          <Harness userId="user-1" trackedJobIds={new Set(["job-A"])} onJobUpdate={onA} />
          <Harness userId="user-1" trackedJobIds={new Set(["job-B"])} onJobUpdate={onB} />
        </>,
      ),
    ).not.toThrow()

    emitToLive(makeJob({ id: "job-A" }))
    emitToLive(makeJob({ id: "job-B" }))
    await settle()

    expect(onA).toHaveBeenCalledTimes(1)
    expect(onA.mock.calls[0][0]).toEqual(apiRow("job-A"))
    expect(onB).toHaveBeenCalledTimes(1)
    expect(onB.mock.calls[0][0]).toEqual(apiRow("job-B"))
  })

  it("keeps the second consumer's subscription alive when the first unmounts, and leaks no channels", async () => {
    const onB = vi.fn()
    const first = render(
      <Harness userId="user-1" trackedJobIds={new Set(["job-A"])} onJobUpdate={vi.fn()} />,
    )
    const second = render(
      <Harness userId="user-1" trackedJobIds={new Set(["job-B"])} onJobUpdate={onB} />,
    )

    first.unmount()
    emitToLive(makeJob({ id: "job-B" }))
    await settle()
    expect(onB).toHaveBeenCalledTimes(1)
    expect(onB.mock.calls[0][0]).toEqual(apiRow("job-B"))

    second.unmount()
    expect(liveChannels.size).toBe(0)
  })
})
