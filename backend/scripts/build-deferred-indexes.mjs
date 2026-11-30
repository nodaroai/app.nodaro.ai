#!/usr/bin/env node
/**
 * Builds the file-name indexes the migrations defer
 * (supabase/deferred-indexes/file-name-indexes.sql) without blocking writes.
 *
 * Why not a migration: `supabase db push` runs a migration file as one batch
 * (one transaction) under its role's statement timeout, where CONCURRENTLY is
 * refused and a plain CREATE INDEX holds SHARE on its table (writes wait) for
 * as long as the build reads it. Here every statement runs on its own on one
 * session, outside any transaction (node-postgres sends each query as a
 * simple-protocol Query in autocommit; nothing here issues BEGIN), with the
 * session's statement_timeout off and a lock_timeout around each DDL
 * statement: short around a DROP, long around a build.
 *
 * DRY RUN UNLESS TOLD OTHERWISE: without `--build` it reads and prints only.
 *
 * It stops the whole run, building and dropping nothing, while any other
 * session is building an index anywhere in the database (a row of
 * pg_stat_progress_create_index, including one whose table this role cannot
 * see): a build left running by an earlier run that lost its connection must
 * finish or be cancelled first. It never drops an index while another session
 * holds SHARE UPDATE EXCLUSIVE on its table.
 *
 * For each index of the file (or of ONLY):
 *   - the database's own lookup (`public.file_tokens_named_anywhere`) must ask
 *     its place with exactly this definition, or it is refused: an index the
 *     lookup does not ask is never used (the database has not taken the
 *     release this file belongs to);
 *   - valid and the same definition: left as it is;
 *   - INVALID (an interrupted CONCURRENTLY build, which IF NOT EXISTS would
 *     skip forever): dropped with DROP INDEX CONCURRENTLY, then built;
 *   - a valid index of that name with another definition: reported, never
 *     dropped (someone must look at it);
 *   - missing: built.
 *
 * WHAT A BUILD WILL TAKE, AND HOW FAR IT IS. A second session, read-only
 * (default_transaction_read_only on, its own statement_timeout), opened
 * beside the first:
 *   - before anything is built, runs each index's function on a sample of its
 *     table (TABLESAMPLE SYSTEM, about 2000 rows, timed by EXPLAIN ANALYZE on
 *     the server) and projects the whole scan from it; a dry run prints the
 *     projections, so a run is sized before it starts. It also names the
 *     transactions open longer than 5 minutes: a build waits for them.
 *   - with MAX_BUILD_MINUTES, the cheapest builds go first and a build whose
 *     projected scan is longer than the time the run has left (or any, once
 *     none is left) is not started (reported "not run"), so one large table
 *     cannot spend a whole run and leave the small ones unbuilt.
 *   - while a build runs, reads its row of pg_stat_progress_create_index every
 *     PROGRESS_SECONDS and prints its phase, blocks done and the transaction it
 *     waits on, if any. When the build's server session is gone (the
 *     connection was cut on the way), the run stops waiting at once instead of
 *     holding a dead socket until the job's limit (a 2026-11-30 run printed
 *     nothing for 5h 20m). A reading that fails reopens the read-only session
 *     with a fresh login at the next one.
 * Without that session (it could not connect) the run builds as before,
 * blind, and says so.
 *
 * One index's failure does not stop the others. Each one prints its name, its
 * table, the seconds it took and what it ended as; a summary goes to
 * GITHUB_STEP_SUMMARY when that is set. Exit 0 only when every selected index
 * ends valid (a dry run: when the database could be read).
 *
 * Touches no other index: the only DDL it runs are the file's statements,
 * verbatim (each checked against the one shape the file may hold), and
 * `DROP INDEX CONCURRENTLY IF EXISTS` of an INVALID index of one of those
 * names on its own table.
 *
 * Connection, one of:
 *   SUPABASE_PROJECT_REF + SUPABASE_ACCESS_TOKEN  a Supabase project, reached
 *       the way the CLI's `db push` reaches it (internal/utils/flags/db_url.go):
 *       a temporary login role from the Management API, the database host when
 *       it answers, else the project's pooler in session mode, then
 *       SET SESSION ROLE postgres (the tables' owner). The role's password is
 *       masked in a GitHub Actions log the moment it exists. The workflow's way.
 *   DATABASE_URL, or the PG* variables node-postgres reads (PGHOST, PGPORT,
 *       PGUSER, PGPASSWORD, PGDATABASE, PGSSLMODE).
 * Options:
 *   --build             build (without it: a dry run, which builds nothing)
 *   ONLY="a b"          only these index names (space or comma separated)
 *   BUILD_LOCK_TIMEOUT=15min  lock_timeout around each CREATE INDEX
 *                       CONCURRENTLY. The build waits, under it, for every
 *                       transaction already writing its table and, at the end,
 *                       for every older snapshot in the database: size it to
 *                       the longest transaction in the database, not to the
 *                       table. A build that times out is left INVALID. Never 0.
 *   DROP_LOCK_TIMEOUT=10s  lock_timeout around each DROP INDEX CONCURRENTLY of
 *                       an INVALID leftover. Never 0.
 *   MAX_BUILD_MINUTES=290  the minutes this run may take (unset: no limit);
 *                       a build projected past what is left is not started.
 *   MAINTENANCE_WORK_MEM=1GB  the build session's maintenance_work_mem, at most
 *                       2GB (unset: the database's own). GIN builds flush less
 *                       with more.
 *   PROGRESS_SECONDS=60  how often a running build's progress is printed
 *   SAMPLE_SECONDS=120  the read-only session's statement_timeout (a sample
 *                       stopped by it still gives a lower bound)
 *   SET_ROLE=postgres   SET SESSION ROLE after connecting (the default with
 *                       SUPABASE_PROJECT_REF)
 *   DEFERRED_INDEXES_FILE  another definitions file (tests)
 *
 * Self-hosters can run it from a checkout (`npm install` done, or
 * `npm install --no-save --ignore-scripts pg@8`):
 *   DATABASE_URL=postgres://... node backend/scripts/build-deferred-indexes.mjs           # dry run
 *   DATABASE_URL=postgres://... node backend/scripts/build-deferred-indexes.mjs --build
 */
