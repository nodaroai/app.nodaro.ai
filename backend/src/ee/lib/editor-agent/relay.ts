/**
 * Carries an agent's command to the editor tab and the tab's answer back,
 * across processes: the process that takes the agent's call (A), the one that
 * holds the tab's stream (B) and the one that takes the tab's answer (C) can
 * all differ.
 *
 *   A: the tab's stream is not live (closed, or reloading and not rejoined yet)
 *      → tab_not_connected at once, nothing published
 *   A: SET pending:<sid>:<cid> {replyTo: A, frames?} EX 60; start the wait
 *   A: PUBLISH cmd:<sid> {command, streamId, budgetMs, deadlineAt}; no receiver
 *      → tab_not_connected
 *   B: the newest stream (its id in the command) hands it to the tab, with
 *      what is left of the tab's budget (`tabBudgetMs`: the wait less
 *      `TAB_BUDGET_GRACE_MS`, counted from when A's wait began)
 *   C: the tab's answer takes the pending command once (a late one finds none)
 *      and PUBLISHes it to reply:<A> — an answer above `INLINE_ANSWER_MAX_BYTES`
 *      is stored under answer:<cid> for a minute and only a pointer published;
 *      one above `MAX_ANSWER_BYTES` is answered `answer_too_large` instead
 *   A: the answer resolves the wait, or the budget runs out → tab_not_responding
 *      (outcome_unknown for an edit whose PUBLISH failed)
 *
 * No call waits longer than `HARD_CAP_MS`.
 *
 * Before anything else, `send` reads the operations a command carries (an
 * `apply`'s, a `show`'s edit's) for an address or a file path, as the routes'
 * schema did (`op-addresses.ts` `opsProblemOfCommand`), and throws
 * `validation_error` for one: whatever route built a command, none reaches a
 * tab with one. The stream reads them once more as it hands a command to its
 * tab: a command another process published unread (an older one, during an
 * update) is answered `validation_error` to its agent and never handed on.
 *
 * `send` throws only before anything is published (the command was never
 * sent). From the PUBLISH on it answers an outcome, and a refusal says whether
 * it was `withdrawn`: this process took the pending entry back (or never
 * wrote one, or nobody received the command), so no answer to it will ever be
 * taken and nothing the tab does with it is stored. Any other refusal leaves
 * the answer, if one comes, to the process that takes it — which is how the
 * frames budget is settled exactly once: by the agent's route when withdrawn,
 * else by the replies route after `takePending` (GET+DEL in one step).
 * Withdrawn is not "never reached the tab": a command the tab may have carried
 * out is withdrawn on a plain timeout too. Only `tab_not_connected` says the
 * tab never got it (`neverReachedTab`).
 *
 * When the outcome of an edit (apply, undo, add_media) is not known — the tab
 * did not answer in time, the PUBLISH itself failed and the tab did not answer
 * within the budget either (Redis may still have delivered it), the answer
 * could not be read, or this process shut down while waiting — the refusal
 * carries the command's kind and ids (`CommandIds`), and its recovery says to
 * look before sending the edit again. A tab that started an edit just before
 * its own budget ran out can still finish it after the server gave up, so even
 * `tab_not_responding` means "may or may not have been made".
 *
 * Streams of one session are ordered by the session's attach count (`ATTACH_SCRIPT`):
 * a stream closes only when one with a HIGHER count attached, so of two
 * streams attaching at once exactly one stays.
 */
import { randomUUID } from "node:crypto"
import { createChannelSubscriber, type ChannelSubscriber } from "./channel-subscriber.js"
import { EditorAgentRefusal, EditorAgentStoreError, isErrorCode, type Details, type EditorAgentErrorCode } from "./errors.js"
import {
  AWAY_END_S,
  HARD_CAP_MS,
  INLINE_ANSWER_MAX_BYTES,
  MAX_ANSWER_BYTES,
  EXPORT_COMMAND_KINDS,
  PENDING_TTL_S,
  RUN_COMMAND_KINDS,
  editorAgentNamespace,
  keysFor,
  isEditCommand,
  newCommandId,
  tabBudgetMs,
  type CommandKind,
} from "./keys.js"
import { opsProblemOfCommand } from "./op-addresses.js"
import { editorAgentSessions, type EditorAgentRedis, type EndedBy, type SessionRecord, type SessionStore } from "./sessions.js"
import { editorAgentRedis, editorAgentSubscriberConnection } from "./store-client.js"

