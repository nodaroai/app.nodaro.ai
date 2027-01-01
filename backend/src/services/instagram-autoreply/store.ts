import { autoreplyFacebookReady } from "../../lib/autoreply-facebook-column.js"
import { supabase } from "../../lib/supabase.js"
import { TOKEN_COLUMNS, type TokenBearingConnection } from "../social/connection-token.js"
import { withMetaUserIds } from "../social/meta-user-ids.js"
import { AUTOREPLY_PLATFORM } from "./config.js"
import { eventAccountId, type AutoreplyEvent } from "./delivery.js"
import { monthStart } from "./limits.js"
import { ruleColumns, ruleFromRow, type Channel, type Rule, type RuleRow } from "./rules.js"

/**
 * Database reads and writes for auto-replies. Every table is server-only
 * (RLS on, no policies); each read here is scoped to the owner by the caller.
 */

export type SendKind = "private_reply" | "dm" | "public_reply"
export type SendStatus = "sent" | "failed" | "skipped"

export interface AutoreplyConnection extends TokenBearingConnection {
  readonly user_id: string
  readonly platform_user_id: string
  readonly platform_username: string | null
  readonly platform_avatar_url: string | null
  readonly reconnect_needed: boolean | null
}

const CONNECTION_COLUMNS = `id, user_id, platform, platform_user_id, platform_username, platform_avatar_url, ${TOKEN_COLUMNS}, reconnect_needed`

/** The connections of one Instagram account, newest first (several people may have connected it). */
export async function connectionsForIgAccount(igAccountId: string): Promise<AutoreplyConnection[]> {
  const { data, error } = await supabase
    .from("social_connections") // tenant-scope-ignore: a webhook names the Instagram account, and every owner of it is answered for
    .select(CONNECTION_COLUMNS)
    .eq("platform", AUTOREPLY_PLATFORM)
    .eq("platform_user_id", igAccountId)
    .order("updated_at", { ascending: false })
  if (error) throw new Error(`connections could not be read: ${error.message}`)
  return (data ?? []) as unknown as AutoreplyConnection[]
}

/** Connections by id (the accounts a Facebook Page is linked to), newest first. */
export async function connectionsByIds(ids: readonly string[]): Promise<AutoreplyConnection[]> {
  if (ids.length === 0) return []
  const { data, error } = await supabase
    .from("social_connections") // tenant-scope-ignore: the ids come from Page rows a webhook named, each kept for its owner
    .select(CONNECTION_COLUMNS)
    .in("id", [...ids])
    .eq("platform", AUTOREPLY_PLATFORM)
    .order("updated_at", { ascending: false })
  if (error) throw new Error(`connections could not be read: ${error.message}`)
  return (data ?? []) as unknown as AutoreplyConnection[]
}

export async function ownedConnections(userId: string): Promise<AutoreplyConnection[]> {
  const { data, error } = await supabase
    .from("social_connections")
    .select(CONNECTION_COLUMNS)
    .eq("user_id", userId)
    .eq("platform", AUTOREPLY_PLATFORM)
    .order("created_at", { ascending: true })
  if (error) throw new Error(`connections could not be read: ${error.message}`)
  return (data ?? []) as unknown as AutoreplyConnection[]
}

export async function ownedConnection(userId: string, connectionId: string): Promise<AutoreplyConnection | null> {
  const { data, error } = await supabase
    .from("social_connections")
    .select(CONNECTION_COLUMNS)
    .eq("id", connectionId)
    .eq("user_id", userId)
    .eq("platform", AUTOREPLY_PLATFORM)
    .maybeSingle()
  if (error) throw new Error(`connection could not be read: ${error.message}`)
  return (data as unknown as AutoreplyConnection | null) ?? null
}

/**
 * Keep the Meta user ids a later login of this person named (the Facebook Page
 * login) with their connection, so Meta's data deletion callback finds it by
 * them too (services/social/meta-user-ids.ts). Nothing is written when every
 * id is already kept.
 */
export async function recordMetaUserIds(userId: string, connectionId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  const { data, error } = await supabase
    .from("social_connections")
    .select("metadata")
    .eq("id", connectionId)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) throw new Error(`connection could not be read: ${error.message}`)
  if (!data) return
  const current = ((data as { metadata?: unknown }).metadata ?? {}) as Record<string, unknown>
  const next = withMetaUserIds(current, ids)
  if (next === current) return
  const { error: updateError } = await supabase
    .from("social_connections")
    .update({ metadata: next })
    .eq("id", connectionId)
    .eq("user_id", userId)
  if (updateError) throw new Error(`connection could not be updated: ${updateError.message}`)
}

