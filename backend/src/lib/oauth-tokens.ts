import { createHash, randomBytes } from "node:crypto"
import { supabase } from "./supabase.js"
import { formatScopeString, isConsentOnlyScope } from "./scopes.js"
import { isMissingColumnError } from "./postgrest-errors.js"
import { ASSERTION_EXCHANGE_GRANT_TYPE, CONSENT_GRANT_TYPE, exchangeGrantScopes } from "./app-token-scopes.js"

export const ACCESS_TOKEN_TTL_DAYS = 90

// The grant type each token is written with: CONSENT_GRANT_TYPE for a
// consent's (the consent screen, the plugin connect), ASSERTION_EXCHANGE_GRANT_TYPE
// for an exchange's. What each means for a token's scopes is
// lib/app-token-scopes.ts's.
export { ASSERTION_EXCHANGE_GRANT_TYPE, CONSENT_GRANT_TYPE }

/** An exchanged token that expired longer ago than this is pruned at the grant's next exchange (the connected-apps view reads a grant's tokens). */
const EXCHANGED_TOKEN_KEEP_MS = 24 * 60 * 60 * 1000

export interface MintInput {
  appId: string
  userId: string
  scopes: string[]
  /**
   * Set ONLY by the MCP assertion exchange (`routes/oauth-assertion-exchange.ts`):
   * the token lives `ttlSeconds` instead of 90 days, carries the exchange's
   * grant type, and a grant the person revoked is never revived (they revoked
   * it; only a consent of their own brings it back). Absent: a consent's
   * writes, its token marked CONSENT_GRANT_TYPE.
   */
  assertionExchange?: { ttlSeconds: number }
}

export type MintResult =
  | { ok: true; accessToken: string; tokenType: "Bearer"; scope: string; expiresIn: number }
  /** `revoked`, `not_migrated` (the database lacks the grant-type column) and `consent_only` (a consent-only scope asked) only for an exchange. */
  | { ok: false; failed: "authorization" | "token" | "revoked" | "not_migrated" | "consent_only" }

export function hashToken(plaintext: string): string {
  return createHash("sha256").update(plaintext).digest("hex")
}

function newPlaintext(): string {
  return `ndr_app_${randomBytes(32).toString("hex")}`
}

/**
 * Mints an `ndr_app_` access token for a consented grant: upserts the app↔user
 * authorization (re-consenting revives a revoked one) and stores only the
 * token's hash. Shared by the RFC 6749 token endpoint, the plugin connect
 * handshake and the MCP assertion exchange, so the paths cannot drift in what
 * a token is.
 */
export async function mintAppAccessToken(input: MintInput): Promise<MintResult> {
  if (input.assertionExchange) return mintExchangedAccessToken(input, input.assertionExchange.ttlSeconds)

  const { data: auth, error: authErr } = await supabase
    .from("developer_app_authorizations")
    .upsert(
      {
        app_id: input.appId,
        user_id: input.userId,
        scopes_granted: input.scopes,
        revoked_at: null,
      },
      { onConflict: "app_id,user_id" },
    )
    .select("id")
    .single()
  if (authErr || !auth) return { ok: false, failed: "authorization" }

  const plaintext = newPlaintext()
  const expiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString()

  const row: TokenRow = {
    authorization_id: auth.id,
    token_hash: hashToken(plaintext),
    token_prefix: `${plaintext.slice(0, 12)}...`,
    expires_at: expiresAt,
  }
  let { error: tokErr } = await supabase.from("developer_app_tokens").insert({ ...row, grant_type: CONSENT_GRANT_TYPE })
  if (tokErr && isRefusedByUnmarkedOnlyCheck(tokErr)) ({ error: tokErr } = await insertUnmarkedConsentToken(row))
  if (tokErr) return { ok: false, failed: "token" }

  return {
    ok: true,
    accessToken: plaintext,
    tokenType: "Bearer",
    scope: formatScopeString(input.scopes),
    expiresIn: ACCESS_TOKEN_TTL_DAYS * 24 * 60 * 60,
  }
}

/** A token row as every mint writes it, before its grant type. */
interface TokenRow {
  authorization_id: string
  token_hash: string
  token_prefix: string
  expires_at: string
}

/**
 * The constraint migration 651 put on `developer_app_tokens.grant_type`: it
 * allows only NULL and the exchange's value, so it refuses CONSENT_GRANT_TYPE.
 * Migration 915 drops it for a constraint of another name, so this refusal
 * happens only on a database migration 915 has not reached (staging, which
 * shares the production database, until the production release).
 */
const UNMARKED_ONLY_CHECK = "developer_app_tokens_grant_type_check"

/**
 * Exactly that refusal: a check violation (23514) of that constraint. Any other
 * error, of another constraint or of another kind, is not this. The error's
 * details hold the refused row (the token's hash and prefix), so it is never
 * logged or passed on.
 */
function isRefusedByUnmarkedOnlyCheck(error: { code?: string | null; message?: string | null }): boolean {
  return error.code === "23514" && typeof error.message === "string" && error.message.includes(`"${UNMARKED_ONLY_CHECK}"`)
}

/**
 * The consent mint's one fallback: the token written without a grant type, as
 * every consent token was before migration 915, where the database still has
 * migration 651's check. It reads as a consent's (UNMARKED_TOKEN_IS_CONSENT).
 * After the production release of migration 915: remove this function and its
 * call (the follow-up that flips UNMARKED_TOKEN_IS_CONSENT).
 */
