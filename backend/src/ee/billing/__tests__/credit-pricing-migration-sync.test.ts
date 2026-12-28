/**
 * L1#2 — STATIC_CREDIT_COSTS × model_pricing migration sync.
 *
 * Per CLAUDE.md "Provider Enum Sync" step 9: every model added to
 * `STATIC_CREDIT_COSTS` must also have an `INSERT INTO model_pricing`
 * statement in `supabase/migrations/`. Without that, the model is INVISIBLE
 * in `/admin/models` and `/admin/llm-models` — admins cannot see or override
 * the price. The static fallback still charges correctly at runtime, but
 * the admin contract is broken.
 *
 * Bug class: developer adds a new provider, updates STATIC_CREDIT_COSTS, but
 * forgets to write the migration row. Today this is caught only by the
 * `audit-credits` skill at human review time. This test makes it CI-enforced.
 *
 * Composite identifiers count: `flux:2K`, `gpt-image:high`, `kling:5s:audio`
 * are separate keys that each need their own migration row (or a single
 * multi-row INSERT). The walk treats them as distinct.
 *
 * REVERSE direction (ghosts in migrations missing from STATIC_CREDIT_COSTS)
 * is checked separately and reports a soft warning — those are dead-code
 * remnants of disabled providers (runway/pika/old-Sora variants). Tracking
 * cleanup is a separate spec.
 */

import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import { STATIC_CREDIT_COSTS } from "../credits.js"
import { EDIT_PLAN_BUCKET_MINUTES, EDIT_PLAN_MODES, EDIT_PLAN_TIERS } from "@nodaro/shared/edl"
import { VIDEO_DEPTH_BUCKETS } from "@nodaro/shared/media"
import { rowListInsert } from "./model-pricing-row-list.js"

// REPO_ROOT: backend/src/ee/billing/__tests__/ → up 5 → repo root
const REPO_ROOT = join(__dirname, "..", "..", "..", "..", "..")
const MIGRATIONS_DIR = join(REPO_ROOT, "supabase/migrations")

/** Every `INSERT INTO model_pricing … ;` statement of `sql`, with where it starts. */
function modelPricingInserts(sql: string): Array<{ at: number; statement: string }> {
  return [...sql.matchAll(/INSERT\s+INTO\s+(?:public\.)?model_pricing[\s\S]*?;/gi)].map((m) => ({ at: m.index!, statement: m[0] }))
}

/**
 * Extract every model_identifier inserted into model_pricing across the full
 * migration history. Matches both `INSERT INTO model_pricing` and `INSERT
 * INTO public.model_pricing` forms. Each row's first quoted string is the
 * identifier; subsequent columns (credit_cost, is_enabled, category) are
 * ignored here — this is a presence check only.
 *
 * Migrations are append-only and ON CONFLICT DO NOTHING is the convention,
 * so reading from any migration that ever inserted the identifier counts
 * (admins can override the price in DB after that, which is the point).
 *
 * ONLY literal rows are read: a `VALUES` list, or a row list (below). An
 * `INSERT … SELECT` that builds its ids writes identifiers that do not exist
 * as literals anywhere — they are BUILT at migration time by
 * concatenating onto rows the database already holds (migration 419's derived
 * Pro per-frame tiers) — so there is nothing there to compare against
 * `STATIC_CREDIT_COSTS`. Before this was excluded, the non-greedy `…VALUES`
 * reach walked straight past the `SELECT` into the row-constructor of a
 * `CROSS JOIN (VALUES ('large', 1.5), …)` and reported `large` / `xlarge` as
 * ghost model identifiers. Derived inserts get their own, stricter guard below
 * (`derived inserts build their ids from an existing model_identifier`) rather
 * than an allowlist entry, because the risk they carry is different in kind:
 * not "an id with no price" but "an id nobody can predict".
 *
 * A ROW-LIST insert (`./model-pricing-row-list.ts`) is read too: an
 * `INSERT … SELECT` over a literal VALUES list whose ids and prices ARE those
 * literals, its other columns read from rows the table holds (migration 590
 * takes each per-second row's switches from the bucket that priced it). Its
 * ids are as predictable as a VALUES list's, so it is not a derived insert.
 */
function extractInsertedIdentifiers(): Set<string> {
  const identifiers = new Set<string>()
  const migrationFiles = readdirSync(MIGRATIONS_DIR).filter((f) =>
    f.endsWith(".sql"),
  )
  for (const file of migrationFiles) {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8")
    // Match: INSERT INTO (public.)?model_pricing ... VALUES (... ROWS ...)
    // Allow either `ON CONFLICT` clause or a bare `;` to terminate.
    const inserts = sql.matchAll(
      /INSERT\s+INTO\s+(?:public\.)?model_pricing(?:(?!\bSELECT\b)[\s\S])*?VALUES([\s\S]*?)(?:ON\s+CONFLICT|;\s*$)/gim,
    )
    for (const match of inserts) {
      const valuesBlock = match[1] ?? ""
      // Each row of the form `( '<identifier>', ... )`. First quoted string
      // is the identifier.
      const rowMatches = valuesBlock.matchAll(/\(\s*'([^']+)'/g)
      for (const m of rowMatches) {
        identifiers.add(m[1])
      }
    }
    for (const { statement } of modelPricingInserts(sql)) {
      for (const row of rowListInsert(statement)?.rows ?? []) identifiers.add(row.id)
    }
  }
  return identifiers
}

