import { supabase } from "../../lib/supabase.js"

/**
 * "Which product did this user sign up through", derived the same way the rest
 * of the app attributes activity: the `app_slug` on the user's EARLIEST
 * non-default project (the client-app-origin system, migration 271). One source
 * of truth — reused by every notification stream, and the rule the account
 * funnel files accounts by (funnel_account_facts, migrations 891 and 912).
 *
 * At the instant of signup a user usually has no project yet. Then the product
 * is where the account signed up: the tool its sign-up page was about, else
 * the site of that page (profiles.signup_tool / signup_site, written once by
 * POST /v1/profile/signup-origin, migration 912), else "unknown" — an account
 * whose page wrote nothing (an older account, a page that does not report).
 */

/** Where an account signed up, as its profile records it (migration 912). */
export interface SignupOrigin {
  readonly tool: string | null
  readonly site: string | null
}

/**
 * The product of an account: its earliest non-default project's slug ("app"
 * for the native app, whose projects carry none), else the tool it signed up
 * on, else the site, else "unknown". The SQL twin is funnel_account_facts'
 * `product` (migration 912).
 */
export function signupProductOf(project: { readonly appSlug: string | null | undefined } | null, origin: SignupOrigin | null): string {
  if (project) return project.appSlug || "app"
  return origin?.tool ?? origin?.site ?? "unknown"
}

interface OriginRow {
  id?: string
  signup_tool?: string | null
  signup_site?: string | null
}

const originOf = (row: OriginRow | null | undefined): SignupOrigin | null =>
  row ? { tool: row.signup_tool ?? null, site: row.signup_site ?? null } : null

export async function signupProduct(userId: string): Promise<string> {
  const { data, error } = await supabase
    .from("projects")
    .select("app_slug")
    .eq("user_id", userId)
    .not("is_default", "is", true) // `IS NOT TRUE` — keeps non-default projects (false) and legacy null rows
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) return "unknown"
  const row = data as { app_slug?: string | null } | null
  if (row) return signupProductOf({ appSlug: row.app_slug }, null)
  const profile = await supabase.from("profiles").select("signup_tool, signup_site").eq("id", userId).maybeSingle()
  return signupProductOf(null, profile.error ? null : originOf(profile.data as OriginRow | null))
}

/** Batch form for the digest: one query for a set of users, earliest non-default
 *  project per user reduced in JS, then one read of the profiles of those
 *  without a project. Returns a Map keyed by user_id. */
export async function signupProductsFor(userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (userIds.length === 0) return out
  const { data, error } = await supabase
    .from("projects")
    .select("user_id, app_slug, created_at")
    .in("user_id", userIds)
    .not("is_default", "is", true)
    .order("created_at", { ascending: true })
  if (error || !data) {
    for (const id of userIds) out.set(id, "unknown")
    return out
  }
  // Rows are created_at-ascending; the FIRST row seen per user is the earliest.
  for (const r of data as Array<{ user_id: string; app_slug: string | null }>) {
    if (!out.has(r.user_id)) out.set(r.user_id, signupProductOf({ appSlug: r.app_slug }, null))
  }
  const withoutProject = userIds.filter((id) => !out.has(id))
  if (withoutProject.length === 0) return out
  const profiles = await supabase.from("profiles").select("id, signup_tool, signup_site").in("id", withoutProject)
  const origins = new Map<string, SignupOrigin | null>()
  if (!profiles.error) for (const row of (profiles.data ?? []) as OriginRow[]) if (row.id) origins.set(row.id, originOf(row))
  for (const id of withoutProject) out.set(id, signupProductOf(null, origins.get(id) ?? null))
  return out
}
