// @reads docs/**/*.{md,txt} backend/src/ee/billing/docs-price-settings.json
/**
 * The prices `docs/` quotes, tied to the price ids they come from.
 *
 * The public docs state what a run is CHARGED — the figure on the Run button,
 * `GET /v1/credits/model-cost` and every listing — never a price-table row
 * before the deployment's pricing settings apply. A row-level figure on a page
 * reads like a price and is not one, so every figure carries the id it is
 * priced from, in an HTML comment the rendered page never shows:
 *
 *   33 credits<!-- credits: ugc-finish -->
 *   **36 credits**<!-- credits: elevenlabs-v4:per-100-chars@8 -->
 *   80 credits<!-- credits: 8*camera-switch -->
 *   4.4<!-- credits-rate: elevenlabs-v4:per-100-chars --> credits per started unit
 *
 * The comment binds to the number right before it (a "credits"/"CR" word,
 * a `/unit` suffix and `**` may sit between them). Its expression is one or
 * more charges joined by `+`, each `[<count>*]<price id>[@<units>]`:
 *   - `@units` is ONE charge of that many units of a per-unit rate — the rate's
 *     row × the units, rounded up to a whole credit and priced once, exactly as
 *     a route reserves a per-second or per-minute run (`chargedCredits`);
 *   - `count*` is that many SEPARATE charges (8 clips each charged once);
 *   - `[count*](<part> + <part>)` is ONE charge of several parts — a route
 *     that adds an amount to its row before pricing the total once (Image
 *     Overlay's per-platform renders, Generate Video Pro's fee + segments). A
 *     part is a `<price id>[@<units>]` (its row × units, rounded up) or a
 *     literal amount of the price table's credits; the total is rounded up and
 *     priced at the first id;
 *   - `default-provider:<price id>` is that id's price on the default provider,
 *     for a step that always runs there (a film's shots) on a model whose other
 *     pages state the deployment's own prices (`charged_models`).
 * `credits-rate: <price id>[@<units>]` states exactly (it may be a decimal)
 * what one unit — or that many units — adds to a charge before its total is
 * rounded up: a per-unit rate, or an add-on folded into another price.
 * `credits: n/a` marks a number that is not a price at all (a balance, a grant,
 * a cap the user sets). A figure written as approximate (`≈`, `≈`) needs no
 * annotation — but one that carries an annotation is still checked, so an
 * estimate (`≈6 credits<!-- credits: llm-chat:gemini-3.6-flash -->`, a
 * metered LLM price key) stays the estimate the server quotes.
 *
 * `credits-llm-rate:` states a metered LLM figure, priced from the per-model
 * rate cards (`lib/pricing/llm-cost.ts`) at the deployment's global setting:
 *   - `<model>:<kie|direct>:<input|output>[:long]` — the credits charged per
 *     million tokens on that lane (`:long` = the band past the model's prompt
 *     threshold);
 *   - `<model>:<kie|direct>@<input tokens>/<output tokens>` — what ONE call of
 *     that usage on that lane is charged (the cost summed, floored at the
 *     minimum, charged once — as the metered settle charges it). This is how a
 *     worked example is held to the rule rather than to arithmetic by hand.
 *
 * `backend/src/ee/billing/__tests__/docs-charged-prices.test.ts` evaluates
 * every annotation with the server's own price-table rule
 * (`chargedPriceTableFrom` + `chargedCredits`) at the settings in
 * `docs-price-settings.json`, and fails an unannotated price figure.
 * `npm run docs:prices` checks, rewrites (`--fix`) and live-checks (`--live`)
 * the same annotations.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { routedPriceHeadOf } from "@nodaro/render-rules"
import { CREDIT_BASE_USD } from "@nodaro/shared/models"
import { usdToCredits } from "@nodaro/shared/credits"
import {
  DEFAULT_PROVIDER_PRICE,
  docsLlmPricing,
  type ChargeOf,
  type ChargePart,
  type DocsLlmFigure,
  type DocsLlmLane,
  type LlmFigureOf,
  type RateOf,
} from "../../src/ee/billing/docs-pricing.js"
import { applyMarkupPercent } from "../../src/ee/billing/service-margin.js"
import { calculateLlmCost, llmRateCard } from "../../src/lib/pricing/llm-cost.js"
// Where a figure sits is defined once, for this check and for the MCP document funnel that states served skills in a deployment's unit.
import { PRICE_ANNOTATION as ANNOTATION, annotationCommentOf as commentOf, figureBefore, type AnnotationComment } from "../../src/lib/price-annotations.js"

// The pricing half lives with the billing module, because the MCP tool hints read it at runtime too.
export {
  DEFAULT_PROVIDER_PRICE,
  DOCS_PRICE_SETTINGS_FILE,
  docsPricing,
  loadDocsPriceSettings,
  type ChargeOf,
  type ChargePart,
  type DocsPriceSettings,
  type DocsPriceTable,
  type DocsLlmFigure,
  type DocsLlmLane,
  type LlmFigureOf,
  type RateOf,
} from "../../src/ee/billing/docs-pricing.js"

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url))
export const DOCS_ROOT = join(REPO_ROOT, "docs")

/** One charge (priced once, at its first id), made `count` times. */
export interface Charge {
  count: number
  parts: ChargePart[]
}

