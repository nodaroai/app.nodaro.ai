// @test-watches backend/src/**/*.ts supabase/migrations/*.sql
import { describe, it, expect, vi } from "vitest"
import { readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import ts from "typescript"
import { eachSourceFile, lineOf, SCAN_TIMEOUT_MS, SRC, walk } from "./source-scan.js"

vi.mock("../supabase.js", () => ({ supabase: {} }))

import { ALL_SCOPES, CONSENT_ONLY_SCOPES, PERSONAL_KEY_MCP_SCOPES, PERSONAL_KEY_MCP_WITHHELD, SCOPES_WITHOUT_CONSENT, isConsentOnlyScope } from "../scopes.js"
import { mcpSessionScopes } from "../mcp/session-scopes.js"
import { PLUGIN_SCOPES } from "../../routes/oauth-plugin-connect.js"
import { copilotSurface } from "../../ee/copilot/surfaces.js"
import { THREAD_SURFACES } from "../../ee/copilot/store.js"

/**
 * Consent-only scopes (decided 2026-12-08): `CONSENT_ONLY_SCOPES` (today the
 * editor scopes) reach a token only through a person's own click on the
 * consent screen. Every path that makes or widens a token's scopes, or builds
 * an MCP session's scopes, without that click is listed below with how it is
 * held, and a new one fails this test until it is reviewed and listed.
 *
 * What a token may do is read from its grant (`developer_app_authorizations.
 * scopes_granted`) in ONE place: the auth hook (middleware/auth.ts) passes the
 * grant and the token's grant type to `appTokenScopes` (lib/app-token-scopes.ts),
 * which keeps the consent-only scopes only for a token the consent screen
 * issued, and sets `req.appAuthorization.scopes` from it. Every scope check,
 * an MCP session's scopes and the MCP hop's grant read that, so they cannot
 * disagree. So the grant's writers, the token writers and the token mints are
 * the whole of it; an MCP session's scopes come from the token's scopes, a
 * personal key's fixed list, or a first-party surface's fixed list.
 *
 * How each census looks:
 * - Readers of a grant's scopes: every file naming `scopes_granted`, and every
 *   use of `appTokenScopes` and assignment of `appAuthorization`.
 * - Writes of the token table: every write chained on
 *   `.from("developer_app_tokens")`; a token's grant type is written only when
 *   it is minted, so no other write can make an exchanged token a consent's.
 *   Every insert states the grant type with a named constant, as the row's
 *   last property (TOKEN_INSERTS); the one listed exception is the consent
 *   mint's fallback, which writes the token unmarked only where the database
 *   still has migration 651's check.
 * - Writes of the grant table: every `.insert/.update/.upsert/.delete` chained
 *   on `.from("developer_app_authorizations")`, whatever the row is built from;
 *   a `.from()` of the table that is neither read (`.select`) nor written in its
 *   own chain is counted as a write, since it hands the table on; and any other
 *   string that names the table (a constant, raw SQL, a helper's argument) but a
 *   `.select()` embed is counted too.
 * - Database functions: every function a migration defines whose body writes
 *   the table or sets `NEW.scopes_granted`, every trigger function on the table
 *   that replaces `NEW` whole, and every function that calls one of these
 *   (latest definition wins); and every string in backend/src naming one of
 *   them (an `.rpc()` name or a constant).
 * - Migrations after LAST_REVIEWED_MIGRATION that mention either table or the
 *   column at all (function, trigger, policy or DML) until each is reviewed.
 * - Calls: every reference to a mint, a code issuer or a session-scope builder,
 *   called or passed on, under its own name or an imported alias, and every
 *   re-export under another name.
 *
 * What it still cannot see:
 * - a table, column or function name put together at run time;
 * - SQL a database function runs through EXECUTE, or a trigger on the table
 *   that changes `NEW.scopes_granted` some other way than assigning it;
 * - code outside backend/src (the private plugin package, ad hoc scripts) and
 *   SQL run against the database by hand.
 *
 * A person's own database session reads the grant table and writes none of it
 * (migration 914), and reads the token table only (093: it cannot change a
 * token's grant type), so the database API adds no writer. Both are proved on a
 * real Postgres by supabase/tests/developer-app-authorizations-read-only.behavior.sql.
 * Migration 915's mark of a consent's token, its backfill, and the refusal the
 * mint's fallback matches are proved by
 * supabase/tests/developer-app-tokens-consent-mark.behavior.sql.
 */

const consentOnly = (scopes: readonly string[]) => scopes.filter(isConsentOnlyScope)

/** The files that call or pass on `mintAppAccessToken`, and why each cannot mint a consent-only scope without a consent click. */
const MINT_SITES: Readonly<Record<string, string>> = {
  "routes/oauth.ts": "The authorization-code grant: the scopes of a code that only POST /v1/oauth/authorize makes, from a person's signed-in click on the consent screen (programmatic tokens are refused there).",
  "routes/oauth-plugin-connect.ts": "After the person's consent on the same screen, and refused unless every scope is one of PLUGIN_SCOPES (no consent-only scope, below).",
  "routes/oauth-assertion-exchange.ts": "No consent click: it asks only SCOPES_WITHOUT_CONSENT (oauth-assertion-exchange-route.test.ts), and the exchange's mint refuses a consent-only scope asked (oauth-tokens-exchange.test.ts). The grant it writes keeps those the person approved on the consent screen, which its own tokens never use (appTokenScopes, below).",
}

/** The files that issue an authorization code, whose scopes the code grant mints. */
const CODE_ISSUERS: Readonly<Record<string, string>> = {
  "routes/oauth.ts": "POST /v1/oauth/authorize only: a signed-in person's click on the consent screen; an app token or a personal key is refused (rejectProgrammaticAuth).",
}

/** The files that write the grant table (any row, any column), and why none widens a grant's scopes without a consent click. */
const GRANT_WRITERS: Readonly<Record<string, string>> = {
  "lib/oauth-tokens.ts": "The mint itself, called only from MINT_SITES. Its exchange half refuses a consent-only scope asked, and writes into the grant only those the grant already held (exchangeGrantScopes): it never widens one.",
  "routes/connected-apps.ts": "The person revokes a connection: `revoked_at` only (NON_MINT_COLUMNS).",
  "ee/routes/connected-instances.ts": "The person sets a connection's spend cap or revokes it: `monthly_spend_cap_credits` and `revoked_at` only (NON_MINT_COLUMNS).",
}
// So an app's owner editing its declared scopes (PATCH /v1/developer-apps/:id,
// `scopes_requested`) changes no grant: a grant widens only at a later mint.

/** The columns each writer but the mint may write: each of its writes is an `.update` of an object literal of these keys only. */
const NON_MINT_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  "routes/connected-apps.ts": ["revoked_at"],
  "ee/routes/connected-instances.ts": ["monthly_spend_cap_credits", "revoked_at"],
}