// @reads supabase/deferred-indexes/**
import { readFileSync, appendFileSync } from "node:fs"
import { connect as tcpConnect } from "node:net"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  checkedIdentifier,
  checkedLockTimeout,
  indexState,
  loginRole,
  lookupPlaces,
  parseDeferredIndexFile,
  poolerConnection,
  probeMismatches,
  selectDefinitions,
} from "./lib/deferred-indexes.mjs"
import {
  budgetRefusal,
  checkedCount,
  checkedMemory,
  describeProjection,
  formatDuration,
  progressLine,
  projectScanSeconds,
  samplePercent,
} from "./lib/deferred-index-progress.mjs"

const __dirname = dirname(fileURLToPath(import.meta.url))
const FILE = process.env.DEFERRED_INDEXES_FILE
  || resolve(__dirname, "..", "..", "supabase", "deferred-indexes", "file-name-indexes.sql")
const args = process.argv.slice(2)
const DRY_RUN = !args.includes("--build")
const CONNECT_SECONDS = 120

const log = (line = "") => process.stdout.write(`${line}\n`)
const inActions = process.env.GITHUB_ACTIONS === "true"
const warn = (message) => log(inActions ? `::warning::${message}` : `WARNING: ${message}`)
const writeSummary = (lines) => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`)
}

function fail(message) {
  log(inActions ? `::error::${message}` : `ERROR: ${message}`)
  process.exit(2)
}

const SUPABASE_API = "https://api.supabase.com"

/** Whether a TCP connection to host:port opens within the time (the CLI's test for the direct host). */
export function tcpReachable(host, port, timeoutMs = 5_000) {
  return new Promise((done) => {
    const socket = tcpConnect({ host, port })
    const finish = (ok) => { socket.destroy(); done(ok) }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once("connect", () => finish(true))
    socket.once("error", () => finish(false))
  })
}

/**
 * The connection to a Supabase project, as the CLI's `db push` makes it: the
 * database host when it answers (it has IPv6 only; a GitHub runner has none),
 * else the project's pooler in session mode; a temporary login role from the
 * Management API, its password masked before anything else is printed. TLS
 * without certificate verification, as the CLI connects.
 */
export async function supabaseConnection({ ref, token, fetchImpl = fetch, reachable = tcpReachable, mask = (s) => { if (inActions) log(`::add-mask::${s}`) }, say = log }) {
  if (!/^[a-z]{20}$/.test(ref ?? "")) throw new Error("SUPABASE_PROJECT_REF is not a project ref")
  if (!token) throw new Error("SUPABASE_ACCESS_TOKEN is not set")
  const api = async (method, path, body) => {
    const res = await fetchImpl(`${SUPABASE_API}/v1/projects/${ref}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`the Management API answered ${res.status} to ${method} ${path}: ${text.slice(0, 300)}`)
    return JSON.parse(text)
  }
  const direct = `db.${ref}.supabase.co`
  let target
  if (await reachable(direct, 5432)) {
    target = { host: direct, port: 5432, database: "postgres", userSuffix: "", options: null }
    say("connecting directly to the database host")
  } else {
    target = poolerConnection(await api("GET", "/config/database/pooler"), ref)
    say(`connecting through the pooler in session mode (port 5432)${target.options ? ", with its options" : ""}`)
  }
  const role = loginRole(await api("POST", "/cli/login-role", { read_only: false }))
  mask(role.password)
  say(`temporary role ${role.role}${role.ttlSeconds === null ? "" : ` (it expires after ${role.ttlSeconds}s; a session opened before then stays open)`}`)
  return {
    host: target.host,
    port: target.port,
    database: target.database,
    user: `${role.role}${target.userSuffix}`,
    password: role.password,
    ...(target.options ? { options: target.options } : {}),
    ssl: { rejectUnauthorized: false },
  }
}

