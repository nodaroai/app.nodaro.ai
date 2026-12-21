import { IMAGE_QUALITY_VALUES, IMAGE_RESOLUTION_VALUES } from "@nodaro/shared/models"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { safeUrlSchema } from "../lib/url-validator.js"
import { insertJob } from "../lib/insert-job.js"
import { supabase } from "../lib/supabase.js"
import { videoQueue } from "../lib/queue.js"
import { creditGuard, reserveCreditsForJob } from "../middleware/credit-guard.js"
import { extractWorkflowId, extractNodeId } from "../lib/request-helpers.js"
import { resolveEntityImageCreditIdentifier, resolveEntityImageParams } from "../lib/entity-credit-identifier.js"
import { applySnappedLevers } from "../lib/image-gen-normalize.js"
import { extractMcpClient } from "../lib/extract-mcp-client.js"
import { buildJobInputData } from "../lib/job-input-data.js"
import { withResolvedModel } from "../lib/job-resolved-model.js"
import { llmComplete } from "../lib/llm-client.js"
import { CHARACTER_ASPECT_OPTIONS, resolveCharacterAspectRatio, type CharacterAssetTypeForAspect, PLACEHOLDER_CHARACTER_NAME, CHARACTER_ASSET_TYPES, CHARACTER_ASSET_VARIANTS, CHARACTER_ATTACH_COLUMNS } from "@nodaro/shared/entities"
import type { WardrobeValue } from "@nodaro/prompts/pickers"
import type { PersonValue } from "@nodaro/prompts/person"
import { characterLockToRefLock, toIdentityLockMode, DEFAULT_IDENTITY_LOCK, type IdentityLockMode } from "@nodaro/prompts/doctrine"
import { isMinorAge, containsMinorAgeHint } from "@nodaro/prompts/picker-catalogs"
import { buildEntityHints, CLOTHED_DEFAULT, CLOTHED_MATCH_REFERENCES, MODEST_ATTIRE_CLAUSE } from "../lib/character-prompts.js"
import {
  assembleCharacterReferenceSet,
  characterPriorAssetsFromRow,
  type PriorAssetColumn,
  type ReferencePhoto,
} from "../lib/character-reference-set.js"
import { entityImageRefCap } from "../lib/entity-ref-cap.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import {
  ASSET_DESCRIPTION_MODEL,
  ASSET_DESCRIPTION_SYSTEM_PROMPT,
  ASSET_DESCRIPTION_LLM_OPTIONS,
  buildAssetDescriptionUserMessage,
} from "../lib/asset-description-prompt.js"
import { IMAGE_MODEL_ROLE_DEFAULTS } from "@nodaro/shared/model-catalog"
import { providerRunModel } from "../lib/run-model.js"
import { laneGuard } from "../lib/concurrency-lanes/request-scope.js"
import { isFilledText, llmProviderOf, rawBodyOf } from "../lib/concurrency-lanes/live-routes.js"
import { enqueueRouteJob } from "../lib/enqueue-route-job.js"

// `headAngles` is an alias for `angles` (the legacy single-surface column,
// now treated as head-angles in the UI). `bodyAngles` writes to the new
// `body_angles` column. Both produce different framing in buildVariantPrompt.
// Single source of truth lives in `@nodaro/shared/entity-prompts` —
// `CHARACTER_ASSET_TYPES` is reused by the MCP `generate_character` verb
// (`backend/src/lib/mcp/tools/verbs-clo.ts`) so the Zod enum here and the
// MCP tool's input enum can't drift.
const assetTypeEnum = z.enum(CHARACTER_ASSET_TYPES)

// Variant presets are the single source of truth in `@nodaro/shared`
// (CHARACTER_ASSET_VARIANTS) — shared with the Studio client so the route's
// validation and the creator UI can't drift. `custom` is free-form (no preset).
const VARIANTS: Record<string, readonly string[]> = CHARACTER_ASSET_VARIANTS

