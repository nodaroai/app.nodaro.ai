import type { FastifyBaseLogger } from "fastify"
import { supabase } from "../../lib/supabase.js"
import { TIER_CREDITS } from "./stripe-config.js"

/**
 * The welcome credits in two parts (decided 2026-11-29): one for a yes to
 * product emails, one for a yes to measurement cookies. Each is paid once, on
 * its own, and stays paid when the consent is later withdrawn. Migration 862
 * (`welcome_grant_parts`, `claim_welcome_parts`) keeps the record; nothing
 * here runs until `welcome_offer_split_enabled` is on.
 */

export const WELCOME_PARTS = ["email", "measurement"] as const
export type WelcomePart = (typeof WELCOME_PARTS)[number]

/** Each part's credits: half of the free grant, the one figure both come from. */
export const WELCOME_PART_CREDITS = Math.floor(TIER_CREDITS.free / WELCOME_PARTS.length)

/** The `user_consents` kind a part answers. */
export const PART_CONSENT_KIND: Readonly<Record<WelcomePart, string>> = { email: "marketing_email", measurement: "measurement_cookies" }

export interface WelcomePartState {
  readonly credits: number
  readonly granted: boolean
}
export type WelcomePartsState = Readonly<Record<WelcomePart, WelcomePartState>>

function isPart(value: unknown): value is WelcomePart {
  return value === "email" || value === "measurement"
}

async function readRows(userId: string): Promise<Array<{ part: WelcomePart; credits: number }>> {
  const { data, error } = await supabase.from("welcome_grant_parts").select("part, credits").eq("user_id", userId)
  if (error) throw error
  return ((data ?? []) as Array<{ part?: unknown; credits?: unknown }>).flatMap((r) => (isPart(r.part) ? [{ part: r.part, credits: Number(r.credits) }] : []))
}

/**
 * Where the account stands on each part, or null when it has no parts: its
 * grant was made whole (before the split, or through the extension), or was
 * withheld or revoked. Throws on a failed read.
 */
export async function readWelcomeParts(userId: string, grantState: string | null): Promise<WelcomePartsState | null> {
  if (grantState !== "unclaimed" && grantState !== "granted") return null
  const rows = await readRows(userId)
  if (grantState === "granted" && rows.length === 0) return null
  const of = (part: WelcomePart): WelcomePartState => {
    const row = rows.find((r) => r.part === part)
    return row ? { credits: row.credits, granted: true } : { credits: WELCOME_PART_CREDITS, granted: false }
  }
  return { email: of("email"), measurement: of("measurement") }
}

export function hasOpenPart(parts: WelcomePartsState | null): boolean {
  return parts !== null && WELCOME_PARTS.some((p) => !parts[p].granted)
}

/** What a client that knows no parts may name: the email part while it is open, else the other. */
export function singleFigure(parts: WelcomePartsState): number {
  return parts.email.granted ? parts.measurement.credits : parts.email.credits
}

/** The recorded parts' credits: what an activation pays; null when the account has no parts. */
export async function recordedPartsCredits(userId: string): Promise<number | null> {
  const rows = await readRows(userId)
  return rows.length === 0 ? null : rows.reduce((sum, r) => sum + r.credits, 0)
}

/** The parts whose consent is granted now. Fails closed (none). */
export async function readConsentedParts(userId: string): Promise<WelcomePart[]> {
  try {
    const { data, error } = await supabase
      .from("user_consents")
      .select("kind")
      .eq("user_id", userId)
      .eq("status", "granted")
      .in("kind", Object.values(PART_CONSENT_KIND))
    if (error || !data) return []
    const kinds = new Set((data as Array<{ kind?: unknown }>).map((r) => r.kind))
    return WELCOME_PARTS.filter((p) => kinds.has(PART_CONSENT_KIND[p]))
  } catch {
    return []
  }
}

export interface PartsRow {
  did_claim?: boolean
  old_credits?: number | null
  new_credits?: number | null
  state?: string | null
  added?: unknown
}

/** The claim's own transaction (migration 862); `withhold` decides only an unclaimed account. */
export async function claimPartsRpc(userId: string, parts: readonly WelcomePart[], withhold: boolean): Promise<PartsRow | null> {
  const { data, error } = await supabase.rpc("claim_welcome_parts", {
    p_user_id: userId,
    p_parts: [...parts],
    p_part_credits: WELCOME_PART_CREDITS,
    p_withhold: withhold,
  })
  if (error) throw error
  return ((Array.isArray(data) ? data[0] : data) ?? null) as PartsRow | null
}

/**
 * After a consent was recorded on an account whose grant is already decided:
 * pays the part it answers, if it is still open. Never an unclaimed account
 * (the abuse gate decides that one first). Returns the credits added.
 */
export async function addConsentedParts(
  userId: string,
  grantState: string | null,
  ledger: (before: number, after: number) => Promise<void>,
  log: FastifyBaseLogger,
): Promise<number> {
  if (grantState !== "granted" && grantState !== "withheld") return 0
  const parts = await readConsentedParts(userId)
  if (parts.length === 0) return 0
  const row = await claimPartsRpc(userId, parts, false)
  const before = Number(row?.old_credits ?? 0)
  const after = Number(row?.new_credits ?? 0)
  if (row?.did_claim !== true || after <= before) return 0
  await ledger(before, after)
  log.info({ userId, added: row.added }, "welcome credits: part added")
  return after - before
}
