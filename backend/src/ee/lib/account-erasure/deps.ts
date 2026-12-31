import type { FastifyRequest } from "fastify"
import { supabase } from "../../../lib/supabase.js"
import { hasCredits } from "../../../lib/config.js"
import { userHasHeldContent } from "../../../lib/legal-hold.js"
import { isMissingTableError } from "../../../lib/postgrest-errors.js"
import { invalidateAuthCache } from "../../../middleware/auth.js"
import { deleteCharacterLora } from "../../../providers/replicate/training.js"
import { deleteProviderVoice } from "../../../providers/elevenlabs/voice-from-preview.js"
import { stopTrainingInFlight } from "../../../lib/character-training-stop.js"
import { REMOVED_CONNECTION_COLUMNS, revokeRemovedConnection } from "../../../services/social/revoke-connection.js"
import { BAN_DURATION, blockRefusal } from "../account-blocking.js"
import { recordAdminAction } from "../admin-actions.js"
import { deleteContact, isLoopsConfigured } from "../loops-client.js"
import { readLiveOrClaimedSubscriptions } from "../../billing/downgrade-floor.js"
import { getStripe } from "../../billing/stripe-client.js"
import type { InventoryRow } from "./columns.js"
import { deleteStorage, planStorage, remainingInAccountFolders } from "./storage.js"
import type { Connection, ErasureDeps, OutsideCopies, RefusalCode, TrainedCharacter } from "./types.js"

/**
 * The erase's reads and writes against this deployment's database, storage
 * and the services that hold copies. The order and the checks are in
 * erase.ts; nothing here decides whether to go on.
 */

const CHUNK = 100

function must<T>(what: string, res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(`${what} could not be read: ${res.error.message}`)
  return (res.data ?? ([] as unknown)) as T
}

/** Only tables PostgREST serves are written; a column elsewhere is refused (it is a blocker in columns.ts). */
function publicOnly(schema: string, table: string): string {
  if (schema !== "public") throw new Error(`${schema}.${table} is not in the public schema`)
  return table
}

async function readTarget(userId: string) {
  const { data, error } = await supabase.auth.admin.getUserById(userId)
  const status = (error as { status?: number } | null)?.status
  if (error && status !== 404) throw new Error(`The account could not be read: ${error.message}`)
  const authUser = data?.user ? { id: data.user.id, email: data.user.email ?? null } : null
  const profile = must<{ email: string | null; role: string | null } | null>(
    "The profile",
    await supabase.from("profiles").select("email, role").eq("id", userId).maybeSingle(),
  )
  return { authUser, profile }
}

async function roleRefusal(adminId: string, userId: string): Promise<RefusalCode | null> {
  const r = await blockRefusal(adminId, userId)
  switch (r) {
    case null:
    case "not_found": // a profile already gone: nothing of a role to protect, the payer was checked first
      return null
    case "cannot_block_self":
      return "cannot_erase_self"
    default:
      return r
  }
}

/** The roles the person cannot delete from Settings: an admin, the owner/operators, the deployment payer. */
async function selfRoleRefusal(userId: string): Promise<RefusalCode | null> {
  // blockRefusal compares the acting account first; no account has this id, so only the target's own role decides.
  const r = await blockRefusal(SELF_SERVICE_ACTOR, userId)
  return r === null || r === "not_found" || r === "cannot_block_self" ? null : r
}
const SELF_SERVICE_ACTOR = "self-service"

async function inventory(userId: string): Promise<readonly InventoryRow[]> {
  const { data, error } = await supabase.rpc("admin_user_erasure_inventory", { p_user_id: userId })
  if (error) throw new Error(`What the database holds for the account could not be read: ${error.message}`)
  return ((data ?? []) as InventoryRow[]).map((r) => ({ ...r, row_count: r.row_count === null ? null : Number(r.row_count) }))
}

async function liveSubscription(userId: string): Promise<boolean> {
  if (!hasCredits()) return false
  const { data, error } = await readLiveOrClaimedSubscriptions<{ id: string }>("id", (q) => q.eq("user_id", userId))
  if (error) throw new Error(`The subscriptions could not be read: ${error.message}`)
  return data.length > 0
}