const generateCharacterAssetBody = z.object({
  assetType: assetTypeEnum,
  variant: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  // Character Studio Identity Foundation (v2): per-asset description, capped
  // at 1000 chars. When the studio path runs (attachToCharacterId set) and
  // this field is absent, the route asks Claude Sonnet for a one-sentence
  // draft scoped to the character's canonical description + asset type/variant.
  description: z.string().max(1000).optional(),
  userPrompt: z.string().max(8000).optional(),
  gender: z.string().max(50).optional(),
  // Free-text style (matches the entity save route + DB; a narrow enum would 400 inherited styles like "cinematic").
  style: z.string().max(50).optional(),
  baseOutfit: z.string().max(1000).optional(),
  sourceImageUrl: safeUrlSchema.optional(),
  // Optional real-life reference photos the worker can ship to providers
  // that support multi-image conditioning. Capped at 5 to keep prompt size
  // bounded; URLs validated via safeUrlSchema (SSRF gate).
  realLifeRefs: z.array(safeUrlSchema).max(5).optional(),
  provider: z.string().optional().default(IMAGE_MODEL_ROLE_DEFAULTS.character),
  // Credit-affecting output levers (mirrors generate-image). The enums are
  // PERMISSIVE on purpose — a value the chosen model doesn't support is never
  // 400d. It is SNAPPED to the model's catalog entry inside
  // `resolveEntityImageParams` (the resolver the CHECK and the DEBIT share) and
  // the snapped value is what gets recorded and enqueued, so an unsupported
  // lever no longer rides through to the provider.
  resolution: z.enum(IMAGE_RESOLUTION_VALUES).optional(),
  quality: z.enum(IMAGE_QUALITY_VALUES).optional(),
  userId: z.string().uuid().optional(),
  // Originating client app slug ('person', 'studio', …) — rides input_data
  // for diagnostic attribution (the app_reports rejection sweep).
  origin: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional(),
  // Character Studio auto-attach: when all three are set, the worker appends
  // `{name: attachName, url: <result>}` to the named JSONB array column on the
  // user's character row after generation. `attachToColumn` is the *DB column*
  // (e.g. "lighting_variations"), separate from the prompt-builder `assetType`
  // — important for custom prompts where assetType="custom" but the asset
  // still belongs in expressions / poses / angles / lighting_variations.
  attachToCharacterId: z.string().uuid().optional(),
  attachToColumn: z.enum(CHARACTER_ATTACH_COLUMNS).optional(),
  attachName: z.string().min(1).max(200).optional(),
  // Per-asset-type aspect-ratio defaults (smart-defaults feature). When the
  // caller omits `aspectRatio`, the route derives one from `assetType` —
  // expressions=1:1, poses=9:16, headAngles=3:4, bodyAngles=9:16, lighting=3:4,
  // angles=3:4 (legacy alias for headAngles), custom=portrait default 3:4.
  // `characterNodeAspectRatio` is the character node's per-canvas toggle —
  // wins against the default, loses to an explicit `aspectRatio`.
  // See `packages/shared/src/character-aspect-defaults.ts` for precedence.
  aspectRatio: z.enum(CHARACTER_ASPECT_OPTIONS).optional(),
  characterNodeAspectRatio: z.enum(CHARACTER_ASPECT_OPTIONS).optional(),
})

/**
 * Pick the asset-type bucket the resolver uses for defaults. `custom` doesn't
 * have its own framing — fall back to the portrait default (3:4) so a custom
 * asset still gets a sensible vertical crop instead of inheriting whatever the
 * caller left over from a previous request.
 */
function pickAspectAssetType(
  assetType: z.infer<typeof assetTypeEnum>,
): CharacterAssetTypeForAspect {
  if (assetType === "custom") return "portrait"
  return assetType
}

