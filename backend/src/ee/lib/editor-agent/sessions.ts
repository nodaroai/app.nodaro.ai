/**
 * Editor agent sessions in Redis: creating one with its single-use link,
 * pairing a tab with it once, a reloaded tab rejoining it, the tab's heartbeats
 * and streams, and ending it.
 *
 * Every Redis failure becomes an `EditorAgentStoreError`, which every caller
 * refuses on (503): a pairing, a rejoin, a heartbeat or a command never goes on
 * without the store. A session ends by itself as it is read — its link expired
 * unused (`link_expired`), its tab sent nothing for the grace window
 * (`tab_closed`) or its 24 hours are up (`session_expired`) — and an ended
 * session is kept an hour so the agent can be told why. Ending one never
 * touches the tab's hold on its cloud project: that is the tab's own, and the
 * tab keeps working on it.
 *
 * Pairing hands the tab two secrets, stored only as hashes: the panel secret,
 * which every later request of that page carries, and the rejoin token, which
 * a reloaded page (its panel secret gone with it) trades for a new pair of both.
 */
import type { Redis } from "ioredis"
import { shownOutsideName } from "./builtin-agent-names.js"
import { crewFromJson, type CrewEntry } from "./crew.js"
import { crewOps, type CrewOps } from "./crew-store.js"
import {
  AGENT_TITLE_MAX,
  AWAY_END_S,
  CLIENT_NAME_MAX,
  ENDED_KEEP_S,
  FRAME_BUDGET_PER_HOUR,
  LINK_TTL_S,
  LIVE_TTL_S,
  MAX_ADD_REQUESTS,
  MAX_OPEN_PER_USER,
  SESSION_ID_PATTERN,
  SESSION_MAX_S,
  editorAgentNamespace,
  keysFor,
  newSecret,
  newSessionId,
  sameSecret,
  SECRET_PATTERN,
  sha256Hex,
  type EditorAgentKeys,
  type Grant,
} from "./keys.js"
import { EditorAgentRefusal, EditorAgentStoreError } from "./errors.js"
import { ATTACH_SCRIPT, CREATE_SCRIPT, DETACH_SCRIPT, END_SCRIPT, FRAME_BUDGET_SCRIPT, FRAME_RELEASE_SCRIPT, HEARTBEAT_SCRIPT, PAIR_SCRIPT, REJOIN_SCRIPT } from "./scripts.js"
import { editorAgentRedis } from "./store-client.js"
import { knownCommandKinds } from "./run-kinds.js"
import { storedOutcome, storedReason, storedVersion, type VersionOutcome, type VersionReason, type VersionSaid } from "./session-version.js"

export type EditorAgentRedis = Pick<
  Redis,
  "get" | "set" | "del" | "incr" | "hgetall" | "hget" | "hset" | "hdel" | "hlen" | "expire" | "sadd" | "srem" | "smembers" | "publish" | "eval" | "multi"
>

export type SessionState = "waiting" | "paired" | "ended"
export type EndReason = "disconnected_in_tab" | "closed_by_agent" | "tab_closed" | "link_expired" | "session_expired" | "project_changed"
export type EndedBy = "person" | "agent" | "system"
export type ViewState = "waiting_for_tab" | "connected" | "tab_away" | "ended"