export type Annotation =
  | { kind: "charge"; charges: Charge[] }
  | { kind: "rate"; id: string; units: number }
  | { kind: "llm"; figure: DocsLlmFigure }
  | { kind: "none" }

export type { AnnotationComment }

export interface DocFigure {
  file: string
  line: number
  /** The number the page shows. */
  figure: number
  /** The annotation's text as written. */
  source: string
  annotation: Annotation
}

const LLM_FIGURE = /^([a-z0-9][a-z0-9.-]*):(kie|direct)(?::(input|output)(:long)?|@(\d+)\/(\d+))$/

const PART = /^([a-z0-9][a-z0-9.:_-]*?)(?:@(\d+(?:\.\d+)?))?$/i
const LITERAL = /^\d+(?:\.\d+)?$/

/** Splits on `+` outside parentheses. */
function splitTop(expr: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ""
  for (const ch of expr) {
    if (ch === "(") depth++
    if (ch === ")") depth--
    if (ch === "+" && depth === 0) {
      out.push(cur.trim())
      cur = ""
    } else cur += ch
  }
  out.push(cur.trim())
  return out
}

function parsePart(text: string): ChargePart {
  if (LITERAL.test(text)) return { literal: Number(text), units: 1 }
  const m = text.match(PART)
  if (!m) throw new Error(`cannot read the price part "${text}" (expected id[@units] or an amount)`)
  return { id: m[1]!, units: m[2] ? Number(m[2]) : 1 }
}

/**
 * Parses an annotation's expression; throws on one it cannot read. `comment`
 * is the comment it is written in (`true` = `credits-rate:`, `false` = `credits:`).
 */
