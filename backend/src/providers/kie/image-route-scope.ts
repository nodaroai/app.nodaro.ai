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

/**
 * KIE image models whose default send does not go through the hook, each
 * with its reason. Never offered to a route.
 */
export const IMAGE_ROUTE_OUT_OF_SCOPE: Readonly<Record<string, string>> = {
  "grok-2-i2i": "a two-task chain (a segment task, then an edit of it): there is no single prepared request to offer",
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

/** Whether a job sent as `model` may be offered to an image route: the KIE image provider sends it through the hook, and every setting its config always sends is one the request carries. */
export function imageRouteSendable(model: string): boolean {
  return Object.prototype.hasOwnProperty.call(KIE_IMAGE_MODELS, model)
    && !Object.prototype.hasOwnProperty.call(IMAGE_ROUTE_OUT_OF_SCOPE, model)
    && imageModelFixedUncarried(model).length === 0
}