function buildVariantPrompt(
  assetType: string,
  variant: string,
  name: string,
  description: string | undefined,
  gender: string | undefined,
  style: string | undefined,
  baseOutfit: string | undefined,
  userPrompt?: string,
  person?: PersonValue,
  wardrobe?: WardrobeValue,
  hasReferences: boolean = false,
  identityLockMode?: IdentityLockMode,
  /** W1-a: the subject is a minor — decided ONCE at the call site from the
   *  character row's person value. Default false → byte-identical output. */
  subjectMinor: boolean = false,
): string {
  // Derive structured Person + Wardrobe hints once and fold them into the
  // assembled prompt for EVERY asset-type branch (the inner buildBase covers
  // all return paths). Empty/unknown ids produce no hint.
  const hints = buildEntityHints(person, wardrobe).join(", ")
  const base = buildBase()
  // Insert the hints just before the trailing scaffolding sentence (the last
  // ". " boundary) so they read as part of the subject clause; fall back to a
  // simple append if there's no period to anchor on.
  let withHints = base
  if (hints) {
    const lastPeriod = base.lastIndexOf(". ")
    withHints =
      lastPeriod === -1
        ? `${base.replace(/\.+$/, "")}, ${hints}.`
        : `${base.slice(0, lastPeriod)}, ${hints}${base.slice(lastPeriod)}`
  }
  // Identity-lock reinforcement — only when the generation actually has
  // reference images to lock onto (a lock clause with no ref is noise for a
  // text-to-image render). Strength comes from the character's setting; when
  // unset it follows DEFAULT_IDENTITY_LOCK (now 'off', which emits no clause). The
  // wording is the shared {ref}-BOUND ladder bound to "reference image A" — the
  // portrait anchor is always first in the assembled reference set, so the
  // clause names the image the provider must lock onto instead of a vague
  // "the reference photo" (which reads ambiguous with multiple refs attached).
  if (!hasReferences) return withHints
  const lock = characterLockToRefLock(identityLockMode ?? DEFAULT_IDENTITY_LOCK)
  if (!lock.enabled || !lock.text) return withHints
  return `${withHints} ${lock.text.replaceAll("{ref}", "reference image A")}`

  function buildBase(): string {
  const genderDesc = gender ?? "character"
  const outfitPart = baseOutfit ? `, wearing ${baseOutfit}` : ""
  const descPart = description ? `, ${description}` : ""
  const styleDesc = style ?? "realistic"
  // Drop the auto-assigned placeholder name from the prompt so we don't ask
  // providers to render "Single male character Untitled character …". The
  // description carries the visual identity until the user renames.
  const trimmedName = name.trim()
  const namePart = trimmedName && trimmedName !== PLACEHOLDER_CHARACTER_NAME ? ` ${trimmedName}` : ""
  // Framing subject: with reference images attached, bind to the anchor image
  // ("the person from reference image A") so the provider renders THAT person
  // rather than a fresh invention of the name/description; without refs the
  // name (or "the character") is all we have. The name still appears in the
  // base sentence below either way.
  const subject = hasReferences
    ? "the person from reference image A"
    : namePart
      ? namePart.trim()
      : "the character"

  // Clothing floor — an unspecified outfit otherwise renders underwear/nude on
  // full-body framings. With reference images the directive asks for the SAME
  // outfit as the refs (outfit continuity across the identity sheet); without
  // them it's the plain everyday-attire default. A described outfit
  // (outfitPart / wardrobe hints) precedes either clause and wins.
  // W1-a: for a minor, NEITHER self-disabling floor is acceptable — both yield
  // to preceding outfit text (and CLOTHED_MATCH_REFERENCES additionally defers
  // to whatever the reference images show). The modest clause has no such
  // escape, so it takes precedence over the reference-continuity clause.
  const clothing = subjectMinor
    ? MODEST_ATTIRE_CLAUSE
    : hasReferences
      ? CLOTHED_MATCH_REFERENCES
      : CLOTHED_DEFAULT
  const base = `Single ${genderDesc} character${namePart}${descPart}${outfitPart}. ${styleDesc} art style, 4k, highly detailed, ${clothing}, white/plain background, no text, no labels, no watermarks.`

  if (assetType === "custom") {
    return `${userPrompt ?? variant}. ${base}`
  }

  if (assetType === "expressions") {
    const expressionMap: Record<string, string> = {
      neutral: "neutral calm expression, looking at camera",
      smile: "gentle warm smile, looking at camera",
      angry: "angry scowl, furrowed brows, looking at camera",
      surprised: "wide eyes, mouth slightly open, surprised expression",
      sad: "sad downcast expression, slightly lowered gaze",
      talking: "mouth open mid-speech, expressive face",
      laughing: "laughing openly, head tilted back, joyful",
      disgusted: "disgusted expression, nose wrinkled, lip curled",
      fearful: "fearful expression, wide eyes, tense",
      smirk: "subtle smirk, one corner of mouth raised, confident",
      crying: "crying, tears, distressed expression",
    }
    const expr = expressionMap[variant] ?? `${variant} expression`
    return `Portrait headshot of ${subject}, ${expr}. ${base}`
  }

  if (assetType === "poses") {
    const poseMap: Record<string, string> = {
      // Deliberately neutral (product decision): "Standing" is a specific
      // catalog pose the user picked — the free-pose treatment applies ONLY
      // to the full-body hero (bodyAngles), not here.
      standing: "standing relaxed pose, arms at sides",
      walking: "walking mid-stride, natural gait",
      sitting: "sitting on a chair, relaxed posture",
      running: "running action pose, dynamic movement",
      crouching: "crouching low, knees bent, ready",
      pointing: "pointing forward with one arm extended",
      // "fighting" strongly invites an opponent (or a second copy of the
      // subject) into frame — the base's "Single character" isn't enough, so
      // the solo framing is pinned here explicitly.
      "fighting stance": "alone in a fighting stance, fists raised in a guard, weight balanced, exactly one person in the frame, no opponent, no second copy of the character",
      jumping: "mid-jump, both feet off the ground, dynamic",
      turning: "turning to look over the shoulder, body in three-quarter view",
    }
    const pose = poseMap[variant] ?? `${variant} pose`
    return `Full body view of ${subject}, ${pose}. FULL BODY visible including feet. ${base}`
  }

  if (assetType === "angles" || assetType === "headAngles") {
    // The legacy `angles` column now stores head-and-shoulders portraits.
    // `headAngles` is the explicit alias; both produce head-portrait framing.
    const angleMap: Record<string, string> = {
      front: "front view, facing camera directly",
      "3/4 left": "three-quarter view, head angled 45 degrees toward the left of the frame, face partially visible",
      // Never say "silhouette" in the profiles — image models read it as a
      // backlit cutout (cf. the lighting catalog's silhouette-backlight =
      // dark subject); right profiles consistently rendered lit from behind.
      "left profile": "left profile view, head turned to the left, the full side of the face visible, face clearly and evenly lit",
      "right profile": "right profile view, head turned to the right, the full side of the face visible, face clearly and evenly lit",
      "3/4 right": "three-quarter view, head angled 45 degrees toward the right of the frame, face partially visible",
      back: "back of head view, facing away from camera",
      above: "high-angle view, camera looking down at the head from above",
      below: "low-angle view, camera looking up at the head from below",
    }
    const angle = angleMap[variant] ?? `${variant} view`
    return `Head-and-shoulders portrait of ${subject}, ${angle}, same neutral expression. ${base}`
  }

  if (assetType === "bodyAngles") {
    const angleMap: Record<string, string> = {
      front: "front view, facing camera directly",
      "3/4 left": "three-quarter view, body angled 45 degrees toward the left of the frame",
      "left profile": "left profile view, body turned to the left",
      "right profile": "right profile view, body turned to the right",
      "3/4 right": "three-quarter view, body angled 45 degrees toward the right of the frame",
      back: "back view, body facing away from camera",
      above: "high-angle view, camera looking down at the body from above",
      below: "low-angle view, camera looking up at the body from below",
    }
    const angle = angleMap[variant] ?? `${variant} view`
    // The pose is deliberately the MODEL's choice — the examples communicate
    // breadth, not a fixed menu. A prescribed stance ("arms relaxed at sides")
    // was the original stiff-mannequin bug, and purely abstract "natural"
    // wording barely moved the needle.
    return `Full body view of ${subject}, ${angle}, standing in a natural pose freely chosen to suit the character's personality, look and outfit — crossed arms, hands on hips, a hand in a pocket, a thoughtful pose, one hand raised, or any other natural relaxed stance. FULL BODY visible including feet, plain background. ${base}`
  }

  // lighting
  const lightMap: Record<string, string> = {
    daylight: "bright daylight, natural outdoor lighting, warm sunlight",
    night: "blue night lighting, moonlit atmosphere, cool tones",
    dramatic: "dramatic side lighting, cinematic single light source, high contrast",
  }
  const light = lightMap[variant] ?? `${variant} lighting`
  return `Full body view of ${subject}, same neutral standing pose. ${light}. FULL BODY visible. ${base}`
  }
}

