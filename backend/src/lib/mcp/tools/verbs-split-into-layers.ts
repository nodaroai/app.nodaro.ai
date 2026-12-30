/**
 * `split_into_layers` — one image split into a base picture and separate
 * layers, each element on its own transparent PNG: the MCP face of
 * POST /v1/split-into-layers (the Split into Layers node). Registered beside
 * `generate_mask` by `registerImageVerbs`. Unlisted while the deployment does
 * not offer the node to its users (Admin → Availability, or a surface profile).
 * The node's type is read from the unit that declares this tool
 * (`mcp.widgetModelFor`), so the verb names no type id; its levers are the
 * route's own (`@nodaro/render-rules` layer-split).
 */
import { z } from "zod"
import {
  LAYER_SPLIT_DEFAULT_SIZE,
  LAYER_SPLIT_MAX_LAYERS,
  LAYER_SPLIT_MODELS,
  LAYER_SPLIT_NB3_DEFAULT_RESOLUTION,
  LAYER_SPLIT_NB3_HOLD_IMAGES,
  LAYER_SPLIT_NB3_LAYERS,
  LAYER_SPLIT_NB3_LAYER_PROMPTS,
  LAYER_SPLIT_NB3_RESOLUTIONS,
  LAYER_SPLIT_PROMPT_MAX,
  LAYER_SPLIT_SIZES,
} from "@nodaro/render-rules"
import { resolveAssetId } from "../asset-resolver.js"
import { widgetModelOf } from "../widget-models.js"
import { WIDGET_URI } from "../widgets/registrar.js"
import type { RegisterOpts } from "./verbs-image.js"
import { dispatchJob, JOB_OUTPUT_SCHEMA, uiMeta } from "./_verb-helpers.js"
import { creditHint } from "./_credit-hint.js"

export const SPLIT_INTO_LAYERS_TOOL = "split_into_layers"

function refuse(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true as const }
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export function splitIntoLayersDescription(nodeType: string): string {
  const layers = LAYER_SPLIT_MAX_LAYERS
  return (
    "Split one image into a base picture and separate layers — each element on its own transparent PNG, with its name, description, stacking order and position. " +
    `Pass \`image_url\` or \`image_asset_id\`. \`max_layers\` (${layers.min}–${layers.max}, default ${layers.default}) caps the layers: more elements merge into fewer layers, none is dropped. ` +
    `\`size\` is each image's pixel budget (\`${LAYER_SPLIT_DEFAULT_SIZE}\` default, about one megapixel; \`auto\` keeps the picture's own size, 1K–2K). ` +
    "`prompt` names what to separate (`<bbox>x1 y1 x2 y2</bbox>` marks, 0–1000, allowed); empty, the main elements are found automatically. " +
    "Returns a job_id; read `get_job` / `wait_for_job` `outputData`: `{ imageUrl, layers, layerCount, layersNotSaved, layerData: [{ name?, description?, nameOriginal?, descriptionOriginal?, zIndex, width?, height?, box?, boxNormalized?, fit?, url, baseUrl }] }` — " +
    "`imageUrl` the base (an opaque PNG; on nano-banana-3 usually a JPEG), `layers` each layer's PNG bottom to top, `layerData` in the same order (`baseUrl`: the base it was cut from; `name` and `description` are in English where they could be translated, with the model's own words then in `nameOriginal` / `descriptionOriginal`, and the model's own words otherwise). `zIndex` 1 sits on the base, higher is drawn above; " +
    "`box` `{ x1, y1, x2, y2 }` is where the layer sits on the base, in the BASE's pixels (`boxNormalized`: the same on a 0–1000 scale); " +
    "`width`/`height` are the layer file's own pixels — a layer is cropped to its element, so scale it to its `box` to put it back. No element found: the base only. " +
    `Price (default run, ${layers.default} layers at ${LAYER_SPLIT_DEFAULT_SIZE}): ${creditHint(nodeType)}. ` +
    "A run holds the price of max_layers + 1 images at its size (2K and auto above 1K and 1.5K) and is charged only for the images it returns. " +
    `\`model\` nano-banana-3 (default seedream-5.5, all above): \`resolution\` replaces max_layers and size; \`num_layers\` or \`layer_prompts\` fix the layer count, else it picks; every layer is full-canvas (\`box\` the whole picture, no name), charged per image returned, at most that count (else ${LAYER_SPLIT_NB3_HOLD_IMAGES}). Its element can come back enlarged and moved in the layer, so each layer has \`fit\` \`{ placed, confidence, reason?, source?, sourceNormalized?, box?, boxNormalized? }\`: when \`placed\`, draw the whole layer file scaled and moved so \`sourceNormalized\` (the element's bounds, 0–1000 of the file) lands on \`boxNormalized\` (its place, 0–1000 of the picture); not \`placed\`: use the layer as returned.`
  )
}

