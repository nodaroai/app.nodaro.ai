/**
 * What the relay promises, run on the in-memory twin (`relay.test.ts`) and on
 * a real Redis with real pub/sub connections (`relay.redis.test.ts`). Three
 * relays stand for three processes: A takes the agent's call, B holds the
 * tab's stream, C takes the tab's answer.
 */
import { expect, it } from "vitest"
import { AWAY_END_S, COMMAND_BUDGET_MS, INLINE_ANSWER_MAX_BYTES, MAX_ANSWER_BYTES, TAB_BUDGET_GRACE_MS, sha256Hex, tabBudgetMs } from "../keys.js"
import { neverReachedTab, type Delivery, type Relay, type RelayCommand, type TabReply } from "../relay.js"
import type { SessionRecord, SessionStore } from "../sessions.js"

export interface RelayEnv {
  store: SessionStore
  /** A relay standing for one process. */
  relay(processId: string): Relay
  /** How many connections are subscribed to `channel` right now. */
  receivers(channel: string): Promise<number>
  /** Every message published on a session's command channel since the env began. */
  commandsPublished(sessionId: string): number
  /** Drops `processId`'s subscriber connection and lets it reconnect (a fresh connection has no subscriptions). */
  reconnect(processId: string): Promise<void>
  /** While set, `processId`'s PUBLISH of a command fails (a Redis that timed out the command, maybe after delivering it). */
  failCommandPublish(processId: string, fail: boolean): void
  /** A stored string, read without taking it. */
  peek(key: string): Promise<string | null>
  close(): Promise<void>
}

const ME = "00000000-0000-4000-8000-000000000001"

async function pairedSession(store: SessionStore): Promise<SessionRecord> {
  const created = await store.create({ userId: ME, appId: "app-1", clientName: "Claude", agentName: null, grant: "edit", projectId: null })
  const paired = await store.pair({ tokenHash: sha256Hex(created.token), userId: ME, projectId: null, editorReady: true })
  if (!paired.ok) throw new Error("did not pair")
  return (await store.load(created.sessionId))!
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/**
 * Waits until `check` holds, up to ten seconds: a loaded runner can take far
 * longer than a quiet one to carry a message across connections. The assertion
 * after it says what was missing.
 */
async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!check() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
}

/**
 * A tab: holds a stream on `relay` and answers every command through `answerer`
 * (another process) — with `answer`, else an echo — unless told to stay silent.
 */
async function tabOn(
  relay: Relay,
  answerer: Relay,
  record: SessionRecord,
  streamId: string,
  opts: { silent?: boolean; answer?: (command: RelayCommand) => TabReply } = {},
) {
  const seen: RelayCommand[] = []
  const events: string[] = []
  const deliveries: Delivery[] = []
  const detach = await relay.attach(record.sessionId, streamId, {
    onCommand: (command) => {
      seen.push(command)
      if (opts.silent) return
      void (async () => {
        const pending = await answerer.takePending(record.sessionId, command.commandId, record.userId)
        const reply = opts.answer?.(command) ?? { ok: true, result: { echo: command.args, kind: command.kind, by: streamId } }
        if (pending) deliveries.push(await answerer.deliver(pending, command.commandId, reply))
      })()
    },
    onEnded: (reason, by) => events.push(`ended:${reason}:${by}`),
    onSuperseded: () => events.push("superseded"),
  })
  if (!detach) throw new Error("the stream did not attach")
  return { seen, events, deliveries, detach }
}

