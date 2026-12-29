import type { VideoRemakeSizesHere } from "../video-remake-sizes.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { mcpImageResolutionSent } from "./_image-resolution-sent.js"
import { z } from "zod"
import type { FastifyInstance } from "fastify"
import type { McpSession } from "../session.js"
import { mcpInject } from "../internal-request.js"
import { buildCompositePrompt } from "../prompt-builder-bridge.js"
import { resolveAssetId } from "../asset-resolver.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { connectedReferenceSchema, describedReferenceSchema, DESCRIBED_REFERENCE_LIMIT } from "../../connected-reference-schema.js"
import {
  errorResult,
  dispatchJob,
  coerceStringArray,
  MCP_IMAGE_LIST_CEILING,
  refuseListsOver,
  resolveRefArray,
  StructuredFields,
  JOB_OUTPUT_SCHEMA,
  uiMeta,
} from "./_verb-helpers.js"
import { llmMcpFields, llmPayloadFields } from "./_llm-fields.js"
import { meteredLlmPriceSentence } from "./_credit-hint.js"
import {
  dispatchImageGeneration,
  fanOutLevers,
  imageBatchArgs,
  imageBatchCount,
  imageBatchModels,
  IMAGE_BATCH_MAX_MODELS,
  imageCountRefusal,
  presetFanOutPayload,
  tooManyImageModelsResult,
  unknownImageModelsResult,
} from "./_image-batch.js"
import { imageFormatArgs, imageFormatBody } from "./_image-format-args.js"
import { WIDGET_URI } from "../widgets/registrar.js"
import { KLING_IMAGE_4_SET_MAX, defaultImageModel, isAutoAspectToken, modelIdsByKindMode } from "@nodaro/shared/model-catalog"
import { I2I_MASK_SUPPORT, IMAGE_BACKGROUND_VALUES, IMAGE_K_RESOLUTION_VALUES, IMAGE_QUALITY_VALUES, MODIFY_IMAGE_PROVIDERS, TASK_CHAINED_EDIT_PROVIDERS, refusesImagesOverLimitOn, requestImageLimit } from "@nodaro/shared/models"
import { UPSCALE_FACTORS } from "@nodaro/shared/credits"
import { SCRIPT_SCENE_COUNT_RANGE, SCRIPT_SCENE_COUNT_DEFAULT, SCRIPT_TARGET_DURATION_RANGE, SCRIPT_TARGET_DURATION_DEFAULT, SCRIPT_TONE_MAX_LENGTH, SCRIPT_STYLE_GUIDE_MAX_LENGTH } from "@nodaro/shared/nodes"
import { getUserMcpPreferences } from "../user-preferences.js"
import { imageToImageLevers, normalizeImageInput, requestedAspectRatio, savedGenerationModel } from "../normalize.js"
import { imageToImageAspectRatio } from "../../image-auto-aspect.js"
import { checkImageLists, presetImageBody, REFERENCE_VIDEO_URL_DESCRIPTION, referencesPassedWhole, referenceVideoBody } from "./_image-preset-call.js"
import { registerSplitIntoLayersVerb } from "./verbs-split-into-layers.js"
import { registerSegmentObjectsVerb } from "./verbs-segment-objects.js"
import { registerGenerateTextVerb } from "./verbs-generate-text.js"
import { OVERLAY_MAX_LAYERS } from "../../../providers/image/overlay-contract.js"
import type { SuggestedPlacement } from "../../../routes/image-overlay-placement.js"
import { editProviderNeedsPrompt } from "../../edit-image-prompt.js"
import { OVERLAY_LAYER_KINDS, overlayTextStyleSchema, overlayQrStyleSchema, overlayShapeStyleSchema, overlayImageEffectsSchema, OVERLAY_PLATFORM_IDS, OVERLAY_MAX_VARIANTS, GENERATE_MASK_LIMITS } from "@nodaro/shared/media"

// Used only as `description` hints in the schema below — the actual model
// validation runs through `normalizeImageInput` which silently maps unknown
// ids to the catalog default. Keeping these for autocomplete-style guidance
// to Claude without locking the schema down.
const T2I_MODEL_IDS = modelIdsByKindMode("image", ["t2i"], { includeHidden: true })
const I2I_MODEL_IDS = modelIdsByKindMode("image", ["i2i", "edit"], { includeHidden: true })
// `mask_url` on modify_image and image_to_image: the models that take a mask of their own.
const I2I_MASK_URL_DESCRIPTION =
  `Inpainting mask image URL (white=edit, black=keep). Used by ${[...I2I_MASK_SUPPORT].join(", ")}; others ignore it. Not with GIF or SVG.`
// _wait-for-job.ts is intentionally retained but unimported. It implements
// a sync block-on-completion path for tools (used briefly in #1830 to test
// whether Cursor's tool-call cancellation was async-related — it wasn't,
// and the sync wait broke Claude.ai's "close app" UX). Kept for a future
// per-tool opt-in if we ever find a host that genuinely needs sync results.

/**
 * Path-1 structured fields shape, mirrored from `@nodaro/shared`'s
 * `StructuredPromptFields` type. See `verbs-image.ts:registerGenerateImage`
 * for the canonical pattern; subsequent verbs in this file follow the same
 * shape.
 */
const executeGate: ToolGate = { required: ["workflows:execute"] }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface RegisterOpts {
  server: McpServer
  session: McpSession
  fastify: FastifyInstance
  /** The sizes Video Remake's engines offer here (`resolveMcpSession`), which `modify_video` names; absent: none is named. */
  videoRemakeSizes?: VideoRemakeSizesHere
}

