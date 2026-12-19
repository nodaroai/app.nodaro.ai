/**
 * What an admin saves on Admin → Pricing page (`pricing_page_content`,
 * migration 909): which models the pricing block's cards list, in what order
 * and how each is worded; the models hidden from the full table; the
 * recommended plan; the struck prices and their labels; the fixed start of
 * "What do you make?".
 *
 * No price is kept here. A struck price is kept as the admin typed it (a
 * string), so a save is never refused for what it says: the page shows one
 * only when it reads as a number above the actual price (struck.ts).
 *
 * One content per environment (the table's key is lib/runtime-env.ts
 * `getRuntimeEnv`): staging and production share the database, and a save on
 * one must never show on the other. Decided on 6 December 2026; to go back to
 * one content for every environment, change migration 909's key and this file.
 *
 * Every save is recorded by the table's trigger (who, when, before and after).
 * A database without migration 909 reads as the defaults and refuses a save
 * with `not_available`; a stored value that no longer reads is the defaults
 * too, so a bad row never takes the public page down.
 */
import { z } from "zod"
import { PRICING_PAGE_LOCALES, type PricingPageLocale } from "@nodaro/shared/pricing-page"
import { supabase } from "../../../lib/supabase.js"
import { getRuntimeEnv } from "../../../lib/runtime-env.js"

/**
 * Bounds against abuse only, far above any real page, so a save is never
 * refused for its size: the admin screen's fields stop at the same lengths
 * (`maxLength`, frontend/src/ee/lib/pricing-page-admin-types.ts, held equal by
 * `__tests__/content-limits-parity.test.ts`).
 */
export const PRICING_PAGE_CONTENT_LIMITS = {
  rows: 500,
  hidden: 2000,
  name: 300,
  note: 500,
  label: 200,
  typedPrice: 40,
  rivals: 60,
  rivalText: 120,
  url: 500,
} as const

const L = PRICING_PAGE_CONTENT_LIMITS

/** A wording per language; a language left out takes the wording written for all. */
const localized = (max: number) => z.partialRecord(z.enum(PRICING_PAGE_LOCALES), z.string().max(max))

export const pricingPageRowSchema = z.object({
  /** The row's own id, so a reorder keeps each row's wording with it. */
  key: z.string().min(1).max(64),
  /** The catalog model. */
  modelId: z.string().min(1).max(200),
  /** The request it is priced at: a price-list id of that model. */
  priceId: z.string().min(1).max(200),
  shown: z.boolean(),
  /** `""`: the model's own name. */
  name: z.string().max(L.name),
  note: z.string().max(L.note),
  names: localized(L.name),
  notes: localized(L.note),
})

/** A struck price as typed (`""` = none) and its label per language. */
const planStruckSchema = z.object({ monthly: z.string().max(L.typedPrice), yearly: z.string().max(L.typedPrice), label: localized(L.label) })
const packStruckSchema = z.object({ price: z.string().max(L.typedPrice), label: localized(L.label) })

/**
 * The comparison with other makers' plans. Their names and prices are content
 * an admin writes and checks, never code. Figures are kept as typed; what does
 * not read is not shown (comparison.ts).
 */
export const pricingPageComparisonSchema = z.object({
  ours: z.string().max(L.rivalText),
  priceId: z.string().max(200),
  planId: z.string().max(40),
  checkedAt: z.string().max(L.typedPrice),
  methodUrl: z.string().max(L.url),
  rivals: z
    .array(
      z.object({
        key: z.string().min(1).max(64),
        maker: z.string().max(L.rivalText),
        plan: z.string().max(L.rivalText),
        price: z.string().max(L.typedPrice),
        results: z.string().max(L.typedPrice),
        band: z.boolean(),
        /** The address of the maker's mark. Optional: content saved before it was a field has none. */
        logoUrl: z.string().max(L.url).optional(),
      }),
    )
    .max(L.rivals),
  lacking: z.array(z.object({ key: z.string().min(1).max(64), planId: z.string().max(40), maker: z.string().max(L.rivalText), plan: z.string().max(L.rivalText) })).max(L.rivals),
})

