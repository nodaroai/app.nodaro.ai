import { FLEXIBLE_INPUT_LIP_SYNC_PROVIDERS, LIP_SYNC_PROVIDERS, VIDEO_INPUT_LIP_SYNC_PROVIDERS } from "@nodaro/shared/models"

/**
 * Whether a Lip Sync model animates a portrait picture: every one offered but
 * the dubbing models, which give a clip a new voice, and any that takes either
 * input. A video alone leaves it nothing to animate, so the route, its quote
 * and the workflow run refuse such a request before anything is held.
 */
export function lipSyncNeedsPortrait(provider: unknown): boolean {
  return (LIP_SYNC_PROVIDERS as readonly unknown[]).includes(provider)
    && !VIDEO_INPUT_LIP_SYNC_PROVIDERS.has(provider as never)
    && !FLEXIBLE_INPUT_LIP_SYNC_PROVIDERS.has(provider as never)
}
