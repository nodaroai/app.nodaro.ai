/**
 * Edit with AI's line to the embedded editor (FreeCut): the requests it sends
 * and the replies it waits for, matched by request id. The protocol is the
 * editor's own (its `FREECUT_READY` capabilities `edit-ops`, `timeline-read`,
 * `playback`, `presence`); nothing here knows what an edit is for.
 *
 * `frame` is the window that holds the editor: the editor's own frame when the
 * panel sits beside it on this page, or the host page when the panel is itself
 * framed (`/embed/edit-with-ai`), which carries every request on to the editor.
 */
import {
  NODARO_APPLY_OPS,
  NODARO_GET_TIMELINE,
  NODARO_IMPORT_FILES,
  NODARO_PLAYBACK,
  NODARO_PRESENCE,
  NODARO_UNDO_EDIT,
} from "@nodaro/shared/media"
import { NODARO_RENDER_FRAMES } from "./agent/agent-protocol"

/** One line of what the agents did, for an editor that keeps an activity log (capability `studio-layout`). */
export interface ActivityLine {
  readonly agent: string
  readonly color: string
  readonly text: string
}

const NODARO_ACTIVITY = "NODARO_ACTIVITY"

/**
 * A move a cursor makes, drawn by the editor over its own interface (capability
 * `presence-targets`): the edit itself always comes as an op.
 */
export type PresenceGesture = (
  | { readonly kind: "click" }
  | { readonly kind: "drag"; readonly to: string | { readonly frame: number; readonly trackId?: string }; readonly label?: string; readonly durationMs?: number }
  | { readonly kind: "type"; readonly text: string; readonly durationMs?: number }
  | { readonly kind: "marquee"; readonly trackId: string; readonly from: number; readonly to: number }
  | { readonly kind: "lasso"; readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>; readonly durationMs?: number }
  | { readonly kind: "slide"; readonly from: number; readonly to: number; readonly durationMs?: number }
  | { readonly kind: "progress"; readonly value: number; readonly label?: string }
  /** A range of a track cut out: blades drop at both ends, then the range closes. */
  | { readonly kind: "cut"; readonly trackId: string; readonly from: number; readonly to: number; readonly durationMs?: number }
  /** A frame on the video that moves from one rectangle to another (fractions of the picture). */
  | { readonly kind: "frame"; readonly from: PresenceRect; readonly to: PresenceRect; readonly durationMs?: number }
) & {
  /**
   * The editor keys a gesture by this id and its content: a gesture it is sent
   * again unchanged goes on playing, one with a new id plays again.
   */
  readonly id?: string
}

/** A rectangle on the video, in fractions of the picture. */
export interface PresenceRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface PresenceCursor {
  readonly id: string
  readonly name: string
  readonly color: string
  readonly item?: string
  readonly frame?: number
  readonly trackId?: string
  readonly preview?: { readonly x: number; readonly y: number }
  /** A named place in the editor's interface ("tool.razor", "panel.media", "media.item:<id>"…). */
  readonly target?: string
  readonly gesture?: PresenceGesture
  readonly note?: string
  /**
   * What the agent is doing, shown on its character (`presence` editors draw one;
   * an older editor ignores it): at work (absent), waiting its turn, done, or
   * stopped until the person answers.
   */
  readonly mood?: "working" | "waiting" | "done" | "needs-you"
}

export interface PresenceHighlight {
  readonly id: string
  readonly color: string
  readonly item?: string
  readonly trackId?: string
  readonly from?: number
  readonly to?: number
}

export interface OpsResult {
  readonly ok: boolean
  readonly results?: readonly unknown[]
  readonly recorded?: boolean
  readonly timeline?: unknown
  readonly error?: { readonly message: string; readonly index?: number; readonly code?: string }
  /** With a batch id (capability `agent-session`): the timeline's revision after the answer. */
  readonly revision?: number
  /** Why a batch with a batch id was refused (`too_late`: past its `commitBy`, capability `agent-deadline`). */
  readonly reason?: "revision_changed" | "op_failed" | "too_late"
  readonly failedIndex?: number
  /** The batch id the panel's own link sent the edit under (`withOwnBatches`); the editor does not send it back. */
  readonly batchId?: string
}

const REPLY_TIMEOUT_MS = 45_000

