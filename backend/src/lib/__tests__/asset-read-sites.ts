// @test-watches backend/src/**/*.ts
/**
 * The user-facing reads of `assets`, as the guards over them read the source.
 *
 * There is no single read funnel for `assets` — each route and MCP tool
 * queries it itself — so two guards hold every user-facing read to a rule:
 * `asset-restricted-reads.test.ts` (a restricted file reads as one that does
 * not exist) and `asset-file-reads.test.ts` (a row with no address is no
 * file). Both scan the same reads, found here, so they cannot disagree on
 * which reads there are.
 *
 * A read is a `.from("assets")` chain with a `.select(` and no write, a call
 * of a database function that returns `assets` rows (ASSET_ROW_FUNCTIONS —
 * a read of the table by another door, held to the same rules), or a chain
 * on another table whose select embeds `assets` (`assets!…`, `:assets(`), in
 * a file outside the internal directories below. Those are exempt as a whole,
 * each for its stated reason: they run jobs, delete bytes, sweep storage or
 * show an administrator everything, and never list a user's files to them.
 *
 * A third guard, `asset-companions-answers.test.ts`, holds what a row is
 * ANSWERED with (no answer carries the row's companions, in its metadata or in
 * its own column): it reads the same chains plus the writes that select their
 * row back, and the admin routes too (`answeringAssetChains`), since an
 * administrator's answer is an answer.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"

/**
 * Database functions that return `SETOF public.assets`, called with
 * `.rpc("<name>", …)`. A new one joins this list (its migration says so).
 */
export const ASSET_ROW_FUNCTIONS: readonly string[] = [
  // migration 688: the library's favorites filter (lib/library-listing.ts).
  "library_assets_by_favorite",
]

const SRC = join(__dirname, "..", "..")

/** Directory prefixes (and file patterns) whose reads are internal, with why. */
export const INTERNAL_ASSET_READERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^workers\//, "job execution: a worker reads what the job it runs refers to"],
  [/^services\//, "the workflow engine and artifact services, server-side"],
  [/^providers\//, "provider adapters, server-side"],
  [/^scripts\//, "operator scripts"],
  [/^ee\/scripts\//, "operator scripts"],
  [/^ee\/billing\//, "storage accounting and cleanup count every file"],
  [/^ee\/pipelines\/(?!stages\/post-merge\.ts)/, "pipeline orchestration internals; the one read that reaches the user (the final output's address in the completion event, stages/post-merge.ts) filters"],
  [/^ee\/lib\/trends\//, "trend runs' own files, read to delete them"],
  [/^ee\/routes\/admin[^/]*\.ts$/, "admin tools see every file"],
  [/^ee\/copilot\/(?!tools\/asset-refs\.ts)/, "a Copilot turn's own bookkeeping; the model's asset reads are in tools/asset-refs.ts, which filters"],
  [/^lib\/(asset-delete|media-delete|key-ownership|site-capture-store|scraped-media|saved-post-still|retained-images|retained-videos)\.ts$/, "who owns stored bytes, and the copies kept of them: a restricted file still owns its bytes until the purge"],
  [/^lib\/(media-import|media-url-import|asset-records)\.ts$/, "an import's own write and its dedup pre-check"],
  [/^lib\/rights-complaints\.ts$/, "a complaint is matched against every file, restricted ones first of all"],
  [/^lib\/content-restrictions\.ts$/, "the restriction itself"],
  [/^lib\/(app-expunge-targets|collect-app-r2-keys|app-run-content)\.ts$/, "expunging a published app's content, every file included"],
  [/^lib\/private-plugins\/(?!toolkit\.ts)/, "the plugin toolkit's internals; its one asset read in toolkit.ts filters"],
]

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === "__tests__" || name === "node_modules" || name === "generated") continue
      walk(p, out)
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) {
      out.push(p)
    }
  }
  return out
}

/** The chain that starts at `start`: every following line while a paren is
 *  open, or while the next line continues it (`.`, `//`, `)`). */
function chainAt(lines: readonly string[], start: number): string {
  const out: string[] = []
  let depth = 0
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!
    out.push(line)
    for (const ch of line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "")) {
      if (ch === "(") depth++
      else if (ch === ")") depth--
    }
    const next = lines[i + 1]?.trim() ?? ""
    if (depth <= 0 && !/^(\.|\/\/|\))/.test(next)) break
    if (out.length > 40) break
  }
  return out.join("\n")
}