export const pricingPageContentSchema = z.object({
  rows: z.array(pricingPageRowSchema).max(L.rows),
  /** Catalog model ids left out of the full table. */
  tableHidden: z.array(z.string().min(1).max(200)).max(L.hidden),
  recommendedPlanId: z.string().max(40),
  struck: z.object({
    plans: z.record(z.string().min(1).max(40), planStruckSchema),
    packs: z.record(z.string().min(1).max(40), packStruckSchema),
  }),
  /** The start of "What do you make?" while the usage of customers cannot say. */
  start: z.object({
    makes: z.enum(["image", "video", "both"]),
    images: z.number().int().min(0).max(100_000),
    videos: z.number().int().min(0).max(100_000),
  }),
  /** Absent in content saved before it existed, and while there is none. */
  comparison: pricingPageComparisonSchema.optional(),
})

export type PricingPageContent = z.infer<typeof pricingPageContentSchema>
export type PricingPageComparisonContent = z.infer<typeof pricingPageComparisonSchema>
export type PricingPageRow = z.infer<typeof pricingPageRowSchema>
export type PricingPageLocalized = Partial<Record<PricingPageLocale, string>>

/** Until an admin saves: no model rows, Pro recommended, and "videos, 5 a month" as the start. */
export const DEFAULT_PRICING_PAGE_CONTENT: PricingPageContent = Object.freeze({
  rows: [],
  tableHidden: [],
  recommendedPlanId: "pro",
  struck: { plans: {}, packs: {} },
  start: { makes: "video", images: 50, videos: 5 },
}) as PricingPageContent

/** Who saved last, and when. */
export interface PricingPageSaved {
  readonly at: string
  readonly by: string | null
}

export interface StoredPricingPageContent {
  readonly content: PricingPageContent
  readonly saved: PricingPageSaved | null
}

/** How long a read is served before the table is read again (a save here drops it at once). */
export const CONTENT_CACHE_MS = 30_000

let cached: { readonly at: number; readonly value: StoredPricingPageContent } | null = null
/** Moves on every drop: a read started before it is answered once, never kept (it may hold the content before a save). */
let generation = 0

export function forgetPricingPageContent(): void {
  generation += 1
  cached = null
}

/** The stored value as the page reads it: the defaults where it does not read. */
export function contentOf(value: unknown): PricingPageContent {
  const parsed = pricingPageContentSchema.safeParse(value)
  if (parsed.success) return parsed.data
  // An empty object is a row nobody saved into yet; anything else is worth a line in the log.
  if (value && typeof value === "object" && Object.keys(value).length > 0) {
    console.warn("[pricing-page] the saved content does not read; the defaults are served:", parsed.error.issues[0]?.message)
  }
  return DEFAULT_PRICING_PAGE_CONTENT
}

/**
 * The saved content: cached for {@link CONTENT_CACHE_MS} for the public page;
 * read from the table every time with `fresh` (the admin screen, which must
 * never show another process's older copy as what is saved). Never throws: an
 * unreadable table reads as the defaults.
 */
export async function readPricingPageContent(now: number = Date.now(), options: { readonly fresh?: boolean } = {}): Promise<StoredPricingPageContent> {
  if (!options.fresh && cached && now - cached.at < CONTENT_CACHE_MS) return cached.value
  const started = generation
  const { data, error } = await supabase.from("pricing_page_content").select("content, updated_at, updated_by").eq("runtime_env", getRuntimeEnv()).maybeSingle()
  if (error) {
    // Not cached: the next read asks again (a database without migration 909, a blip).
    console.warn("[pricing-page] the content could not be read; the defaults are served:", error.message)
    return { content: DEFAULT_PRICING_PAGE_CONTENT, saved: null }
  }
  const row = data as { content?: unknown; updated_at?: unknown; updated_by?: unknown } | null
  const value: StoredPricingPageContent = row
    ? {
        content: contentOf(row.content),
        saved: typeof row.updated_at === "string" ? { at: row.updated_at, by: typeof row.updated_by === "string" ? row.updated_by : null } : null,
      }
    : { content: DEFAULT_PRICING_PAGE_CONTENT, saved: null }
  if (started === generation) cached = { at: now, value }
  return value
}