/**
 * What the tab answered: a result, or its refusal in its own words — or, when
 * this server could not take what the tab answered (frames it refused or a
 * policy denied, an answer too large to pass on), the server's own refusal,
 * which the replies route makes, or the relay in place of an answer it cannot
 * read. Only `error` is the tab's own words.
 */
export type TabReply =
  | { ok: true; result?: unknown }
  | { ok: false; error: { code: string; message: string; details?: Record<string, unknown> } }
  | { ok: false; refusal: { code: EditorAgentErrorCode; details?: Details } }

export type RelayOutcome =
  | { status: "answered"; reply: TabReply }
  | {
      status: "refused"
      code: "tab_not_connected" | "tab_not_responding" | "outcome_unknown" | "store_unavailable"
      details: Details
      /** No answer to the command will ever be taken: nothing the tab does with it is stored (see the header). */
      withdrawn: boolean
    }

/**
 * Whether the command provably never reached a tab: no stream was live, so
 * nothing was published, or nobody received the PUBLISH (`tab_not_connected`).
 * Only then does the relay's word alone say the tab did nothing with it.
 * `withdrawn` does not say that: a plain timeout takes its entry back too, and
 * the tab may have acted on the command just before its own budget ran out
 * (its answer then comes too late, or is lost).
 */
export function neverReachedTab(outcome: RelayOutcome): outcome is Extract<RelayOutcome, { status: "refused" }> & { code: "tab_not_connected" } {
  return outcome.status === "refused" && outcome.code === "tab_not_connected"
}

/** The ids a command is found by afterwards, read from its args: the batch an edit made or an undo names, the media request, the agent, the run, the export. */
export interface CommandIds {
  batchId?: string
  requestId?: string
  agent?: string
  runId?: string
  exportId?: string
}

/**
 * What a frames command asked of the tab, kept on its pending entry: how many
 * frames, whether a sheet, and the clock hour their images were reserved in
 * (`reserveFrames`). The process that takes the answer holds the tab to it and
 * gives back what was not stored.
 */
export interface FramesAsked {
  frames: number
  sheet: boolean
  hour: number
}

/** What answered how a delivery went: handed on, nobody waiting any more, or refused for its size (the agent was told so). */
export type Delivery = "delivered" | "gone" | "too_large"

/** A command as the tab's stream hands it on. */
export interface RelayCommand {
  commandId: string
  kind: CommandKind
  args: Record<string, unknown>
  /**
   * What is left of the tab's budget as the stream hands the command on. The
   * tab counts it from when it reads the command, starts no command whose
   * budget has run out, and never commits an edit after it.
   */
  budgetMs: number
  streamId: string
}

/** A command waiting for its answer, as stored. */
export interface PendingCommand extends CommandIds {
  sessionId: string
  userId: string
  replyTo: string
  kind: CommandKind
  /** A frames command's ask (absent on every other kind). */
  frames?: FramesAsked
}

export interface StreamHandlers {
  onCommand(command: RelayCommand): void
  onEnded(reason: string, by: EndedBy): void
  /** A newer stream of the same session attached, or the tab rejoined from a reloaded page: this one should close. */
  onSuperseded(): void
  /** The session's crew changed (read it again): heard on the session's crew channel, listened to before the stream attaches. */
  onCrewChanged?(): void
}

export interface Relay {
  /** Throws only before anything was published; from the PUBLISH on, answers an outcome (see the header). */
  send(record: SessionRecord, kind: CommandKind, args: Record<string, unknown>, opts: { budgetMs: number; frames?: FramesAsked }): Promise<RelayOutcome>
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
  const runId = id(args.runId)
  const exportId = id(args.exportId)
  return {
    ...(batchId ? { batchId } : {}),
    ...(requestId ? { requestId } : {}),
    ...(agent ? { agent } : {}),
    ...(runId ? { runId } : {}),
    ...(exportId ? { exportId } : {}),
  }
}

/** What an ambiguous outcome carries: the command's kind and ids, so its recovery can say where to look. */
function ambiguousDetails(kind: CommandKind, ids: CommandIds): Details {
  return { kind, ...ids }
}

