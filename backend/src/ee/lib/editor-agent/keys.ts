/**
 * Editor agent sessions (Cloud): an MCP client works in the person's own open
 * video-editor tab. The tab's Edit with AI panel pairs with a session through
 * a single-use link, holds a stream the commands come down, and posts its
 * answers back. A reloaded tab rejoins its session with the rejoin token
 * pairing handed it (a new one on every rejoin). Everything lives in Redis only, under this deployment's
 * namespace; nothing here is a database row.
 *
 * The names, limits and ids every part of it shares.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import { appBaseUrl } from "../../../lib/deployment-urls.js"

/** An unused link lives this long. */
export const LINK_TTL_S = 3_600
/**
 * The tab counts as connected this long after its stream attached or its last
 * heartbeat naming that stream. Chrome delays both timers and stream reads in a
 * hidden tab: heartbeats a healthy tab hidden for 13 minutes sent came up to
 * 35 s apart, so a shorter window read such a tab as away for seconds at a
 * time. A tab whose stream closes is detached at once whatever this is; only a
 * half-open or frozen tab is noticed this late.
 */
export const LIVE_TTL_S = 60
/**
 * How often the server pings the tab's stream (`editor_ping`). The panel
 * answers a ping with a heartbeat from the stream's own read callback, which a
 * browser does not slow down in a hidden tab the way it slows timers.
 */
export const PING_MS = 10_000
/** The panel's own heartbeat timer, a backstop to the pings. */
export const HEARTBEAT_MS = 10_000
/**
 * The rejoin grace window: a paired session whose tab sends nothing for this
 * long reads as ended (`tab_closed`). Until then a reloaded tab can rejoin it;
 * it covers a reload, the editor and the panel booting, and a hidden tab whose
 * timers the browser slows to once a minute.
 */
export const AWAY_END_S = 180
/** A session's absolute lifetime. */
export const SESSION_MAX_S = 86_400
/** How long an ended session is kept, so its reason can still be read. */
export const ENDED_KEEP_S = 3_600
/** How long a relayed command waits for its answer in the store (the call itself gives up sooner). */
export const PENDING_TTL_S = 60
/** Open sessions one account may hold. */
export const MAX_OPEN_PER_USER = 5
/** Media add requests a session keeps the states of (the oldest go first). */
export const MAX_ADD_REQUESTS = 20
/** Frames one call may ask for, and one answer may carry (the tools' own cap may be lower). */
export const MAX_FRAMES = 12
/**
 * Frame images (frames and contact sheets) stored for one account in one clock
 * hour. Reserved before a frames command is sent, and given back for every
 * image that was not stored (the tab refused or could not render, the server
 * refused or could not store them, or the command was never sent or taken
 * back before any answer). Each stored image is at most `MAX_FRAME_BYTES`
 * (512 KiB) as stored — the server encodes it again lower until it fits — so
 * an account stores at most 240 × 512 KiB = 120 MiB in a clock hour. The window
 * is a fixed clock hour, so a burst across the turn of an hour can store up to
 * twice that, 240 MiB, in about an hour. Frames are kept a day, so one account
 * holds at most 24 × 120 MiB = 2,880 MiB of them at once.
 */
export const FRAME_BUDGET_PER_HOUR = 240
/** The storage folder requested frames are kept in, for a day (swept by the 04:30 cron). */
export const EDITOR_FRAMES_TMP_PREFIX = "editor-frames-tmp"
/** An answer larger than this goes through the store under a short-lived key, and only a pointer is published. */
export const INLINE_ANSWER_MAX_BYTES = 64 * 1024
/** The largest answer passed on to an agent; a larger one is refused (`answer_too_large`). */
export const MAX_ANSWER_BYTES = 2 * 1024 * 1024

/**
 * The commands that run an Edit with AI run in the tab for an agent: quote a
 * plan, start a quoted plan, answer the run's question, stop it. They exist
 * only where the deployment turns runs on (`EDITOR_AGENT_FEATURES` lists
 * `runs`), and reach the tab only through the runs routes
 * (`ee/routes/editor-agent-internal-runs.ts`), never the commands route.
 */
export const RUN_COMMAND_KINDS = ["run_quote", "run_start", "run_answer", "run_stop"] as const
export type RunCommandKind = (typeof RUN_COMMAND_KINDS)[number]

