/**
 * Carries an agent's command to the editor tab and the tab's answer back,
 * across processes: the process that takes the agent's call (A), the one that
 * holds the tab's stream (B) and the one that takes the tab's answer (C) can
 * all differ.
 *
 *   A: the tab's stream is not live (closed, or reloading and not rejoined yet)
 *      → tab_not_connected at once, nothing published
 *   A: SET pending:<sid>:<cid> {replyTo: A} EX 60; wait for the answer
 *   A: PUBLISH cmd:<sid> {command, streamId}; no receiver → tab_not_connected
 *   B: the newest stream (its id in the command) hands it to the tab
 *   C: the tab's answer takes the pending command once (a late one finds none)
 *      and PUBLISHes it to reply:<A> — an answer above `INLINE_ANSWER_MAX_BYTES`
 *      is stored under answer:<cid> for a minute and only a pointer published;
 *      one above `MAX_ANSWER_BYTES` is answered `answer_too_large` instead
 *   A: the answer resolves the wait, or the budget runs out → tab_not_responding
 *
 * No call waits longer than `HARD_CAP_MS`.
 *
 * When the outcome of an edit (apply, undo, add_media) is not known — the tab
 * did not answer in time, the PUBLISH itself failed (Redis may still have
 * delivered it), the answer could not be read, or this process shut down while
 * waiting — the refusal carries the command's kind and ids (`CommandIds`), and
 * its recovery says to look before sending the edit again.
 *
 * Streams of one session are ordered by the session's attach count (`ATTACH_SCRIPT`):
 * a stream closes only when one with a HIGHER count attached, so of two
 * streams attaching at once exactly one stays.
 */
import { randomUUID } from "node:crypto"
import { createChannelSubscriber, type ChannelSubscriber } from "./channel-subscriber.js"
import { EditorAgentStoreError, type Details, type EditorAgentErrorCode } from "./errors.js"
import {
  AWAY_END_S,
  EDIT_KINDS,
  HARD_CAP_MS,
  INLINE_ANSWER_MAX_BYTES,
  MAX_ANSWER_BYTES,
  PENDING_TTL_S,
  editorAgentNamespace,
  keysFor,
  newCommandId,
  type CommandKind,
} from "./keys.js"
import { editorAgentSessions, type EditorAgentRedis, type EndedBy, type SessionRecord, type SessionStore } from "./sessions.js"
import { editorAgentRedis, editorAgentSubscriberConnection } from "./store-client.js"

/**
 * What the tab answered: a result, or its refusal in its own words — or, when
 * this server could not take what the tab answered (frames it refused or a
 * policy denied), the server's own refusal, which only the replies route makes.
 */
export type TabReply =
  | { ok: true; result?: unknown }
  | { ok: false; error: { code: string; message: string; details?: Record<string, unknown> } }
  | { ok: false; refusal: { code: EditorAgentErrorCode; details?: Details } }

export type RelayOutcome =
  | { status: "answered"; reply: TabReply }
  | { status: "refused"; code: "tab_not_connected" | "tab_not_responding" | "outcome_unknown"; details: Details }

/** The ids a command is found by afterwards, read from its args: the batch an edit made, the media request, the agent. */
export interface CommandIds {
  batchId?: string
  requestId?: string
  agent?: string
}

/** What answered how a delivery went: handed on, nobody waiting any more, or refused for its size (the agent was told so). */
export type Delivery = "delivered" | "gone" | "too_large"

/** A command as the tab's stream hands it on. */
export interface RelayCommand {
  commandId: string
  kind: CommandKind
  args: Record<string, unknown>
  budgetMs: number
  streamId: string
}

/** A command waiting for its answer, as stored. */
export interface PendingCommand extends CommandIds {
  sessionId: string
  userId: string
  replyTo: string
  kind: CommandKind
}

export interface StreamHandlers {
  onCommand(command: RelayCommand): void
  onEnded(reason: string, by: EndedBy): void
  /** A newer stream of the same session attached, or the tab rejoined from a reloaded page: this one should close. */
  onSuperseded(): void
}

