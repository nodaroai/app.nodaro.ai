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

async function connect(pg, base) {
  const config = {
    ...base,
    application_name: "build-deferred-indexes",
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    connectionTimeoutMillis: 15_000,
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
      if (Date.now() + wait > deadline) fail(`could not connect after ${attempt} attempts: ${message}`)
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
  // One session for the whole run. Settings are statements, never startup
  // options: a pooler connection uses `options` for its own routing.
  if (role) await client.query(`SET SESSION ROLE ${role}`)
  await client.query("SET statement_timeout = 0")
  // Reads and the DROP run under the short timeout; each build switches to
  // the long one and back.
  await client.query(`SET lock_timeout = '${dropLockTimeout}'`)
  const { rows: [session] } = await client.query(
    `SELECT session_user::text AS session_user, current_user::text AS current_user,
            current_setting('statement_timeout') AS statement_timeout, current_setting('lock_timeout') AS lock_timeout,
            current_setting('server_version') AS server_version, pg_is_in_recovery() AS replica,
            (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
              OR pg_has_role(current_user, 'pg_read_all_stats', 'USAGE') AS sees_other_sessions`,
  )
  log(`session: ${session.session_user} as ${session.current_user}, Postgres ${session.server_version}`)
  log(`statement_timeout = ${session.statement_timeout}; lock_timeout ${dropLockTimeout} around a DROP, ${buildLockTimeout} around a build${DRY_RUN ? "; dry run (nothing is built; --build builds)" : ""}`)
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
      const action = before.state === "invalid" ? `would drop the INVALID index (${before.detail}) and build it` : "would build it"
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
    const started = process.hrtime.bigint()
    let error = null
    let skipped = null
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
        log(`${tag}: building...`)
        await client.query(`SET lock_timeout = '${buildLockTimeout}'`)
        try {
          await client.query(d.statement)
        } finally {
          await client.query(`SET lock_timeout = '${dropLockTimeout}'`)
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
      error ? `failed: ${error}` : "",
      after.state === "invalid" && !skipped ? "left INVALID; the next run drops it and builds it again" : "",
      lost ? `the connection was lost: ${lost}` : "",
    ].filter(Boolean).join("; ")
    log(`${tag}: ${after.state} after ${fmt(seconds)}${note ? `, ${note}` : ""}`)
    results.push({ d, before: before.state, after: after.state, seconds, note })
  }
  try { await client.end() } catch { /* already gone */ }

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
    `statement_timeout ${session.statement_timeout}; lock_timeout ${dropLockTimeout} around a DROP, ${buildLockTimeout} around a build.`,
    "",
    "| Index | Table | Before | After | Seconds | Note |",
    "|---|---|---|---|---|---|",
    ...results.map((r) => `| \`${r.d.name}\` | \`${r.d.table}\` | ${r.before} | ${r.after} | ${fmt(r.seconds)} | ${r.note.replaceAll("|", "\\|")} |`),
    "",
  ])
  if (DRY_RUN) return 0
  if (notValid.length > 0 && inActions) log(`::error::${notValid.length} of ${results.length} deferred indexes are not valid; see the step summary`)
  return notValid.length > 0 ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code), (err) => fail(err instanceof Error ? err.message : String(err)))
}