export async function rulesForConnection(connectionId: string, activeOnly: boolean): Promise<Rule[]> {
  let query = supabase
    .from("ig_autoreply_rules") // tenant-scope-ignore: the connection was read for its owner first
    .select(ruleColumns())
    .eq("connection_id", connectionId)
  if (activeOnly) query = query.eq("active", true)
  const { data, error } = await query.order("created_at", { ascending: true })
  if (error) throw new Error(`rules could not be read: ${error.message}`)
  return ((data ?? []) as unknown as RuleRow[]).map(ruleFromRow)
}

export async function ownedRules(userId: string, connectionId?: string): Promise<Rule[]> {
  let query = supabase.from("ig_autoreply_rules").select(ruleColumns()).eq("user_id", userId)
  if (connectionId) query = query.eq("connection_id", connectionId)
  const { data, error } = await query.order("created_at", { ascending: true })
  if (error) throw new Error(`rules could not be read: ${error.message}`)
  return ((data ?? []) as unknown as RuleRow[]).map(ruleFromRow)
}

export async function ownedRule(userId: string, ruleId: string): Promise<Rule | null> {
  const { data, error } = await supabase
    .from("ig_autoreply_rules")
    .select(ruleColumns())
    .eq("id", ruleId)
    .eq("user_id", userId)
    .maybeSingle()
  if (error) throw new Error(`rule could not be read: ${error.message}`)
  return data ? ruleFromRow(data as unknown as RuleRow) : null
}

export async function countOwnedRules(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from("ig_autoreply_rules")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
  if (error) throw new Error(`rules could not be counted: ${error.message}`)
  return count ?? 0
}

/** Connections of this owner that have at least one rule, other than `except`. */
export async function connectionsWithRules(userId: string): Promise<Set<string>> {
  const { data, error } = await supabase.from("ig_autoreply_rules").select("connection_id").eq("user_id", userId)
  if (error) throw new Error(`rules could not be read: ${error.message}`)
  return new Set(((data ?? []) as Array<{ connection_id: string }>).map((r) => r.connection_id))
}

/** Private replies and messages sent this UTC month by the owner: what the allowance counts. */
export async function dmsSentThisMonth(userId: string, now: Date = new Date()): Promise<number> {
  const { count, error } = await supabase
    .from("ig_autoreply_sends")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "sent")
    .in("kind", ["private_reply", "dm"])
    .gte("created_at", monthStart(now).toISOString())
  if (error) throw new Error(`sends could not be counted: ${error.message}`)
  return count ?? 0
}

export async function privateRepliesLastHour(connectionId: string, now: Date = new Date()): Promise<number> {
  const { count, error } = await supabase
    .from("ig_autoreply_sends") // tenant-scope-ignore: the connection was read for its owner first
    .select("id", { count: "exact", head: true })
    .eq("connection_id", connectionId)
    .eq("status", "sent")
    .in("kind", ["private_reply", "dm"])
    .gte("created_at", new Date(now.getTime() - 3_600_000).toISOString())
  if (error) throw new Error(`sends could not be counted: ${error.message}`)
  return count ?? 0
}

export async function alreadySentForComment(connectionId: string, commentId: string, kind: SendKind): Promise<boolean> {
  const { count, error } = await supabase
    .from("ig_autoreply_sends") // tenant-scope-ignore: the connection was read for its owner first
    .select("id", { count: "exact", head: true })
    .eq("connection_id", connectionId)
    .eq("comment_id", commentId)
    .eq("kind", kind)
    .eq("status", "sent")
  if (error) throw new Error(`sends could not be read: ${error.message}`)
  return (count ?? 0) > 0
}

/** Whether this rule already answered this person in the last 24 hours (a DM rule answers once a day per person). */
export async function ruleAnsweredRecently(ruleId: string, recipientId: string, now: Date = new Date()): Promise<boolean> {
  const { count, error } = await supabase
    .from("ig_autoreply_sends") // tenant-scope-ignore: the rule was read for its owner first
    .select("id", { count: "exact", head: true })
    .eq("rule_id", ruleId)
    .eq("recipient_id", recipientId)
    .eq("kind", "dm")
    .eq("status", "sent")
    .gte("created_at", new Date(now.getTime() - 24 * 3_600_000).toISOString())
  if (error) throw new Error(`sends could not be read: ${error.message}`)
  return (count ?? 0) > 0
}