export interface SessionRecord {
  sessionId: string
  userId: string
  /** The OAuth app whose connection opened the session: only that app's connections may read, use or close it ('' for none). */
  appId: string
  clientName: string
  agentName: string | null
  grant: Grant
  /** The project the agent asked for, or null. */
  projectId: string | null
  state: SessionState
  endedReason: EndReason | null
  endedBy: EndedBy | null
  createdAt: number
  expiresAt: number
  linkExpiresAt: number
  pairedAt: number | null
  panelSecretHash: string
  /** The project the paired tab has open ('' while it has none). */
  heldProjectId: string
  editorReady: boolean
  lastSeenAt: number | null
  streamId: string | null
  /**
   * The command kinds the paired tab says it runs, as known to this server
   * ([] when it named none: a panel older than the list). Said again by every
   * heartbeat.
   */
  panelKinds: string[]
  /** Whether the paired tab says it draws the crew now (false when it does not say: a panel older than crews). Said again by every heartbeat. */
  drawsCrew: boolean
  /** The version of the project the session was opened on (`session-version.ts`); absent when none was asked. */
  version?: number
  /** What the person chose for that version, as the tab said it with its pairing; absent when it said nothing. */
  versionOutcome?: VersionOutcome
  /** Why the restore was refused (with `not_restored` only), when the tab said. */
  versionReason?: VersionReason
}

export interface MediaItem {
  assetId: string
  ref?: string
  state: string
  mediaId?: string
  reason?: string
}

export interface SessionView {
  sessionId: string
  state: ViewState
  clientName: string
  agentName: string | null
  grant: Grant
  projectId: string | null
  editorReady: boolean | null
  lastSeenAt: number | null
  linkExpiresAt?: number
  /** While the tab is away: when the session ends unless the tab comes back (a reloaded tab rejoins before then). */
  rejoinableUntil?: number
  endedReason?: EndReason
  endedBy?: EndedBy
  expiresAt: number
  mediaAdds: Array<{ requestId: string; items: MediaItem[] }>
  /** The declared crew, while the session is open and one is declared. */
  crew?: CrewEntry[]
}

/** What a paired (or rejoined) tab is handed: the session, and its two new secrets. */
export interface PanelGrant {
  ok: true
  sessionId: string
  panelSecret: string
  rejoinToken: string
  /**
   * The OAuth app's registered name, the panel's "from <app>", shown as text
   * and never as a link: it may be a dotted name ("an app whose name contains
   * a dot"), and is "" when it cannot be shown as it is (`shownOutsideName`
   * with `"app"`) — the panel then shows its own words for an outside app.
   */
  clientName: string
  /** The agent's own title, or null for none or one that cannot be shown as it is. */
  agentName: string | null
  grant: Grant
  expiresAt: number
  /** The session's declared crew ([] for none), read in the same step as the pairing. */
  crew: CrewEntry[]
}

export type PairResult = PanelGrant | { ok: false; code: "link_used_or_expired" | "wrong_account" | "project_mismatch" }

/** Another account's session is answered `session_not_found`, exactly as one that does not exist. */
export type RejoinResult =
  | PanelGrant
  | { ok: false; code: "session_not_found" | "rejoin_refused" | "project_mismatch" }
  | { ok: false; code: "session_ended"; reason: EndReason | null; by: EndedBy | null }

export type PanelCheck =
  | { ok: true; record: SessionRecord }
  | { ok: false; code: "session_not_found" | "not_this_panel" }
  | { ok: false; code: "session_ended"; reason: EndReason | null; by: EndedBy | null }

export type HeartbeatResult =
  | { state: "connected" | "tab_away" }
  | { ended: { reason: EndReason; by: EndedBy } }
  /** No such paired session (gone, or never paired): nothing was written. */
  | { missing: true }

/** `hour`: the clock hour the frames were counted in, which `releaseFrames` gives them back to. */
export type FrameBudgetResult = { ok: true; hour: number } | { ok: false; limit: number; retryAt: number }

export interface EndResult {
  found: boolean
  alreadyEnded: boolean
  reason: EndReason | null
  by: EndedBy | null
}

/**
 * A panel's own end: the session ended now, or had ended before. `not_found`
 * is every other case in one answer (no such session, a missing secret, or
 * a secret that is not the session's newest), so ending tells nothing about a
 * session to anyone without its secret.
 */
export type PanelEnd = "ended" | "already_ended" | "not_found"

export interface CreateInput {
  userId: string
  /** The OAuth app whose connection opens the session. */
  appId: string
  clientName: string
  agentName: string | null
  grant: Grant
  projectId: string | null
  /** The version of `projectId` the session is opened on (a link that asks the person to restore it). */
  version?: number | null
}

