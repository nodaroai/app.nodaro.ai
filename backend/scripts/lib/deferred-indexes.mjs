// The deferred file-name indexes (supabase/deferred-indexes/file-name-indexes.sql)
// and the lookup they serve (`public.file_tokens_named_anywhere`), read as text.
//
// Pure: every function takes the text its caller read (the SQL file, a
// migration, the lookup's body from a live database) and reads nothing itself.
// Used by the runner that builds the indexes (build-deferred-indexes.mjs),
// against the live lookup before it builds anything, and by
// tools/__tests__/deferred-file-name-indexes.test.mjs, against the newest
// migration that defines the lookup.

const NAME = /^idx_[a-z0-9_]+_named_file_tokens$/
const IDENT = /^[a-z_][a-z0-9_]*$/

// One statement of the file, whitespace collapsed. Anything else is refused:
// the runner executes these statements verbatim, so the shape IS the guard
// (CONCURRENTLY, IF NOT EXISTS, a GIN index on named_file_tokens, in public).
const STATEMENT = /^CREATE INDEX CONCURRENTLY IF NOT EXISTS (idx_[a-z0-9_]+_named_file_tokens) ON public\.([a-z0-9_]+) USING gin \(public\.named_file_tokens\((.+?)\)\)(?: WHERE (.+))?$/

/** The statements of the deferred-indexes file, each checked against the one shape it may have. */
export function parseDeferredIndexFile(text) {
  const code = text.split("\n").filter((line) => !/^\s*--/.test(line)).join("\n")
  if (/\/\*/.test(code)) throw new Error("the deferred-indexes file must use -- comments only")
  const parts = code.split(";")
  const tail = parts.pop()
  if (tail.trim() !== "") throw new Error(`text after the last statement: ${tail.trim().slice(0, 80)}`)
  const seen = new Set()
  return parts.map((raw) => {
    const statement = raw.replace(/\s+/g, " ").trim()
    const m = STATEMENT.exec(statement)
    if (!m) throw new Error(`not a deferred file-name index (CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_<table>_named_file_tokens ON public.<table> USING gin (public.named_file_tokens(...)) [WHERE ...]): ${statement.slice(0, 160)}`)
    const [, name, table, args, predicate = null] = m
    if (name !== `idx_${table}_named_file_tokens`) throw new Error(`${name} must be named idx_${table}_named_file_tokens, after its table`)
    if (seen.has(name)) throw new Error(`${name} is defined twice`)
    seen.add(name)
    if (predicate !== null) canonicalPredicate(predicate) // refuses a shape it cannot compare
    return { name, table, args, predicate, statement: `${statement};` }
  })
}

const stripAlias = (text, alias) => text.replace(new RegExp(`\\b${alias}\\.`, "g"), "")

// The lookup asks each place twice, in two fixed shapes (861's generator): the
// batch probe (`&& v_left`) and the per-name probe (`@> ARRAY[n.token]`).
const BATCH = /-- ([a-z0-9_]+)\n {2}IF cardinality\(v_left\) > 0\n {5}AND EXISTS \(SELECT 1 FROM public\.([a-z0-9_]+) AS ([a-z0-9_]+) WHERE public\.named_file_tokens\(([^\n]*?)\) && v_left( AND [^\n]*?)?\) THEN\n {4}v_hit := ARRAY\(SELECT n\.token FROM unnest\(v_left\) AS n\(token\)\n {19}WHERE EXISTS \(SELECT 1 FROM public\.([a-z0-9_]+) AS ([a-z0-9_]+) WHERE public\.named_file_tokens\(([^\n]*?)\) @> ARRAY\[n\.token\]( AND [^\n]*?)?\)\);\n/g

/**
 * The places a body of the lookup asks: for each, its table and the arguments
 * and condition of both its probes, the place's alias taken off (an index is
 * defined on the table's columns).
 */
export function lookupPlaces(body) {
  const text = body.replace(/\r\n/g, "\n")
  const places = []
  for (const m of text.matchAll(BATCH)) {
    const [, heading, table, alias, args, cond, table2, alias2, args2, cond2] = m
    const condition = cond ? stripAlias(cond.replace(/^ AND /, ""), alias) : null
    const condition2 = cond2 ? stripAlias(cond2.replace(/^ AND /, ""), alias2) : null
    places.push({
      heading,
      table,
      args: stripAlias(args, alias),
      condition,
      nameProbe: { table: table2, args: stripAlias(args2, alias2), condition: condition2 },
    })
  }
  return places
}