export interface SendRecord {
  readonly userId: string
  readonly connectionId: string
  /** Where the reply went; Instagram when not said. */
  readonly channel?: Channel
  readonly ruleId: string | null
  readonly eventId: string | null
  readonly kind: SendKind
  readonly status: SendStatus
  readonly reason?: string | null
  readonly recipientId?: string | null
  readonly recipientUsername?: string | null
  readonly commentId?: string | null
  readonly messageId?: string | null
}

/**
 * Record one send. A second `sent` row for the same comment and kind is
 * refused by the unique index: that answer is a duplicate and is dropped.
 */
export async function recordSend(send: SendRecord): Promise<void> {
  const { error } = await supabase.from("ig_autoreply_sends").insert({
    user_id: send.userId,
    connection_id: send.connectionId,
    rule_id: send.ruleId,
    event_id: send.eventId,
    kind: send.kind,
    status: send.status,
    reason: send.reason ?? null,
    recipient_id: send.recipientId ?? null,
    recipient_username: send.recipientUsername ?? null,
    comment_id: send.commentId ?? null,
    message_id: send.messageId ?? null,
    ...(send.channel && autoreplyFacebookReady() ? { channel: send.channel } : {}),
  })
  if (error && error.code !== "23505") throw new Error(`send could not be recorded: ${error.message}`)
}

export async function touchContact(
  userId: string,
  connectionId: string,
  igsid: string,
  patch: { inboundAt?: Date; outboundAt?: Date; username?: string },
): Promise<void> {
  const row: Record<string, unknown> = { user_id: userId, connection_id: connectionId, igsid }
  if (patch.inboundAt) row.last_inbound_at = patch.inboundAt.toISOString()
  if (patch.outboundAt) row.last_outbound_at = patch.outboundAt.toISOString()
  if (patch.username) row.username = patch.username
  const { error } = await supabase.from("ig_autoreply_contacts").upsert(row, { onConflict: "connection_id,igsid" })
  if (error) throw new Error(`contact could not be saved: ${error.message}`)
}

export interface StoredEvent {
  readonly id: string
  readonly event_key: string
  readonly ig_account_id: string
  readonly field: string
  readonly payload: AutoreplyEvent
  readonly status: string
  readonly received_at: string
}

/**
 * Store an event once. Returns its id while it still waits to be handled (new,
 * or a repeat of one whose queueing failed), null for a repeat already handled.
 */
export async function storeEvent(event: AutoreplyEvent, field: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("ig_webhook_events")
    .upsert(
      { event_key: event.key, ig_account_id: eventAccountId(event), field, payload: event },
      { onConflict: "event_key", ignoreDuplicates: true },
    )
    .select("id")
  if (error) throw new Error(`event could not be stored: ${error.message}`)
  const rows = (data ?? []) as Array<{ id: string }>
  if (rows[0]) return rows[0].id
  const { data: existing, error: readError } = await supabase
    .from("ig_webhook_events")
    .select("id, status")
    .eq("event_key", event.key)
    .maybeSingle()
  if (readError) throw new Error(`event could not be read: ${readError.message}`)
  const row = existing as { id: string; status: string } | null
  return row && row.status === "pending" ? row.id : null
}

export async function loadEvent(eventId: string): Promise<StoredEvent | null> {
  const { data, error } = await supabase
    .from("ig_webhook_events")
    .select("id, event_key, ig_account_id, field, payload, status, received_at")
    .eq("id", eventId)
    .maybeSingle()
  if (error) throw new Error(`event could not be read: ${error.message}`)
  return (data as unknown as StoredEvent | null) ?? null
}

export async function finishEvent(eventId: string, status: "processed" | "ignored" | "failed", errorText?: string): Promise<void> {
  await supabase
    .from("ig_webhook_events")
    .update({ status, error: errorText ? errorText.slice(0, 500) : null, processed_at: new Date().toISOString() })
    .eq("id", eventId)
}

/** Old events go after 30 days: they are kept only to drop repeated deliveries (Meta retries for 36 hours). An account's events also go at once when its last connection is removed (trigger in migration 999129). */
export async function pruneOldEvents(now: Date = new Date()): Promise<void> {
  await supabase
    .from("ig_webhook_events")
    .delete()
    .lt("received_at", new Date(now.getTime() - 30 * 24 * 3_600_000).toISOString())
}
