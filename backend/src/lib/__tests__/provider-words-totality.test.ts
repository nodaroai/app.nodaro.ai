// @test-watches backend/src/**/*.ts
/**
 * A FAILED JOB'S PROVIDER WORDS — TOTALITY (`jobs.errorDetail` on the surface
 * profile, `lib/provider-words.ts`). A deployment that keeps the provider's own
 * words about a failure for its admins must not hand them to anyone else from a
 * place nobody remembered: every serving of them goes through the one funnel,
 * and a new place that serves them outside it fails this build.
 *
 * The words live in two places: `jobs.error_detail`, and a run's node states
 * (`workflow_executions.node_states`, and the live `executionEvents`), where the
 * orchestrator copies them as `errorDetail`. So the nets, all textual:
 *
 *  1. the setting has ONE reader (`surfaceJobErrorDetailReaders`, in
 *     surface-profile.ts) and ONE caller (`providerWordsReachOwners`, which the
 *     decision `providerWordsShownTo` in provider-words.ts asks), and every
 *     shape the funnel exports asks that decision;
 *  2. the job-row wrappers every job read already applies delegate to the
 *     funnel (`maskTrendRunError` → `jobRowProviderWords`; `sanitizeJobForPublic`,
 *     `maskTrendRunErrors` → `maskTrendRunError`; `appRunViewStates` →
 *     `withoutNodeStateProviderWords`);
 *  3. WORDS: every shipped file whose code names `error_detail` / `errorDetail`
 *     is classified — it serves them through the funnel (verified), serves them
 *     to admins only (verified), writes them, carries them onto a node state,
 *     or reads them for something no user reads — and so is every file whose
 *     code names `PUBLIC_JOB_KEYS`, the key list that carries the column;
 *  4. NODE STATES: every file whose code names `node_states` or listens to
 *     `executionEvents` is classified — it serves the states through the
 *     funnel (verified), serves only fields it names and never the words
 *     (verified: it never names `errorDetail`), or reads them server-side;
 *  5. WHOLE ROWS: no read of a whole `jobs` row (`select("*")`), and a whole
 *     `workflow_executions` row is read only where the states are served
 *     through the funnel;
 *  6. a webhook body recorded before the setting (a retry, the delivery log)
 *     passes the funnel too;
 *  7. WHOSE WORDS (decided 2026-11-11): a job's words are its owner's, a run's
 *     are a reader's who can open the run's workflow, a share page's saved
 *     ones are its creator's. So a `jobs` read naming `error_detail` whose own
 *     chain does not pin `.eq("user_id", …)` — one that can return someone
 *     else's job — is counted per file and classified, and one that serves
 *     other users' jobs must judge each row by its owner
 *     (`jobRowProviderWordsFor`); a file that serves a run's states with the
 *     words must establish the reader's relation to the run (a lookup in
 *     lib/provider-words-readers.ts), never pass `canRead: true` by hand; and
 *     the share page's saved nodes and the share link's run status are pinned;
 *  8. A RUN'S JOBS (decided 2026-11-11): a job that belongs to a run
 *     (`workflow_execution_id` set) is judged by the run's workflow, like the
 *     run itself — its owner (whoever started the run) reads its words only
 *     when they can open that workflow. So every `jobs` read naming
 *     `error_detail` also reads `workflow_execution_id` in a file that passes
 *     its rows through `runJobsProviderWords` (lib/provider-words-readers.ts),
 *     or is counted and classified (the jobs of one run, judged by that run's
 *     workflow; other users' jobs only; an admin route). The webhook body's
 *     reads are pinned by text;
 *  9. A FAILED JOB'S SENTENCE (decided 2026-12-09): a job whose request went to
 *     a supplier with texts the content check answered keeps its failure text,
 *     its sentence (`error_message`) as well as its words, for admins. So every
 *     `jobs` read whose column list names `error_message` is counted per file
 *     and classified: it passes its rows through the one read point
 *     (`jobsFailureTextFor` / `jobFailureTextFor` in
 *     lib/provider-words-readers.ts, which `runJobsProviderWords` applies; a
 *     run's copy asks `runCopyWithheld`) (verified), it is an admin route
 *     (verified), or it is one of the reasoned exceptions that never reach a
 *     reader with the stored sentence. A column list naming the sentence that
 *     is spelled in one file and selected in another is held the same way: every
 *     file that spells one is classified, and every shared one names its users;
 * 10. A PRIVATE PLUGIN'S WORDS (decided 2026-12-13): the technical detail of a
 *     job a private plugin ran is its own, written for operators, and kept for
 *     admins. So the decision asks, for every reader who is not an admin,
 *     whether the words are kept for admins — by their mark
 *     (lib/admin-only-detail.ts), or on a job row by a type the loaded plugins
 *     handle — and a stored copy is judged by the mark alone; the two places
 *     that write a plugin's detail (the video worker, for a job a plugin's
 *     handler ran, and the plugin toolkit's failure writers) mark it, and no
 *     other file spells the mark; and a read of a workflow serves its saved
 *     nodes through the one shape that leaves marked words out.
 * 11. A PRIVATE ENGINE'S WORDS IN A BUILT-IN STEP'S JOB (decided 2026-12-14):
 *     a plugin's engine functions are called by built-in steps in jobs of
 *     built-in types, which rule 10's job-type test never sees. So the loader
 *     hands every engine out through `markingEngineFailures`
 *     (lib/plugin-engine-failure.ts), from its result and from the registry
 *     alike, and nothing else publishes an engine; `providerDetailOf` marks
 *     the detail of a failure thrown out of one as kept for admins; and
 *     `userFacingMessage` reads an engine error's raw message as a plain
 *     sentence.
 *
 * What the nets cannot see, stated: a column list built in one file and
 * selected in another (the file that spells the column is the one classified,
 * and its reason names its readers), and a value copied out of a served row
 * into a new key by hand (the reviewer's job, as anywhere).
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import ts from "typescript"
import { SCAN_TIMEOUT_MS, SRC, eachSourceFile, lineOf, relPath, sourceFiles, walk } from "./source-scan.js"

const withoutComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")

interface SourceFile { readonly rel: string; readonly code: string }

let files: readonly SourceFile[] | undefined
/** Every shipped backend file, comments stripped — read once per run. */
function shipped(): readonly SourceFile[] {
  return (files ??= sourceFiles().map((file) => ({ rel: relPath(file), code: withoutComments(readFileSync(file, "utf8")) })))
}
const codeOf = (rel: string): string => {
  const found = shipped().find((f) => f.rel === rel)
  expect(found, `${rel} is not a shipped file under ${SRC}`).toBeDefined()
  return found!.code
}