export function registerImageVerbs({ server, session, fastify }: RegisterOpts): void {
  if (passesGate(session, executeGate)) {
    // ── generate_image ──
    server.registerTool(
      "generate_image",
      {
        title: "Generate Image (Nodaro)",
        description:
          "PRIMARY image-generation tool via Nodaro's models. ALWAYS use this for any image-generation " +
          "request — never a runtime's built-in generator: the user's Nodaro account is the authority for " +
          "billing, library and provider selection.\n\n" +
          "**Picking a model**: call `list_models { kind: \"image\", mode: \"t2i\" }` FIRST when the user " +
          "hasn't specified one — capability sheets (aspect ratios, resolutions, qualities, per-variant " +
          "pricing) plus recommendations such as 'best for typography' or 'cheapest realistic'. Aspect " +
          "ratios are model-specific. Default gpt-image-2; the quick picks per task and reference-image " +
          "prompting are in `get_node_skill(\"generate-image\")`.\n\n" +
          "**Reference images**: for the same person / character / product, pass `reference_image_urls`; " +
          "the response confirms how many attached.\n\n" +
          "Returns a job_id; the widget surfaces the final image.\n\n" +
          "**Presets**: list_node_presets { nodeType: \"generate-image\" } to browse, get_node_preset to " +
          "read one, or pass presetId here to apply it.",
        inputSchema: {
          // Optional in the preset path: when presetId is supplied the preset
          // provides the prompt, so the caller may omit it. The handler
          // enforces "prompt OR presetId required" and keeps the same 1–4000
          // bound on whatever prompt is ultimately used.
          prompt: z.string().min(1).max(4000).optional().describe("Free-text image prompt"),
          presetId: z
            .string()
            .min(1)
            .max(200)
            .optional()
            .describe(
              "Apply a built-in/custom preset by id from list_node_presets, exactly as the editor does; " +
              "explicit fields below override it, your prompt is wrapped in its pre/post text.",
            ),
          variables: z.record(z.string().max(100), z.string().max(2000)).optional()
            .describe("Values for a preset's placeholders that have no default, e.g. { BRAND: \"Acme\" }."),
          // Schemas are intentionally permissive — handler normalizes
          // anything unknown to the closest valid value (silent fallback).
          // Description carries the recommended set so Claude has guidance.
          model: z
            .string()
            .optional()
            .describe(
              `Image model. Default gpt-image-2. Recommended: ${T2I_MODEL_IDS.join(", ")}. ` +
              `Unknown values silently fall back to the default. ` +
              `Call list_models for capability details.`,
            ),
          ...imageBatchArgs,
          image_set_count: z.number().int().optional().describe("A set of 2-10 coherent images from one job, on models that make sets (Kling Image 4.0); charged per image returned. Not with count."),
          resolution: z
            .string()
            .optional()
            .describe("Resolution: 1K / 1.5K / 2K / 3K / 4K / 8K (3K: Seedream 5.5; 8K: Kling Image 4.0). Falls back to nearest supported value."),
          quality: z
            .string()
            .optional()
            .describe("Quality by model (list_models). Auto bills real cost, up to Max."),
          background: z
            .enum(IMAGE_BACKGROUND_VALUES)
            .optional()
            .describe("Models that list it. Transparent: 1K on GPT Image."),
          ...imageFormatArgs,
          aspect_ratio: z
            .string()
            .optional()
            .describe(
              "Aspect ratio (e.g. 16:9, 9:16, 1:1, 4:3, 3:4, 21:9). Default 16:9. " +
              "'auto' keeps the shape of base_image_url, else of the first reference image, on every model. " +
              "Variations like 16x9 / 16-9 are accepted; unsupported values fall back.",
            ),
          negative_prompt: z.string().max(2000).optional(),
          reference_image_urls: z
            .union([z.array(z.string()), z.string()])
            .optional()
            .describe(
              "Reference images (URLs or Nodaro asset ids; up to 14, 16 on GPT Image 2.6 or MiniMax H3, 10 on Seedream 5.5 or FLUX 3 Klein, 5 on Ideogram 4.6 Dev, " +
              "with base_image_url) for identity / style / composition — use when the output must match a " +
              "person, character or product. An array; a lone URL or JSON array is coerced.",
            ),
          base_image_url: z.string().url().optional().describe("Image to edit; the masked region is regenerated and composited back over it. Enables inpaint."),
          mask_url: z.string().url().optional().describe("Inpainting mask image URL (white=edit, black=keep). Requires base_image_url."),
          reference_video_url: z.string().url().optional().describe(REFERENCE_VIDEO_URL_DESCRIPTION),
          strength: z.number().min(0).max(1).optional().describe("How much the prompt overrides the base image (0=subtle, 1=full repaint). Provider-dependent."),
          guidance_scale: z.number().min(0).max(20).optional().describe("Guidance scale (provider-dependent)."),
          structured: StructuredFields.optional().describe(
            "Path-1 structured fields composed into the final prompt.",
          ),
          // No bound here, as `reference_image_urls` has none: the route bounds
          // both lists by the models the call runs on, and the handler holds
          // all three to them first (`checkImageLists`).
          connected_references: z.array(connectedReferenceSchema).optional()
            .describe(
              "Advanced structured references — the editor's wired-reference shape (each needs at least " +
              "{id, defaultName, source, url}, url a public https URL). Assembled server-side into per-ref " +
              "@image_N directives + {image:N} token resolution (labeled/ordered refs, unlike flat " +
              "reference_image_urls).",
            ),
          described_references: z.array(describedReferenceSchema).max(DESCRIBED_REFERENCE_LIMIT).optional()
            .describe(
              "References you can NAME and DESCRIBE but have no image for — an un-bound cast role, " +
              "a character that exists only in the script. No url, so nothing is attached and no " +
              "@image_N seat is used: each becomes a `<Name> — <description>.` line, so a name in " +
              "your prompt reaches the model as a real, described subject.",
            ),
          reference_order: z.array(z.string()).optional()
            .describe("Advanced: reorder connected_references by their stable ids; renumbers the @image_N bindings."),
          // Plain strings on the wire (a uuid schema carries a long pattern into
          // tools/list); the handler checks the shape before calling the route.
          palette_id: z.string().max(36).optional().describe("Palette id (list_palettes): its colours steer the image."),
          moodboard_id: z.string().max(36).optional()
            .describe("Moodboard id (list_moodboards): description joins the prompt, images go as style references."),
          // The route's own door (`subject-schema.ts`) bounds and normalizes it;
          // the tool stays a plain pass-through so the wire schema stays small.
          subject: z.record(z.string(), z.union([z.string(), z.array(z.string()), z.number()])).optional()
            .describe("Who is in the shot as catalog ids, { field: id | [ids] }: person / styling fields, heldProp, material, animal (get_picker_catalog)."),
        },
                outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
          // Saved-pref snapshot the widget reads to render the favorite-
          // settings star next to the metadata badges. Strict clients
          // (Cursor) cache outputSchema via tools/list — re-fetch the tool
          // list (refresh Cursor / reconnect) after this field is added or
          // the cached schema rejects the new property as "additional".
          userDefaults: z
            .object({
              model: z.string().optional(),
              aspectRatio: z.string().optional(),
              resolution: z.string().optional(),
              quality: z.string().optional(),
            })
            .optional(),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: true,
        },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-image",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-image",
          visibility: ["model", "app"],
        },
      },
      },
      async (args) => {
        // ── Preset application ──────────────────────────────────────────────
        // A preset is applied the way the editor applies it — the same function
        // POST /v1/generate-image { presetId } runs — with this call's explicit
        // fields as edits on the applied node (`_image-preset-call.ts`, which
        // also says why saved image defaults do not fill a preset's unset levers).
        // `model` and `models` both name what runs: a call naming both is a
        // contradiction, not a bad value, so it is refused rather than guessed.
        if (args.model !== undefined && args.models !== undefined) {
          return {
            content: [{ type: "text" as const, text: "Pass model or models, not both: models runs the same request on each model." }],
            isError: true as const,
          }
        }
        // `models` as image-model ids (_image-batch.ts); one left is a call on
        // that model. An id that is not an image model is refused by name.
        const requested = imageBatchModels(args.models)
        if (requested.unknown.length > 0) return unknownImageModelsResult(requested.unknown)
        if (requested.models.length > IMAGE_BATCH_MAX_MODELS) return tooManyImageModelsResult(requested.models.length)
        const countRefused = imageCountRefusal(args.count)
        if (countRefused) return countRefused
        const fanModels = requested.models
        const fanOut = fanModels.length >= 2
        const count = imageBatchCount(args.count)

        if (args.presetId) {
          // A preset call folds its direction without reading the caller's rows:
          // refuse a palette / moodboard rather than drop it in silence.
          if (args.palette_id !== undefined || args.moodboard_id !== undefined) {
            return {
              content: [{ type: "text" as const, text: "palette_id and moodboard_id cannot be combined with presetId yet. Call without presetId." }],
              isError: true as const,
            }
          }
          // Several models: the route applies the preset once per model (its
          // preset hook — the one application path), each then snapped as a call
          // naming it; the answer groups the jobs by model.
          if (fanOut) {
            return dispatchImageGeneration(fastify, session, {
              payload: await presetFanOutPayload(args as Record<string, unknown>, session, fanModels, count),
              batch: true,
              label: "image generation",
              widgetData: { prompt: (args.prompt as string | undefined) ?? "", model: fanModels[0] },
            })
          }
          const got = await presetImageBody(fanModels.length === 1 ? { ...args, model: fanModels[0] } : args as Record<string, unknown>, session)
          if ("error" in got) return got.error
          const { body, refCount } = got
          return dispatchImageGeneration(fastify, session, {
            payload: count ? { ...body, count } : body,
            batch: count !== undefined,
            label: refCount
              ? `image generation (using ${refCount} reference image${refCount === 1 ? "" : "s"})`
              : "image generation",
            widgetData: {
              prompt: body.prompt as string,
              model: body.provider as string,
              aspectRatio: body.aspectRatio as string | undefined,
              resolution: body.resolution as string | undefined,
            },
          })
        }
        const effective: Record<string, unknown> = { ...args }

        // Prompt is required once a preset hasn't supplied one. (The schema
        // relaxes prompt to optional for the preset path; guard the no-preset
        // bare call so it still fails clearly instead of generating empty.)
        if (effective.prompt === undefined || effective.prompt === "") {
          return {
            content: [
              {
                type: "text" as const,
                text: "A prompt is required (or pass a presetId whose preset includes one).",
              },
            ],
            isError: true as const,
          }
        }

        if (fanModels.length === 1) effective.model = fanModels[0]

        // Silent normalization — never reject on bad params. Anything
        // Claude sends (typos, wrong-tier values, made-up model ids) gets
        // mapped to the closest valid alternative or the catalog default.
        // The user said: tool calls should never fail because of param
        // values; they should always run with sensible substitutes.
        let userImg: Record<string, string | undefined> = {}
        try {
          const userPrefs = await getUserMcpPreferences(session.userId)
          userImg = (userPrefs.image as Record<string, string | undefined>) ?? {}
        } catch {
          // Pref read failed (DB blip, missing column) → proceed with no saved prefs.
        }
        // The ratio asked for: the call's, else the saved default.
        const requestedRatio = requestedAspectRatio(effective.aspect_ratio as string | undefined, userImg.aspectRatio)
        const normalized = normalizeImageInput(
          {
            model: effective.model as string | undefined,
            aspect_ratio: effective.aspect_ratio as string | undefined,
            resolution: effective.resolution as string | undefined,
            quality: effective.quality as string | undefined,
          },
          {
            // The one saved image model only when /v1/generate-image runs it:
            // after a star on a modify_image result it is an edit id.
            model: savedGenerationModel(userImg.model),
            aspectRatio: userImg.aspectRatio,
            resolution: userImg.resolution,
            quality: userImg.quality,
          },
          defaultImageModel("general", requestedRatio),
        )
        const { model } = normalized
        const runModels = fanOut ? fanModels : [model]
        // Every image list, held to the models the call runs on, before any
        // lookup (`checkImageLists`).
        checkImageLists(effective, runModels)
        // A fan-out's levers are only spelled here, against every model's
        // lists: the route fits them to each model and reports what it changed.
        const levers = fanOut
          ? fanOutLevers(
              fanModels,
              {
                aspect_ratio: effective.aspect_ratio as string | undefined,
                resolution: effective.resolution as string | undefined,
                quality: effective.quality as string | undefined,
              },
              userImg,
            )
          : normalized
        const { resolution, quality } = levers

        const compositePrompt = buildCompositePrompt(
          effective.prompt as string,
          effective.structured as Parameters<typeof buildCompositePrompt>[1],
        )
        // Tolerant: array | JSON-string | lone URL; asset ids resolved to URLs.
        // The route's referenceImageUrls schema is URL-only (and capped per model).
        // A model that refuses a request over its limit
        // (`refusesImagesOverLimitOn`: every model with a request image limit
        // of its own — Seedream 5.5, GPT Image 2.6 Flare and Sunburst, MiniMax
        // H3 Image, FLUX 3 Klein, Ideogram 4.6 Dev) gets every reference, so the route's refusal
        // says how many to remove instead of the extra ones being left out here
        // (up to `MCP_IMAGE_LIST_CEILING`, which `checkImageLists` held it to).
        const refUrls = await resolveRefArray(
          effective.reference_image_urls,
          session.userId,
          "image",
          referencesPassedWhole(runModels)
            ? MCP_IMAGE_LIST_CEILING
            : requestImageLimit(fanOut ? undefined : ((effective.model as string | undefined) ?? model)),
        )
        // "auto" keeps the shape of the photo the call sends (the base image,
        // else the first reference): /v1/generate-image resolves it against
        // that photo — natively, or to the model's nearest listed ratio — so a
        // call carrying one hands "auto" on, as `modify_image` does, whether
        // the call names it or the person saved it. With no photo, "auto" is
        // snapped here exactly as before.
        const sendsPhoto =
          Boolean(effective.base_image_url) || refUrls.length > 0 || (args.connected_references?.length ?? 0) > 0
        const aspectRatio = isAutoAspectToken(requestedRatio) && sendsPhoto ? "auto" : levers.aspectRatio
        // The user's own palette / moodboard, as the route's direction ids
        // (`palette:<id>` / `moodboard:<id>`); the route resolves them.
        for (const [arg, id] of [["palette_id", args.palette_id], ["moodboard_id", args.moodboard_id]] as const) {
          if (id !== undefined && !UUID_RE.test(id)) {
            return { content: [{ type: "text" as const, text: `${arg} must be an id from list_${arg === "palette_id" ? "palettes" : "moodboards"}.` }], isError: true as const }
          }
        }
        const direction = {
          ...(args.palette_id ? { colorLook: `palette:${args.palette_id}` } : {}),
          ...(args.moodboard_id ? { style: `moodboard:${args.moodboard_id}` } : {}),
        }
        const payload = {
          prompt: compositePrompt,
          ...(fanOut ? { models: fanModels } : { provider: model }),
          ...(count ? { count } : {}),
          // A set: the route keeps it only on a model that makes sets, in its range.
          ...(typeof args.image_set_count === "number" && args.image_set_count > 1
            ? { imageSetCount: Math.min(Math.trunc(args.image_set_count), KLING_IMAGE_4_SET_MAX) }
            : {}),
          aspectRatio,
          // 8K asked of a model without it goes as asked: the route moves it to
          // the model's largest, as the snap above would, and says so.
          resolution: fanOut ? resolution : mcpImageResolutionSent(effective.resolution, model, resolution),
          quality,
          ...(effective.background ? { background: effective.background } : {}),
          ...imageFormatBody(effective),
          negativePrompt: effective.negative_prompt as string | undefined,
          ...(refUrls.length ? { referenceImageUrls: refUrls } : {}),
          ...(args.connected_references ? { connectedReferences: args.connected_references } : {}),
          ...(args.described_references ? { describedReferences: args.described_references } : {}),
          ...(args.reference_order ? { referenceOrder: args.reference_order } : {}),
          ...(Object.keys(direction).length > 0 ? { direction } : {}),
          ...(args.subject !== undefined ? { subject: args.subject } : {}),
          ...(effective.base_image_url ? { baseImageUrl: effective.base_image_url } : {}),
          ...(effective.mask_url ? { maskUrl: effective.mask_url } : {}),
          // `args.reference_video_url`, sent as `referenceVideoUrls` (one link).
          ...referenceVideoBody(effective),
          ...(effective.strength !== undefined ? { strength: effective.strength } : {}),
          ...(effective.guidance_scale !== undefined ? { guidanceScale: effective.guidance_scale } : {}),
          mcp_client: session.clientName,
          userId: session.userId,
        }
        const widgetData = {
          prompt: compositePrompt,
          model: fanOut ? fanModels[0] : model,
          aspectRatio,
          resolution,
          userDefaults: {
            model: userImg.model,
            aspectRatio: userImg.aspectRatio,
            resolution: userImg.resolution,
            quality: userImg.quality,
          },
        }

        return dispatchImageGeneration(fastify, session, {
          payload,
          // Several images: the route answers every job, grouped by model.
          batch: fanOut || count !== undefined,
          // Ref count in the label = visible confirmation in the response
          // text, so a silently-dropped reference can't masquerade as success.
          label: refUrls.length
            ? `image generation (using ${refUrls.length} reference image${refUrls.length === 1 ? "" : "s"})`
            : "image generation",
          widgetData,
        })
      },
    )

    // ── modify_image (image-to-image) ──
    server.registerTool(
      "modify_image",
      {
        title: "Modify Image",
        description:
          "PRIMARY tool for image-to-image / edit / transform / restyle / outpaint / inpaint work. Use it " +
          "directly; do NOT search the apps marketplace for image editing.\n\n" +
          "**Picking a model**: `list_models { kind: \"image\", mode: \"i2i\" }` or `mode: \"edit\"` for the " +
          "capability sheets. Default gpt-image-2-6-flare-i2i; gpt-image-2-i2i for face/character identity across " +
          "multi-turn edits and for typography; gpt-image-2 for text-heavy, prompt-adherence-critical edits; " +
          "recraft-remove-bg for background removal (no prompt). The full model guidance is " +
          "`get_node_skill(\"modify-image\")`.\n\n" +
          "Provide ONE of `image_url` (a publicly fetchable HTTPS URL) or `image_asset_id` (a Nodaro job id " +
          "whose output is an image). An image the user attached in chat has no URL yet — the three upload " +
          "paths (widget, upload page, presigned PUT) are in the same skill. Returns a job_id.",
        inputSchema: {
          prompt: z.string().min(1).max(8000),
          image_url: z.string().url().optional(),
          image_asset_id: z.string().optional(),
          model: z
            .string()
            .optional()
            .describe(
              `I2I / edit model. Default gpt-image-2-6-flare-i2i. Recommended: ${I2I_MODEL_IDS.join(", ")}. ` +
              `For identity-preserving edits use gpt-image-2-i2i. Unknown values fall back. ` +
              `Call list_models for capability details.`,
            ),
          resolution: z.string().optional().describe("Resolution: falls back to nearest supported."),
          quality: z.string().optional().describe("Quality by model (list_models). Auto bills real cost, up to Max."),
          background: z.enum(IMAGE_BACKGROUND_VALUES).optional().describe("Models that list it. Transparent: 1K on GPT Image."),
          ...imageFormatArgs,
          aspect_ratio: z.string().optional().describe("Aspect ratio. 'auto' keeps the photo's shape on every model. Variations and unsupported values fall back."),
          negative_prompt: z.string().max(2000).optional(),
          mask_url: z.string().url().optional().describe(I2I_MASK_URL_DESCRIPTION),
          reference_video_url: z.string().url().optional().describe(REFERENCE_VIDEO_URL_DESCRIPTION),
          structured: StructuredFields.optional(),
        },
                outputSchema: {
          jobId: z.string(),
          prompt: z.string().optional(),
          model: z.string().optional(),
          aspectRatio: z.string().optional(),
          resolution: z.string().optional(),
          duration: z.number().optional(),
          outputUrl: z.string().optional(),
          // Saved-pref snapshot the widget reads to render the favorite-
          // settings star next to the metadata badges. Strict clients
          // (Cursor) cache outputSchema via tools/list — re-fetch the tool
          // list (refresh Cursor / reconnect) after this field is added or
          // the cached schema rejects the new property as "additional".
          userDefaults: z
            .object({
              model: z.string().optional(),
              aspectRatio: z.string().optional(),
              resolution: z.string().optional(),
              quality: z.string().optional(),
            })
            .optional(),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: true,
        },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-image",
        ui: {
          resourceUri: "ui://nodaro/widget/v6/job-image",
          visibility: ["model", "app"],
        },
      },
      },
      async (args) => {
        let userImg: Record<string, string | undefined> = {}
        try {
          const userPrefs = await getUserMcpPreferences(session.userId)
          userImg = (userPrefs.image as Record<string, string | undefined>) ?? {}
        } catch {
          /* swallow */
        }
        // The ratio asked for: the call's, else the saved default.
        const requestedRatio = requestedAspectRatio(args.aspect_ratio, userImg.aspectRatio)
        const normalized = normalizeImageInput(
          {
            model: args.model,
            aspect_ratio: args.aspect_ratio,
            resolution: args.resolution,
            quality: args.quality,
          },
          {
            model: userImg.model,
            aspectRatio: userImg.aspectRatio,
            resolution: userImg.resolution,
            quality: userImg.quality,
          },
          defaultImageModel("edit", requestedRatio),
        )
        const { model, resolution, quality } = normalized

        // The /v1/image-to-image route validates against MODIFY_IMAGE_PROVIDERS.
        // normalizeImageInput keeps any valid catalog id verbatim — including
        // edit-only models (recraft-remove-bg, gpt-image-2) that this i2i route
        // can't run. Snap anything outside the accepted set to the default so an
        // advertised-but-unsupported model degrades to a working edit, not a 400.
        const provider = (MODIFY_IMAGE_PROVIDERS as readonly string[]).includes(model)
          ? model
          : defaultImageModel("edit", requestedRatio)

        // The ratio sent: the one the call names, else the person's saved one,
        // else the model's own rule for an unset ratio (GPT Image 2, 2.5 and
        // 2.6 edits run at "auto", as on the route), else the general fallback.
        // "auto" keeps the source photo's shape: /v1/image-to-image resolves it
        // against the image (natively, or to the model's nearest listed ratio),
        // so it is handed on instead of snapped to a fixed ratio here.
        const aspectRatio = isAutoAspectToken(requestedRatio)
          ? "auto"
          : requestedRatio === undefined
            ? imageToImageAspectRatio(provider, undefined) ?? normalized.aspectRatio
            : normalized.aspectRatio

        const imageUrl =
          args.image_url ??
          (args.image_asset_id
            ? await resolveAssetId({
                assetId: args.image_asset_id,
                userId: session.userId,
                expectedKind: "image",
              })
            : null)
        if (!imageUrl) {
          return {
            content: [
              {
                type: "text",
                text: "Either image_url or image_asset_id is required",
              },
            ],
            isError: true,
          }
        }

        const compositePrompt = buildCompositePrompt(args.prompt, args.structured)
        const payload = {
          imageUrl,
          prompt: compositePrompt,
          provider,
          aspectRatio,
          resolution,
          quality,
          ...(args.background ? { background: args.background } : {}),
          ...imageFormatBody(args),
          negativePrompt: args.negative_prompt,
          ...(args.mask_url ? { maskUrl: args.mask_url } : {}),
          // `args.reference_video_url`, sent as `referenceVideoUrls` (one link).
          ...referenceVideoBody(args),
          mcp_client: session.clientName,
          userId: session.userId,
        }

        return dispatchJob(fastify, session, {
          url: "/v1/image-to-image",
          payload,
          label: "image-to-image",
          widgetKind: "image",
          widgetData: {
            prompt: compositePrompt,
            model: provider,
            aspectRatio,
            resolution,
            userDefaults: {
              model: userImg.model,
              aspectRatio: userImg.aspectRatio,
              resolution: userImg.resolution,
              quality: userImg.quality,
            },
          },
        })
      },
    )

    // ── save_image_defaults ──
    // Persist sticky picks for image generation. Triggered by the widget's
    // "Save as default" chip via NodaroMCP.suggestTool — Claude relays the
    // call here, we PATCH /v1/user/settings, and the next image tool call
    // reads from the updated user preferences.
    server.registerTool(
      "save_image_defaults",
      {
        title: "Save as image default",
        description:
          "Save the user's preferred image-generation settings (model, " +
          "aspect ratio, resolution, quality). Sparse — only saves the " +
          "fields you pass, leaving others untouched. Pass `null` for a " +
          "field to clear that preference and fall back to the catalog " +
          "default. Triggered by the in-widget \"Save as default\" chip; " +
          "you can also call this directly when the user explicitly says " +
          "\"always use X for images\".",
        inputSchema: {
          model: z.string().nullable().optional(),
          aspect_ratio: z.string().nullable().optional(),
          resolution: z.string().nullable().optional(),
          quality: z.string().nullable().optional(),
        },
        annotations: { readOnlyHint: false },
      },
      async (args) => {
        const image: Record<string, string | null> = {}
        if (args.model !== undefined) image.model = args.model
        if (args.aspect_ratio !== undefined) image.aspectRatio = args.aspect_ratio
        if (args.resolution !== undefined) image.resolution = args.resolution
        if (args.quality !== undefined) image.quality = args.quality

        if (Object.keys(image).length === 0) {
          return {
            content: [
              {
                type: "text",
                text: "Nothing to save — pass at least one of model / aspect_ratio / resolution / quality.",
              },
            ],
            isError: true,
          }
        }

        const res = await mcpInject(fastify, session, {
          method: "PATCH",
          url: "/v1/user/settings",
          // userId in body is how the internal-secret auth path resolves
          // req.userId — see middleware/auth.ts.
          payload: { mcpPreferences: { image }, userId: session.userId },
        })

        if (res.statusCode >= 400) return errorResult(res.statusCode, res.body)

        const summary = Object.entries(image)
          .map(([k, v]) => (v === null ? `${k} cleared` : `${k}=${v}`))
          .join(", ")
        return {
          content: [
            { type: "text" as const, text: `Saved image defaults: ${summary}.` },
          ],
        }
      },
    )
  }
  if (!passesGate(session, executeGate)) return

  // ── image_to_image ──
  server.registerTool(
    "image_to_image",
    {
      title: "Image to Image",
      description:
        "Transform an image guided by a text prompt (img2img). Supports style " +
        "transfer, re-styling, inpainting with a mask, and multi-reference " +
        "composition. Returns a job_id.\n\n" +
        "**Recommended models**: gpt-image-2-6-flare-i2i (default), gpt-image-2-i2i (identity), nano-banana-2-1, " +
        "flux-kontext (photorealistic edits), gpt-image-i2i (creative repaints), " +
        "flux-i2i, ideogram-remix. Call `list_models { kind: \"image\", mode: \"i2i\" }` " +
        "for the full list.",
      inputSchema: {
        image_url: z.string().url().optional().describe("Source image URL."),
        image_asset_id: z.string().optional().describe("Nodaro image job id."),
        prompt: z.string().min(1).max(2000).describe("Transformation description."),
        model: z.string().optional().describe(
          `img2img model. Default gpt-image-2-6-flare-i2i. Options: ${I2I_MODEL_IDS.join(", ")}. An unknown model is refused.`,
        ),
        reference_image_urls: z
          .union([z.array(z.string()), z.string()])
          .optional()
          .describe(
            "Extra reference images (URLs or Nodaro asset ids, up to 13; 15 on GPT Image 2.6 or MiniMax H3, 9 on Seedream 5.5, FLUX 3 Klein or Kling Image 4.0, 4 on Ideogram 4.6 Dev — on those models more is refused, saying how many to remove) for multi-ref " +
            "models — asset ids are resolved server-side. Accepts an array; a lone URL " +
            "or a JSON-stringified array is coerced.",
          ),
        resolution: z.enum(IMAGE_K_RESOLUTION_VALUES).optional(),
        quality: z.enum(IMAGE_QUALITY_VALUES).optional(),
        strength: z.number().min(0).max(1).optional().describe("How much the prompt overrides the source image (0=subtle, 1=full repaint)."),
        aspect_ratio: z.string().optional(),
        negative_prompt: z.string().max(5000).optional(),
        seed: z.number().int().min(0).optional(),
        mask_url: z.string().url().optional().describe(I2I_MASK_URL_DESCRIPTION),
        reference_video_url: z.string().url().optional().describe(REFERENCE_VIDEO_URL_DESCRIPTION),
        ...imageFormatArgs,
      },
      outputSchema: {
        jobId: z.string(),
        prompt: z.string().optional(),
        model: z.string().optional(),
        outputUrl: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-image",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-image", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({ assetId: args.image_asset_id, userId: session.userId, expectedKind: "image" })
          : null)
      if (!imageUrl) return { content: [{ type: "text" as const, text: "Pass image_url or image_asset_id." }], isError: true }

      // The person's saved image defaults (`save_image_defaults`) fill what the
      // call leaves out, as on modify_image. A failed read is no saved default.
      let userImg: Record<string, string | undefined> = {}
      try {
        userImg = ((await getUserMcpPreferences(session.userId)).image as Record<string, string | undefined>) ?? {}
      } catch {
        /* swallow */
      }
      // The model this call runs on, resolved ONCE: the one named, else the
      // saved one when an edit runs it, else the platform's edit default for
      // the ratio. The references' limit, the route's `provider` and the
      // answer's `model` all read it, so the answer names the model the job
      // really runs (it used to say a fixed "nano-banana" whenever no model
      // was named). The ratio, size and quality: named, else saved, else the
      // model's own rule (`imageToImageLevers`).
      const levers = imageToImageLevers(
        { model: args.model, aspect_ratio: args.aspect_ratio, resolution: args.resolution, quality: args.quality },
        { model: userImg.model, aspectRatio: userImg.aspectRatio, resolution: userImg.resolution, quality: userImg.quality },
      )
      const { provider } = levers
      // Resolve asset ids → URLs (route's referenceImageUrls is URL-only);
      // tolerant of array | lone string | JSON-stringified array inputs.
      // Beside the source, up to the model's limit; every one on a model that
      // refuses a request over its limit (`refusesImagesOverLimitOn`: every
      // model with a request image limit of its own), which the route refuses
      // saying how many to remove, rather than one being left out here.
      // Passed on whole, the list is held to `MCP_IMAGE_LIST_CEILING` before
      // any lookup.
      const passedWhole = refusesImagesOverLimitOn(provider, "request")
      if (passedWhole && args.reference_image_urls !== undefined) {
        refuseListsOver("image_to_image", {
          reference_image_urls: { entries: coerceStringArray(args.reference_image_urls, Number.POSITIVE_INFINITY), max: MCP_IMAGE_LIST_CEILING },
        })
      }
      const i2iRefs = await resolveRefArray(
        args.reference_image_urls,
        session.userId,
        "image",
        passedWhole ? MCP_IMAGE_LIST_CEILING : requestImageLimit(provider) - 1,
      )
      const payload: Record<string, unknown> = {
        imageUrl,
        prompt: args.prompt,
        provider,
        ...(i2iRefs.length ? { referenceImageUrls: i2iRefs } : {}),
        ...(levers.resolution ? { resolution: levers.resolution } : {}),
        ...(levers.quality ? { quality: levers.quality } : {}),
        ...(args.strength !== undefined ? { strength: args.strength } : {}),
        ...(levers.aspectRatio ? { aspectRatio: levers.aspectRatio } : {}),
        ...(args.negative_prompt ? { negativePrompt: args.negative_prompt } : {}),
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        ...(args.mask_url ? { maskUrl: args.mask_url } : {}),
        // `args.reference_video_url`, sent as `referenceVideoUrls` (one link).
        ...referenceVideoBody(args),
        ...imageFormatBody(args),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/image-to-image", payload, label: "image to image", widgetKind: "image", widgetData: { prompt: args.prompt, model: provider } })
    },
  )

  // ── edit_image ──
  server.registerTool(
    "edit_image",
    {
      title: "Edit Image",
      description:
        "Upscale, remove background, or apply AI edits to an image. Returns a job_id.\n\n" +
        "**Models by operation**:\n" +
        "  • `recraft-upscale` (default) — high-quality upscale, no prompt needed.\n" +
        "  • `topaz-image-upscale` — Topaz AI upscale (1×/2×/4×).\n" +
        "  • `nodaro-image-upscale` — Nodaro Image Upscale (1×/2×/4×/8×): keeps lettering exactly as written; priced by the output's size; refused past 67,108,864 pixels or 16,384 on a side.\n" +
        "  • `nano-banana-3-upscale` — Nano Banana 3 Upscale to target_resolution 2K (default), 4K or 8K, priced by it; keeps composition and aspect ratio; writes a JPEG.\n" +
        "  • `recraft-remove-bg` — remove background, returns PNG with transparency.\n" +
        "  • `nano-banana-edit` — AI-guided edit with a prompt (inpainting/outpainting).\n" +
        "  • `muse-image-2-i2i` — Muse Image 2 prompt edit of the source alone (no mask).\n" +
        "  • `grok-2-segment` — FREE named segment-mask map of a prior grok-2 generation (task_id required). Result masks land as the job's images; segment {index,name} pairs land in the job's output `segments` (read via get_job).\n" +
        "  • `grok-2-edit` — prompt edit of a prior grok-2 generation (task_id + prompt required); optional mask_indexes (from grok-2-segment) restrict the edit to those named regions.",
      inputSchema: {
        image_url: z.string().url().optional().describe("Source image URL (all providers except the task-chained grok ops)."),
        image_asset_id: z.string().optional().describe("Nodaro image job id."),
        model: z.enum(["recraft-upscale", "topaz-image-upscale", "nodaro-image-upscale", "nano-banana-3-upscale", "recraft-remove-bg", "nano-banana-edit", "muse-image-2-i2i", "grok-2-edit", "grok-2-segment"]).optional().describe("Edit operation. Default recraft-upscale."),
        upscale_factor: z.enum(UPSCALE_FACTORS).optional().describe("Upscale factor: 1, 2 or 4 for topaz-image-upscale; 1, 2, 4 or 8 for nodaro-image-upscale. Default 2."),
        target_resolution: z.enum(["2K", "4K", "8K"]).optional().describe("nano-banana-3-upscale's target size (2K default). Deprecated for topaz-image-upscale — maps to a factor (2K→2, 4K→4, 8K→4); prefer upscale_factor."),
        prompt: z.string().max(2000).optional().describe("Edit prompt (required for nano-banana-edit, muse-image-2-i2i and grok-2-edit)."),
        task_id: z.string().optional().describe("Task id of a prior grok-2 generation, its output providerTaskId (grok-2-edit / grok-2-segment)."),
        kie_task_id: z.string().optional().describe("Use task_id."),
        mask_indexes: z.array(z.number().int().min(0)).min(1).max(64).optional().describe("grok-2-edit only: segment indexes from a prior grok-2-segment run's output `segments` (pass the returned `index` values verbatim — 0-based) — restricts the edit to those regions."),
        negative_prompt: z.string().max(5000).optional(),
        style: z.string().max(500).optional(),
        seed: z.number().int().min(0).optional(),
        mask_url: z.string().url().optional().describe("Inpainting mask (white=edit). Used by nano-banana-edit."),
      },
      // Superset schema — edit_image emits prompt+model in structuredContent
      // (the prompt fallback `(${provider})` is unconditional), so the previous
      // {jobId,model,outputUrl} schema omitted `prompt` and strict clients
      // (Cursor) rejected every result. Matches the sibling verbs.
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-image",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-image", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const provider = args.model ?? "recraft-upscale"
      const isTaskChained = TASK_CHAINED_EDIT_PROVIDERS.has(provider)
      const taskId = args.task_id ?? args.kie_task_id

      if (isTaskChained && !taskId) {
        return { content: [{ type: "text" as const, text: `${provider} requires task_id from the original Grok image generation (the generation job's output providerTaskId).` }], isError: true }
      }
      if (editProviderNeedsPrompt(provider) && !args.prompt) {
        return { content: [{ type: "text" as const, text: `${provider} requires a prompt.` }], isError: true }
      }

      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({ assetId: args.image_asset_id, userId: session.userId, expectedKind: "image" })
          : null)
      if (!isTaskChained && !imageUrl) {
        return { content: [{ type: "text" as const, text: "Pass image_url or image_asset_id." }], isError: true }
      }

      const payload: Record<string, unknown> = {
        provider,
        // Task-chained ops key off taskId; grok-2-segment additionally
        // accepts the source image URL so the worker can recover per-region
        // bboxes (template matching) into output_data.segments[].bbox.
        ...(imageUrl && (!isTaskChained || provider === "grok-2-segment") ? { imageUrl } : {}),
        ...(taskId ? { taskId } : {}),
        ...(args.mask_indexes?.length ? { maskIndexes: args.mask_indexes } : {}),
        ...(args.upscale_factor ? { upscaleFactor: args.upscale_factor } : {}),
        ...(args.target_resolution ? { targetResolution: args.target_resolution } : {}),
        ...(args.prompt ? { prompt: args.prompt } : {}),
        ...(args.negative_prompt ? { negativePrompt: args.negative_prompt } : {}),
        ...(args.style ? { style: args.style } : {}),
        ...(args.seed !== undefined ? { seed: args.seed } : {}),
        ...(args.mask_url ? { maskUrl: args.mask_url } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/edit-image", payload, label: "edit image", widgetKind: "image", widgetData: { prompt: args.prompt ?? `(${provider})`, model: provider } })
    },
  )

  // ── generate_mask ──
  server.registerTool(
    "generate_mask",
    {
      title: "Generate Mask",
      description:
        "Generate a binary segmentation mask for an image by describing what to select. " +
        "Returns a job_id with a black-and-white PNG mask (white=selected region). " +
        "Use the mask with edit_image or image_to_image for inpainting.",
      inputSchema: {
        image_url: z.string().url().optional().describe("Source image URL."),
        image_asset_id: z.string().optional().describe("Nodaro image job id."),
        prompt: z.string().min(1).max(GENERATE_MASK_LIMITS.PROMPT_MAX_LENGTH).describe("What to mask (e.g. 'the person' or 'sky and clouds')."),
        threshold: z
          .number()
          .min(GENERATE_MASK_LIMITS.THRESHOLD_MIN)
          .max(GENERATE_MASK_LIMITS.THRESHOLD_MAX)
          .optional()
          .describe(`Segmentation confidence threshold (${GENERATE_MASK_LIMITS.THRESHOLD_MIN}–${GENERATE_MASK_LIMITS.THRESHOLD_MAX}). Default ${GENERATE_MASK_LIMITS.THRESHOLD_DEFAULT}.`),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-image",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-image", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({ assetId: args.image_asset_id, userId: session.userId, expectedKind: "image" })
          : null)
      if (!imageUrl) return { content: [{ type: "text" as const, text: "Pass image_url or image_asset_id." }], isError: true }
      const payload: Record<string, unknown> = {
        imageUrl,
        prompt: args.prompt,
        ...(args.threshold !== undefined ? { threshold: args.threshold } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/generate-mask", payload, label: "generate mask", widgetKind: "image", widgetData: { prompt: args.prompt, model: "generate-mask" } })
    },
  )

  // ── split_into_layers (Split into Layers) — its own module ──
  registerSplitIntoLayersVerb({ server, session, fastify })
  // ── segment_objects (Segment Objects) — its own module ──
  registerSegmentObjectsVerb({ server, session, fastify })
  registerGenerateTextVerb({ server, session, fastify })

  // ── image_collage ──
  server.registerTool(
    "image_collage",
    {
      title: "Image Collage",
      description:
        "Composite multiple images into ONE large 2K/4K image. Each item is either { url } or { asset_id } (a Nodaro job id whose output is an image), plus an optional per-image size hint. " +
        "No image is ever cropped: 'smart' layout justifies images into aspect-balanced rows at their exact aspect ratios (Google-Photos style; the output height floats to fit); 'grid' uses uniform cells with off-ratio images letterboxed in the background color. " +
        "Per-image `size` hints bias the smart layout's row packing so hinted-big images render larger (hero rows) and hinted-small ones pack denser rows — relative to each other, never cropping. " +
        "For storyboards, set `numbered` to stamp a 1-based sequence badge at each image's top-left corner (in `images` order; `badge_position: 'top-right'` moves it) and give any image a `label` to caption it after the number (e.g. '3 · Close-up'). " +
        "Returns a job_id with the composited image.",
      inputSchema: {
        images: z
          .array(
            z.object({
              url: z.string().url().optional(),
              asset_id: z.string().optional(),
              size: z
                .number()
                .int()
                .min(0)
                .max(3)
                .optional()
                .describe(
                  "Relative size hint for THIS image: 0 auto/don't care (default), 1 big (~2× linear vs medium), 2 medium, 3 small (~½ linear). Smart layout only — grid cells stay uniform.",
                ),
              label: z.string().max(80).optional().describe("Optional caption shown after the number in this image's badge corner (e.g. 'Wide', 'Close-up')."),
            }),
          )
          .min(2)
          .max(30)
          .describe("2–30 image sources, each { url } or { asset_id } with an optional size hint."),
        layout: z.enum(["smart", "grid"]).optional().describe("Arrangement algorithm. Default 'smart' (justified rows; output height floats to avoid cropping)."),
        resolution: z.enum(["2K", "4K"]).optional().describe("Output long-edge resolution. Default '4K' (3840px)."),
        aspect_ratio: z
          .string()
          .regex(/^([1-9]\d?):([1-9]\d?)$/)
          .optional()
          .describe("Output canvas ratio as W:H, e.g. '1:1','4:3','3:2','16:9','21:9','4:5','3:4','2:3','9:16'. Exact in 'grid'; a target that steers row count in 'smart'. Default '4:3'."),
        gap: z.number().int().min(0).max(200).optional().describe("Gap between images + outer margin, in px. Default 24."),
        background_color: z
          .string()
          .regex(/^#?[0-9a-fA-F]{6}$/)
          .optional()
          .describe("Background shown in the gaps, #RRGGBB. Default #ffffff."),
        numbered: z.boolean().optional().describe("Stamp 1-based sequence numbers at each image's corner in `images` order — storyboard mode."),
        badge_position: z
          .enum(["top-left", "top-right"])
          .optional()
          .describe("Which corner the number/label badges sit in. Default 'top-left' (storyboard convention); 'top-right' keeps them clear of a subject composed left-of-centre."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-image",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-image", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const imageUrls: string[] = []
      for (const item of args.images) {
        const url =
          item.url ??
          (item.asset_id
            ? await resolveAssetId({ assetId: item.asset_id, userId: session.userId, expectedKind: "image" })
            : null)
        if (!url) {
          return { content: [{ type: "text" as const, text: "Each image must have either a url or an asset_id." }], isError: true }
        }
        imageUrls.push(url)
      }
      // Per-image size hints ride each images[] item; the route wants them as
      // an index-aligned array. All-auto → omit (layout no-op).
      const imageSizes = args.images.map((item) => item.size ?? 0)
      // Per-image captions ride each images[] item too; the route wants them as
      // an index-aligned array (null = no caption for that image). All-blank → omit.
      const imageLabels = args.images.map((item) => item.label?.trim() || null)
      const payload: Record<string, unknown> = {
        imageUrls,
        ...(imageSizes.some((s) => s !== 0) ? { imageSizes } : {}),
        ...(imageLabels.some((l) => l !== null) ? { imageLabels } : {}),
        ...(args.numbered ? { numbered: true } : {}),
        ...(args.badge_position ? { badgePosition: args.badge_position } : {}),
        ...(args.layout ? { layout: args.layout } : {}),
        ...(args.resolution ? { resolution: args.resolution } : {}),
        ...(args.aspect_ratio ? { aspectRatio: args.aspect_ratio } : {}),
        ...(args.gap !== undefined ? { gap: args.gap } : {}),
        ...(args.background_color ? { backgroundColor: args.background_color } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/image-collage",
        payload,
        label: "image collage",
        widgetKind: "image",
        widgetData: { prompt: `Collage of ${imageUrls.length} images`, model: "image-collage" },
      })
    },
  )

  // ── image_overlay ──
  server.registerTool(
    "image_overlay",
    {
      title: "Image Overlay",
      description:
        `Place 1–${OVERLAY_MAX_LAYERS} image layers (logo, badge, cut-out) on a base image, pixel-exactly — local, deterministic, no AI. ` +
        "Layer placement is in PERCENT of the base image: anchor (9 positions), x/y offset (negative on a right/bottom anchor = inward), width (height follows the layer's aspect unless height is set), " +
        "plus opacity, rotation, blend, shadow, rounded corners. Watermark example: anchor bottom-right, x -4, y -6, width 12. SVG logos rasterise crisp. Returns a job_id with the composited image.",
      inputSchema: {
        image_url: z.string().url().optional().describe("Base image URL."),
        image_asset_id: z.string().optional().describe("Base image as a Nodaro image job id."),
        layers: z
          .array(
            z.object({
              kind: z.enum(OVERLAY_LAYER_KINDS).optional().describe("image (default, needs url/asset_id) | text | qr | shape."),
              url: z.string().url().optional(),
              asset_id: z.string().optional(),
              text: overlayTextStyleSchema.optional().describe("For kind text: real typography from a bundled font (fontId inter|montserrat|space-grotesk|playfair-display|oswald|bebas-neue|anton|pacifico|rubik|heebo; rubik/heebo set Hebrew). fontSize is % of the base height."),
              qr: overlayQrStyleSchema.optional().describe("For kind qr: the payload (text) — or fromInput: true to take it from the top-level qr_text; width% sizes the square."),
              shape: overlayShapeStyleSchema.optional().describe("For kind shape: rect | rounded | pill | circle | ribbon | triangle | diamond | hexagon | star | burst | arrow at width% × height%."),
              effects: overlayImageEffectsSchema.optional().describe("Image layers only: circle mask, feather, stroke, glow."),
              anchor: z.enum(["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"]).optional(),
              x: z.number().min(-100).max(100).optional(),
              y: z.number().min(-100).max(100).optional(),
              width: z.number().min(1).max(100).optional(),
              height: z.number().min(1).max(100).optional(),
              opacity: z.number().min(0).max(1).optional(),
              rotation: z.number().min(-180).max(180).optional(),
              blend: z.enum(["over", "multiply", "screen"]).optional(),
              fit: z.enum(["contain", "cover", "stretch"]).optional(),
              shadow: z
                .object({
                  blur: z.number().min(0).max(200),
                  offset_x: z.number().min(-200).max(200),
                  offset_y: z.number().min(-200).max(200),
                  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
                  opacity: z.number().min(0).max(1),
                })
                .optional(),
              rounded_corners: z.number().int().min(0).max(500).optional(),
              z_index: z.number().int().min(0).max(100).optional(),
            }),
          )
          .min(1)
          .max(OVERLAY_MAX_LAYERS)
          .describe("1–12 layers, each { url } or { asset_id } plus placement (defaults: center, 25% wide, opaque). Array order = stacking order unless z_index is set."),
        canvas: z
          .object({
            width: z.number().int().min(16).max(8192),
            height: z.number().int().min(16).max(8192),
            background_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
          })
          .optional()
          .describe("Optional output canvas (base placed into it with base_fit). Omit to keep the base's pixel size."),
        base_fit: z.enum(["contain", "cover"]).optional(),
        output_format: z.enum(["png", "jpg", "webp"]).optional().describe("Default png (keeps transparency)."),
        variants: z.array(z.enum(OVERLAY_PLATFORM_IDS)).max(OVERLAY_MAX_VARIANTS).optional().describe("Also render the composite into these platform sizes (e.g. youtube-thumbnail, instagram-story, linkedin-company); each is priced on top of the base (see the node docs). Returned in the job's output variants[]."),
        qr_text: z.string().max(2000).optional().describe("Fills every QR layer whose qr.fromInput is true (the node's QR link handle)."),
        mask_mode: z.enum(["none", "layers", "around", "outside"]).optional().describe("The mask the job also emits as output maskUrl (white = may change). Default around — a ring for an AI finish."),
        mask_spread: z.number().int().min(1).max(400).optional().describe("Ring width in px for mask_mode around (default 48)."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: {
        "ui/resourceUri": "ui://nodaro/widget/v6/job-image",
        ui: { resourceUri: "ui://nodaro/widget/v6/job-image", visibility: ["model", "app"] },
      },
    },
    async (args) => {
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({ assetId: args.image_asset_id, userId: session.userId, expectedKind: "image" })
          : null)
      if (!imageUrl) {
        return { content: [{ type: "text" as const, text: "Provide the base image as image_url or image_asset_id." }], isError: true }
      }
      const layers: Record<string, unknown>[] = []
      for (const l of args.layers) {
        const kind = l.kind ?? "image"
        const url =
          kind !== "image"
            ? undefined
            : (l.url ??
              (l.asset_id ? await resolveAssetId({ assetId: l.asset_id, userId: session.userId, expectedKind: "image" }) : null))
        if (kind === "image" && !url) {
          return { content: [{ type: "text" as const, text: "Each image layer must have either a url or an asset_id." }], isError: true }
        }
        const { url: _u, asset_id: _a, shadow, rounded_corners, z_index, ...placement } = l
        layers.push({
          ...Object.fromEntries(Object.entries(placement).filter(([, v]) => v !== undefined)),
          kind,
          ...(url ? { imageUrl: url } : {}),
          ...(shadow
            ? { shadow: { blur: shadow.blur, offsetX: shadow.offset_x, offsetY: shadow.offset_y, color: shadow.color, opacity: shadow.opacity } }
            : {}),
          ...(rounded_corners !== undefined ? { roundedCorners: rounded_corners } : {}),
          ...(z_index !== undefined ? { zIndex: z_index } : {}),
        })
      }
      const payload: Record<string, unknown> = {
        imageUrl,
        layers,
        ...(args.canvas
          ? { canvas: { width: args.canvas.width, height: args.canvas.height, ...(args.canvas.background_color ? { backgroundColor: args.canvas.background_color } : {}) } }
          : {}),
        ...(args.base_fit ? { baseFit: args.base_fit } : {}),
        ...(args.output_format ? { outputFormat: args.output_format } : {}),
        ...(args.variants?.length ? { variants: args.variants } : {}),
        ...(args.qr_text ? { qrText: args.qr_text } : {}),
        ...(args.mask_mode ? { maskMode: args.mask_mode } : {}),
        ...(args.mask_spread !== undefined ? { maskSpread: args.mask_spread } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        url: "/v1/image-overlay",
        payload,
        label: "image overlay",
        widgetKind: "image",
        widgetData: { prompt: `Overlay of ${layers.length} layer(s)`, model: "image-overlay" },
      })
    },
  )

  // ── suggest_overlay_placement ──
  server.registerTool(
    "suggest_overlay_placement",
    {
      title: "Suggest Overlay Placement",
      description:
        "Ask a vision model where ONE overlay layer should sit on a base image — it avoids faces, the subject and busy texture. " +
        "Answers anchor + x/y + width in the same PERCENT units image_overlay takes, plus a one-line reason; apply it by passing those values as a layer to image_overlay. " +
        `Nothing is composited here. Costs one image-to-text call. ${meteredLlmPriceSentence("image-to-text")}`,
      inputSchema: {
        image_url: z.string().url().optional().describe("Base image URL."),
        image_asset_id: z.string().optional().describe("Base image as a Nodaro image job id."),
        intent: z.string().max(300).optional().describe("What the layer is, in words — a logo, a headline, a price badge, a QR code. Default a logo."),
        layer_aspect: z.number().min(0.05).max(20).optional().describe("The layer's width / height (1 = square, the default) so the proposed box stays in proportion."),
        safe_area: z
          .object({
            x: z.number().min(0).max(1),
            y: z.number().min(0).max(1),
            w: z.number().min(0).max(1),
            h: z.number().min(0).max(1),
          })
          .optional()
          .describe("Always-visible region as fractions of the canvas (a platform preset's safe area); the layer is kept inside it."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (args) => {
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({ assetId: args.image_asset_id, userId: session.userId, expectedKind: "image" })
          : null)
      if (!imageUrl) {
        return { content: [{ type: "text" as const, text: "Provide the base image as image_url or image_asset_id." }], isError: true }
      }
      const res = await mcpInject(fastify, session, {
        method: "POST",
        url: "/v1/image-overlay/suggest-placement",
        payload: {
          imageUrl,
          ...(args.intent ? { intent: args.intent } : {}),
          ...(args.layer_aspect !== undefined ? { layerAspect: args.layer_aspect } : {}),
          ...(args.safe_area ? { safeArea: args.safe_area } : {}),
          mcp_client: session.clientName,
          userId: session.userId,
        },
      })
      if (res.statusCode >= 400) return errorResult(res.statusCode, res.body)
      const { placement } = JSON.parse(res.body) as { placement: SuggestedPlacement }
      return {
        content: [
          {
            type: "text" as const,
            text:
              `anchor ${placement.anchor}, x ${placement.x}%, y ${placement.y}%, width ${placement.width}% — ${placement.reason}\n` +
              `Pass those four values on the layer you give image_overlay.`,
          },
        ],
      }
    },
  )

  // ── image_to_text ──
  server.registerTool(
    "image_to_text",
    {
      title: "Image to Text",
      description:
        "Describe or analyse an image using a vision LLM. Returns a job_id; " +
        "the description is in the job output text. Use for captions, alt-text, " +
        "scene analysis, or custom questions about the image. " +
        meteredLlmPriceSentence("image-to-text"),
      inputSchema: {
        image_url: z.string().url().optional().describe("Image URL to describe."),
        image_asset_id: z.string().optional().describe("Nodaro image job id."),
        detail_level: z.enum(["brief", "detailed", "comprehensive"]).optional().describe("How much detail to include. Default detailed."),
        custom_prompt: z.string().max(2000).optional().describe("Override the default system prompt with a specific question (e.g. 'List all text visible in the image')."),
        ...llmMcpFields("image-to-text"),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      const imageUrl =
        args.image_url ??
        (args.image_asset_id
          ? await resolveAssetId({ assetId: args.image_asset_id, userId: session.userId, expectedKind: "image" })
          : null)
      if (!imageUrl) return { content: [{ type: "text" as const, text: "Pass image_url or image_asset_id." }], isError: true }
      const payload: Record<string, unknown> = {
        imageUrl,
        ...(args.detail_level ? { detailLevel: args.detail_level } : {}),
        ...(args.custom_prompt ? { customPrompt: args.custom_prompt } : {}),
        ...llmPayloadFields(args),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/image-to-text/describe", payload, label: "image to text", widgetKind: "generic", widgetData: { prompt: args.custom_prompt ?? `(${args.detail_level ?? "detailed"} description)`, model: "image-to-text" } })
    },
  )

  // ── generate_script ──
  server.registerTool(
    "generate_script",
    {
      title: "Generate Script",
      description:
        "Generate a structured video script from a text prompt using an LLM. " +
        "Returns a job_id; the script text is in the job output. Use the scenes " +
        "to drive a sequence of generate_image or generate_video calls.\n\n" +
        `Models: gemini (default), claude, gpt. ${meteredLlmPriceSentence("generate-script")}`,
      inputSchema: {
        prompt: z.string().min(1).max(10000).describe("High-level description of the video (topic, style, audience, etc.)."),
        scene_count: z.number().int().min(SCRIPT_SCENE_COUNT_RANGE.min).max(SCRIPT_SCENE_COUNT_RANGE.max).optional().describe(`Number of scenes. Default ${SCRIPT_SCENE_COUNT_DEFAULT}.`),
        tone: z.string().max(SCRIPT_TONE_MAX_LENGTH).optional().describe("Tone/mood of the script (e.g. 'dramatic', 'lighthearted')."),
        target_duration: z.number().int().min(SCRIPT_TARGET_DURATION_RANGE.min).max(SCRIPT_TARGET_DURATION_RANGE.max).optional().describe(`Approximate total video duration in seconds. Default ${SCRIPT_TARGET_DURATION_DEFAULT}.`),
        style_guide: z.string().max(SCRIPT_STYLE_GUIDE_MAX_LENGTH).optional().describe("Style the script follows: voice, look, pacing (e.g. 'noir, short lines')."),
        model: z.enum(["gemini", "claude", "gpt"]).optional().describe("LLM to use. Default gemini."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobAuto),
    },
    async (args) => {
      const payload: Record<string, unknown> = {
        prompt: args.prompt,
        ...(args.scene_count !== undefined ? { sceneCount: args.scene_count } : {}),
        ...(args.tone ? { tone: args.tone } : {}),
        ...(args.target_duration !== undefined ? { targetDuration: args.target_duration } : {}),
        ...(args.style_guide ? { styleGuide: args.style_guide } : {}),
        ...(args.model ? { provider: args.model } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, { url: "/v1/generate-script", payload, label: "generate script", widgetKind: "generic", widgetData: { prompt: args.prompt.slice(0, 80), model: args.model ?? "gemini" } })
    },
  )
}