export function relayContract(envOf: () => Promise<RelayEnv>): void {
  it("a command reaches the stream's process and the answer comes back by id", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1")
      const outcome = await env.relay("a").send(record, "timeline", { withOperations: true }, { budgetMs: COMMAND_BUDGET_MS.timeline })
      expect(outcome).toEqual({ status: "answered", reply: { ok: true, result: { echo: { withOperations: true }, kind: "timeline", by: "stream-1" } } })
      expect(tab.seen).toHaveLength(1)
      expect(tab.seen[0]).toMatchObject({ kind: "timeline", streamId: "stream-1", args: { withOperations: true } })
      expect(tab.seen[0].commandId).toMatch(/^cmd_/)
      // The tab is given the call's wait less the grace, counted from when the call began: it gives up first.
      expect(tab.seen[0].budgetMs).toBeGreaterThan(tabBudgetMs(COMMAND_BUDGET_MS.timeline) - 2_000)
      expect(tab.seen[0].budgetMs).toBeLessThanOrEqual(tabBudgetMs(COMMAND_BUDGET_MS.timeline))
      expect(tab.seen[0].budgetMs).toBeLessThanOrEqual(COMMAND_BUDGET_MS.timeline - TAB_BUDGET_GRACE_MS)
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("a call to a session whose tab stopped heartbeating fails at once without publishing", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const started = Date.now()
      const outcome = await env.relay("a").send(record, "timeline", {}, { budgetMs: 5_000 })
      // It says when the session ends unless the tab comes back (a reloaded tab rejoins before then).
      expect(outcome).toEqual({
        status: "refused",
        code: "tab_not_connected",
        details: { rejoinableUntil: (record.lastSeenAt ?? 0) + AWAY_END_S * 1000 },
        withdrawn: true,
      })
      expect(Date.now() - started).toBeLessThan(1_000)
      expect(env.commandsPublished(record.sessionId)).toBe(0)
    } finally {
      await env.close()
    }
  })

  it("published to nobody: tab_not_connected", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      // The store names a live stream, but no process holds it (it died without leaving).
      await env.store.attachStream(record.sessionId, "ghost")
      const outcome = await env.relay("a").send(record, "undo", { agent: "bot" }, { budgetMs: 5_000 })
      // It says when the session ends unless the tab comes back (a reloaded tab rejoins before then).
      expect(outcome).toEqual({
        status: "refused",
        code: "tab_not_connected",
        details: { rejoinableUntil: (record.lastSeenAt ?? 0) + AWAY_END_S * 1000 },
        withdrawn: true,
      })
      expect(env.commandsPublished(record.sessionId)).toBe(1)
    } finally {
      await env.close()
    }
  })

  it("no answer within the budget: tab_not_responding, and a late answer is refused (410)", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { silent: true })
      // Two seconds: the tab is given one of them, ample for the command to reach it on a loaded runner.
      const outcome = await env.relay("a").send(record, "apply", { label: "Trim", batchId: "b_123", agent: "bot" }, { budgetMs: 2_000 })
      // It names what to look for before the edit is sent again; the call took its waiting entry back, so no answer is taken now.
      expect(outcome).toEqual({ status: "refused", code: "tab_not_responding", details: { seconds: 2, kind: "apply", batchId: "b_123", agent: "bot" }, withdrawn: true })
      // The command did reach the tab, maybe after the call gave up (the budget is short).
      await until(() => tab.seen.length > 0)
      expect(tab.seen).toHaveLength(1)
      await settle()
      expect(await env.relay("c").takePending(record.sessionId, tab.seen[0].commandId, record.userId)).toBeNull()
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("a command reaches only the newest stream of a session", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const older = await tabOn(env.relay("b"), env.relay("c"), record, "older")
      const newer = await tabOn(env.relay("d"), env.relay("c"), record, "newer")
      await until(() => older.events.length > 0)
      expect(older.events).toEqual(["superseded"])
      expect(newer.events).toEqual([])
      const outcome = await env.relay("a").send(record, "timeline", {}, { budgetMs: 5_000 })
      expect(outcome).toMatchObject({ status: "answered", reply: { ok: true, result: { by: "newer" } } })
      expect(older.seen).toHaveLength(0)
      expect(newer.seen).toHaveLength(1)
      await older.detach()
      // The older stream leaving takes nothing of the newer one.
      expect(await env.store.liveStream(record.sessionId)).toBe("newer")
      await newer.detach()
    } finally {
      await env.close()
    }
  })

  it("two streams attaching at once: exactly one stays, and it is the one named live", async () => {
    const env = await envOf()
    try {
      for (let round = 0; round < 5; round++) {
        const record = await pairedSession(env.store)
        const [one, two] = await Promise.all([
          tabOn(env.relay("b"), env.relay("c"), record, `one-${round}`),
          tabOn(env.relay("d"), env.relay("c"), record, `two-${round}`),
        ])
        await until(() => one.events.length + two.events.length > 0)
        await settle()
        const closed = [one, two].filter((t) => t.events.includes("superseded"))
        expect(closed, `round ${round}`).toHaveLength(1)
        const stays = closed[0] === one ? two : one
        const live = await env.store.liveStream(record.sessionId)
        expect(stays === one ? live === `one-${round}` : live === `two-${round}`, `round ${round}: ${live}`).toBe(true)
        // And the command goes to the one that stays.
        expect(await env.relay("a").send(record, "timeline", {}, { budgetMs: 5_000 })).toMatchObject({ status: "answered", reply: { ok: true, result: { by: live } } })
        await one.detach()
        await two.detach()
      }
    } finally {
      await env.close()
    }
  })

  it("a session that is no longer paired attaches no stream", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      await env.store.end(record.sessionId, "closed_by_agent", "agent")
      const detach = await env.relay("b").attach(record.sessionId, "late", { onCommand: () => undefined, onEnded: () => undefined, onSuperseded: () => undefined })
      expect(detach).toBeNull()
      expect(await env.receivers(env.store.keys.commands(record.sessionId))).toBe(0)
      expect(await env.store.liveStream(record.sessionId)).toBeNull()
    } finally {
      await env.close()
    }
  })

  it("a large answer travels through the store, is read once, and is not left there", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const big = "x".repeat(INLINE_ANSWER_MAX_BYTES + 10_000)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { answer: () => ({ ok: true, result: { big } }) })
      const outcome = await env.relay("a").send(record, "timeline", { withOperations: true }, { budgetMs: 5_000 })
      expect(outcome).toEqual({ status: "answered", reply: { ok: true, result: { big } } })
      await until(() => tab.deliveries.length > 0)
      expect(tab.deliveries).toEqual(["delivered"])
      expect(await env.peek(env.store.keys.answer(tab.seen[0].commandId))).toBeNull()
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("a command published with an address in its operations, by a process that did not read them, never reaches the tab: its agent hears validation_error", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1")
      const ops: Array<Record<string, unknown>> = [{ op: "addText", text: "Hi" }]
      const sent = env.relay("a").send(record, "apply", { label: "Trim", ops, expectRevision: 1, batchId: "b_9" }, { budgetMs: 5_000 })
      // What an older process sends: the operations change after this one read them, before its PUBLISH.
      ops.push({ op: "updateItem", id: "c-1", updates: { src: "https://example.invalid/x" } })
      const outcome = await sent
      expect(outcome).toMatchObject({ status: "answered", reply: { ok: false, refusal: { code: "validation_error", details: { issue: expect.stringMatching(/^args\.ops\.1\.updates\.src: /) } } } })
      expect(JSON.stringify(outcome)).not.toContain("example.invalid")
      expect(tab.seen).toEqual([])
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("an answer above the cap: the agent hears answer_too_large with the edit's ids, the tab hears too_large", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const huge = "y".repeat(MAX_ANSWER_BYTES + 1)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { answer: () => ({ ok: true, result: { huge } }) })
      const outcome = await env.relay("a").send(record, "apply", { label: "Trim", batchId: "b_9", agent: "bot" }, { budgetMs: 5_000 })
      expect(outcome).toEqual({
        status: "answered",
        reply: { ok: false, refusal: { code: "answer_too_large", details: { kind: "apply", batchId: "b_9", agent: "bot", limitBytes: MAX_ANSWER_BYTES } } },
      })
      await until(() => tab.deliveries.length > 0)
      expect(tab.deliveries).toEqual(["too_large"])
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("an answer that cannot be read is never the tab's own refusal: a run command's is outcome_unknown with its ids, any other's editor_error", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      // None of them is an answer the replies route would send; the last one travels through the store.
      const unreadable: unknown[] = ["not an answer", ["a list"], { ok: false }, { ok: false, error: { message: "no code" } }, { ok: "yes" }, "z".repeat(INLINE_ANSWER_MAX_BYTES + 10)]
      let next = 0
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { answer: () => unreadable[next] as TabReply })
      for (; next < unreadable.length; next++) {
        const label = String(next)
        expect(await env.relay("a").send(record, "run_start", { runId: "run_1" }, { budgetMs: 5_000 }), label).toEqual({
          status: "answered",
          reply: { ok: false, refusal: { code: "outcome_unknown", details: { kind: "run_start", runId: "run_1" } } },
        })
        expect(await env.relay("a").send(record, "apply", { label: "Trim", batchId: "b_9", agent: "bot" }, { budgetMs: 5_000 }), label).toEqual({
          status: "answered",
          reply: { ok: false, refusal: { code: "editor_error" } },
        })
      }
      // The tab's own refusal, in its words, still comes back as its own.
      next = 0
      unreadable[0] = { ok: false, error: { code: "quote_changed", message: "The price went up.", details: { quote: { total: 70 } } } }
      expect(await env.relay("a").send(record, "run_start", { runId: "run_1" }, { budgetMs: 5_000 })).toEqual({
        status: "answered",
        reply: { ok: false, error: { code: "quote_changed", message: "The price went up.", details: { quote: { total: 70 } } } },
      })
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("a PUBLISH that fails on an edit: the call waits its budget out, and is answered outcome_unknown only then", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { silent: true })
      env.failCommandPublish("a", true)
      // The PUBLISH may have reached the tab, which may still apply it: the call does not settle early.
      const started = Date.now()
      const edit = await env.relay("a").send(record, "add_media", { requestId: "add_1", agent: "bot", items: [] }, { budgetMs: 1_000 })
      expect(Date.now() - started).toBeGreaterThanOrEqual(950)
      expect(edit).toEqual({ status: "refused", code: "outcome_unknown", details: { kind: "add_media", requestId: "add_1", agent: "bot" }, withdrawn: true })
      const undo = await env.relay("a").send(record, "undo", { batchId: "b_7", agent: "bot" }, { budgetMs: 1_000 })
      expect(undo).toEqual({ status: "refused", code: "outcome_unknown", details: { kind: "undo", batchId: "b_7", agent: "bot" }, withdrawn: true })
      env.failCommandPublish("a", false)
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("a PUBLISH that fails on a run's start, answer or stop: never taken for a tab that was not reached, but outcome_unknown once the budget ran out", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { silent: true })
      env.failCommandPublish("a", true)
      for (const [kind, args] of [
        ["run_start", { runId: "run_1" }],
        ["run_answer", { runId: "run_1", questionId: "q1", answer: "yes" }],
        ["run_stop", { runId: "run_1" }],
      ] as const) {
        const started = Date.now()
        const outcome = await env.relay("a").send(record, kind, { ...args }, { budgetMs: 600 })
        expect(Date.now() - started, kind).toBeGreaterThanOrEqual(550)
        expect(outcome, kind).toEqual({ status: "refused", code: "outcome_unknown", details: { kind, runId: "run_1" }, withdrawn: true })
        // Only a command no tab received lets a run's debit go: this one may have been received.
        expect(neverReachedTab(outcome), kind).toBe(false)
      }
      env.failCommandPublish("a", false)
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("a PUBLISH that fails on an edit the tab answers after all: the answer is the outcome", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { answer: () => ({ ok: true, result: { revision: 9 } }) })
      env.failCommandPublish("a", true)
      const edit = await env.relay("a").send(record, "apply", { label: "Trim", batchId: "b_8", agent: "bot" }, { budgetMs: 10_000 })
      expect(edit).toEqual({ status: "answered", reply: { ok: true, result: { revision: 9 } } })
      env.failCommandPublish("a", false)
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("a PUBLISH that fails on a read: a store refusal at once, its waiting entry taken back", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { silent: true })
      env.failCommandPublish("a", true)
      const started = Date.now()
      const read = await env.relay("a").send(record, "frames", { seconds: [1] }, { budgetMs: 10_000, frames: { frames: 1, sheet: false, hour: 7 } })
      expect(read).toEqual({ status: "refused", code: "store_unavailable", details: {}, withdrawn: true })
      expect(Date.now() - started).toBeLessThan(5_000)
      // The tab got the command, but its answer finds nobody waiting.
      await until(() => tab.seen.length > 0)
      expect(await env.relay("c").takePending(record.sessionId, tab.seen[0].commandId, record.userId)).toBeNull()
      env.failCommandPublish("a", false)
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("the frames a command asks for travel on its waiting entry, for the process that takes the answer", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const taken: unknown[] = []
      const detach = await env.relay("b").attach(record.sessionId, "stream-1", {
        onCommand: (command) => {
          void (async () => {
            const pending = await env.relay("c").takePending(record.sessionId, command.commandId, record.userId)
            taken.push(pending)
            if (pending) await env.relay("c").deliver(pending, command.commandId, { ok: true, result: {} })
          })()
        },
        onEnded: () => undefined,
        onSuperseded: () => undefined,
      })
      await env.relay("a").send(record, "frames", { seconds: [1, 2] }, { budgetMs: 5_000, frames: { frames: 2, sheet: true, hour: 491_234 } })
      await env.relay("a").send(record, "timeline", {}, { budgetMs: 5_000 })
      expect(taken).toEqual([
        expect.objectContaining({ kind: "frames", frames: { frames: 2, sheet: true, hour: 491_234 } }),
        expect.not.objectContaining({ frames: expect.anything() }),
      ])
      await detach!()
    } finally {
      await env.close()
    }
  })

  it("a call that runs out while its answer is being taken is not withdrawn: the answer's process settles the frames", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      // The answer's process takes the waiting entry, and never hands the answer on.
      const detach = await env.relay("b").attach(record.sessionId, "stream-1", {
        onCommand: (command) => void env.relay("c").takePending(record.sessionId, command.commandId, record.userId),
        onEnded: () => undefined,
        onSuperseded: () => undefined,
      })
      const outcome = await env.relay("a").send(record, "frames", { seconds: [1] }, { budgetMs: 2_000, frames: { frames: 1, sheet: false, hour: 1 } })
      expect(outcome).toMatchObject({ status: "refused", code: "tab_not_responding", withdrawn: false })
      await detach!()
    } finally {
      await env.close()
    }
  })

  it("a process that closes answers its waiting calls with what to look for", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1", { silent: true })
      const waiting = env.relay("a").send(record, "apply", { label: "Trim", batchId: "b_5", agent: "bot" }, { budgetMs: 5_000 })
      await until(() => tab.seen.length > 0)
      await env.relay("a").close()
      expect(await waiting).toEqual({ status: "refused", code: "tab_not_responding", details: { kind: "apply", batchId: "b_5", agent: "bot" }, withdrawn: false })
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("the subscriber subscribes again after a reconnect", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1")
      // A answers once, so its reply channel is subscribed before the drop.
      expect(await env.relay("a").send(record, "timeline", {}, { budgetMs: 5_000 })).toMatchObject({ status: "answered" })
      await env.reconnect("a")
      await env.reconnect("b")
      const outcome = await env.relay("a").send(record, "frames", { seconds: [1] }, { budgetMs: 5_000 })
      expect(outcome).toMatchObject({ status: "answered", reply: { ok: true } })
      expect(tab.seen).toHaveLength(2)
      await tab.detach()
    } finally {
      await env.close()
    }
  })

  it("the stream unsubscribes when it closes, and an end reaches the stream", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      const tab = await tabOn(env.relay("b"), env.relay("c"), record, "stream-1")
      const channel = env.store.keys.commands(record.sessionId)
      expect(await env.receivers(channel)).toBe(1)
      await env.store.end(record.sessionId, "closed_by_agent", "agent")
      await until(() => tab.events.length > 0)
      expect(tab.events).toEqual(["ended:closed_by_agent:agent"])
      await tab.detach()
      expect(await env.receivers(channel)).toBe(0)
    } finally {
      await env.close()
    }
  })

  it("a crew change reaches a stream held by another process on its own channel, never as a command; a stream that does not listen for it subscribes to nothing more", async () => {
    const env = await envOf()
    try {
      const record = await pairedSession(env.store)
      let heard = 0
      const commands: RelayCommand[] = []
      const detach = await env.relay("b").attach(record.sessionId, "stream-1", {
        onCommand: (command) => commands.push(command),
        onEnded: () => undefined,
        onSuperseded: () => undefined,
        onCrewChanged: () => void heard++,
      })
      if (!detach) throw new Error("the stream did not attach")
      const crewChannel = env.store.keys.crewChanges(record.sessionId)
      expect(await env.receivers(crewChannel)).toBe(1)
      const crew = [{ agent: "researcher", name: "Researcher", color: "#0d9488", role: null, home: "lane.video" as const }]
      expect(await env.store.setCrew(record.sessionId, crew)).toEqual({ state: "set", receivers: 1 })
      await until(() => heard === 1)
      expect(heard).toBe(1)
      expect(commands).toEqual([])
      await detach()
      expect(await env.receivers(crewChannel)).toBe(0)
      // A stream as a process older than crews holds it: only the commands channel.
      const older = await env.relay("c").attach(record.sessionId, "stream-2", { onCommand: () => undefined, onEnded: () => undefined, onSuperseded: () => undefined })
      expect(await env.receivers(crewChannel)).toBe(0)
      expect(await env.store.setCrew(record.sessionId, [])).toEqual({ state: "set", receivers: 0 })
      await older!()
    } finally {
      await env.close()
    }
  })
}