const INSERTED_IDENTIFIERS = extractInsertedIdentifiers()

/**
 * Same walk, but keeping the credit_cost column too (LAST seeded value wins,
 * mirroring the append-only migration order).
 *
 * The presence check above cannot see a transposed digit, and a wrong DB row
 * OUTRANKS STATIC_CREDIT_COSTS at reservation time (`getModelCreditBaseCost`
 * reads model_pricing first) — so the static table would be right and every
 * charge wrong, with nothing red. Scoped to the families listed in
 * VALUE_SYNCED_FAMILIES rather than applied globally, because the legacy
 * migrations carry pre-re-denomination values they never corrected (167's
 * image-to-video rows, for one).
 *
 * A repricing migration moves an already-applied row with an UPDATE (an
 * applied INSERT cannot be edited, and ON CONFLICT DO NOTHING would skip a
 * re-seed), so a literal single-row UPDATE is replayed too, in statement order:
 *   UPDATE model_pricing SET credit_cost = N WHERE model_identifier = 'x' [AND credit_cost = M];
 * A guarded one moves the value only when the row still holds M, as the
 * database would; an UPDATE of a row no migration seeded is a no-op. Any other
 * UPDATE shape (a computed `credit_cost * 10`, an IN list, a rename) is not
 * read — keep a value-synced family's repricing in the literal form. A
 * literal `seed_model_price('x', N[, M])` call is replayed the same way.
 */
function extractInsertedValues(): Map<string, number> {
  const values = new Map<string, number>()
  const migrationFiles = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()
  for (const file of migrationFiles) {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8")
    const writes: Array<{ at: number; apply: () => void }> = []
    const inserts = sql.matchAll(
      /INSERT\s+INTO\s+(?:public\.)?model_pricing(?:(?!\bSELECT\b)[\s\S])*?VALUES([\s\S]*?)(?:ON\s+CONFLICT|;\s*$)/gim,
    )
    for (const match of inserts) {
      writes.push({
        at: match.index!,
        apply: () => {
          const rowMatches = (match[1] ?? "").matchAll(/\(\s*'([^']+)'\s*,\s*(\d+)/g)
          for (const m of rowMatches) values.set(m[1]!, Number(m[2]))
        },
      })
    }
    for (const { at, statement } of modelPricingInserts(sql)) {
      const rowList = rowListInsert(statement)
      if (!rowList) continue
      writes.push({
        at,
        apply: () => {
          for (const { id, cost } of rowList.rows) if (typeof cost === "number") values.set(id, cost)
        },
      })
    }
    const updates = sql.matchAll(
      /UPDATE\s+(?:public\.)?model_pricing\s+SET\s+credit_cost\s*=\s*(\d+)\s+WHERE\s+model_identifier\s*=\s*'([^']+)'(?:\s+AND\s+credit_cost\s*=\s*(\d+))?\s*;/gi,
    )
    for (const match of updates) {
      writes.push({
        at: match.index!,
        apply: () => {
          const [, to, id, from] = match
          const current = values.get(id!)
          if (current === undefined) return
          if (from !== undefined && current !== Number(from)) return
          values.set(id!, Number(to))
        },
      })
    }
    // `SELECT public.seed_model_price('x', N[, M]);` (migration 901): the one
    // way a migration reprices an existing row since then, replayed like the
    // guarded UPDATE above (M: move it only from that price).
    const seeds = sql.matchAll(/\bseed_model_price\s*\(\s*'([^']+)'\s*,\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)/gi)
    for (const match of seeds) {
      writes.push({
        at: match.index!,
        apply: () => {
          const [, id, to, from] = match
          const current = values.get(id!)
          if (current === undefined) return
          if (from !== undefined && current !== Number(from)) return
          values.set(id!, Number(to))
        },
      })
    }
    for (const w of writes.sort((a, b) => a.at - b.at)) w.apply()
  }
  return values
}

const INSERTED_VALUES = extractInsertedValues()

/**
 * Families whose migration VALUES are held byte-identical to
 * STATIC_CREDIT_COSTS. Add a family here when you seed it fresh — it is the
 * only thing standing between a mistyped migration row and a wrong charge.
 * (`wan-3` is matched with an explicit `:` / end-of-string boundary so it does
 * NOT swallow `wan-3-prime`'s rows into the wrong bucket, and `wan-i2v` is
 * untouched.)
 */