async function insertUnmarkedConsentToken(row: TokenRow) {
  return supabase.from("developer_app_tokens").insert(row)
}

/** How many times the exchange reads the grant again when a write landed between its read and its own. */
const EXCHANGE_GRANT_ATTEMPTS = 3

/**
 * The exchange's grant row: the person's existing (app, person) authorization,
 * or a new one, holding the scopes asked (the latest grant decides, as a
 * consent's upsert does) and the consent-only scopes the person approved on
 * the consent screen (`exchangeGrantScopes`), so the tokens that screen issued
 * keep them; the exchange's own tokens never use those (lib/app-token-scopes.ts).
 *
 * A REVOKED row is never revived. The write is a compare-and-set on the row's
 * `updated_at` (its trigger moves it on every update) and on `revoked_at is
 * null`, so neither a revoke nor a consent landing between the read and the
 * write is overwritten: the row is read again and the write recomputed.
 */
async function exchangeAuthorization(input: MintInput): Promise<{ id: string } | "revoked" | "error"> {
  for (let attempt = 0; attempt < EXCHANGE_GRANT_ATTEMPTS; attempt++) {
    const { data: existing, error: readErr } = await supabase
      .from("developer_app_authorizations")
      .select("id, revoked_at, scopes_granted, updated_at")
      .eq("app_id", input.appId)
      .eq("user_id", input.userId)
      .maybeSingle()
    if (readErr) return "error"
    if (existing) {
      const row = existing as { id: string; revoked_at: string | null; scopes_granted: string[] | null; updated_at: string }
      if (row.revoked_at) return "revoked"
      const { data: updated, error: updateErr } = await supabase
        .from("developer_app_authorizations")
        .update({ scopes_granted: exchangeGrantScopes(row.scopes_granted, input.scopes) })
        .eq("id", row.id)
        .eq("updated_at", row.updated_at)
        .is("revoked_at", null)
        .select("id")
        .maybeSingle()
      if (updateErr) return "error"
      if (updated) return { id: (updated as { id: string }).id }
      // Revoked or rewritten since the read: read it again.
      continue
    }
    const { data: created, error: insertErr } = await supabase
      .from("developer_app_authorizations")
      .insert({ app_id: input.appId, user_id: input.userId, scopes_granted: input.scopes })
      .select("id")
      .single()
    if (!insertErr && created) return { id: (created as { id: string }).id }
    // A consent or a concurrent exchange made the row first: read it again.
    if (insertErr?.code !== "23505") return "error"
  }
  return "error"
}

let grantTypeColumnSeen = false

/** Tests only: forget that the column was seen. */
export function __resetGrantTypeColumnProbeForTests(): void {
  grantTypeColumnSeen = false
}

/**
 * Whether the database has migration 651's `grant_type` column, asked BEFORE
 * the exchange writes anything: on a database without it the exchange must
 * neither issue a token nor create the person's grant (which their Connected
 * apps would then list). Remembered once seen, never while absent.
 */
async function grantTypeColumnPresent(): Promise<boolean | "error"> {
  if (grantTypeColumnSeen) return true
  const { error } = await supabase.from("developer_app_tokens").select("grant_type").limit(0)
  if (error) return isMissingColumnError(error) ? false : "error"
  grantTypeColumnSeen = true
  return true
}

async function mintExchangedAccessToken(input: MintInput, ttlSeconds: number): Promise<MintResult> {
  // An exchange has no consent click, so it never grants a consent-only scope
  // (lib/scopes.ts). The route asks for none; this refuses before anything is written.
  if (input.scopes.some(isConsentOnlyScope)) return { ok: false, failed: "consent_only" }
  const column = await grantTypeColumnPresent()
  if (column === "error") return { ok: false, failed: "token" }
  if (!column) return { ok: false, failed: "not_migrated" }

  const auth = await exchangeAuthorization(input)
  if (auth === "error") return { ok: false, failed: "authorization" }
  if (auth === "revoked") return { ok: false, failed: "revoked" }

  const plaintext = newPlaintext()
  const now = Date.now()
  const { error: tokErr } = await supabase.from("developer_app_tokens").insert({
    authorization_id: auth.id,
    token_hash: hashToken(plaintext),
    token_prefix: `${plaintext.slice(0, 12)}...`,
    expires_at: new Date(now + ttlSeconds * 1000).toISOString(),
    grant_type: ASSERTION_EXCHANGE_GRANT_TYPE,
  })
  // Until migration 651 reaches the database the token cannot be recorded as
  // exchanged, so none is issued: fail closed, never an unmarked token.
  if (tokErr) return { ok: false, failed: isMissingColumnError(tokErr) ? "not_migrated" : "token" }

  // Housekeeping, never a reason to refuse: an application exchanges again
  // whenever it needs a token, so a grant's exchanged tokens are pruned once
  // they expired over a day ago.
  try {
    await supabase
      .from("developer_app_tokens")
      .delete()
      .eq("authorization_id", auth.id)
      .eq("grant_type", ASSERTION_EXCHANGE_GRANT_TYPE)
      .lt("expires_at", new Date(now - EXCHANGED_TOKEN_KEEP_MS).toISOString())
  } catch {
    // best-effort
  }

  return { ok: true, accessToken: plaintext, tokenType: "Bearer", scope: formatScopeString(input.scopes), expiresIn: ttlSeconds }
}
