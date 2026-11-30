import { supabase } from "../../lib/supabase.js"
import { daysBetween } from "./facts/types.js"
import type { Risk, Stage } from "./models/health.js"
import { orgHealth, SEAT_DAYS, seatsKnownOn, type OrgHealth } from "./models/org-health.js"
import { readResult } from "./store.js"

/**
 * One organization for the admin, next to the per-user view: members, who is
 * active, seats in use, spend and health (migration 873 reads it). Shown to
 * admins of the platform only; what an organization's people make is never in
 * it.
 */

export interface OrgMember {
  readonly userId: string
  readonly email: string | null
  readonly fullName: string | null
  readonly role: string
  readonly status: string
  readonly joinedAt: string
  readonly lastActiveOn: string | null
  /** Ran something or visited in the last 30 days. */
  readonly seatInUse: boolean
  readonly runs30: number
  readonly visits30: number
  /** Credits of the organization they used in the last 30 days. */
  readonly credits30: number
  readonly score: number | null
  readonly risk: Risk | null
  readonly stage: Stage | null
}

export interface OrgWorkspace {
  readonly id: string
  readonly name: string
  readonly archivedAt: string | null
  readonly members: number
  readonly allocated: number | null
  readonly reserved: number | null
  readonly spent: number | null
  readonly credits30: number
}

export interface OrgCredits {
  /** To spend: what no workspace was given yet, and what the workspaces' budgets still hold. */
  readonly left: number
  /** Of them, what no workspace was given yet: nothing can run on it until one is. */
  readonly unallocated: number
  readonly purchased: number
  readonly allocated: number
}

export interface OrganizationView {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly kind: string
  readonly status: string
  readonly createdAt: string
  readonly owner: { readonly userId: string; readonly email: string | null; readonly fullName: string | null } | null
  /** Invited, and not answered yet. */
  readonly invited: number
  readonly health: OrgHealth
  readonly spend: { readonly last30: number; readonly before30: number }
  /** Null where it has no account of credits yet. */
  readonly credits: OrgCredits | null
  readonly members: readonly OrgMember[]
  readonly workspaces: readonly OrgWorkspace[]
}

interface RpcMember {
  user_id: string; role: string; status: string; joined_at: string; email: string | null; full_name: string | null
  last_active_on: string | null; runs_30: number; visits_30: number; credits_30: number; score: number | null; risk: Risk | null; stage: Stage | null
}
interface RpcWorkspace {
  id: string; name: string; archived_at: string | null; members: number
  allocated_credits: number | null; reserved_credits: number | null; spent_credits: number | null; credits_30: number
}
interface RpcOrganization {
  organization: { id: string; name: string; slug: string; kind: string; status: string; created_at: string; owner: { user_id: string; email: string | null; full_name: string | null } | null }
  credits: { left: number; unallocated: number; purchased: number; allocated: number } | null
  invited: number
  spent: { last_30: number; before_30: number }
  members: RpcMember[]
  workspaces: RpcWorkspace[]
}

const memberView = (m: RpcMember, today: string): OrgMember => ({
  userId: m.user_id, email: m.email, fullName: m.full_name, role: m.role, status: m.status, joinedAt: m.joined_at, lastActiveOn: m.last_active_on,
  seatInUse: m.status === "active" && m.last_active_on !== null && daysBetween(m.last_active_on, today) < SEAT_DAYS,
  runs30: Number(m.runs_30), visits30: Number(m.visits_30), credits30: Number(m.credits_30), score: m.score, risk: m.risk, stage: m.stage,
})

function creditsOf(c: RpcOrganization["credits"]): OrgCredits | null {
  return c ? { left: Number(c.left), unallocated: Number(c.unallocated), purchased: Number(c.purchased), allocated: Number(c.allocated) } : null
}

export function organizationView(answer: RpcOrganization, today: string, visitsSince: string | null): OrganizationView {
  const { organization: o } = answer
  const credits = creditsOf(answer.credits)
  const spend = { last30: Number(answer.spent.last_30), before30: Number(answer.spent.before_30) }
  return {
    id: o.id, name: o.name, slug: o.slug, kind: o.kind, status: o.status, createdAt: o.created_at,
    owner: o.owner ? { userId: o.owner.user_id, email: o.owner.email, fullName: o.owner.full_name } : null,
    invited: Number(answer.invited ?? 0),
    health: orgHealth({
      today,
      visitsSince,
      status: o.status,
      members: answer.members.map((m) => ({ status: m.status, role: m.role, lastActiveOn: m.last_active_on, risk: m.risk })),
      spent30: spend.last30,
      spentBefore30: spend.before30,
      creditsLeft: credits?.left ?? null,
    }),
    spend,
    credits,
    members: answer.members.map((m) => memberView(m, today)),
    workspaces: answer.workspaces.map((w) => ({
      id: w.id, name: w.name, archivedAt: w.archived_at, members: Number(w.members),
      allocated: w.allocated_credits, reserved: w.reserved_credits, spent: w.spent_credits, credits30: Number(w.credits_30),
    })),
  }
}

const today = (): string => new Date().toISOString().slice(0, 10)

/** One organization; null when there is none by that id. */
export async function readOrganization(id: string, on: string = today()): Promise<OrganizationView | null> {
  const [{ data, error }, overview] = await Promise.all([supabase.rpc("analytics_organization", { p_org: id, p_today: on }), readResult("overview")])
  if (error) throw new Error(`[analytics] an organization could not be read: ${error.message}`)
  return data ? organizationView(data as RpcOrganization, on, overview?.data.visitsSince ?? null) : null
}

export interface OrganizationLine {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly status: string
  readonly createdAt: string
  readonly seats: number
  readonly seatsInUse: number
  /** Without visits on all of the days it is at least so many. */
  readonly seatsKnown: boolean
  readonly spent30: number
  readonly creditsLeft: number | null
}

/** Every organization, the biggest spender first. */
export async function readOrganizations(on: string = today()): Promise<readonly OrganizationLine[]> {
  const [{ data, error }, overview] = await Promise.all([supabase.rpc("analytics_organizations", { p_today: on }), readResult("overview")])
  if (error) throw new Error(`[analytics] the organizations could not be read: ${error.message}`)
  const rows = (data ?? []) as { id: string; name: string; kind: string; status: string; created_at: string; members: number; in_use: number; spent_30: number; credits_left: number | null }[]
  const seatsKnown = seatsKnownOn(on, overview?.data.visitsSince ?? null)
  return rows.map((r) => ({
    id: r.id, name: r.name, kind: r.kind, status: r.status, createdAt: r.created_at,
    seats: Number(r.members), seatsInUse: Number(r.in_use), seatsKnown, spent30: Number(r.spent_30), creditsLeft: r.credits_left === null ? null : Number(r.credits_left),
  }))
}
