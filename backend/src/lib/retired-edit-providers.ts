import { TASK_CHAINED_EDIT_PROVIDERS } from "@nodaro/shared/models"

/**
 * Edit-image providers the platform no longer serves, with the sentence a run
 * of one gets — the ONE place both lanes read, so a direct `/v1/edit-image`
 * call and a server-run workflow node (an `upscale-image` / legacy
 * `edit-image` node the orchestrator builds a payload for) refuse it with the
 * same words, naming the replacement. Without this the orchestrator lane
 * reached the credit check with an id that has no price any more and failed
 * as "pricing is not configured", which reads as a platform fault.
 *
 * `grok-upscale` (retired 2026-10-29) never upscaled an image: the provider
 * endpoint it was wired to upscales a Grok VIDEO task, and the provider
 * offers no Grok image upscale, so every run was refused upstream.
 */
export const RETIRED_EDIT_PROVIDERS: Readonly<Record<string, string>> = {
  "grok-upscale":
    "grok-upscale was retired: it never upscaled an image (the provider's Grok upscale takes a Grok video task). " +
    "Use recraft-upscale or topaz-image-upscale instead.",
}

/**
 * The refusal for a retired edit provider, or undefined for a served one. An
 * OWN-key lookup: `provider` is request input, and a plain object answers an
 * inherited name (`constructor`, `toString`) with a function.
 */
export function retiredEditProviderReason(provider: unknown): string | undefined {
  return typeof provider === "string" && Object.hasOwn(RETIRED_EDIT_PROVIDERS, provider)
    ? RETIRED_EDIT_PROVIDERS[provider]
    : undefined
}

/**
 * The refusal for a Grok task-chained edit op (`grok-2-edit`, `grok-2-segment`)
 * run as an upscale, or undefined for any other provider. Such an op takes a
 * prior Grok generation's task id, never an image; on a workflow node it can
 * only come from a retired Edit Image node, which loads as Upscale Image
 * (normalize-node-types.ts). It runs through the edit-image route with its
 * `taskId` instead.
 */
export function taskChainedEditNotUpscaleReason(provider: unknown): string | undefined {
  return typeof provider === "string" && TASK_CHAINED_EDIT_PROVIDERS.has(provider)
    ? `${provider} is not an upscale: it edits an earlier Grok Imagine 2 image by its task id, which a workflow node cannot send. ` +
      "Run it through the edit-image route with that taskId."
    : undefined
}