export type SaveResult =
  | { readonly ok: true; readonly value: StoredPricingPageContent; readonly replaced: PricingPageSaved | null }
  | { readonly ok: false; readonly reason: "not_available" | "failed"; readonly message: string }

/** Postgres's "no such table" (and PostgREST's schema-cache miss): the database has no migration 909 yet. */
function missingTable(error: { code?: string; message?: string }): boolean {
  const message = error.message ?? ""
  return error.code === "42P01" || error.code === "PGRST205" || (/pricing_page_content/.test(message) && /does not exist|schema cache/.test(message))
}

/** Whether two save times are the same moment (the database may spell one differently). */
function sameMoment(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b
  const ta = Date.parse(a)
  const tb = Date.parse(b)
  return Number.isFinite(ta) && Number.isFinite(tb) ? ta === tb : a === b
}

/**
 * Saves `content` as `actor`; the table's trigger records it. Nothing is
 * refused for what it says, nor because another admin saved meanwhile:
 * `basedOn` is the save the admin's screen was built on (null: nothing was
 * saved), and when the content saved now is another one, the save goes through
 * and the answer names the save it replaced (`replaced`), which the history
 * keeps. Decided on 6 December 2026, in code, in this file.
 */
export async function savePricingPageContent(
  content: PricingPageContent,
  actor: string | null,
  options: { readonly basedOn?: string | null; readonly now?: Date } = {},
): Promise<SaveResult> {
  const now = options.now ?? new Date()
  const env = getRuntimeEnv()
  const current = await readPricingPageContent(now.getTime(), { fresh: true })
  const replaced = options.basedOn !== undefined && current.saved !== null && !sameMoment(current.saved.at, options.basedOn) ? current.saved : null
  const { data, error } = await supabase
    .from("pricing_page_content")
    .upsert({ runtime_env: env, content, updated_at: now.toISOString(), updated_by: actor }, { onConflict: "runtime_env" })
    .select("content, updated_at, updated_by")
    .single()
  if (error) return { ok: false, reason: missingTable(error) ? "not_available" : "failed", message: error.message }
  forgetPricingPageContent()
  const row = data as { content?: unknown; updated_at?: unknown; updated_by?: unknown }
  return {
    ok: true,
    value: {
      content: contentOf(row.content),
      saved: { at: typeof row.updated_at === "string" ? row.updated_at : now.toISOString(), by: typeof row.updated_by === "string" ? row.updated_by : actor },
    },
    replaced,
  }
}

/** One recorded save. */
export interface PricingPageChange {
  readonly id: string
  readonly changedAt: string
  readonly changedBy: string | null
  readonly before: PricingPageContent | null
  readonly after: PricingPageContent
}

export const CHANGES_LIMIT_MAX = 100

export type ChangesResult =
  | { readonly ok: true; readonly changes: readonly PricingPageChange[] }
  | { readonly ok: false; readonly reason: "not_available" | "failed"; readonly message: string }

/** This environment's saves, newest first. */
export async function readPricingPageChanges(limit: number): Promise<ChangesResult> {
  const { data, error } = await supabase
    .from("pricing_page_content_changes")
    .select("id, old_content, new_content, changed_by, changed_at")
    .eq("runtime_env", getRuntimeEnv())
    .order("changed_at", { ascending: false })
    .limit(Math.min(Math.max(1, limit), CHANGES_LIMIT_MAX))
  if (error) return { ok: false, reason: missingTable(error) ? "not_available" : "failed", message: error.message }
  const rows = (data ?? []) as Array<{ id: string; old_content: unknown; new_content: unknown; changed_by: unknown; changed_at: string }>
  return {
    ok: true,
    changes: rows.map((r) => ({
      id: r.id,
      changedAt: r.changed_at,
      changedBy: typeof r.changed_by === "string" ? r.changed_by : null,
      before: r.old_content == null ? null : contentOf(r.old_content),
      after: contentOf(r.new_content),
    })),
  }
}