// `apply-edl`: the final's row (migration 431) and the preview's
// `apply-edl:proxy` (seeded by migration 454, repriced by 455's UPDATE), each
// one constant in lib/apply-edl-plan.ts
// — so retuning a constant fails here until its migration row says the same.
// `elevenlabs-sfx`: the per-second sound-effect rows `:1s` … `:30s` (migration
// 457) plus the bare no-duration row (repriced 3 → 5 by 457's guarded UPDATE).
// `speaker-view`: its four per-output-minute rows (migration 503), the values
// of SPEAKER_VIEW_CREDITS_PER_OUTPUT_MINUTE in lib/speaker-view-plan.ts.
// `speaker-frames`: its per-block row (migration 530), the value of
// SPEAKER_FRAMES_CREDITS_PER_BLOCK in @nodaro/render-rules.
// `vidu-q4`: its 71 per-second rows (migration 533) — the bare id plus 3-16s ×
// 540p/720p/1080p/2k/4k.
// `video-depth-anything`: one row per second of the clip, `:1s` … `:300s`
// (migration 590's row list; the 15/30/60/120/300 s ones seeded by 502 at the
// same values), plus the bare 300 s ceiling row (502).
// `depth-anything-frames`: one row per second of the clip, `:1s` … `:80s`
// (migration 595's row list; the 15/30/60 s ones seeded by 502 at the same
// values), the rows past its cap (`:120s`, `:300s`, both 502) and the bare row
// (repriced 600 → 160 by 595's guarded UPDATE).
// `cast-swap` / `cast-swap-full-quality`: Video Remake's two per-second fee
// rates (migration 591), which the plugin reads through `tk.http.unitRatePrice`.
// `pixverse-v6-extend`: Extend Video's PixVerse V6 rows (migration 642), 1-15 s
// × 360p/540p/720p/1080p, each with an `:audio` twin; no bare id.
// `grok-extend`: Extend Video's Grok rows (migration 645), 6 s / 10 s added ×
// the source's 480p / 720p; no bare id.
const VALUE_SYNCED_FAMILIES = ["wan-3", "wan-3-prime", "wan-2.7-i2v", "wan-2.7-t2v", "gemini-omni-flash", "apply-edl", "elevenlabs-sfx", "speaker-view", "speaker-frames", "vidu-q4", "video-depth-anything", "depth-anything-frames", "cast-swap", "cast-swap-full-quality", "pixverse-v6-extend", "grok-extend"] as const
const VALUE_SYNCED_ROW_COUNT = 864 // 88 wan-3 + 88 wan-3-prime + 29 wan-2.7-i2v + 29 wan-2.7-t2v + 11 gemini-omni-flash + 2 apply-edl + 31 elevenlabs-sfx + 4 speaker-view + 1 speaker-frames + 71 vidu-q4 + 301 video-depth-anything + 83 depth-anything-frames + 1 cast-swap + 1 cast-swap-full-quality + 120 pixverse-v6-extend + 4 grok-extend

function familyOf(key: string): string | undefined {
  return VALUE_SYNCED_FAMILIES.find((f) => key === f || key.startsWith(`${f}:`))
}

// ---------------------------------------------------------------------------
// Sanity check on the migration walk itself.
// ---------------------------------------------------------------------------