export type { VersionSaid } from "./session-version.js"

/**
 * What a tab says of itself, with its pairing, its rejoin and every heartbeat:
 * the command kinds it runs, and whether it draws the crew now. Absent means
 * none: a panel older than the list, or than crews.
 */
export type TabSays = { commandKinds?: readonly string[] | null; drawsCrew?: boolean | null }

export interface SessionStore extends CrewOps {
  readonly keys: EditorAgentKeys
  create(input: CreateInput): Promise<{ sessionId: string; token: string; linkExpiresAt: number; expiresAt: number }>
  pair(input: { tokenHash: string; userId: string; projectId: string | null; editorReady: boolean } & TabSays & VersionSaid): Promise<PairResult>
  /** A reloaded tab trades its rejoin token for new secrets; the old ones stop working. */
  rejoin(input: { sessionId: string; rejoinToken: string; userId: string; projectId: string | null; editorReady: boolean } & TabSays): Promise<RejoinResult>
  load(sessionId: string): Promise<SessionRecord | null>
  checkPanel(sessionId: string, userId: string, panelSecret: string | undefined): Promise<PanelCheck>
  /**
   * The tab ends its session (by the person): held by the session's newest
   * panel secret alone, not by who is signed in, so a tab another person has
   * signed in to can still end the first person's session as their Disconnect
   * would. The secret is compared in constant time.
   */
  endByPanel(sessionId: string, panelSecret: string | undefined, reason: EndReason): Promise<PanelEnd>
  end(sessionId: string, reason: EndReason, by: EndedBy): Promise<EndResult>
  /**
   * The tab is still there: its project is the one held (or a first one is
   * adopted), it was seen now, what it runs and whether it draws the crew are
   * as it says now (`tab`; absent means none), and the stream it names is live
   * again — only if that stream is still the session's.
   */
  heartbeat(record: SessionRecord, projectId: string | null, streamId?: string | null, tab?: TabSays): Promise<HeartbeatResult>
  /** Names a stream the session's, and live; answers its attach count (higher is newer), or null when the session is not paired. */
  attachStream(sessionId: string, streamId: string): Promise<number | null>
  detachStream(sessionId: string, streamId: string): Promise<void>
  liveStream(sessionId: string): Promise<string | null>
  registerAdd(sessionId: string, requestId: string, assetIds: string[]): Promise<void>
  recordMediaState(sessionId: string, requestId: string, items: MediaItem[]): Promise<boolean>
  view(record: SessionRecord): Promise<SessionView>
  /** Takes `count` frame images from the account's budget for this clock hour, or none when they do not all fit. */
  reserveFrames(userId: string, count: number): Promise<FrameBudgetResult>
  /** Gives back `count` frame images reserved in `hour` that were not stored (`frame-budget.ts` says when, and by which side). */
  releaseFrames(userId: string, count: number, hour: number): Promise<void>
}

/** A session hash lives its 24 hours plus the hour an ended one is kept. */
const SESSION_KEY_TTL_S = SESSION_MAX_S + ENDED_KEEP_S

const END_REASONS: ReadonlySet<string> = new Set<EndReason>(["disconnected_in_tab", "closed_by_agent", "tab_closed", "link_expired", "session_expired", "project_changed"])
const ENDED_BY: ReadonlySet<string> = new Set<EndedBy>(["person", "agent", "system"])

async function io<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    throw new EditorAgentStoreError(err)
  }
}

/** A transaction's replies, or a store error for the first command that failed. */
function repliesOf(results: Array<[Error | null, unknown]> | null): unknown[] {
  if (!results) throw new EditorAgentStoreError(new Error("Redis discarded the transaction"))
  for (const [error] of results) if (error) throw new EditorAgentStoreError(error)
  return results.map(([, reply]) => reply)
}

