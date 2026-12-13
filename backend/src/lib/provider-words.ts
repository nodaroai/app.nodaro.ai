import { providerDetailsHidden } from "./provider-details.js"
import { withoutProviderNames, withoutProviderNamesDeep } from "./provider-names.js"
import { nodeStateProviderMetaShown } from "./provider-meta-shown.js"
import { surfaceJobErrorDetailReaders } from "./surface-profile.js"
import { isAdminOnlyDetail } from "./admin-only-detail.js"
import { isPluginJobType } from "./private-plugins/services-registry.js"

/**
 * A failed job's PROVIDER WORDS — what the provider itself said about the
 * failure, kept redacted in `jobs.error_detail` (links cut to their host,
 * secrets removed) and copied onto a run's node state as `errorDetail` — as
 * each reader may see them. The one place that applies the deployment's
 * `jobs.errorDetail` setting (lib/surface-profile.ts):
 *
 *  - `"owner"` (absent, or no profile — today's behaviour): the job's owner
 *    and admins read them on every surface. Every function below returns what
 *    it was given, the same object.
 *  - `"admin"`: an admin reader still does; every other reader sees the job as
 *    one the provider said nothing about — the same keys, the same null or
 *    absent value a failure with no provider text carries — so no client or
 *    SDK type changes.
 *
 * Whatever the setting, the words go only to a reader who may read them: a
 * job's to its owner — and a run's job (`workflow_execution_id` set) only when
 * its owner can also open the run's workflow — a run's node states to a reader
 * who can open the run's workflow (the words can quote its creator's prompt —
 * so a person running someone else's share link or published app never
 * receives them), and a share page's saved node data to the workflow's
 * creator. Admins read them on every read that treats them as admins.
 *
 * Whatever the setting, the words of a job a PRIVATE PLUGIN's handler ran are
 * kept for admins (decided 2026-12-13, `providerWordsKeptForAdmins`): they are
 * the plugin's own detail, written for operators. Each decision is therefore
 * asked about the words themselves (`ProviderWords`), never about a reader
 * alone.
 *
 * "Admin" is the reader as each surface already decides it: a public job or
 * run read takes its route's own test (`req.userRole` is admin or super_admin,
 * the `ADMIN_ROLES` the admin-only reads check); an MCP session, a webhook
 * delivery and a published app's runner are never an admin reader. Whether the
 * reader may read the words (`canRead`) is the caller's to establish — the
 * job's `user_id`, or the access lookups in lib/provider-words-readers.ts —
 * and every shape asks the one decision with it.
 *
 * Every non-admin serving of the words goes through `providerWordsShownTo`, by
 * one of the shapes below or through `maskTrendRunError` (lib/public-job-data.ts),
 * which every job read already applies. `provider-words-totality.test.ts`
 * fails a new place that serves them outside it.
 *
 * Where the deployment hides its provider details (lib/provider-details.ts),
 * the same shapes also replace the provider's NAMES in the failure text the
 * platform wrote beside the words — a job's sentence and hint, a node state's
 * error, a saved node's error (lib/provider-names.ts) — for every reader, and
 * a node state's output and inputs lose the keys that name the provider
 * (lib/provider-meta-shown.ts). Off, they change nothing of it.
 */

/** Who reads: an admin reader, and whether the words are theirs to read. */
export interface ProviderWordsReader {
  readonly isAdmin: boolean
  /** The job is the reader's, or the reader can open the run's workflow, or created the shared one. */
  readonly canRead: boolean
}

/**
 * The words a decision is asked about: the text, and the type of the job they
 * are about when the read carries it (a job row's `job_type`).
 */
export interface ProviderWords {
  /** The words themselves: `jobs.error_detail`, or a node state's / a saved node's `errorDetail`. */
  readonly text: unknown
  /** The job's type, when the read carries it (a job row's `job_type`); absent on a node state or a saved node. */
  readonly jobType?: unknown
}