/** Database functions that write a grant, and why. None today. */
const GRANT_WRITING_FUNCTIONS: Readonly<Record<string, string>> = {}

/** The files that name a grant-writing function (an `.rpc()` call or a constant), and why. None today. */
const GRANT_FUNCTION_CALLERS: Readonly<Record<string, string>> = {}

/** The newest migration reviewed for grant writes: every later one that mentions the table or the column is listed below. */
const LAST_REVIEWED_MIGRATION = 913
const REVIEWED_MIGRATIONS: Readonly<Record<string, string>> = {
  "915_developer_app_tokens_consent_mark.sql":
    "Lets a consent's token say so (grant_type 'authorization_code', beside the exchange's value and NULL) under a new constraint name, and marks every token written with no grant type that way: each was a consent's. Writes no grant, no scope and no exchanged token, and defines no function.",
  "914_developer_app_authorizations_read_only_for_people.sql":
    "Takes every write of the grant table from the person's own database session (093 let it write its rows): it reads them only, the app's owner still reads who authorized their app, the service role is unchanged. Writes no row and defines no function.",
  "926_rls_one_policy_per_role_and_action.sql":
    "Rewrites the grant and token tables' row-security policies as one per role and action, each asking auth.uid() / auth.role() once per statement; every role reads and writes exactly the rows it did (people still write neither table, the service role is unchanged). Writes no row and defines no function.",
}

/** The files that name a grant's scopes (`scopes_granted`), and what each does with them. */
const GRANT_SCOPE_READERS: Readonly<Record<string, string>> = {
  "middleware/auth.ts": "A token's scopes: appTokenScopes(the grant, the token's grant type), set once as req.appAuthorization.scopes.",
  "routes/connected-apps.ts": "Lists each grant as the person approved it; no token's scopes are made here.",
  "lib/oauth-tokens.ts": "The mint writes the grant; the exchange reads the old grant only to keep its consent-only scopes (exchangeGrantScopes).",
  "scripts/compare-mcp-built-once.ts": "An operator's script comparing two MCP builds over the scopes the stored grants give a token of either kind, through appTokenScopes; it issues nothing.",
}