describe("model_pricing migration extraction sanity", () => {
  it("extracted a non-trivial number of inserted identifiers (>= 100)", () => {
    expect(INSERTED_IDENTIFIERS.size).toBeGreaterThanOrEqual(100)
  })

  it("contains baseline identifiers known to be inserted", () => {
    expect(INSERTED_IDENTIFIERS.has("nano-banana")).toBe(true)
    expect(INSERTED_IDENTIFIERS.has("kling")).toBe(true)
    expect(INSERTED_IDENTIFIERS.has("veo3")).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Test 1 — every STATIC_CREDIT_COSTS key has at least one matching INSERT
// somewhere in the migration history.
// ---------------------------------------------------------------------------

describe("STATIC_CREDIT_COSTS keys have model_pricing migrations", () => {
  const staticKeys = Object.keys(STATIC_CREDIT_COSTS).sort()

  it.each(staticKeys)(
    'STATIC_CREDIT_COSTS["%s"] has a corresponding INSERT INTO model_pricing in supabase/migrations/',
    (key) => {
      expect(
        INSERTED_IDENTIFIERS.has(key),
        `Model "${key}" is in STATIC_CREDIT_COSTS (backend/src/ee/billing/credits.ts) but no \`INSERT INTO model_pricing\` row exists for it in supabase/migrations/. The runtime fallback will still charge the static cost correctly, but the admin UI (/admin/models, /admin/llm-models) reads from the DB only — admins cannot see or override this model's price. Add a migration:\n\n  INSERT INTO public.model_pricing (model_identifier, credit_cost, is_enabled, category)\n  VALUES ('${key}', ${STATIC_CREDIT_COSTS[key]}, true, '<category>')\n  ON CONFLICT (model_identifier) DO NOTHING;\n\nSee CLAUDE.md "Provider Enum Sync" step 9.`,
      ).toBe(true)
    },
  )
})

// ---------------------------------------------------------------------------
// Test 2 — REVERSE direction. Migrations that insert identifiers no longer
// in STATIC_CREDIT_COSTS are dead weight ("ghosts"). Not a hard failure
// because some are intentional dead-code (runway/pika replicate disabled,
// old Sora variants migrated to v2). Allowlist documents them so future
// drift surfaces.
// ---------------------------------------------------------------------------

const KNOWN_GHOST_IDENTIFIERS: ReadonlySet<string> = new Set([
  // ── grok-upscale — retired 2026-10-29: the provider endpoint it was wired
  //    to upscales a Grok VIDEO task, never an image, so every run was refused
  //    upstream. Migration 567 deletes the row; 059's INSERT stays on disk,
  //    hence documented here. ──
  "grok-upscale",
  // ── Kling 3.0's 5 / 10 / 15 s tiers — replaced 2026-12-02 by one row per
  //    second at each mode (kling-3.0:<N>s:<res>[:audio]). Migration 899
  //    deletes the rows; 288's INSERT stays on disk. ──
  "kling-3.0:5s",
  "kling-3.0:10s",
  "kling-3.0:15s",
  "kling-3.0:5s:audio",
  "kling-3.0:10s:audio",
  "kling-3.0:15s:audio",
  // ── voice-recast renamed → voice-changer-pro. Migration 233 historically
  //    seeded 'voice-recast'; migration 234 renames that row to
  //    'voice-changer-pro' (the live id, now in STATIC_CREDIT_COSTS). 233's
  //    INSERT remains in the file, so the old id is a documented ghost. ──
  "voice-recast",
  // ── Replicate providers — disabled in current build, kept as historical ──
  "runway",
  "pika",
  // ── Old Sora variants — superseded by sora2/sora2-pro ──
  "sora",
  "sora-watermark-remove",
  "sora-storyboard",
  "sora-storyboard:15",
  "sora-storyboard:25",
  // ── Sora2 family — still appears in migrations but moved to dynamic
  //    routing (some variants reachable, some not). Tracked for cleanup. ──
  "sora2",
  "sora2-pro",
  "sora2:5s",
  "sora2:10s",
  "sora2-pro:5s",
  "sora2-pro:10s",
  "sora2-pro:5s:high",
  "sora2-pro:10s:high",
  // ── Old ideogram entries (replaced by ideogram-v3 family) ──
  "ideogram",
  "ideogram:TURBO",
  "ideogram:QUALITY",
  // ── ideogram-reframe — retired 2026-09-15 (#1331): KIE stopped serving
  //    `ideogram/v3-reframe` (every task failed upstream). Migration 424
  //    deletes the rows; 059's INSERT stays on disk, hence documented here. ──
  "ideogram-reframe",
  "ideogram-reframe:TURBO",
  "ideogram-reframe:QUALITY",
  // ── voice-clone — retired 2026-09-15: voice cloning is no longer offered
  //    on the platform (create routes answer 410). Migration 425 deletes the
  //    row; 059's and 288's INSERTs stay on disk, hence documented here. ──
  "voice-clone",
  // ── seedance (Seedance 1.5 Pro) — retired 2026-10-25: KIE answers 410 for
  //    `bytedance/seedance-1.5-pro`; a stored "seedance" runs as
  //    seedance-2-mini. Migration 560 deletes the rows; the older INSERTs and
  //    UPDATEs (059, 070, 073, 288) stay on disk, hence documented here. ──
  "seedance",
  "seedance:4s",
  "seedance:8s",
  "seedance:12s",
  // ── seedance-2-extend — Extend Video's earlier single Seedance id, retired
  //    when Seedance 2.5 and 2.0 became separate choices: it runs, and is
  //    priced, as seedance-2-5-extend. Migration 648 deletes its length-tier
  //    rows; 217's and 288's INSERTs stay on disk, hence documented here. ──
  "seedance-2-extend",
  "seedance-2-extend:4s:480p",
  "seedance-2-extend:8s:480p",
  "seedance-2-extend:12s:480p",
  "seedance-2-extend:15s:480p",
  "seedance-2-extend:4s:720p",
  "seedance-2-extend:8s:720p",
  "seedance-2-extend:12s:720p",
  "seedance-2-extend:15s:720p",
  "seedance-2-extend:4s:1080p",
  "seedance-2-extend:8s:1080p",
  "seedance-2-extend:12s:1080p",
  "seedance-2-extend:15s:1080p",
  // ── veo3.1 (VEO 3.1 Fast) and veo3 (VEO 3.1 Quality) — retired 2026-12-09:
  //    KIE serves VEO 3.1 Lite only; a stored "veo3.1" / "veo3" runs, and is
  //    priced, as veo3_lite. Migration 951 deletes the rows; the older INSERTs
  //    and UPDATEs (007, 017, 059, 100, 174, 221, 288, 452) stay on disk,
  //    hence documented here. ──
  "veo3",
  "veo3:4k",
  "veo3.1",
  "veo3.1:1080p",
  "veo3.1:4k",
  // ── veo-extend:quality (VEO Extend's Quality tier) — retired 2026-12-09:
  //    VEO Extend runs on Lite only, and a request naming `quality` runs,
  //    and is priced, as Lite on the bare `veo-extend` row. Migration 953
  //    deletes the row; the older INSERTs (059, 288) stay on disk. ──
  "veo-extend:quality",
  // ── Disabled / experimental providers ──
  "tangoflux",
  "musicgen",
  "lyria",
  "bark",
  // (`whisper` / `incredibly-fast-whisper` are NOT ghosts any more — both
  //  Replicate transcription lanes are live again and priced in
  //  STATIC_CREDIT_COSTS; /v1/transcribe accepts all three engines.)
  // ── Collect → Reduce rename (migration 151). The collect:* rows are
  //    inserted by migration 149 and then REPLACE()d to reduce:* by 151.
  //    Both migrations stay on disk forever (Supabase append-only), so the
  //    migration scanner still sees the literal collect:* INSERTs even
  //    though no row with those keys exists at runtime. ──
  "collect:pick-best-llm",
  "collect:concat",
  "collect:first-non-empty",
  "collect:count",
  "collect:vote",
  "collect:merge-json",
  // ── flux-2-max old resolution-less format (migration 129) — superseded by
  //    per-MP×ref format in migration 183 (`flux-2-max:<mp>MP:<n>ref`).
  //    Migration 183 DELETEs these rows, but the scanner sees the legacy INSERTs
  //    from migration 129. They are no longer in STATIC_CREDIT_COSTS. ──
  "flux-2-max:1ref",
  "flux-2-max:2ref",
  "flux-2-max:3ref",
  "flux-2-max:4ref",
  "flux-2-max:5ref",
  "flux-2-max:6ref",
  "flux-2-max:7ref",
  "flux-2-max:8ref",
  // ── seedance-2-fast phantom 1080p (migration 133) — KIE has NO 1080p SKU for
  //    the fast model (480p/720p only, verified KIE pricing page 2026-06-25).
  //    Migration 133 seeded these guessed (1.5×-of-720p) rows; migration 239
  //    DELETEs them. Removed from STATIC_CREDIT_COSTS — 133's literal INSERTs
  //    stay on disk (append-only), so the scanner still sees them as ghosts. ──
  "seedance-2-fast:4s:1080p",
  "seedance-2-fast:8s:1080p",
  "seedance-2-fast:12s:1080p",
  "seedance-2-fast:15s:1080p",
  "seedance-2-fast:4s:1080p-ref",
  "seedance-2-fast:8s:1080p-ref",
  "seedance-2-fast:12s:1080p-ref",
  "seedance-2-fast:15s:1080p-ref",
  // ── Beeble SwitchX coarse provisional tiers (migration 240) — re-anchored to
  //    30-frame block tiers (30..240) in migration 241, which DELETEs these rows
  //    and removes them from STATIC_CREDIT_COSTS. 240's literal INSERTs stay on
  //    disk (append-only), so the scanner still sees them as ghosts. ──
  "beeble-switchx:48f:1080p",
  "beeble-switchx:48f:720p",
  "beeble-switchx:96f:1080p",
  "beeble-switchx:96f:720p",
  "beeble-switchx:144f:1080p",
  "beeble-switchx:144f:720p",
  "beeble-switchx:192f:1080p",
  "beeble-switchx:192f:720p",
  // ── Edit Plan step rows (migrations 432 + 465) — decided 2026-10-07, every
  //    `edit-plan:<mode>:<tier>:<N>m` id is priced from its mode/tier's rate
  //    and flat rows (migration 484), never a row of its own; 484 DELETEs the
  //    72 step rows and they left STATIC_CREDIT_COSTS. The literal INSERTs stay
  //    on disk (append-only), so the scanner still sees them as ghosts. ──
  ...EDIT_PLAN_MODES.flatMap((mode) =>
    EDIT_PLAN_TIERS.flatMap((tier) => EDIT_PLAN_BUCKET_MINUTES.map((minutes) => `edit-plan:${mode}:${tier}:${minutes}m`)),
  ),
])

/**
 * The suffixes a derived insert is allowed to append.
 *
 * Migration 419's tiers are the only derived rows today. They are declared here
 * rather than in `KNOWN_GHOST_IDENTIFIERS` because they are not ghosts: they
 * DO have a price, read at migration time from the operator-seeded base row
 * each one is a multiple of. What has to be pinned about them is the opposite
 * property — that a derived insert cannot invent an identifier shape nobody
 * predicted.
 */
const DERIVED_ROW_SUFFIXES: ReadonlySet<string> = new Set([":large", ":xlarge"])

/** The base ids a derived insert may build FROM, as `LIKE` prefixes. */
const DERIVED_ROW_BASE_PREFIXES: readonly string[] = ["pro-3d-render:render-frame:"]

describe("derived model_pricing inserts", () => {
  /**
   * Every `INSERT INTO model_pricing … SELECT …` STATEMENT in the history.
   *
   * Statement-scoped on purpose: a reach for `SELECT` from the table name
   * across the rest of the file finds unrelated ones (a later migration's
   * `SELECT 1 FROM pg_policies`, for instance) and reports a plain VALUES
   * insert as derived. So the file is split into statements first, and a
   * statement counts as derived only when its own `SELECT` comes before any
   * `VALUES` of its own.
   */
  function derivedInserts(): Array<{ file: string; sql: string }> {
    const out: Array<{ file: string; sql: string }> = []
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"))) {
      for (const statement of readFileSync(join(MIGRATIONS_DIR, file), "utf8").split(";")) {
        const head = /INSERT\s+INTO\s+(?:public\.)?model_pricing/i.exec(statement)
        if (!head) continue
        const body = statement.slice(head.index)
        const selectAt = body.search(/\bSELECT\b/i)
        const valuesAt = body.search(/\bVALUES\b/i)
        if (selectAt < 0) continue
        if (valuesAt >= 0 && valuesAt < selectAt) continue
        // A row list's ids and prices are its literal rows, read with the
        // VALUES inserts above; only an insert that BUILDS its ids is derived.
        if (rowListInsert(body) !== null) continue
        out.push({ file, sql: body })
      }
    }
    return out
  }

  it("build their ids from an existing model_identifier, never from a literal", () => {
    // This is what makes it safe for `extractInsertedIdentifiers` to skip these
    // statements: the id is a function of a row that already exists, so it
    // already has a configured price by construction. A derived insert whose
    // first selected column were a literal would be a NEW identifier with no
    // price and no static entry — a ghost hiding from the scan above.
    for (const { file, sql } of derivedInserts()) {
      expect(sql, `${file}: a derived model_pricing insert must build its id by concatenating onto an existing model_identifier`)
        .toMatch(/model_identifier\s*\|\|/)
    }
  })

  it("append only declared suffixes, onto a declared base prefix", () => {
    for (const { file, sql } of derivedInserts()) {
      // A suffix arrives one of two ways: spelled whole in a concatenated
      // literal (`|| ':large'`), or as a bare `:` separator concatenated with a
      // name a row-constructor supplies (`|| ':' || tier.name`, the shape 419
      // uses so the ladder is written once). Collect both, and drop the bare
      // separator itself — it is punctuation, not a suffix.
      const literals = [...sql.matchAll(/\|\|\s*'([^']*)'/g)].map((m) => m[1])
      const separatorOnly = literals.filter((x) => x === ":")
      const spelled = literals.filter((x) => x.startsWith(":") && x !== ":")
      const fromRowConstructor = separatorOnly.length > 0
        ? [...sql.matchAll(/\(\s*'([a-z][a-z0-9-]*)'\s*,/g)].map((m) => `:${m[1]}`)
        : []
      const declared = [...spelled, ...fromRowConstructor]
      expect(declared.length, `${file}: found no declared suffix on a derived insert`).toBeGreaterThan(0)
      for (const suffix of declared) {
        expect(DERIVED_ROW_SUFFIXES.has(suffix), `${file}: derived row suffix "${suffix}" is not in DERIVED_ROW_SUFFIXES — add it with a reason, or stop deriving it`).toBe(true)
      }
      expect(
        DERIVED_ROW_BASE_PREFIXES.some((prefix) => sql.includes(prefix)),
        `${file}: a derived insert must select FROM one of the declared base prefixes (${DERIVED_ROW_BASE_PREFIXES.join(", ")})`,
      ).toBe(true)
    }
  })

  it("never rewrite or delete the base rows they derive from", () => {
    for (const { file, sql } of derivedInserts()) {
      expect(sql, `${file}: a derived insert must preserve operator overrides`).toMatch(/ON\s+CONFLICT[\s\S]*?DO\s+NOTHING/i)
      expect(sql, `${file}: a derived insert must not UPDATE`).not.toMatch(/DO\s+UPDATE/i)
    }
  })

  it("is not a vacuous suite — the derived inserts exist", () => {
    // 419 is the first. If this ever reads 0, the three cases above stopped
    // proving anything and the parser exclusion lost its justification.
    expect(derivedInserts().length).toBeGreaterThan(0)
  })
})

describe("row-list model_pricing inserts: literal ids and prices, switches read from the table", () => {
  const SQL_VIDEO_DEPTH = readFileSync(join(MIGRATIONS_DIR, "590_video_depth_per_second_pricing.sql"), "utf8")
  const SQL_419 = readFileSync(join(MIGRATIONS_DIR, "419_scene3d_pro_render_tiered_pricing.sql"), "utf8")

  it("590 is one row list: a row per second, :1s … :300s, each at 20 credits × n", () => {
    const lists = modelPricingInserts(SQL_VIDEO_DEPTH).map(({ statement }) => rowListInsert(statement))
    expect(lists).toHaveLength(1)
    const rows = lists[0]!.rows
    expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 300 }, (_, i) => `video-depth-anything:${i + 1}s`))
    expect(rows.map((r) => r.cost)).toEqual(Array.from({ length: 300 }, (_, i) => 20 * (i + 1)))
    expect(lists[0]!.conflict).toMatch(/^ON\s+CONFLICT\s*\(model_identifier\)\s*DO\s+NOTHING/i)
  })

  it("590's rows count as seeded, with their prices", () => {
    expect(INSERTED_IDENTIFIERS.has("video-depth-anything:9s")).toBe(true)
    expect(INSERTED_VALUES.get("video-depth-anything:9s")).toBe(180)
    expect(INSERTED_VALUES.get("video-depth-anything:300s")).toBe(6000)
  })

  it("590 takes each second's switches from the bucket that priced it before (the rule supabase/tests/video-depth-per-second-pricing.behavior.sql proves on a database)", () => {
    const rows = [...SQL_VIDEO_DEPTH.matchAll(/\('video-depth-anything:(\d+)s',\s*(\d+),\s*'([^']+)'\)/g)]
    expect(rows).toHaveLength(300)
    for (const [, seconds, , bucket] of rows) {
      const priced = VIDEO_DEPTH_BUCKETS.find((b) => Number(seconds) <= b)
      expect(bucket, `${seconds}s`).toBe(`video-depth-anything:${priced}s`)
    }
    // The switches come from that bucket row, and only a missing one defaults.
    expect(SQL_VIDEO_DEPTH).toMatch(/LEFT JOIN public\.model_pricing AS bucket ON bucket\.model_identifier = per_second\.bucket_identifier/)
    expect(SQL_VIDEO_DEPTH).toMatch(/CASE WHEN bucket\.model_identifier IS NULL THEN true ELSE bucket\.is_enabled END/)
    expect(SQL_VIDEO_DEPTH).toMatch(/\bbucket\.tier_restriction\b/)
  })

  it("an insert that builds its ids from rows the table holds (419's tiers) is not a row list", () => {
    const inserts = modelPricingInserts(SQL_419)
    expect(inserts.length).toBeGreaterThan(0)
    for (const { statement } of inserts) expect(rowListInsert(statement)).toBeNull()
  })
})

describe("row-list model_pricing inserts: Depth Anything per frame's per-second rows (migration 595)", () => {
  const SQL_FRAMES = readFileSync(join(MIGRATIONS_DIR, "595_depth_anything_frames_per_second_pricing.sql"), "utf8")

  it("is one row list: a row per second, :1s … :80s, each at 2 credits × n", () => {
    const lists = modelPricingInserts(SQL_FRAMES).map(({ statement }) => rowListInsert(statement))
    expect(lists).toHaveLength(1)
    const rows = lists[0]!.rows
    expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 80 }, (_, i) => `depth-anything-frames:${i + 1}s`))
    expect(rows.map((r) => r.cost)).toEqual(Array.from({ length: 80 }, (_, i) => 2 * (i + 1)))
    expect(lists[0]!.conflict).toMatch(/^ON\s+CONFLICT\s*\(model_identifier\)\s*DO\s+NOTHING/i)
  })

  it("its rows count as seeded, with their prices, and the rows past the cap keep theirs", () => {
    expect(INSERTED_VALUES.get("depth-anything-frames:4s")).toBe(8)
    expect(INSERTED_VALUES.get("depth-anything-frames:80s")).toBe(160)
    expect(INSERTED_VALUES.get("depth-anything-frames:120s")).toBe(240)
    expect(INSERTED_VALUES.get("depth-anything-frames:300s")).toBe(600)
  })

  it("moves the bare row to the 80 s price, only from the price 502 seeded", () => {
    expect(INSERTED_VALUES.get("depth-anything-frames")).toBe(160)
    expect(STATIC_CREDIT_COSTS["depth-anything-frames"]).toBe(STATIC_CREDIT_COSTS["depth-anything-frames:80s"])
    const updates = [...SQL_FRAMES.matchAll(/^UPDATE[^\n]*$/gim)].map((m) => m[0])
    expect(updates).toEqual(["UPDATE public.model_pricing SET credit_cost = 160 WHERE model_identifier = 'depth-anything-frames' AND credit_cost = 600;"])
  })

  it("takes each second's switches from the bucket that priced it before (the rule supabase/tests/depth-anything-frames-per-second-pricing.behavior.sql proves on a database)", () => {
    const rows = [...SQL_FRAMES.matchAll(/\('depth-anything-frames:(\d+)s',\s*(\d+),\s*'([^']+)'\)/g)]
    expect(rows).toHaveLength(80)
    for (const [, seconds, , bucket] of rows) {
      const priced = VIDEO_DEPTH_BUCKETS.find((b) => Number(seconds) <= b)
      expect(bucket, `${seconds}s`).toBe(`depth-anything-frames:${priced}s`)
    }
    expect(SQL_FRAMES).toMatch(/LEFT JOIN public\.model_pricing AS bucket ON bucket\.model_identifier = per_second\.bucket_identifier/)
    expect(SQL_FRAMES).toMatch(/CASE WHEN bucket\.model_identifier IS NULL THEN true ELSE bucket\.is_enabled END/)
    expect(SQL_FRAMES).toMatch(/\bbucket\.tier_restriction\b/)
  })
})