/**
 * The commands that export the project open in the tab for an agent: start an
 * export, and cancel one. They exist only where the deployment turns exports
 * on (`EDITOR_AGENT_FEATURES` lists `export`), and reach the tab only through
 * the export routes (`ee/routes/editor-agent-internal-exports.ts`), never the
 * commands route. Both are edits: an export writes to the person's Media and
 * History.
 */
export const EXPORT_COMMAND_KINDS = ["export_start", "export_cancel"] as const
export type ExportCommandKind = (typeof EXPORT_COMMAND_KINDS)[number]

export const COMMAND_KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show", "playback", ...RUN_COMMAND_KINDS, ...EXPORT_COMMAND_KINDS] as const
export type CommandKind = (typeof COMMAND_KINDS)[number]

/** What a session may do: read the editor, or read and edit it. */
export type Grant = "read" | "edit"

/**
 * The OAuth scopes an MCP connection needs for the editor: `editor:read` to
 * open a session and use it at all, `editor:write` to edit through it. Checked
 * against the MCP session's own scopes, which the internal hop carries
 * (`callerGrantOf`), on every call. The shared scope list (`OAUTH_SCOPES`)
 * declares them, and the MCP editor tools (`lib/mcp/editor-session-limits.ts`)
 * name the same strings: `__tests__/mcp-tool-limits.test.ts` holds the three
 * equal, without core importing this file.
 */
export const EDITOR_READ_SCOPE = "editor:read"
export const EDITOR_WRITE_SCOPE = "editor:write"

/** The editor address's `cut` value as an agent may give it; only a project id of the caller's opens one. */
export const PROJECT_REF_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
/** The agent an edit is kept under in the person's history (its lane). */
export const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/
/** An edit's label, shown in the editor's history. */
export const LABEL_MAX = 80
/** The longest app name (the OAuth app's registered name) and agent title (the client's own) a session keeps, after cleaning. */
export const CLIENT_NAME_MAX = 100
export const AGENT_TITLE_MAX = 60
/** The operations one batch may carry. */
export const MAX_OPS = 200
/** The files one media add may carry. */
export const MAX_ADD_ITEMS = 10
/** The widths a frame may be rendered at. */
export const FRAME_WIDTHS = [320, 480, 640] as const
/** How many frames commands an account may send a minute. */
export const FRAMES_COMMANDS_PER_MINUTE = 10

/**
 * The kinds a read-only session may not send. A `show` is one of them only when
 * it carries an edit (`isEditCommand`). Starting, answering and stopping a run
 * spend or change the person's work, so they are edits; a quote changes nothing.
 */
export const EDIT_KINDS: ReadonlySet<CommandKind> = new Set<CommandKind>(["apply", "undo", "add_media", "run_start", "run_answer", "run_stop", "export_start", "export_cancel"])

/**
 * Whether a command changes the project: an apply, an undo, a media add, or a
 * show that carries an edit (its `edit`, or the batch id the server made for
 * it). Asked of a command's args as sent, and of the details an outcome
 * carries (its kind and ids), so a show with an edit is an edit everywhere:
 * the grant check, a failed hand-over, and what a refusal says to look for.
 */
export function isEditCommand(kind: unknown, args: Readonly<Record<string, unknown>>): boolean {
  if (EDIT_KINDS.has(kind as CommandKind)) return true
  return kind === "show" && ((args.edit !== undefined && args.edit !== null) || typeof args.batchId === "string")
}

/** How long a relayed call of each kind waits for the tab, from just before it is published (the tab is given less: `tabBudgetMs`). */
export const COMMAND_BUDGET_MS: Readonly<Record<CommandKind, number>> = {
  timeline: 15_000,
  apply: 30_000,
  undo: 15_000,
  add_media: 25_000,
  frames: 40_000,
  // A show without an edit: the tab draws it at once.
  show: 10_000,
  // Play, pause or seek: the tab reads the timeline for its frame rate, then asks its player.
  playback: 15_000,
  // The tab prices a plan from the prices it has loaded, and starts, answers or stops a run in a moment:
  // the run itself goes on after the command is answered.
  run_quote: 15_000,
  run_start: 15_000,
  run_answer: 10_000,
  run_stop: 10_000,
  // The tab checks what it can, asks the page, and answers once the page took the export (or the person must allow
  // it first): the render and the upload go on after the command is answered.
  export_start: 15_000,
  export_cancel: 10_000,
}
/** No relayed call waits longer than this: MCP clients give up at about 60 s. */
export const HARD_CAP_MS = 45_000
/** The longest a show's gesture plays before the edit it carries is applied. */
export const SHOW_DRAW_MAX_MS = 3_000
/** A show with an edit waits as an apply does, plus its gesture (under `HARD_CAP_MS`). */
export const SHOW_EDIT_BUDGET_MS = COMMAND_BUDGET_MS.apply + SHOW_DRAW_MAX_MS
/** How often a session's crew may be declared, and how many shows it may send, a minute. */
export const CREW_WRITES_PER_MINUTE = 10
export const SHOWS_PER_MINUTE = 60
/** Quotes and starts of Edit with AI runs one session may ask for a minute (together). */
export const RUNS_PER_MINUTE = 20
/** A quote can be started for this long, once. */
export const QUOTE_TTL_S = 600
/** The quotes a session keeps at once (the oldest go first). */
export const QUOTES_KEPT = 40
/** The runs a session keeps the records of (the oldest that ended go first). */
export const RUNS_KEPT = 20
/** Exports one account may start in one clock hour (across its sessions). */
export const EXPORTS_PER_HOUR = 10
/**
 * How long an export waits for the person's Allow before it ends `expired`
 * (never a decline: it does not stop the session's later exports).
 */