let sequence = 0

/** The editor did not take a request: it is closed, it did not answer in time, or the asker stopped waiting. */
export class EditorLinkError extends Error {
  constructor(readonly reason: "closed" | "no-answer" | "stopped") {
    super(reason === "closed" ? "The editor is not open" : reason === "stopped" ? "The request was stopped" : "The editor did not answer")
    this.name = "EditorLinkError"
  }
}

/** Original | Split | Edited, in the editor's own player (capability `compare`). */
export type CompareMode = "program" | "source" | "split"

/**
 * What a parent that runs agents adds to an edit (capability `agent-session`):
 * the revision the batch was built on, and the batch id and agent its undo
 * entry keeps; with capability `agent-deadline`, the time it must commit by
 * (`commitBy`, epoch ms) or not at all. `timeoutMs`: how long to wait for the
 * answer.
 */
export interface ApplyOptions {
  readonly history?: boolean
  readonly expectRevision?: number
  readonly batchId?: string
  readonly agent?: string
  readonly commitBy?: number
  readonly timeoutMs?: number
}

/** A file to import from the panel; `source` names where it came from (the page saves it by that address). */
export interface ImportedFile {
  readonly ref: string
  readonly name: string
  readonly type: string
  readonly buffer: ArrayBuffer
  readonly source?: { readonly assetUrl: string; readonly assetId?: string }
}

/** An editor's answer as it came (`FREECUT_TIMELINE`, `FREECUT_UNDO_RESULT`, `FREECUT_IMPORT_RESULT`, `FREECUT_FRAMES`). */
export type EditorAnswer = Record<string, unknown>

export interface EditorLink {
  getTimeline(): Promise<unknown>
  /** One undo entry under `label`; `history: false` applies without one (a new tab, not an edit of this timeline). */
  applyOps(label: string, ops: ReadonlyArray<Record<string, unknown>>, options?: ApplyOptions): Promise<OpsResult>
  /**
   * Undoes the newest undo entry when it is an edit request with that label.
   * Given the `batchId` it went under, an editor that keeps batch ids
   * (capability `agent-session`) undoes exactly that batch, and only while it
   * is the newest entry; the label rides along for an editor that undoes by
   * label only.
   */
  undoEdit(label: string, batchId?: string): Promise<{ readonly undone: boolean; readonly timeline?: unknown }>
  importFile(ref: string, name: string, type: string, buffer: ArrayBuffer): void
  playback(action: "seek" | "play" | "pause", frame?: number): void
  /** Shows the original, both split, or the edit, in the editor's player. */
  compare(mode: CompareMode, split?: number): void
  /** Opens a timeline tab ("main" for the main one). */
  openSequence(sequenceId: string): void
  presence(cursors: readonly PresenceCursor[], highlights?: readonly PresenceHighlight[]): void
  /** Adds lines to the editor's activity log; an editor without one ignores them. */
  activity?(lines: readonly ActivityLine[]): void
  dispose(): void
}

/** The requests an agent session makes of the editor, besides the panel's own. */
export interface AgentLinkRequests {
  /** The whole timeline answer; with `withOperations` set (true or false), also its revision and recent batches. */
  readTimeline(options: { readonly withOperations: boolean; readonly timeoutMs?: number }): Promise<EditorAnswer>
  /** Undoes the batch `batchId`, only while it is the newest entry of the open tab's history (and, given `commitBy`, only until then). */
  undoBatch(batchId: string, options?: { readonly timeoutMs?: number; readonly commitBy?: number }): Promise<EditorAnswer>
  /**
   * Imports files and waits for the editor's answer on each (`FREECUT_IMPORT_RESULT`). The buffers are handed over,
   * unless `signal` stopped it first; once it stops, the answer is no longer waited for.
   */
  importFiles(files: readonly ImportedFile[], options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal }): Promise<EditorAnswer>
  /** Composited stills of the open timeline (`FREECUT_FRAMES`). */
  renderFrames(seconds: readonly number[], width: number, options?: { readonly timeoutMs?: number }): Promise<EditorAnswer>
}

/**
 * A link to the editor framed in `frame`, at `origin`. Replies are taken only
 * from that frame's window on that origin.
 */