describe("Video Remake's per-second fee rates (migration 591)", () => {
  const SQL_MOTION_RATES = readFileSync(join(MIGRATIONS_DIR, "591_cast_swap_per_second_rates.sql"), "utf8")

  it("seeds the two rate rows the plugin reads, at 2 and 4 credits a second, and the static table holds the same", () => {
    expect(INSERTED_VALUES.get("cast-swap:per-second")).toBe(2)
    expect(INSERTED_VALUES.get("cast-swap-full-quality:per-second")).toBe(4)
    expect(STATIC_CREDIT_COSTS["cast-swap:per-second"]).toBe(2)
    expect(STATIC_CREDIT_COSTS["cast-swap-full-quality:per-second"]).toBe(4)
  })

  it("is one plain insert of exactly those rows, enabled, in video, with no display_name, keeping an admin's retune", () => {
    const inserts = modelPricingInserts(SQL_MOTION_RATES)
    expect(inserts).toHaveLength(1)
    const statement = inserts[0]!.statement
    expect(statement).toMatch(/^INSERT INTO public\.model_pricing \(model_identifier, credit_cost, is_enabled, category\)/)
    expect(statement).not.toMatch(/display_name/i)
    expect([...statement.matchAll(/\('([^']+)',\s*(\d+),\s*(true|false),\s*'([^']+)'\)/g)].map((m) => m.slice(1).join(" "))).toEqual([
      "cast-swap:per-second 2 true video",
      "cast-swap-full-quality:per-second 4 true video",
    ])
    expect(statement).toMatch(/ON CONFLICT \(model_identifier\) DO NOTHING;$/)
  })
})