export interface Relay {
  send(record: SessionRecord, kind: CommandKind, args: Record<string, unknown>, opts: { budgetMs: number }): Promise<RelayOutcome>
  /** Takes the pending command once, for the tab's answer; null when nobody waits for it any more (or never did). */
  takePending(sessionId: string, commandId: string, userId: string): Promise<PendingCommand | null>
  /** Hands the answer to the process waiting for it. An answer above `MAX_ANSWER_BYTES` is replaced by `answer_too_large`. */
  deliver(pending: PendingCommand, commandId: string, reply: TabReply): Promise<Delivery>
  /**
   * Makes this process carry the session's commands to `handlers`; resolves once
   * commands can reach it, with the function that detaches — or null when the
   * session is no longer paired (nothing attached).
   */
  attach(sessionId: string, streamId: string, handlers: StreamHandlers): Promise<(() => Promise<void>) | null>
  close(): Promise<void>
}

const ENDED_BY: ReadonlySet<string> = new Set(["person", "agent", "system"])

async function io<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    throw err instanceof EditorAgentStoreError ? err : new EditorAgentStoreError(err)
  }
}

/** The ids a command's args carry (the routes put the server-made batch and request ids there). */
export function commandIdsOf(args: Record<string, unknown>): CommandIds {
  const id = (value: unknown) => (typeof value === "string" && value.length > 0 && value.length <= 80 ? value : undefined)
  const batchId = id(args.batchId)
  const requestId = id(args.requestId)
  const agent = id(args.agent)
  return { ...(batchId ? { batchId } : {}), ...(requestId ? { requestId } : {}), ...(agent ? { agent } : {}) }
}

/** What an ambiguous outcome carries: the command's kind and ids, so its recovery can say where to look. */
function ambiguousDetails(kind: CommandKind, ids: CommandIds): Details {
  return { kind, ...ids }
}

