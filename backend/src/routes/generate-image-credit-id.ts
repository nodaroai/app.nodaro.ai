/**
 * The credit CHECK of POST /v1/generate-image — the identifier the guard
 * reserves on — kept apart from the route module so a pricing caller (the
 * UGC quote prices an image call the way the route will) reaches it without
 * loading the route's handler, queue, credit guard and batch replay. The
 * route imports these and re-exports `resolveImageCreditIdentifier`.
 */
import { klingImage4PricedItems, klingImage4Subjects, subjectSourcesOf } from "../lib/kling-image-4-subjects.js"
import type { FastifyReply, FastifyRequest } from "fastify"
import { config } from "../lib/config.js"
import { rawImageBatchOf } from "../lib/image-batch.js"
import { presetFanOutBodies } from "../lib/presets/generate-image-preset-hook.js"
import { userDirectionOf, type ResolvedUserDirection } from "../lib/user-direction.js"
import { FLUX_LORA_CHARACTER_MODEL_ID } from "@nodaro/shared/models"
import { normalizedImageGenModelId, resolveNormalizedImageGen } from "@nodaro/shared/credits"
import { defaultImageModel, pricedSentImages } from "@nodaro/shared/model-catalog"
import { imageJobPhotoUrl } from "../lib/image-auto-aspect.js"
import { autoSourceRefusal, runFollowsSourceSize, storeAutoSource, type AutoSourceStored } from "../lib/auto-source-input.js"
import { safeUrlSchema } from "../lib/url-validator.js"
import { generateImageRunModelOfBody } from "../lib/generate-image-run-model.js"
import { rawBodyRecord } from "../lib/run-model.js"
import { assembledRefsForPricing, isStructuredImageMode } from "./generate-image-plan.js"

/**
 * The model a request RUNS on, for the guard's surface deny
 * (`CreditGuardOpts.runModel`): the model it names, else the general default
 * at its aspect ratio — the default the handler fills in after the guard (a
 * ratio the role's model cannot draw, 4:5 or 5:4 among them, moves to another
 * model). Judged before the image-to-image swap, as a
 * named `provider` is. A fan-out names its models in `models`, which the guard
 * already judges; a Character LoRA run (the `_internalLora` hint with routing
 * on) runs the LoRA model, as the credit check prices it.
 */
export function resolveImageRunModel(req: FastifyRequest): string | undefined {
  const body = rawBodyRecord(req)
  if (Array.isArray(body.models) && body.models.length > 0) return undefined
  return generateImageRunModelOfBody(body)
}

/**
 * The credit-CHECK model-identifier resolver (preHandler side). Extracted as a
 * named export so the CHECK===DEBIT billing-parity test can run the EXACT
 * pricing the live preHandler runs — every route test mocks `creditGuard` to a
 * no-op, so this closure would otherwise never execute. The handler's DEBIT
 * identifier (`modelIdentifier` in routes/generate-image.ts) is computed at a SEPARATELY-WRITTEN site;
 * the test asserts the two stay byte-identical for the same body across the
 * ref-count cases (see __tests__/generate-image.test.ts). Keep this in lock-step
 * with the handler's reservation identifier.
 */
export function resolveImageCreditIdentifier(req: FastifyRequest): string {
  const body = req.body as Record<string, unknown>
  // A fan-out names no `provider`: the single identifier the guard also asks
  // about is its first model's (the batch itself is `batchIdentifiers`).
  const first = rawImageBatchOf(body)?.models?.[0]
  return modelCreditIdentifier(req, body, first)
}

/**
 * One model's identifier: from the preset's own request for it when a preset
 * was applied per model (`presetFanOutBodies`), else from the body on `model`.
 */
export function modelCreditIdentifier(req: FastifyRequest, body: Record<string, unknown>, model: string | undefined): string {
  const presetBody = model !== undefined ? presetFanOutBodies(req)?.get(model) : undefined
  // The caller's palette / moodboard, resolved by `userDirectionPreHandler`
  // ahead of this guard: a moodboard's images count as references here
  // exactly as they will in the handler's DEBIT.
  const userDirection = userDirectionOf(req)
  return presetBody
    ? imageCreditIdentifierFor(presetBody, undefined, userDirection, req.imageAutoSources)
    : imageCreditIdentifierFor(body, model, userDirection, req.imageAutoSources)
}

