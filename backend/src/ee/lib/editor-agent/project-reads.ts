/**
 * The person's editor projects as an agent reads them, without a tab
 * (`EDITOR_AGENT_FEATURES` lists `projects`; the routes are
 * `ee/routes/editor-agent-internal-projects.ts`): a page of the list, and one
 * project's versions and media and, on request, its file.
 *
 * Every read names the caller as the owner (`rows.ts`): another account's
 * project, a deleted one and one that does not exist are one answer,
 * `project_not_found`. A version is read only after its project was found
 * the caller's. Every answer is built here field by field, never from a row
 * as it came: no claim holder, storage key or content hash leaves, and every
 * name, label and author passes `shownText` (no address in them either).
 * What an agent is not shown never decides what it gets back either: a name
 * filter matches only the names it is shown, and the list's order and cursor
 * are the projects' own times and ids.
 *
 * Stored bytes are read and walked on the heavy-work threads, which everyone's
 * saves share: one read at a time per account (the routes' own gates, never the
 * person's own save turn), and at most one fewer than the threads per instance,
 * shared fairly between accounts (`agent-read-queue.ts`). A read without the
 * file answers from a summary kept by content hash when it can (content never
 * changes under its hash), reading nothing stored. Nothing here logs.
 */
import type { FastifyBaseLogger } from "fastify"
import { isMissingTableError } from "../../../lib/postgrest-errors.js"
import type { EditorProjectsStore } from "../editor-projects/bucket.js"
import { refusalOf as projectRefusalOf, refuse } from "../editor-projects/errors.js"
import type { EditorProjectGates } from "../editor-projects/gates.js"
import type { AgentReadQueue } from "./agent-read-queue.js"
import { agentReadContent } from "../editor-projects/heavy.js"
import { listProjectsAfter, isHeld, listVersions, readProject, readVersionRecord, type ProjectRow } from "../editor-projects/rows.js"
import { PROJECT_TEXT_MAX_BYTES, isProjectFileKey, requireStore } from "../editor-projects/store.js"
import { readVersionContent } from "../editor-projects/version-store.js"
import { EditorAgentRefusal } from "./errors.js"
import { AGENT_FILE_MAX_BYTES, mediaPartOf, shownText, type AgentProjectContent } from "./project-content.js"
import { PROJECT_LIST_SCAN, PROJECT_MEDIA_SUMMARIES_KEPT, PROJECT_VERSIONS_LISTED_MAX } from "./project-limits.js"

export interface AgentProjectListEntry {
  projectId: string
  /** The person's own text, as data (null when it holds what may not be passed on: `shownText`). */
  name: string | null
  updatedAt: string
  revision: number
  sizeBytes: number | null
  /** A tab is editing it now. */
  openInTab: boolean
}

export interface AgentProjectList {
  projects: AgentProjectListEntry[]
  /** The cursor of the next page (`before`), or null when there is none. */
  nextBefore: string | null
}

export interface AgentVersionEntry {
  number: number
  label: string | null
  author: string | null
  createdAt: string
  sizeBytes: number
}

export interface AgentProject {
  projectId: string
  name: string | null
  revision: number
  updatedAt: string
  openInTab: boolean
  /** Newest first, at most `PROJECT_VERSIONS_LISTED_MAX`; `versionsMore` counts the rest. */
  versions: AgentVersionEntry[]
  versionsMore?: number
  content: { version: number | null } & AgentProjectContent
}

/** A list cursor: a project's `updatedAt` as the database wrote it, and its id (`<updatedAt>|<projectId>`). */
export interface ListCursor {
  updatedAt: string
  id?: string
}

/** The cursor of a project, as `nextBefore` writes it and `before` reads it back. */
const cursorOf = (at: { updatedAt: string; id: string }): string => `${at.updatedAt}|${at.id}`

/** A name as a filter compares it: compatibility forms undone, lower-cased. */
const folded = (text: string): string => text.normalize("NFKC").toLowerCase()

/**
 * One page of the caller's live projects, newest first, after `before`. With a
 * name filter, only names the agent is shown match (`shownText`): a name it is
 * not shown never matches, and the match is read on the text it is shown.
 */
