/**
 * The Precise setting's mask step's model (decided 2026-12-13,
 * `faceMasking.maskModel`): which of the platform's Video Mask models an
 * engine's direct runs find the faces with. The setting
 * (`nodaro_motion_masking`) is one row, which staging and production share
 * (one database, `engine-environments.ts`), so a model is saved only once
 * every environment can take it:
 *   - its ENGINE masks with it (the model in `castSwap.maskModels`): one that
 *     does not is answered the entry without the key (`tk.settings`,
 *     toolkit.ts `withMaskModelFor`), so its direct runs would quietly mask
 *     with the default model (409 `engine_unsupported`). Asked of a model
 *     carried in ANY mode: the Precise setting is read whatever its mode (a
 *     Flex Full depth run's retry masking, a no-person run's masked retry);
 *   - its PLATFORM takes the key (`PlatformSupports.preciseMaskModel`,
 *     fresh): an older app reads past a key its strict schema does not know
 *     (the rest of the entry is read), so its engine's direct runs would mask
 *     with the default model, the choice quietly ignored in that environment
 *     (422 `platform_unsupported`). The default is never stored
 *     (`withCanonicalMaskModel`), so only another model is ever carried.
 */
import type { VideoMaskProvider } from "@nodaro/shared/media"
import { engineTakesMaskModel, maskModelSent, type FaceMasking } from "../../lib/cast-swap-face-masking.js"
import { TREND_PUBLISH_ENVIRONMENTS, platformOf, type EngineEnvironment } from "./engine-environments.js"
import { PLATFORM_UNSUPPORTED, type PlatformHold } from "./nodaro-motion-face-mesh.js"

/** The models other than the default a setting set names (`maskModelSent`, whatever each entry's mode), each once, in the order first named. */
export function maskModelsOfSettings(maskings: ReadonlyArray<Pick<FaceMasking, "maskModel"> | undefined>): VideoMaskProvider[] {
  return [...new Set(maskings.flatMap((m) => maskModelSent(m) ?? []))]
}

/** The environments (of `TREND_PUBLISH_ENVIRONMENTS`, in that order) whose engine cannot mask with every one of `models`: none recorded, or one that does not list one. Empty = every one can. */
export function environmentsThatCannotTakeMaskModels(environments: readonly EngineEnvironment[], models: readonly VideoMaskProvider[]): string[] {
  if (models.length === 0) return []
  return TREND_PUBLISH_ENVIRONMENTS.filter((name) => {
    const env = environments.find((e) => e.env === name)
    return !env || models.some((model) => !engineTakesMaskModel(env.supports.castSwap, model))
  })
}

/** The refusal's sentence, naming the environments that cannot (`environmentsThatCannotTakeMaskModels`). */
export function cannotTakeMaskModelsMessage(envs: readonly string[]): string {
  return `The Cast Swap engine in ${envs.join(" and ")} cannot mask with the chosen mask model yet, and this setting is shared by every environment: choose the default mask model, or wait for the engine.`
}

/** Whether a setting, as saved, carries a mask step's model at all (read or not): an older platform reads past the key. */
export function maskModelCarried(m: Pick<FaceMasking, "maskModel"> | undefined): boolean {
  return m?.maskModel !== undefined
}

/**
 * The hold of a Precise save that carries a mask step's model
 * (`maskModelCarried`) while an environment's platform does not take it in
 * that setting (`preciseMaskModel`, fresh), or null.
 */
export function platformHoldOfMaskModel(
  maskings: ReadonlyArray<Pick<FaceMasking, "maskModel"> | undefined>,
  environments: readonly EngineEnvironment[],
  now: number = Date.now(),
): PlatformHold | null {
  if (!maskings.some(maskModelCarried)) return null
  const lacking = TREND_PUBLISH_ENVIRONMENTS.filter((name) => platformOf(environments.find((e) => e.env === name), now)?.preciseMaskModel !== true)
  if (lacking.length === 0) return null
  return {
    code: PLATFORM_UNSUPPORTED,
    message: `The platform in ${lacking.join(" and ")} does not take the mask model yet, and this setting is shared by every environment: choose the default mask model, or wait until ${lacking.join(" and ")} ${lacking.length === 1 ? "is" : "are"} updated.`,
    envs: lacking,
  }
}