/** The files that write the token table, and what each may write. Only the mint inserts; every other write is an `.update` of these columns or a `.delete`. */
const TOKEN_WRITERS: Readonly<Record<string, string>> = {
  "lib/oauth-tokens.ts": "The mint: a consent's token marked CONSENT_GRANT_TYPE, an exchange's ASSERTION_EXCHANGE_GRANT_TYPE (TOKEN_INSERTS); prunes the exchange's expired tokens.",
  "middleware/auth.ts": "Notes when a token was last used.",
  "routes/connected-apps.ts": "The person revokes a connection's tokens.",
  "routes/oauth.ts": "POST /v1/oauth/revoke: the app revokes its token.",
  "ee/routes/connected-instances.ts": "The person revokes a connected instance's tokens.",
}
const TOKEN_UPDATE_COLUMNS: readonly string[] = ["revoked_at", "last_used_at"]

/** Strings that contain a table's name but are not the table, each reviewed. */
const NOT_A_TABLE_NAME: Readonly<Record<string, string>> = {
  developer_app_tokens_grant_type_check:
    "Migration 651's constraint name: the consent mint's fallback (lib/oauth-tokens.ts) matches it in a refusal's message. Nothing is read or written by it.",
}

/**
 * Every insert of a token, by the function it is in: the named constant its
 * row's `grant_type` is set to, or null for a row with no grant type.
 */
const TOKEN_INSERTS: Readonly<Record<string, { grantType: string | null; why: string }>> = {
  mintAppAccessToken: { grantType: "CONSENT_GRANT_TYPE", why: "A consent's token: the consent screen's code (routes/oauth.ts) and the plugin connect (routes/oauth-plugin-connect.ts)." },
  mintExchangedAccessToken: { grantType: "ASSERTION_EXCHANGE_GRANT_TYPE", why: "The assertion exchange's token." },
  insertUnmarkedConsentToken: {
    grantType: null,
    why: "The one exception: the consent mint's fallback, only on the refusal of migration 651's check (a database migration 915 has not reached). The token reads as a consent's while UNMARKED_TOKEN_IS_CONSENT. Removed after the production release of 915.",
  },
}

/** The files that build an MCP session's scopes, and where those scopes come from. */
const SESSION_SCOPE_SITES: Readonly<Record<string, string>> = {
  "routes/mcp.ts": "mcpSessionScopes(req): an OAuth app's grant (held by MINT_SITES), the personal key's PERSONAL_KEY_MCP_SCOPES (below), or none.",
  "lib/mcp/server.ts": "Passes the scopes its caller resolved through to the session.",
  "lib/mcp/tools-built-once.ts": "Resolves the session from the request's options, as lib/mcp/server.ts does.",
  "ee/copilot/turn-runner.ts": "A Copilot surface's fixed scopes (below).",
  "lib/mcp/flows/history.ts": "No scope at all.",
  "scripts/compare-mcp-built-once.ts": "An operator's script comparing two builds over the scopes the stored grants give a token of either kind (appTokenScopes); it issues nothing.",
}

const MINT_CALLEES = new Set(["mintAppAccessToken"])
const CODE_CALLEES = new Set(["issueCode"])
const SESSION_CALLEES = new Set(["newSession", "buildMcpServer", "resolveMcpSession", "mcpSessionScopes", "mcpServerForRequest"])

const GRANT_TABLE = "developer_app_authorizations"
const TOKEN_TABLE = "developer_app_tokens"
const WRITE_METHODS = new Set(["insert", "update", "upsert", "delete"])

/** Each node's parent (the scanner parses without parent pointers). */
function parentsOf(sf: ts.SourceFile): Map<ts.Node, ts.Node> {
  const parents = new Map<ts.Node, ts.Node>()
  const visit = (n: ts.Node) =>
    n.forEachChild((child) => {
      parents.set(child, n)
      visit(child)
    })
  visit(sf)
  return parents
}

const DECLARATION_NAME = (n: ts.Identifier, p: ts.Node): boolean => {
  return (
    (ts.isFunctionDeclaration(p) || ts.isVariableDeclaration(p) || ts.isMethodDeclaration(p) || ts.isMethodSignature(p) || ts.isPropertySignature(p) || ts.isPropertyDeclaration(p) || ts.isPropertyAssignment(p) || ts.isParameter(p)) &&
    p.name === n
  )
}

/**
 * The files that refer to any of `names`: a call or any other use (passed on,
 * assigned, destructured), under its own name or an alias it was imported as,
 * and any file that re-exports one under another name. A declaration of the
 * name, an import binding and a `typeof` in a type are not uses.
 */
