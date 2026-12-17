/**
 * When an admin route may ask this environment's engine package about one
 * Video Remake engine: only when the package knows that engine by some id.
 *
 * A package drops an `engine` it does not know and answers for its default
 * engine (Nodaro Prism), so asking it about an engine it does not run would
 * show Nodaro Prism's defaults, problems or prompt under the other engine's
 * name. Such a request is never sent: the route answers 503
 * `engine_unavailable` instead, with a sentence that names the engine.
 *
 * Whether the package knows an engine is ONE rule, `loadedPackageKnowsEngine`
 * (lib/cast-swap-engines.ts), re-exported here beside its refusal:
 * - The steps route takes a public id: the package is asked with
 *   `publicEngineIdForLoadedEngine`, which answers no id exactly where the rule
 *   says no, and an engine with no id there is refused.
 * - The prompt-parts route takes the internal id: its one caller,
 *   `requestPromptParts` (cast-swap-prompt-parts.ts), never sends an engine
 *   the rule says no to, whoever asks; the admin routes also check it first to
 *   keep an unchanged entry and refuse a changed one.
 */
import { NODARO_MOTION_ENGINE_NAMES, type NodaroMotionEngine } from "@nodaro/shared/models"
import type { NodaroMotionSaveRefusal } from "./nodaro-motion-settings-section.js"

export { loadedPackageKnowsEngine } from "../../lib/cast-swap-engines.js"

/** The code of the refusal (the run routes' own, for an engine the deployment does not run). */
export const ENGINE_PACKAGE_UNAVAILABLE_CODE = "engine_unavailable"

/** 503 `engine_unavailable`: this environment's engine package does not run `engine`, so it is not asked. */
export function enginePackageUnavailable(engine: NodaroMotionEngine): NodaroMotionSaveRefusal {
  return {
    status: 503,
    error: { code: ENGINE_PACKAGE_UNAVAILABLE_CODE, message: `The engine package here does not run ${NODARO_MOTION_ENGINE_NAMES[engine]} yet.` },
  }
}