export function parseAnnotation(comment: AnnotationComment | boolean, expr: string): Annotation {
  const kind = comment === true ? "rate" : comment === false ? "charge" : comment
  if (kind === "llm-rate") {
    const m = expr.match(LLM_FIGURE)
    if (!m) throw new Error(`credits-llm-rate takes <model>:<kie|direct>:<input|output>[:long] or <model>:<kie|direct>@<in>/<out>, got "${expr}"`)
    const [, modelId, lane, direction, long, inTokens, outTokens] = m
    const figure: DocsLlmFigure =
      direction !== undefined
        ? { kind: "per-million", modelId: modelId!, lane: lane as DocsLlmLane, direction: direction as "input" | "output", band: long ? "long" : "base" }
        : { kind: "call", modelId: modelId!, lane: lane as DocsLlmLane, inputTokens: Number(inTokens), outputTokens: Number(outTokens) }
    return { kind: "llm", figure }
  }
  if (expr === "n/a") return { kind: "none" }
  if (kind === "rate") {
    const m = expr.match(PART)
    if (!m || /\*/.test(expr) || LITERAL.test(expr)) throw new Error(`credits-rate takes one price id[@units], got "${expr}"`)
    return { kind: "rate", id: m[1]!, units: m[2] ? Number(m[2]) : 1 }
  }
  const charges = splitTop(expr).map((item): Charge => {
    const m = item.match(/^(?:(\d+)\s*\*\s*)?(.*)$/s)!
    const count = m[1] ? Number(m[1]) : 1
    const body = m[2]!.trim()
    const group = body.match(/^\((.*)\)$/s)
    const parts = group ? group[1]!.split("+").map((p) => parsePart(p.trim())) : [parsePart(body)]
    if (!parts.some((p) => p.id)) throw new Error(`"${item}" names no price id`)
    if (!group && parts[0]!.literal !== undefined) throw new Error(`a bare amount "${item}" is not a price; put it in a (...) charge`)
    return { count, parts }
  })
  return { kind: "charge", charges }
}


/** Every annotated figure of one page, in order. Throws on a malformed annotation. */
export function readDocFigures(file: string, text: string): DocFigure[] {
  const out: DocFigure[] = []
  text.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(ANNOTATION)) {
      const where = `${file}:${i + 1}`
      const found = figureBefore(line, m.index!)
      if (found === null) throw new Error(`${where}: "${m[0]}" follows no number`)
      const figure = found.value
      let annotation: Annotation
      try {
        annotation = parseAnnotation(commentOf(m[1]), m[2]!)
      } catch (err) {
        throw new Error(`${where}: ${(err as Error).message}`)
      }
      out.push({ file, line: i + 1, figure, source: m[0], annotation })
    }
  })
  return out
}

/** A number followed by a credits word ("30 credits", "**1 credit**", "12 CR"). */
const PRICE_FIGURE = /(?<![\w.,#§-])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?:\*\*)?(?:\s|-)?(?:credits?|CR)\b(?:\/[a-z]+)?(?:\*\*)?/gi

export interface UnannotatedFigure {
  file: string
  line: number
  text: string
}

/** Columns whose header names a price: every number in them is one. */
const PRICE_HEADER = /credit|price|\bcost\b/i

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/)
}

/**
 * Price figures on a page that carry no annotation: a non-zero "N credits" in
 * prose, and a non-zero number in a table column headed Credits / Price / Cost.
 * Fenced code is skipped (a sample response is not a price statement).
 */
export function findUnannotatedFigures(file: string, text: string): UnannotatedFigure[] {
  const out: UnannotatedFigure[] = []
  const lines = text.split("\n")
  let fenced = false
  let priceColumns: number[] | null = null
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced
      return
    }
    if (fenced) return
    // Prose figures — outside inline code (a sample string is not a price statement).
    const prose = line.replace(/`[^`]*`/g, (code) => " ".repeat(code.length))
    for (const m of prose.matchAll(PRICE_FIGURE)) {
      if (Number(m[1]!.replace(/,/g, "")) === 0) continue
      // Written as approximate: not a price statement this check can hold.
      if (/(?:~|≈|\babout|\baround|\broughly)\s*\**$/.test(line.slice(0, m.index!))) continue
      const after = line.slice(m.index! + m[0].length)
      if (/^\s*<!--\s*credits/.test(after)) continue
      // "10 / 20 / 30 credits<!-- … -->" — the last figure of a slash list is annotated with the rest.
      out.push({ file, line: i + 1, text: m[0].trim() })
    }
    // Table figures.
    const isRow = /^\s*\|.*\|\s*$/.test(line)
    if (!isRow) {
      priceColumns = null
      return
    }
    const next = lines[i + 1] ?? ""
    if (priceColumns === null && /^\s*\|?\s*:?-{3,}/.test(next)) {
      priceColumns = cells(line).flatMap((c, k) => (PRICE_HEADER.test(c) ? [k] : []))
      return
    }
    if (/^\s*\|?\s*:?-{3,}/.test(line) || !priceColumns) return
    const row = cells(line)
    for (const k of priceColumns) {
      const cell = row[k] ?? ""
      if (/<!--\s*credits/.test(cell) || /^\s*\**\s*[~≈]/.test(cell)) continue
      const numbers = [...cell.replace(/`[^`]*`/g, "").matchAll(/(?<![\w.])\d[\d,]*(?:\.\d+)?/g)].map((n) => Number(n[0].replace(/,/g, "")))
      if (numbers.some((n) => n !== 0) && !PRICE_FIGURE.test(cell)) out.push({ file, line: i + 1, text: cell.trim() })
      PRICE_FIGURE.lastIndex = 0
    }
  })
  return out
}

