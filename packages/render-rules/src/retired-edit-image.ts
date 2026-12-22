import { IMAGE_EDIT_PROVIDERS, MODIFY_IMAGE_PROVIDERS } from "@nodaro/shared/models"

const MODIFY_IDS: ReadonlySet<string> = new Set(MODIFY_IMAGE_PROVIDERS)
const EDIT_MODELS_THAT_MODIFY: ReadonlySet<string> = new Set(IMAGE_EDIT_PROVIDERS.filter((p) => MODIFY_IDS.has(p)))

/**
 * The node a saved Edit Image node (`edit-image`, retired) loads as, by the
 * model it names. One rule for both engines: the editor's load migration and
 * the server's (`migrateLegacyNodeType`) both ask it.
 *
 * - an Edit Image model that edits by a prompt, one Modify Image also lists
 *   (Nano Banana Edit, Muse Image 2's edit) → `modify-image`, which runs it at
 *   the same price;
 * - `recraft-remove-bg` → `remove-background`;
 * - anything else (the upscalers, no model, a Grok task-chained op, which has
 *   no node and is refused by Upscale Image's run) → `upscale-image`.
 */
export function retiredEditImageNodeType(provider: unknown): "modify-image" | "remove-background" | "upscale-image" {
  if (typeof provider === "string" && EDIT_MODELS_THAT_MODIFY.has(provider)) return "modify-image"
  if (provider === "recraft-remove-bg") return "remove-background"
  return "upscale-image"
}
