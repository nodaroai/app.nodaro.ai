// @reads docs/**/*.{md,txt}
/**
 * The public docs' prices against the charged price (see scripts/lib/docs-prices.ts).
 *
 *   npm run docs:prices                 every annotated figure vs the charged price; exit 1 on a mismatch
 *   npm run docs:prices -- --fix        rewrite every annotated figure to the charged price
 *   npm run docs:prices -- --base       the same check before any pricing settings apply (the price-table
 *                                       rows) — for checking which id a figure was priced from
 *   npm run docs:prices -- --live <url> every annotated figure vs a running deployment's
 *                                       POST /v1/credits/model-costs (read-only)
 *   npm run docs:prices -- --live <url> --write
 *                                       THE REFRESH PATH for docs-price-settings.json's `charged`
 *                                       snapshot: prices every STATIC_CREDIT_COSTS id (and every
 *                                       plugin-priced id a page quotes) on the deployment, and
 *                                       records exactly the ones it charges differently from the
 *                                       in-repo rule — an admin's runtime reprice, a plugin's price
 *                                       or a route's (the video models of `charged_models`; another
 *                                       model's are left out and named: its pages multiply the
 *                                       rows) — dropping entries that now agree. Exit 1 when a page
 *                                       states another price than the deployment's for one left
 *                                       out. Then run `npx tsx scripts/template-prices.ts --fix`,
 *                                       `--fix` and `gen:skills`, so cards, docs, skills and MCP
 *                                       hints follow, and `--live <url>` to hold every figure to
 *                                       the deployment.
 *
 * `credits-llm-rate:` figures (the per-model LLM rates, docs/pricing/llm-models.md, and worked
 * examples of one call) are priced from the per-model rate cards at the global setting. `--live`
 * holds each model's rates to the deployment through the estimate it quotes for that model on that
 * lane (`llm-chat:<model>[:direct]`): a deployment whose rates or setting differ quotes a different
 * estimate. A one-call figure has no live id and is checked in-repo only.
 *
 * The in-repo price is STATIC_CREDIT_COSTS charged at docs-price-settings.json by the server's own
 * price-table rule (chargedPriceTableFrom). Needs the same stub env as gen:skills to import the billing module.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  DOCS_PRICE_SETTINGS_FILE,
  REPO_ROOT,
  annotationIds,
  chargedSnapshot,
  docsPricing,
  figuresLeftWrong,
  listPricedPages,
  llmFigurePricing,
  loadDocsPriceSettings,
  priceOf,
  readDocFigures,
  rewriteDocFigures,
  statesDefaultProviderPrice,
  type Annotation,
  type DocFigure,
} from "./lib/docs-prices.js"

const args = process.argv.slice(2)
const fix = args.includes("--fix")
const write = args.includes("--write")
const base = args.includes("--base")
const liveAt = args.indexOf("--live")
const liveUrl = liveAt >= 0 ? args[liveAt + 1] : undefined

// The docs describe the hosted deployment: speech priced by length, and LLM calls metered per model
// (Nodaro Cloud with no rollback — a metered price key is priced nowhere otherwise, so `--fix` would
// leave every estimate the pages state untouched). Set before the billing module (and the config it
// parses at import) loads, whatever the shell's .env says.
process.env.SPEECH_LENGTH_PRICING_ENABLED ??= "true"
process.env.EDITION = "cloud"
delete process.env.LLM_TIER_PRICING_ROLLBACK
// …and with the metered LLM schema (551 + 552 + 554) applied: the R33 gate is not asked of a database.
const { assumeLlmMeteredSchemaReadyForDocs } = await import("../src/lib/llm-metered-schema-gate.js")
assumeLlmMeteredSchemaReadyForDocs()
const { unitQuoteCreditId } = await import("@nodaro/shared/credits")
const { getLlmModel, llmPriceKey, supportsAdvancedMode } = await import("@nodaro/shared/llm-models")
const { llmPossibleLanes } = await import("../src/lib/pricing/llm-cost.js")
const { STATIC_CREDIT_COSTS, chargedCredits, chargedPriceTableFrom } = await import("../src/ee/billing/credits.js")

const settings = base ? { cost_markup_percent: 0, service_margin_percent: {}, charged: {} } : loadDocsPriceSettings()
const table = chargedPriceTableFrom(new Map(), settings)
const { chargeOf, rateOf } = docsPricing(table, chargedCredits, settings.charged)
const llmOf = llmFigurePricing(settings)
const valueOf = (a: Annotation) => priceOf(a, chargeOf, rateOf, llmOf)
// The same figure before any pricing settings: a page still quoting the row is told so.
const rows = docsPricing(chargedPriceTableFrom(new Map(), { cost_markup_percent: 0, service_margin_percent: {} }), chargedCredits, {})
const llmRows = llmFigurePricing({ cost_markup_percent: 0 })
const rowOf = (a: Annotation) => {
  try {
    return priceOf(a, rows.chargeOf, rows.rateOf, llmRows)
  } catch {
    return undefined
  }
}

async function livePrices(url: string, ids: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (let i = 0; i < ids.length; i += 50) {
    const res = await fetch(`${url.replace(/\/$/, "")}/v1/credits/model-costs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ models: ids.slice(i, i + 50) }),
    })
    if (!res.ok) throw new Error(`${url}: POST /v1/credits/model-costs → ${res.status}`)
    Object.assign(out, ((await res.json()) as { data: Record<string, number> }).data)
  }
  return out
}

/** A term's id as the live endpoint prices it: a whole-run quote id for more than one unit. */
const liveId = (id: string, units: number) => (units === 1 ? id : unitQuoteCreditId(id, units))