/**
 * Whether these words are kept for the deployment's admins, whatever it lets a
 * job's owner read (decided 2026-12-13): the words of a job whose handler a
 * private plugin contributed (lib/private-plugins/load.ts) are the plugin's own
 * detail, written for operators — the engine's internal steps, the models
 * underneath. Its owner reads the failure's sentence and hint; admins read
 * the detail.
 *
 *  - The words carry the mark (lib/admin-only-detail.ts): written where a
 *    plugin's text enters the column (the worker, for a job a plugin's handler
 *    ran; the plugin toolkit's failure writers). The mark travels with every
 *    copy (a run's node state, a saved node, a webhook body), so a copy is
 *    judged exactly as the job is, in any process.
 *  - Or, served from a job row read with its `job_type`, the job is of a type
 *    the loaded plugins handle (`isPluginJobType`): what covers a row written
 *    before the mark, in a process that loaded the plugins (the API server).
 *
 * Asked `"kept"` (a copy the platform keeps, `jobRowFailureTextReachesNonAdmin`),
 * the mark alone answers: a copy must come out the same in every process, and
 * only some load the plugins.
 */
export function providerWordsKeptForAdmins(words: ProviderWords, judging: "served" | "kept" = "served"): boolean {
  if (isAdminOnlyDetail(words.text)) return true
  return judging === "served" && typeof words.jobType === "string" && isPluginJobType(words.jobType)
}

/**
 * The deployment's half of the decision: whether a reader who is not an admin,
 * and may read a job's words, is shown words that are not kept for admins.
 * Reads the setting (the one place that does). For a question that is asked
 * before any words are at hand — whether a reader's relation to a run is worth
 * looking up for the states a live run may still write — never to serve:
 * serving asks {@link providerWordsShownTo} with the words.
 */
export function providerWordsReachOwners(judging: "served" | "kept" = "served"): boolean {
  if (judging === "served" && providerDetailsHidden()) return false
  return surfaceJobErrorDetailReaders() === "owner"
}

/**
 * THE decision: does this reader see these provider words? An admin does; any
 * other reader only when the words are theirs to read, are not kept for admins
 * (`providerWordsKeptForAdmins`: a private plugin's), and the deployment lets
 * owners read them (`providerWordsReachOwners`). Reads the setting only for
 * such a reader.
 *
 * Where the deployment hides its provider details (`HIDE_PROVIDER_DETAILS`,
 * lib/provider-details.ts) nobody does, admins included: the words are the
 * provider's own and can name it. Every shape below then withholds them, the
 * way it does for a reader the setting above leaves out.
 *
 * Asked `"kept"`, it answers for a COPY the platform keeps rather than for a
 * reader (`jobRowFailureTextReachesNonAdmin`, which a stored copy is decided
 * by, lib/provider-words-readers.ts): what is kept must not change with what
 * the deployment shows, so the hiding is left out there. Every serving of the
 * copy withholds the words again where it applies.
 */
export function providerWordsShownTo(reader: ProviderWordsReader, words: ProviderWords, judging: "served" | "kept" = "served"): boolean {
  if (judging === "served" && providerDetailsHidden()) return false
  if (reader.isAdmin) return true
  return reader.canRead && !providerWordsKeptForAdmins(words, judging) && providerWordsReachOwners(judging)
}

/**
 * The decision for a reader of their own jobs: every job read that pins its
 * rows to the reader (or reads any job only as an admin).
 */
export function providerWordsShown(isAdmin: boolean, words: ProviderWords): boolean {
  return providerWordsShownTo({ isAdmin, canRead: true }, words)
}

/** A job row's words: its `error_detail`, about its `job_type` when the read carries it. */
function jobRowWords(rec: Record<string, unknown>): ProviderWords {
  return { text: rec.error_detail, jobType: rec.job_type }
}

/**
 * A job row as `isAdmin`'s reader may read it, when the read returns only the
 * reader's own jobs (or reads another's only as an admin): `error_detail` null
 * when the words are withheld, every other key as it came. A row without words
 * (or without the column) is returned as it came, the same object, before the
 * setting is read. Never mutates.
 */
export function jobRowProviderWords<T extends object>(row: T, isAdmin: boolean): T {
  const rec = row as unknown as Record<string, unknown>
  if (rec.error_detail == null || providerWordsShown(isAdmin, jobRowWords(rec))) return row
  return { ...rec, error_detail: null } as unknown as T
}

/**
 * A job row from a read that can return another user's job (a public
 * listing, a public asset): its words only when the row is the reader's own —
 * judged by the row's `user_id`, so a row read without that column never
 * carries them — or the reader is an admin. Same shape as `jobRowProviderWords`.
 */