/**
 * Every page whose price figures are held to the charged price: the public docs and the skills
 * MCP agents read (`get_node_skill`, `get_recipe`), as repo-relative paths.
 */
export function listPricedPages(): string[] {
  return [...listDocPages(), ...listDocPages(join(REPO_ROOT, "backend", "skills"))]
}

/** Every Markdown page under docs/, as repo-relative paths. */
export function listDocPages(root = DOCS_ROOT): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = join(dir, e.name)
      if (e.isDirectory()) return e.name.startsWith("_") ? [] : walk(p)
      return /\.(md|txt)$/.test(e.name) ? [relative(REPO_ROOT, p)] : []
    })
  return walk(root).sort()
}

/**
 * The price an annotation states, or undefined when one of its ids is priced
 * nowhere (or it is `n/a`). A `credits-llm-rate:` figure needs `llmOf`
 * (`llmFigurePricing`); without it, it is priced nowhere.
 */
export function priceOf(annotation: Annotation, chargeOf: ChargeOf, rateOf: RateOf, llmOf?: LlmFigureOf): number | undefined {
  if (annotation.kind === "none") return undefined
  if (annotation.kind === "llm") return llmOf?.(annotation.figure)
  if (annotation.kind === "rate") {
    const one = rateOf(annotation.id)
    return one === undefined ? undefined : Math.round(one * annotation.units * 1e6) / 1e6
  }
  let total = 0
  for (const charge of annotation.charges) {
    const one = chargeOf(charge.parts)
    if (one === undefined) return undefined
    total += charge.count * one
  }
  return total
}

/** The ids an annotation is priced from. */
export function annotationIds(annotation: Annotation): string[] {
  if (annotation.kind === "none") return []
  if (annotation.kind === "rate") return [annotation.id]
  if (annotation.kind === "llm") return [annotation.figure.modelId]
  return annotation.charges.flatMap((c) => c.parts.flatMap((p) => (p.id ? [p.id] : [])))
}

/**
 * Whether an annotation states a price on the default provider. A deployment's
 * price endpoints list what it charges on the route it chose, so no live price
 * answers for one: it is checked in-repo only.
 */
export function statesDefaultProviderPrice(annotation: Annotation): boolean {
  return annotationIds(annotation).some((id) => id.startsWith(DEFAULT_PROVIDER_PRICE))
}

function formatFigure(value: number, was: string): string {
  const exact = Math.round(value * 1e6) / 1e6
  // The page's own style: a figure written with a thousands separator keeps one.
  const grouped = was.includes(",")
  return grouped ? exact.toLocaleString("en-US", { maximumFractionDigits: 6 }) : String(exact)
}

/**
 * The page with every annotated figure set to `valueOf(annotation)` (left as
 * it is where that is undefined). What `scripts/docs-prices.ts --fix` writes.
 */