/**
 * A session, retried while a fresh login reaches the pooler. Exits the run
 * when it cannot be had, or throws instead with `orThrow` (the read-only
 * session, which the run can do without). `queryTimeoutMs` bounds every query
 * on the client side too: statement_timeout cannot end a query whose server
 * is gone.
 */
async function connect(pg, base, applicationName = "build-deferred-indexes", { orThrow = false, queryTimeoutMs = 0 } = {}) {
  const config = {
    ...base,
    application_name: applicationName,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    ...(queryTimeoutMs > 0 ? { query_timeout: queryTimeoutMs } : {}),
  }
  // A temporary login role reaches the pooler a few seconds after it is made:
  // retry for a while (the CLI does the same), printing each refusal.
  const deadline = Date.now() + CONNECT_SECONDS * 1000
  for (let attempt = 1, wait = 2_000; ; attempt++, wait = Math.min(wait * 2, 20_000)) {
    const client = new pg.Client(config)
    try {
      await client.connect()
      // A connection that drops while idle is reported by the next query, not
      // thrown from an event the process would crash on.
      client.on("error", (err) => log(`the connection reported: ${err instanceof Error ? err.message : String(err)}`))
      return client
    } catch (err) {
      try { await client.end() } catch { /* ignore */ }
      const message = err instanceof Error ? err.message : String(err)
      if (Date.now() + wait > deadline) {
        if (orThrow) throw new Error(`could not connect after ${attempt} attempts: ${message}`)
        fail(`could not connect after ${attempt} attempts: ${message}`)
      }
      log(`connect attempt ${attempt} failed (${message}); retrying in ${wait / 1000}s`)
      await new Promise((r) => setTimeout(r, wait))
    }
  }
}