export const EXPORT_WAIT_S = 600
/**
 * Asks the person never answered in one session (an export waiting for them that
 * the agent cancelled, or that expired) after which the session's later exports
 * are refused (`exports_unanswered`).
 */
export const EXPORTS_UNANSWERED_MAX = 2
/** The highest seq an export's report may carry: far above one report a second for a day, and read exactly everywhere. */
export const EXPORT_SEQ_MAX = 2_147_483_647
/** The exports a session keeps the records of (the oldest that ended go first). */
export const EXPORTS_KEPT = 20
/** The newest lines of a run's log its record keeps. */
export const RUN_FEED_MAX = 50
/** The jobs one run's record may name, whose charges make up what the run charged. */
export const RUN_JOB_IDS_MAX = 200
/**
 * The most credits a person may allow an agent to spend in one session. A
 * figure above it is a mistake, never a limit (a run costs far less).
 */
export const RUN_LIMIT_MAX = 1_000_000
/**
 * How much sooner than the server the tab gives up on a command. The server's
 * wait starts before it publishes the command; the tab counts its own budget
 * from the moment it reads the command, so this grace covers the time the
 * command takes to reach it.
 */
export const TAB_BUDGET_GRACE_MS = 5_000

/**
 * The budget the tab is given for a command the server waits `budgetMs` for:
 * that wait less `TAB_BUDGET_GRACE_MS` (timeline 10 s, apply 25 s, undo 10 s,
 * add_media 20 s, frames 35 s, show 5 s, or 28 s with an edit; run_quote and
 * run_start 10 s, run_answer and run_stop 5 s; export_start 10 s, export_cancel 5 s). A wait shorter than twice the grace — only
 * tests use one — gives the tab half of it.
 */
export function tabBudgetMs(budgetMs: number): number {
  return budgetMs - Math.min(TAB_BUDGET_GRACE_MS, Math.floor(budgetMs / 2))
}

export const SESSION_ID_PATTERN = /^eas_[0-9a-f]{32}$/
/** A link token, a panel secret and a rejoin token: 32 random bytes in base64url. */
export const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/
export const COMMAND_ID_PATTERN = /^cmd_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const ADD_REQUEST_ID_PATTERN = /^add_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A batch id the server made for an agent's edit (`newBatchId`): the only batches an undo can name. */
export const BATCH_ID_PATTERN = /^b_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** An Edit with AI run an agent started (`newRunId`), and a quote of one (`newQuoteId`). */
export const RUN_ID_PATTERN = /^run_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const QUOTE_ID_PATTERN = /^q_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** An export an agent started (`newExportId`). */
export const EXPORT_ID_PATTERN = /^exp_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Every key and channel starts `editor-agent:<host of the app's address>:`:
 * whether staging and production share a Redis is not known, and the prefix
 * keeps them apart if they do.
 */
export function namespaceFor(appUrl: string): string {
  return `editor-agent:${new URL(appUrl).host.toLowerCase()}:`
}

export function editorAgentNamespace(): string {
  return namespaceFor(appBaseUrl())
}

