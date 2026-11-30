/**
 * READ-ONLY report on the welcome credits' two parts, which the platform no
 * longer gives (one figure, for a yes to product emails, as before migration
 * 862). The table and its function stay in the database; this says whether
 * any account was ever paid through them, so none is left half-paid unseen.
 *
 * It prints:
 *   - the stored `welcome_offer_enabled` and `welcome_offer_split_enabled` rows;
 *   - how many accounts hold a `welcome_grant_parts` row, by part count and by
 *     `profiles.free_grant_state`;
 *   - the accounts with a part paid but not the whole grant (one part only),
 *     and the withheld accounts holding parts (an activation now pays them the
 *     whole figure), as 8-character id prefixes.
 *
 * Writes nothing. Prints no environment values, no user content, no full user
 * ids. Every table is read in pages, so PostgREST's row cap never undercounts.
 *
 * Usage: npx tsx backend/scripts/welcome-split-audit.ts [--rows 50]
 */
import "dotenv/config"
import { createClient } from "@supabase/supabase-js"

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const ROW_LIMIT = Number(arg("rows", "50"))

const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing from the environment")
  process.exit(1)
}
const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

const PAGE = 1000
const CHUNK = 100

interface PartRow {
  user_id: string
  part: string
  credits: number
}

async function settings(): Promise<Record<string, unknown>> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("key, value")
    .in("key", ["welcome_offer_enabled", "welcome_offer_split_enabled"])
  if (error) throw new Error(`app_settings read failed: ${error.message}`)
  return Object.fromEntries(((data ?? []) as Array<{ key: string; value: unknown }>).map((r) => [r.key, r.value]))
}

async function allParts(): Promise<PartRow[]> {
  const out: PartRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("welcome_grant_parts")
      .select("user_id, part, credits")
      .order("user_id", { ascending: true })
      .order("part", { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`welcome_grant_parts read failed: ${error.message}`)
    out.push(...((data ?? []) as PartRow[]))
    if (!data || data.length < PAGE) break
  }
  return out
}

async function grantStates(userIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const { data, error } = await supabase.from("profiles").select("id, free_grant_state").in("id", userIds.slice(i, i + CHUNK))
    if (error) throw new Error(`profiles read failed: ${error.message}`)
    for (const r of (data ?? []) as Array<{ id: string; free_grant_state: string | null }>) map.set(r.id, r.free_grant_state ?? "(none)")
  }
  return map
}

function tally(values: Iterable<string>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const v of values) out[v] = (out[v] ?? 0) + 1
  return out
}

const prefix = (id: string): string => id.slice(0, 8)

async function main(): Promise<void> {
  const stored = await settings()
  console.log("welcome_offer_enabled:", JSON.stringify(stored.welcome_offer_enabled ?? null))
  console.log("welcome_offer_split_enabled:", JSON.stringify(stored.welcome_offer_split_enabled ?? null))

  const rows = await allParts()
  const byUser = new Map<string, PartRow[]>()
  for (const row of rows) byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row])
  const users = [...byUser.keys()]
  const states = await grantStates(users)

  console.log("part rows:", rows.length, "accounts holding parts:", users.length)
  console.log("by part count:", tally(users.map((u) => `${byUser.get(u)?.length ?? 0} part(s)`)))
  console.log("by grant state:", tally(users.map((u) => states.get(u) ?? "(no profile)")))

  const halfPaid = users.filter((u) => states.get(u) === "granted" && (byUser.get(u)?.length ?? 0) < 2)
  const withheld = users.filter((u) => states.get(u) === "withheld")
  console.log(`granted with a part paid but not the whole grant: ${halfPaid.length}`)
  for (const u of halfPaid.slice(0, ROW_LIMIT)) {
    const parts = byUser.get(u) ?? []
    console.log(`  ${prefix(u)}  ${parts.map((p) => `${p.part}=${p.credits}`).join(" ")}`)
  }
  console.log(`withheld holding parts (an activation pays the whole figure): ${withheld.length}`)
  for (const u of withheld.slice(0, ROW_LIMIT)) console.log(`  ${prefix(u)}  ${(byUser.get(u) ?? []).map((p) => p.part).join(" ")}`)
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
