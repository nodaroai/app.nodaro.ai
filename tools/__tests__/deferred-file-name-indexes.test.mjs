// tools/__tests__/deferred-file-name-indexes.test.mjs
// The file-name indexes the migrations defer are built outside them
// (supabase/deferred-indexes/file-name-indexes.sql, by
// backend/scripts/build-deferred-indexes.mjs, from the Build Deferred Indexes
// workflow). This holds:
//   1. the file to the lookup: one definition per deferred place (a place the
//      newest `file_tokens_named_anywhere` asks whose index no migration
//      builds), none for any other place, each exactly its place's two probes
//      (arguments and status condition), so the planner can use it;
//   2. that nothing builds them inside a transaction or without CONCURRENTLY:
//      the file, the runner and the workflow;
//   3. that `supabase db push` (and every other migration path) never reads
//      the file;
//   4. the workflow's guards: manual only, main only, never a failing check;
//   5. the connection the runner makes to a Supabase project, the CLI's way.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import {
  canonicalPredicate,
  checkedLockTimeout,
  definitionProblems,
  loginRole,
  lookupPlaces,
  migrationBuiltTables,
  newestLookupMigration,
  parseDeferredIndexFile,
  poolerConnection,
  selectDefinitions,
} from "../../backend/scripts/lib/deferred-indexes.mjs"
import { estimateScan, supabaseConnection, watchBuild } from "../../backend/scripts/build-deferred-indexes.mjs"

const root = new URL("../../", import.meta.url)
const read = (p) => readFileSync(new URL(p, root), "utf8")
const FILE = "supabase/deferred-indexes/file-name-indexes.sql"
const RUNNER = "backend/scripts/build-deferred-indexes.mjs"
const WORKFLOW = ".github/workflows/build-deferred-indexes.yml"

const migrations = readdirSync(new URL("supabase/migrations/", root))
  .filter((name) => /^\d{3}_.*\.sql$/.test(name))
  .map((name) => ({ name, text: read(`supabase/migrations/${name}`) }))
const lookup = newestLookupMigration(migrations)
const places = lookupPlaces(lookup.text)
const built = migrationBuiltTables(migrations.map((m) => m.text))
const definitions = parseDeferredIndexFile(read(FILE))

// The body of every `run: |` block of a workflow (the lines indented past it).
function runBlocks(yaml) {
  const lines = yaml.split("\n")
  const blocks = []
  lines.forEach((line, i) => {
    const m = /^( *)(?:- )?run: \|$/.exec(line)
    if (!m) return
    const body = []
    for (let j = i + 1; j < lines.length && (lines[j].trim() === "" || lines[j].search(/\S/) > m[1].length); j++) body.push(lines[j])
    blocks.push(body.join("\n"))
  })
  return blocks
}

