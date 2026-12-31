import { autoreplyFacebookReady } from "../../lib/autoreply-facebook-column.js"
import { supabase } from "../../lib/supabase.js"
import { ruleColumns, ruleFromRow, type Rule, type RuleRow } from "./rules.js"

/**
 * Writes and reads the signed-in owner makes from the auto-reply page.
 * Every query is scoped to the owner's user id, so one person never sees or
 * changes another person's rules or history.
 */

export interface SendSummary {
  id: string
  ruleId: string | null
  connectionId: string
  channel: "instagram" | "facebook"
  kind: string
  status: string
  reason: string | null
  recipientUsername: string | null
  commentId: string | null
  createdAt: string
}

interface SendRow {
  id: string
  rule_id: string | null
  connection_id: string
  channel?: string | null
  kind: string
  status: string
  reason: string | null
  recipient_username: string | null
  comment_id: string | null
  created_at: string
}

const sendOf = (row: SendRow): SendSummary => ({
  id: row.id,
  ruleId: row.rule_id,
  connectionId: row.connection_id,
  channel: row.channel === "facebook" ? "facebook" : "instagram",
  kind: row.kind,
  status: row.status,
  reason: row.reason,
  recipientUsername: row.recipient_username,
  commentId: row.comment_id,
  createdAt: row.created_at,
})

export async function insertRule(userId: string, connectionId: string, fields: Record<string, unknown>): Promise<Rule> {
  const { data, error } = await supabase
    .from("ig_autoreply_rules")
    .insert({ ...fields, user_id: userId, connection_id: connectionId })
    .select(ruleColumns())
    .single()
  if (error) throw new Error(error.message)
  return ruleFromRow(data as unknown as RuleRow)
}

export async function updateRule(userId: string, ruleId: string, fields: Record<string, unknown>): Promise<Rule> {
  const { data, error } = await supabase
    .from("ig_autoreply_rules")
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq("id", ruleId)
    .eq("user_id", userId)
    .select(ruleColumns())
    .single()
  if (error) throw new Error(error.message)
  return ruleFromRow(data as unknown as RuleRow)
}

/** True when a rule was deleted, false when the owner has no such rule. */
export async function deleteRule(userId: string, ruleId: string): Promise<boolean> {
  const { data, error } = await supabase.from("ig_autoreply_rules").delete().eq("id", ruleId).eq("user_id", userId).select("id")
  if (error) throw new Error(error.message)
  return (data?.length ?? 0) > 0
}

export interface SendsFilter {
  connectionId?: string
  ruleId?: string
  status?: "sent" | "failed" | "skipped"
  before?: string
  limit?: number
}

export async function listSends(userId: string, filter: SendsFilter): Promise<SendSummary[]> {
  let query = supabase
    .from("ig_autoreply_sends")
    .select(`id, rule_id, connection_id, kind, status, reason, recipient_username, comment_id, created_at${autoreplyFacebookReady() ? ", channel" : ""}`)
    .eq("user_id", userId)
  if (filter.connectionId) query = query.eq("connection_id", filter.connectionId)
  if (filter.ruleId) query = query.eq("rule_id", filter.ruleId)
  if (filter.status) query = query.eq("status", filter.status)
  if (filter.before) query = query.lt("created_at", filter.before)
  const { data, error } = await query.order("created_at", { ascending: false }).limit(filter.limit ?? 50)
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as SendRow[]).map(sendOf)
}

export interface SendCountFilter {
  since: string
  status: string
  connectionId?: string
  kinds?: string[]
  ruleId?: string
}

export async function countSends(userId: string, filter: SendCountFilter): Promise<number> {
  let query = supabase
    .from("ig_autoreply_sends")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", filter.status)
    .gte("created_at", filter.since)
  if (filter.connectionId) query = query.eq("connection_id", filter.connectionId)
  if (filter.kinds) query = query.in("kind", filter.kinds)
  if (filter.ruleId) query = query.eq("rule_id", filter.ruleId)
  const { count, error } = await query
  if (error) throw new Error(error.message)
  return count ?? 0
}