/** The bodies the check prices: the request's own, or one per model of a fan-out (a preset's own request for it). */
function pricedBodiesOf(req: FastifyRequest): Array<{ body: Record<string, unknown>; model: string | undefined }> {
  const body = (req.body ?? {}) as Record<string, unknown>
  const models = rawImageBatchOf(body)?.models
  if (!models || models.length === 0) return [{ body, model: undefined }]
  return models.map((model) => {
    const presetBody = presetFanOutBodies(req)?.get(model)
    return presetBody ? { body: presetBody, model: undefined } : { body, model }
  })
}

/**
 * The credit guard's `beforePricing` step: stores on this install, ONCE and
 * before the check, the picture a run follows the size of, and reads its size
 * from the stored bytes. That is the first picture the run sends
 * (`imageJobPhotoUrl`: the base image, else the first assembled reference) on
 * an edit on "auto", or with no ratio, of a model whose "auto" renders its
 * source at the source's own size (Ideogram 4.6 Dev). The check and the
 * handler's plan read the answer (`req.imageAutoSources`), so the check, the
 * reservation and the send see one file. A quote reads and stores nothing. A
 * picture that is refused (too large, not an image, outside links turned off,
 * a size nothing reads) answers the request here, before anything is held.
 * Every other request stores nothing. Runs before Zod: it reads only a url
 * the platform may fetch.
 */
export async function prepareGenerateImageAutoSources(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!req.body || typeof req.body !== "object" || !req.userId) return
  const userDirection = userDirectionOf(req)
  const urls = new Set<string>()
  for (const { body, model } of pricedBodiesOf(req)) {
    const url = imagePricingOf(body, model, userDirection)?.autoSourcePhotoUrl
    if (url !== undefined && safeUrlSchema.safeParse(url).success) urls.add(url)
  }
  if (urls.size === 0) return
  const sources = new Map<string, AutoSourceStored>()
  for (const url of urls) {
    try {
      sources.set(url, await storeAutoSource(url, { userId: req.userId, quote: req.quoteOnly === true }))
    } catch (err) {
      const refusal = autoSourceRefusal(err)
      if (!refusal) throw err
      reply.status(refusal.status).send({ error: { code: refusal.code, message: refusal.message } })
      return
    }
  }
  req.imageAutoSources = sources
}

/**
 * The credit identifier of one image of `body` — on `model` when given (one
 * model of a fan-out), else on the body's own `provider` / default.
 */
export function imageCreditIdentifierFor(
  body: Record<string, unknown>,
  model: string | undefined,
  userDirection: ResolvedUserDirection | undefined,
  /** The pictures stored before the check (`prepareGenerateImageAutoSources`), by the caller's link. */
  autoSources?: ReadonlyMap<string, AutoSourceStored>,
): string {
  const pricing = imagePricingOf(body, model, userDirection)
  if (pricing === undefined) return FLUX_LORA_CHARACTER_MODEL_ID
  const { autoSourcePhotoUrl, ...levers } = pricing
  // A run that follows the first picture it sends: that picture's size, when it was stored.
  const sourceImage = autoSourcePhotoUrl !== undefined ? autoSources?.get(autoSourcePhotoUrl)?.size : undefined
  return resolveNormalizedImageGen({ ...levers, ...(sourceImage !== undefined && { sourceImage }) }).identifier
}

/**
 * What one image of `body` is priced from: the levers `resolveNormalizedImageGen`
 * takes and, for a run priced by the first picture it sends, that picture's
 * url. `undefined` for a Character LoRA run, which has its own id.
 */