/** The tables whose `idx_<table>_named_file_tokens` index a migration builds (comment lines ignored). */
export function migrationBuiltTables(migrationTexts) {
  const tables = new Set()
  for (const text of migrationTexts) {
    const code = text.split("\n").filter((line) => !/^\s*--/.test(line)).join("\n")
    for (const m of code.matchAll(/CREATE\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?idx_([a-z0-9_]+)_named_file_tokens\s+ON\s+(?:ONLY\s+)?public\.([a-z0-9_]+)/gi)) {
      tables.add(m[2])
    }
  }
  return tables
}

/** The newest migration (by its NNN_ number) that defines the lookup. */
export function newestLookupMigration(migrations) {
  const defining = migrations
    .filter((m) => /^\d{3}_.*\.sql$/.test(m.name))
    .filter((m) => /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.file_tokens_named_anywhere\s*\(\s*p_tokens\s+text\[\]\s*\)/i.test(m.text))
    .sort((a, b) => Number(a.name.slice(0, 3)) - Number(b.name.slice(0, 3)))
  return defining.at(-1) ?? null
}

/**
 * How a definition differs from its place's probes in the lookup; [] when it is
 * exactly what both probes ask (the planner then matches either to the index).
 */
export function probeMismatches(definition, place) {
  if (!place) return [`the lookup does not ask ${definition.table}`]
  const out = []
  if (place.args !== definition.args) out.push(`${definition.table}: the lookup asks named_file_tokens(${place.args}), the definition is named_file_tokens(${definition.args})`)
  if (place.condition !== definition.predicate) out.push(`${definition.table}: the lookup's condition is ${place.condition ?? "none"}, the definition's is ${definition.predicate ?? "none"}`)
  const n = place.nameProbe
  if (n.table !== place.table || n.args !== place.args || n.condition !== place.condition) {
    out.push(`${definition.table}: the lookup's two probes differ (${place.args} / ${n.args}; ${place.condition ?? "none"} / ${n.condition ?? "none"})`)
  }
  return out
}

/**
 * Every way the file and the lookup disagree: a deferred place (one the lookup
 * asks whose index no migration builds) without its definition, a definition
 * for a place that is not deferred, and a definition that is not its place's
 * probe.
 */
export function definitionProblems(definitions, places, builtTables) {
  const problems = []
  const byTable = new Map(places.map((p) => [p.table, p]))
  if (byTable.size !== places.length) problems.push("the lookup asks a place twice")
  const defined = new Map(definitions.map((d) => [d.table, d]))
  for (const p of places) {
    if (!builtTables.has(p.table) && !defined.has(p.table)) problems.push(`${p.table}: a deferred place with no definition`)
  }
  for (const d of definitions) {
    if (builtTables.has(d.table)) problems.push(`${d.table}: a migration builds ${d.name}; it is not deferred`)
    problems.push(...probeMismatches(d, byTable.get(d.table)))
  }
  return problems
}

/** The expression as Postgres prints it back (`pg_get_expr`), schema taken off. */
export function canonicalExpression(args) {
  return `named_file_tokens(${args})`
}

/** `col NOT IN ('a', 'b')`, as Postgres prints an index predicate back: `(col <> ALL (ARRAY['a'::text, 'b'::text]))`. */
export function canonicalPredicate(predicate) {
  if (predicate === null) return null
  const m = /^([a-z_][a-z0-9_]*) NOT IN \(('[a-z_]+'(?:, '[a-z_]+')*)\)$/.exec(predicate)
  if (!m) throw new Error(`an index condition must read <column> NOT IN ('a', 'b'), got: ${predicate}`)
  const values = m[2].split(", ").map((v) => `${v}::text`).join(", ")
  return `(${m[1]} <> ALL (ARRAY[${values}]))`
}

/** pg_get_expr output with the schema taken off (it is printed when public is not on the search path). */
export function normalizePrinted(text) {
  return text === null || text === undefined ? null : text.replaceAll("public.", "")
}

/**
 * What an index of a definition's name on a database is, from its catalog row
 * (null: no relation of that name): missing, valid, invalid (an interrupted
 * CONCURRENTLY build, safe to drop and build again), or differs (a valid index
 * of that name that is not this definition, which is never dropped here).
 */
