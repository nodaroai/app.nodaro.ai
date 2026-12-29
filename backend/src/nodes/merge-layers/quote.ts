// The price of a Merge Layers run before it starts (POST /v1/quote): the run
// route's own body and pricing chain, declared once. route.ts registers the
// same chain as its preHandlers, so a quote and a run read one schema and one
// resolver. Flat-priced: every run reserves the row of the unit's type.
import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  LAYER_MERGE_FORMATS,
  LAYER_MERGE_MAX_ENTRIES,
  LAYER_MERGE_MAX_LAYERS,
  layerMergePlan,
  layerMergeProblemText,
  layerMergeRunSettings,
  type LayerMergeFormat,
  type LayerMergeLayer,
  type LayerMergeProblem,
} from "@nodaro/render-rules"
import type { UnitQuote } from "../kit.js"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { formatZodError } from "../../lib/zod-error.js"
import { descriptor } from "./descriptor.generated.js"

// The base picture (`imageUrl`), the layer files (`layerUrls`, optional when
// the layer data names each layer's file), the layer data as Split into
// Layers' Layer data output gives it (a list of objects, each layer's file
// under `url`: the name the deployment's input-link rule judges an address by;
// a bare address in the list is refused), which layers to keep (1-based places in the layer
// list) and the format. The caller is req.userId (auth), never the body.
// Each layer's address is held to the safe-link rule once the layers are known
// (`mergeLayersRun`): a layer may be named by the data alone.
// `sessionId` and `origin` are not declared: the job funnel (insertJob) reads
// both off the raw body, as on every job-creating route.
function buildBody() {
  return z.object({
    imageUrl: safeUrlSchema,
    layerUrls: z.array(safeUrlSchema).max(LAYER_MERGE_MAX_LAYERS).optional(),
    layerData: z.array(z.record(z.string(), z.unknown())).max(LAYER_MERGE_MAX_ENTRIES).optional(),
    layersToMerge: z.array(z.number().int().min(1).max(LAYER_MERGE_MAX_LAYERS)).max(LAYER_MERGE_MAX_LAYERS).optional(),
    format: z.enum(LAYER_MERGE_FORMATS).optional(),
    userId: z.string().uuid().optional(),
  })
}

let body: ReturnType<typeof buildBody> | undefined

/** POST /v1/merge-layers' body (built on first use: a unit module runs no code while it loads). */
export function mergeLayersBody(): ReturnType<typeof buildBody> {
  body ??= buildBody()
  return body
}

/** What a run is: its base, the layers it draws (bottom to top) and its format. What the job stores and the worker reads. */
export interface MergeLayersRun {
  readonly imageUrl: string
  readonly layers: readonly LayerMergeLayer[]
  readonly format: LayerMergeFormat
}

/** The field a problem is about, as a validation issue's path. */
function problemPath(problem: LayerMergeProblem): string {
  switch (problem.code) {
    case "data-unreadable":
    case "data-too-long":
    case "box-invalid":
    case "box-out-of-range":
    case "layer-unmatched":
      return "layerData"
    case "no-layers":
    case "too-many-layers":
      return "layerUrls"
    case "selection-invalid":
    case "selection-missing":
      return "layersToMerge"
  }
}

/**
 * The run a request asks for, or the sentence that refuses it and the field it
 * is about: the shared plan (`layerMergePlan`), then every layer's address held
 * to the safe-link rule the body's own links are held to. The route, the quote
 * and the workflow payload all read a request through this.
 */
export function mergeLayersRun(input: {
  readonly imageUrl: string
  readonly layerUrls?: readonly string[]
  readonly layerData?: unknown
  readonly layersToMerge?: unknown
  readonly format?: unknown
}): { readonly run: MergeLayersRun } | { readonly message: string; readonly path: string } {
  const settings = layerMergeRunSettings({ layersToMerge: input.layersToMerge, format: input.format })
  const plan = layerMergePlan({ baseUrl: input.imageUrl, layerUrls: input.layerUrls, layerData: input.layerData, layersToMerge: input.layersToMerge })
  if ("problem" in plan) return { message: layerMergeProblemText(plan.problem), path: problemPath(plan.problem) }
  for (const layer of plan.layers) {
    if (!safeUrlSchema.safeParse(layer.url).success) return { message: `Layer ${layer.position}'s file is not a link this server can read.`, path: "layerData" }
  }
  return { run: { imageUrl: input.imageUrl, layers: plan.layers, format: settings.format } }
}

/** Validate FIRST, so a malformed request hears the 400 that names its problem before anything is held. */
async function validateMergeLayers(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const parsed = mergeLayersBody().safeParse(req.body)
  if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  const result = mergeLayersRun(parsed.data)
  if ("message" in result) {
    return reply.status(400).send({ error: { code: "validation_error", message: result.message, issues: [{ path: result.path, message: result.message }] } })
  }
  return undefined
}

export const quote: UnitQuote = {
  body: mergeLayersBody,
  pricing: {
    prechecks: [validateMergeLayers],
    modelResolver: () => descriptor.type,
  },
}