function parse(message: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(message) as unknown
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function createRelay(deps: {
  store: SessionStore
  redis: () => Promise<EditorAgentRedis>
  namespace: string
  subscriber: ChannelSubscriber
  processId: string
  now?: () => number
}): Relay {
  const keys = keysFor(deps.namespace)
  const now = deps.now ?? Date.now
  const client = () => io(deps.redis)
  /** A call waiting for its answer: settled once, by the answer, its timer, or this process closing. */
  interface Waiter {
    settle(outcome: RelayOutcome): void
    /** The kind and ids an ambiguous outcome of this command carries. */
    ambiguous: Details
  }
  const waiters = new Map<string, Waiter>()
  let replies: Promise<unknown> | null = null

  const replyOf = (value: unknown): TabReply =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as TabReply) : { ok: false, error: { code: "editor_error", message: "" } }

  /** Reads an answer stored under its key, once; null when it is not there (or Redis did not answer). */
  const takeStoredAnswer = async (commandId: string): Promise<unknown> => {
    const r = await deps.redis()
    const key = keys.answer(commandId)
    const results = await r.multi().get(key).del(key).exec()
    const [error, value] = results?.[0] ?? [new Error("no reply"), null]
    if (error || typeof value !== "string") return null
    return JSON.parse(value) as unknown
  }

  const onReply = (message: string) => {
    const m = parse(message)
    if (!m || typeof m.commandId !== "string") return
    const commandId = m.commandId
    const waiter = waiters.get(commandId)
    if (!waiter) return
    if (m.ref === true) {
      // A large answer: stored under its key, read here once. Its timer may still fire meanwhile; the first to settle wins.
      void takeStoredAnswer(commandId).then(
        (value) =>
          waiter.settle(value === null ? { status: "refused", code: "outcome_unknown", details: waiter.ambiguous } : { status: "answered", reply: replyOf(value) }),
        () => waiter.settle({ status: "refused", code: "outcome_unknown", details: waiter.ambiguous }),
      )
      return
    }
    waiter.settle({ status: "answered", reply: replyOf(m.reply) })
  }

  /** This process's answer channel, subscribed once; a failed subscription is tried again by the next call. */
  const listenForReplies = () => {
    replies ??= deps.subscriber.listen(keys.replies(deps.processId), onReply).catch((err: unknown) => {
      replies = null
      throw err
    })
    return replies
  }

  return {
    async send(record, kind, args, opts) {
      const sessionId = record.sessionId
      const budgetMs = Math.max(1, Math.min(opts.budgetMs, HARD_CAP_MS))
      // When the session ends unless the tab comes back: a reload rejoins well before.
      const away = { rejoinableUntil: Math.max(record.lastSeenAt ?? record.pairedAt ?? now(), 0) + AWAY_END_S * 1000 }
      const streamId = await deps.store.liveStream(sessionId)
      if (!streamId) return { status: "refused", code: "tab_not_connected", details: away }
      await listenForReplies()
      const r = await client()
      const commandId = newCommandId()
      const pendingKey = keys.pending(sessionId, commandId)
      const ids = commandIdsOf(args)
      const ambiguous = ambiguousDetails(kind, ids)
      const pending: PendingCommand = { sessionId, userId: record.userId, replyTo: deps.processId, kind, ...ids }
      await io(() => r.set(pendingKey, JSON.stringify(pending), "EX", PENDING_TTL_S))

      let timer: NodeJS.Timeout | undefined
      const answered = new Promise<RelayOutcome>((resolve) => {
        let settled = false
        const settle = (outcome: RelayOutcome) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          waiters.delete(commandId)
          resolve(outcome)
        }
        timer = setTimeout(() => {
          void r.del(pendingKey).catch(() => undefined)
          settle({ status: "refused", code: "tab_not_responding", details: { seconds: Math.ceil(budgetMs / 1000), ...ambiguous } })
        }, budgetMs)
        timer.unref?.()
        waiters.set(commandId, { settle, ambiguous })
      })
      const settle = (outcome: RelayOutcome) => waiters.get(commandId)?.settle(outcome)

      let receivers: number
      try {
        receivers = await io(() =>
          r.publish(keys.commands(sessionId), JSON.stringify({ type: "command", commandId, streamId, kind, args, budgetMs, deadlineAt: now() + budgetMs })),
        )
      } catch (err) {
        if (!EDIT_KINDS.has(kind)) {
          settle({ status: "refused", code: "tab_not_connected", details: away })
          void r.del(pendingKey).catch(() => undefined)
          throw err
        }
        // Redis may have delivered it all the same: an edit is answered "not known", with what to look for.
        // Its pending entry stays, so an answer that does come is taken and dropped rather than refused.
        settle({ status: "refused", code: "outcome_unknown", details: ambiguous })
        return answered
      }
      if (receivers === 0) {
        void r.del(pendingKey).catch(() => undefined)
        settle({ status: "refused", code: "tab_not_connected", details: away })
      }
      return answered
    },

    async takePending(sessionId, commandId, userId) {
      const r = await client()
      const key = keys.pending(sessionId, commandId)
      const results = await io(() => r.multi().get(key).del(key).exec())
      if (!results) throw new EditorAgentStoreError(new Error("Redis discarded the transaction"))
      const [[error, value]] = results
      if (error) throw new EditorAgentStoreError(error)
      const p = typeof value === "string" ? parse(value) : null
      if (!p || p.sessionId !== sessionId || p.userId !== userId || typeof p.replyTo !== "string") return null
      return p as unknown as PendingCommand
    },

    async deliver(pending, commandId, reply) {
      const r = await client()
      const channel = keys.replies(pending.replyTo)
      let answer = reply
      let size = Buffer.byteLength(JSON.stringify(answer))
      let outcome: Delivery = "delivered"
      if (size > MAX_ANSWER_BYTES) {
        // The editor answered (an edit may have been carried out): the agent is told so, with what to look for.
        answer = {
          ok: false,
          refusal: {
            code: "answer_too_large",
            details: { ...ambiguousDetails(pending.kind, commandIdsOf({ ...pending })), limitBytes: MAX_ANSWER_BYTES },
          },
        }
        size = Buffer.byteLength(JSON.stringify(answer))
        outcome = "too_large"
      }
      let receivers: number
      if (size > INLINE_ANSWER_MAX_BYTES) {
        // Too large for a pub/sub message: stored for a minute, and only a pointer published.
        await io(() => r.set(keys.answer(commandId), JSON.stringify(answer), "EX", PENDING_TTL_S))
        receivers = await io(() => r.publish(channel, JSON.stringify({ commandId, ref: true })))
        if (receivers === 0) void r.del(keys.answer(commandId)).catch(() => undefined)
      } else {
        receivers = await io(() => r.publish(channel, JSON.stringify({ commandId, reply: answer })))
      }
      if (outcome === "too_large") return outcome
      return receivers > 0 ? "delivered" : "gone"
    },

    async attach(sessionId, streamId, handlers) {
      // This stream's place in the session's attach order, once known; the newest count seen before then.
      let ownSeq: number | null = null
      let newestSeen = 0
      let superseded = false
      const supersede = () => {
        if (superseded) return
        superseded = true
        handlers.onSuperseded()
      }
      const onMessage = (message: string) => {
        const m = parse(message)
        if (!m) return
        if (m.type === "command" && m.streamId === streamId && typeof m.commandId === "string") {
          const budgetMs = Math.min(Number(m.budgetMs), Number(m.deadlineAt) - now())
          if (!(budgetMs > 0)) return
          const args = typeof m.args === "object" && m.args !== null && !Array.isArray(m.args) ? (m.args as Record<string, unknown>) : {}
          handlers.onCommand({ commandId: m.commandId, kind: m.kind as CommandKind, args, budgetMs, streamId })
        } else if (m.type === "ended") {
          handlers.onEnded(typeof m.reason === "string" ? m.reason : "ended", ENDED_BY.has(String(m.by)) ? (m.by as EndedBy) : "system")
        } else if (m.type === "superseded") {
          // The tab rejoined from a reloaded page: every stream of the old page closes.
          supersede()
        } else if (m.type === "attached" && m.streamId !== streamId) {
          // Only a stream that attached AFTER this one (a higher count) closes it.
          const seq = Number(m.seq)
          if (!Number.isFinite(seq)) return
          if (ownSeq === null) newestSeen = Math.max(newestSeen, seq)
          else if (seq > ownSeq) supersede()
        }
      }
      // Subscribed before the stream is named live, so no command is published to nobody.
      const stop = await deps.subscriber.listen(keys.commands(sessionId), onMessage)
      try {
        const seq = await deps.store.attachStream(sessionId, streamId)
        if (seq === null) {
          await stop()
          return null
        }
        ownSeq = seq
        if (newestSeen > seq) supersede()
        const r = await client()
        await io(() => r.publish(keys.commands(sessionId), JSON.stringify({ type: "attached", streamId, seq })))
      } catch (err) {
        await stop()
        await deps.store.detachStream(sessionId, streamId).catch(() => undefined)
        throw err
      }
      let detached = false
      return async () => {
        if (detached) return
        detached = true
        await stop()
        await deps.store.detachStream(sessionId, streamId).catch(() => undefined)
      }
    },

    async close() {
      // The calls still waiting do not know what became of their commands: each says what to look for.
      for (const waiter of [...waiters.values()]) waiter.settle({ status: "refused", code: "tab_not_responding", details: waiter.ambiguous })
      await deps.subscriber.close()
    },
  }
}

/** This process's id on the answer channel. */
export const PROCESS_ID = randomUUID()

let defaultRelay: Relay | null = null

/** This process's relay, opened on first use. */
export function editorAgentRelay(): Relay {
  defaultRelay ??= createRelay({
    store: editorAgentSessions(),
    redis: editorAgentRedis,
    namespace: editorAgentNamespace(),
    subscriber: createChannelSubscriber(editorAgentSubscriberConnection),
    processId: PROCESS_ID,
  })
  return defaultRelay
}

/** For shutdown: closes this process's relay (its waits answered, its subscriber closed), if one was opened. */
export async function closeEditorAgentRelay(): Promise<void> {
  const relay = defaultRelay
  defaultRelay = null
  await relay?.close()
}
