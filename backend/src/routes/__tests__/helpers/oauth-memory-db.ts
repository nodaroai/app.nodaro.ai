import { createHash, randomUUID } from "node:crypto"

/**
 * An in-memory stand-in for the Supabase client, for booted-app tests of the
 * OAuth and MCP lanes (routes/__tests__/mcp-listed-clients*.test.ts). It knows
 * the tables a sign-in touches — `developer_apps`, `developer_app_authorizations`,
 * `developer_app_tokens`, `api_tokens`, `profiles` — and the one embedded read the
 * auth hook makes (a token with its authorization and app, both `!inner`).
 * A test may seed any other table in `db.extra`; every table it does not seed
 * reads as empty: one row → null, a list → [].
 *
 * As in the real database, every update of a grant (`developer_app_authorizations`)
 * moves its `updated_at` (093's trigger), and a token read that names
 * `grant_type` returns null for a token written without one. A token's grant
 * type is checked as the database's constraint does (`grantTypeCheck`: 915's
 * by default, or 651's, as on a database 915 has not reached), refused with
 * the same 23514, message and details. A second grant for the same person and
 * app is refused (23505), as the table's unique (app_id, user_id) refuses it.
 *
 * Filters: `eq`, `is`, `in` and `lt` narrow the known tables; every other
 * filter method is accepted and ignored (no test here depends on one). `db.calls` records every
 * query, so a test can prove a request read nothing. `db.failReads` makes every
 * read of the named tables answer an error.
 *
 * Reads nothing from disk: it is a plain module.
 */

export type Row = Record<string, unknown>

export interface OAuthMemoryDb {
  apps: Row[]
  authorizations: Row[]
  tokens: Row[]
  apiTokens: Row[]
  profiles: Row[]
  /** Supabase session JWT → user id, answered by `auth.getUser`. */
  sessions: Map<string, string>
  /** Any other table a test seeds (e.g. `published_apps`); `eq` and `is` narrow it too. */
  extra: Record<string, Row[]>
  calls: Array<{ table: string; op: string; eqs: Record<string, unknown> }>
  failReads: Set<string>
  /**
   * `table.column` names the database does not have yet (a migration that has
   * not reached it): a write naming one, or a read selecting one, answers
   * PostgREST's PGRST204 as the real database would.
   */
  missingColumns: Set<string>
  /** Which constraint checks a token's grant type: migration 915's (the default) or 651's, which refuses the consent mark. */
  grantTypeCheck: "915" | "651"
}

/** The grant types each constraint allows besides NULL, and its name (as the migrations define them). */
const GRANT_TYPE_CHECKS = {
  "915": { name: "developer_app_tokens_grant_type_known", allows: ["authorization_code", "urn:ietf:params:oauth:grant-type:jwt-bearer"] },
  "651": { name: "developer_app_tokens_grant_type_check", allows: ["urn:ietf:params:oauth:grant-type:jwt-bearer"] },
} as const