export function jobRowProviderWordsFor<T extends object>(row: T, reader: { readonly isAdmin: boolean; readonly userId: string }): T {
  const rec = row as unknown as Record<string, unknown>
  if (rec.error_detail == null) return row
  if (providerWordsShownTo({ isAdmin: reader.isAdmin, canRead: rec.user_id === reader.userId }, jobRowWords(rec))) return row
  return { ...rec, error_detail: null } as unknown as T
}

/**
 * A job row as this reader may read it: `error_detail` null when the words are
 * withheld from them, every other key as it came. The same object when the
 * row carries no words or the reader sees them. Never mutates.
 */
export function jobRowProviderWordsTo<T extends object>(row: T, reader: ProviderWordsReader): T {
  const rec = row as unknown as Record<string, unknown>
  if (rec.error_detail == null || providerWordsShownTo(reader, jobRowWords(rec))) return row
  return { ...rec, error_detail: null } as unknown as T
}

/**
 * The failure sentence a reader who is not an admin reads for a job whose
 * request went to a supplier with texts the content check answered
 * (lib/content-check-replaced.ts): the supplier's own failure text, in either
 * column, may quote them.
 */
export const ANSWERED_REQUEST_FAILURE_MESSAGE = "The provider could not complete this request."

/** A failed job's sentence, or one on a row read without its status: a cancelled or stopped job's is the platform's own. */
function failureSentenceOf(rec: Record<string, unknown>): boolean {
  return rec.error_message != null && (!("status" in rec) || rec.status === "failed")
}

/**
 * Whether this job row carries failure text that would reach a reader who is
 * not an admin — a failed job's sentence, or its words where the deployment
 * lets such a reader read them: so whether a fact that withholds it from such
 * a reader (`provider-words-readers.ts`) is worth looking up. False for an
 * admin.
 *
 * The words are judged as they are KEPT, whatever the deployment shows: a
 * stored copy is decided by this answer (`STORED_COPY`), on the side that runs
 * work, and must come out the same whether or not the deployment hides its
 * provider details. For a reader that costs at most one more look-up while
 * they are hidden, and the words reach nobody then anyway. Words kept for
 * admins by their mark (a private plugin's, `providerWordsKeptForAdmins`)
 * reach no such reader, in a copy or out of one.
 */
export function jobRowFailureTextReachesNonAdmin(row: object, isAdmin: boolean): boolean {
  if (isAdmin) return false
  const rec = row as Record<string, unknown>
  return failureSentenceOf(rec) || (rec.error_detail != null && providerWordsShownTo({ isAdmin: false, canRead: true }, jobRowWords(rec), "kept"))
}

/** The row as a reader who is not an admin reads it when its failure text is withheld: no words, and {@link ANSWERED_REQUEST_FAILURE_MESSAGE} for a failed job's sentence. */
export function jobRowFailureTextWithheld<T extends object>(row: T): T {
  const rec = row as unknown as Record<string, unknown>
  const sentence = failureSentenceOf(rec)
  if (rec.error_detail == null && !sentence) return row
  return {
    ...rec,
    ...(rec.error_detail != null ? { error_detail: null } : {}),
    ...(sentence ? { error_message: ANSWERED_REQUEST_FAILURE_MESSAGE } : {}),
  } as unknown as T
}

/**
 * Whether serving this job row depends on its reader's relation to the RUN it
 * belongs to: true only when the row carries words, belongs to a run (its
 * `workflow_execution_id`), the reader is not an admin, and the deployment
 * lets a reader who may read them do so (words kept for admins never are).
 * When false, no lookup is needed — the answer is the same either way (a job
 * with no run is its owner's).
 */
export function jobRowNeedsRunRelation(row: object, isAdmin: boolean): boolean {
  const rec = row as Record<string, unknown>
  return !isAdmin && rec.error_detail != null && runIdOf(rec) !== null && providerWordsShown(false, jobRowWords(rec))
}

/** The run a job row belongs to (its `workflow_execution_id`), or null for a job with no run. */
export function runIdOf(row: object): string | null {
  const id = (row as Record<string, unknown>).workflow_execution_id
  return typeof id === "string" && id !== "" ? id : null
}

/**
 * A run's node states (`workflow_executions.node_states`, or an execution
 * event's `nodeStates`) as this reader may read them: each state's
 * `errorDetail` dropped when the words are withheld — the orchestrator writes
 * the key only for a failure that had words, so a state without it is exactly
 * a failure the provider said nothing about. Asked state by state: a state
 * whose words are kept for admins (a private plugin's) loses them for a reader
 * who is not one. The states as they came (the same object) when the reader
 * sees every state's words.
 */