function referencingFiles(names: ReadonlySet<string>): Set<string> {
  const files = new Set<string>()
  eachSourceFile([...names], (sf, rel) => {
    const parentOf = parentsOf(sf)
    const local = new Set(names)
    walk(sf, (n) => {
      if (ts.isImportSpecifier(n) && names.has((n.propertyName ?? n.name).text)) local.add(n.name.text)
    })
    walk(sf, (n) => {
      if (ts.isExportSpecifier(n) && n.propertyName && names.has(n.propertyName.text) && n.propertyName.text !== n.name.text) files.add(rel)
      if (!ts.isIdentifier(n) || !local.has(n.text)) return
      const p = parentOf.get(n)!
      if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isExportSpecifier(p) || ts.isTypeQueryNode(p) || DECLARATION_NAME(n, p)) return
      files.add(rel)
    })
  })
  return files
}

const calleeName = (call: ts.CallExpression): string | undefined =>
  ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : ts.isIdentifier(call.expression) ? call.expression.text : undefined

/** The string expression a piece of literal text belongs to (a template's head or span gives its whole template). */
function literalOf(n: ts.Node, parentOf: Map<ts.Node, ts.Node>): ts.Expression | undefined {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n
  if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
    let up: ts.Node = n
    while (!ts.isTemplateExpression(up)) up = parentOf.get(up)!
    return up
  }
  return undefined
}

interface GrantWrite {
  readonly rel: string
  readonly line: number
  /** The write method, or "handed on" for a `.from()` of the table neither read nor written in its own chain. */
  readonly method: string
  readonly call: ts.CallExpression | null
  /** The name of the function the write is in. */
  readonly fn?: string
}

/** The name of the function a node is in: a declaration's own name, or the variable an arrow or function expression is assigned to. */
function enclosingFunctionName(n: ts.Node, parentOf: Map<ts.Node, ts.Node>): string | undefined {
  for (let up = parentOf.get(n); up; up = parentOf.get(up)) {
    if ((ts.isFunctionDeclaration(up) || ts.isMethodDeclaration(up)) && up.name && ts.isIdentifier(up.name)) return up.name.text
    if (ts.isArrowFunction(up) || ts.isFunctionExpression(up) || ts.isFunctionDeclaration(up) || ts.isMethodDeclaration(up)) {
      const holder = parentOf.get(up)
      return holder && ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name) ? holder.name.text : "<anonymous>"
    }
  }
  return undefined
}

/** Every write of `table` in backend/src, and every file naming it other than in a `.from()` or a `.select()` embed. */
function tableUses(table: string): { writes: GrantWrite[]; namedElsewhere: Map<string, number[]> } {
  const writes: GrantWrite[] = []
  const namedElsewhere = new Map<string, number[]>()
  eachSourceFile([table], (sf, rel) => {
    const parentOf = parentsOf(sf)
    walk(sf, (n) => {
      const literal = literalOf(n, parentOf)
      if (!literal || !n.getText(sf).includes(table)) return
      if ((ts.isStringLiteral(literal) || ts.isNoSubstitutionTemplateLiteral(literal)) && Object.hasOwn(NOT_A_TABLE_NAME, literal.text)) return
      const call = parentOf.get(literal)!
      const asArgument = ts.isCallExpression(call) && call.arguments.includes(literal) ? call : undefined
      if (asArgument && calleeName(asArgument) === "select") return
      const isFromOfTable =
        asArgument && calleeName(asArgument) === "from" && asArgument.arguments[0] === literal && ts.isPropertyAccessExpression(asArgument.expression) && (ts.isStringLiteral(literal) || ts.isNoSubstitutionTemplateLiteral(literal)) && literal.text === table
      if (!isFromOfTable) {
        namedElsewhere.set(rel, [...(namedElsewhere.get(rel) ?? []), lineOf(sf, n)])
        return
      }
      // Up the method chain on the builder: `.from(T).select(...)…` reads, `.from(T).update(...)…` writes.
      let node: ts.Expression = asArgument
      let write: GrantWrite | null = null
      let reads = false
      for (;;) {
        const access = parentOf.get(node)
        const invoked = access && parentOf.get(access)
        if (!access || !invoked || !ts.isPropertyAccessExpression(access) || access.expression !== node || !ts.isCallExpression(invoked) || invoked.expression !== access) break
        const method = access.name.text
        if (WRITE_METHODS.has(method) && !write) write = { rel, line: lineOf(sf, invoked), method, call: invoked, fn: enclosingFunctionName(invoked, parentOf) }
        if (method === "select") reads = true
        node = invoked
      }
      if (write) writes.push(write)
      else if (!reads) writes.push({ rel, line: lineOf(sf, asArgument), method: "handed on", call: null })
    })
  })
  return { writes, namedElsewhere }
}