/** Cancels every live (or claimed) subscription at Stripe now, without proration; one Stripe already ended counts as cancelled. */
async function cancelSubscriptions(userId: string): Promise<number> {
  const { data, error } = await readLiveOrClaimedSubscriptions<{ stripe_subscription_id: string | null }>("stripe_subscription_id", (q) => q.eq("user_id", userId))
  if (error) throw new Error(`The subscriptions could not be read: ${error.message}`)
  const ids = [...new Set(data.flatMap((r) => (r.stripe_subscription_id ? [r.stripe_subscription_id] : [])))]
  const stripe = getStripe()
  for (const id of ids) {
    try {
      const cancelled = await stripe.subscriptions.cancel(id, { prorate: false, invoice_now: false })
      if (cancelled?.status === "canceled") continue
    } catch (err) {
      if ((err as { code?: string }).code === "resource_missing") continue
      const again = await stripe.subscriptions.retrieve(id).catch(() => null)
      if (again?.status === "canceled") continue
      throw err
    }
    const again = await stripe.subscriptions.retrieve(id)
    if (again.status !== "canceled") throw new Error(`Stripe did not confirm the cancel: the subscription is ${again.status}`)
  }
  return ids.length
}

/** Ever paid money: a paid row in our ledger, or a charge in the Stripe mirror. */
async function everPaid(userId: string, customerId: string | null): Promise<boolean> {
  const paid = must<{ id: string }[]>(
    "The payments",
    await supabase.from("transactions").select("id").eq("user_id", userId).gt("amount_usd", 0).limit(1),
  )
  if (paid.length > 0) return true
  if (!customerId) return false
  const charges = await supabase.from("stripe_charges").select("id").eq("customer_id", customerId).limit(1)
  if (charges.error) {
    if (isMissingTableError(charges.error)) return false
    throw new Error(`The Stripe charges could not be read: ${charges.error.message}`)
  }
  return (charges.data ?? []).length > 0
}

async function outsideCopies(userId: string): Promise<OutsideCopies> {
  const connections = must<Connection[]>(
    "The social connections",
    await supabase
      .from("social_connections")
      .select(REMOVED_CONNECTION_COLUMNS)
      .eq("user_id", userId),
  )
  const chars = must<
    { id: string; lora_training_status: string | null; lora_training_replicate_id: string | null; lora_replicate_version: string | null }[]
  >(
    "The characters",
    await supabase
      .from("characters")
      .select("id, lora_training_status, lora_training_replicate_id, lora_replicate_version")
      .eq("user_id", userId),
  )
  const characters: TrainedCharacter[] = chars.flatMap((c) => {
    const inFlight = (c.lora_training_status === "queued" || c.lora_training_status === "training") && c.lora_training_replicate_id
    const trained = Boolean(c.lora_replicate_version) || c.lora_training_status === "succeeded"
    return inFlight || trained ? [{ id: c.id, trainingInFlight: inFlight ? c.lora_training_replicate_id : null, trained }] : []
  })
  const ownVoices = must<{ elevenlabs_voice_id: string | null }[]>(
    "The saved voices",
    await supabase.from("voice_clones").select("elevenlabs_voice_id").eq("user_id", userId).not("elevenlabs_voice_id", "is", null),
  )
  const voiceIds: string[] = []
  for (const id of new Set(ownVoices.flatMap((v) => (v.elevenlabs_voice_id ? [v.elevenlabs_voice_id] : [])))) {
    const others = must<{ id: string }[]>(
      "The saved voices",
      await supabase.from("voice_clones").select("id").eq("elevenlabs_voice_id", id).neq("user_id", userId).limit(1),
    )
    if (others.length === 0) voiceIds.push(id)
  }
  const visits = must<{ visitor_id: string | null }[]>(
    "The visits",
    await supabase.from("visitor_sessions").select("visitor_id").eq("user_id", userId).not("visitor_id", "is", null),
  )
  const customer = must<{ stripe_customer_id: string } | null>(
    "The Stripe customer",
    await supabase.from("stripe_customers").select("stripe_customer_id").eq("user_id", userId).maybeSingle(),
  )
  const stripeCustomerId = customer?.stripe_customer_id ?? null
  return {
    connections,
    characters,
    voiceIds,
    visitorIds: [...new Set(visits.flatMap((v) => (v.visitor_id ? [v.visitor_id] : [])))],
    stripeCustomerId,
    everPaid: await everPaid(userId, stripeCustomerId),
  }
}

async function blockSignIn(userId: string): Promise<void> {
  const { error } = await supabase.auth.admin.updateUserById(userId, { ban_duration: BAN_DURATION })
  if (error) throw new Error(error.message)
  invalidateAuthCache(userId)
}

async function unblockSignIn(userId: string): Promise<void> {
  const { error } = await supabase.auth.admin.updateUserById(userId, { ban_duration: "none" })
  if (error) throw new Error(error.message)
  invalidateAuthCache(userId)
}