export async function generateCharacterAssetRoutes(app: FastifyInstance) {
  // Quality/resolution-aware identifier via the shared resolver — the SAME
  // function the handler's DEBIT uses, so CHECK===DEBIT can't drift.
  app.post("/v1/generate-character-asset", { config: { slowRoute: true },
    preHandler: [
      creditGuard((req) => resolveEntityImageCreditIdentifier(req.body), { runModel: providerRunModel(IMAGE_MODEL_ROLE_DEFAULTS.character) }),
      // The lane last, and only for a request that will make the LLM call.
      laneGuard("llm", {
        // The studio path drafts a missing description with an LLM before it reserves.
        when: (req) => { const b = rawBodyOf(req); return b.attachToCharacterId != null && !isFilledText(b.description) },
        provider: () => llmProviderOf(ASSET_DESCRIPTION_MODEL),
      }),
    ],
  }, async (req, reply) => {
    // ─────────────────────────────────────────────────────────────────────
    // 1. Authentication
    // ─────────────────────────────────────────────────────────────────────
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "userId is required" },
      })
    }

    // ─────────────────────────────────────────────────────────────────────
    // 2. Zod validation
    // ─────────────────────────────────────────────────────────────────────
    const parsed = generateCharacterAssetBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { assetType, variant, name, gender, style, baseOutfit } = parsed.data

    if (assetType !== "custom") {
      const validVariants = VARIANTS[assetType]
      if (validVariants && !validVariants.includes(variant)) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: `Invalid variant "${variant}" for asset type "${assetType}". Valid: ${validVariants.join(", ")}`,
          },
        })
      }
    }

    // ─────────────────────────────────────────────────────────────────────
    // 3. Portrait-required gate (studio path only).
    //    When attachToCharacterId is set we MUST have an anchor portrait
    //    on the character row — every subsequent asset is generated as an
    //    image-to-image off that anchor, so a missing portrait would silently
    //    drop identity. Rejecting here costs nothing: no LLM tokens, no
    //    credits reserved, no DB writes.
    // ─────────────────────────────────────────────────────────────────────
    let canonicalDescription: string | null = null
    let portraitImageUrl: string | null = null
    let characterPerson: Record<string, unknown> | null = null
    let characterWardrobe: Record<string, unknown> | null = null
    let characterIdentityLock: IdentityLockMode | undefined = undefined
    let characterReferencePhotos: ReferencePhoto[] | null = null
    let characterPriorAssets: PriorAssetColumn[] = []
    if (parsed.data.attachToCharacterId) {
      const { data: char, error: charErr } = await supabase
        .from("characters")
        // Static literal — Supabase infers the row type from the string literal,
        // so a `${...}` interpolation would erase the types. The identity columns
        // here MUST mirror IDENTITY_ASSET_COLUMNS in character-reference-set.ts;
        // a missing one just drops that column's prior assets from the reference
        // set (graceful degradation, not a failure).
        .select(
          "source_image_url, canonical_description, person, wardrobe, identity_lock, reference_photos, expressions, angles, body_angles, poses, lighting_variations, outfit_variations",
        )
        .eq("id", parsed.data.attachToCharacterId)
        .eq("user_id", userId)
        .is("deleted_at", null)
        .single()

      if (charErr || !char) {
        return reply.status(404).send({
          error: { code: "not_found", message: "Character not found" },
        })
      }
      if (!char.source_image_url) {
        return reply.status(400).send({
          error: { code: "portrait_required", message: "Generate a portrait first" },
        })
      }
      canonicalDescription = (char.canonical_description as string | null) ?? null
      portraitImageUrl = char.source_image_url as string
      characterPerson = (char.person as Record<string, unknown> | null) ?? null
      characterWardrobe = (char.wardrobe as Record<string, unknown> | null) ?? null
      characterIdentityLock = toIdentityLockMode((char as Record<string, unknown>).identity_lock)
      characterReferencePhotos =
        ((char as Record<string, unknown>).reference_photos as ReferencePhoto[] | null) ?? null
      characterPriorAssets = characterPriorAssetsFromRow(char as Record<string, unknown>)

      // ───────────────────────────────────────────────────────────────────
      // 4. Studio-gated LLM draft of `description` (when caller omitted it).
      //    Non-fatal on failure: log + proceed with description undefined.
      //    DO NOT 502 — a transient LLM hiccup must not block the user from
      //    generating an asset they already configured.
      // ───────────────────────────────────────────────────────────────────
      if (!parsed.data.description) {
        try {
          const llm = await llmComplete({
            modelId: ASSET_DESCRIPTION_MODEL,
            system: ASSET_DESCRIPTION_SYSTEM_PROMPT,
            messages: [
              {
                role: "user",
                content: buildAssetDescriptionUserMessage({
                  assetType,
                  variant,
                  userPrompt: parsed.data.userPrompt,
                  canonicalDescription,
                }),
              },
            ],
            ...ASSET_DESCRIPTION_LLM_OPTIONS,
          })
          const text = llm.text.trim()
          if (text.length > 0) parsed.data.description = text
        } catch (err) {
          req.log.warn(
            { err, characterId: parsed.data.attachToCharacterId, assetType, variant },
            "[generate-character-asset] LLM description draft failed",
          )
          // Leave parsed.data.description undefined and continue.
        }
      }
    }

    // Use the character's anchor portrait as the i2i source when the studio
    // path runs, UNLESS the caller passed an explicit sourceImageUrl (their
    // choice wins). Outside the studio path, behavior is unchanged.
    const resolvedSourceImageUrl = parsed.data.sourceImageUrl ?? portraitImageUrl ?? undefined

    // Assemble the multi-image identity reference set — portrait anchor + real
    // reference photos + realLifeRefs + recent attached assets, ranked and
    // angle-matched. The worker caps it to the provider's maxRefImages. Outside
    // the studio path (no character fetched) this is just [resolvedSourceImageUrl]
    // (or empty), so behavior there is unchanged.
    const assembledReferenceUrls = assembleCharacterReferenceSet({
      portraitUrl: resolvedSourceImageUrl ?? null,
      referencePhotos: characterReferencePhotos,
      realLifeRefs: parsed.data.realLifeRefs,
      priorAssets: characterPriorAssets,
      assetType,
      variant,
    })

    // Reserve credits for the ACTUAL number of reference images the worker will
    // send (the assembled set, capped to the provider's limit) — not just
    // body.sourceImageUrl. Per-ref-priced providers (Flux 2 family) bill per
    // reference image and commit non-metered, so this must reflect the multi-
    // image assembly or the job under-charges. Inert for non-ref-priced
    // providers (nano-banana etc. — the Studio default). See
    // resolveEntityImageCreditIdentifier for the CHECK/DEBIT safety argument.
    const effectiveRefCount = Math.min(
      assembledReferenceUrls.length,
      entityImageRefCap(parsed.data.provider),
    )
    const entityParams = resolveEntityImageParams(parsed.data, effectiveRefCount)
    const modelIdentifier = entityParams.identifier
    // Record and enqueue the levers this run was PRICED on. `aspectRatio` is
    // pinned to the caller's own value on purpose: the entity lane owns it
    // elsewhere (`resolveCharacterAspectRatio` here, `clampAspectRatioToModel`
    // in the worker), so the image normalizer never sees it and a write-back
    // must not be allowed to erase it.
    applySnappedLevers(
      parsed.data,
      { aspectRatio: parsed.data.aspectRatio, resolution: entityParams.resolution, quality: entityParams.quality },
      generateCharacterAssetBody,
    )

    // W1-a minor-age floor — TWO signals, decided ONCE, before assembly.
    // `isMinorAge` reads the row's picker value; `containsMinorAgeHint` reads
    // the text, because the picker value is absent on the incident path (a thin
    // client never persists it). The text set is every field `buildVariantPrompt`
    // consumes, PLUS `canonicalDescription`: it is the row's own description of
    // this subject and the source the LLM drafts `description` from, so on a
    // `person: null` row it is often the only age-bearing text there is. It can
    // only ever flip a subject the row itself describes as a minor — an adult
    // row's "in their 30s" cannot fire.
    const subjectMinor =
      isMinorAge(characterPerson as { age?: string; customAge?: number; type?: string } | null) ||
      containsMinorAgeHint(
        [
          variant,
          name,
          parsed.data.description,
          gender,
          style,
          baseOutfit,
          parsed.data.userPrompt,
          canonicalDescription,
        ]
          .filter((t): t is string => typeof t === "string" && t.length > 0)
          .join(". "),
      )

    const prompt = buildVariantPrompt(
      assetType,
      variant,
      name,
      parsed.data.description,
      gender,
      style,
      baseOutfit,
      parsed.data.userPrompt,
      characterPerson ?? undefined,
      characterWardrobe ?? undefined,
      assembledReferenceUrls.length > 0,
      characterIdentityLock,
      subjectMinor,
    )

    // ─────────────────────────────────────────────────────────────────────
    // 5. DB insert. `force_private: true` is unconditional — generated
    //    character assets must never leak to the public gallery, regardless
    //    of what the caller sends in `forcePrivate`.
    // ─────────────────────────────────────────────────────────────────────
    const mcpClient = extractMcpClient(req.body)
    const { data: job, error } = await insertJob(req, {
        workflow_id: extractWorkflowId(req.body),
        node_id: extractNodeId(req.body),
        force_private: true,
        user_id: userId,
        status: "pending",
        // `subjectMinor` is persisted, not just enqueued — a floored job has to
        // be auditable after the fact from the jobs row alone.
        input_data: { ...withResolvedModel(buildJobInputData(parsed.data, "generate-character-asset"), "generate-character-asset"), prompt, subjectMinor },
        ...(mcpClient ? { mcp_client: mcpClient } : {}),
      })

    if (error || !job) {
      return sendInternalError(reply, req, error, "Failed to create job")
    }

    // ─────────────────────────────────────────────────────────────────────
    // 6. Reserve credits
    // ─────────────────────────────────────────────────────────────────────
    const reservation = await reserveCreditsForJob(req, reply, job.id, modelIdentifier)
    if (reply.sent) return
    const usageLogId = reservation?.usageLogId

    // ─────────────────────────────────────────────────────────────────────
    // 7. Enqueue worker job. `description` + `realLifeRefs` are passed
    //    through so the worker's `attachAssetToCharacter` helper (Task 2)
    //    can persist them on the character row alongside the generated URL.
    // ─────────────────────────────────────────────────────────────────────
    // Resolve aspect ratio with per-asset-type defaults. Expressions are 1:1
    // (square), poses/bodyAngles/motions are 9:16 (full-body vertical),
    // headAngles/angles/lighting are 3:4 (vertical headshot). Caller's
    // explicit value wins; node toggle is the middle layer.
    const aspectRatio = resolveCharacterAspectRatio({
      explicit: parsed.data.aspectRatio,
      nodeOverride: parsed.data.characterNodeAspectRatio,
      assetType: pickAspectAssetType(assetType),
    })

    await enqueueRouteJob(req, reply, job.id, () => videoQueue.add("generate-character-asset", {
      jobId: job.id,
      prompt,
      sourceImageUrl: resolvedSourceImageUrl,
      assembledReferenceUrls,
      assetType,
      variant,
      provider: parsed.data.provider,
      attachToCharacterId: parsed.data.attachToCharacterId,
      attachToColumn: parsed.data.attachToColumn,
      attachName: parsed.data.attachName,
      description: parsed.data.description,
      realLifeRefs: parsed.data.realLifeRefs,
      aspectRatio,
      resolution: parsed.data.resolution,
      quality: parsed.data.quality,
      // W1-a: arms the minor-age-floor policy at the entity image chokepoint.
      subjectMinor,
      usageLogId,
    }))
    if (reply.sent) return

    return { jobId: job.id }
  })
}