export function rewriteDocFigures(text: string, valueOf: (annotation: Annotation) => number | undefined): string {
  return text
    .split("\n")
    .map((line) => {
      let out = line
      // Right to left, so an edit never moves a figure still to be read.
      const found = [...line.matchAll(ANNOTATION)].reverse()
      for (const m of found) {
        const figure = figureBefore(out, m.index!)
        if (!figure) continue
        const value = valueOf(parseAnnotation(commentOf(m[1]), m[2]!))
        if (value === undefined || value === figure.value) continue
        out = out.slice(0, figure.start) + formatFigure(value, figure.text) + out.slice(figure.end)
      }
      return out
    })
    .join("\n")
}

/** What a refresh of the `charged` snapshot records, and what it leaves out. */
export interface ChargedSnapshot {
  /** The snapshot, sorted by id: the deployment's price of each. */
  charged: Record<string, number>
  /** The ids left out, by video model: the deployment prices them itself, and the model's pages multiply the repository's rows. */
  leftOut: Record<string, string[]>
}

/**
 * The `charged` snapshot of a deployment that charges `live`: every id it
 * charges differently from the in-repo rule, and an id the repo cannot price
 * while a page quotes it. An id of a video model a deployment can serve at
 * prices of its own is recorded only when the settings list the model
 * (`charged_models`): the pages of every other one multiply its rows, which a
 * snapshot figure cannot be, so those ids are left out and named.
 */
export function chargedSnapshot(input: {
  ids: readonly string[]
  live: Readonly<Record<string, number>>
  inRepo: (id: string) => number | undefined
  quoted: ReadonlySet<string>
  models: readonly string[]
}): ChargedSnapshot {
  const charged: [string, number][] = []
  const leftOut: Record<string, string[]> = {}
  for (const id of input.ids) {
    const deployed = input.live[id]
    if (deployed === undefined) continue
    const inRepo = input.inRepo(id)
    if (inRepo === undefined ? !input.quoted.has(id) : deployed === inRepo) continue
    const model = routedPriceHeadOf(id)?.model
    if (model !== undefined && !input.models.includes(model)) (leftOut[model] ??= []).push(id)
    else charged.push([id, deployed])
  }
  return { charged: Object.fromEntries(charged.sort(([a], [b]) => a.localeCompare(b))), leftOut }
}

/**
 * The figures a refresh leaves wrong: a page states the repository's price of
 * an id left out, and the deployment charges another (`live`). A figure that
 * multiplies a row, or adds an amount to it, has no live price to be held to.
 */
export function figuresLeftWrong(
  figures: readonly DocFigure[],
  { leftOut }: Pick<ChargedSnapshot, "leftOut">,
  live: Readonly<Record<string, number>>,
): Array<{ figure: DocFigure; live: number }> {
  const ids = new Set(Object.values(leftOut).flat())
  const liveOf: ChargeOf = ([part, ...more]) => (part?.id !== undefined && part.units === 1 && more.length === 0 ? live[part.id] : undefined)
  return figures.flatMap((figure) => {
    if (!annotationIds(figure.annotation).some((id) => ids.has(id))) return []
    const charged = priceOf(figure.annotation, liveOf, () => undefined)
    return charged === undefined || charged === figure.figure ? [] : [{ figure, live: charged }]
  })
}

/**
 * Metered LLM figures (`credits-llm-rate:`) at the settings' GLOBAL markup,
 * priced through the server's own functions: the per-model rate cards and
 * cost formula (`lib/pricing/llm-cost.ts`), `usdToCredits` and the one
 * markup-rounding formula (`applyMarkupPercent`). Every metered feature is
 * charged at the global setting unless the admin gives it a margin of its own;
 * the docs test fails a settings file that does (the rate table would then not
 * be every feature's rate).
 */
export function llmFigurePricing(settings: { cost_markup_percent: number }): LlmFigureOf {
  return docsLlmPricing(
    {
      rateCard: (modelId, lane) => llmRateCard(modelId, lane),
      callCostUsd: (modelId, lane, usage) => calculateLlmCost(modelId, usage, lane),
      usdToCredits,
      markUp: applyMarkupPercent,
      minimumUsd: CREDIT_BASE_USD,
    },
    settings.cost_markup_percent,
  )
}