async function deleteLoopsContact(who: { email: string } | { userId: string }): Promise<{ absent: boolean }> {
  const r = await deleteContact(who)
  if (!r.ok) throw new Error(`Loops answered ${r.status ?? "nothing"}: ${r.error ?? "unknown error"}`)
  return { absent: r.absent === true }
}

async function deleteStripeCustomer(customerId: string): Promise<void> {
  try {
    await getStripe().customers.del(customerId)
  } catch (err) {
    if ((err as { code?: string }).code === "resource_missing") return
    throw err
  }
}

async function deleteTrainedModel(userId: string, c: TrainedCharacter): Promise<void> {
  if (c.trainingInFlight) await stopTrainingInFlight(userId, c.trainingInFlight)
  // Idempotent: a model already gone answers 404, which counts as deleted.
  await deleteCharacterLora(`nodaroai/char-${c.id}`)
}

async function prepareColumn(schema: string, table: string, column: string, userId: string, plan: Parameters<ErasureDeps["prepareColumn"]>[4]) {
  const t = publicOnly(schema, table)
  const write =
    plan.kind === "delete_first"
      ? await supabase.from(t).delete().eq(column, userId)
      : plan.kind === "unlink_first"
        ? await supabase.from(t).update({ [column]: null }).eq(column, userId)
        : plan.kind === "scrub_first"
          ? await supabase.from(t).update(Object.fromEntries(plan.fields.map((f) => [f, null]))).eq(column, userId)
          : null
  if (write === null) throw new Error(`${plan.kind} is not a step before the deletion`)
  if (write.error) throw new Error(write.error.message)
}

async function sweepColumn(schema: string, table: string, column: string, userId: string): Promise<void> {
  const { error } = await supabase.from(publicOnly(schema, table)).delete().eq(column, userId)
  if (error) throw new Error(error.message)
}

async function deleteAuthUser(userId: string): Promise<void> {
  const { error } = await supabase.auth.admin.deleteUser(userId)
  if (error) throw new Error(error.message)
  invalidateAuthCache(userId)
}

async function forgetVisitors(visitorIds: readonly string[]): Promise<void> {
  for (let i = 0; i < visitorIds.length; i += CHUNK) {
    const ids = visitorIds.slice(i, i + CHUNK)
    for (const table of ["pageviews", "journey_events", "visitor_sessions"]) {
      const { error } = await supabase.from(table).delete().in("visitor_id", ids).is("user_id", null)
      if (error) throw new Error(`${table}: ${error.message}`)
    }
  }
}

async function forgetSegmentAddress(email: string): Promise<void> {
  const { error } = await supabase.from("segment_clears").delete().eq("email", email.trim().toLowerCase())
  if (error && !isMissingTableError(error)) throw new Error(error.message)
}

/** The live implementation, for one admin request (the audit line names its admin). */
export function liveErasureDeps(req: FastifyRequest): ErasureDeps {
  return {
    readTarget,
    roleRefusal,
    inventory,
    legalHold: userHasHeldContent,
    liveSubscription,
    selfRoleRefusal,
    cancelSubscriptions,
    outsideCopies,
    loopsConfigured: isLoopsConfigured,
    planStorage: (userId) => planStorage(userId, req.log),
    deleteStorage: (plan) => deleteStorage(plan, req.log),
    remainingFiles: remainingInAccountFolders,
    blockSignIn,
    unblockSignIn,
    deleteLoopsContact,
    deleteStripeCustomer,
    deleteTrainedModel,
    deleteProviderVoice,
    prepareColumn,
    sweepColumn,
    deleteAuthUser,
    revokeConnection: (c) => revokeRemovedConnection(c),
    forgetVisitors,
    forgetSegmentAddress,
    audit: (userId, payload) => recordAdminAction(req, "account_erase", userId, payload),
  }
}

/**
 * The live implementation for a person deleting their own account. The audit
 * line names no admin: the acting account is the one being deleted, so the
 * row keeps the account id as its target and `actor: "self"` in its payload.
 */
export function liveSelfErasureDeps(req: FastifyRequest): ErasureDeps {
  return {
    ...liveErasureDeps(req),
    audit: (userId, payload) => recordSelfErasure(req, userId, payload),
  }
}

async function recordSelfErasure(req: FastifyRequest, userId: string, payload: Record<string, unknown>): Promise<void> {
  // admin_user_id stays null: it references auth.users, and the account is gone by the time the line is written.
  const { error } = await supabase.from("admin_actions").insert({
    admin_user_id: null,
    action: "account_erase",
    target_type: "user",
    target_id: userId,
    reason: null,
    payload,
  })
  if (error) req.log.error({ err: error, targetId: userId }, "self-service erase audit write failed")
}