export async function agentProjectList(userId: string, query: { limit: number; before?: ListCursor; nameContains?: string }): Promise<AgentProjectList> {
  try {
    const read = await listProjectsAfter(userId, { ...(query.before ? { after: query.before } : {}), limit: PROJECT_LIST_SCAN })
    const needle = query.nameContains === undefined ? null : folded(query.nameContains)
    const shown = read.rows.map((p) => ({ projectId: p.id, name: shownText(p.name), updatedAt: p.updated_at, revision: p.revision, sizeBytes: p.size_bytes, openInTab: p.open_in_tab }))
    const matching = needle === null ? shown : shown.filter((p) => p.name !== null && folded(p.name).includes(needle))
    const page = matching.slice(0, query.limit)
    const last = page.at(-1)
    // More may follow this page's last project, or (the read cut short) the last project read.
    const nextBefore = matching.length > query.limit && last ? cursorOf({ updatedAt: last.updatedAt, id: last.projectId }) : read.cut && read.lastRead ? cursorOf(read.lastRead) : null
    return { projects: page, nextBefore }
  } catch (err) {
    throw agentRefusalOf(err, null)
  }
}

export interface ReadContext {
  log: FastifyBaseLogger
  userId: string
  /** The routes' own gates: one read of stored bytes at a time per account. */
  gates: EditorProjectGates
  /** The instance's agent reads, shared fairly between accounts. */
  queue: AgentReadQueue
  /** How long a read waits for its account's turn, and then for a slot, before it is `busy`. */
  turnWaitMs: number
}

/**
 * The media summaries of contents read, by content hash: a read without the
 * file answers from here, reading nothing stored and running no job. A
 * summary depends on its content alone, and content never changes under its
 * hash, so one kept is never wrong; the oldest used goes past
 * `PROJECT_MEDIA_SUMMARIES_KEPT`.
 */
const summaries = new Map<string, AgentProjectContent>()

function keptSummary(hash: string): AgentProjectContent | undefined {
  const kept = summaries.get(hash)
  if (kept) {
    summaries.delete(hash)
    summaries.set(hash, kept)
  }
  return kept
}

function keepSummary(hash: string, content: AgentProjectContent): void {
  summaries.delete(hash)
  summaries.set(hash, mediaPartOf(content))
  while (summaries.size > PROJECT_MEDIA_SUMMARIES_KEPT) summaries.delete(summaries.keys().next().value!)
}

/** Test hook: forgets every kept summary. */
export function __forgetSummariesForTests(): void {
  summaries.clear()
}

/**
 * One project of the caller's: its versions, its media, and with `withFile`
 * its file, every address removed (`file_too_large` past the cap). With
 * `version`, the content is that version's, rebuilt and verified
 * (`version_not_found` when the project has none such).
 */
export async function agentProjectRead(ctx: ReadContext, projectId: string, opts: { version?: number; withFile: boolean }): Promise<AgentProject> {
  try {
    return await readOne(ctx, projectId, opts)
  } catch (err) {
    throw agentRefusalOf(err, projectId)
  }
}

async function readOne(ctx: ReadContext, projectId: string, opts: { version?: number; withFile: boolean }): Promise<AgentProject> {
  const row = await readProject(ctx.userId, projectId)
  if (!row) throw new EditorAgentRefusal("project_not_found", { projectId })
  const all = await listVersions(projectId)
  const versions = all.slice(0, PROJECT_VERSIONS_LISTED_MAX).map((v) => ({
    number: Number(v.number),
    label: shownText(v.label),
    author: shownText(v.author),
    createdAt: v.created_at,
    sizeBytes: Number(v.size_bytes),
  }))
  let content: AgentProject["content"]
  let shown = row
  if (opts.version !== undefined) {
    const record = await readVersionRecord(projectId, opts.version)
    if (!record) throw new EditorAgentRefusal("version_not_found", { projectId, version: opts.version })
    const kept = opts.withFile ? undefined : keptSummary(record.content_hash)
    if (kept) {
      content = { version: record.number, ...kept }
    } else {
      const store = requireStore(ctx.log)
      content = await withTurn(ctx, async () => {
        const { gz } = await readVersionContent({ userId: ctx.userId, projectId, store, log: ctx.log }, record)
        return { version: record.number, ...(await contentOf(gz, record.content_hash, opts.withFile)) }
      })
    }
  } else if (row.content_hash) {
    const kept = opts.withFile ? undefined : keptSummary(row.content_hash)
    if (kept) {
      content = { version: null, ...kept }
    } else {
      const store = requireStore(ctx.log)
      content = await withTurn(ctx, async () => {
        const saved = await currentFile(ctx.userId, projectId, row, store)
        // The answer's revision is the one whose file was read.
        shown = saved.row
        return { version: null, ...(await contentOf(saved.gz, saved.row.content_hash!, opts.withFile)) }
      })
    }
  } else {
    // Created, never saved: no media, no file.
    content = { version: null, media: [], ...(opts.withFile ? { file: null, removedAddresses: 0 } : {}) }
  }
  return {
    projectId: row.id,
    name: shownText(shown.name),
    revision: Number(shown.revision),
    updatedAt: shown.updated_at,
    openInTab: isHeld(row),
    versions,
    ...(all.length > PROJECT_VERSIONS_LISTED_MAX ? { versionsMore: all.length - PROJECT_VERSIONS_LISTED_MAX } : {}),
    content,
  }
}