async function readStates(client, definitions) {
  const { rows } = await client.query(
    `SELECT c.relname AS name, c.relkind, t.relname AS table_name, tn.nspname AS table_schema,
            i.indisvalid, i.indisready, i.indisunique, am.amname,
            pg_get_expr(i.indexprs, i.indrelid) AS expr, pg_get_expr(i.indpred, i.indrelid) AS pred
       FROM pg_class AS c
       JOIN pg_namespace AS n ON n.oid = c.relnamespace
       LEFT JOIN pg_index AS i ON i.indexrelid = c.oid
       LEFT JOIN pg_class AS t ON t.oid = i.indrelid
       LEFT JOIN pg_namespace AS tn ON tn.oid = t.relnamespace
       LEFT JOIN pg_am AS am ON am.oid = c.relam
      WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
    [definitions.map((d) => d.name)],
  )
  const byName = new Map(rows.map((r) => [r.name, r]))
  return new Map(definitions.map((d) => [d.name, indexState(d, byName.get(d.name) ?? null)]))
}

/**
 * Every other session building an index anywhere in this database: a row of
 * pg_stat_progress_create_index, whose table is NULL when this role may not
 * read other sessions' statistics (the row itself is always there). Any one
 * stops the run.
 */
async function otherBuilds(client) {
  const { rows } = await client.query(
    `SELECT p.pid, p.command, p.phase, p.relid::regclass::text AS tbl
       FROM pg_stat_progress_create_index AS p
      WHERE p.pid <> pg_backend_pid() AND p.datid = (SELECT oid FROM pg_database WHERE datname = current_database())`,
  )
  return rows.map((r) => `pid ${r.pid} (${r.command ?? "an index build"}${r.tbl ? ` on ${r.tbl}` : ", table not visible to this role"}${r.phase ? `, ${r.phase}` : ""})`)
}

/** Other sessions holding SHARE UPDATE EXCLUSIVE on a table (a build, a VACUUM, an ANALYZE, a DROP INDEX CONCURRENTLY). */
async function shareUpdateHolders(client, table) {
  const { rows } = await client.query(
    `SELECT l.pid FROM pg_locks AS l
      WHERE l.locktype = 'relation' AND l.relation = to_regclass($1) AND l.mode = 'ShareUpdateExclusiveLock'
        AND l.granted AND l.pid <> pg_backend_pid()`,
    [`public.${table}`],
  )
  return rows.map((r) => r.pid)
}

/**
 * The second session: read-only, its own statement_timeout and a short
 * lock_timeout (a sample never queues behind DDL), JIT off (its compile time
 * would be scaled up with the sample's), the tables' owner, every query also
 * bounded on the client side. Opened right after the first (a temporary login
 * role's password stops working minutes after it is made; an open session
 * stays). Null, with a warning, when it cannot be had: the run goes on without
 * estimates and without progress.
 */
async function openWatch(pg, base, role, sampleSeconds) {
  let watch = null
  try {
    watch = await connect(pg, base, "build-deferred-indexes (watch)", { orThrow: true, queryTimeoutMs: (sampleSeconds + 30) * 1000 })
    if (role) await watch.query(`SET SESSION ROLE ${role}`)
    await watch.query("SET default_transaction_read_only = on")
    await watch.query(`SET statement_timeout = '${sampleSeconds}s'`)
    await watch.query("SET lock_timeout = '5s'")
    await watch.query("SET jit = off")
    return watch
  } catch (err) {
    if (watch) { try { await watch.end() } catch { /* ignore */ } }
    warn(`no read-only second session (${err instanceof Error ? err.message : String(err)}): no estimates and no progress readings from it`)
    return null
  }
}

/**
 * The index's function on a sample of its table, timed on the server, and
 * the whole scan it projects. The sample reads the rows the index covers
 * (its condition) with the file's own expression; the session is read-only.
 */
export async function estimateScan(watch, d, timeoutSeconds) {
  const { rows: [stats] } = await watch.query(
    "SELECT reltuples::float8 AS reltuples, relpages::float8 AS relpages FROM pg_class WHERE oid = to_regclass($1)",
    [`public.${d.table}`],
  )
  const percent = samplePercent(stats ?? {})
  const where = d.predicate ? ` WHERE ${d.predicate}` : ""
  try {
    const { rows: [plan] } = await watch.query(
      `EXPLAIN (ANALYZE, FORMAT JSON) SELECT count(*), sum(cardinality(public.named_file_tokens(${d.args}))) FROM public.${d.table} TABLESAMPLE SYSTEM (${percent})${where}`,
    )
    const root = plan["QUERY PLAN"][0]
    const sampleSeconds = Number(root["Execution Time"]) / 1000
    const sampled = root.Plan?.Plans?.[0]?.["Actual Rows"] ?? null
    return { percent, rows: stats?.reltuples ?? null, sampled, sampleSeconds, ...projectScanSeconds({ sampleSeconds, percent }) }
  } catch (err) {
    if (err && err.code === "57014") {
      return { percent, rows: stats?.reltuples ?? null, sampled: null, sampleSeconds: timeoutSeconds, ...projectScanSeconds({ sampleSeconds: timeoutSeconds, percent, timedOut: true }) }
    }
    throw err
  }
}

/** Transactions open longer than 5 minutes: a build waits for each one's snapshot or lock. */
async function longTransactions(watch) {
  const { rows } = await watch.query(
    `SELECT pid, application_name, state, extract(epoch FROM now() - xact_start)::float8 AS seconds
       FROM pg_stat_activity
      WHERE xact_start < now() - interval '5 minutes' AND pid <> pg_backend_pid()
      ORDER BY xact_start
      LIMIT 5`,
  )
  return rows.map((r) => `pid ${r.pid} (${r.state ?? "unknown"}, open ${formatDuration(r.seconds)}${r.application_name ? `, ${r.application_name}` : ""})`)
}

const REOPEN_ATTEMPTS = 5

/**
 * Reads the build's progress every `everySeconds` on the read-only session
 * (`watchRef.current`) and prints it. When the build's server session is
 * gone, destroys the build's socket so the waiting query fails now instead of
 * at the job's limit, and says why through `onGone`. When a reading fails
 * (its own server gone too, or the client-side limit), the read-only session
 * is dropped and `reopen` makes a new one on the next reading, with a fresh
 * login; after REOPEN_ATTEMPTS failed reopenings in a row, or with no
 * `reopen`, the readings stop and the build goes on. Returns the function
 * that stops the readings.
 */
export function watchBuild({ watchRef, reopen = null, client, buildPid, tag, everySeconds, say = log, onGone = () => {} }) {
  if (!watchRef.current && !reopen) return () => {}
  const started = Date.now()
  let busy = false
  let stopped = false
  let failedReopens = 0
  const stop = () => { stopped = true; clearInterval(timer) }
  const timer = setInterval(async () => {
    if (busy || stopped) return
    busy = true
    try {
      if (!watchRef.current) {
        say(`${tag}: reopening the read-only session`)
        watchRef.current = await reopen().catch((err) => {
          say(`${tag}: reopening failed (${err instanceof Error ? err.message : String(err)})`)
          return null
        })
        if (stopped) return
        if (!watchRef.current) {
          failedReopens++
          if (failedReopens >= REOPEN_ATTEMPTS) {
            say(`${tag}: the read-only session could not be reopened ${failedReopens} times; no more progress readings, the build goes on`)
            stop()
          }
          return
        }
        failedReopens = 0
      }
      const { rows } = await watchRef.current.query(
        `SELECT a.state, a.wait_event_type, a.wait_event,
                p.phase, p.blocks_done, p.blocks_total, p.tuples_done, p.tuples_total,
                p.lockers_done, p.lockers_total, p.current_locker_pid,
                l.state AS locker_state, l.application_name AS locker_application,
                extract(epoch FROM now() - l.xact_start)::float8 AS locker_xact_seconds
           FROM pg_stat_activity AS a
           LEFT JOIN pg_stat_progress_create_index AS p ON p.pid = a.pid
           LEFT JOIN pg_stat_activity AS l ON l.pid = p.current_locker_pid
          WHERE a.pid = $1`,
        [buildPid],
      )
      if (stopped) return
      const elapsed = (Date.now() - started) / 1000
      if (rows.length === 0) {
        const gone = `the build's server session (pid ${buildPid}) is gone after ${formatDuration(elapsed)}`
        say(`${tag}: ${gone}; no longer waiting for it`)
        stop()
        onGone(gone)
        client.connection?.stream?.destroy(new Error(`the build's server session (pid ${buildPid}) is gone`))
        return
      }
      say(`${tag}: ${progressLine(rows[0], elapsed)}`)
    } catch (err) {
      if (stopped) return
      const message = err instanceof Error ? err.message : String(err)
      const old = watchRef.current
      watchRef.current = null
      if (old) { old.end().catch(() => { /* already gone */ }) }
      if (reopen) {
        say(`${tag}: progress could not be read (${message}); the read-only session is reopened on the next reading`)
      } else {
        say(`${tag}: progress can no longer be read (${message}); the build goes on`)
        stop()
      }
    } finally {
      busy = false
    }
  }, everySeconds * 1000)
  return stop
}