function imagePricingOf(
  body: Record<string, unknown>,
  model: string | undefined,
  userDirection: ResolvedUserDirection | undefined,
): (Parameters<typeof resolveNormalizedImageGen>[0] & { autoSourcePhotoUrl: string | undefined }) | undefined {
  // Character LoRA single-node Run hint — runs BEFORE Zod, so credits
  // reserve as flux-lora-character (3cr) instead of the default nano-banana
  // (2cr). Without this short-circuit, the preHandler would silently
  // under-bill by 1cr per LoRA inference. Mirrors the kill-switch gate
  // in the route handler (routes/generate-image.ts) — when routing is disabled, fall through to the
  // default identifier so the handler and the preHandler agree.
  if (
    body &&
    typeof body === "object" &&
    "_internalLora" in body &&
    config.CHARACTER_LORA_ROUTING_ENABLED
  ) {
    return undefined
  }
  // One model of a fan-out is assembled AS that model: the reference gate
  // inside the assembler is per provider, so the ref count (a pricing input)
  // can differ model to model.
  const pricedBody = model !== undefined ? { ...body, provider: model } : body
  const rawProvider = model ?? (body?.provider as string) ?? defaultImageModel("general", body?.aspectRatio as string | undefined)
  const flatRefs = body?.referenceImageUrls as string[] | undefined
  // Read the levers RAW — this preHandler runs before Zod, so any of them can
  // be a non-string. `resolveNormalizedImageGen` coerces defensively.
  const aspectRatio = body?.aspectRatio
  const quality = body?.quality
  const resolution = body?.resolution
  const renderingSpeed = body?.renderingSpeed
  const background = body?.background
  const { outputFormat, gifFrames, gifFrameDurationMs, svgLevel } = body ?? {}

  // WI-1b: in structured mode, `connectedReferences` expand to URLs and are
  // gated per-provider INSIDE `buildImagePrompt` — so the billed reference
  // count must reflect the ASSEMBLED (post-gate, post-dedup) count, not the
  // raw `connectedReferences.length`. We run the SAME shared `assembleImageInput`
  // here that the handler runs, so this CHECK prices the exact amount the
  // handler will DEBIT. (`assembleImageInput` is pure — no I/O, no mutation —
  // so running it twice is safe and cheap. The atomic `reserve_credits` RPC in
  // the handler is the authoritative debit + balance/cap guard; this preHandler
  // is the advisory pre-check, and keeping it on the same count avoids a false
  // 402 / false pass.)
  const structured = isStructuredImageMode(body as {
    connectedReferences?: unknown
    describedReferences?: unknown
    direction?: unknown
    subject?: unknown
    structured?: unknown
  })
  const references = structured
    ? assembledRefsForPricing(pricedBody as Parameters<typeof assembledRefsForPricing>[0], userDirection)
    : (flatRefs ?? [])
  // On a model priced per input image the base of an edit is one more image
  // sent, as in the DEBIT.
  // Kling Image 4.0: a character sending 2 to 4 of those images is ONE named
  // subject, one input item (the planner groups the same list the same way).
  const subjects = klingImage4Subjects(rawProvider, subjectSourcesOf(body as Parameters<typeof subjectSourcesOf>[0]), references)
  const refCount = klingImage4PricedItems(pricedSentImages(rawProvider, references, body?.baseImageUrl), subjects)

  // Shared reference-aware builder: mirrors the handler's T2I→I2I auto-swap
  // (triggered by refs being attached — in structured mode the ASSEMBLED count,
  // so a wired character with no @-mention contributes zero refs and does not
  // swap) and encodes the per-ref Flux 2 tier. The SAME helper drives the
  // workflow orchestrator (payload-builder.ts), so single-node and DAG runs
  // reserve identical credits.
  // The catalog snap runs HERE, inside the CHECK, because `resolution` and
  // `quality` are pricing dimensions — a snap applied only in the handler would
  // break CHECK === DEBIT (see `resolveNormalizedImageGen`'s docstring).
  // `aspectRatio` is threaded too: it does not price on its own, but the
  // cross-field rules (GPT Image 2.5's 1K-only ratios) re-price through it.
  // An edit on "auto", or with no ratio, of a model whose "auto" renders its
  // source at the source's own size follows the first picture the job sends
  // (and on "auto" is priced by it).
  const sentModelId = normalizedImageGenModelId({ provider: rawProvider, refCount, swapToI2i: true })
  const autoSourcePhotoUrl = runFollowsSourceSize(sentModelId, aspectRatio)
    ? imageJobPhotoUrl({ baseImageUrl: body?.baseImageUrl, referenceImageUrls: references })
    : undefined
  return {
    autoSourcePhotoUrl,
    provider: rawProvider,
    aspectRatio,
    quality,
    resolution,
    renderingSpeed,
    background,
    outputFormat,
    gifFrames,
    gifFrameDurationMs,
    svgLevel,
    refCount,
    swapToI2i: true,
    // A set's images, on a model that makes sets; an inpaint returns one picture.
    imageSetCount: body?.imageSetCount,
    imageSetMasked: typeof body?.maskUrl === "string" && body.maskUrl.length > 0,
  }
}