/** Runs `work` in its account's turn and one of the instance's agent-read slots, waiting for each a moment (`busy` past that). */
async function withTurn<T>(ctx: ReadContext, work: () => Promise<T>): Promise<T> {
  const accountDone = await ctx.gates.awaitHeavyTurn(ctx.userId, ctx.turnWaitMs)
  try {
    const slotDone = await ctx.queue.take(ctx.userId, ctx.turnWaitMs)
    try {
      return await work()
    } finally {
      slotDone()
    }
  } finally {
    accountDone()
  }
}

/** What the agent is told of a stored file's content, walked on the heavy-work thread; its media summary kept by `hash`, and refused as a whole when the file is too large once its addresses are removed. */
async function contentOf(gz: Buffer, hash: string, withFile: boolean): Promise<AgentProjectContent> {
  const text = await agentReadContent(gz, hash, { withFile, fileMaxBytes: AGENT_FILE_MAX_BYTES })
  if (!text) throw refuse(500, "file_unreadable")
  const content = JSON.parse(text.toString("utf8")) as AgentProjectContent
  keepSummary(hash, content)
  if (content.fileTooLarge) throw new EditorAgentRefusal("file_too_large", { limit: content.fileTooLarge.limit })
  return content
}

/**
 * The project's saved file (its gzip) and the row naming it: the file the row
 * names, or, when a save replaced it since the row was read, the one the row
 * names now (read once more). Never another project's file.
 */
async function currentFile(userId: string, projectId: string, row: ProjectRow, store: EditorProjectsStore): Promise<{ gz: Buffer; row: ProjectRow }> {
  let current = row
  for (let attempt = 0; attempt < 2; attempt++) {
    if (current.content_hash && isProjectFileKey(userId, projectId, current.blob_key)) {
      const gz = await store.read(current.blob_key, PROJECT_TEXT_MAX_BYTES)
      if (gz) return { gz, row: current }
    }
    if (attempt > 0) break
    const again = await readProject(userId, projectId)
    if (!again) throw new EditorAgentRefusal("project_not_found", { projectId })
    if (again.blob_key === current.blob_key) break
    current = again
  }
  throw refuse(500, "file_missing")
}

/** The editor projects' own refusals, as an agent is told them (anything else is passed on as it is: a sanitized 500). */
const UNREADABLE: ReadonlySet<string> = new Set(["file_missing", "file_unreadable", "version_unreadable", "too_large", "invalid_gzip", "invalid_json"])

function agentRefusalOf(err: unknown, projectId: string | null): unknown {
  if (err instanceof EditorAgentRefusal) return err
  const refusal = projectRefusalOf(err)
  if (!refusal) return err
  if (refusal.code === "not_found") return new EditorAgentRefusal("project_not_found", projectId ? { projectId } : {})
  if (refusal.code === "not_available") return new EditorAgentRefusal("not_available")
  if (refusal.code === "busy") return new EditorAgentRefusal("busy", { retryAfterSeconds: 1 })
  if (UNREADABLE.has(refusal.code)) return new EditorAgentRefusal("project_unreadable", projectId ? { projectId } : {})
  return err
}

/** Whether the caller's own project (already read as theirs) has version `version` (a session opened on it); `not_available` for a database without the tables. */
export async function versionExists(projectId: string, version: number): Promise<boolean | "not_available"> {
  try {
    return (await readVersionRecord(projectId, version)) !== null
  } catch (err) {
    if (isMissingTableError(err as { code?: string })) return "not_available"
    throw err
  }
}