export function registerSplitIntoLayersVerb({ server, session, fastify }: RegisterOpts): void {
  const nodeType = widgetModelOf(SPLIT_INTO_LAYERS_TOOL)
  // What the deployment offers decides whether it is listed (lib/mcp/tool-needs.ts).
  server.registerTool(
    SPLIT_INTO_LAYERS_TOOL,
    {
      title: "Split into Layers",
      description: splitIntoLayersDescription(nodeType),
      inputSchema: {
        image_url: z.string().url().optional().describe("Image to split."),
        image_asset_id: z.string().optional().describe("Image to split, as a Nodaro image job id or an uploaded image's id."),
        max_layers: z.number().int().min(LAYER_SPLIT_MAX_LAYERS.min).max(LAYER_SPLIT_MAX_LAYERS.max).optional().describe(`The most layers to make. Default ${LAYER_SPLIT_MAX_LAYERS.default}.`),
        size: z.enum(LAYER_SPLIT_SIZES).optional().describe(`Each image's pixel budget. Default ${LAYER_SPLIT_DEFAULT_SIZE}.`),
        prompt: z.string().max(LAYER_SPLIT_PROMPT_MAX).optional().describe("What to separate."),
        model: z.enum(LAYER_SPLIT_MODELS).optional().describe("Default seedream-5.5."),
        resolution: z.enum(LAYER_SPLIT_NB3_RESOLUTIONS).optional().describe(`nano-banana-3 only. Default ${LAYER_SPLIT_NB3_DEFAULT_RESOLUTION}.`),
        num_layers: z
          .union([z.number().int().min(LAYER_SPLIT_NB3_LAYERS.min).max(LAYER_SPLIT_NB3_LAYERS.max), z.literal("auto")])
          .optional()
          .describe("nano-banana-3 only: layers with the background. Default auto."),
        layer_prompts: z
          .array(z.string().min(1).max(LAYER_SPLIT_NB3_LAYER_PROMPTS.maxChars))
          .min(LAYER_SPLIT_NB3_LAYER_PROMPTS.min)
          .max(LAYER_SPLIT_NB3_LAYER_PROMPTS.max)
          .optional()
          .describe("nano-banana-3 only: one per layer, background first; num_layers auto or their count."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobImage),
    },
    async (args) => {
      let imageUrl = args.image_url
      if (!imageUrl && args.image_asset_id) {
        try {
          imageUrl = (await resolveAssetId({ assetId: args.image_asset_id, userId: session.userId, expectedKind: "image" })) ?? undefined
        } catch (err) {
          return refuse(`image_asset_id: ${messageOf(err)}`)
        }
        if (!imageUrl) return refuse(`image_asset_id: no image found for ${args.image_asset_id}.`)
      }
      if (!imageUrl) return refuse("Pass image_url or image_asset_id.")
      const prompt = args.prompt?.trim()
      const payload: Record<string, unknown> = {
        imageUrl,
        ...(args.max_layers !== undefined ? { maxLayers: args.max_layers } : {}),
        ...(args.size ? { size: args.size } : {}),
        ...(args.model ? { provider: args.model } : {}),
        ...(args.resolution ? { resolution: args.resolution } : {}),
        ...(args.num_layers !== undefined ? { numLayers: args.num_layers } : {}),
        ...(args.layer_prompts ? { layerPrompts: args.layer_prompts } : {}),
        ...(prompt ? { prompt } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        // The route's literal path (not `/v1/${nodeType}`), so the surface checker reads the route this tool calls.
        url: "/v1/split-into-layers",
        payload,
        label: "split into layers",
        widgetKind: "image",
        widgetData: { prompt: prompt ?? "(split into layers)", model: nodeType },
      })
    },
  )
}