export function createEditorLink(frame: () => Window | null | undefined, origin: string): EditorLink & AgentLinkRequests {
  const waiting = new Map<string, { resolve: (payload: Record<string, unknown>) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== origin || event.source !== frame()) return
    const payload = (event.data as { payload?: Record<string, unknown> } | null)?.payload
    const requestId = payload?.requestId
    if (typeof requestId !== "string") return
    const entry = waiting.get(requestId)
    if (!entry) return
    waiting.delete(requestId)
    clearTimeout(entry.timer)
    entry.resolve(payload!)
  }
  window.addEventListener("message", onMessage)

  const post = (type: string, payload: Record<string, unknown>, transfer: Transferable[] = []) => {
    const target = frame()
    if (!target) throw new EditorLinkError("closed")
    target.postMessage({ type, payload }, origin, transfer)
  }
  const postPresence = presencePoster(frame, origin)

  const ask = (
    type: string,
    payload: Record<string, unknown>,
    { timeoutMs = REPLY_TIMEOUT_MS, transfer = [] as Transferable[], signal }: { timeoutMs?: number; transfer?: Transferable[]; signal?: AbortSignal } = {},
  ) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      if (signal?.aborted) return reject(new EditorLinkError("stopped"))
      const requestId = `ai-edit-${Date.now().toString(36)}-${++sequence}`
      const settle = () => {
        waiting.delete(requestId)
        clearTimeout(timer)
        signal?.removeEventListener("abort", onAbort)
      }
      const onAbort = () => {
        settle()
        reject(new EditorLinkError("stopped"))
      }
      const timer = setTimeout(() => {
        settle()
        reject(new EditorLinkError("no-answer"))
      }, Math.max(0, timeoutMs))
      waiting.set(requestId, {
        resolve: (answer) => {
          settle()
          resolve(answer)
        },
        reject,
        timer,
      })
      signal?.addEventListener("abort", onAbort, { once: true })
      try {
        post(type, { ...payload, requestId }, transfer)
      } catch (error) {
        settle()
        reject(error instanceof Error ? error : new EditorLinkError("closed"))
      }
    })

  return {
    getTimeline: async () => (await ask(NODARO_GET_TIMELINE, {})).timeline,
    readTimeline: ({ withOperations, timeoutMs }) => ask(NODARO_GET_TIMELINE, { withOperations }, { timeoutMs }),
    applyOps: async (label, ops, options) =>
      (await ask(
        NODARO_APPLY_OPS,
        {
          label,
          ops,
          ...(options?.history === false ? { history: false } : {}),
          ...(options?.expectRevision !== undefined ? { expectRevision: options.expectRevision } : {}),
          ...(options?.batchId ? { batchId: options.batchId } : {}),
          ...(options?.agent ? { agent: options.agent } : {}),
          ...(options?.commitBy !== undefined ? { commitBy: options.commitBy } : {}),
        },
        { timeoutMs: options?.timeoutMs },
      )) as unknown as OpsResult,
    undoEdit: async (label, batchId) => {
      const reply = await ask(NODARO_UNDO_EDIT, { label, ...(batchId ? { batchId } : {}) })
      return { undone: reply.undone === true, timeline: reply.timeline }
    },
    undoBatch: (batchId, options) =>
      ask(NODARO_UNDO_EDIT, { batchId, ...(options?.commitBy !== undefined ? { commitBy: options.commitBy } : {}) }, { timeoutMs: options?.timeoutMs }),
    importFiles: (files, options) =>
      ask(
        NODARO_IMPORT_FILES,
        { files: files.map((f) => ({ ref: f.ref, name: f.name, type: f.type, size: f.buffer.byteLength, buffer: f.buffer, ...(f.source ? { source: f.source } : {}) })) },
        { timeoutMs: options?.timeoutMs, transfer: files.map((f) => f.buffer), signal: options?.signal },
      ),
    renderFrames: (seconds, width, options) => ask(NODARO_RENDER_FRAMES, { seconds: [...seconds], width }, { timeoutMs: options?.timeoutMs }),
    importFile: (ref, name, type, buffer) =>
      post(NODARO_IMPORT_FILES, { files: [{ ref, name, type, size: buffer.byteLength, buffer }] }, [buffer]),
    playback: (action, frame) => post(NODARO_PLAYBACK, { action, ...(frame === undefined ? {} : { frame }) }),
    compare: (mode, split) => post(NODARO_PLAYBACK, { action: "compare", mode, ...(split === undefined ? {} : { split }) }),
    openSequence: (sequenceId) => post(NODARO_PLAYBACK, { action: "open-sequence", sequenceId }),
    presence: (cursors, highlights = []) => postPresence(cursors, highlights),
    activity: (lines) => post(NODARO_ACTIVITY, { lines }),
    dispose: () => {
      window.removeEventListener("message", onMessage)
      for (const entry of waiting.values()) {
        clearTimeout(entry.timer)
        entry.reject(new EditorLinkError("closed"))
      }
      waiting.clear()
    },
  }
}