function objectOf(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function parse(message: string): Record<string, unknown> | null {
  try {
    return objectOf(JSON.parse(message) as unknown)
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

  /**
   * The tab's answer as it came back, read as a `TabReply`. Only the replies route sends one, always readable;
   * anything else is never taken for the tab's own refusal (`error`: it did not carry the command out), so it never
   * gives back what a run command debited (decided 2026-12-12). It becomes this server's refusal instead: for a run
   * or export command `outcome_unknown` with the command's kind and ids (the tab may have carried it out: the run
   * or the export is read first), for any other command `editor_error`, as such an answer always was.
   */
  const replyOf = (value: unknown, ambiguous: Details): TabReply => {
    const answer = objectOf(value)
    if (answer?.ok === true) return answer.result === undefined ? { ok: true } : { ok: true, result: answer.result }
    if (answer?.ok === false) {
      const error = objectOf(answer.error)
      if (error && typeof error.code === "string") {
        const details = objectOf(error.details)
        return { ok: false, error: { code: error.code, message: typeof error.message === "string" ? error.message : "", ...(details ? { details } : {}) } }
      }
      const refusal = objectOf(answer.refusal)
      if (refusal && isErrorCode(refusal.code)) {
        const details = objectOf(refusal.details)
        return { ok: false, refusal: { code: refusal.code, ...(details ? { details: details as Details } : {}) } }
      }
    }
    return ([...RUN_COMMAND_KINDS, ...EXPORT_COMMAND_KINDS] as readonly unknown[]).includes(ambiguous.kind)
      ? { ok: false, refusal: { code: "outcome_unknown", details: ambiguous } }
      : { ok: false, refusal: { code: "editor_error" } }
  }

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
      // The answer's process took the command: it is never withdrawn from here.
      const lost: RelayOutcome = { status: "refused", code: "outcome_unknown", details: waiter.ambiguous, withdrawn: false }
      void takeStoredAnswer(commandId).then(
        (value) => waiter.settle(value === null ? lost : { status: "answered", reply: replyOf(value, waiter.ambiguous) }),
        () => waiter.settle(lost),
      )
      return
    }
    waiter.settle({ status: "answered", reply: replyOf(m.reply, waiter.ambiguous) })
  }

  /** This process's answer channel, subscribed once; a failed subscription is tried again by the next call. */
  const listenForReplies = () => {
    replies ??= deps.subscriber.listen(keys.replies(deps.processId), onReply).catch((err: unknown) => {
      replies = null
      throw err
    })
    return replies
  }

  /** Takes a command's pending entry (GET+DEL in one step): whoever takes it is the one to answer it. */
  const takeEntry = async (sessionId: string, commandId: string): Promise<PendingCommand | null> => {
    const r = await client()
    const key = keys.pending(sessionId, commandId)
    const results = await io(() => r.multi().get(key).del(key).exec())
    if (!results) throw new EditorAgentStoreError(new Error("Redis discarded the transaction"))
    const [[error, value]] = results
    if (error) throw new EditorAgentStoreError(error)
    const p = typeof value === "string" ? parse(value) : null
    if (!p || p.sessionId !== sessionId || typeof p.replyTo !== "string") return null
    return p as unknown as PendingCommand
  }

  /**
   * A command the stream will not hand to its tab (its operations carry an address: `opsProblemOfCommand`, as a
   * process that did not read them may have published it): answered to the agent's process as refused, never
   * delivered. Best effort: an entry already gone has nobody waiting.
   */
  const refuseUndelivered = async (sessionId: string, commandId: string, details: Details): Promise<void> => {
    const pending = await takeEntry(sessionId, commandId)
    if (!pending) return
    await relay.deliver(pending, commandId, { ok: false, refusal: { code: "validation_error", details } })
  }

  const relay: Relay = {
    async send(record, kind, args, opts) {
      // No operation with an address or a file path reaches a tab, whichever route built the command.
      const carried = opsProblemOfCommand(args)
      if (carried !== null) throw new EditorAgentRefusal("validation_error", { ...carried })
      const sessionId = record.sessionId
      const budgetMs = Math.max(1, Math.min(opts.budgetMs, HARD_CAP_MS))
      // When the session ends unless the tab comes back: a reload rejoins well before.
      const away = { rejoinableUntil: Math.max(record.lastSeenAt ?? record.pairedAt ?? now(), 0) + AWAY_END_S * 1000 }
      const streamId = await deps.store.liveStream(sessionId)
      if (!streamId) return { status: "refused", code: "tab_not_connected", details: away, withdrawn: true }
      await listenForReplies()
      const r = await client()
      const commandId = newCommandId()
      const pendingKey = keys.pending(sessionId, commandId)
      const ids = commandIdsOf(args)
      const ambiguous = ambiguousDetails(kind, ids)
      const pending: PendingCommand = { sessionId, userId: record.userId, replyTo: deps.processId, kind, ...ids, ...(opts.frames ? { frames: opts.frames } : {}) }
      await io(() => r.set(pendingKey, JSON.stringify(pending), "EX", PENDING_TTL_S))
      /** Takes the pending entry back: true when this process removed it (nobody took it), null when Redis did not answer. */
      const withdraw = (): Promise<boolean | null> => r.del(pendingKey).then((n) => n === 1, () => null)

      // The wait starts before the PUBLISH; the tab's budget is counted from the same moment.
      const startedAt = now()
      const tabBudget = tabBudgetMs(budgetMs)
      // Set once the PUBLISH of an edit failed: if no answer comes, the outcome is not known.
      let unknownIfUnanswered = false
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
          // An answer that arrives while the entry is taken back still wins: the first to settle does.
          void withdraw().then((withdrawn) =>
            settle(
              unknownIfUnanswered
                ? { status: "refused", code: "outcome_unknown", details: ambiguous, withdrawn: withdrawn === true }
                : { status: "refused", code: "tab_not_responding", details: { seconds: Math.ceil(budgetMs / 1000), ...ambiguous }, withdrawn: withdrawn === true },
            ),
          )
        }, budgetMs)
        timer.unref?.()
        waiters.set(commandId, { settle, ambiguous })
      })
      const settle = (outcome: RelayOutcome) => waiters.get(commandId)?.settle(outcome)

      let receivers: number
      try {
        receivers = await io(() =>
          r.publish(
            keys.commands(sessionId),
            JSON.stringify({ type: "command", commandId, streamId, kind, args, budgetMs: tabBudget, deadlineAt: startedAt + tabBudget }),
          ),
        )
      } catch {
        if (isEditCommand(kind, args)) {
          // Redis may have delivered it all the same, and the tab may still apply it within its budget:
          // the call waits its budget out, and only then answers "not known", with what to look for.
          unknownIfUnanswered = true
          return answered
        }
        // A read: taken back at once when nobody has taken it; when the tab's answer was taken already, it is on its way.
        const withdrawn = await withdraw()
        if (withdrawn !== false) settle({ status: "refused", code: "store_unavailable", details: {}, withdrawn: withdrawn === true })
        return answered
      }
      if (receivers === 0) {
        // Nobody received it: nothing the tab does can follow, whether or not the entry is removed.
        await withdraw()
        settle({ status: "refused", code: "tab_not_connected", details: away, withdrawn: true })
      }
      return answered
    },

    async takePending(sessionId, commandId, userId) {
      const p = await takeEntry(sessionId, commandId)
      return p && p.userId === userId ? p : null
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
          // Read again where the command reaches the tab: one any process published (an older one during an
          // update included) is never handed on with an address in its operations.
          const refused = opsProblemOfCommand(args)
          if (refused !== null) {
            void refuseUndelivered(sessionId, m.commandId, { ...refused }).catch(() => undefined)
            return
          }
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
      // Subscribed before the stream is named live, so no command is published to nobody;
      // the crew channel too, so a change made while the stream attaches is heard.
      const stopCommands = await deps.subscriber.listen(keys.commands(sessionId), onMessage)
      const onCrewChanged = handlers.onCrewChanged
      let stopCrew: (() => Promise<void>) | null = null
      if (onCrewChanged) {
        try {
          stopCrew = await deps.subscriber.listen(keys.crewChanges(sessionId), () => onCrewChanged())
        } catch (err) {
          await stopCommands()
          throw err
        }
      }
      const stop = async () => {
        await stopCommands()
        if (stopCrew) await stopCrew()
      }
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
      for (const waiter of [...waiters.values()]) waiter.settle({ status: "refused", code: "tab_not_responding", details: waiter.ambiguous, withdrawn: false })
      await deps.subscriber.close()
    },
  }
  return relay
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