export function newOAuthMemoryDb(): OAuthMemoryDb {
  return { apps: [], authorizations: [], tokens: [], apiTokens: [], profiles: [], sessions: new Map(), extra: {}, calls: [], failReads: new Set(), missingColumns: new Set(), grantTypeCheck: "915" }
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

type Op = "select" | "update" | "insert" | "upsert" | "delete"

let touches = 0
/** A new `updated_at` for every write, as 093's trigger gives one (never the same twice, even within a millisecond). */
const touched = (): string => new Date(Date.UTC(2026, 0, 1) + ++touches).toISOString()
type Result = { data: unknown; error: { code?: string; message: string; details?: string } | null; count?: number | null }

const PASS_THROUGH = [
  "order", "limit", "range", "gte", "gt", "lte", "neq", "overlaps", "contains", "textSearch", "not", "or", "filter", "match", "ilike", "like",
] as const

function tableRows(db: OAuthMemoryDb, table: string): Row[] | null {
  switch (table) {
    case "developer_apps": return db.apps
    case "developer_app_authorizations": return db.authorizations
    case "developer_app_tokens": return db.tokens
    case "api_tokens": return db.apiTokens
    case "profiles": return db.profiles
    default: return db.extra[table] ?? null
  }
}

class Query {
  private op: Op = "select"
  private payload: unknown
  private returning = false
  private headCount = false
  private readonly eqs: Record<string, unknown> = {}
  private readonly nulls: Record<string, boolean> = {}
  private readonly below: Record<string, string | number> = {}
  private readonly within: Record<string, readonly unknown[]> = {}

  constructor(private readonly db: OAuthMemoryDb, private readonly table: string) {
    for (const m of PASS_THROUGH) (this as unknown as Record<string, unknown>)[m] = () => this
  }

  private selected = ""

  select(columns?: string, opts?: { count?: string; head?: boolean }): this {
    if (this.op === "select") {
      this.headCount = opts?.head === true
      this.selected = columns ?? ""
    } else this.returning = true
    return this
  }

  /** The column a missing-column rule names in this query, if any. */
  private missingColumn(): string | null {
    const named = new Set<string>(this.selected.split(/[\s,()!]+/).filter(Boolean))
    if (this.op !== "select" && this.op !== "delete") {
      const payload = this.payload as Row | Row[]
      for (const row of Array.isArray(payload) ? payload : [payload]) for (const k of Object.keys(row ?? {})) named.add(k)
    }
    for (const k of [...Object.keys(this.eqs), ...Object.keys(this.below), ...Object.keys(this.within)]) named.add(k)
    for (const column of named) if (this.db.missingColumns.has(`${this.table}.${column}`)) return column
    return null
  }
  update(values: unknown): this { this.op = "update"; this.payload = values; return this }
  insert(values: unknown): this { this.op = "insert"; this.payload = values; return this }
  upsert(values: unknown): this { this.op = "upsert"; this.payload = values; return this }
  delete(): this { this.op = "delete"; return this }
  eq(column: string, value: unknown): this { this.eqs[column] = value; return this }
  is(column: string, value: unknown): this { this.nulls[column] = value === null; return this }
  /** Strictly below `value` (an ISO timestamp compares as a string); a row without the column never matches. */
  lt(column: string, value: string | number): this { this.below[column] = value; return this }
  in(column: string, values: readonly unknown[]): this { this.within[column] = values; return this }

  maybeSingle(): Promise<Result> { return Promise.resolve(this.run("maybeSingle")) }
  single(): Promise<Result> { return Promise.resolve(this.run("single")) }
  then<T>(resolve: (r: Result) => T, reject?: (e: unknown) => T): Promise<T> {
    return Promise.resolve(this.run("many")).then(resolve, reject)
  }

  private matches(row: Row): boolean {
    for (const [k, v] of Object.entries(this.eqs)) if (row[k] !== v) return false
    for (const [k, wantsNull] of Object.entries(this.nulls)) {
      const isNull = row[k] === null || row[k] === undefined
      if (isNull !== wantsNull) return false
    }
    for (const [k, bound] of Object.entries(this.below)) {
      const v = row[k]
      if (typeof v !== typeof bound || !((v as string | number) < bound)) return false
    }
    for (const [k, values] of Object.entries(this.within)) if (!values.includes(row[k])) return false
    return true
  }

  private run(shape: "maybeSingle" | "single" | "many"): Result {
    this.db.calls.push({ table: this.table, op: this.op, eqs: { ...this.eqs } })
    if (this.op === "select" && this.db.failReads.has(this.table)) {
      return { data: null, error: { code: "XX000", message: `read of ${this.table} failed` } }
    }
    const missing = this.missingColumn()
    if (missing) return { data: null, error: { code: "PGRST204", message: `Could not find the '${missing}' column of '${this.table}' in the schema cache` } }
    const rows = tableRows(this.db, this.table)
    switch (this.op) {
      case "select": {
        const found = rows === null ? [] : this.table === "developer_app_tokens" ? this.tokensWithJoin() : rows.filter((r) => this.matches(r))
        if (this.headCount) return { data: null, error: null, count: found.length }
        return this.shape(found, shape)
      }
      case "update": {
        const hit = rows === null ? [] : rows.filter((r) => this.matches(r))
        for (const r of hit) Object.assign(r, this.payload as Row, this.table === "developer_app_authorizations" ? { updated_at: touched() } : {})
        return this.returning ? this.shape(hit, shape) : { data: null, error: null }
      }
      case "delete": {
        if (rows === null) return { data: [], error: null }
        const hit = rows.filter((r) => this.matches(r))
        for (const r of hit) rows.splice(rows.indexOf(r), 1)
        return this.returning ? this.shape(hit, shape) : { data: null, error: null }
      }
      case "insert": {
        const values = this.payload as Row
        // The grant table's unique (app_id, user_id), as the database answers it.
        if (this.table === "developer_app_authorizations" && rows?.some((r) => r.app_id === values.app_id && r.user_id === values.user_id)) {
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } }
        }
        // The token table's check on grant_type, refused as Postgres refuses it (its details carry the row).
        if (this.table === "developer_app_tokens" && values.grant_type != null) {
          const check = GRANT_TYPE_CHECKS[this.db.grantTypeCheck]
          if (!(check.allows as readonly unknown[]).includes(values.grant_type)) {
            return {
              data: null,
              error: { code: "23514", message: `new row for relation "developer_app_tokens" violates check constraint "${check.name}"`, details: `Failing row contains (${Object.values(values).join(", ")}).` },
            }
          }
        }
        const row: Row = { id: randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), kind: "user", status: "active", ...(this.payload as Row) }
        rows?.push(row)
        return this.returning ? this.shape([row], shape) : { data: null, error: null }
      }
      case "upsert": {
        const values = this.payload as Row
        if (rows === null) return { data: null, error: null }
        let row = this.table === "developer_app_authorizations" ? rows.find((r) => r.app_id === values.app_id && r.user_id === values.user_id) : undefined
        if (row) Object.assign(row, values, this.table === "developer_app_authorizations" ? { updated_at: touched() } : {})
        else {
          row = { id: randomUUID(), created_at: new Date().toISOString(), updated_at: touched(), ...values }
          rows.push(row)
        }
        return this.returning ? this.shape([row], shape) : { data: null, error: null }
      }
    }
  }

  private shape(found: Row[], shape: "maybeSingle" | "single" | "many"): Result {
    if (shape === "many") return { data: found, error: null }
    if (found.length === 1) return { data: found[0], error: null }
    if (shape === "maybeSingle" && found.length === 0) return { data: null, error: null }
    return { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" } }
  }

  /** `developer_app_tokens` with its authorization and that authorization's app, both `!inner`. */
  private tokensWithJoin(): Row[] {
    const out: Row[] = []
    for (const { grant_type: grantType, ...token } of this.db.tokens.filter((r) => this.matches(r))) {
      const authorization = this.db.authorizations.find((a) => a.id === token.authorization_id)
      if (!authorization) continue
      const app = this.db.apps.find((a) => a.id === authorization.app_id)
      if (!app) continue
      out.push({
        ...token,
        // A read that does not select the column never sees it.
        ...(/\bgrant_type\b/.test(this.selected) ? { grant_type: grantType ?? null } : {}),
        developer_app_authorizations: {
          ...authorization,
          monthly_spend_cap_credits: authorization.monthly_spend_cap_credits ?? null,
          developer_apps: { kind: app.kind ?? "user", owner_user_id: app.owner_user_id ?? null },
        },
      })
    }
    return out
  }
}