/** The words, by either spelling (the column, the node-state / envelope key). */
const NAMES_THE_WORDS = /\berror_detail\b|\berrorDetail\b/
const NAMES_THE_KEY_LIST = /\bPUBLIC_JOB_KEYS\b/
const NAMES_NODE_STATES = /\bnode_states\b/
const LISTENS_TO_RUN_EVENTS = /\bexecutionEvents\.(?:on|once|addListener|prependListener)\(/
/** A call of the funnel, or of a wrapper that is held (below) to delegate to it. */
const THROUGH_THE_FUNNEL = /\b(?:providerWordsShown(?:To)?|jobRowProviderWords(?:For)?|runStatesProviderWords|withoutNodeStateProviderWords|savedNodesProviderWords|webhookBodyProviderWords|maskTrendRunErrors?|sanitizeJobForPublic|appRunViewStates)\s*\(/
/** A call that serves a run's states (or what they say) as a reader may read them. */
const RUN_STATES_SHAPE = /\b(?:runStatesProviderWords|providerWordsShownTo|withoutNodeStateProviderWords|appRunViewStates)\s*\(/
/** A shape that shows the words only when told the reader may read them — it needs the relation looked up. */
const NEEDS_A_RELATION = /\b(?:runStatesProviderWords|providerWordsShownTo)\s*\(/
/** The lookups of a reader's relation to a run (lib/provider-words-readers.ts). */
const LOOKS_UP_THE_RELATION = /\b(?:runStatesReader|runWordsReadable|readerCanOpenWorkflow|workflowsReaderCanOpen|readerCreatedWorkflow)\s*\(/
const ADMIN_ONLY = /\brequireAdmin\b/

type WordsKind = "funnel" | "setting" | "serves" | "admin" | "writes" | "carries" | "internal"
interface Lane<K> { readonly kind: K; readonly why: string }
const lane = <K>(kind: K, why: string): Lane<K> => ({ kind, why })

/**
 * Every file whose code names a failed job's provider words (or the key list
 * that carries them), and what it does with them.
 */
const WORDS: Readonly<Record<string, Lane<WordsKind>>> = {
  "lib/provider-words.ts": lane("funnel", "the funnel: the one decision and the shapes each surface serves the words in"),  "lib/surface-profile.ts": lane("setting", "parses `jobs.errorDetail` and its one reader, surfaceJobErrorDetailReaders"),
  "lib/public-job-data.ts": lane("serves", "maskTrendRunError, which every job read applies, hands each row to jobRowProviderWords first"),
  "routes/jobs.ts": lane("serves", "the job reads (list, by id, both status polls, batch-status) through runJobsProviderWords, then maskTrendRunError(s) / sanitizeJobForPublic; PUBLIC_JOB_KEYS names the column"),
  "lib/webhooks/event.ts": lane("serves", "a job event's body is runJobsProviderWords' row, then sanitizeJobForPublic's non-admin row over PUBLIC_JOB_KEYS; a kept body passes webhookBodyProviderWords with its run's relation"),
  "lib/mcp/tools/_job-view.ts": lane("serves", "the MCP job envelope maps errorDetail through jobRowProviderWords as a non-admin reader, over rows its callers (get_job, wait_for_job) already judged by their run"),
  "lib/mcp/tools/jobs.ts": lane("serves", "list_jobs / get_job / wait_for_job select the column and pass every row through runJobsProviderWords and maskTrendRunError(s); the public scope also judges each row by its owner (jobRowProviderWordsFor)"),
  "lib/mcp/tools/gallery.ts": lane("serves", "get_asset selects the column and passes the row through maskTrendRunError, jobRowProviderWordsFor (it can read another user's public job) and runJobsProviderWords"),
  "lib/workflow-view/project.ts": lane("serves", "a workflow view link's canvas, card and copy: the saved nodes pass savedNodesProviderWords as a reader who may not read the words, and the scrub then drops every errorDetail key it finds at any depth"),
  "lib/mcp/tools/diagnose.ts": lane("serves", "diagnose_run's providerReason (the job's words, else the node state's) goes through maskTrendRunError; on a run through providerWordsShownTo with the reader's relation to the run's workflow, on a job through runJobsProviderWords"),
  "ee/routes/admin-jobs.ts": lane("admin", "the admin one-job and child-jobs reads, behind requireAdmin: admins keep the words"),
  "ee/routes/admin-app-reports.ts": lane("admin", "the app reports list, behind requireAdmin: a job-failure report's payload carries the failed job's words (errorDetail), served to admins, and dropped from what it serves where provider details are hidden"),
  "lib/job-failure.ts": lane("writes", "markJobFailed writes the column a failure's caller hands it"),
  "lib/reconcile/alternate-route.ts": lane("writes", "writes the upstream failure a reconcile finds on an alternate route's job, through providerDetailOf"),
  "lib/reconcile/bump-attempts.ts": lane("writes", "writes the redacted reason an exhausted reconcile gives up on"),
  "lib/reconcile/elevenlabs.ts": lane("writes", "writes the provider's failure a reconcile finds"),
  "lib/reconcile/fal.ts": lane("writes", "writes the provider's failure a reconcile finds"),
  "lib/reconcile/house-model.ts": lane("writes", "writes a house model's neutral failure detail a reconcile finds (never the upstream's words)"),
  "lib/reconcile/image-route.ts": lane("writes", "writes an image route's neutral failure detail a reconcile finds (never the route's words)"),
  "lib/reconcile/kie.ts": lane("writes", "writes the provider's failure a reconcile finds"),
  "lib/reconcile/nodaro-cloud.ts": lane("writes", "writes the relayed job's failure a reconcile finds"),
  "lib/reconcile/replicate.ts": lane("writes", "writes the provider's failure a reconcile finds"),
  "lib/private-plugins/toolkit.ts": lane("writes", "a plugin's failJob writes its redacted detail; the plugin's job reads do not select the column"),
  "ee/billing/video-route-platform.ts": lane("writes", "a refused platform-priced video run is failed with the platform sentence and no detail (error_detail: null)"),
  "ee/billing/image-route-admission.ts": lane("writes", "a refused platform-priced image run is failed with the platform sentence and no detail (error_detail: null)"),
  "routes/character-training.ts": lane("writes", "a training job that fails at the provider writes the redacted detail; its answers carry the platform sentence only"),
  "workers/video-worker.ts": lane("writes", "the worker writes a failed job's redacted provider detail"),
  "services/workflow-engine/node-executor.ts": lane("carries", "reads a failed child job's words onto the thrown error, for the orchestrator to copy onto the node state"),
  "services/workflow-engine/sub-workflow-handler.ts": lane("carries", "carries an inner node's words onto the sub-workflow node's rewrapped error"),
  "workers/orchestrator-worker.ts": lane("carries", "copies a failed node's words onto its node state; the states are served only through the NODE_STATES lanes below"),
  "services/workflow-engine/types.ts": lane("carries", "declares NodeExecutionState.errorDetail"),
  "lib/app-report-sweep.ts": lane("internal", "copies a failed job's words into an app report, which only admins read (app_reports: admin-read RLS, /admin/app-reports)"),
  "lib/app-run-content.ts": lane("internal", "the expunge's column list: clears the words, never reads them out"),
}

/**
 * `serves`: serves a run's states (or what they say) through a reader-aware
 * shape (verified). `fields`: serves only fields it names, never the words
 * (verified: it never names them). `fields-beside-jobs`: its run read serves
 * named fields only, while the same file serves a job's words through the
 * funnel (verified: it calls the funnel). `internal`: never served.
 */
type StatesKind = "serves" | "fields" | "fields-beside-jobs" | "internal"

/**
 * Every file whose code names `node_states` or listens to a run's live events,
 * and what it does with the states.
 */
const NODE_STATES: Readonly<Record<string, Lane<StatesKind>>> = {
  "routes/workflow-execution.ts": lane("serves", "the run reads, the stream's snapshots and live events, and both run lists pass the states through runStatesProviderWords with whether the reader can open the run's workflow"),
  "routes/presentation.ts": lane("serves", "a share link's run status passes node_states through runStatesProviderWords with whether the reader created the workflow; the share page's saved nodes through savedNodesProviderWords"),
  "routes/app-runner.ts": lane("serves", "a published app's runner reads the states through appRunViewStates, which never carries the words"),
  "lib/mcp/tools/diagnose.ts": lane("serves", "lists each node's id, type, status and job only; a failed node's words (providerReason) go through providerWordsShownTo with whether the reader can open the run's workflow"),
  "lib/mcp/tools/gallery.ts": lane("fields-beside-jobs", "get_app_run serves summarizeNodeStates' named fields only; the file's job read (get_asset) serves the words through maskTrendRunError and jobRowProviderWordsFor"),
  "lib/execution-result.ts": lane("fields", "summarizeNodeStates / formatExecutionResult: outputs, status, error, skip reason — named fields only"),
  "routes/api-tokens.ts": lane("fields", "the API token's status and result: counts, outcome and formatExecutionResult's outputs"),
  "ee/copilot/tools/get-graph.ts": lane("fields", "the Copilot's view of the last run: each node's status and error sentence"),
  "ee/copilot/tools/run-and-execution.ts": lane("fields", "the Copilot's get_execution: each node's status, type, job and error sentence"),
  "lib/mcp/progress-emitter.ts": lane("fields", "an MCP widget's live update: each node's status and output"),
  "routes/component-execute.ts": lane("fields", "collects the component's outputs from its inner run's states"),
  "routes/app-render-final.ts": lane("internal", "reads the runner's edits (app_runs.node_states) to plan a Render final"),
  "lib/app-run-final-column.ts": lane("internal", "loads a run's Render finals for appRunViewStates"),
  "lib/app-run-ownership.ts": lane("internal", "names the app_runs columns an ownership check reads"),
  "lib/app-expunge-targets.ts": lane("internal", "finds the jobs an app's runs point at, to expunge them"),
  "lib/app-report-sweep.ts": lane("internal", "copies a failed run's states into an app report, which only admins read"),
  "lib/app-run-content.ts": lane("internal", "the expunge's column list: clears the states"),
  "lib/collect-app-r2-keys.ts": lane("internal", "collects the storage keys an app's runs hold, to delete them"),
  "lib/concurrency-lanes/execution-wait.ts": lane("internal", "reads the in-flight inner runs a run's clock waits on"),
  "lib/execution-budget.ts": lane("internal", "reads a run's budgeted dispatches for its time limits"),
  "lib/execution-inline-graph.ts": lane("internal", "loads a use-case wrapper's inner run to finalize the wrapper"),
  "lib/job-finalize.ts": lane("internal", "writes a finished job's result into its run's node state"),
  "lib/use-case/execution-wrappers.ts": lane("internal", "finds a run's live use-case wrapper jobs"),
  "lib/reconcile/workflow-executions-cron.ts": lane("internal", "fails a stuck run and its states"),
  "services/workflow-engine/run-continuation.ts": lane("internal", "loads an earlier run's states to seed a continuation; the routes read named fields of it"),
  "workers/orchestrator-worker.ts": lane("internal", "writes the run's states and emits its live events"),
  "workers/orchestrator-cancel.ts": lane("internal", "writes a cancelled run's states and emits its event"),
  "scripts/recover-stuck-execution.ts": lane("internal", "an operator's recovery script"),
}

/** Tables whose whole row (`select("*")`, or `select()`) is read, by file. */
function wholeRowReads(): Array<{ table: string; where: string; rel: string }> {
  const found: Array<{ table: string; where: string; rel: string }> = []
  eachSourceFile(['"jobs"', "'jobs'", '"workflow_executions"', "'workflow_executions'"], (sf, rel) => {
    walk(sf, (n) => {
      if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || n.expression.name.text !== "select") return
      const table = rootTable(n)
      if (table !== "jobs" && table !== "workflow_executions") return
      const arg = n.arguments[0]
      const whole = !arg || (ts.isStringLiteralLike(arg) && arg.text.trim() === "*")
      if (whole) found.push({ table, where: `${rel}:${lineOf(sf, n)}`, rel })
    })
  })
  return found
}

/** The table a query chain's `.from("…")` names, or null when the chain is not rooted at one. */
function rootTable(call: ts.CallExpression): string | null {
  let r: ts.Expression = (call.expression as ts.PropertyAccessExpression).expression
  for (;;) {
    if (ts.isCallExpression(r) && ts.isPropertyAccessExpression(r.expression)) {
      if (r.expression.name.text === "from") {
        const a = r.arguments[0]
        return a && ts.isStringLiteralLike(a) ? a.text : null
      }
      r = r.expression.expression
    } else if (ts.isPropertyAccessExpression(r) || ts.isNonNullExpression(r) || ts.isParenthesizedExpression(r) || ts.isAwaitExpression(r)) {
      r = r.expression
    } else {
      return null
    }
  }
}

/**
 * The column list a `.select(…)` argument spells: a string, a template (its
 * parts and the same-file consts it interpolates), a same-file const, a `+`
 * of those. Anything else (a call, a parameter) reads as "" — the residual the
 * header states.
 */
function selectText(node: ts.Node | undefined, consts: ReadonlyMap<string, ts.Expression>, depth = 0): string {
  if (!node || depth > 8) return ""
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => selectText(s.expression, consts, depth + 1) + s.literal.text).join("")
  if (ts.isIdentifier(node)) return selectText(consts.get(node.text), consts, depth + 1)
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node)) return selectText(node.expression, consts, depth + 1)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return selectText(node.left, consts, depth + 1) + selectText(node.right, consts, depth + 1)
  return ""
}

/** Each node's parent, recorded on the way down (the shared parser keeps no parent pointers). */
function parentsOf(root: ts.Node): Map<ts.Node, ts.Node> {
  const parents = new Map<ts.Node, ts.Node>()
  const down = (node: ts.Node): void => {
    node.forEachChild((child) => {
      parents.set(child, node)
      down(child)
    })
  }
  down(root)
  return parents
}

/** Does the chain the call sits in go on to `.eq("user_id", …)` — the read pinned to one owner's rows? */
function pinsTheOwner(call: ts.CallExpression, parents: ReadonlyMap<ts.Node, ts.Node>): boolean {
  let cur: ts.Node = call
  for (;;) {
    const access = parents.get(cur)
    const next = access ? parents.get(access) : undefined
    if (!access || !ts.isPropertyAccessExpression(access) || !next || !ts.isCallExpression(next) || next.expression !== access) return false
    const arg = next.arguments[0]
    if (access.name.text === "eq" && arg && ts.isStringLiteralLike(arg) && arg.text === "user_id") return true
    cur = next
  }
}

/** The same-file consts a column list may name. */
function constsOf(sf: ts.SourceFile): Map<string, ts.Expression> {
  const consts = new Map<string, ts.Expression>()
  walk(sf, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) consts.set(n.name.text, n.initializer)
  })
  return consts
}