export function runStatesProviderWords<T>(states: T, reader: ProviderWordsReader): T {
  return nodeStatesWithWordsDropped(states, (words) => !providerWordsShownTo(reader, words))
}

/**
 * Whether serving these states to a reader depends on who the reader is —
 * true only when a state carries words a reader who is not an admin could be
 * shown (not kept for admins, and the deployment lets such a reader read
 * them), and the reader is not an admin. When false, no lookup of the reader's
 * relation to the run is needed: the answer is the same either way.
 */
export function runStatesNeedReaderRelation(states: unknown, isAdmin: boolean): boolean {
  return !isAdmin && isRecord(states) && Object.values(states).some((state) => isRecord(state) && "errorDetail" in state && providerWordsShown(false, nodeStateWords(state)))
}

/** Does any state in this map carry a failure's provider words? */
export function nodeStatesCarryProviderWords(states: unknown): boolean {
  return isRecord(states) && Object.values(states).some((state) => isRecord(state) && "errorDetail" in state)
}

/** A run's node state's words (its `errorDetail`), or a saved node's (its data's): about no job type, so judged by their mark alone. */
function nodeStateWords(state: Record<string, unknown>): ProviderWords {
  return { text: state.errorDetail }
}

/**
 * A workflow's saved nodes (`workflows.nodes`, as a share page serves them) as
 * this reader may read them: each node's `data.errorDetail` — the words its
 * creator's editor saved with a failed result — dropped when the words are
 * withheld (node by node: words kept for admins are withheld from a reader who
 * is not one). The nodes as they came (the same array) when the reader sees
 * them, or when no node carries them.
 *
 * Where the deployment hides its provider details, every node's saved failure
 * text also loses the provider's names (`savedNodesWithoutProviderNames`),
 * words or none.
 */
export function savedNodesProviderWords<T>(nodes: T, reader: ProviderWordsReader): T {
  return savedNodesWithWordsDropped(nodes, (words) => !providerWordsShownTo(reader, words))
}

/** The reader of a deployment that hides its provider details: nobody may read a failure's provider words there. */
const NO_PROVIDER_WORDS_READER: ProviderWordsReader = Object.freeze({ isAdmin: false, canRead: false })

/**
 * A workflow's saved nodes as a READ OF THE WORKFLOW serves them (its editor's
 * load, its export, the MCP workflow tools): every reader of one can open the
 * workflow, and the words a node saved are those its editor was shown, so
 * they stay — except words kept for admins (`providerWordsKeptForAdmins`: a
 * private plugin's, by their mark). An admin's editor is shown those and saves
 * them, into a workflow that a workspace's members open or that is copied for
 * someone else; a read of a workflow never treats its reader as an admin, so
 * they are left out for every reader (an admin reads them on the job and the
 * run). Where the deployment hides its provider details, no node's words stay
 * and its failure text loses the provider's names (`savedNodesProviderWords`
 * with a reader who may read none). The nodes as they came (the same array)
 * whenever nothing is left out.
 */
export function workflowSavedNodesProviderWords<T>(nodes: T): T {
  if (providerDetailsHidden()) return savedNodesProviderWords(nodes, NO_PROVIDER_WORDS_READER)
  return savedNodesWithWordsDropped(nodes, (words) => providerWordsKeptForAdmins(words))
}

/** Saved nodes with each node's `data.errorDetail` dropped where `drops` says so; the same array when none is, provider names aside. */
function savedNodesWithWordsDropped<T>(nodes: T, drops: (words: ProviderWords) => boolean): T {
  if (!Array.isArray(nodes)) return nodes
  const named = savedNodesWithoutProviderNames(nodes)
  const dropsFrom = (node: unknown): node is Record<string, unknown> & { data: Record<string, unknown> } =>
    isRecord(node) && isRecord(node.data) && "errorDetail" in node.data && drops(nodeStateWords(node.data))
  if (!named.some(dropsFrom)) return named as unknown as T
  return named.map((node: unknown) => {
    if (!dropsFrom(node)) return node
    const { errorDetail: _words, ...data } = node.data
    return { ...node, data }
  }) as unknown as T
}