/** The kinds a tab named that this server knows now (`run-kinds.ts`), each once, as stored (a comma list). */
const storedKinds = (kinds: readonly string[] | null | undefined): string => {
  const known = knownCommandKinds()
  return [...new Set((kinds ?? []).filter((kind) => known.has(kind)))].join(",")
}
/** What a tab says of itself, as the scripts store it: its kinds, and '1'/'0' for drawing the crew. */
const storedTab = (tab: TabSays | undefined): [string, string] => [storedKinds(tab?.commandKinds), tab?.drawsCrew === true ? "1" : "0"]

const num = (value: string | undefined): number | null => {
  const n = Number(value)
  return value && Number.isFinite(n) ? n : null
}

function recordOf(sessionId: string, h: Record<string, string>): SessionRecord {
  const state = (["waiting", "paired", "ended"] as const).find((s) => s === h.state) ?? "ended"
  return {
    sessionId,
    userId: h.userId ?? "",
    appId: h.appId ?? "",
    clientName: h.clientName ?? "",
    agentName: h.agentName ? h.agentName : null,
    grant: h.grant === "edit" ? "edit" : "read",
    projectId: h.projectId ? h.projectId : null,
    state,
    endedReason: END_REASONS.has(h.endedReason ?? "") ? (h.endedReason as EndReason) : null,
    endedBy: ENDED_BY.has(h.endedBy ?? "") ? (h.endedBy as EndedBy) : null,
    createdAt: num(h.createdAt) ?? 0,
    expiresAt: num(h.expiresAt) ?? 0,
    linkExpiresAt: num(h.linkExpiresAt) ?? 0,
    pairedAt: num(h.pairedAt),
    panelSecretHash: h.panelSecretHash ?? "",
    heldProjectId: h.heldProjectId ?? "",
    editorReady: h.editorReady === "1",
    lastSeenAt: num(h.lastSeenAt),
    streamId: h.streamId ? h.streamId : null,
    panelKinds: (h.panelKinds ?? "").split(",").filter((kind) => knownCommandKinds().has(kind)),
    drawsCrew: h.drawsCrew === "1",
    // Only on a session opened on a version: every other record reads as it always did.
    ...(storedVersion(h.version) !== undefined ? { version: storedVersion(h.version) } : {}),
    ...(storedOutcome(h.versionOutcome) !== undefined ? { versionOutcome: storedOutcome(h.versionOutcome) } : {}),
    ...(storedReason(h.versionReason) !== undefined ? { versionReason: storedReason(h.versionReason) } : {}),
  }
}

/** What a pairing passes its script of the version, only when the tab said it with the version it asked about (`scripts.ts`: stored in the pairing's step, only when that is the session's version). */
const saidOutcome = (said: VersionSaid): string[] =>
  said.versionOutcome && said.versionAsked !== undefined ? [said.versionOutcome, said.versionReason ?? "", String(said.versionAsked)] : []

/** When a paired session whose tab is away ends unless the tab comes back. */
function rejoinableUntil(record: SessionRecord): number {
  return (record.lastSeenAt ?? record.pairedAt ?? 0) + AWAY_END_S * 1000
}

/** Why a session that reads as open has in fact ended, at `now`, or null. */
function lapseOf(record: SessionRecord, now: number): EndReason | null {
  if (record.state === "waiting" && now >= record.linkExpiresAt) return "link_expired"
  if (record.state !== "ended" && now >= record.expiresAt) return "session_expired"
  if (record.state === "paired" && now >= rejoinableUntil(record)) return "tab_closed"
  return null
}

function addsOf(raw: Record<string, string>): Array<{ requestId: string; at: number; items: MediaItem[] }> {
  const out: Array<{ requestId: string; at: number; items: MediaItem[] }> = []
  for (const [requestId, value] of Object.entries(raw)) {
    try {
      const parsed = JSON.parse(value) as { at?: unknown; items?: unknown }
      if (typeof parsed.at !== "number" || !Array.isArray(parsed.items)) continue
      out.push({ requestId, at: parsed.at, items: parsed.items as MediaItem[] })
    } catch {
      // A value this code did not write is skipped.
    }
  }
  return out.sort((a, b) => a.at - b.at || a.requestId.localeCompare(b.requestId))
}

