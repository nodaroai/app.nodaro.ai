/**
 * The Edit Image models that edit by a prompt: a run of one without a prompt
 * is refused before any credit is held, with the same words on the
 * `/v1/edit-image` route (its preHandler) and the MCP `edit_image` tool. An
 * upscale, a background removal or a segment map takes none.
 */
const PROMPTED_EDIT_PROVIDERS: ReadonlySet<string> = new Set(["nano-banana-edit", "muse-image-2-i2i", "grok-2-edit"])

/** Whether an Edit Image run on `provider` needs a prompt. */
export function editProviderNeedsPrompt(provider: unknown): boolean {
  return typeof provider === "string" && PROMPTED_EDIT_PROVIDERS.has(provider)
}
