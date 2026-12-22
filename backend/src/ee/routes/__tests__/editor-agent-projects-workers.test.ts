// An agent's reads on the real heavy-work pool, with the routes' own agent-read slots: a save waits behind at most
// one agent job, jobs get the slot in arrival order behind jobs on running workers, a job behind a worker still
// starting is answered busy, and a slot is never given back while its job can still hold a worker. The pool's
// workers here run a stand-in for the real jobs, so the test decides when an agent job ends.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { randomUUID } from "node:crypto"

vi.mock("@/lib/supabase.js", async () => ({ supabase: (await import("./editor-projects-fakes.js")).fakeSupabase }))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))

import type { FastifyInstance } from "fastify"
import { db, seedProject, storage, type ProjectRow } from "./editor-projects-fakes.js"
import { envelope } from "./editor-projects-harness.js"
import { editorAgentInternalProjectsRoutes } from "../editor-agent-internal-projects.js"
import { ME, OTHER, buildTestApp, type TestApp } from "./editor-agent-test-app.js"
import { createAgentReadQueue, type AgentReadQueue } from "../../lib/editor-agent/agent-read-queue.js"
import { agentInject } from "./editor-agent-agent-kit.js"
import { __forgetSummariesForTests } from "../../lib/editor-agent/project-reads.js"
import {
  __heavyJobsStartedForTests,
  __heavyWorkersBusyForTests,
  __restartHeavyWorkersForTests,
  __setHeavyLimitsForTests,
  HEAVY_WORKERS,
  canonicalContent,
  heavyJobMaxMs,
} from "../../lib/editor-projects/heavy.js"

/** A third account, beside the two the test app knows. */
const THIRD = "00000000-0000-4000-8000-000000000003"

/** Stand-in workers acknowledge gated reads here. Only teardown releases every job at once. */
const CHANNEL = `agent-read-workers-${randomUUID()}`

/**
 * A stand-in heavy worker: loads after `loadMs`, answers a save's job at once, and an agent's read either at once
 * or (`gated`) only once the test releases the job on `CHANNEL`.
 */
const standIn = (opts: { loadMs: number; gated: boolean }) => `
const { parentPort } = require("node:worker_threads")
let waiting
const channel = new BroadcastChannel(${JSON.stringify(CHANNEL)})
channel.onmessage = ({ data }) => {
  if (!waiting || (data !== "release" && data.release !== waiting.id)) return
  waiting.answer()
  waiting = undefined
}
const content = new TextEncoder().encode(JSON.stringify({ media: [] }))
parentPort.on("message", ({ id, job }) => {
  if (job.kind === "content") {
    parentPort.postMessage({ id, result: { kind: "content", text: new Uint8Array(job.body), gz: new Uint8Array(job.body), names: [] } })
  } else if (job.kind === "agentRead") {
    const answer = () => parentPort.postMessage({ id, result: { kind: "agentRead", content: new Uint8Array(content) } })
    if (${opts.gated}) {
      waiting = { id, answer }
      channel.postMessage(id)
    } else answer()
  } else {
    parentPort.postMessage({ id, failed: "Error" })
  }
})
setTimeout(() => parentPort.postMessage({ ready: true }), ${opts.loadMs})
`

let open: TestApp | null = null
const restores: Array<() => void> = []
let channel: BroadcastChannel
let acknowledged: number[]
beforeEach(async () => {
  db.reset()
  storage.reset()
  __forgetSummariesForTests()
  await __restartHeavyWorkersForTests()
  channel = new BroadcastChannel(CHANNEL)
  acknowledged = []
  channel.onmessage = ({ data }) => {
    if (typeof data === "number") acknowledged.push(data)
  }
})
afterEach(async () => {
  // Any agent job still waiting ends, so its worker goes idle and is ended with the rest.
  channel.postMessage("release")
  await open?.relay.close()
  await open?.otherProcess.close()
  await open?.app.close()
  open = null
  while (restores.length > 0) restores.pop()!()
  channel.close()
  await __restartHeavyWorkersForTests()
})

/**
 * The routes as they register in production: their own gates, the slot wait they set themselves, and the
 * agent-read slots they make themselves, or (`queue`) slots made the same way that the test can watch.
 */
async function projectsApp(queue?: AgentReadQueue): Promise<TestApp> {
  const t = await buildTestApp(async (app: FastifyInstance) => {
    await app.register(editorAgentInternalProjectsRoutes, { projectsOn: true, ...(queue ? { queue } : {}) })
  })
  open = t
  return t
}

const read = (t: TestApp, p: ProjectRow) => agentInject(t, { method: "GET", url: `/v1/editor-agent/internal/projects/${p.id}?withFile=true` }, { userId: p.user_id })

function savedProject(user: string): ProjectRow {
  const e = envelope({ format: 1, projectJson: { name: `Cut of ${user}` }, media: {} })
  const id = randomUUID()
  const key = `editor-projects/${user}/${id}/${randomUUID()}.json.gz`
  storage.objects.set(key, { body: e.gz })
  return seedProject({ id, user_id: user, content_hash: e.hash, blob_key: key, size_bytes: e.gz.length, revision: 1 })
}

const until = (check: () => void) => vi.waitFor(check, { timeout: scaledTimeout(10_000), interval: 20 })