/**
 * Every state's `errorDetail` dropped, whatever the setting: the view of a
 * reader who never receives the words (a published app's runner — the words
 * can quote the creator's prompt, `appRunViewStates`). Every other field of
 * every state stays as it was; states with nothing to drop are returned as
 * they came (the same object), and a value that is not a states map is
 * returned as it is (null stays null).
 *
 * Where the deployment hides its provider details, each state's failure text
 * also loses the provider's names, and its output and inputs every key that
 * names the provider (`nodeStatesWithoutProviderNames`): every reader of a run
 * is served through here then, since nobody sees the words.
 */
export function withoutNodeStateProviderWords<T>(states: T): T {
  return nodeStatesWithWordsDropped(states, () => true)
}

/** Run states with each state's `errorDetail` dropped where `drops` says so, then their provider names (where hidden); the same map when nothing changes. */
function nodeStatesWithWordsDropped<T>(states: T, drops: (words: ProviderWords) => boolean): T {
  if (!isRecord(states)) return states
  const dropping = Object.entries(states).filter(([, state]) => isRecord(state) && "errorDetail" in state && drops(nodeStateWords(state)))
  if (dropping.length === 0) return nodeStatesWithoutProviderNames(states) as T
  const out: Record<string, unknown> = { ...states }
  for (const [nodeId, state] of dropping) {
    const { errorDetail: _words, ...rest } = state as Record<string, unknown>
    out[nodeId] = rest
  }
  return nodeStatesWithoutProviderNames(out) as T
}

// ── provider names in the failure text the platform wrote ──────────────────

/**
 * The fields of a record that hold text the PLATFORM wrote about a failure,
 * each with how it is read: a sentence (`"sentence"`), or a structured verdict
 * whose strings are read one by one (`"structured"`). Never a user's own
 * content.
 */
type FailureTextFields = Readonly<Record<string, "sentence" | "structured">>

/** A job row's: its sentence, the provider's words, the reconcile's last note, and its failure hint. */
const JOB_ROW_FAILURE_TEXT: FailureTextFields = {
  error_message: "sentence",
  error_detail: "sentence",
  reconcile_last_error: "sentence",
  error_hint: "structured",
}

/** A run's node state's: its error and its failure hint (the provider's words are dropped before, whole). */
const NODE_STATE_FAILURE_TEXT: FailureTextFields = { error: "sentence", errorHint: "structured" }

/** A saved node's data: the failure a result, an upload or a download ended in, and its failure hint. */
const SAVED_NODE_FAILURE_TEXT: FailureTextFields = {
  errorMessage: "sentence",
  uploadError: "sentence",
  downloadError: "sentence",
  audioDownloadError: "sentence",
  errorHint: "structured",
}

/** One field's text as this deployment shows it: a sentence's names replaced, or every string of a verdict's. */
function fieldWithoutProviderNames(value: unknown, read: "sentence" | "structured"): unknown {
  if (read === "structured") return withoutProviderNamesDeep(value)
  return typeof value === "string" ? withoutProviderNames(value) : value
}

/**
 * `value` with provider names replaced in `fields` where the deployment hides
 * its provider details (lib/provider-names.ts). The value as it came (the same
 * object) otherwise, when it is not a record, or when no name is in them;
 * every key is kept in its place, and nothing is mutated.
 */
function failureTextWithoutProviderNames(value: unknown, fields: FailureTextFields): unknown {
  if (!isRecord(value) || !providerDetailsHidden()) return value
  const changed = Object.entries(fields).flatMap(([key, read]) => {
    if (!(key in value)) return []
    const shown = fieldWithoutProviderNames(value[key], read)
    return shown === value[key] ? [] : [[key, shown] as const]
  })
  return changed.length === 0 ? value : { ...value, ...Object.fromEntries(changed) }
}

/**
 * A job row's failure text as this deployment shows it, to every reader alike:
 * provider names replaced in its sentence (`error_message`), the provider's
 * words, the reconcile's last note and its failure hint where the deployment
 * hides its provider details (lib/provider-details.ts). The row as it came
 * (the same object) otherwise, or when no name is in them; every key kept,
 * never mutates. `maskTrendRunError` (lib/public-job-data.ts), which every job
 * read applies, ends with it; a read that serves a job row without that funnel
 * (an admin route) passes its rows here.
 */
