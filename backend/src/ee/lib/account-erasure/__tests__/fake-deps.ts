import type { InventoryRow, OnDelete } from "../columns.js"
import type { ErasureDeps, OutsideCopies, TargetAccount } from "../types.js"
import type { StoragePlan } from "../storage.js"

/**
 * An in-memory world for the erase: an account, the database's answer per
 * column, and a log of every write in order. A write can be made to fail.
 */

export const ADMIN = "00000000-0000-4000-8000-0000000000a1"
export const USER = "00000000-0000-4000-8000-0000000000b1"
export const EMAIL = "Person@Example.test"

export interface Column {
  schema?: string
  table: string
  column: string
  link?: string
  onDelete: OnDelete | null
  rows: number
  /** Rows left after the account's deletion (default: 0 for cascade/set_null, else `rows`). */
  rowsAfterDelete?: number
  error?: string
}

export interface World {
  target: TargetAccount
  columns: Column[]
  outside: OutsideCopies
  plan: StoragePlan
  roleRefusal: Awaited<ReturnType<ErasureDeps["roleRefusal"]>>
  selfRoleRefusal: Awaited<ReturnType<ErasureDeps["selfRoleRefusal"]>>
  held: boolean
  liveSubscription: boolean
  loops: boolean
  remainingFiles: number
  fail: Set<string>
  log: string[]
  audits: Array<Record<string, unknown>>
  deleted: boolean
}

export function world(over: Partial<World> = {}): World {
  return {
    target: { authUser: { id: USER, email: EMAIL }, profile: { email: EMAIL, role: "user" } },
    columns: [
      { table: "profiles", column: "id", link: "auth.users", onDelete: "cascade", rows: 1 },
      { table: "jobs", column: "user_id", link: "profiles", onDelete: "cascade", rows: 3 },
      { table: "admin_messages", column: "user_id", link: "auth.users", onDelete: "set_null", rows: 2 },
      { table: "credit_transactions", column: "user_id", link: "profiles", onDelete: "set_null", rows: 5 },
      { table: "app_earnings", column: "runner_id", link: "auth.users", onDelete: "no_action", rows: 1 },
      { table: "retained_image_gc", column: "user_id", link: "name", onDelete: null, rows: 1 },
      { table: "copilot_turns", column: "user_id", link: "name", onDelete: null, rows: 4, rowsAfterDelete: 1 },
    ],
    outside: {
      connections: [{ platform: "youtube", platform_user_id: "yt-1", access_token_encrypted: "enc", refresh_token_encrypted: null }],
      characters: [{ id: "char-1", trainingInFlight: null, trained: true }],
      voiceIds: ["voice-1"],
      visitorIds: ["visitor-1"],
      stripeCustomerId: "cus_1",
      everPaid: false,
    },
    plan: { prefixes: ["uploads/image/x/"], keys: ["a", "b"], keptShared: 1, editorKeys: ["e1"], editorBucket: true },
    roleRefusal: null,
    selfRoleRefusal: null,
    held: false,
    liveSubscription: false,
    loops: true,
    remainingFiles: 0,
    fail: new Set(),
    log: [],
    audits: [],
    deleted: false,
    ...over,
  }
}

function rowsOf(w: World, c: Column): number {
  if (!w.deleted) return c.rows
  if (c.rowsAfterDelete !== undefined) return c.rowsAfterDelete
  return c.onDelete === "cascade" || c.onDelete === "set_null" ? 0 : c.rows
}

export function fakeDeps(w: World): ErasureDeps {
  const act = async (name: string): Promise<void> => {
    w.log.push(name)
    if (w.fail.has(name)) throw new Error(`${name} failed`)
  }
  const find = (table: string, column: string) => w.columns.find((c) => c.table === table && c.column === column)
  return {
    readTarget: async () => w.target,
    roleRefusal: async () => w.roleRefusal,
    inventory: async (): Promise<InventoryRow[]> =>
      w.columns.map((c) => ({
        table_schema: c.schema ?? "public",
        table_name: c.table,
        column_name: c.column,
        link: c.link ?? "profiles",
        on_delete: c.onDelete,
        row_count: c.error ? null : rowsOf(w, c),
        error: c.error ?? null,
      })),
    legalHold: async () => w.held,
    liveSubscription: async () => w.liveSubscription,
    selfRoleRefusal: async () => w.selfRoleRefusal,
    cancelSubscriptions: async () => {
      await act("cancelSubscriptions")
      w.liveSubscription = false
      return 1
    },
    outsideCopies: async () => w.outside,
    loopsConfigured: () => w.loops,
    planStorage: async () => {
      await act("planStorage")
      return w.plan
    },
    deleteStorage: async (plan) => {
      await act("deleteStorage")
      return { deleted: plan.keys.length, failed: [], kept: 0, editorDeleted: plan.editorKeys.length, editorFailed: 0 }
    },
    remainingFiles: async () => w.remainingFiles,
    blockSignIn: async () => act("blockSignIn"),
    unblockSignIn: async () => act("unblockSignIn"),
    deleteLoopsContact: async (who) => {
      await act(`loops:${"email" in who ? "email" : "userId"}`)
      return { absent: false }
    },
    deleteStripeCustomer: async (id) => act(`stripe:${id}`),
    deleteTrainedModel: async (_u, c) => act(`lora:${c.id}`),
    deleteProviderVoice: async (id) => {
      await act(`voice:${id}`)
      return true
    },
    prepareColumn: async (_s, table, column, _u, plan) => {
      await act(`prepare:${plan.kind}:${table}.${column}`)
      const c = find(table, column)
      if (c) c.rows = 0
    },
    sweepColumn: async (_s, table, column) => {
      await act(`sweep:${table}.${column}`)
      const c = find(table, column)
      if (c) c.rowsAfterDelete = 0
    },
    deleteAuthUser: async () => {
      await act("deleteAuthUser")
      w.deleted = true
      w.target = { authUser: null, profile: null }
    },
    revokeConnection: async (c) => act(`revoke:${c.platform}`),
    forgetVisitors: async () => act("forgetVisitors"),
    forgetSegmentAddress: async (email) => act(`segment:${email}`),
    audit: async (_u, payload) => {
      w.audits.push(payload)
    },
  }
}
