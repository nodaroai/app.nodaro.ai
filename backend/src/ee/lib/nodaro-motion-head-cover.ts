/**
 * The Precise setting's wide head cover (decided 2026-12-13,
 * `faceMasking.headCover`): for a person whose hair comes from their photo, a
 * plain rounded shape sized from the face covers the head in place of the
 * filmed hair's outline. The setting (`nodaro_motion_masking`) is one row,
 * which staging and production share (one database, `engine-environments.ts`),
 * so it is saved only once every environment can take it:
 *   - its ENGINE covers heads wide (`"wide"` in `castSwap.headCovers`): one
 *     that does not is answered the entry without the key (`tk.settings`,
 *     toolkit.ts `withHeadCoverFor`), so its direct runs would quietly cover
 *     every head as found (409 `engine_unsupported`). Asked of a cover carried
 *     in ANY mode: the Precise setting is read whatever its mode;
 *   - its PLATFORM takes the key and draws the cover
 *     (`PlatformSupports.preciseHeadCover`, fresh: the setting's key and Mask
 *     Composite's `headCover` came in one build): an older app reads past a
 *     key its strict schema does not know, so its engine's runs would cover
 *     every head as found, the choice quietly ignored in that environment
 *     (422 `platform_unsupported`).
 */
import { engineCoversHeadsWide, headCoverCarried, type FaceMasking } from "../../lib/cast-swap-face-masking.js"
import { TREND_PUBLISH_ENVIRONMENTS, platformOf, type EngineEnvironment } from "./engine-environments.js"
import { PLATFORM_UNSUPPORTED, type PlatformHold } from "./nodaro-motion-face-mesh.js"

/** The environments (of `TREND_PUBLISH_ENVIRONMENTS`, in that order) whose engine cannot cover heads wide: none recorded, or one that does not list it. */
export function environmentsThatCannotCoverHeadsWide(environments: readonly EngineEnvironment[]): string[] {
  return TREND_PUBLISH_ENVIRONMENTS.filter((name) => {
    const env = environments.find((e) => e.env === name)
    return !env || !engineCoversHeadsWide(env.supports.castSwap)
  })
}

/** The refusal's sentence, naming the environments that cannot (`environmentsThatCannotCoverHeadsWide`). */
export function cannotCoverHeadsWideMessage(envs: readonly string[]): string {
  return `The Cast Swap engine in ${envs.join(" and ")} cannot cover heads wide yet, and this setting is shared by every environment: cover the heads as found, or wait for the engine.`
}

/**
 * The hold of a Precise save that carries the wide head cover (`headCoverCarried`) while an environment's platform
 * does not take it (`preciseHeadCover`, fresh), or null.
 */
export function platformHoldOfHeadCover(
  maskings: ReadonlyArray<Pick<FaceMasking, "headCover"> | undefined>,
  environments: readonly EngineEnvironment[],
  now: number = Date.now(),
): PlatformHold | null {
  if (!maskings.some(headCoverCarried)) return null
  const lacking = TREND_PUBLISH_ENVIRONMENTS.filter((name) => platformOf(environments.find((e) => e.env === name), now)?.preciseHeadCover !== true)
  if (lacking.length === 0) return null
  return {
    code: PLATFORM_UNSUPPORTED,
    message: `The platform in ${lacking.join(" and ")} does not take the wide head cover yet, and this setting is shared by every environment: cover the heads as found, or wait until ${lacking.join(" and ")} ${lacking.length === 1 ? "is" : "are"} updated.`,
    envs: lacking,
  }
}