/**
 * The metered price key whose live estimate prices `modelId` on `lane` (Generate Text's typical
 * call): the bare key when that lane is the model's default, `:direct` when Advanced mode pins it
 * there — or undefined when no key quotes that lane (a fallback-only lane).
 */
function llmLiveKey(modelId: string, lane: "kie" | "direct"): string | undefined {
  const model = getLlmModel(modelId)
  if (!model) return undefined
  if (llmPossibleLanes(model)[0] === lane) return llmPriceKey("llm-chat", modelId)
  if (lane === "direct" && supportsAdvancedMode(modelId)) return llmPriceKey("llm-chat", modelId, undefined, true)
  return undefined
}

/**
 * Rewrites the `charged` snapshot from the deployment at `url` (`chargedSnapshot` decides which
 * ids): every id the deployment prices differently from the in-repo rule (STATIC_CREDIT_COSTS at
 * the file's settings), plus the plugin-priced ids the pages quote. The pricing settings
 * themselves, and the video models whose own prices the pages state, are not read from a
 * deployment; the file states them. So a price left out that a page states otherwise is an
 * error: nothing here mends it, and a setting the file no longer mirrors looks just like it.
 */
async function refreshSnapshot(url: string, all: DocFigure[]): Promise<void> {
  const current = loadDocsPriceSettings()
  const rule = chargedPriceTableFrom(new Map(), current)
  const quoted = new Set<string>()
  for (const f of all) {
    if (f.annotation.kind !== "charge") continue
    for (const c of f.annotation.charges) if (c.parts.length === 1 && c.parts[0]!.units === 1) quoted.add(c.parts[0]!.id!)
  }
  const repoIds = Object.keys(STATIC_CREDIT_COSTS).filter((id) => typeof STATIC_CREDIT_COSTS[id] === "number")
  // Every quoted id too: one the repo builds (a per-minute quote id) or cannot price at all (a plugin's).
  const ids = [...new Set([...repoIds, ...quoted, ...Object.keys(current.charged)])]
  const live = await livePrices(url, ids)
  const { charged, leftOut } = chargedSnapshot({ ids, live, inRepo: (id) => chargedCredits(rule, id), quoted, models: current.charged_models })
  const raw = JSON.parse(readFileSync(DOCS_PRICE_SETTINGS_FILE, "utf8")) as Record<string, unknown>
  writeFileSync(DOCS_PRICE_SETTINGS_FILE, `${JSON.stringify({ ...raw, charged }, null, 2)}\n`)
  const was = current.charged
  const added = Object.keys(charged).filter((id) => was[id] !== charged[id])
  const dropped = Object.keys(was).filter((id) => charged[id] === undefined)
  console.log(`[docs-prices] charged snapshot: ${Object.keys(charged).length} ids (${added.length} set: ${added.join(", ") || "none"}; ${dropped.length} dropped: ${dropped.join(", ") || "none"})`)
  for (const [model, left] of Object.entries(leftOut)) {
    console.log(`[docs-prices] left out, ${model} is not in charged_models and its pages state the repository's price: ${left.map((id) => `${id} ${live[id]}`).join(", ")}`)
  }
  const wrong = figuresLeftWrong(all, { leftOut }, live)
  for (const { figure: f, live: charged } of wrong) console.log(`${f.file}:${f.line}  page ${f.figure}, live ${charged}  ${f.source}`)
  console.log("[docs-prices] next: npx tsx scripts/template-prices.ts --fix, npm run docs:prices -- --fix, npm run gen:skills, then npm run docs:prices -- --live <url>")
  if (wrong.length > 0) {
    console.log(`[docs-prices] ${wrong.length} figures above are not what the deployment charges, and the snapshot leaves them out: mirror the model's admin setting or its new price in the repository, or list the model in charged_models and rewrite its pages`)
    process.exitCode = 1
  }
}