// ── Migrations ──────────────────────────────────────────────────────────────

const MIGRATIONS = resolve(SRC, "..", "..", "supabase", "migrations")

/** A migration's SQL with its comments taken out. */
const stripComments = (sql: string) => sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ")

function migrations(): Array<{ name: string; number: number; sql: string }> {
  return readdirSync(MIGRATIONS)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .map((name) => ({ name, number: Number.parseInt(name, 10), sql: stripComments(readFileSync(join(MIGRATIONS, name), "utf8")) }))
    .sort((a, b) => a.number - b.number || a.name.localeCompare(b.name))
}

const plainName = (raw: string) => raw.replace(/"/g, "").replace(/^public\./i, "").toLowerCase()
const FUNCTION_START = /\bcreate\s+(?:or\s+replace\s+)?function\s+((?:"?\w+"?\s*\.\s*)?"?\w+"?)\s*\(/gi
const FUNCTION_DROP = /\bdrop\s+function\s+(?:if\s+exists\s+)?((?:"?\w+"?\s*\.\s*)?"?\w+"?)/gi
const WRITES_GRANT_TABLE = new RegExp(String.raw`\b(?:insert\s+into|update|delete\s+from|merge\s+into|truncate(?:\s+table)?)\s+(?:only\s+)?(?:"?public"?\s*\.\s*)?"?${GRANT_TABLE}"?(?!\w)`, "i")
const SETS_NEW_SCOPES = /\bnew\s*\.\s*"?scopes_granted"?\s*:?=(?!=)/i
const REPLACES_NEW = /\bnew\s*:=/i
const TRIGGER_ON = /\bcreate\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s[^;]*?\bon\s+(?:only\s+)?((?:"?\w+"?\s*\.\s*)?"?\w+"?)[^;]*?\bexecute\s+(?:function|procedure)\s+((?:"?\w+"?\s*\.\s*)?"?\w+"?)/gi

/** Whether a function body writes a grant; `onGrantTable`: it runs as a trigger on the grant table. */
const bodyWritesGrant = (body: string, onGrantTable: boolean) => WRITES_GRANT_TABLE.test(body) || SETS_NEW_SCOPES.test(body) || (onGrantTable && REPLACES_NEW.test(body))

/** The functions any migration attaches as a trigger on the grant table. */
function grantTableTriggers(): Set<string> {
  const names = new Set<string>()
  for (const { sql } of migrations()) {
    for (const m of sql.matchAll(TRIGGER_ON)) if (plainName(m[1]!) === GRANT_TABLE) names.add(plainName(m[2]!))
  }
  return names
}

/** Each function's body as its latest migration defines it (the text to its closing dollar quote; to the next statement that creates something, without one). */
function functionBodies(): Map<string, string> {
  const bodies = new Map<string, string>()
  for (const { sql } of migrations()) {
    const events: Array<{ at: number; name: string; body: string | null }> = []
    for (const m of sql.matchAll(FUNCTION_START)) {
      const at = m.index!
      const rest = sql.slice(at + m[0].length)
      const quote = /\$(\w*)\$/.exec(rest)
      const nextCreate = rest.search(/\bcreate\s/i)
      let body: string
      if (quote && (nextCreate < 0 || quote.index < nextCreate)) {
        const end = rest.indexOf(quote[0], quote.index + quote[0].length)
        body = end < 0 ? rest : rest.slice(0, end)
      } else {
        body = nextCreate < 0 ? rest : rest.slice(0, nextCreate)
      }
      events.push({ at, name: plainName(m[1]!), body })
    }
    for (const m of sql.matchAll(FUNCTION_DROP)) events.push({ at: m.index!, name: plainName(m[1]!), body: null })
    for (const e of events.sort((a, b) => a.at - b.at)) {
      if (e.body === null) bodies.delete(e.name)
      else bodies.set(e.name, e.body)
    }
  }
  return bodies
}

/** The functions that write a grant: directly, through `NEW`, or by calling one that does. */
function grantWritingFunctions(): Set<string> {
  const bodies = functionBodies()
  const triggers = grantTableTriggers()
  const writers = new Set([...bodies].filter(([name, body]) => bodyWritesGrant(body, triggers.has(name))).map(([name]) => name))
  for (let grew = true; grew; ) {
    grew = false
    for (const [name, body] of bodies) {
      if (writers.has(name)) continue
      if ([...writers].some((w) => new RegExp(String.raw`\b${w}\s*\(`, "i").test(body))) {
        writers.add(name)
        grew = true
      }
    }
  }
  return writers
}

describe("consent-only scopes", () => {
  it("are real scopes, are the editor scopes, and every other scope is grantable without a consent click", () => {
    expect([...CONSENT_ONLY_SCOPES].sort()).toEqual(["editor:read", "editor:write"])
    for (const scope of CONSENT_ONLY_SCOPES) expect(ALL_SCOPES).toContain(scope)
    expect(SCOPES_WITHOUT_CONSENT).toEqual(ALL_SCOPES.filter((s) => !isConsentOnlyScope(s)))
    expect(consentOnly(SCOPES_WITHOUT_CONSENT)).toEqual([])
  })

  it("every token mint is listed with how it is held", { timeout: SCAN_TIMEOUT_MS }, () => {
    expect([...referencingFiles(MINT_CALLEES)].sort()).toEqual(Object.keys(MINT_SITES).sort())
  })

  it("only the consent route issues an authorization code", { timeout: SCAN_TIMEOUT_MS }, () => {
    expect([...referencingFiles(CODE_CALLEES)].sort()).toEqual(Object.keys(CODE_ISSUERS).sort())
  })

  it("every writer of the grant table is listed, and none but the mint writes anything but a revoke or a spend cap", { timeout: SCAN_TIMEOUT_MS }, () => {
    const { writes, namedElsewhere } = tableUses(GRANT_TABLE)
    const found = new Set([...writes.map((w) => w.rel), ...namedElsewhere.keys()])
    expect([...found].sort(), `writes: ${JSON.stringify(writes.map(({ rel, line, method }) => `${rel}:${line} ${method}`))}; named elsewhere: ${JSON.stringify([...namedElsewhere])}`).toEqual(
      Object.keys(GRANT_WRITERS).sort(),
    )
    for (const [rel, columns] of Object.entries(NON_MINT_COLUMNS)) {
      expect(namedElsewhere.get(rel), `${rel} names the table outside a .from()`).toBeUndefined()
      const own = writes.filter((w) => w.rel === rel)
      expect(own.length, rel).toBeGreaterThan(0)
      for (const w of own) {
        const where = `${rel}:${w.line}`
        expect(w.method, where).toBe("update")
        const row = w.call!.arguments[0]
        expect(w.call!.arguments, where).toHaveLength(1)
        expect(row && ts.isObjectLiteralExpression(row), `${where}: the row is an object literal`).toBe(true)
        for (const prop of (row as ts.ObjectLiteralExpression).properties) {
          expect(ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop), `${where}: no spread or method in the row`).toBe(true)
          const name = (prop as ts.PropertyAssignment).name
          const key = ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : "<computed>"
          expect(columns, `${where} writes ${key}`).toContain(key)
        }
      }
    }
  })

  it("no database function writes a grant, and nothing calls one", { timeout: SCAN_TIMEOUT_MS }, () => {
    const writers = grantWritingFunctions()
    expect([...writers].sort()).toEqual(Object.keys(GRANT_WRITING_FUNCTIONS).sort())
    const callers = new Set<string>()
    if (writers.size > 0) {
      eachSourceFile([...writers], (sf, rel) => {
        walk(sf, (n) => {
          if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && writers.has(n.text.replace(/^public\./i, "").toLowerCase())) callers.add(rel)
        })
      })
    }
    expect([...callers].sort()).toEqual(Object.keys(GRANT_FUNCTION_CALLERS).sort())
  })

  it("the function scan sees a grant write in each spelling it looks for", () => {
    for (const body of [
      `begin insert into public.${GRANT_TABLE} (app_id) values (1); end`,
      `begin UPDATE "${GRANT_TABLE}" SET scopes_granted = '{}'; end`,
      `begin delete from ${GRANT_TABLE}; end`,
      "begin new.scopes_granted := array['editor:write']; return new; end",
      "begin NEW.scopes_granted = array['editor:write']; return NEW; end",
    ]) {
      expect(bodyWritesGrant(body, false), body).toBe(true)
    }
    expect(bodyWritesGrant("begin NEW := jsonb_populate_record(NEW, '{}'); return NEW; end", true)).toBe(true)
    // Replacing NEW is a grant write only in a trigger on the grant table.
    expect(bodyWritesGrant("begin NEW := OLD; return NEW; end", false)).toBe(false)
    for (const body of [`select scopes_granted from ${GRANT_TABLE}`, `begin update ${GRANT_TABLE}_archive set x = 1; end`, "begin new.updated_at = now(); return new; end"]) {
      expect(bodyWritesGrant(body, true), body).toBe(false)
    }
    const triggers = [...`create trigger t before update on public.${GRANT_TABLE} for each row execute function public.guard_grant();`.matchAll(TRIGGER_ON)]
    expect(triggers.map((m) => [plainName(m[1]!), plainName(m[2]!)])).toEqual([[GRANT_TABLE, "guard_grant"]])
  })

  it("every migration after the last one reviewed that mentions the grant or token table, a grant's scopes or a token's grant type is listed", () => {
    const all = migrations()
    expect(all.some((m) => m.number === LAST_REVIEWED_MIGRATION), "LAST_REVIEWED_MIGRATION names a migration").toBe(true)
    const touching = all
      .filter((m) => m.number > LAST_REVIEWED_MIGRATION && [GRANT_TABLE, TOKEN_TABLE, "scopes_granted", "grant_type"].some((name) => m.sql.includes(name)))
      .map((m) => m.name)
    expect(touching.sort()).toEqual(Object.keys(REVIEWED_MIGRATIONS).sort())
  })

  it("every place an MCP session's scopes are built is listed with where they come from", { timeout: SCAN_TIMEOUT_MS }, () => {
    expect([...referencingFiles(SESSION_CALLEES)].sort()).toEqual(Object.keys(SESSION_SCOPE_SITES).sort())
  })

  it("a grant becomes a token's scopes in one place: the auth hook, through appTokenScopes", { timeout: SCAN_TIMEOUT_MS }, () => {
    const readers = new Set<string>()
    eachSourceFile(["scopes_granted"], (sf, rel) => {
      walk(sf, (n) => {
        const text = ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) ? n.text : undefined
        if (text?.includes("scopes_granted")) readers.add(rel)
      })
    })
    expect([...readers].sort()).toEqual(Object.keys(GRANT_SCOPE_READERS).sort())
    // The auth hook, and an operator's read-only comparison that asks it the same question.
    expect([...referencingFiles(new Set(["appTokenScopes"]))].sort()).toEqual(["middleware/auth.ts", "scripts/compare-mcp-built-once.ts"])

    // req.appAuthorization is set once, and its scopes are appTokenScopes' answer.
    const assigned: string[] = []
    eachSourceFile(["appAuthorization"], (sf, rel) => {
      walk(sf, (n) => {
        if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return
        if (!ts.isPropertyAccessExpression(n.left) || n.left.name.text !== "appAuthorization") return
        const where = `${rel}:${lineOf(sf, n)}`
        assigned.push(rel)
        expect(ts.isObjectLiteralExpression(n.right), `${where}: an object literal`).toBe(true)
        const scopes = (n.right as ts.ObjectLiteralExpression).properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === "scopes")
        const fromHelper = !!scopes && ts.isPropertyAssignment(scopes) && ts.isCallExpression(scopes.initializer) && calleeName(scopes.initializer) === "appTokenScopes"
        expect(fromHelper, `${where}: scopes come from appTokenScopes`).toBe(true)
      })
    })
    expect(assigned).toEqual(["middleware/auth.ts"])
  })

  it("a token's grant type is written only when it is minted: every other write of the token table revokes, notes a use or deletes", { timeout: SCAN_TIMEOUT_MS }, () => {
    const { writes, namedElsewhere } = tableUses(TOKEN_TABLE)
    expect(namedElsewhere, `named outside a .from(): ${JSON.stringify([...namedElsewhere])}`).toEqual(new Map())
    expect([...new Set(writes.map((w) => w.rel))].sort()).toEqual(Object.keys(TOKEN_WRITERS).sort())
    for (const w of writes) {
      const where = `${w.rel}:${w.line} ${w.method}`
      if (w.rel === "lib/oauth-tokens.ts" && (w.method === "insert" || w.method === "delete")) continue
      expect(["update", "delete"], where).toContain(w.method)
      if (w.method !== "update") continue
      const row = w.call!.arguments[0]
      expect(row && ts.isObjectLiteralExpression(row), `${where}: the row is an object literal`).toBe(true)
      for (const prop of (row as ts.ObjectLiteralExpression).properties) {
        const name = ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop) ? prop.name : undefined
        const key = name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : "<spread or computed>"
        expect(TOKEN_UPDATE_COLUMNS, `${where} writes ${key}`).toContain(key)
      }
    }
  })

  it("every insert of a token states its grant type with a named constant; the one exception is the consent mint's fallback", { timeout: SCAN_TIMEOUT_MS }, () => {
    const seen: Record<string, string | null> = {}
    for (const w of tableUses(TOKEN_TABLE).writes.filter((w) => w.method === "insert" || w.method === "upsert")) {
      const where = `${w.rel}:${w.line} ${w.method} in ${w.fn}`
      expect([w.rel, w.method], where).toEqual(["lib/oauth-tokens.ts", "insert"])
      const row = w.call!.arguments[0]
      let grantType: string | null = null
      if (row && ts.isObjectLiteralExpression(row)) {
        const named = row.properties.filter((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name) && p.name.text === "grant_type")
        if (named.length > 0) {
          expect(named, `${where}: grant_type once`).toHaveLength(1)
          expect(row.properties.at(-1), `${where}: grant_type is the row's last property, so nothing spread after it replaces it`).toBe(named[0])
          const value = ts.isPropertyAssignment(named[0]!) ? named[0].initializer : undefined
          expect(value !== undefined && ts.isIdentifier(value), `${where}: grant_type is a named constant`).toBe(true)
          grantType = (value as ts.Identifier).text
        }
      }
      expect(w.fn !== undefined && !(w.fn in seen), `${where}: one insert per function`).toBe(true)
      seen[w.fn!] = grantType
    }
    expect(seen).toEqual(Object.fromEntries(Object.entries(TOKEN_INSERTS).map(([fn, { grantType }]) => [fn, grantType])))
  })

  it("the unmarked insert is reached only from the consent mint, on migration 651's refusal", { timeout: SCAN_TIMEOUT_MS }, () => {
    // An unmarked token reads as a consent's (UNMARKED_TOKEN_IS_CONSENT), so a
    // call from anywhere else (the exchange's mint, say) would hand that token
    // the consent-only scopes.
    expect([...referencingFiles(new Set(["insertUnmarkedConsentToken"]))]).toEqual(["lib/oauth-tokens.ts"])
    const uses: string[] = []
    eachSourceFile(["insertUnmarkedConsentToken"], (sf, rel) => {
      const parentOf = parentsOf(sf)
      walk(sf, (n) => {
        if (!ts.isIdentifier(n) || n.text !== "insertUnmarkedConsentToken") return
        const p = parentOf.get(n)!
        if (ts.isFunctionDeclaration(p) && p.name === n) return
        let guard = "unguarded"
        for (let up: ts.Node | undefined = p; up && !ts.isFunctionLike(up); up = parentOf.get(up)) {
          if (!ts.isIfStatement(up)) continue
          let onRefusal = false
          walk(up.expression, (c) => {
            if (ts.isCallExpression(c) && calleeName(c) === "isRefusedByUnmarkedOnlyCheck") onRefusal = true
          })
          guard = onRefusal ? "on 651's refusal" : "another condition"
          break
        }
        uses.push(`${rel} ${enclosingFunctionName(n, parentOf)} ${guard}`)
      })
    })
    expect(uses).toEqual(["lib/oauth-tokens.ts mintAppAccessToken on 651's refusal"])
  })

  it("no refresh grant reissues an app token: the only refresh tokens are a social account's own", { timeout: SCAN_TIMEOUT_MS }, () => {
    // The token route takes an authorization code or an assertion (routes/oauth.ts),
    // never a refresh token. A connected social account keeps the platform's own
    // refresh token, which no Nodaro token comes from.
    const files: string[] = []
    eachSourceFile(["refresh_token"], (_sf, rel) => files.push(rel))
    expect(files.filter((rel) => !rel.startsWith("services/social/") && rel !== "routes/social-auth.ts")).toEqual([])
  })

  it("a plugin connection, a personal key and the Copilot never carry one", () => {
    expect(consentOnly(PLUGIN_SCOPES)).toEqual([])
    expect(consentOnly(PERSONAL_KEY_MCP_SCOPES)).toEqual([])
    for (const scope of CONSENT_ONLY_SCOPES) expect(PERSONAL_KEY_MCP_WITHHELD[scope]?.length ?? 0, scope).toBeGreaterThan(30)
    for (const surface of THREAD_SURFACES) expect(consentOnly(copilotSurface(surface).scopes), surface).toEqual([])
    const personal = mcpSessionScopes({ authKind: "api_token", apiToken: { id: "t", userId: "u", name: "k", workflowIds: [], rateLimit: 30, tokenHash: "h", workspaceId: null } } as never)
    expect(consentOnly(personal)).toEqual([])
    expect(mcpSessionScopes({ authKind: "jwt" } as never)).toEqual([])
  })
})
