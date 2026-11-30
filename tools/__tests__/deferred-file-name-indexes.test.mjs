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
import { supabaseConnection } from "../../backend/scripts/build-deferred-indexes.mjs"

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

test("the lookup's places are read off its newest definition: 60, seven of them indexed by a migration (800 to 806)", () => {
  assert.ok(lookup, "no migration defines file_tokens_named_anywhere")
  assert.equal(places.length, 60)
  assert.equal(new Set(places.map((p) => p.table)).size, 60)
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
  assert.equal(definitions.length, 53)
})

test("jobs and runs index only settled rows, the exact condition the lookup asks; no other place has one", () => {
  const partial = definitions.filter((d) => d.predicate !== null).map((d) => [d.table, d.predicate])
  assert.deepEqual(partial, [
    ["workflow_executions", "status NOT IN ('pending', 'running', 'stopping')"],
    ["jobs", "status NOT IN ('pending', 'queued', 'processing', 'pending_review')"],
  ])
  assert.equal(canonicalPredicate(partial[1][1]), "(status <> ALL (ARRAY['pending'::text, 'queued'::text, 'processing'::text, 'pending_review'::text]))")
})

test("assets is defined as 866 asks it, with the companions column, under the name 866 gives it", () => {
  const assets = definitions.find((d) => d.table === "assets")
  assert.equal(assets.name, "idx_assets_named_file_tokens")
  assert.equal(assets.args, "ARRAY[metadata, companions], ARRAY[r2_key, r2_url]")
})

test("the comparison catches drift: a changed argument, a lost condition, a missing or an extra definition", () => {
  const jobs = definitions.find((d) => d.table === "jobs")
  const changed = definitions.map((d) => (d === jobs ? { ...d, args: d.args.replace("cover_url, ", "") } : d))
  assert.match(definitionProblems(changed, places, built).join("\n"), /^jobs: the lookup asks named_file_tokens/m)
  const lost = definitions.map((d) => (d === jobs ? { ...d, predicate: null } : d))
  assert.match(definitionProblems(lost, places, built).join("\n"), /jobs: the lookup's condition is status NOT IN/)
  assert.deepEqual(definitionProblems(definitions.filter((d) => d !== jobs), places, built), ["jobs: a deferred place with no definition"])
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

test("ONLY selects by name and refuses a name the file does not define", () => {
  assert.equal(selectDefinitions(definitions, "").length, 53)
  assert.deepEqual(selectDefinitions(definitions, "idx_jobs_named_file_tokens, idx_assets_named_file_tokens").map((d) => d.table), ["jobs", "assets"])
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
