/**
 * CONTENT_CHECK_HOLD_FILES (lib/config.ts): whether a result the content
 * check blocks has its files held for an admin's review (lib/content-check-hold.ts)
 * instead of deleted at once. Off by default on every deployment.
 *
 * Asked at call time, not at import: `config` is parsed once at boot, and a
 * test sets the field on its config. A config with no such field (a test's
 * plain stub) reads as off.
 */
import { config } from "./config.js"

/** How long a blocked result's files are held (decided 2026-12-09): a constant. */
export const CONTENT_CHECK_HOLD_DAYS = 7

/** Whether this deployment holds a blocked result's files (`CONTENT_CHECK_HOLD_FILES=on`). */
export function contentCheckHoldFilesOn(): boolean {
  return (config as { CONTENT_CHECK_HOLD_FILES?: unknown }).CONTENT_CHECK_HOLD_FILES === "on"
}