export function jobRowWithoutProviderNames<T extends object>(row: T): T {
  return failureTextWithoutProviderNames(row, JOB_ROW_FAILURE_TEXT) as T
}

/**
 * Each run state's failure text without provider names, and its output and
 * inputs as a served job output reads (lib/provider-meta-shown.ts: the task as
 * `providerTaskId` alone, no `kieTaskId` or `fallbackUsed`), where the
 * deployment hides them; the same map otherwise or when none changes.
 */
function nodeStatesWithoutProviderNames(states: Record<string, unknown>): Record<string, unknown> {
  if (!providerDetailsHidden()) return states
  const entries = Object.entries(states)
  const shown = entries.map(([nodeId, state]) => [nodeId, nodeStateProviderMetaShown(failureTextWithoutProviderNames(state, NODE_STATE_FAILURE_TEXT))] as const)
  return shown.some(([, state], i) => state !== entries[i]![1]) ? Object.fromEntries(shown) : states
}

/** Each saved node's failure text (in its `data`) without provider names, where the deployment hides them; the same array otherwise or when none changes. */
function savedNodesWithoutProviderNames(nodes: readonly unknown[]): readonly unknown[] {
  if (!providerDetailsHidden()) return nodes
  const shown = nodes.map((node) => {
    if (!isRecord(node)) return node
    const data = failureTextWithoutProviderNames(node.data, SAVED_NODE_FAILURE_TEXT)
    return data === node.data ? node : { ...node, data }
  })
  return shown.some((node, i) => node !== nodes[i]) ? shown : nodes
}

/**
 * A webhook event body already recorded (`webhook_deliveries.payload`) — what a
 * retry sends again and what the endpoint's delivery log shows — as a delivery
 * reader (never an admin one) may read it: its job's `error_detail` null when
 * the words are withheld. A body recorded while the words were shown would
 * otherwise carry them after the deployment withheld them, or after its job
 * was found to belong to a run of a workflow its owner cannot open
 * (`canRead` false, from lib/provider-words-readers.ts; true for a job with no
 * run, whose words are its owner's). The same text, byte for byte, whenever
 * there is nothing to withhold (the words shown, no job, no words, or a body
 * that is not an event).
 *
 * Where the deployment hides its provider details, every recorded job event
 * is read, words or none: its job's failure text loses the provider's names
 * (`jobRowWithoutProviderNames`), as a fresh body's does through
 * `sanitizeJobForPublic`. Still the same text when no name is in it.
 */
export function webhookBodyProviderWords(body: string, canRead = true): string {
  // Judged by its job, as a fresh body is: a body that carries words is read to
  // ask about them (words kept for admins are withheld from every delivery).
  const event = providerDetailsHidden() ? jobEventOf(body) : jobEventCarryingWords(body)
  if (!event) return body
  const job = jobRowWithoutProviderNames(jobRowProviderWordsTo(event.data.job, { isAdmin: false, canRead }))
  if (job === event.data.job) return body
  return JSON.stringify({ ...event, data: { ...event.data, job } })
}

/**
 * Whether serving a recorded webhook body depends on whether its job belongs
 * to a run its owner cannot open: true only when the body's job carries words
 * an owner could be shown (not kept for admins, and the deployment lets an
 * owner read them). When false, no lookup is needed.
 */
export function webhookBodyNeedsRunRelation(body: unknown): boolean {
  if (typeof body !== "string" || !providerWordsReachOwners()) return false
  const event = jobEventCarryingWords(body)
  return event !== null && providerWordsShown(false, jobRowWords(event.data.job))
}

/** A recorded job event, parsed. */
type RecordedJobEvent = { data: { job: Record<string, unknown> } & Record<string, unknown> } & Record<string, unknown>

/** A recorded job event whose job carries provider words, parsed; null for any other body. */
function jobEventCarryingWords(body: string): RecordedJobEvent | null {
  const event = jobEventOf(body)
  return event !== null && event.data.job.error_detail != null ? event : null
}

/** A recorded job event, parsed, words or none; null for any other body (a ping, text that is not JSON). */
function jobEventOf(body: string): RecordedJobEvent | null {
  let event: unknown
  try {
    event = JSON.parse(body)
  } catch {
    return null
  }
  if (!isRecord(event) || !isRecord(event.data) || !isRecord(event.data.job)) return null
  return event as RecordedJobEvent
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