/** A `jobs` read naming `error_detail` in one file: whether its chain pins the owner, and whether it reads the job's run. */
interface WordRead { readonly pinned: boolean; readonly readsRun: boolean }

/** Every `jobs` read in this file whose column list names `error_detail`. */
function wordReadsOf(sf: ts.SourceFile): WordRead[] {
  const consts = constsOf(sf)
  const parents = parentsOf(sf)
  const reads: WordRead[] = []
  walk(sf, (n) => {
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || n.expression.name.text !== "select") return
    if (rootTable(n) !== "jobs") return
    const columns = selectText(n.arguments[0], consts)
    if (!/\berror_detail\b/.test(columns)) return
    reads.push({ pinned: pinsTheOwner(n, parents), readsRun: /\bworkflow_execution_id\b/.test(columns) })
  })
  return reads
}

/** Per file, the `jobs` reads naming `error_detail` matching `pick`. */
function wordReadCounts(pick: (read: WordRead) => boolean): Record<string, number> {
  const counts: Record<string, number> = {}
  eachSourceFile(["error_detail"], (sf, rel) => {
    const n = wordReadsOf(sf).filter(pick).length
    if (n > 0) counts[rel] = n
  })
  return counts
}

/** Per file, the `jobs` reads naming `error_detail` whose own chain does not pin the owner. */
const unpinnedWordReads = (): Record<string, number> => wordReadCounts((read) => !read.pinned)

/**
 * `jobs` reads naming `error_detail` that do NOT read the job's run
 * (`workflow_execution_id`), per file, and why each may serve a run's job
 * without the run rule: `run` — the jobs of one run, read by the ids its node
 * states point at and judged by that run's workflow (verified: the file looks
 * the relation up); `others` — another user's jobs only, which never carry
 * their words (verified: `jobRowProviderWordsFor`); `admin` — an admin-only
 * route (verified: requireAdmin).
 */
const RUN_BLIND_WORD_READS: Readonly<Record<string, { readonly count: number; readonly kind: "run" | "others" | "admin"; readonly why: string }>> = {
  "lib/mcp/tools/diagnose.ts": { count: 1, kind: "run", why: "diagnose_run on a run reads the jobs its failed nodes point at; their words go through providerWordsShownTo with whether the reader can open that run's workflow" },
  "lib/mcp/tools/jobs.ts": { count: 1, kind: "others", why: "list_jobs' public scope reads other users' public jobs only (user_id != caller): each row passes jobRowProviderWordsFor, which withholds every one" },
  "ee/routes/admin-jobs.ts": { count: 1, kind: "admin", why: "the admin one-job read, behind requireAdmin: admins read every job's words" },
}

/**
 * `jobs` reads naming `error_detail` that are not pinned to one owner in their
 * own chain, per file, and why each may return someone else's job:
 * `admin-reader` — pinned for a non-admin in a later statement, any job only for
 * an admin reader (verified: the file tests `isAdmin` and pins `user_id`);
 * `others` — can return another user's job, so each row is judged by its owner
 * (verified: `jobRowProviderWordsFor`); `admin` — an admin-only route
 * (verified: requireAdmin).
 */
const UNPINNED_WORD_READS: Readonly<Record<string, { readonly count: number; readonly kind: "admin-reader" | "others" | "admin"; readonly why: string }>> = {
  "routes/jobs.ts": { count: 4, kind: "admin-reader", why: "GET /v1/jobs/:id, its status poll, the list and batch-status: a non-admin's rows are pinned to them in the next statement (or by the list's owner filter); an admin reads any job" },
  "lib/mcp/tools/jobs.ts": { count: 1, kind: "others", why: "list_jobs' public scope reads other users' public jobs: each row passes jobRowProviderWordsFor before its user_id goes" },
  "lib/mcp/tools/gallery.ts": { count: 1, kind: "others", why: "get_asset reads the caller's job or anyone's public one: the row passes jobRowProviderWordsFor" },
  "ee/routes/admin-jobs.ts": { count: 1, kind: "admin", why: "the admin one-job read, behind requireAdmin" },
}

/** A function's body text, from its declaration to the matching close (comments stripped). */
function bodyOf(code: string, name: string): string {
  const start = code.search(new RegExp(`export (?:async )?function ${name}\\b`))
  expect(start, `${name} is not found`).toBeGreaterThan(-1)
  let depth = 0
  for (let i = code.indexOf("{", code.indexOf(")", start)); i < code.length; i++) {
    if (code[i] === "{") depth++
    else if (code[i] === "}" && --depth === 0) return code.slice(start, i + 1)
  }
  throw new Error(`${name}'s body does not close`)
}

describe("the scan recognizes what it counts", () => {
  it("each pattern matches its shape and not a near miss", () => {
    expect(NAMES_THE_WORDS.test("select('id, error_detail')")).toBe(true)
    expect(NAMES_THE_WORDS.test("state.errorDetail")).toBe(true)
    expect(NAMES_THE_WORDS.test("errorDetailOf(err)")).toBe(false)
    expect(NAMES_THE_WORDS.test(withoutComments("// the error_detail column\n/* errorDetail */"))).toBe(false)
    expect(NAMES_NODE_STATES.test(`.select("id, node_states")`)).toBe(true)
    expect(LISTENS_TO_RUN_EVENTS.test("executionEvents.on(execId, handler)")).toBe(true)
    expect(LISTENS_TO_RUN_EVENTS.test("executionEvents.emit(id, event)")).toBe(false)
    expect(THROUGH_THE_FUNNEL.test("runStatesProviderWords(states, reader)")).toBe(true)
    expect(THROUGH_THE_FUNNEL.test("jobRowProviderWordsFor(row, { isAdmin: false, userId })")).toBe(true)
    expect(THROUGH_THE_FUNNEL.test("maskTrendRunErrors(rows, false)")).toBe(true)
    expect(THROUGH_THE_FUNNEL.test("import { maskTrendRunError } from")).toBe(false)
    expect(LOOKS_UP_THE_RELATION.test("await readerCanOpenWorkflow(req.userId, row.workflow_id)")).toBe(true)
  })

  it("the select reader resolves the shapes a column list takes, and the owner pin is read off the chain", () => {
    const sf = ts.createSourceFile(
      "probe.ts",
      [
        'const COLS = "id, error_detail"',
        "const MORE = `${COLS}, user_id`",
        'supabase.from("jobs").select(MORE).eq("user_id", me)',
        'supabase.from("jobs").select(`id, status, ${COLS}`).neq("user_id", me)',
        'supabase.from("jobs").select("id, " + COLS).or("user_id.eq.x")',
      ].join("\n"),
      ts.ScriptTarget.Latest,
      false,
    )
    const consts = constsOf(sf)
    const parents = parentsOf(sf)
    const selects: Array<{ text: string; pinned: boolean }> = []
    walk(sf, (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "select") selects.push({ text: selectText(n.arguments[0], consts), pinned: pinsTheOwner(n, parents) })
    })
    expect(selects).toEqual([
      { text: "id, error_detail, user_id", pinned: true },
      { text: "id, status, id, error_detail", pinned: false },
      { text: "id, id, error_detail", pinned: false },
    ])
  })

  it("a jobs read of the words that does not read the job's run is told from one that does", () => {
    const sf = ts.createSourceFile(
      "probe.ts",
      [
        'const RUN = "workflow_execution_id"',
        'supabase.from("jobs").select("id, error_detail").eq("user_id", me)',
        'supabase.from("jobs").select(`id, error_detail, ${RUN}`).eq("user_id", me)',
        'supabase.from("jobs").select("id, status").eq("user_id", me)',
        'supabase.from("workflow_executions").select("id, error_detail")',
      ].join("\n"),
      ts.ScriptTarget.Latest,
      false,
    )
    expect(wordReadsOf(sf)).toEqual([
      { pinned: true, readsRun: false },
      { pinned: true, readsRun: true },
    ])
  })

  it("the scan is wired to something", () => {
    expect(shipped().length).toBeGreaterThan(500)
    expect(shipped().filter((f) => NAMES_THE_WORDS.test(f.code)).length).toBeGreaterThan(15)
    expect(shipped().filter((f) => NAMES_NODE_STATES.test(f.code)).length).toBeGreaterThan(15)
  }, SCAN_TIMEOUT_MS)
})