export function oauthMemorySupabase(db: OAuthMemoryDb) {
  return {
    from: (table: string) => new Query(db, table),
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: {
      getUser: async (jwt: string) => {
        const id = db.sessions.get(jwt)
        return id
          ? { data: { user: { id, app_metadata: {}, user_metadata: {} } }, error: null }
          : { data: { user: null }, error: { message: "invalid JWT" } }
      },
    },
  }
}

/** A developer app row, as `POST /v1/developer-apps` (kind "user") or dynamic registration would store it. */
export function appRow(over: Partial<Row> & { client_id: string }): Row {
  return {
    id: randomUUID(),
    owner_user_id: null,
    name: "Test client",
    description: null,
    logo_url: null,
    homepage_url: null,
    redirect_uris: ["https://client.example/cb"],
    allowed_origins: [],
    scopes_requested: ["jobs:read", "assets:read", "assets:write"],
    client_secret_hash: "unused",
    status: "active",
    kind: "user",
    created_at: "2026-11-11T00:00:00.000Z",
    ...over,
  }
}

/** Seed one consented authorization and an access token for it; returns the bearer. */
export function seedAppToken(db: OAuthMemoryDb, app: Row, userId: string, scopes: string[] = ["jobs:read", "assets:read", "assets:write"]): string {
  const bearer = `ndr_app_${randomUUID().replace(/-/g, "")}`
  const authorization = { id: randomUUID(), app_id: app.id, user_id: userId, scopes_granted: scopes, revoked_at: null, monthly_spend_cap_credits: null }
  db.authorizations.push(authorization)
  db.tokens.push({ id: randomUUID(), authorization_id: authorization.id, token_hash: sha256Hex(bearer), expires_at: null, revoked_at: null })
  return bearer
}

/** Seed a personal API token; returns the bearer. */
export function seedApiToken(db: OAuthMemoryDb, userId: string): string {
  const bearer = `ndr_${"a".repeat(32)}${randomUUID().replace(/-/g, "").slice(0, 32)}`
  db.apiTokens.push({ id: randomUUID(), user_id: userId, workflow_ids: [], rate_limit: 30, token_hash: sha256Hex(bearer), is_active: true, workspace_id: null })
  return bearer
}