/** Only the fields an item carries, so a stored state never grows past what was sent. */
function itemOf(item: MediaItem): MediaItem {
  return {
    assetId: item.assetId,
    ...(item.ref !== undefined ? { ref: item.ref } : {}),
    state: item.state,
    ...(item.mediaId !== undefined ? { mediaId: item.mediaId } : {}),
    ...(item.reason !== undefined ? { reason: item.reason } : {}),
  }
}

function panelGrant(
  sessionId: string,
  panelSecret: string,
  rejoinToken: string,
  clientName: string | undefined,
  agentName: string | undefined,
  grant: string | undefined,
  expiresAt: string | undefined,
  crew: string | undefined,
): PanelGrant {
  return {
    ok: true,
    sessionId,
    panelSecret,
    rejoinToken,
    clientName: shownOutsideName(clientName, CLIENT_NAME_MAX, "app") ?? "",
    agentName: shownOutsideName(agentName, AGENT_TITLE_MAX),
    grant: grant === "edit" ? "edit" : "read",
    expiresAt: Number(expiresAt),
    crew: crewFromJson(crew),
  }
}

export function createSessionStore(opts: { redis: () => Promise<EditorAgentRedis>; namespace: string; now?: () => number }): SessionStore {
  const keys = keysFor(opts.namespace)
  const now = opts.now ?? Date.now
  const client = () => io(opts.redis)

  const store: SessionStore = {
    keys,
    ...crewOps({ client, keys, now }),

    async create(input) {
      const r = await client()
      const at = now()
      const sessionId = newSessionId()
      const token = newSecret()
      const pairHash = sha256Hex(token)
      const linkExpiresAt = at + LINK_TTL_S * 1000
      const expiresAt = at + SESSION_MAX_S * 1000
      const fields: Record<string, string> = {
        userId: input.userId,
        appId: input.appId,
        clientName: input.clientName,
        agentName: input.agentName ?? "",
        grant: input.grant,
        projectId: input.projectId ?? "",
        state: "waiting",
        createdAt: String(at),
        expiresAt: String(expiresAt),
        linkExpiresAt: String(linkExpiresAt),
        pairHash,
        heldProjectId: "",
        editorReady: "0",
        streamId: "",
        // A session opened on a version names it; any other session's hash is as it always was.
        ...(input.version ? { version: String(input.version) } : {}),
      }
      // Counting the account's open sessions and writing the new one is one step,
      // so two opens at once can never both take the last place.
      const opened = await io(() =>
        r.eval(
          CREATE_SCRIPT,
          3,
          keys.user(input.userId),
          keys.session(sessionId),
          keys.pair(pairHash),
          String(MAX_OPEN_PER_USER),
          keys.sessionPrefix,
          String(at),
          String(AWAY_END_S * 1000),
          sessionId,
          String(SESSION_KEY_TTL_S),
          String(LINK_TTL_S),
          ...Object.entries(fields).flat(),
        ),
      )
      if (Number(opened) !== 1) throw new EditorAgentRefusal("too_many_sessions")
      return { sessionId, token, linkExpiresAt, expiresAt }
    },

    async pair({ tokenHash, userId, projectId, editorReady, versionOutcome, versionReason, versionAsked, ...tab }) {
      const r = await client()
      const sessionId = await io(() => r.get(keys.pair(tokenHash)))
      if (!sessionId || !SESSION_ID_PATTERN.test(sessionId)) return { ok: false, code: "link_used_or_expired" }
      const panelSecret = newSecret()
      const rejoinToken = newSecret()
      const reply = (await io(() =>
        r.eval(
          PAIR_SCRIPT,
          3,
          keys.pair(tokenHash),
          keys.session(sessionId),
          keys.crew(sessionId),
          sessionId,
          userId,
          projectId ?? "",
          editorReady ? "1" : "0",
          sha256Hex(panelSecret),
          String(now()),
          sha256Hex(rejoinToken),
          ...storedTab(tab),
          ...saidOutcome({ versionOutcome, versionReason, versionAsked }),
        ),
      )) as string[]
      const [outcome, clientName, agentName, grant, expiresAt, crew] = reply
      if (outcome === "wrong_account" || outcome === "project_mismatch") return { ok: false, code: outcome }
      if (outcome !== "paired") return { ok: false, code: "link_used_or_expired" }
      return panelGrant(sessionId, panelSecret, rejoinToken, clientName, agentName, grant, expiresAt, crew)
    },

    async rejoin({ sessionId, rejoinToken, userId, projectId, editorReady, ...tab }) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { ok: false, code: "session_not_found" }
      if (!SECRET_PATTERN.test(rejoinToken)) return { ok: false, code: "rejoin_refused" }
      const r = await client()
      const panelSecret = newSecret()
      const nextToken = newSecret()
      const reply = (await io(() =>
        r.eval(
          REJOIN_SCRIPT,
          3,
          keys.session(sessionId),
          keys.live(sessionId),
          keys.crew(sessionId),
          sha256Hex(rejoinToken),
          userId,
          projectId ?? "",
          editorReady ? "1" : "0",
          sha256Hex(panelSecret),
          sha256Hex(nextToken),
          String(now()),
          String(AWAY_END_S * 1000),
          ...storedTab(tab),
        ),
      )) as string[]
      const [outcome, a, b, grant, expiresAt, crew] = reply
      switch (outcome) {
        case "rejoined":
          // Any stream of the old page still open closes (best effort: no command reaches it either way).
          await Promise.allSettled([r.publish(keys.commands(sessionId), JSON.stringify({ type: "superseded" }))])
          return panelGrant(sessionId, panelSecret, nextToken, a, b, grant, expiresAt, crew)
        case "missing":
          return { ok: false, code: "session_not_found" }
        case "project_mismatch":
          return { ok: false, code: outcome }
        case "ended":
          return { ok: false, code: "session_ended", reason: END_REASONS.has(a) ? (a as EndReason) : null, by: ENDED_BY.has(b) ? (b as EndedBy) : null }
        case "lapsed":
        case "project_changed": {
          const ended =
            outcome === "lapsed"
              ? await store.end(sessionId, a === "session_expired" ? "session_expired" : "tab_closed", "system")
              : await store.end(sessionId, "project_changed", "person")
          return { ok: false, code: "session_ended", reason: ended.reason, by: ended.by }
        }
        default:
          return { ok: false, code: "rejoin_refused" }
      }
    },

    async load(sessionId) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return null
      const r = await client()
      const h = await io(() => r.hgetall(keys.session(sessionId)))
      if (!h || !h.state) return null
      const record = recordOf(sessionId, h)
      const lapse = lapseOf(record, now())
      if (!lapse) return record
      await store.end(sessionId, lapse, "system")
      const after = await io(() => r.hgetall(keys.session(sessionId)))
      return after && after.state ? recordOf(sessionId, after) : null
    },

    async checkPanel(sessionId, userId, panelSecret) {
      const record = await store.load(sessionId)
      if (!record || record.userId !== userId) return { ok: false, code: "session_not_found" }
      if (record.state === "ended") return { ok: false, code: "session_ended", reason: record.endedReason, by: record.endedBy }
      if (record.state !== "paired" || !panelSecret || !sameSecret(panelSecret, record.panelSecretHash)) return { ok: false, code: "not_this_panel" }
      return { ok: true, record }
    },

    async endByPanel(sessionId, panelSecret, reason) {
      const record = await store.load(sessionId)
      // The secret first, whatever the session's state: a missing or wrong one reads as no session at all.
      // (A session no tab has opened has no secret to match.)
      if (!record || !panelSecret || !sameSecret(panelSecret, record.panelSecretHash)) return "not_found"
      if (record.state === "ended") return "already_ended"
      const ended = await store.end(sessionId, reason, "person")
      if (!ended.found) return "not_found"
      return ended.alreadyEnded ? "already_ended" : "ended"
    },

    async end(sessionId, reason, by) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return { found: false, alreadyEnded: false, reason: null, by: null }
      const r = await client()
      const reply = (await io(() =>
        r.eval(
          END_SCRIPT,
          6,
          keys.session(sessionId),
          keys.live(sessionId),
          keys.adds(sessionId),
          keys.crew(sessionId),
          keys.runs(sessionId),
          keys.exports(sessionId),
          reason,
          by,
          String(now()),
          String(ENDED_KEEP_S),
        ),
      )) as string[]
      if (reply[0] === "missing") return { found: false, alreadyEnded: false, reason: null, by: null }
      if (reply[0] === "already") {
        return {
          found: true,
          alreadyEnded: true,
          reason: END_REASONS.has(reply[1]) ? (reply[1] as EndReason) : null,
          by: ENDED_BY.has(reply[2]) ? (reply[2] as EndedBy) : null,
        }
      }
      const [, userId, pairHash] = reply
      // Best effort: the session already reads as ended, whatever happens to these.
      const tidy: Array<Promise<unknown>> = [r.publish(keys.commands(sessionId), JSON.stringify({ type: "ended", reason, by }))]
      if (pairHash) tidy.push(r.del(keys.pair(pairHash)))
      if (userId) tidy.push(r.srem(keys.user(userId), sessionId))
      await Promise.allSettled(tidy)
      return { found: true, alreadyEnded: false, reason, by }
    },

    async heartbeat(record, projectId, streamId, tab) {
      const r = await client()
      const reply = (await io(() =>
        r.eval(
          HEARTBEAT_SCRIPT,
          2,
          keys.session(record.sessionId),
          keys.live(record.sessionId),
          projectId ?? "",
          streamId ?? "",
          String(now()),
          String(LIVE_TTL_S),
          String(AWAY_END_S * 1000),
          ...storedTab(tab),
        ),
      )) as string[]
      const [outcome, a, b] = reply
      switch (outcome) {
        case "connected":
        case "tab_away":
          return { state: outcome }
        case "ended":
          return { ended: { reason: END_REASONS.has(a) ? (a as EndReason) : "closed_by_agent", by: ENDED_BY.has(b) ? (b as EndedBy) : "system" } }
        case "lapsed":
        case "project_changed": {
          const ended =
            outcome === "lapsed"
              ? await store.end(record.sessionId, a === "session_expired" ? "session_expired" : "tab_closed", "system")
              : await store.end(record.sessionId, "project_changed", "person")
          const fallback = outcome === "lapsed" ? (a === "session_expired" ? "session_expired" : "tab_closed") : "project_changed"
          return { ended: { reason: ended.reason ?? fallback, by: ended.by ?? (outcome === "lapsed" ? "system" : "person") } }
        }
        default:
          return { missing: true }
      }
    },

    async attachStream(sessionId, streamId) {
      if (!SESSION_ID_PATTERN.test(sessionId)) return null
      const r = await client()
      const seq = Number(await io(() => r.eval(ATTACH_SCRIPT, 2, keys.session(sessionId), keys.live(sessionId), streamId, String(now()), String(LIVE_TTL_S))))
      return Number.isFinite(seq) && seq > 0 ? seq : null
    },

    async detachStream(sessionId, streamId) {
      const r = await client()
      await io(() => r.eval(DETACH_SCRIPT, 2, keys.live(sessionId), keys.session(sessionId), streamId))
    },

    async liveStream(sessionId) {
      const r = await client()
      return (await io(() => r.get(keys.live(sessionId)))) || null
    },

    async registerAdd(sessionId, requestId, assetIds) {
      const r = await client()
      const key = keys.adds(sessionId)
      const value = JSON.stringify({ at: now(), items: assetIds.map((assetId) => ({ assetId, state: "requested" })) })
      const [, , count] = repliesOf(await io(() => r.multi().hset(key, requestId, value).expire(key, SESSION_KEY_TTL_S).hlen(key).exec()))
      if (Number(count) <= MAX_ADD_REQUESTS) return
      const all = addsOf(await io(() => r.hgetall(key)))
      const oldest = all.slice(0, all.length - MAX_ADD_REQUESTS).map((a) => a.requestId)
      if (oldest.length > 0) await io(() => r.hdel(key, ...oldest))
    },

    async recordMediaState(sessionId, requestId, items) {
      const r = await client()
      const key = keys.adds(sessionId)
      const stored = await io(() => r.hget(key, requestId))
      if (!stored) return false
      let at = now()
      try {
        const parsed = JSON.parse(stored) as { at?: unknown }
        if (typeof parsed.at === "number") at = parsed.at
      } catch {
        // Rewritten below with this moment's time.
      }
      await io(() => r.hset(key, requestId, JSON.stringify({ at, items: items.map(itemOf) })))
      return true
    },

    async view(record) {
      const r = await client()
      const live = record.state === "paired" ? await store.liveStream(record.sessionId) : null
      const state: ViewState =
        record.state === "waiting" ? "waiting_for_tab" : record.state === "ended" ? "ended" : live ? "connected" : "tab_away"
      const adds = addsOf(await io(() => r.hgetall(keys.adds(record.sessionId))))
      const projectId = record.state === "waiting" ? record.projectId : record.heldProjectId || record.projectId
      // Only a declared crew is listed: a session without one reads as it always did.
      const crew = state === "ended" ? [] : await store.crewOf(record.sessionId)
      return {
        sessionId: record.sessionId,
        state,
        clientName: record.clientName,
        agentName: record.agentName,
        grant: record.grant,
        projectId,
        editorReady: record.pairedAt !== null ? record.editorReady : null,
        lastSeenAt: record.lastSeenAt,
        ...(state === "waiting_for_tab" ? { linkExpiresAt: record.linkExpiresAt } : {}),
        ...(state === "tab_away" ? { rejoinableUntil: rejoinableUntil(record) } : {}),
        ...(state === "ended" && record.endedReason ? { endedReason: record.endedReason } : {}),
        ...(state === "ended" && record.endedBy ? { endedBy: record.endedBy } : {}),
        expiresAt: record.expiresAt,
        mediaAdds: adds.map(({ requestId, items }) => ({ requestId, items })),
        ...(crew.length > 0 ? { crew } : {}),
      }
    },

    async reserveFrames(userId, count) {
      const r = await client()
      const hour = Math.floor(now() / 3_600_000)
      // The key outlives its hour, so a clock a little off between processes still reads it.
      const taken = await io(() => r.eval(FRAME_BUDGET_SCRIPT, 1, keys.frameBudget(userId, hour), String(count), String(FRAME_BUDGET_PER_HOUR), String(2 * 3_600)))
      if (Number(taken) === 1) return { ok: true, hour }
      return { ok: false, limit: FRAME_BUDGET_PER_HOUR, retryAt: (hour + 1) * 3_600_000 }
    },

    async releaseFrames(userId, count, hour) {
      const r = await client()
      await io(() => r.eval(FRAME_RELEASE_SCRIPT, 1, keys.frameBudget(userId, hour), String(count)))
    },
  }
  return store
}

let defaultStore: SessionStore | null = null

/** This deployment's session store, on the shared command connection. */
export function editorAgentSessions(): SessionStore {
  defaultStore ??= createSessionStore({ redis: editorAgentRedis, namespace: editorAgentNamespace() })
  return defaultStore
}
