/** A mini app's id, as the tools app addresses it below `/apps` (`image-upscale`). */
export function isToolAppId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,79}$/.test(value)
}