// The pool counts a dispatch before the worker receives it. A release on a separate
// channel can overtake the job, so wait for the worker itself and address only that read.
async function releaseRead(n: number) {
  await until(() => expect(acknowledged).toHaveLength(n))
  channel.postMessage({ release: acknowledged[n - 1] })
}

describe("agent reads on the real heavy-work pool", () => {
  it("two accounts' reads run one agent job at a time, and a save meanwhile takes the other worker at once", async () => {
    restores.push(__setHeavyLimitsForTests({ workerSource: standIn({ loadMs: 0, gated: true }) }))
    const t = await projectsApp()
    const before = __heavyJobsStartedForTests("agentRead")
    const reads = [read(t, savedProject(ME)), read(t, savedProject(OTHER))]
    // The first agent job is on a worker and does not end until released; the other account's waits for the slot.
    await until(() => expect(__heavyJobsStartedForTests("agentRead")).toBe(before + 1))
    expect(__heavyWorkersBusyForTests()).toBe(1)
    // A save is not kept waiting behind it: it runs on the other worker and ends while the agent job still runs.
    const save = envelope({ title: "the person's own save" })
    expect((await canonicalContent(save.gz, save.hash)).text.length).toBeGreaterThan(0)
    expect(__heavyJobsStartedForTests("agentRead")).toBe(before + 1)
    await releaseRead(1)
    await until(() => expect(__heavyJobsStartedForTests("agentRead")).toBe(before + 2))
    // The second agent job runs only once the first has ended: still one worker held by an agent job.
    expect(__heavyWorkersBusyForTests()).toBe(1)
    await releaseRead(2)
    expect((await Promise.all(reads)).map((r) => r.statusCode)).toEqual([200, 200])
  }, scaledTimeout(30_000))

  it("behind jobs on running workers, the slot goes in arrival order", async () => {
    restores.push(__setHeavyLimitsForTests({ workerSource: standIn({ loadMs: 0, gated: true }) }))
    // The slots the routes make, watched: how many jobs have asked for one.
    const slots = createAgentReadQueue({ slots: HEAVY_WORKERS - 1, holdMaxMs: heavyJobMaxMs })
    let asked = 0
    const t = await projectsApp({
      running: () => slots.running(),
      take: (account, waitMs) => {
        asked++
        return slots.take(account, waitMs)
      },
    })
    const before = __heavyJobsStartedForTests("agentRead")
    const ended: string[] = []
    const send = (user: string) => read(t, savedProject(user)).then((res) => (ended.push(user), res))
    const first = send(ME)
    await until(() => expect(__heavyJobsStartedForTests("agentRead")).toBe(before + 1))
    const second = send(OTHER)
    await until(() => expect(asked).toBe(2))
    const third = send(THIRD)
    await until(() => expect(asked).toBe(3))
    for (let n = 1; n <= 3; n++) {
      await until(() => expect(__heavyJobsStartedForTests("agentRead")).toBe(before + n))
      await releaseRead(n)
    }
    expect((await Promise.all([first, second, third])).map((r) => r.statusCode)).toEqual([200, 200, 200])
    expect(ended).toEqual([ME, OTHER, THIRD])
  }, scaledTimeout(30_000))

  it("behind a worker still starting, a job is answered busy, and the slot is never given back early", async () => {
    // Short limits: a job waits for a slot as long as one takes on a running worker (300 + 300 ms), and a hold of
    // only that and the stop margin (700 ms) would end long before this worker has loaded (4 s).
    restores.push(__setHeavyLimitsForTests({ workerSource: standIn({ loadMs: 4_000, gated: false }), waitMs: 300, timeoutMs: 300, stopMarginMs: 100, startTimeoutMs: scaledTimeout(10_000) }))
    const t = await projectsApp()
    const before = __heavyJobsStartedForTests("agentRead")
    const mine = read(t, savedProject(ME))
    await until(() => expect(__heavyWorkersBusyForTests()).toBe(1))
    // Any worker started from here loads at once: a second agent job would get going as soon as it had the slot.
    restores.push(__setHeavyLimitsForTests({ workerSource: standIn({ loadMs: 0, gated: false }) }))
    // The next account's job waits its while and is told to try again shortly.
    const theirs = await read(t, savedProject(OTHER))
    expect([theirs.statusCode, theirs.json().error.code]).toEqual([429, "busy"])
    // One arriving after a hold of that length would have ended is told the same: the slot was not given back.
    const third = await read(t, savedProject(THIRD))
    expect([third.statusCode, third.json().error.code]).toEqual([429, "busy"])
    // Still loading: no agent job has run, and only the loading worker is held.
    expect(__heavyJobsStartedForTests("agentRead")).toBe(before)
    expect(__heavyWorkersBusyForTests()).toBe(1)
    // A save meanwhile takes the other worker at once.
    const save = envelope({ title: "the person's own save" })
    expect((await canonicalContent(save.gz, save.hash)).text.length).toBeGreaterThan(0)
    expect(__heavyJobsStartedForTests("agentRead")).toBe(before)
    expect((await mine).statusCode).toBe(200)
    expect(__heavyJobsStartedForTests("agentRead")).toBe(before + 1)
  }, scaledTimeout(30_000))
})