const fmt = (seconds) => (seconds === null ? "" : `${seconds.toFixed(1)}s`)

async function main() {
  let definitions
  try {
    definitions = selectDefinitions(parseDeferredIndexFile(readFileSync(FILE, "utf8")), process.env.ONLY)
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err))
  }
  const unknown = args.filter((a) => a !== "--build")
  if (unknown.length > 0) fail(`unknown argument: ${unknown.join(" ")} (the only one is --build)`)
  const buildLockTimeout = checkedLockTimeout(process.env.BUILD_LOCK_TIMEOUT || "15min")
  if (!buildLockTimeout) fail(`BUILD_LOCK_TIMEOUT must be a number above 0 with an optional ms, s or min unit, got: ${process.env.BUILD_LOCK_TIMEOUT}`)
  const dropLockTimeout = checkedLockTimeout(process.env.DROP_LOCK_TIMEOUT || "10s")
  if (!dropLockTimeout) fail(`DROP_LOCK_TIMEOUT must be a number above 0 with an optional ms, s or min unit, got: ${process.env.DROP_LOCK_TIMEOUT}`)
  const viaSupabase = Boolean(process.env.SUPABASE_PROJECT_REF)
  const wantedRole = process.env.SET_ROLE || (viaSupabase ? "postgres" : "")
  const role = wantedRole ? checkedIdentifier(wantedRole) : null
  if (wantedRole && !role) fail(`SET_ROLE is not a plain role name: ${wantedRole}`)
  const maxMinutes = process.env.MAX_BUILD_MINUTES ? checkedCount(process.env.MAX_BUILD_MINUTES) : null
  if (process.env.MAX_BUILD_MINUTES && !maxMinutes) fail(`MAX_BUILD_MINUTES must be a whole number of minutes above 0, got: ${process.env.MAX_BUILD_MINUTES}`)
  const memory = process.env.MAINTENANCE_WORK_MEM ? checkedMemory(process.env.MAINTENANCE_WORK_MEM) : null
  if (process.env.MAINTENANCE_WORK_MEM && !memory) fail(`MAINTENANCE_WORK_MEM must be a number above 0 with a kB, MB or GB unit, at most 2GB, got: ${process.env.MAINTENANCE_WORK_MEM}`)
  const progressSeconds = checkedCount(process.env.PROGRESS_SECONDS || "60")
  if (!progressSeconds) fail(`PROGRESS_SECONDS must be a whole number of seconds above 0, got: ${process.env.PROGRESS_SECONDS}`)
  const sampleTimeout = checkedCount(process.env.SAMPLE_SECONDS || "120")
  if (!sampleTimeout) fail(`SAMPLE_SECONDS must be a whole number of seconds above 0, got: ${process.env.SAMPLE_SECONDS}`)
  // The run's own clock, against MAX_BUILD_MINUTES: from the process's start.
  const leftSeconds = () => (maxMinutes === null ? null : maxMinutes * 60 - process.uptime())

  let base = process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {}
  if (viaSupabase) {
    try {
      base = await supabaseConnection({ ref: process.env.SUPABASE_PROJECT_REF, token: process.env.SUPABASE_ACCESS_TOKEN })
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err))
    }
  }
  const { default: pg } = await import("pg")
  const client = await connect(pg, base)
  // The read-only second session, opened while the login is fresh; reopened
  // with a fresh login (a Supabase project's temporary role expires) when a
  // reading fails during a build.
  const watchRef = { current: await openWatch(pg, base, role, sampleTimeout) }
  const reopenWatch = async () => {
    const fresh = viaSupabase
      ? await supabaseConnection({ ref: process.env.SUPABASE_PROJECT_REF, token: process.env.SUPABASE_ACCESS_TOKEN })
      : base
    return openWatch(pg, fresh, role, sampleTimeout)
  }
  // One session for the whole run. Settings are statements, never startup
  // options: a pooler connection uses `options` for its own routing.
  if (role) await client.query(`SET SESSION ROLE ${role}`)
  await client.query("SET statement_timeout = 0")
  if (memory) await client.query(`SET maintenance_work_mem = '${memory}'`)
  // Reads and the DROP run under the short timeout; each build switches to
  // the long one and back.
  await client.query(`SET lock_timeout = '${dropLockTimeout}'`)
  const { rows: [session] } = await client.query(
    `SELECT session_user::text AS session_user, current_user::text AS current_user,
            current_setting('statement_timeout') AS statement_timeout, current_setting('lock_timeout') AS lock_timeout,
            current_setting('maintenance_work_mem') AS maintenance_work_mem, pg_backend_pid() AS pid,
            current_setting('server_version') AS server_version, pg_is_in_recovery() AS replica,
            (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
              OR pg_has_role(current_user, 'pg_read_all_stats', 'USAGE') AS sees_other_sessions`,
  )
  log(`session: ${session.session_user} as ${session.current_user}, Postgres ${session.server_version}`)
  log(`statement_timeout = ${session.statement_timeout}; lock_timeout ${dropLockTimeout} around a DROP, ${buildLockTimeout} around a build${DRY_RUN ? "; dry run (nothing is built; --build builds)" : ""}`)
  log(`maintenance_work_mem = ${session.maintenance_work_mem}${memory ? " (MAINTENANCE_WORK_MEM)" : " (the database's own)"}; ${maxMinutes === null ? "no time limit" : `MAX_BUILD_MINUTES = ${maxMinutes}`}; progress every ${progressSeconds}s`)
  if (session.replica) fail("this database is a read replica")
  if (session.statement_timeout !== "0") fail(`statement_timeout is ${session.statement_timeout}, not 0`)
  if (session.sees_other_sessions) {
    log(`${session.current_user} can see other sessions' index builds (which table, which phase)`)
  } else {
    warn(`${session.current_user} cannot see which table another session's index build is on (it lacks pg_read_all_stats); such a build still stops the run, but is reported without its table`)
  }
  const warnings = session.sees_other_sessions ? [] : [`${session.current_user} cannot see other sessions' index builds in full (no pg_read_all_stats)`]

  // Another session building an index (a build an earlier run left running
  // when it lost its connection, among others) stops the whole run.
  const running = await otherBuilds(client)
  if (running.length > 0) {
    warn(`another session is building an index: ${running.join("; ")}. ${DRY_RUN ? "A run with --build would stop here" : "Stopping: nothing is built or dropped"} until it finishes or is cancelled (pg_cancel_backend).`)
    warnings.push(`another session is building an index: ${running.join("; ")}`)
    if (!DRY_RUN) {
      writeSummary([`## Deferred file-name indexes`, "", `**Stopped before building anything:** another session is building an index (${running.join("; ")}). Let it finish or cancel it, then run again.`, ""])
      try { await client.end() } catch { /* ignore */ }
      if (watchRef.current) { try { await watchRef.current.end() } catch { /* ignore */ } }
      return 1
    }
  }

  // The database's own lookup must ask each place with exactly its definition.
  const { rows: [fn] } = await client.query(
    "SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.file_tokens_named_anywhere(text[])')",
  )
  if (!fn) fail("public.file_tokens_named_anywhere(text[]) is not on this database: apply the migrations first")
  const places = new Map(lookupPlaces(fn.prosrc).map((p) => [p.table, p]))
  const refused = new Map(definitions.map((d) => [d.name, probeMismatches(d, places.get(d.table) ?? null)]))

  const states = await readStates(client, definitions)

  // What each build will take, from a sample, before anything is built; and
  // the long transactions a build would wait for.
  const estimates = new Map()
  const watch = watchRef.current
  if (watch) {
    try {
      const open = await longTransactions(watch)
      if (open.length > 0) {
        warn(`transactions open longer than 5 minutes (a build waits for them): ${open.join("; ")}`)
        warnings.push(`transactions open longer than 5 minutes: ${open.join("; ")}`)
      } else {
        log("no transaction has been open longer than 5 minutes")
      }
    } catch (err) {
      log(`open transactions could not be read: ${err instanceof Error ? err.message : String(err)}`)
    }
    const toEstimate = definitions.filter((d) => ["missing", "invalid"].includes(states.get(d.name).state) && refused.get(d.name).length === 0)
    if (toEstimate.length > 0) {
      log("")
      log(`estimates (each index's function on a sample of its table; the scan alone, GIN's own work comes on top):`)
    }
    for (const d of toEstimate) {
      try {
        const e = await estimateScan(watch, d, sampleTimeout)
        estimates.set(d.name, e)
        const rows = e.rows !== null && e.rows > 0 ? `${Math.round(e.rows)} rows in the table` : "rows unknown"
        log(`  ${d.name} on ${d.table}: ${describeProjection(e)} (${e.lowerBound ? `a ${e.percent}% sample was still running at ${e.sampleSeconds}s` : `${e.sampled ?? "?"} rows of a ${e.percent}% sample in ${e.sampleSeconds.toFixed(2)}s`}; ${rows})`)
      } catch (err) {
        log(`  ${d.name} on ${d.table}: no estimate (${err instanceof Error ? err.message : String(err)})`)
      }
    }
  }
  const projectionOf = (d) => estimates.get(d.name) ?? { seconds: null, lowerBound: false }
  // Cheapest first: the estimated builds in ascending order of their scan,
  // then the rest in the file's order. A large build that runs past its
  // estimate then holds up nothing smaller behind it.
  const fileOrder = new Map(definitions.map((d, n) => [d.name, n]))
  definitions = [...definitions].sort((a, b) => {
    const ea = estimates.get(a.name)?.seconds ?? null
    const eb = estimates.get(b.name)?.seconds ?? null
    if (ea !== null && eb !== null && ea !== eb) return ea - eb
    if ((ea === null) !== (eb === null)) return ea === null ? 1 : -1
    return fileOrder.get(a.name) - fileOrder.get(b.name)
  })
  let plannedSeconds = 0

  log("")
  log(`${definitions.length} index${definitions.length === 1 ? "" : "es"} of ${FILE.replace(/^.*\/supabase\//, "supabase/")}:`)
  const results = []
  let i = 0
  let lost = null
  let stopped = null
  for (const d of definitions) {
    i++
    const tag = `[${i}/${definitions.length}] ${d.name} on ${d.table}`
    if (lost || stopped) {
      results.push({ d, before: states.get(d.name).state, after: "not run", seconds: null, note: lost ? `the connection was lost: ${lost}` : stopped })
      continue
    }
    // Read again just before acting: an earlier build may have taken minutes.
    let before
    try {
      before = DRY_RUN ? states.get(d.name) : (await readStates(client, [d])).get(d.name)
    } catch (err) {
      lost = err instanceof Error ? err.message : String(err)
      log(`${tag}: not run, the connection was lost: ${lost}`)
      results.push({ d, before: states.get(d.name).state, after: "not run", seconds: null, note: `the connection was lost: ${lost}` })
      continue
    }
    const mismatch = refused.get(d.name)
    if (mismatch.length > 0) {
      log(`${tag}: refused, the lookup on this database asks it differently: ${mismatch.join("; ")}`)
      results.push({ d, before: before.state, after: "refused", seconds: null, note: mismatch.join("; ") })
      continue
    }
    if (before.state === "valid") {
      log(`${tag}: valid, already built`)
      results.push({ d, before: "valid", after: "valid", seconds: null, note: "" })
      continue
    }
    if (before.state === "differs") {
      log(`${tag}: ${before.state}, left as it is: ${before.detail}`)
      results.push({ d, before: before.state, after: before.state, seconds: null, note: before.detail })
      continue
    }
    if (DRY_RUN) {
      // In order, as a build would go: each against the time the earlier
      // ones are estimated to leave.
      const wholeRun = budgetRefusal({ projection: projectionOf(d), leftSeconds: maxMinutes === null ? null : maxMinutes * 60 - plannedSeconds })
      if (!wholeRun) plannedSeconds += projectionOf(d).seconds ?? 0
      const action = wholeRun
        ? `would not start it, ${wholeRun.replace(/^not started: /, "")}`
        : `${before.state === "invalid" ? `would drop the INVALID index (${before.detail}) and build it` : "would build it"}${estimates.has(d.name) ? ` (scan ${describeProjection(projectionOf(d))})` : ""}`
      log(`${tag}: ${before.state}, ${action}`)
      results.push({ d, before: before.state, after: before.state, seconds: null, note: action })
      continue
    }
    // Checked again before each index: a build another session started while
    // this run was busy stops the rest of the run.
    let busy
    try {
      busy = await otherBuilds(client)
    } catch (err) {
      lost = err instanceof Error ? err.message : String(err)
      results.push({ d, before: before.state, after: "not run", seconds: null, note: `the connection was lost: ${lost}` })
      continue
    }
    if (busy.length > 0) {
      stopped = `another session is building an index: ${busy.join("; ")}`
      log(`${tag}: not run, ${stopped}`)
      results.push({ d, before: before.state, after: "not run", seconds: null, note: stopped })
      continue
    }
    // A build projected past the time this run has left is not started (its
    // INVALID leftover, if any, is left for a run that has the time).
    const refusal = budgetRefusal({ projection: projectionOf(d), leftSeconds: leftSeconds() })
    if (refusal) {
      log(`${tag}: not run, ${refusal}`)
      results.push({ d, before: before.state, after: "not run", seconds: null, note: refusal })
      continue
    }
    const started = process.hrtime.bigint()
    let error = null
    let skipped = null
    let gone = null
    try {
      if (before.state === "invalid") {
        // Only ever an INVALID index of this name on its own table, read again
        // just before: never a valid one, never another name, and never while
        // another session holds SHARE UPDATE EXCLUSIVE on the table (a build or
        // a drop of its own may still be running there).
        const again = (await readStates(client, [d])).get(d.name)
        if (again.state !== "invalid") throw new Error(`expected an INVALID leftover to drop, found ${again.state}`)
        const holders = await shareUpdateHolders(client, d.table)
        if (holders.length > 0) {
          skipped = `not dropped: another session holds SHARE UPDATE EXCLUSIVE on ${d.table} (pid ${holders.join(", ")})`
        } else {
          log(`${tag}: dropping the INVALID index left by an interrupted build (${before.detail})`)
          await client.query(`DROP INDEX CONCURRENTLY IF EXISTS public.${d.name}`)
        }
      }
      if (!skipped) {
        log(`${tag}: building...${estimates.has(d.name) ? ` (scan ${describeProjection(projectionOf(d))})` : ""}${watchRef.current ? "" : " (no read-only session now; one is tried at each progress reading)"}`)
        const stopWatching = watchBuild({ watchRef, reopen: reopenWatch, client, buildPid: session.pid, tag, everySeconds: progressSeconds, onGone: (why) => { gone = why } })
        try {
          await client.query(`SET lock_timeout = '${buildLockTimeout}'`)
          try {
            await client.query(d.statement)
          } finally {
            await client.query(`SET lock_timeout = '${dropLockTimeout}'`)
          }
        } finally {
          stopWatching()
        }
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    }
    const seconds = Number(process.hrtime.bigint() - started) / 1e9
    let after
    try {
      after = (await readStates(client, [d])).get(d.name)
    } catch (err) {
      lost = err instanceof Error ? err.message : String(err)
      after = { state: "unknown" }
    }
    const note = [
      skipped ?? "",
      gone ?? "",
      error ? `failed: ${error}` : "",
      after.state === "invalid" && !skipped ? "left INVALID; the next run drops it and builds it again" : "",
      lost ? `the connection was lost: ${lost}` : "",
    ].filter(Boolean).join("; ")
    log(`${tag}: ${after.state} after ${fmt(seconds)}${note ? `, ${note}` : ""}`)
    results.push({ d, before: before.state, after: after.state, seconds, note })
  }
  try { await client.end() } catch { /* already gone */ }
  if (watchRef.current) { try { await watchRef.current.end() } catch { /* already gone */ } }

  const notValid = results.filter((r) => r.after !== "valid")
  const count = (state) => results.filter((r) => r.after === state).length
  const breakdown = ["missing", "invalid", "refused", "differs", "not run", "unknown"]
    .map((state) => [state, count(state)]).filter(([, n]) => n > 0).map(([state, n]) => `${n} ${state}`).join(", ")
  const headline = `${results.length - notValid.length} of ${results.length} valid${notValid.length > 0 ? `; ${notValid.length} not valid (${breakdown})` : ""}${DRY_RUN ? " (dry run)" : ""}`
  log("")
  log(headline)
  for (const r of notValid) log(`  not valid: ${r.d.name} (${r.after})${r.note ? `: ${r.note}` : ""}`)
  if (DRY_RUN && notValid.length > 0) warn(`dry run: ${notValid.length} of ${results.length} deferred indexes are not valid (${breakdown}); see the step summary`)

  writeSummary([
    `## Deferred file-name indexes${DRY_RUN ? " (dry run)" : ""}`,
    "",
    `**${headline}.**`,
    "",
    ...warnings.map((w) => `> Warning: ${w}.`),
    ...(warnings.length > 0 ? [""] : []),
    `statement_timeout ${session.statement_timeout}; lock_timeout ${dropLockTimeout} around a DROP, ${buildLockTimeout} around a build; maintenance_work_mem ${session.maintenance_work_mem}; ${maxMinutes === null ? "no time limit" : `MAX_BUILD_MINUTES ${maxMinutes}`}.`,
    "",
    "| Index | Table | Before | After | Seconds | Projected scan | Note |",
    "|---|---|---|---|---|---|---|",
    ...results.map((r) => `| \`${r.d.name}\` | \`${r.d.table}\` | ${r.before} | ${r.after} | ${fmt(r.seconds)} | ${estimates.has(r.d.name) ? describeProjection(projectionOf(r.d)) : ""} | ${r.note.replaceAll("|", "\\|")} |`),
    "",
  ])
  if (DRY_RUN) return 0
  if (notValid.length > 0 && inActions) log(`::error::${notValid.length} of ${results.length} deferred indexes are not valid; see the step summary`)
  return notValid.length > 0 ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code), (err) => fail(err instanceof Error ? err.message : String(err)))
}