export interface AssetRead {
  /** Path under backend/src, `/`-separated. */
  readonly file: string
  /** 1-based line of the `.from(…)` call. */
  readonly line: number
  /** The chain from that line on (see `chainAt`). */
  readonly chain: string
  /** The three lines above that line: where a comment about the read sits. */
  readonly above: string
  /** The three lines above, then the `.from(` line up to the call: where a call that wraps the chain opens. */
  readonly lead: string
  /** A read of `assets` itself; false for another table's select that embeds `assets`. */
  readonly fromAssets: boolean
}

/** A file outside the internal directories (`INTERNAL_ASSET_READERS`). */
const isUserFacing = (file: string) => !INTERNAL_ASSET_READERS.some(([re]) => re.test(file))

/** The admin routes: internal to the reads above (an administrator sees every file), yet what they answer is still an answer. */
const ADMIN_ROUTES = /^ee\/routes\/admin[^/]*\.ts$/

/** Every user-facing read of `assets` under backend/src (see the header). */
export function userFacingAssetReads(): AssetRead[] {
  return assetChains(isUserFacing, false)
}

/**
 * Every chain that can answer a caller an `assets` row: the user-facing reads,
 * the user-facing writes that select their row back (`.update(…).select()`),
 * and the admin routes' reads and writes alike.
 */
export function answeringAssetChains(): AssetRead[] {
  return assetChains((file) => isUserFacing(file) || ADMIN_ROUTES.test(file), true)
}

/** The chains on `assets` in the files `include` admits; `writes`: a write that selects its row back counts too. */
function assetChains(include: (file: string) => boolean, writes: boolean): AssetRead[] {
  const reads: AssetRead[] = []
  for (const abs of walk(SRC)) {
    const file = relative(SRC, abs).split(sep).join("/")
    if (!include(file)) continue
    const lines = readFileSync(abs, "utf8").replace(/\r\n/g, "\n").split("\n")
    lines.forEach((line, i) => {
      const rpc = line.match(/\.rpc\(\s*["']([a-z_]+)["']/)
      if (rpc && ASSET_ROW_FUNCTIONS.includes(rpc[1]!)) {
        // A function returning assets rows: a read of the table whatever it selects (a count names no select).
        const chain = chainAt(lines, i)
        const above = lines.slice(Math.max(0, i - 3), i).join("\n")
        reads.push({ file, line: i + 1, chain, above, lead: `${above}\n${line.slice(0, rpc.index)}`, fromAssets: true })
        return
      }
      const from = line.match(/\.from\(["']([a-z_]+)["']\)/)
      if (!from) return
      const chain = chainAt(lines, i)
      const fromAssets = from[1] === "assets"
      // An assets embed in another table's select (`still:assets!thumbnail_asset_id(...)`, `x:assets(...)`).
      const embed = !fromAssets && /\.select\([\s\S]*?(\bassets!|:assets\()/.test(chain)
      if (!fromAssets && !embed) return
      if (fromAssets && !chain.includes(".select(")) return
      if (fromAssets && !writes && /\.(update|insert|upsert|delete)\(/.test(chain)) return
      const above = lines.slice(Math.max(0, i - 3), i).join("\n")
      reads.push({ file, line: i + 1, chain, above, lead: `${above}\n${line.slice(0, from.index)}`, fromAssets })
    })
  }
  return reads
}

/** The text of the chain's first `.select(…)` call, between its parentheses ("" when it has none). */
export function selectArgs(chain: string): string {
  const start = chain.indexOf(".select(")
  if (start === -1) return ""
  let depth = 0
  for (let i = start + ".select".length; i < chain.length; i++) {
    const ch = chain[i]
    if (ch === "(") depth++
    else if (ch === ")" && --depth === 0) return chain.slice(start + ".select(".length, i)
  }
  return chain.slice(start + ".select(".length)
}