// Code only: comment lines (SQL, JS, YAML) say what the code never does.
const code = (text) => text.split("\n").filter((l) => !/^\s*(--|\/\/|\*|\/\*|#)/.test(l)).join("\n")

test("the lookup's places are read off its newest definition: 57, seven of them indexed by a migration (800 to 806)", () => {
  assert.ok(lookup, "no migration defines file_tokens_named_anywhere")
  assert.equal(places.length, 57)
  assert.equal(new Set(places.map((p) => p.table)).size, 57)
  // Jobs, runs and app runs keep their file names beside them (884 to 886):
  // no place of the lookup, so no index here either.
  assert.deepEqual(places.filter((p) => ["jobs", "workflow_executions", "app_runs"].includes(p.table)), [])
  assert.deepEqual(places.filter((p) => p.heading !== p.table), [])
  assert.deepEqual([...built].sort(), [
    "community_listing_snapshots", "community_listings", "published_apps", "workflow_history",
    "workflow_templates", "workflow_view_links", "workflows",
  ])
  assert.deepEqual([...built].filter((t) => !places.some((p) => p.table === t)), [], "a migration indexes a place the lookup does not ask")
})

test("one definition per deferred place, none for any other, each exactly its place's two probes", () => {
  assert.deepEqual(definitionProblems(definitions, places, built), [])
  assert.equal(definitions.length, places.length - built.size)
  assert.equal(definitions.length, 50)
})

test("no place's index has a condition now (only jobs and runs had one, and they are no longer places); a condition still reads as Postgres prints it", () => {
  assert.deepEqual(definitions.filter((d) => d.predicate !== null), [])
  assert.equal(canonicalPredicate("status NOT IN ('pending', 'queued')"), "(status <> ALL (ARRAY['pending'::text, 'queued'::text]))")
})

test("assets is defined as 866 asks it, with the companions column, under the name 866 gives it", () => {
  const assets = definitions.find((d) => d.table === "assets")
  assert.equal(assets.name, "idx_assets_named_file_tokens")
  assert.equal(assets.args, "ARRAY[metadata, companions], ARRAY[r2_key, r2_url]")
})

test("the comparison catches drift: a changed argument, an added condition, a missing or an extra definition", () => {
  const assets = definitions.find((d) => d.table === "assets")
  const changed = definitions.map((d) => (d === assets ? { ...d, args: d.args.replace("r2_key, ", "") } : d))
  assert.match(definitionProblems(changed, places, built).join("\n"), /^assets: the lookup asks named_file_tokens/m)
  const added = definitions.map((d) => (d === assets ? { ...d, predicate: "status NOT IN ('a')" } : d))
  assert.match(definitionProblems(added, places, built).join("\n"), /assets: the lookup's condition is none, the definition's is status NOT IN/)
  assert.deepEqual(definitionProblems(definitions.filter((d) => d !== assets), places, built), ["assets: a deferred place with no definition"])
  const dropped = [...definitions, { name: "idx_jobs_named_file_tokens", table: "jobs", args: "ARRAY[input_data], ARRAY[]::text[]", predicate: null }]
  assert.deepEqual(definitionProblems(dropped, places, built), ["the lookup does not ask jobs"])
  const extra = [...definitions, { name: "idx_workflows_named_file_tokens", table: "workflows", args: places.find((p) => p.table === "workflows").args, predicate: null }]
  assert.deepEqual(definitionProblems(extra, places, built), ["workflows: a migration builds idx_workflows_named_file_tokens; it is not deferred"])
  const stray = [...definitions, { name: "idx_nowhere_named_file_tokens", table: "nowhere", args: "ARRAY[x]", predicate: null }]
  assert.deepEqual(definitionProblems(stray, places, built), ["the lookup does not ask nowhere"])
})

test("the file holds CREATE INDEX CONCURRENTLY IF NOT EXISTS statements and nothing else", () => {
  const sql = code(read(FILE))
  assert.doesNotMatch(sql, /\b(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|SET\s+LOCAL|DROP|ALTER|DO)\b/i)
  assert.equal((sql.match(/CREATE\s+INDEX/gi) ?? []).length, definitions.length)
  assert.equal((sql.match(/CREATE\s+INDEX\s+CONCURRENTLY\s+IF\s+NOT\s+EXISTS/gi) ?? []).length, definitions.length)
  for (const bad of [
    "CREATE INDEX IF NOT EXISTS idx_jobs_named_file_tokens ON public.jobs USING gin (public.named_file_tokens(ARRAY[a], ARRAY[]::text[]));",
    "BEGIN; CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_jobs_named_file_tokens ON public.jobs USING gin (public.named_file_tokens(ARRAY[a], ARRAY[]::text[]));",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_other ON public.jobs USING gin (public.named_file_tokens(ARRAY[a], ARRAY[]::text[]));",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_jobs_named_file_tokens ON public.assets USING gin (public.named_file_tokens(ARRAY[a], ARRAY[]::text[]));",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_jobs_named_file_tokens ON public.jobs USING gin (public.named_file_tokens(ARRAY[a], ARRAY[]::text[])) WHERE status = 'x';",
    "DROP INDEX CONCURRENTLY idx_jobs_named_file_tokens;",
  ]) assert.throws(() => parseDeferredIndexFile(bad), undefined, bad)
})

test("the runner runs no transaction and no CREATE or DROP INDEX but CONCURRENTLY; its DDL is the file's statements", () => {
  const src = code(read(RUNNER))
  assert.doesNotMatch(src, /\b(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|SAVEPOINT|SET\s+LOCAL)\b/i)
  assert.doesNotMatch(src, /CREATE\s+(UNIQUE\s+)?INDEX(?!\s+CONCURRENTLY)/i)
  assert.doesNotMatch(src, /DROP\s+INDEX(?!\s+CONCURRENTLY\s+IF\s+EXISTS\s+public\.\$\{d\.name\})/i)
  assert.doesNotMatch(src.replaceAll("SHARE UPDATE EXCLUSIVE", ""), /\b(ALTER|REINDEX|TRUNCATE|DELETE|UPDATE|INSERT)\s/i)
  assert.match(src, /await client\.query\(d\.statement\)/, "the build is the file's own statement, verbatim")
  assert.match(src, /SET statement_timeout = 0/)
  // A dry run unless told --build; the build under its own lock_timeout, the
  // DROP and the reads under the short one; neither may be 0.
  assert.match(src, /const DRY_RUN = !args\.includes\("--build"\)/)
  assert.match(src, /SET lock_timeout = '\$\{buildLockTimeout\}'`\)\n\s+try \{\n\s+await client\.query\(d\.statement\)\n\s+\} finally \{\n\s+await client\.query\(`SET lock_timeout = '\$\{dropLockTimeout\}'/)
  assert.match(src, /process\.env\.BUILD_LOCK_TIMEOUT \|\| "15min"/)
  assert.match(src, /process\.env\.DROP_LOCK_TIMEOUT \|\| "10s"/)
  for (const zero of ["0", "0s", "00ms", "0min"]) assert.equal(checkedLockTimeout(zero), null, zero)
  for (const ok of ["10s", "15min", "500ms", "2"]) assert.equal(checkedLockTimeout(ok), ok)
  assert.equal(checkedLockTimeout("1 hour"), null)
  // Another session's index build stops the whole run, its table visible or not;
  // a DROP never runs while another session holds SHARE UPDATE EXCLUSIVE.
  assert.match(src, /FROM pg_stat_progress_create_index AS p\n\s+WHERE p\.pid <> pg_backend_pid\(\) AND p\.datid = /)
  assert.doesNotMatch(src, /relid IS NOT NULL/)
  assert.match(src, /mode = 'ShareUpdateExclusiveLock'/)
  assert.ok(src.indexOf("shareUpdateHolders(client, d.table)") < src.indexOf("DROP INDEX CONCURRENTLY IF EXISTS"), "the lock check comes before the drop")
  assert.match(src, /pg_read_all_stats/)
  assert.match(read(RUNNER), /^\/\/ @reads supabase\/deferred-indexes\/\*\*$/m)
})

test("an old index the lookup migration leaves in place (its table busy) is outside the runner: the file names none of the three, and the runner reads, drops and builds only the file's names", () => {
  const names = definitions.map((d) => d.name)
  for (const old of ["idx_jobs_named_file_tokens", "idx_workflow_executions_named_file_tokens", "idx_app_runs_named_file_tokens"]) {
    assert.ok(!names.includes(old), `${old} is not one of the file's indexes`)
    // The migration that switched the lookup off it drops it, and leaves it, never failing, when its table stays busy.
    assert.match(lookup.text, new RegExp(`'${old}'`), `the lookup migration drops ${old}`)
  }
  // A busy table and a deadlock (a try holding one table while it waits for another) each leave the index, never fail
  // the migration; the block sets its own lock timeout.
  assert.equal(code(lookup.text).match(/EXCEPTION WHEN lock_not_available OR deadlock_detected THEN/g)?.length, 2)
  assert.match(code(lookup.text), /BEGIN\n  [^\n]*\n?[^\n]*\n?[^\n]*\n?\s*PERFORM set_config\('lock_timeout', '2s', true\);/)
  // The runner's one read of index states asks only the file's names: an index of any other name is never read,
  // so never dropped or built (its only DROP is of an INVALID index of one of those names).
  assert.match(code(read(RUNNER)), /WHERE n\.nspname = 'public' AND c\.relname = ANY\(\$1::text\[\]\)`,\n\s+\[definitions\.map\(\(d\) => d\.name\)\]/)
})

test("ONLY selects by name and refuses a name the file does not define", () => {
  assert.equal(selectDefinitions(definitions, "").length, 50)
  assert.deepEqual(selectDefinitions(definitions, "idx_assets_named_file_tokens, idx_characters_named_file_tokens").map((d) => d.table), ["assets", "characters"])
  assert.throws(() => selectDefinitions(definitions, "idx_jobs_named_file_tokens"), /not an index this file defines/)
  assert.throws(() => selectDefinitions(definitions, "idx_workflows_named_file_tokens"), /not an index this file defines/)
  assert.throws(() => selectDefinitions(definitions, "idx_jobs_status"), /not an index this file defines/)
})

test("supabase db push and every other migration path never read supabase/deferred-indexes/", () => {
  // The CLI applies supabase/migrations/ only, and not its subdirectories
  // (pkg/migration/list.go ListLocalMigrations skips directories; MigrationsDir
  // is supabase/migrations). Seeds and declarative schemas come from config.
  assert.ok(!FILE.startsWith("supabase/migrations/"))
  assert.doesNotMatch(FILE.split("/").pop(), /^[0-9]+_.*\.sql$/, "not even a migration's file name")
  const config = read("supabase/config.toml")
  for (const key of ["schema_paths", "sql_paths"]) {
    const line = config.split("\n").find((l) => l.trim().startsWith(`${key} =`)) ?? ""
    assert.doesNotMatch(line, /deferred/, `config.toml ${key}`)
  }
  assert.doesNotMatch(config, /deferred-indexes/)
  // The self-host runner reads supabase/migrations/ only, and the image ships only that.
  assert.match(read("backend/scripts/run-migrations.mjs"), /resolve\(__dirname, "\.\.", "\.\.", "supabase", "migrations"\)/)
  assert.doesNotMatch(read("Dockerfile"), /deferred-indexes/)
  // The migrate jobs run plain `supabase db push` (no --include-seed, no path).
  for (const wf of ["ci.yml", "staging-migrate.yml"]) {
    for (const m of read(`.github/workflows/${wf}`).matchAll(/supabase db push[^\n]*/g)) {
      assert.doesNotMatch(m[0], /include-seed|deferred/, `${wf}: ${m[0]}`)
    }
  }
})

test("the after-build proof is not one of the behavioral proofs (those hold the chain alone), and CI runs it after them", () => {
  const proof = "supabase/tests/deferred-file-name-indexes.built.sql"
  assert.doesNotMatch(proof, /\.behavior\.sql$/)
  assert.match(read(proof), /ALL DEFERRED INDEX ASSERTIONS PASSED/)
  const ci = read(".github/workflows/ci.yml")
  const job = ci.slice(ci.indexOf("\n  migration-behavior:"), ci.indexOf("\n  chrome-i18n-coverage:"))
  const behavior = job.indexOf("supabase/tests/*.behavior.sql")
  const idempotent = job.indexOf("Re-apply the newest migration")
  const runner = job.indexOf(`node ${RUNNER}`)
  const after = job.indexOf(proof)
  assert.ok(behavior > 0 && idempotent > behavior && runner > idempotent && after > runner, "behavioral proofs, re-apply, runner, after-build proof")
})

test("the workflow: manual, main only, the migrate job's secrets, one session, never a failing check", () => {
  const wf = read(WORKFLOW)
  const body = code(wf)
  assert.match(wf, /^on:\n {2}workflow_dispatch:\n/m)
  assert.doesNotMatch(wf, /^ {2}(push|pull_request|schedule|workflow_run|repository_dispatch):/m)
  assert.match(wf, /\n {2}build:\n[\s\S]*?if: github\.repository == 'nodaroai\/app\.nodaro\.ai-internal' && github\.ref == 'refs\/heads\/main'\n/)
  assert.match(wf, /dry_run:[\s\S]*?default: true/)
  assert.match(wf, /build_lock_timeout:[\s\S]*?longest transaction in the database, not the table size[\s\S]*?default: "15min"/)
  assert.match(wf, /drop_lock_timeout:[\s\S]*?default: "10s"/)
  // The runner builds only when dry_run is off; installs run no scripts.
  assert.match(wf, /if \[ "\$DRY_RUN" = "false" \]; then build_flag=\(--build\); fi/)
  assert.match(wf, /npm install --no-save --ignore-scripts /)
  assert.match(wf, /check that no index build is still running/)
  // No SQL and no connection handling of its own: the runner does both, on one session.
  assert.doesNotMatch(body, /\bpsql\b|PGPASSWORD|login-role/)
  assert.doesNotMatch(body, /\b(BEGIN|START TRANSACTION|COMMIT)\b/)
  assert.doesNotMatch(body, /CREATE\s+INDEX|DROP\s+INDEX|--single-transaction|\s-1\b/i)
  assert.equal((body.match(/node backend\/scripts\/build-deferred-indexes\.mjs/g) ?? []).length, 1)
  assert.match(body, /SUPABASE_PROJECT_REF="\$REF" node backend\/scripts\/build-deferred-indexes\.mjs "\$\{build_flag\[@\]\}"/)
  assert.doesNotMatch(body, /set -x/)
  // The secrets ci.yml's migrate job and staging-migrate.yml use, nothing else.
  const secrets = [...new Set([...wf.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]))].sort()
  assert.deepEqual(secrets, ["SUPABASE_ACCESS_TOKEN", "SUPABASE_PROJECT_ID", "SUPABASE_STAGING_PROJECT_ID"])
  // Inputs reach the shell through env, never `${{ inputs.* }}` inside run:.
  const blocks = runBlocks(wf)
  assert.equal(blocks.length, 3)
  for (const block of blocks) assert.doesNotMatch(block, /\$\{\{/)
  // Never red on main's head: every step of the build job but the report is
  // contained under its own limit, the limits sum below the job's, and the
  // report always runs and exits 0.
  const job = wf.slice(wf.indexOf("\n  build:\n"))
  const steps = job.split(/\n {6}- /).slice(1)
  assert.equal(steps.length, 5)
  const limits = steps.map((step) => Number(/\n {8}timeout-minutes: (\d+)/.exec(step)?.[1]))
  assert.ok(limits.every((n) => n > 0), "every step has its own limit")
  for (const step of steps.slice(0, -1)) assert.match(step, /\n {8}continue-on-error: true\n/, step.split("\n")[0])
  const jobLimit = Number(/\n {4}timeout-minutes: (\d+)/.exec(job)[1])
  assert.ok(limits.reduce((a, b) => a + b, 0) < jobLimit, `steps ${limits.join("+")} below the job's ${jobLimit}`)
  assert.match(steps.at(-1), /^name: Report \(never a failing check\)\n {8}if: always\(\)[\s\S]*exit 0\n$/)
  for (const id of ["checkout", "node", "install", "build"]) assert.match(steps.at(-1), new RegExp(`steps\\.${id}\\.outcome`))
  const wrong = wf.slice(wf.indexOf("\n  wrong-ref:\n"), wf.indexOf("\n  build:\n"))
  assert.match(wrong, /if: github\.ref != 'refs\/heads\/main'/)
  assert.doesNotMatch(wrong, /exit [1-9]/)
})

// The connection, the way the CLI makes it. The CLI's own recorded answer of
// the pooler endpoint (apps/cli-e2e/fixtures/recorded/GET_v1_projects___PROJECT_REF___config_database_pooler),
// with the default profile's pooler domain.
const REF = "abcdefghijklmnopqrst"
const POOLER = [{
  identifier: REF,
  database_type: "PRIMARY",
  db_user: `postgres.${REF}`,
  db_host: "aws-0-us-east-1.pooler.supabase.com",
  db_port: 6543,
  db_name: "postgres",
  connection_string: `postgresql://postgres.${REF}:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
  pool_mode: "transaction",
}]

test("the pooler is reached in session mode, on Supabase's domain only, with the tenant the CLI would name", () => {
  assert.deepEqual(poolerConnection(POOLER, REF), { host: "aws-0-us-east-1.pooler.supabase.com", port: 5432, database: "postgres", userSuffix: `.${REF}`, options: null })
  const byOptions = [{ ...POOLER[0], db_user: "postgres", connection_string: `postgresql://postgres:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:6543/postgres?options=reference%3D${REF}` }]
  assert.deepEqual(poolerConnection(byOptions, REF), { host: "aws-0-us-east-1.pooler.supabase.com", port: 5432, database: "postgres", userSuffix: "", options: `reference=${REF}` })
  const replica = [{ ...POOLER[0], database_type: "READ_REPLICA" }]
  assert.throws(() => poolerConnection(replica, REF), /no primary pooler/)
  assert.throws(() => poolerConnection([{ ...POOLER[0], connection_string: POOLER[0].connection_string.replace("supabase.com", "example.com") }], REF), /not a supabase\.com host/)
  assert.throws(() => poolerConnection(POOLER, "zyxwvutsrqponmlkjihg"), /names another project/)
  assert.throws(() => poolerConnection([{ ...POOLER[0], connection_string: "postgresql://postgres:[YOUR-PASSWORD]@x.pooler.supabase.com:6543/postgres" }], REF), /names no project/)
  assert.throws(() => loginRole({ role: "cli_login_postgres" }), /no login role/)
  assert.deepEqual(loginRole({ role: "cli_login_postgres", password: "p", ttl_seconds: 300 }), { role: "cli_login_postgres", password: "p", ttlSeconds: 300 })
})

test("supabaseConnection: the direct host when it answers, else the pooler; the password masked before anything names the role", async () => {
  const calls = []
  const events = []
  const fetchImpl = async (url, init) => {
    calls.push(`${init.method} ${url.replace(`https://api.supabase.com/v1/projects/${REF}`, "")}`)
    assert.equal(init.headers.Authorization, "Bearer tok")
    const body = url.endsWith("/config/database/pooler") ? POOLER : { role: "cli_login_postgres", password: "s3cret", ttl_seconds: 600 }
    if (url.endsWith("/cli/login-role")) assert.deepEqual(JSON.parse(init.body), { read_only: false })
    return { ok: true, status: 200, text: async () => JSON.stringify(body) }
  }
  const run = (reachable) => supabaseConnection({
    ref: REF, token: "tok", fetchImpl, reachable: async (host, port) => { events.push(`reach ${host}:${port}`); return reachable },
    mask: (s) => events.push(`mask ${s}`), say: (line) => events.push(`say ${line}`),
  })
  const pooled = await run(false)
  assert.deepEqual(pooled, { host: "aws-0-us-east-1.pooler.supabase.com", port: 5432, database: "postgres", user: `cli_login_postgres.${REF}`, password: "s3cret", ssl: { rejectUnauthorized: false } })
  assert.deepEqual(calls, ["GET /config/database/pooler", "POST /cli/login-role"])
  const mask = events.indexOf("mask s3cret")
  assert.ok(mask > 0 && events.findIndex((e) => e.includes("cli_login_postgres")) > mask, events.join(" | "))
  assert.ok(events.every((e) => e.startsWith("mask") || !e.includes("s3cret")), "the password is printed only to be masked")
  calls.length = 0
  const direct = await run(true)
  assert.equal(direct.host, `db.${REF}.supabase.co`)
  assert.equal(direct.user, "cli_login_postgres")
  assert.deepEqual(calls, ["POST /cli/login-role"])
  await assert.rejects(supabaseConnection({ ref: REF, token: "tok", reachable: async () => false, fetchImpl: async () => ({ ok: false, status: 401, text: async () => "unauthorized" }), say: () => {} }), /answered 401/)
  await assert.rejects(supabaseConnection({ ref: "nope", token: "tok" }), /not a project ref/)
})

test("estimates and progress come from a second, read-only session; a build that cannot fit is not started, and a dead build is not waited for", () => {
  const src = code(read(RUNNER))
  const watch = src.slice(src.indexOf("async function openWatch("), src.indexOf("async function estimateScan("))
  assert.match(watch, /await watch\.query\("SET default_transaction_read_only = on"\)/, "the second session changes nothing")
  assert.match(watch, /await watch\.query\(`SET statement_timeout = '\$\{sampleSeconds\}s'`\)/, "and stops a sample at its own limit")
  assert.match(watch, /await watch\.query\("SET lock_timeout = '5s'"\)/, "never queues behind DDL")
  assert.match(watch, /await watch\.query\("SET jit = off"\)/, "JIT compile time is not scaled into an estimate")
  assert.match(watch, /\{ orThrow: true, queryTimeoutMs: \(sampleSeconds \+ 30\) \* 1000 \}/, "a failed connect does not end the run, and a read whose server is gone still ends")
  assert.match(src, /if \(orThrow\) throw new Error\(`could not connect/)
  // The sample runs on that session only, with the file's own expression and condition.
  assert.match(src, /await watch\.query\(\n\s+`EXPLAIN \(ANALYZE, FORMAT JSON\) SELECT count\(\*\), sum\(cardinality\(public\.named_file_tokens\(\$\{d\.args\}\)\)\) FROM public\.\$\{d\.table\} TABLESAMPLE SYSTEM \(\$\{percent\}\)\$\{where\}`/)
  assert.doesNotMatch(src, /client\.query\(\s*`EXPLAIN/)
  // Opened beside the first session, while a temporary login still works.
  const opened = src.indexOf("const watchRef = { current: await openWatch(pg, base, role, sampleTimeout) }")
  const first = src.indexOf("const client = await connect(pg, base)")
  assert.ok(first > 0 && opened > first && opened - first < 400)
  // The time budget is checked before anything is dropped or built.
  const budget = src.indexOf("budgetRefusal({ projection: projectionOf(d), leftSeconds: leftSeconds() })")
  assert.ok(budget > 0 && budget < src.indexOf("DROP INDEX CONCURRENTLY IF EXISTS"), "the budget comes before the drop")
  // Progress is read for the build's own session, and a gone session ends the wait.
  assert.match(src, /watchBuild\(\{ watchRef, reopen: reopenWatch, client, buildPid: session\.pid, tag, everySeconds: progressSeconds, onGone: \(why\) => \{ gone = why \} \}\)/)
  // Cheapest first, and a dry run counts each estimate against what the earlier ones leave.
  assert.match(src, /definitions = \[\.\.\.definitions\]\.sort\(/)
  assert.match(src, /leftSeconds: maxMinutes === null \? null : maxMinutes \* 60 - plannedSeconds/)
  assert.match(src, /pg_backend_pid\(\) AS pid/)
  assert.match(src, /if \(rows\.length === 0\) \{[\s\S]*?client\.connection\?\.stream\?\.destroy\(/)
  assert.match(src, /process\.env\.PROGRESS_SECONDS \|\| "60"/)
  assert.match(src, /process\.env\.SAMPLE_SECONDS \|\| "120"/)
  // The workflow passes the limit and the memory as env, the limit below the build step's own.
  const wf = read(WORKFLOW)
  assert.match(wf, /max_build_minutes:[\s\S]*?default: "240"/)
  assert.match(wf, /maintenance_work_mem:[\s\S]*?default: ""/)
  assert.match(wf, /\n {10}MAX_BUILD_MINUTES: \$\{\{ inputs\.max_build_minutes \}\}\n/)
  assert.match(wf, /\n {10}MAINTENANCE_WORK_MEM: \$\{\{ inputs\.maintenance_work_mem \}\}\n/)
  const buildStep = wf.slice(wf.indexOf("      - name: Build\n"))
  assert.ok(240 < Number(/timeout-minutes: (\d+)/.exec(buildStep)[1]), "the default limit leaves the build step time for GIN's own work")
})

test("watchBuild prints each reading and, when the build's session is gone, stops and cuts the waiting socket", async () => {
  const readings = [
    [{ state: "active", phase: "building index: scanning table", blocks_done: "10", blocks_total: "100", tuples_total: "0", lockers_total: "0" }],
    [],
  ]
  const queries = []
  const watch = { query: async (sql, params) => { queries.push({ sql, params }); return { rows: readings.shift() ?? [] } } }
  let destroyed = null
  const client = { connection: { stream: { destroy: (err) => { destroyed = err } } } }
  const lines = []
  let goneWhy = null
  watchBuild({ watchRef: { current: watch }, client, buildPid: 4242, tag: "[1/1] idx_jobs_named_file_tokens on jobs", everySeconds: 0.01, say: (l) => lines.push(l), onGone: (why) => { goneWhy = why } })
  for (let i = 0; i < 100 && destroyed === null; i++) await new Promise((r) => setTimeout(r, 5))
  await new Promise((r) => setTimeout(r, 40))
  assert.ok(destroyed instanceof Error && /pid 4242\) is gone/.test(destroyed.message), "the build's socket is cut")
  assert.ok(queries.every((q) => q.params[0] === 4242), "it reads the build's own session")
  assert.match(queries[0].sql, /FROM pg_stat_activity AS a\n\s+LEFT JOIN pg_stat_progress_create_index AS p ON p\.pid = a\.pid/)
  assert.equal(queries.length, 2, "no reading after the session is gone")
  assert.match(lines[0], /^\[1\/1\] idx_jobs_named_file_tokens on jobs: building index: scanning table: 10 of 100 blocks \(10\.0%\)/)
  assert.match(lines[1], /the build's server session \(pid 4242\) is gone after .*; no longer waiting for it/)
  assert.match(goneWhy, /^the build's server session \(pid 4242\) is gone after /, "the reason reaches the summary")
})

test("watchBuild stops reading, and leaves the build alone, when the read-only session fails; no session, no readings", async () => {
  let calls = 0
  const watch = { query: async () => { calls++; throw new Error("Connection terminated") } }
  let destroyed = false
  const client = { connection: { stream: { destroy: () => { destroyed = true } } } }
  const lines = []
  watchBuild({ watchRef: { current: { ...watch, end: async () => {} } }, client, buildPid: 1, tag: "t", everySeconds: 0.01, say: (l) => lines.push(l) })
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(calls, 1)
  assert.equal(destroyed, false)
  assert.match(lines.join(""), /t: progress can no longer be read \(Connection terminated\); the build goes on/)
  const stop = watchBuild({ watchRef: { current: null }, client, buildPid: 1, tag: "t", everySeconds: 0.01 })
  assert.equal(typeof stop, "function")
})

test("watchBuild reopens the read-only session after a failed reading and goes on reading; it gives up after five failed reopenings", async () => {
  let ended = false
  const broken = { query: async () => { throw new Error("Query read timeout") }, end: async () => { ended = true } }
  const fresh = { query: async () => ({ rows: [{ state: "active", phase: "building index: scanning table", blocks_done: "5", blocks_total: "10", tuples_total: "0", lockers_total: "0" }] }), end: async () => {} }
  const watchRef = { current: broken }
  let reopened = 0
  const lines = []
  const stop = watchBuild({ watchRef, reopen: async () => { reopened++; return fresh }, client: {}, buildPid: 7, tag: "t", everySeconds: 0.01, say: (l) => lines.push(l) })
  for (let i = 0; i < 100 && !lines.some((l) => /blocks/.test(l)); i++) await new Promise((r) => setTimeout(r, 5))
  stop()
  assert.ok(ended, "the failed session is closed")
  assert.equal(reopened, 1)
  assert.equal(watchRef.current, fresh)
  assert.match(lines.join("\n"), /t: progress could not be read \(Query read timeout\); the read-only session is reopened on the next reading\nt: reopening the read-only session\nt: building index: scanning table: 5 of 10 blocks/)

  let attempts = 0
  const out = []
  watchBuild({ watchRef: { current: null }, reopen: async () => { attempts++; if (attempts === 2) throw new Error("the Management API answered 503"); return null }, client: {}, buildPid: 7, tag: "t", everySeconds: 0.01, say: (l) => out.push(l) })
  for (let i = 0; i < 200 && !out.some((l) => /could not be reopened/.test(l)); i++) await new Promise((r) => setTimeout(r, 5))
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(attempts, 5, "five tries, then no more")
  assert.match(out.join("\n"), /t: reopening failed \(the Management API answered 503\)/)
  assert.match(out.at(-1), /t: the read-only session could not be reopened 5 times; no more progress readings, the build goes on/)
})

test("estimateScan samples with the file's expression and condition and projects from the server's time; a timed-out sample is a lower bound", async () => {
  // A definition with a condition (none in the file today), so the sample keeps it.
  const d = { name: "idx_jobs_named_file_tokens", table: "jobs", args: "ARRAY[input_data, output_data], ARRAY[title]", predicate: "status NOT IN ('pending', 'queued')" }
  const sent = []
  const plan = { "QUERY PLAN": [{ "Execution Time": 3000, Plan: { Plans: [{ "Actual Rows": 1900 }] } }] }
  const watch = {
    query: async (sql, params) => {
      sent.push(sql)
      if (sql.startsWith("SELECT reltuples")) { assert.deepEqual(params, ["public.jobs"]); return { rows: [{ reltuples: 2_000_000, relpages: 900_000 }] } }
      return { rows: [plan] }
    },
  }
  const e = await estimateScan(watch, d, 120)
  assert.deepEqual(e, { percent: 0.1, rows: 2_000_000, sampled: 1900, sampleSeconds: 3, seconds: 3000, lowerBound: false })
  assert.equal(sent[1], `EXPLAIN (ANALYZE, FORMAT JSON) SELECT count(*), sum(cardinality(public.named_file_tokens(${d.args}))) FROM public.jobs TABLESAMPLE SYSTEM (0.1) WHERE ${d.predicate}`)
  const slow = {
    query: async (sql) => {
      if (sql.startsWith("SELECT reltuples")) return { rows: [{ reltuples: 2_000_000, relpages: 900_000 }] }
      throw Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" })
    },
  }
  assert.deepEqual(await estimateScan(slow, d, 120), { percent: 0.1, rows: 2_000_000, sampled: null, sampleSeconds: 120, seconds: 120_000, lowerBound: true })
  // One of the file's own, with no condition: the sample has no WHERE.
  const assets = definitions.find((x) => x.name === "idx_assets_named_file_tokens")
  const plain = []
  await estimateScan({ query: async (sql) => { plain.push(sql); return sql.startsWith("SELECT reltuples") ? { rows: [{ reltuples: 10, relpages: 1 }] } : { rows: [plan] } } }, assets, 120)
  assert.match(plain[1], /FROM public\.assets TABLESAMPLE SYSTEM \([0-9.]+\)$/)
  const broken = { query: async (sql) => { if (sql.startsWith("SELECT reltuples")) return { rows: [] }; throw new Error("permission denied") } }
  await assert.rejects(estimateScan(broken, d, 120), /permission denied/)
})