async function main() {
  const pages = listPricedPages()
  let mismatches = 0
  let unpriced = 0
  let figures = 0
  const all = pages.flatMap((file) => readDocFigures(file, readFileSync(join(REPO_ROOT, file), "utf8")))
    // A default provider's price has no live one to compare with (statesDefaultProviderPrice).
    .filter((f) => !liveUrl || !statesDefaultProviderPrice(f.annotation))

  if (write) {
    if (!liveUrl) throw new Error("--write refreshes the snapshot from a deployment: pass --live <url>")
    await refreshSnapshot(liveUrl, all)
    return
  }

  let live: Record<string, number> | undefined
  if (liveUrl) {
    const ids = new Set<string>()
    for (const f of all) {
      if (f.annotation.kind === "charge") for (const c of f.annotation.charges) if (c.parts.length === 1) ids.add(liveId(c.parts[0]!.id!, c.parts[0]!.units))
      if (f.annotation.kind === "rate") ids.add(f.annotation.id)
      if (f.annotation.kind === "llm") {
        const key = llmLiveKey(f.annotation.figure.modelId, f.annotation.figure.lane)
        if (key) ids.add(key)
      }
    }
    live = await livePrices(liveUrl, [...ids])
  }

  // `--live` and an LLM rate: the deployment's estimate for the model on that lane against the
  // in-repo one — each model checked once, however many figures it has.
  const llmChecked = new Set<string>()

  for (const f of all) {
    if (f.annotation.kind === "none") continue
    figures++
    let expected: number | undefined
    if (live) {
      if (f.annotation.kind === "llm") {
        const key = llmLiveKey(f.annotation.figure.modelId, f.annotation.figure.lane)
        if (!key || llmChecked.has(key)) continue
        llmChecked.add(key)
        const deployed = live[key]
        const inRepo = chargedCredits(table, key)
        if (deployed === undefined) {
          unpriced++
          console.log(`${f.file}:${f.line}  no live estimate for ${key} (the deployment is not pricing LLM calls per model?)  ${f.source}`)
        } else if (deployed !== inRepo) {
          mismatches++
          console.log(`${f.file}:${f.line}  ${key}: live estimate ${deployed}, in-repo ${inRepo} — the deployment's rates or setting differ  ${f.source}`)
        }
        continue
      }
      if (f.annotation.kind === "rate") {
        // Live answers one unit rounded up; the page states the exact rate.
        const one = f.annotation.units === 1 ? live[f.annotation.id] : undefined
        if (one !== undefined && Math.ceil(f.figure) !== one) {
          mismatches++
          console.log(`${f.file}:${f.line}  rate ${f.figure} (rounds to ${Math.ceil(f.figure)}) vs live one unit ${one}  ${f.source}`)
        }
        continue
      }
      // A charge of several parts has no single id a deployment prices; it is checked in-repo only.
      if (f.annotation.charges.some((c) => c.parts.length !== 1)) continue
      const parts = f.annotation.charges.map((c) => live![liveId(c.parts[0]!.id!, c.parts[0]!.units)])
      expected = parts.some((p) => p === undefined)
        ? undefined
        : f.annotation.charges.reduce((sum, c, k) => sum + c.count * parts[k]!, 0)
    } else {
      expected = valueOf(f.annotation)
    }
    if (expected === undefined) {
      unpriced++
      console.log(`${f.file}:${f.line}  ${live ? "no live price for" : "not priced here"}: ${annotationIds(f.annotation).join(", ")}  ${f.source}`)
    } else if (expected !== f.figure) {
      mismatches++
      const stale = !live && !base && rowOf(f.annotation) === f.figure ? " (the page quotes the row)" : ""
      console.log(`${f.file}:${f.line}  page ${f.figure}, ${live ? "live" : base ? "row" : "charged"} ${expected}${stale}  ${f.source}`)
    }
  }

  if (fix) {
    for (const file of pages) {
      const path = join(REPO_ROOT, file)
      const text = readFileSync(path, "utf8")
      const next = rewriteDocFigures(text, valueOf)
      if (next !== text) writeFileSync(path, next)
    }
    console.log("[docs-prices] rewrote the annotated figures to the charged price")
    return
  }
  console.log(`[docs-prices] ${figures} figures, ${mismatches} mismatched, ${unpriced} ${live ? "with no live price (a scaled rate the deployment quotes no id for)" : "not priced here"}`)
  if (mismatches > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
