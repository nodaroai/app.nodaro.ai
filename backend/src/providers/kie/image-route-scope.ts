/**
 * Which image jobs an image route may be offered (lib/image-route.ts): only a
 * model whose default send goes through the KIE image provider's send hook,
 * so a job decided for a route can never reach the default provider by a
 * path that skips it. Pinned by `__tests__/image-route-send-sites.test.ts`.
 */
import { TASK_CHAINED_EDIT_PROVIDERS } from "@nodaro/shared/models"
import { KIE_IMAGE_MODELS } from "./models.js"
import { GPT_IMAGE_T2I_TO_I2I } from "./image-edit-sibling.js"
import { CARRIED_SEND_KEYS } from "../../lib/image-route-request.js"
import { routeOnlyKindOf } from "@nodaro/render-rules"

/**
 * KIE image models whose default send does not go through the hook, each
 * with its reason. Never offered to a route.
 */
export const IMAGE_ROUTE_OUT_OF_SCOPE: Readonly<Record<string, string>> = {
  "grok-2-i2i": "a two-task chain (a segment task, then an edit of it): there is no single prepared request to offer",
  // Decided 2026-12-19: the upscale runs on this provider only.
  "nano-banana-3-upscale": "an upscale to a target size: the image request has no field for the size it is asked to reach, and no route runs it",
  // Decided 2026-12-19: Segment Objects runs on this provider only (sent by nb3-segment.ts, priced on its own `segment-objects` ids).
  "nano-banana-3-segment": "object cutouts: one transparent PNG per object named or marked, a request the image route has no fields for, and no route runs it",
  // Every task-chained edit: its input is a prior task's id, not an image.
  ...Object.fromEntries([...TASK_CHAINED_EDIT_PROVIDERS].map((id) => [id, "task-chained: its input is a prior task, not an image"])),
}

/**
 * The model the KIE image provider's send names for a job priced on `model`:
 * the provider's own swaps before its send (a text-to-image id sent with
 * images goes as its image-to-image sibling). Pure.
 */
export function kieImageSendModel(model: string, hasInputImages: boolean): string {
  if (!hasInputImages) return model
  if (model === "grok-2") return "grok-2-i2i"
  return GPT_IMAGE_T2I_TO_I2I[model] ?? model
}

/**
 * Upstream settings a model's own config always sends that the image request
 * has no field for (an upscale factor, a fixed size): such a model is never
 * offered, since its send would always carry them. Pure.
 */
export function imageModelFixedUncarried(model: string): string[] {
  const config = (KIE_IMAGE_MODELS as Readonly<Record<string, { extraParams?: Readonly<Record<string, unknown>> }>>)[model]
  return Object.keys(config?.extraParams ?? {}).filter((key) => !(key in CARRIED_SEND_KEYS))
}

/**
 * Whether a job sent as `model` may be offered to an image route: the KIE
 * image provider sends it through the hook, and every setting its config
 * always sends is one the request carries. An image model served only by a
 * route (`routeOnly`, decided 2026-12-21) always may: it has no default
 * provider's config, and its own provider (providers/route-only) sends every
 * run through the hook.
 */
export function imageRouteSendable(model: string): boolean {
  if (routeOnlyKindOf(model) === "image") return true
  return Object.prototype.hasOwnProperty.call(KIE_IMAGE_MODELS, model)
    && !Object.prototype.hasOwnProperty.call(IMAGE_ROUTE_OUT_OF_SCOPE, model)
    && imageModelFixedUncarried(model).length === 0
}

/**
 * Whether a job sent as `model` at `resolution` may be offered to an image
 * route as far as its size goes: not when the size is one the model renders on
 * this provider only (`routeExcludedResolutions`: Seedream 5.5's 3K, decided
 * 2026-12-19), any case. A job naming no size, or another size, may. Pure.
 */
export function imageRouteSizeSendable(model: string, resolution: unknown): boolean {
  if (typeof resolution !== "string" || resolution.trim() === "") return true
  const config = Object.prototype.hasOwnProperty.call(KIE_IMAGE_MODELS, model)
    ? (KIE_IMAGE_MODELS as Readonly<Record<string, { routeExcludedResolutions?: readonly string[] }>>)[model]
    : undefined
  const asked = resolution.trim().toLowerCase()
  return !(config?.routeExcludedResolutions ?? []).some((r) => r.toLowerCase() === asked)
}

/**
 * Whether a job sent as `model` asking for `outputFormat` may be offered to an
 * image route as far as its file goes: not when the format is one the model
 * writes on this provider only (`routeExcludedOutputFormats`: Nano Banana 3's
 * PNG and WebP, decided 2026-12-19), any case. A job naming no format, or
 * another one, may. Pure.
 */
export function imageRouteFormatSendable(model: string, outputFormat: unknown): boolean {
  if (typeof outputFormat !== "string" || outputFormat.trim() === "") return true
  const config = Object.prototype.hasOwnProperty.call(KIE_IMAGE_MODELS, model)
    ? (KIE_IMAGE_MODELS as Readonly<Record<string, { routeExcludedOutputFormats?: readonly string[] }>>)[model]
    : undefined
  const asked = outputFormat.trim().toLowerCase()
  return !(config?.routeExcludedOutputFormats ?? []).some((f) => f.toLowerCase() === asked)
}

// Whether a masked request may be offered to a route: defined beside the
// request builders, which ask it at admission and at the send.
export { imageRouteMaskSendable } from "../../lib/image-route-request.js"

/**
 * Whether a price id may belong to a job a route can take, as far as a size it
 * names goes: false when a segment after the model is a size that model (or
 * the image-to-image sibling it is sent as with images) renders on this
 * provider only (`seedream-5-5:3K`, `seedream-5-5-i2i:3K:2ref`). Pure.
 */
export function imageRoutePriceIdSizeSendable(priceId: string): boolean {
  const [model, ...rest] = priceId.split(":")
  if (!model || rest.length === 0) return true
  const models = [...new Set([model, kieImageSendModel(model, true)])]
  return rest.every((segment) => models.every((m) => imageRouteSizeSendable(m, segment)))
}