describe("the setting has one reader, and the funnel is its one caller", () => {
  it("surfaceJobErrorDetailReaders is called only by the funnel's decision", () => {
    const callers = shipped().filter((f) => /\bsurfaceJobErrorDetailReaders\s*\(/.test(f.code) && f.rel !== "lib/surface-profile.ts").map((f) => f.rel)
    expect(callers, "only lib/provider-words.ts may read the setting: every other place asks providerWordsShownTo").toEqual(["lib/provider-words.ts"])
    const funnel = codeOf("lib/provider-words.ts")
    expect(bodyOf(funnel, "providerWordsReachOwners")).toMatch(/surfaceJobErrorDetailReaders\(\) === "owner"/)
    expect(bodyOf(funnel, "providerWordsShownTo")).toMatch(/providerWordsReachOwners\(judging\)/)
    expect(funnel.match(/surfaceJobErrorDetailReaders\(\)/g), "the setting is read in the one decision only").toHaveLength(1)
    expect(bodyOf(funnel, "providerWordsShown")).toMatch(/providerWordsShownTo\(\{ isAdmin, canRead: true \}, words\)/)
  }, SCAN_TIMEOUT_MS)

  it("no file but the profile's own reads the key off the profile", () => {
    const readers = shipped().filter((f) => /\.jobs\??\.errorDetail\b/.test(f.code)).map((f) => f.rel)
    expect(readers).toEqual(["lib/surface-profile.ts"])
  }, SCAN_TIMEOUT_MS)

  it("every shape the funnel serves the words in asks the one decision", () => {
    const funnel = codeOf("lib/provider-words.ts")
    for (const shape of ["jobRowProviderWords", "jobRowProviderWordsFor", "jobRowProviderWordsTo", "runStatesProviderWords", "savedNodesProviderWords"]) {
      expect(bodyOf(funnel, shape), `${shape} does not ask the decision`).toMatch(/providerWordsShown(?:To)?\(/)
    }
    // A webhook body's job is judged as a job row is, by the job-row shape.
    expect(bodyOf(funnel, "webhookBodyProviderWords")).toMatch(/jobRowProviderWordsTo\(event\.data\.job, \{ isAdmin: false, canRead \}\)/)
    // A job read that can return someone else's job judges the row by its owner.
    expect(bodyOf(funnel, "jobRowProviderWordsFor")).toMatch(/canRead: rec\.user_id === reader\.userId/)
  })
})

describe("the wrappers every read already applies delegate to the funnel", () => {
  it("maskTrendRunError hands the row to jobRowProviderWords before anything else", () => {
    const body = bodyOf(codeOf("lib/public-job-data.ts"), "maskTrendRunError")
    expect(body).toMatch(/\{\s*const rec = jobRowProviderWords\(row, isAdmin\)/)
    expect(body, "the row it returns must be the funnel's, never the row it was given").not.toMatch(/return row\b/)
    expect(bodyOf(codeOf("lib/public-job-data.ts"), "maskTrendRunErrors")).toMatch(/maskTrendRunError\(row, isAdmin\)/)
  })

  it("sanitizeJobForPublic masks before it picks the keys", () => {
    expect(bodyOf(codeOf("routes/jobs.ts"), "sanitizeJobForPublic")).toMatch(/maskTrendRunError\(redactPrivateJobData\(job\), isAdmin\)/)
  })

  it("a published app's runner's states never carry the words", () => {
    expect(bodyOf(codeOf("lib/app-run-states.ts"), "appRunViewStates")).toMatch(/withoutNodeStateProviderWords\(/)
  })
})

describe("every file that names the words is classified", () => {
  it("each one, and each user of the key list that carries the column", () => {
    const naming = shipped().filter((f) => NAMES_THE_WORDS.test(f.code) || NAMES_THE_KEY_LIST.test(f.code)).map((f) => f.rel).sort()
    const unclassified = naming.filter((rel) => !(rel in WORDS))
    expect(
      unclassified,
      "a file names a failed job's provider words (error_detail / errorDetail / PUBLIC_JOB_KEYS) but is not classified in WORDS: " +
        "serve them through lib/provider-words.ts (or a wrapper that delegates to it) and classify it, or say why it never serves them",
    ).toEqual([])
    const stale = Object.keys(WORDS).filter((rel) => !naming.includes(rel))
    expect(stale, "WORDS lists files that no longer name the words: remove them").toEqual([])
    for (const [rel, l] of Object.entries(WORDS)) expect(l.why.length, `${rel}: say why`).toBeGreaterThan(20)
  }, SCAN_TIMEOUT_MS)

  it("a file that serves them goes through the funnel, and an admin one is behind requireAdmin", () => {
    for (const [rel, l] of Object.entries(WORDS)) {
      const code = codeOf(rel)
      if (l.kind === "serves") expect(THROUGH_THE_FUNNEL.test(code), `${rel} is marked serves but never calls the funnel`).toBe(true)
      if (l.kind === "admin") expect(ADMIN_ONLY.test(code), `${rel} is marked admin but has no requireAdmin`).toBe(true)
    }
  }, SCAN_TIMEOUT_MS)
})

describe("every file that reads a run's node states is classified", () => {
  it("each one, and each listener of a run's live events", () => {
    const reading = shipped().filter((f) => NAMES_NODE_STATES.test(f.code) || LISTENS_TO_RUN_EVENTS.test(f.code)).map((f) => f.rel).sort()
    const unclassified = reading.filter((rel) => !(rel in NODE_STATES))
    expect(
      unclassified,
      "a file reads a run's node states (or its live events) but is not classified in NODE_STATES: " +
        "a failed node's state carries the provider's words (errorDetail). Serve the states through nodeStatesProviderWords, " +
        "serve only fields you name, or say why they are never served",
    ).toEqual([])
    const stale = Object.keys(NODE_STATES).filter((rel) => !reading.includes(rel))
    expect(stale, "NODE_STATES lists files that no longer read node states: remove them").toEqual([])
    for (const [rel, l] of Object.entries(NODE_STATES)) expect(l.why.length, `${rel}: say why`).toBeGreaterThan(20)
  }, SCAN_TIMEOUT_MS)

  it("a file that serves them goes through a reader-aware shape; one that serves named fields never names the words", () => {
    for (const [rel, l] of Object.entries(NODE_STATES)) {
      const code = codeOf(rel)
      if (l.kind === "serves") expect(RUN_STATES_SHAPE.test(code), `${rel} is marked serves but serves a run's states through no reader-aware shape`).toBe(true)
      if (l.kind === "fields") expect(NAMES_THE_WORDS.test(code), `${rel} is marked fields but names the provider's words: route it through the funnel and mark it serves`).toBe(false)
      if (l.kind === "fields-beside-jobs") expect(THROUGH_THE_FUNNEL.test(code), `${rel} is marked fields-beside-jobs but its job read never calls the funnel`).toBe(true)
    }
  }, SCAN_TIMEOUT_MS)

  it("a file that shows a run's words to a reader who may read them looks that relation up", () => {
    for (const [rel, l] of Object.entries(NODE_STATES)) {
      if (l.kind !== "serves") continue
      const code = codeOf(rel)
      if (!NEEDS_A_RELATION.test(code)) continue
      expect(LOOKS_UP_THE_RELATION.test(code), `${rel} serves a run's states with the words but never asks lib/provider-words-readers.ts who the reader is to the run`).toBe(true)
    }
  }, SCAN_TIMEOUT_MS)

  it("no file outside the funnel tells a shape by hand that the reader may read a run's words", () => {
    const byHand = shipped()
      .filter((f) => f.rel !== "lib/provider-words.ts" && /\b(?:runStatesProviderWords|providerWordsShownTo)\([^)]*canRead:\s*true\b/.test(f.code))
      .map((f) => f.rel)
    expect(byHand, "`canRead: true` passed straight to a run-state shape skips the reader's relation: look it up (lib/provider-words-readers.ts)").toEqual([])
    const jobByHand = shipped()
      .filter((f) => f.rel !== "lib/provider-words.ts" && (/\bjobRowProviderWordsTo\([^)]*canRead:\s*true\b/.test(f.code) || /\bwebhookBodyProviderWords\([^,)]+,\s*true\s*\)/.test(f.code)))
      .map((f) => f.rel)
    expect(jobByHand, "a run's job told by hand that its reader may read its words skips the run's relation: look it up (lib/provider-words-readers.ts)").toEqual([])
  }, SCAN_TIMEOUT_MS)
})

describe("a run's jobs are judged by the run's workflow", () => {
  it("every jobs read of the words reads the job's run, or is counted and classified", () => {
    expect(
      wordReadCounts((read) => !read.readsRun),
      "a jobs read names error_detail but not workflow_execution_id, so a run's job it returns is judged as a job with no run: " +
        "read the run id and pass the rows through runJobsProviderWords (lib/provider-words-readers.ts), or classify it in RUN_BLIND_WORD_READS",
    ).toEqual(Object.fromEntries(Object.entries(RUN_BLIND_WORD_READS).map(([rel, { count }]) => [rel, count])))
    for (const [rel, entry] of Object.entries(RUN_BLIND_WORD_READS)) {
      expect(entry.why.length, `${rel}: say why`).toBeGreaterThan(20)
      const code = codeOf(rel)
      if (entry.kind === "run") expect(LOOKS_UP_THE_RELATION.test(code), `${rel} reads a run's jobs but never asks who the reader is to the run's workflow`).toBe(true)
      if (entry.kind === "others") expect(code, `${rel} serves other users' jobs but never judges a row by its owner`).toMatch(/\bjobRowProviderWordsFor\(/)
      if (entry.kind === "admin") expect(ADMIN_ONLY.test(code), `${rel} is marked admin but has no requireAdmin`).toBe(true)
    }
  }, SCAN_TIMEOUT_MS)

  it("a file that reads the run with the words passes its rows through the run rule", () => {
    const reading = Object.keys(wordReadCounts((read) => read.readsRun)).sort()
    expect(reading.length, "no jobs read reads both the words and the run: the scan is wired to nothing").toBeGreaterThan(3)
    for (const rel of reading) expect(codeOf(rel), `${rel} reads a run's job's words but never applies runJobsProviderWords`).toMatch(/\brunJobsProviderWords\(/)
  }, SCAN_TIMEOUT_MS)

  it("the run rule asks the one decision, looks the relation up only when it can change the answer, and never sends the run id", () => {
    const funnel = codeOf("lib/provider-words.ts")
    const needs = bodyOf(funnel, "jobRowNeedsRunRelation")
    for (const part of [/!isAdmin/, /rec\.error_detail != null/, /runIdOf\(rec\) !== null/, /providerWordsShown\(false, jobRowWords\(rec\)\)/]) expect(needs).toMatch(part)
    const readers = codeOf("lib/provider-words-readers.ts")
    const rule = bodyOf(readers, "runJobsProviderWords")
    expect(rule).toMatch(/needing\.length > 0 \? await runsReaderMayRead\(/)
    expect(rule).toMatch(/jobRowProviderWordsTo\(row, \{ isAdmin: reader\.isAdmin, canRead: openable\.has\(runIdOf\(row\)!\) \}\)/)
    expect(rule).toMatch(/const \{ workflow_execution_id: _run, \.\.\.rest \} = judged/)
    // The reader's own runs, read with what the run rule judges them by, then the run rule itself.
    const runs = bodyOf(readers, "runsReaderMayRead")
    expect(runs).toMatch(/\.from\("workflow_executions"\)\s*\.select\(RUN_RELATION_COLUMNS\)\s*\.in\("id", ids\)\s*\.eq\("user_id", readerId\)/)
    expect(runs).toMatch(/return runsWordsReadable\(readerId, runs\)/)
  })
})

describe("a run's states and its jobs are judged by one rule, so they cannot disagree", () => {
  it("the run reads of a run that may name no workflow ask the run rule with the run's row", () => {
    const readers = codeOf("lib/provider-words-readers.ts")
    expect(bodyOf(readers, "runStatesReader")).toMatch(/canRead: await runWordsReadable\(reader\.userId, reader\.run\)/)
    expect(bodyOf(readers, "runWordsReadable")).toMatch(/runsWordsReadable\(readerId, \[run\]\)/)
    const runReads = codeOf("routes/workflow-execution.ts")
    expect(runReads).toMatch(/await runStatesReader\(execution\.node_states, \{ isAdmin, userId: req\.userId, run: execution \}\)/)
    expect(runReads).toMatch(/needsRelation \? runWordsReadable\(req\.userId, execution\) : Promise\.resolve\(true\)/)
    expect(codeOf("lib/mcp/tools/diagnose.ts")).toMatch(/canRead: anyWords \? await runWordsReadable\(session\.userId, execution\) : true/)
  }, SCAN_TIMEOUT_MS)

  it("no run read judges a run by its workflow column alone", () => {
    // A run's `workflow_id` is null on a use-case node's inner run: asking about the column alone
    // withholds the words from its own owner, while its jobs (runJobsProviderWords) read them.
    const byColumn = Object.entries(NODE_STATES)
      .filter(([, l]) => l.kind === "serves")
      .map(([rel]) => rel)
      .filter((rel) => /\b(?:readerCanOpenWorkflow|readerCreatedWorkflow)\([^)]*\.workflow_id\b/.test(codeOf(rel)))
    expect(byColumn, "judge a run that may name no workflow by the run rule (runWordsReadable / runStatesReader with the run's row)").toEqual([])
    // The two run lists judge by the workflow column: the by-workflow list's runs all name its
    // workflow, and the general list never holds a use-case node's inner run.
    expect(codeOf("routes/workflow-execution.ts")).toMatch(/execQuery = execQuery\.neq\("trigger_type", "use_case"\)/)
  }, SCAN_TIMEOUT_MS)
})

describe("the run rule's lookups, and the webhook body", () => {
  it("are looked up once per distinct workflow", () => {
    const readers = codeOf("lib/provider-words-readers.ts")
    expect(bodyOf(readers, "runsWordsReadable")).toMatch(/workflowsReaderCanOpen\(readerId,/)
  })

  it("a use-case inner run is judged by the run it links (decided 2026-11-11): followed within the one rule, bounded, and read as the platform's own", () => {
    const readers = codeOf("lib/provider-words-readers.ts")
    // The one rule both the run reads and the job reads ask follows the links itself.
    expect(bodyOf(readers, "runsWordsReadable")).toMatch(/await runVerdicts\(readerId, runs\)/)
    // The link is read only through the narrower trust rule (a use_case row alone).
    expect(readers).toMatch(/const link = outerRunOf\(outerRunTriggerData\(run\)\)/)
    // Level by level, one read per level, never past the use-case nesting limit; an unreadable link withholds.
    expect(readers).toMatch(/const linked = level < USE_CASE_MAX_DEPTH \? await linkedRuns\(readerId, new Set\(following\.values\(\)\)\) : null/)
    expect(readers).toMatch(/const own = row \? ownVerdict\(row\) : \(\{ kind: "unresolved" \} as const\)/)
    // The linked runs are the reader's own: an inner run and the run it works for are one person's.
    expect(readers).toMatch(/\.from\("workflow_executions"\)\s*\.select\(RUN_RELATION_COLUMNS\)\s*\.in\("id", \[\.\.\.ids\]\)\s*\.eq\("user_id", readerId\)/)
  })

  it("a job.failed webhook body is judged by its job's run: fresh, on a retry and in the delivery log", () => {
    const event = codeOf("lib/webhooks/event.ts")
    expect(event).toMatch(/\.select\(`\$\{jobEventColumns\(\)\}, workflow_execution_id`\)/)
    expect(event).toMatch(/await runJobsProviderWords\(\[data as unknown as Record<string, unknown>\], \{ isAdmin: false, userId: d\.userId \}\)/)
    expect(event).toMatch(/\.select\(`\$\{CHILD_JOB_COLUMN\}, workflow_execution_id`\)/)
    expect(event).toMatch(/const canRead = await webhookBodyCanRead\(d\.userId, d\.payload, kept\.runId\)/)
    const route = codeOf("routes/webhook-endpoints.ts")
    expect(route.match(/await webhookJobsWithheld\(own\.caller\.userId, /g), "the delivery and the delivery log each judge their kept bodies by their jobs' runs").toHaveLength(2)
    expect(route.match(/toDeliveryResponse\(/g)).toHaveLength(3)
  }, SCAN_TIMEOUT_MS)
})

describe("whose words: a job's are its owner's", () => {
  it("every jobs read naming error_detail that is not pinned to one owner is counted and classified", () => {
    const counts = unpinnedWordReads()
    expect(
      counts,
      "a jobs read names error_detail and can return someone else's job (its chain pins no .eq(\"user_id\", …)): " +
        "judge each row by its owner (jobRowProviderWordsFor) and classify it in UNPINNED_WORD_READS",
    ).toEqual(Object.fromEntries(Object.entries(UNPINNED_WORD_READS).map(([rel, { count }]) => [rel, count])))
    for (const [rel, entry] of Object.entries(UNPINNED_WORD_READS)) expect(entry.why.length, `${rel}: say why`).toBeGreaterThan(20)
  }, SCAN_TIMEOUT_MS)

  it("each classification holds: others judged by owner, an admin reader's read pins a non-admin, an admin route is behind requireAdmin", () => {
    for (const [rel, entry] of Object.entries(UNPINNED_WORD_READS)) {
      const code = codeOf(rel)
      if (entry.kind === "others") expect(code, `${rel} serves other users' jobs but never judges a row by its owner`).toMatch(/\bjobRowProviderWordsFor\(/)
      if (entry.kind === "admin-reader") {
        expect(code, `${rel}: an admin reader's read must test isAdmin`).toMatch(/\bisAdmin\b/)
        expect(code, `${rel}: an admin reader's read must pin a non-admin to their own rows`).toMatch(/\.eq\("user_id",/)
      }
      if (entry.kind === "admin") expect(ADMIN_ONLY.test(code), `${rel} is marked admin but has no requireAdmin`).toBe(true)
    }
  })
})

/**
 * 9. The one read point of a failed job's failure text, for the content check
 * (lib/provider-words-readers.ts `jobsFailureTextFor`): a call of it, of the
 * job reads' rule that applies it, or of the run copy's own question.
 */
const THROUGH_THE_READ_POINT = /\b(?:jobsFailureTextFor|jobFailureTextFor|runJobsProviderWords|runCopyWithheld|jobsWithWordsWithheldOf)\s*\(/

/**
 * Why a `jobs` read naming `error_message` may serve or copy it: `point` — its
 * rows pass the read point (verified: the file calls it); `admin` — an admin
 * route (verified: requireAdmin); `platform` — the stored sentence never
 * reaches anyone as it is (compared with the platform's own sentence, or
 * replaced by it for everyone but admins); `unchecked` — a job whose request
 * never goes through a content-checked send (a language model's, an upload's;
 * verified: the file names no checked send);
 * `derived` — a wrapper job's own failure, written from its inner run's copy,
 * which passed the run copy's question; `internal` — never shown to anyone.
 */
type SentenceKind = "point" | "admin" | "platform" | "unchecked" | "derived" | "internal"

/** Every file with a `jobs` read whose column list names `error_message`: how many, and why each may. */
const SENTENCE_READS: Readonly<Record<string, { readonly count: number; readonly kind: SentenceKind; readonly why: string }>> = {
  "routes/jobs.ts": { count: 5, kind: "point", why: "the job reads (list, by id, both status polls, batch-status) pass their rows through runJobsProviderWords" },
  "routes/workflow-execution.ts": { count: 4, kind: "point", why: "a standalone job read as a run (by id, the stream's snapshot, both run lists) passes jobsFailureTextFor before jobToExecutionSummary, one read per page" },
  "lib/mcp/tools/jobs.ts": { count: 4, kind: "point", why: "list_jobs / get_job / wait_for_job pass every row through runJobsProviderWords" },
  "lib/mcp/tools/diagnose.ts": { count: 2, kind: "point", why: "diagnose_run asks the record once for a run's failed jobs (jobsWithWordsWithheldOf), and a single job passes runJobsProviderWords" },
  "lib/mcp/tools/gallery.ts": { count: 1, kind: "point", why: "get_asset passes the row through runJobsProviderWords" },
  "lib/mcp/tools/_wait-for-job.ts": { count: 1, kind: "point", why: "the shared wait loop's terminal row passes jobFailureTextFor as a reader who is not an admin: its callers are MCP sessions, plugins and server-side runs that copy it" },
  "lib/mcp/tasks.ts": { count: 2, kind: "point", why: "tasks/get's status message and tasks/result's error pass jobFailureTextFor (an MCP session is never an admin one)" },
  "lib/mcp/flows/hydrate.ts": { count: 1, kind: "point", why: "the copy of an assistant-started job's outcome onto its conversation's stored graph passes jobsFailureTextFor as a reader who is not an admin, decided at write time" },
  "lib/reconcile/node-states.ts": { count: 2, kind: "point", why: "the recovery's copy of a job's failure onto its run's states passes jobsFailureTextFor as a reader who is not an admin, decided at write time, one read per batch" },
  "lib/private-plugins/toolkit.ts": { count: 4, kind: "point", why: "a plugin's job reads (by id, strict, owned list, idempotent replay) pass jobsFailureTextFor as a reader who is not an admin: a plugin shows its owner what it reads" },
  "ee/pipelines/services/_poll.ts": { count: 1, kind: "point", why: "a pipeline stage's failure, kept where the pipeline's owner reads it, passes jobFailureTextFor as a reader who is not an admin" },
  "services/workflow-engine/node-executor.ts": { count: 2, kind: "point", why: "a run's copy of a failed job asks runCopyWithheld: the poll's (its columns, POLL_COLUMNS, read through readPollJobRow) and the stop rule's gap read; the component wrapper's failure is its inner run's own, written from that run's copy" },
  "ee/routes/admin-app-reports.ts": { count: 1, kind: "admin", why: "the app reports admin page, behind requireAdmin" },
  "ee/routes/admin-trends-face-mask-variants.ts": { count: 1, kind: "admin", why: "an admin's trend face-mask variants, behind requireAdmin" },
  "ee/lib/trends/run-helpers.ts": { count: 1, kind: "platform", why: "a trend run's stored sentence is never passed to a reader who is not an admin (runError answers the platform's own); admins read it" },
  "lib/enqueue-route-job.ts": { count: 1, kind: "platform", why: "reads a row back to learn whether its own unqueued-job sentence landed; nothing is served" },
  "lib/job-batch-holds.ts": { count: 1, kind: "platform", why: "reads a row back to learn whether its own refused-batch sentence landed; nothing is served" },
  "lib/llm-chat-keyed.ts": { count: 2, kind: "unchecked", why: "a keyed language-model chat call answered from its own row: its request goes to a language model, never through a content-checked send" },
  "routes/jobs-from-upload.ts": { count: 1, kind: "unchecked", why: "a job made from an upload, read back by the route that wrote it: never sent to a supplier" },
  "workers/handlers/llm-structured.ts": { count: 1, kind: "point", why: "the video analysis a structured call waits on: its failure becomes the parent's, read through jobFailureTextFor as a reader who is not an admin" },
  "workers/handlers/scene3d.ts": { count: 1, kind: "point", why: "the video analysis a scene render waits on: its failure becomes the parent's, read through jobFailureTextFor as a reader who is not an admin" },
  "services/workflow-engine/use-case-node.ts": { count: 1, kind: "derived", why: "a use-case wrapper's failure, written from its inner run's state (the run copy's question already asked)" },
  "ee/lib/trend-radar/run.ts": { count: 1, kind: "internal", why: "the trend radar's own social search job: its failure ends the radar's run report, an admin's" },
  "lib/app-report-sweep.ts": { count: 1, kind: "internal", why: "copies failed jobs into app reports, which only admins read" },
  "lib/private-plugins/scene3d-render-store.ts": { count: 1, kind: "internal", why: "a host-only queue lookup of a scene render child; the sentence is never read off it" },
  "scripts/probe-stuck-pipeline.ts": { count: 1, kind: "internal", why: "an operator's probe script" },
}

/**
 * The column lists that name `error_message` and are spelled in one file and
 * selected in others, by the names they are imported under: who selects each,
 * and why that may (`served-by`: the file hands the rows to the route named in
 * `via`, which calls the read point).
 */
const SHARED_SENTENCE_LISTS: Readonly<Record<string, { readonly names: readonly string[]; readonly users: Readonly<Record<string, { readonly kind: SentenceKind | "served-by"; readonly why: string; readonly via?: string }>> }>> = {
  "lib/generation-sessions.ts": {
    names: ["SESSION_FEED_JOB_COLS", "sessionFeedJobCols"],
    users: {
      "routes/generation-session-items.ts": { kind: "point", why: "a session's feed passes its items' jobs through jobsFailureTextFor, one read per page" },
      "lib/trash-listing.ts": { kind: "served-by", via: "routes/trash.ts", why: "the Trash listing hands its jobs to GET /v1/trash, which passes them through jobsFailureTextFor" },
    },
  },
  "ee/lib/trends/run-helpers.ts": {
    names: ["RUN_JOB_COLS"],
    users: {
      "ee/routes/trends.ts": { kind: "platform", why: "a trend's runs go through toTrendRuns with the public audience: the stored sentence is never passed on" },
      "ee/routes/admin-trends.ts": { kind: "admin", why: "the admin trend runs, behind requireAdmin" },
    },
  },
  "routes/jobs.ts": {
    names: ["PUBLIC_JOB_KEYS"],
    users: {
      "lib/webhooks/event.ts": { kind: "point", why: "a job event's body is read over these keys and passes runJobsProviderWords" },
    },
  },
  "lib/app-run-content.ts": {
    names: ["JOB_REPORT_SOURCE_COLUMNS", "EXECUTION_REPORT_SOURCE_COLUMNS"],
    users: {
      "lib/app-report-sweep.ts": { kind: "internal", why: "copies failed jobs and runs into app reports, which only admins read" },
    },
  },
  "lib/llm-chat-keyed.ts": {
    names: ["KEYED_CHAT_COLUMNS"],
    users: {
      "routes/llm-chat.ts": { kind: "unchecked", why: "a language-model chat call: never a content-checked send" },
    },
  },
}

/**
 * Files that spell a column list naming `error_message` (a string, a template,
 * or an array of column names) without a `jobs` read of their own counted
 * above: a run's own failure line (`workflow_executions`, written from its
 * nodes' copies, which passed the read point), or a shared list classified in
 * SHARED_SENTENCE_LISTS.
 */
const SENTENCE_LIST_FILES: Readonly<Record<string, { readonly kind: "runs" | "shared" | "admin" | "internal"; readonly why: string }>> = {
  "ee/routes/admin-jobs.ts": { kind: "admin", why: "the admin job page's columns, behind requireAdmin" },
  "ee/analytics/warehouse/data-map.ts": { kind: "internal", why: "the analytics warehouse derives a failure kind from the sentence; the sentence itself is never exported" },
  "ee/analytics/warehouse/guard.ts": { kind: "internal", why: "the analytics warehouse's list of columns read only to derive a value" },
  "lib/generation-sessions.ts": { kind: "shared", why: "spells the session feed's job columns, selected by the feed and the Trash" },
  "lib/app-run-content.ts": { kind: "shared", why: "the app reports' source columns, which the report sweep copies for admins and the expunge clears" },
  "ee/copilot/tools/run-and-execution.ts": { kind: "runs", why: "the Copilot's run read: a run's own failure line" },
  "lib/app-run-final-column.ts": { kind: "runs", why: "a published app run's Render finals: their runs' own failure lines" },
  "lib/enqueue-execution.ts": { kind: "runs", why: "reads a run back to learn whether its own unqueued sentence landed" },
  "lib/execution-inline-graph.ts": { kind: "runs", why: "a use-case wrapper's inner run, read to finalize the wrapper" },
  "lib/trigger-fire-refusal.ts": { kind: "runs", why: "a trigger's latest run, read to refuse a repeat" },
  "routes/api-tokens.ts": { kind: "runs", why: "an API token's run status and result: the run's own failure line" },
  "routes/app-runner.ts": { kind: "runs", why: "a published app's run: the run's own failure line" },
  "routes/component-execute.ts": { kind: "runs", why: "a component's inner run, whose failure becomes the wrapper's" },
  "routes/presentation.ts": { kind: "runs", why: "a share link's run status: the run's own failure line" },
}

const NAMES_THE_SENTENCE = /\berror_message\b/

/** The table a query chain's `.from("…")` names, through casts too (`(supabase.from("jobs") as any)`). */
function rootTableThroughCasts(call: ts.CallExpression): string | null {
  let r: ts.Expression = (call.expression as ts.PropertyAccessExpression).expression
  for (;;) {
    if (ts.isCallExpression(r) && ts.isPropertyAccessExpression(r.expression)) {
      if (r.expression.name.text === "from") {
        const a = r.arguments[0]
        return a && ts.isStringLiteralLike(a) ? a.text : null
      }
      r = r.expression.expression
    } else if (ts.isPropertyAccessExpression(r) || ts.isNonNullExpression(r) || ts.isParenthesizedExpression(r) || ts.isAwaitExpression(r) || ts.isAsExpression(r) || ts.isSatisfiesExpression(r)) {
      r = r.expression
    } else {
      return null
    }
  }
}

/**
 * The column lists of the `jobs` embeds in a select's text (`jobs(...)`,
 * `job:jobs!job_id!inner(...)`): what a read rooted at another table reads of
 * each row's job.
 */
function embeddedJobsColumns(text: string): string[] {
  const lists: string[] = []
  for (const match of text.matchAll(/\bjobs(?:![\w]+)*\s*\(/g)) {
    let depth = 0
    const from = match.index! + match[0].length
    for (let i = from - 1; i < text.length; i++) {
      if (text[i] === "(") depth++
      else if (text[i] === ")" && --depth === 0) {
        lists.push(text.slice(from, i))
        break
      }
    }
  }
  return lists
}

/** Every select of `jobs` columns naming `error_message` in a file: a read of `jobs`, or a `jobs` embed under another table. */
function sentenceSelectsOf(sf: ts.SourceFile): ts.CallExpression[] {
  const consts = constsOf(sf)
  const found: ts.CallExpression[] = []
  walk(sf, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "select") return
    const text = selectText(node.arguments[0], consts)
    const reads = rootTableThroughCasts(node) === "jobs" ? NAMES_THE_SENTENCE.test(text) : embeddedJobsColumns(text).some((cols) => NAMES_THE_SENTENCE.test(cols))
    if (reads) found.push(node)
  })
  return found
}

/** Per file, the `jobs` reads (and `jobs` embeds) whose column list names `error_message`. */
function sentenceReadCounts(): Record<string, number> {
  const counts: Record<string, number> = {}
  eachSourceFile(["error_message"], (sf, rel) => {
    const n = sentenceSelectsOf(sf).length
    if (n > 0) counts[rel] = n
  })
  return counts
}

const isFunctionLike = (n: ts.Node): n is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n)

/**
 * The function that decides what a select's rows become: the nearest function
 * enclosing it, or, when that is an inline callback whose call's value the
 * next function uses (`await readWithLaneStamp("job", (stamp) => …)`, a
 * query built in a callback), that next function. A callback whose call is a
 * statement of its own (`app.get(url, async (req) => …)`, a handler
 * registered) is the deciding function itself.
 */
function decidingFunction(select: ts.Node, parents: ReadonlyMap<ts.Node, ts.Node>): ts.FunctionLikeDeclaration | null {
  let fn: ts.FunctionLikeDeclaration | null = null
  for (let at = parents.get(select); at; at = parents.get(at)) {
    if (!isFunctionLike(at)) continue
    fn = at
    const call = parents.get(at)
    if (!call || !ts.isCallExpression(call) || !call.arguments.includes(at as ts.Expression)) return fn
    let use = parents.get(call)
    while (use && (ts.isAwaitExpression(use) || ts.isParenthesizedExpression(use) || ts.isAsExpression(use))) use = parents.get(use)
    if (!use || ts.isExpressionStatement(use)) return fn
  }
  return fn
}

/** The name a function is known by in its file (a declaration's, or the variable it is assigned to), or "callback". */
function functionName(fn: ts.FunctionLikeDeclaration, parents: ReadonlyMap<ts.Node, ts.Node>, sf: ts.SourceFile): string {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text
  const parent = parents.get(fn)
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text
  return `callback@${lineOf(sf, fn)}`
}

/**
 * Whether `fn` calls the read point, itself or through a function of the same
 * file it calls by name (transitively).
 */
function callsTheReadPoint(fn: ts.Node, sf: ts.SourceFile, named: ReadonlyMap<string, ts.Node>, seen = new Set<string>()): boolean {
  if (THROUGH_THE_READ_POINT.test(withoutComments(fn.getText(sf)))) return true
  let found = false
  walk(fn, (n) => {
    if (found || !ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return
    const callee = named.get(n.expression.text)
    if (!callee || seen.has(n.expression.text)) return
    seen.add(n.expression.text)
    if (callsTheReadPoint(callee, sf, named, seen)) found = true
  })
  return found
}

/** The same-file functions, by name. */
function namedFunctionsOf(sf: ts.SourceFile): Map<string, ts.Node> {
  const named = new Map<string, ts.Node>()
  walk(sf, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name) named.set(n.name.text, n)
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) named.set(n.name.text, n.initializer)
  })
  return named
}

/**
 * Reads in a `point` file whose deciding function does not call the read
 * point, each with its reason, by `file:function`.
 */
const POINT_FILE_EXCEPTIONS: Readonly<Record<string, string>> = {
  "services/workflow-engine/node-executor.ts:executeComponentNode": "the component wrapper's own failure, written from its inner run's state, whose copy already asked runCopyWithheld",
}

/** Per `point` file, each select of the sentence whose deciding function calls no read point and is not an exception. */
function pointReadsMissingTheCall(): string[] {
  const points = Object.entries(SENTENCE_READS).filter(([, e]) => e.kind === "point").map(([rel]) => rel)
  const missing: string[] = []
  eachSourceFile(["error_message"], (sf, rel) => {
    if (!points.includes(rel)) return
    const parents = parentsOf(sf)
    const named = namedFunctionsOf(sf)
    for (const select of sentenceSelectsOf(sf)) {
      const fn = decidingFunction(select, parents)
      const name = fn ? functionName(fn, parents, sf) : "(top level)"
      if (fn && callsTheReadPoint(fn, sf, named)) continue
      if (`${rel}:${name}` in POINT_FILE_EXCEPTIONS) continue
      missing.push(`${rel}:${lineOf(sf, select)} (${name})`)
    }
  })
  return missing
}

/** The text of a string or template literal (a template's literal parts), or of an array literal's strings joined as a column list; null for any other node. */
function literalText(node: ts.Node): string | null {
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => ` ${span.literal.text}`).join("")
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((el) => (ts.isStringLiteralLike(el) ? [el.text] : [])).join(", ")
  return null
}

/** Files whose code spells a column list naming `error_message` (a literal naming it beside a comma). */
function filesSpellingSentenceLists(): string[] {
  const found: string[] = []
  eachSourceFile(["error_message"], (sf, rel) => {
    let spells = false
    walk(sf, (node) => {
      const text = literalText(node)
      if (text !== null && NAMES_THE_SENTENCE.test(text) && text.includes(",")) spells = true
    })
    if (spells) found.push(rel)
  })
  return found.sort()
}

/** Exported consts whose value is a column list naming `error_message`, and exported functions that return one, by file. */
function exportedSentenceLists(): Array<{ rel: string; name: string }> {
  const found: Array<{ rel: string; name: string }> = []
  eachSourceFile(["error_message"], (sf, rel) => {
    const consts = constsOf(sf)
    const exported = (node: ts.Node) => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    const returnsAList = (fn: ts.FunctionLikeDeclaration): boolean => {
      if (fn.body && !ts.isBlock(fn.body)) return NAMES_THE_SENTENCE.test(selectText(fn.body, consts))
      let returns = false
      if (fn.body) walk(fn.body, (n) => {
        if (ts.isReturnStatement(n) && n.expression) {
          const text = selectText(n.expression, consts)
          if (NAMES_THE_SENTENCE.test(text) && text.includes(",")) returns = true
        }
      })
      return returns
    }
    for (const statement of sf.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name && exported(statement) && returnsAList(statement)) found.push({ rel, name: statement.name.text })
      if (ts.isVariableStatement(statement) && exported(statement)) {
        for (const decl of statement.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.initializer && (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) && returnsAList(decl.initializer)) found.push({ rel, name: decl.name.text })
        }
      }
    }
    for (const statement of sf.statements) {
      if (!ts.isVariableStatement(statement) || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue
      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue
        let value: ts.Expression = decl.initializer
        while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value) || ts.isParenthesizedExpression(value)) value = value.expression
        const text = ts.isArrayLiteralExpression(value) ? literalText(value)! : selectText(value, consts)
        if (NAMES_THE_SENTENCE.test(text) && text.includes(",")) found.push({ rel, name: decl.name.text })
      }
    }
  })
  return found
}

/** A send to a supplier the content check is asked at (lib/content-check-send.ts, the routes' sends). */
const REACHES_A_CHECKED_SEND = /providers\/(?:fal|replicate)\/|content-check-send|content-check-routes|alternate-route|image-route/

function verifySentenceKind(rel: string, kind: SentenceKind | "served-by", via?: string): void {
  const code = codeOf(rel)
  if (kind === "unchecked") expect(REACHES_A_CHECKED_SEND.test(code), `${rel} is marked unchecked but names a content-checked send`).toBe(false)
  if (kind === "point") expect(THROUGH_THE_READ_POINT.test(code), `${rel} is marked point but never calls the read point (jobsFailureTextFor)`).toBe(true)
  if (kind === "admin") expect(ADMIN_ONLY.test(code), `${rel} is marked admin but has no requireAdmin`).toBe(true)
  if (kind === "served-by") {
    expect(via, `${rel}: name the route that serves its rows`).toBeDefined()
    expect(THROUGH_THE_READ_POINT.test(codeOf(via!)), `${via} serves ${rel}'s rows but never calls the read point`).toBe(true)
  }
}

describe("a failed job's sentence is served only through the read point (9)", () => {
  it("every jobs read naming error_message is counted and classified", () => {
    expect(
      sentenceReadCounts(),
      "a jobs read names error_message: pass its rows through jobsFailureTextFor / jobFailureTextFor (lib/provider-words-readers.ts) " +
        "and count it, or count it as a reasoned exception in SENTENCE_READS",
    ).toEqual(Object.fromEntries(Object.entries(SENTENCE_READS).map(([rel, { count }]) => [rel, count])))
    for (const [rel, entry] of Object.entries(SENTENCE_READS)) {
      expect(entry.why.length, `${rel}: say why`).toBeGreaterThan(20)
      verifySentenceKind(rel, entry.kind)
    }
  }, SCAN_TIMEOUT_MS)

  it("every file that spells a column list naming error_message is classified", () => {
    const spelling = filesSpellingSentenceLists()
    const unclassified = spelling.filter((rel) => !(rel in SENTENCE_READS) && !(rel in SENTENCE_LIST_FILES))
    expect(unclassified, "a file spells a column list naming error_message: classify it in SENTENCE_LIST_FILES (or count its jobs read in SENTENCE_READS)").toEqual([])
    const stale = Object.keys(SENTENCE_LIST_FILES).filter((rel) => !spelling.includes(rel))
    expect(stale, "SENTENCE_LIST_FILES lists files that no longer spell such a list: remove them").toEqual([])
    for (const [rel, entry] of Object.entries(SENTENCE_LIST_FILES)) {
      expect(entry.why.length, `${rel}: say why`).toBeGreaterThan(20)
      if (entry.kind === "shared") expect(rel in SHARED_SENTENCE_LISTS, `${rel} is marked shared but SHARED_SENTENCE_LISTS does not name its users`).toBe(true)
      if (entry.kind === "admin") expect(ADMIN_ONLY.test(codeOf(rel)), `${rel} is marked admin but has no requireAdmin`).toBe(true)
    }
  }, SCAN_TIMEOUT_MS)

  it("in a file that passes the read point, every read of the sentence is decided by a function that calls it", () => {
    expect(
      pointReadsMissingTheCall(),
      "a read of a failed job's sentence in a file marked point sits in a function that never calls the read point " +
        "(jobsFailureTextFor / jobFailureTextFor, or a same-file function that does): pass its rows through it, or name it in POINT_FILE_EXCEPTIONS with its reason",
    ).toEqual([])
    for (const [key, why] of Object.entries(POINT_FILE_EXCEPTIONS)) expect(why.length, `${key}: say why`).toBeGreaterThan(20)
  }, SCAN_TIMEOUT_MS)

  it("every shared list names its users, and each user's classification holds", () => {
    const exported = exportedSentenceLists()
    const unlisted = exported.filter(({ rel, name }) => !SHARED_SENTENCE_LISTS[rel]?.names.includes(name))
    expect(unlisted, "an exported column list names error_message: name its users in SHARED_SENTENCE_LISTS").toEqual([])
    for (const [definer, list] of Object.entries(SHARED_SENTENCE_LISTS)) {
      const named = new RegExp(`\\b(?:${list.names.join("|")})\\b`)
      const users = shipped().filter((f) => f.rel !== definer && named.test(f.code)).map((f) => f.rel).sort()
      expect(users, `the files that select ${list.names.join(" / ")}: name each in SHARED_SENTENCE_LISTS`).toEqual(Object.keys(list.users).sort())
      for (const [rel, user] of Object.entries(list.users)) {
        expect(user.why.length, `${rel}: say why`).toBeGreaterThan(20)
        verifySentenceKind(rel, user.kind, user.via)
      }
    }
  }, SCAN_TIMEOUT_MS)

  it("the read point withholds through the one shape, asks once for the rows, and every job read's rule applies it", () => {
    const readers = codeOf("lib/provider-words-readers.ts")
    expect(bodyOf(readers, "jobsFailureTextFor")).toMatch(/jobRowFailureTextWithheld\(row\)/)
    expect(bodyOf(readers, "jobFailureTextFor")).toMatch(/jobRowFailureTextWithheld\(row\)/)
    expect(bodyOf(readers, "runJobsProviderWords")).toMatch(/await jobsFailureTextFor\(runJudged, reader\)/)
    expect(readers).toMatch(/const replaced = await import\("\.\/content-check-replaced\.js"\)/)
  })

  it("the scan recognizes its shapes", () => {
    const sf = ts.createSourceFile(
      "probe.ts",
      [
        'const COLS = "id, status, error_message"',
        "export const SHARED = `${COLS}, credits`",
        'supabase.from("jobs").select(COLS)',
        '(supabase.from("jobs") as any).select("id, error_message")',
        'supabase.from("workflow_executions").select("id, error_message")',
        'supabase.from("jobs").select("id, status")',
      ].join(";\n"),
      ts.ScriptTarget.Latest,
      false,
    )
    const consts = constsOf(sf)
    const jobsReads: string[] = []
    walk(sf, (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "select" && rootTableThroughCasts(n) === "jobs") jobsReads.push(selectText(n.arguments[0], consts))
    })
    expect(jobsReads.filter((t) => NAMES_THE_SENTENCE.test(t))).toEqual(["id, status, error_message", "id, error_message"])
    expect(THROUGH_THE_READ_POINT.test("await jobsFailureTextFor(rows, { isAdmin })")).toBe(true)
    expect(THROUGH_THE_READ_POINT.test("import { jobsFailureTextFor } from")).toBe(false)
    // An embed of a job under another table is a read of the job's columns.
    expect(embeddedJobsColumns("job_id, job:jobs!job_id!inner(id, status, error_message), x:other(y)")).toEqual(["id, status, error_message"])
    expect(embeddedJobsColumns("id, jobs!usage_logs_job_id_fkey!inner(status)")).toEqual(["status"])
  })

  it("a read is decided by the function that uses its rows: a query built in a callback is its caller's, a registered handler is its own", () => {
    const sf = ts.createSourceFile(
      "probe.ts",
      [
        "export function cols() { return `${'id, error_message'}, credits` }",
        "async function helper(id: string) { return jobsFailureTextFor([await read(id)], { isAdmin: false }) }",
        "function routes(app: any) {",
        '  app.get("/a", async (req: any) => { const rows = await withStamp((s: string) => supabase.from("jobs").select("id, error_message" + s)); return jobsFailureTextFor(rows, req) })',
        '  app.get("/b", async () => { const { data } = await supabase.from("jobs").select("id, error_message"); return helper(data.id) })',
        '  app.get("/c", async () => (await supabase.from("jobs").select("id, error_message")).data)',
        "}",
      ].join(";\n"),
      ts.ScriptTarget.Latest,
      false,
    )
    const parents = parentsOf(sf)
    const named = namedFunctionsOf(sf)
    const verdicts = sentenceSelectsOf(sf).map((select) => callsTheReadPoint(decidingFunction(select, parents)!, sf, named))
    expect(verdicts).toEqual([true, true, false])
  })
})

describe("a share link's reads are the creator's", () => {
  it("the run status keeps a failed node's words for the workflow's creator only, and never sends the run's workflow id", () => {
    const code = codeOf("routes/presentation.ts")
    expect(code).toMatch(/const \{ workflow_id: runWorkflowId, \.\.\.execution \} = read/)
    expect(code).toMatch(/await readerCreatedWorkflow\(req\.userId, runWorkflowId\)/)
    expect(code).toMatch(/node_states: runStatesProviderWords\(execution\.node_states, reader\)/)
  })

  it("the share page's saved nodes keep the words for the creator only", () => {
    expect(codeOf("routes/presentation.ts")).toMatch(/canRead: isOwner \}[\s\S]*nodes: savedNodesProviderWords\(isOwner \? nodes : stripStudioTakeVoiceRecords\(shown\), pageReader\)/)
  })
})

describe("whole rows", () => {
  it("no read takes a whole jobs row, and a whole run row is read only where its states are served through the funnel", () => {
    const reads = wholeRowReads()
    const jobs = reads.filter((r) => r.table === "jobs").map((r) => r.where)
    expect(jobs, "a whole jobs row carries error_detail: name the columns you read").toEqual([])
    for (const r of reads.filter((x) => x.table === "workflow_executions")) {
      expect(NODE_STATES[r.rel]?.kind, `${r.where} reads a whole run row (its node states included) outside a serves lane`).toBe("serves")
    }
    expect(reads.length, "the whole-row scan found nothing: it is wired to nothing").toBeGreaterThan(0)
  }, SCAN_TIMEOUT_MS)
})

describe("a webhook body recorded before the setting", () => {
  it("is sent again, and shown in the delivery log, through the funnel", () => {
    expect(codeOf("lib/webhooks/event.ts")).toMatch(/body: webhookBodyProviderWords\(redactRecordedJobEvent\(d\.payload\), canRead\), fresh: false/)
    expect(codeOf("lib/webhooks/endpoints.ts")).toMatch(/requestBody: !hideBody && typeof row\.payload === "string" \? webhookBodyProviderWords\(redactRecordedJobEvent\(row\.payload\), canRead\) : null/)
  })
})

describe("a private plugin's words are kept for admins (decided 2026-12-13)", () => {
  it("the decision asks, for every reader who is not an admin, whether the words are kept for admins; a stored copy by the mark alone", () => {
    const funnel = codeOf("lib/provider-words.ts")
    expect(bodyOf(funnel, "providerWordsShownTo")).toMatch(/reader\.canRead && !providerWordsKeptForAdmins\(words, judging\) && providerWordsReachOwners\(judging\)/)
    const kept = bodyOf(funnel, "providerWordsKeptForAdmins")
    expect(kept).toMatch(/isAdminOnlyDetail\(words\.text\)/)
    // The loaded plugins differ by process (the standalone orchestrator loads none): a copy is judged by the mark alone.
    expect(kept).toMatch(/judging === "served" && [^;]*isPluginJobType\(words\.jobType\)/)
    // A job row's words travel with its type; a node state's and a saved node's have none.
    expect(funnel).toMatch(/function jobRowWords\([^)]*\): ProviderWords \{\s*return \{ text: rec\.error_detail, jobType: rec\.job_type \}/)
    expect(funnel).toMatch(/function nodeStateWords\([^)]*\): ProviderWords \{\s*return \{ text: state\.errorDetail \}/)
    for (const shape of ["jobRowProviderWords", "jobRowProviderWordsFor", "jobRowProviderWordsTo", "jobRowNeedsRunRelation"]) {
      expect(bodyOf(funnel, shape), `${shape} must judge the row's words with its type`).toMatch(/jobRowWords\(rec\)/)
    }
    expect(bodyOf(funnel, "jobRowFailureTextReachesNonAdmin")).toMatch(/jobRowWords\(rec\), "kept"\)/)
    for (const shape of ["runStatesProviderWords", "savedNodesProviderWords"]) {
      expect(bodyOf(funnel, shape), `${shape} must ask the decision state by state`).toMatch(/\(words\) => !providerWordsShownTo\(reader, words\)/)
    }
    expect(bodyOf(funnel, "runStatesNeedReaderRelation")).toMatch(/providerWordsShown\(false, nodeStateWords\(state\)\)/)
    // diagnose_run's providerReason is judged with the job's type too.
    expect(codeOf("lib/mcp/tools/diagnose.ts")).toMatch(/providerWordsShownTo\(reader, \{ text: words, jobType \}\)/)
  }, SCAN_TIMEOUT_MS)

  it("the two writers of a plugin's detail mark it, and no other file spells the mark", () => {
    expect(codeOf("workers/video-worker.ts")).toMatch(
      /error_detail: Object\.hasOwn\(privatePluginHandlers, job\.name\) \? adminOnlyDetail\(providerDetailOf\(err\)\) : providerDetailOf\(err\)/,
    )
    const toolkit = codeOf("lib/private-plugins/toolkit.ts")
    const writes = toolkit.match(/\berror_detail:/g) ?? []
    expect(writes.length, "the toolkit's failure writers").toBeGreaterThan(1)
    expect(toolkit.match(/\berror_detail: adminOnlyDetail\(redactProviderDetail\(detail\)\)/g) ?? [], "every detail the toolkit writes is a plugin's: mark it").toHaveLength(writes.length)
    const spelling = shipped().filter((f) => /\bADMIN_ONLY_DETAIL_PREFIX\b|\[admin only\]/.test(f.code)).map((f) => f.rel)
    expect(spelling, "the mark is spelled in lib/admin-only-detail.ts only: write it with adminOnlyDetail, test it with isAdminOnlyDetail").toEqual(["lib/admin-only-detail.ts"])
    const marking = shipped().filter((f) => f.rel !== "lib/admin-only-detail.ts" && /\badminOnlyDetail\s*\(/.test(f.code)).map((f) => f.rel).sort()
    // Two writers whose words are not a plugin's: the JavaScript engine's own
    // error text ("Cannot read properties of undefined …"), which the person
    // reads as a plain sentence. lib/provider-error-detail.ts keeps it, with
    // the first stack lines, as a thrown error's detail (`providerDetailOf`);
    // lib/job-failure.ts keeps it for a writer that passed only the text and
    // no detail of its own.
    expect(marking, "a new writer of words kept for admins: say here why its words are a plugin's").toEqual(["lib/job-failure.ts", "lib/private-plugins/toolkit.ts", "lib/provider-error-detail.ts", "workers/video-worker.ts"])
  }, SCAN_TIMEOUT_MS)

  it("a private engine's failure in a built-in step's job: every engine is handed out noting its failures, and the two error-to-text helpers read the note", () => {
    const loader = codeOf("lib/private-plugins/load.ts")
    // One place makes the engines callers receive, and both ways out of the loader hand out that one value.
    expect(loader.match(/\bmarkingEngineFailures\(/g) ?? [], "the loader wraps the contributed engines once").toHaveLength(1)
    expect(loader).toMatch(/const engines = markingEngineFailures\(contributedEngines\)/)
    expect(loader).toMatch(/Object\.assign\(contributedEngines, plugin\.engines\(/)
    expect(loader, "the registry receives the wrapped engines").toMatch(/setPluginEngines\(engines\)/)
    expect(loader, "nothing hands out the engines as the plugin contributed them").not.toMatch(/setPluginEngines\(contributedEngines\)|engines: contributedEngines/)
    // No other file publishes an engine, or reads a plugin's `engines(` itself.
    const publishers = shipped().filter((f) => /\bsetPluginEngines\s*\(/.test(f.code)).map((f) => f.rel).sort()
    expect(publishers, "an engine reaches a caller through the loader only").toEqual(["lib/private-plugins/engine-registry.ts", "lib/private-plugins/load.ts"])
    const readers = shipped().filter((f) => /\bplugin\.engines\s*\(/.test(f.code)).map((f) => f.rel)
    expect(readers).toEqual(["lib/private-plugins/load.ts"])
    // The detail: marked for a failure on the chain that an engine function threw.
    const detail = bodyOf(codeOf("lib/provider-error-detail.ts"), "providerDetailOf")
    expect(detail).toMatch(/const engineFailure = pluginEngineFailureIn\(err\)/)
    expect(detail).toMatch(/return engineFailure \? adminOnlyDetail\(redacted\) : redacted/)
    expect(detail).toMatch(/adminOnlyDetail\(redactProviderDetail\(words\)\)/)
    // The sentence: an engine error's raw message is never the owner's.
    expect(bodyOf(codeOf("lib/user-facing-error.ts"), "userFacingMessage")).toMatch(/engineMessageIsRaw\(err\) \? PROGRAM_FAILURE_MESSAGE : undefined/)
  }, SCAN_TIMEOUT_MS)

  it("a read of a workflow serves its saved nodes through the shape that leaves marked words out", () => {
    for (const rel of ["routes/workflows.ts", "lib/mcp/tools/workflows.ts"]) {
      expect(codeOf(rel), `${rel}: serve the saved nodes through workflowSavedNodesProviderWords`).toMatch(
        /function savedNodesShown<T>\(nodes: T\): T \{\s*return workflowSavedNodesProviderWords\(nodes\)\s*\}/,
      )
    }
    const shape = bodyOf(codeOf("lib/provider-words.ts"), "workflowSavedNodesProviderWords")
    expect(shape).toMatch(/if \(providerDetailsHidden\(\)\) return savedNodesProviderWords\(nodes, NO_PROVIDER_WORDS_READER\)/)
    expect(shape).toMatch(/\(words\) => providerWordsKeptForAdmins\(words\)/)
  }, SCAN_TIMEOUT_MS)
})