/**
 * The editor's capability that takes `notesUnlogged: true` on NODARO_PRESENCE:
 * from that message on, it never writes a cursor's note into its activity log
 * (for the rest of the page's life), though it still draws the note.
 */
export const PRESENCE_NOTES_UNLOGGED_CAPABILITY = "presence-notes-unlogged"

/** Posts one whole presence picture: what the editor draws over itself, replacing the last one. */
export type PresencePoster = (
  cursors: readonly PresenceCursor[],
  highlights: readonly PresenceHighlight[],
  options?: { readonly notesUnlogged?: boolean },
) => void

/**
 * How a link posts NODARO_PRESENCE to the editor framed in `frame`: also the
 * presence board's one way out (`presence-board.ts`), so the board's posts are
 * the very messages a link would send. Throws when the editor is not open.
 */
export function presencePoster(frame: () => Window | null | undefined, origin: string): PresencePoster {
  return (cursors, highlights, options) => {
    const target = frame()
    if (!target) throw new EditorLinkError("closed")
    const payload = options?.notesUnlogged ? { cursors, highlights, notesUnlogged: true } : { cursors, highlights }
    target.postMessage({ type: NODARO_PRESENCE, payload }, origin, [])
  }
}

/** An editor that keeps a batch id in each undo entry and undoes one batch by its id. */
const BATCH_UNDO_CAPABILITY = "agent-session"

/**
 * A batch id for an edit the panel makes itself. Never `b_`: an agent session
 * may undo only the `b_` batches the server made for its own edits, so it can
 * never name one of these.
 */
const newOwnBatchId = () => `p_${crypto.randomUUID()}`

/**
 * The timeline as the editor's timeline answer reports it: as long as its items
 * reach. An edit with a batch id is answered the timeline agents read, which
 * differs in that one field: a layer composition reports the length it was
 * given. The panel reads the length its items reach, as after any other edit.
 */
function lengthItemsReach(timeline: unknown): unknown {
  if (timeline === null || typeof timeline !== "object") return timeline
  const { items } = timeline as { readonly items?: unknown }
  if (!Array.isArray(items)) return timeline
  const end = items.reduce<number>((reach, item: unknown) => {
    const { from, durationInFrames } = (item ?? {}) as { readonly from?: unknown; readonly durationInFrames?: unknown }
    return typeof from === "number" && typeof durationInFrames === "number" ? Math.max(reach, from + durationInFrames) : reach
  }, 0)
  return { ...timeline, durationInFrames: end }
}

/**
 * The panel's own line to the editor. With an editor that keeps batch ids,
 * each edit it makes with an undo entry goes under a batch id of its own, and
 * the answer names it (`batchId`), so the panel undoes exactly its own edits:
 * an agent's batch that carries the same label is never undone in their place.
 * An edit with no undo entry, or one already given a batch id, is sent as it
 * is; so is every edit to an editor without batch ids.
 */
export function withOwnBatches(link: EditorLink, capabilities: readonly string[]): EditorLink {
  if (!capabilities.includes(BATCH_UNDO_CAPABILITY)) return link
  return {
    ...link,
    applyOps: async (label, ops, options) => {
      if (options?.history === false || options?.batchId) return link.applyOps(label, ops, options)
      const batchId = newOwnBatchId()
      const answer = await link.applyOps(label, ops, { ...options, batchId })
      return { ...answer, ...(answer.timeline === undefined ? {} : { timeline: lengthItemsReach(answer.timeline) }), batchId }
    },
  }
}