export interface EditorAgentKeys {
  /** Hash: the session (the link's, the panel secret's and the rejoin token's hashes among its fields). */
  session(sessionId: string): string
  /** String → session id: an unused link, by the SHA-256 of its token. */
  pair(tokenHash: string): string
  /** String → stream id: the tab's newest stream, while it is live. */
  live(sessionId: string): string
  /** String → JSON: a relayed command waiting for its answer. */
  pending(sessionId: string, commandId: string): string
  /** Hash: media add request id → its items' states. */
  adds(sessionId: string): string
  /** Set: an account's open sessions. */
  user(userId: string): string
  /** The prefix of every session key, for the one script that reads an account's sessions by id. */
  sessionPrefix: string
  /** String → count: frame images stored for an account in one clock hour (`hour`: hours since the epoch). */
  frameBudget(userId: string, hour: number): string
  /** String → JSON: an answer too large to publish, read once by the process waiting for it. */
  answer(commandId: string): string
  /** Channel: commands and control messages for a session's streams. */
  commands(sessionId: string): string
  /** Channel: answers for one process's waiting calls. */
  replies(processId: string): string
  /** String → JSON: the session's declared crew, kept as long as the session. */
  crew(sessionId: string): string
  /**
   * Channel: "the crew changed", for the session's streams. Its own channel, never
   * the commands one: a process older than crews never hears of them.
   */
  crewChanges(sessionId: string): string
  /** String → count: one session's calls of a kind (`shows`, `crew-writes`, `runs`) in one clock minute (minutes since the epoch). */
  perMinute(name: PerMinuteName, sessionId: string, minute: number): string
  /**
   * Hash: the session's Edit with AI runs an agent started — its quotes, its
   * runs' records, the person's spending limit and what was spent against it
   * (`run-store.ts`). Kept no longer than the session, and deleted when it ends.
   */
  runs(sessionId: string): string
  /**
   * Hash: the session's exports an agent started, and whether the person
   * allowed exports for the session (`export-store.ts`). Kept no longer than
   * the session; its records are kept read-only for the hour after it ended.
   */
  exports(sessionId: string): string
  /** String → count: exports an account started in one clock hour (`hour`: hours since the epoch). */
  exportBudget(userId: string, hour: number): string
  /** String → export id: the export a Media file was claimed as the result of (one export per file). */
  exportAsset(assetId: string): string
}

/** The per-minute allowances a session's calls are counted against. */
export type PerMinuteName = "shows" | "crew-writes" | "runs"

export function keysFor(namespace: string): EditorAgentKeys {
  return {
    session: (sid) => `${namespace}s:${sid}`,
    pair: (tokenHash) => `${namespace}pair:${tokenHash}`,
    live: (sid) => `${namespace}live:${sid}`,
    pending: (sid, cid) => `${namespace}pending:${sid}:${cid}`,
    adds: (sid) => `${namespace}adds:${sid}`,
    user: (userId) => `${namespace}user:${userId}`,
    sessionPrefix: `${namespace}s:`,
    frameBudget: (userId, hour) => `${namespace}frames:${userId}:${hour}`,
    answer: (cid) => `${namespace}answer:${cid}`,
    commands: (sid) => `${namespace}cmd:${sid}`,
    replies: (processId) => `${namespace}reply:${processId}`,
    crew: (sid) => `${namespace}crew:${sid}`,
    crewChanges: (sid) => `${namespace}crew:${sid}`,
    perMinute: (name, sid, minute) => `${namespace}${name}:${sid}:${minute}`,
    runs: (sid) => `${namespace}runs:${sid}`,
    exports: (sid) => `${namespace}exports:${sid}`,
    exportBudget: (userId, hour) => `${namespace}exports-hour:${userId}:${hour}`,
    exportAsset: (assetId) => `${namespace}export-asset:${assetId}`,
  }
}

export const newSessionId = (): string => `eas_${randomBytes(16).toString("hex")}`
export const newCommandId = (): string => `cmd_${randomUUID()}`
export const newBatchId = (): string => `b_${randomUUID()}`
export const newAddRequestId = (): string => `add_${randomUUID()}`
export const newRunId = (): string => `run_${randomUUID()}`
export const newQuoteId = (): string => `q_${randomUUID()}`
export const newExportId = (): string => `exp_${randomUUID()}`
/** A link token, a panel secret or a rejoin token: 32 random bytes, base64url. Only its hash is ever stored. */
export const newSecret = (): string => randomBytes(32).toString("base64url")

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

/** Whether `secret` is the one `storedHash` was made from, compared in constant time. */
export function sameSecret(secret: string, storedHash: string): boolean {
  if (!secret || !/^[0-9a-f]{64}$/.test(storedHash)) return false
  return timingSafeEqual(Buffer.from(sha256Hex(secret), "hex"), Buffer.from(storedHash, "hex"))
}