export function indexState(definition, row) {
  if (!row) return { state: "missing" }
  if (row.relkind !== "i" || row.table_schema !== "public" || row.table_name !== definition.table) {
    return { state: "differs", detail: `${definition.name} is ${row.relkind === "i" ? `an index on ${row.table_schema}.${row.table_name}` : "not an index"}` }
  }
  if (!row.indisvalid) return { state: "invalid", detail: row.indisready ? "built but not validated" : "not built" }
  const expr = normalizePrinted(row.expr)
  const pred = normalizePrinted(row.pred)
  const wantExpr = canonicalExpression(definition.args)
  const wantPred = canonicalPredicate(definition.predicate)
  const diffs = []
  if (row.amname !== "gin") diffs.push(`access method ${row.amname}`)
  if (row.indisunique) diffs.push("unique")
  if (expr !== wantExpr) diffs.push(`expression ${expr}`)
  if (pred !== wantPred) diffs.push(`condition ${pred ?? "none"}`)
  if (diffs.length > 0) return { state: "differs", detail: `a valid index with ${diffs.join(", ")}; this file defines ${wantExpr}${wantPred ? ` WHERE ${wantPred}` : ""}` }
  return { state: "valid" }
}

const PROJECT_REF = /^[a-z]{20}$/

/**
 * Where a Supabase project's pooler takes a session, read from the Management
 * API's pooler configuration (GET /v1/projects/{ref}/config/database/pooler)
 * the way the CLI reads it (internal/link/link.go, internal/utils/connect.go):
 * the PRIMARY entry's connection string, in session mode (port 5432, never the
 * transaction port), on a host of Supabase's pooler domain only (the CLI's
 * guard against a forged answer). The tenant is named either by the user
 * (`postgres.<ref>`, so the login role is `<role>.<ref>`) or by an
 * `options=reference=<ref>` parameter, which the session must keep.
 */
export function poolerConnection(configs, ref) {
  if (!PROJECT_REF.test(ref ?? "")) throw new Error("not a project ref")
  const primary = Array.isArray(configs) ? configs.find((c) => c?.database_type === "PRIMARY") : null
  if (!primary || typeof primary.connection_string !== "string") throw new Error("the project has no primary pooler")
  let url
  try {
    url = new URL(primary.connection_string.replaceAll(":[YOUR-PASSWORD]", ""))
  } catch {
    throw new Error("the pooler's connection string does not parse")
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error("the pooler's connection string is not a Postgres address")
  const host = url.hostname
  if (!/^[a-z0-9.-]+\.supabase\.com$/.test(host)) throw new Error("the pooler host is not a supabase.com host")
  const user = decodeURIComponent(url.username)
  const options = url.searchParams.get("options")
  let userSuffix = ""
  if (user.includes(".")) {
    if (user.slice(user.indexOf(".") + 1) !== ref) throw new Error("the pooler user names another project")
    userSuffix = `.${ref}`
  } else if (!(options ?? "").split(",").includes(`reference=${ref}`)) {
    throw new Error("the pooler names no project, neither in its user nor in its options")
  }
  return {
    host,
    port: 5432,
    database: decodeURIComponent(url.pathname.replace(/^\//, "")) || "postgres",
    userSuffix,
    options,
  }
}

/** The temporary login role the Management API returns (POST /v1/projects/{ref}/cli/login-role). */
export function loginRole(body) {
  const role = typeof body?.role === "string" && IDENT.test(body.role) ? body.role : null
  const password = typeof body?.password === "string" && body.password.length > 0 ? body.password : null
  if (!role || !password) throw new Error("the Management API returned no login role")
  return { role, password, ttlSeconds: Number.isFinite(body.ttl_seconds) ? body.ttl_seconds : null }
}

/** A role name the runner may SET SESSION ROLE to, or null. */
export function checkedIdentifier(value) {
  return typeof value === "string" && IDENT.test(value) ? value : null
}

/** A lock_timeout value: a number above 0 with an optional ms / s / min unit (0 would wait forever). */
export function checkedLockTimeout(value) {
  return typeof value === "string" && /^[0-9]+(ms|s|min)?$/.test(value) && !/^0+(ms|s|min)?$/.test(value) ? value : null
}

/** The names an `only` list asks for, each one of the file's; throws on any other. */
export function selectDefinitions(definitions, only) {
  const wanted = (only ?? "").split(/[\s,]+/).filter(Boolean)
  if (wanted.length === 0) return definitions
  const names = new Set(definitions.map((d) => d.name))
  const unknown = wanted.filter((n) => !NAME.test(n) || !names.has(n))
  if (unknown.length > 0) throw new Error(`not an index this file defines: ${unknown.join(", ")}`)
  const set = new Set(wanted)
  return definitions.filter((d) => set.has(d.name))
}
