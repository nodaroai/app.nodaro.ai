import { MODEL_CATALOG, type ModelInputAdjustment } from "./model-catalog.js"
import { RETIRED_VEO_EXTEND_TIERS, RETIRED_VIDEO_PROVIDERS } from "./model-constants.js"

/**
 * TELLING A CALLER THAT A RETIRED MODEL RAN AS ANOTHER.
 *
 * A retired video model id (`RETIRED_VIDEO_PROVIDERS`) runs, and is priced, as
 * the model it became. This module says so, in one notice every surface reads:
 * the API's answer (a parameter correction in `adjustments`, and on
 * `/v1/generate-video` its `warnings` too; a `model_retired` adjustment on
 * `POST /v1/quote`), the MCP video tools' notes, and the editor's note under
 * a node's model (its English held to {@link RETIRED_MODEL_NOTICE_TEMPLATE}).
 *
 * It only tells: which model runs, its price and every refusal stay exactly
 * what `canonicalVideoProvider` already decides.
 *
 * Every notice is built by {@link retiredChoiceNotice} from a field, the value
 * named, the value that runs and their display names, so another kind of
 * retired choice joins with a table of its own and no new wording: VEO
 * Extend's retired tiers, named in `model` ({@link retiredVeoExtendTierNotice}),
 * are one.
 */

/** The stable code a retired-model notice carries wherever it is said. */
export const RETIRED_MODEL_NOTICE_CODE = "model_retired" as const

/**
 * The display names the retired video model ids had while they were offered.
 * They have no catalog entry any more, so the notice reads their names here;
 * every key of `RETIRED_VIDEO_PROVIDERS` has one (held by its test).
 */
export const RETIRED_VIDEO_PROVIDER_LABELS: Readonly<Record<string, string>> = {
  seedance: "Seedance 1.5 Pro",
  "seedance-2-extend": "Seedance 2 Extend",
  "veo3.1": "VEO 3.1 Fast",
  veo3: "VEO 3.1 Quality",
}

/**
 * The notice's one sentence, with `{retired}` and `{runsAs}` for the two
 * models' display names. The API and the MCP tools say it in English as
 * written here; the editor says it through its dictionary key
 * `vidcfg.retiredModelRunsAs`, whose English is held to this text by a test.
 */
export const RETIRED_MODEL_NOTICE_TEMPLATE = "{retired} is retired. It runs as {runsAs}, at {runsAs}'s price."

/**
 * The display names VEO Extend's retired tiers are told by: the model's name
 * and the tier's word, as the editor's tier menu named them. Every retired tier
 * of `RETIRED_VEO_EXTEND_TIERS` has one (the type holds it). The tier they run
 * as has no name of its own: it is VEO Extend's one tier, told by the model's
 * catalog name.
 */
export const RETIRED_VEO_EXTEND_TIER_LABELS: Readonly<Record<keyof typeof RETIRED_VEO_EXTEND_TIERS, string>> = {
  fast: "VEO Extend Fast",
  quality: "VEO Extend Quality",
}

/**
 * The request field a retired choice is named in: a video model id
 * (`provider`), or VEO Extend's tier (`model`).
 */
export type RetiredChoiceField = Extract<ModelInputAdjustment["field"], "provider" | "model">

/** A retired choice the caller named, and what runs in its place. */
export interface RetiredModelNotice {
  readonly code: typeof RETIRED_MODEL_NOTICE_CODE
  /** The request field the retired value was named in. */
  readonly field: RetiredChoiceField
  /** The value the caller named (an id: for a program, never for a person to read). */
  readonly from: string
  /** The value that runs, and is priced, in its place. */
  readonly to: string
  /** The display name of {@link from}. */
  readonly fromLabel: string
  /** The display name of {@link to}. */
  readonly toLabel: string
  /** One plain English sentence naming both models by their display names ({@link RETIRED_MODEL_NOTICE_TEMPLATE}). */
  readonly message: string
}

/** The notice's sentence for two display names. */
export function retiredModelSentence(retiredLabel: string, runsAsLabel: string): string {
  return RETIRED_MODEL_NOTICE_TEMPLATE
    .replace(/\{retired\}/g, () => retiredLabel)
    .replace(/\{runsAs\}/g, () => runsAsLabel)
}

/** The notice for one retired choice: the field, the two values and their display names. */
export function retiredChoiceNotice(choice: {
  readonly field: RetiredChoiceField
  readonly from: string
  readonly to: string
  readonly fromLabel: string
  readonly toLabel: string
}): RetiredModelNotice {
  return {
    code: RETIRED_MODEL_NOTICE_CODE,
    field: choice.field,
    from: choice.from,
    to: choice.to,
    fromLabel: choice.fromLabel,
    toLabel: choice.toLabel,
    message: retiredModelSentence(choice.fromLabel, choice.toLabel),
  }
}

/**
 * The notice for a retired video model id, exactly as spelled (own properties
 * of `RETIRED_VIDEO_PROVIDERS` only); undefined for any other value, so a
 * model that is not retired says nothing.
 */
export function retiredVideoProviderNotice(named: unknown): RetiredModelNotice | undefined {
  if (typeof named !== "string" || !Object.hasOwn(RETIRED_VIDEO_PROVIDERS, named)) return undefined
  const to = RETIRED_VIDEO_PROVIDERS[named]!
  return retiredChoiceNotice({
    field: "provider",
    from: named,
    to,
    fromLabel: RETIRED_VIDEO_PROVIDER_LABELS[named] ?? named,
    toLabel: MODEL_CATALOG[to]?.label ?? to,
  })
}

/**
 * The retired VEO Extend tier a `model` value names, read as VEO Extend reads
 * a tier (`readVeoExtendTier`: any letter case, trimmed): `fast` or `quality`;
 * undefined for anything else (Lite, no tier, an unknown value).
 */
export function retiredVeoExtendTierOf(named: unknown): keyof typeof RETIRED_VEO_EXTEND_TIERS | undefined {
  if (typeof named !== "string") return undefined
  const tier = named.trim().toLowerCase()
  return Object.hasOwn(RETIRED_VEO_EXTEND_TIERS, tier) ? (tier as keyof typeof RETIRED_VEO_EXTEND_TIERS) : undefined
}

/**
 * The notice for a VEO Extend `model` that names a retired tier
 * ({@link retiredVeoExtendTierOf}): `from` the value as named, `to` the tier
 * it runs as, Lite, e.g. "VEO Extend Fast is retired. It runs as VEO Extend, at
 * VEO Extend's price." Undefined for Lite, no tier or any other value, so they
 * say nothing. The caller reads it only for VEO Extend: the field means a tier
 * there alone.
 */
export function retiredVeoExtendTierNotice(named: unknown): RetiredModelNotice | undefined {
  const tier = retiredVeoExtendTierOf(named)
  if (tier === undefined) return undefined
  return retiredChoiceNotice({
    field: "model",
    from: named as string,
    to: RETIRED_VEO_EXTEND_TIERS[tier],
    fromLabel: RETIRED_VEO_EXTEND_TIER_LABELS[tier],
    toLabel: MODEL_CATALOG["veo-extend"]?.label ?? "veo-extend",
  })
}

/** A notice as the parameter correction a run route's answer carries in `adjustments`. */
export function retiredModelAdjustment(notice: RetiredModelNotice): ModelInputAdjustment {
  return { field: notice.field, from: notice.from, to: notice.to, reason: notice.message }
}