describe("model_pricing migrations have no undocumented ghosts", () => {
  it("every migration-only identifier is either in STATIC_CREDIT_COSTS or in KNOWN_GHOST_IDENTIFIERS", () => {
    const staticKeys = new Set(Object.keys(STATIC_CREDIT_COSTS))
    const ghosts = [...INSERTED_IDENTIFIERS].filter(
      (k) => !staticKeys.has(k) && !KNOWN_GHOST_IDENTIFIERS.has(k),
    )
    expect(
      ghosts,
      `These identifiers are inserted into model_pricing in supabase/migrations/ but have no entry in STATIC_CREDIT_COSTS. Either:\n  (a) Add them to STATIC_CREDIT_COSTS in backend/src/ee/billing/credits.ts (if they're real, currently-supported models), OR\n  (b) Add them to KNOWN_GHOST_IDENTIFIERS in this test file with a comment noting why they're dead (e.g., "deprecated provider", "renamed to X"), OR\n  (c) Reverse the migration if the model was never shipped.\nGhosts: ${ghosts.join(", ")}`,
    ).toEqual([])
  })

  it("every entry in KNOWN_GHOST_IDENTIFIERS is genuinely absent from STATIC_CREDIT_COSTS", () => {
    const staticKeys = new Set(Object.keys(STATIC_CREDIT_COSTS))
    const stale = [...KNOWN_GHOST_IDENTIFIERS].filter((k) => staticKeys.has(k))
    expect(
      stale,
      `These KNOWN_GHOST_IDENTIFIERS entries are in STATIC_CREDIT_COSTS now — remove them from the ghost list (they're not ghosts anymore): ${stale.join(", ")}`,
    ).toEqual([])
  })

  it("every entry in KNOWN_GHOST_IDENTIFIERS is still in some migration", () => {
    const stale = [...KNOWN_GHOST_IDENTIFIERS].filter(
      (k) => !INSERTED_IDENTIFIERS.has(k),
    )
    expect(
      stale,
      `These KNOWN_GHOST_IDENTIFIERS entries are no longer in any migration — remove them from the ghost list (the migration has been cleaned up): ${stale.join(", ")}`,
    ).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Test 3 — VALUE equality for freshly seeded families. Presence is not enough:
// the DB row wins over STATIC_CREDIT_COSTS at reservation time.
// ---------------------------------------------------------------------------

describe("freshly seeded families are value-synced with their migration rows", () => {
  const scopedStaticKeys = Object.keys(STATIC_CREDIT_COSTS)
    .filter((k) => familyOf(k) !== undefined)
    .sort()

  it("the scope is non-empty (the family list did not silently stop matching)", () => {
    expect(scopedStaticKeys.length).toBe(VALUE_SYNCED_ROW_COUNT)
  })

  it.each(scopedStaticKeys)(
    'model_pricing row for "%s" carries the STATIC_CREDIT_COSTS value',
    (key) => {
      const migrationValue = INSERTED_VALUES.get(key)
      expect(
        migrationValue,
        `"${key}" is in STATIC_CREDIT_COSTS but no model_pricing INSERT in supabase/migrations/ carries a credit_cost for it.`,
      ).toBeDefined()
      expect(
        migrationValue,
        `model_pricing seeds ${migrationValue} for "${key}" but STATIC_CREDIT_COSTS says ${STATIC_CREDIT_COSTS[key]}. The DB row WINS at reservation time (getModelCreditBaseCost reads model_pricing first), so this charges the wrong amount while the static table looks correct.`,
      ).toBe(STATIC_CREDIT_COSTS[key])
    },
  )

  it("the migrations seed no EXTRA row in these families", () => {
    const staticKeys = new Set(scopedStaticKeys)
    const extra = [...INSERTED_VALUES.keys()].filter(
      (k) => familyOf(k) !== undefined && !staticKeys.has(k),
    )
    expect(
      extra,
      `These identifiers are seeded into model_pricing but have no STATIC_CREDIT_COSTS entry — a truncated or over-eager copy-paste: ${extra.join(", ")}`,
    ).toEqual([])
  })
})
