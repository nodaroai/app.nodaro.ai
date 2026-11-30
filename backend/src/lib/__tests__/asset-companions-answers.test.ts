// @test-watches backend/src/**/*.ts
/**
 * NO ANSWER CARRIES A ROW'S COMPANIONS (lib/asset-companions.ts).
 *
 * An `assets` row's companions (the keys and sizes of its job's secondary
 * files) are the platform's bookkeeping for the row's delete and refund: in
 * its server-only `companions` column (migration 864), or in
 * `metadata.companions` on a row from before it. The row keeps them; a caller
 * is never answered them. There is no single answer funnel for `assets`, so
 * this guard holds every chain that can answer a caller a row's `metadata` or
 * its `companions` column — a user-facing read, a write that selects its row
 * back, and the admin routes' (`answeringAssetChains`, asset-read-sites.ts) —
 * whose select takes either (named, every column, a bare `.select()`, or a
 * database function's whole rows, which carry the column too) to say, with a
 * `// companions-read: <why>` comment in or just above the chain, what becomes
 * of them: answered through `answerableAssetRow` (a whole row) or
 * `withoutCompanions` (its metadata, the other columns named one by one), or
 * read for named keys only and never answered whole.
 * The answers themselves are pinned beside each route: routes/__tests__/
 * library-companions.test.ts (`GET /v1/library`, both sources),
 * ee/routes/__tests__/admin-asset-companions.test.ts (promote, demote), and
 * the named-keys reads in browse-uploads-file-rows.test.ts (browse_uploads)
 * and favorites-feed.test.ts (`GET /v1/favorites`, `list_favorites`' files).
 *
 * The internal directories (`INTERNAL_ASSET_READERS`) are exempt as a whole:
 * the reads that delete, refund and account for files must see the companions
 * as stored, and never answer a row.
 */
import { describe, expect, it } from "vitest"
import { answeringAssetChains, selectArgs } from "./asset-read-sites.js"

/** The columns that can carry a row's companions: its `metadata` (a row written before the column) and the column itself. */
const CARRIES_COMPANIONS = /\b(?:metadata|companions)\b|\*/

/** Whether the chain reads rows with a column that can carry their companions. */
export function takesMetadata(chain: string, fromAssets = true): boolean {
  // A count answers no row.
  if (/\bhead\s*:\s*true\b/.test(chain)) return false
  if (!fromAssets) {
    // Another table's select embedding `assets`: what the embed itself selects.
    const embeds = [...chain.matchAll(/(?:\bassets![\w]*|:assets)\(([^)]*)\)/g)].map((m) => m[1] ?? "")
    return embeds.some((cols) => CARRIES_COMPANIONS.test(cols))
  }
  // A database function's rows with no select: every column.
  if (!chain.includes(".select(")) return chain.includes(".rpc(")
  const args = selectArgs(chain)
  // No columns (a write's `.select()`: the whole row), every column, either column itself,
  // or columns the source does not spell out (a variable).
  return args.trim() === "" || CARRIES_COMPANIONS.test(args) || !/["'`]/.test(args)
}

const saysWhy = (chain: string, above: string) => /companions-read:\s*\S/.test(chain) || /companions-read:\s*\S/.test(above)

describe("every chain that can answer a row's metadata says what becomes of its companions", () => {
  const chains = answeringAssetChains()
  const sites = chains.filter((c) => takesMetadata(c.chain, c.fromAssets))

  it("finds the chains it guards (the scan is not vacuous)", () => {
    // GET /v1/library's page, from the table and through the favorites function.
    expect(sites.filter((s) => s.file === "lib/library-listing.ts")).toHaveLength(2)
    // The admin's promote and demote: each reads the row to merge, then answers the row it wrote.
    expect(sites.filter((s) => s.file === "ee/routes/admin.ts")).toHaveLength(4)
    // browse_uploads, the favorites feed, Copilot's asset refs: named keys only.
    expect(sites.some((s) => s.file === "lib/mcp/tools/gallery.ts")).toBe(true)
    expect(sites.some((s) => s.file === "lib/favorites-feed.ts")).toBe(true)
    expect(sites.some((s) => s.file === "ee/copilot/tools/asset-refs.ts")).toBe(true)
    // The deletes and the accounting are not here: they read the companions as stored.
    expect(sites.some((s) => s.file === "lib/asset-delete.ts" || s.file === "lib/key-ownership.ts")).toBe(false)
  })

  it("each one carries a companions-read: reason", () => {
    const missing = sites.filter((s) => !saysWhy(s.chain, s.above)).map((s) => `${s.file}:${s.line}`)
    expect(missing).toEqual([])
  })
})

describe("the scanner's own reading", () => {
  it("reads a row's metadata from the select, and nothing else", () => {
    expect(takesMetadata(`.from("assets")\n.select("id, metadata")`)).toBe(true)
    expect(takesMetadata(`.from("assets")\n.select("id, companions")`)).toBe(true)
    expect(takesMetadata(`.from("assets")\n.select("*" + embed())`)).toBe(true)
    expect(takesMetadata(`.from("assets")\n.update({ a: 1 })\n.eq("id", id)\n.select()\n.single()`)).toBe(true)
    expect(takesMetadata(`.from("assets")\n.select(columns)`)).toBe(true)
    expect(takesMetadata(`.rpc("library_assets_by_favorite", args)`)).toBe(true)
    expect(takesMetadata(`.rpc("library_assets_by_favorite", args, { count: "exact", head: true })`)).toBe(false)
    expect(takesMetadata(`.from("assets")\n.select("id", { count: "exact", head: true })`)).toBe(false)
    expect(takesMetadata(`.from("assets")\n.select(\`id, r2_url, \${RESTRICTED_ASSET_COLUMN}\`)`)).toBe(false)
    expect(takesMetadata(`.from("assets")\n.insert({ metadata: m })\n.select("id")`)).toBe(false)
    expect(takesMetadata(`.from("saved_posts")\n.select("id, still:assets!thumbnail_asset_id(r2_url, metadata)")`, false)).toBe(true)
    expect(takesMetadata(`.from("saved_posts")\n.select("*, still:assets!thumbnail_asset_id(r2_url, r2_key)")`, false)).toBe(false)
    expect(takesMetadata(`.from("saved_posts")\n.select("id, still:assets!thumbnail_asset_id(r2_url, companions)")`, false)).toBe(true)
  })
})
