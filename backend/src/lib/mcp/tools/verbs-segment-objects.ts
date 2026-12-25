/**
 * `segment_objects` — cut named (or marked) objects out of one picture, one
 * transparent PNG per object: the MCP face of POST /v1/segment-objects (the
 * Segment Objects node). Registered beside `split_into_layers` by
 * `registerImageVerbs`. Unlisted while the deployment does not offer the node
 * to its users (Admin → Availability, or a surface profile). The node's type
 * is read from the unit that declares this tool (`mcp.widgetModelFor`), so the
 * verb names no type id; its levers are the route's own (`@nodaro/render-rules`
 * object-segment).
 */
import { z } from "zod"
import {
  OBJECT_SEGMENT_DEFAULT_PLACEMENT,
  OBJECT_SEGMENT_DEFAULT_RESOLUTION,
  OBJECT_SEGMENT_MAX_OBJECTS,
  OBJECT_SEGMENT_OBJECTS,
  OBJECT_SEGMENT_PLACEMENTS,
  OBJECT_SEGMENT_PROMPT_MAX,
  OBJECT_SEGMENT_RESOLUTIONS,
} from "@nodaro/render-rules"
import { resolveAssetId } from "../asset-resolver.js"
import { widgetModelOf } from "../widget-models.js"
import { WIDGET_URI } from "../widgets/registrar.js"
import type { RegisterOpts } from "./verbs-image.js"
import { dispatchJob, JOB_OUTPUT_SCHEMA, uiMeta } from "./_verb-helpers.js"
import { creditHint } from "./_credit-hint.js"

export const SEGMENT_OBJECTS_TOOL = "segment_objects"

function refuse(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true as const }
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export function segmentObjectsDescription(nodeType: string): string {
  const { min, max, maxChars } = OBJECT_SEGMENT_OBJECTS
  return (
    "Cut objects out of one picture: one transparent PNG per object, in the order named. " +
    `Pass \`image_url\` or \`image_asset_id\`, and \`objects\` (${min}–${max} names, ${maxChars} characters each, e.g. "the red mug") and/or a marked copy ` +
    "(`marked_image_url` / `marked_image_asset_id`: the same picture, same width and height, with a red box or circle around each object; with names too, the names describe the marked objects). " +
    `\`placement\` \`original\` (default: the picture's shape, the object in place, the rest transparent) or \`centered\` (tightly cropped, redrawn, sizes vary); \`resolution\` ${OBJECT_SEGMENT_RESOLUTIONS.join("/")} (default ${OBJECT_SEGMENT_DEFAULT_RESOLUTION}); \`prompt\` optional extra instructions (≤${OBJECT_SEGMENT_PROMPT_MAX} characters). ` +
    "Returns a job_id; read `get_job` / `wait_for_job` `outputData`: `{ imageUrl, objects, objectsNotSaved, objectsReturned }` — `imageUrl` the first cutout, `objects` every cutout saved in order (the first included), `objectsReturned` how many the model returned. " +
    `Price (one cutout at ${OBJECT_SEGMENT_DEFAULT_RESOLUTION}): ${creditHint(`${nodeType}:${OBJECT_SEGMENT_DEFAULT_RESOLUTION}`)}. ` +
    `A run holds one cutout per name (${OBJECT_SEGMENT_MAX_OBJECTS} with a marked copy alone) at its resolution and is charged per cutout returned, never more than the hold.`
  )
}

/** An image argument as a URL: the URL given, else the asset id resolved; a refusal names the argument. */
async function imageArg(url: string | undefined, assetId: string | undefined, name: string, userId: string): Promise<{ url?: string; refusal?: string }> {
  if (url) return { url }
  if (!assetId) return {}
  try {
    const resolved = (await resolveAssetId({ assetId, userId, expectedKind: "image" })) ?? undefined
    return resolved ? { url: resolved } : { refusal: `${name}: no image found for ${assetId}.` }
  } catch (err) {
    return { refusal: `${name}: ${messageOf(err)}` }
  }
}

export function registerSegmentObjectsVerb({ server, session, fastify }: RegisterOpts): void {
  const nodeType = widgetModelOf(SEGMENT_OBJECTS_TOOL)
  const { min, max, maxChars } = OBJECT_SEGMENT_OBJECTS
  // What the deployment offers decides whether it is listed (lib/mcp/tool-needs.ts).
  server.registerTool(
    SEGMENT_OBJECTS_TOOL,
    {
      title: "Segment Objects",
      description: segmentObjectsDescription(nodeType),
      inputSchema: {
        image_url: z.string().url().optional().describe("Picture to cut from."),
        image_asset_id: z.string().optional().describe("Picture to cut from, as a Nodaro image job id or an uploaded image's id."),
        objects: z.array(z.string().min(1).max(maxChars)).min(min).max(max).optional().describe("The objects to cut out, in order: one cutout per name."),
        marked_image_url: z.string().url().optional().describe("A copy of the picture with what to cut marked in red."),
        marked_image_asset_id: z.string().optional().describe("The marked copy, as a Nodaro image job id or an uploaded image's id."),
        placement: z.enum(OBJECT_SEGMENT_PLACEMENTS).optional().describe(`Default ${OBJECT_SEGMENT_DEFAULT_PLACEMENT}.`),
        resolution: z.enum(OBJECT_SEGMENT_RESOLUTIONS).optional().describe(`Default ${OBJECT_SEGMENT_DEFAULT_RESOLUTION}.`),
        prompt: z.string().max(OBJECT_SEGMENT_PROMPT_MAX).optional().describe("Extra instructions."),
      },
      outputSchema: JOB_OUTPUT_SCHEMA,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      _meta: uiMeta(WIDGET_URI.jobImage),
    },
    async (args) => {
      const image = await imageArg(args.image_url, args.image_asset_id, "image_asset_id", session.userId)
      if (image.refusal) return refuse(image.refusal)
      if (!image.url) return refuse("Pass image_url or image_asset_id.")
      const marked = await imageArg(args.marked_image_url, args.marked_image_asset_id, "marked_image_asset_id", session.userId)
      if (marked.refusal) return refuse(marked.refusal)
      const objects = args.objects?.map((o) => o.trim())
      if (!objects?.length && !marked.url) return refuse("Pass objects (the names of what to cut out) or a marked image (marked_image_url or marked_image_asset_id).")
      const prompt = args.prompt?.trim()
      const payload: Record<string, unknown> = {
        imageUrl: image.url,
        ...(objects?.length ? { objects } : {}),
        ...(marked.url ? { markedImageUrl: marked.url } : {}),
        ...(args.placement ? { placement: args.placement } : {}),
        ...(args.resolution ? { resolution: args.resolution } : {}),
        ...(prompt ? { prompt } : {}),
        mcp_client: session.clientName,
        userId: session.userId,
      }
      return dispatchJob(fastify, session, {
        // The route's literal path (not `/v1/${nodeType}`), so the surface checker reads the route this tool calls.
        url: "/v1/segment-objects",
        payload,
        label: "segment objects",
        widgetKind: "image",
        widgetData: { prompt: objects?.join(", ") || prompt || "(segment objects)", model: nodeType },
      })
    },
  )
}
