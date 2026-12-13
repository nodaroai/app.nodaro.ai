/**
 * The Precise setting's solid fill and its heavier blur (decided 2026-12-13):
 * a Faces hidden fill `"solid"` (the faces covered with one flat mid grey)
 * and a `blurStrengthPct` above 5 % (up to 20). The setting
 * (`nodaro_motion_masking`) is one row, which staging and production share
 * (one database, `engine-environments.ts`), so either is saved only once
 * every environment can take it:
 *   - its ENGINE draws it (`"solid"` in `castSwap.maskFills`; a blur up to
 *     `castSwap.blurStrengthPctMax`, else 5 %): one that does not is answered
 *     the entry without the fill (its default blur), or with the heaviest
 *     blur it takes (`tk.settings`, toolkit.ts `withFillSolidFor` /
 *     `withBlurStrengthFor`), so its direct runs would quietly differ
 *     (409 `engine_unsupported`);
 *   - its PLATFORM takes it (`PlatformSupports.preciseFillSolid` /
 *     `preciseBlurStrength20`, fresh): an older app's strict schema refuses
 *     the value and drops the engine's whole entry, so its direct runs would
 *     mask nothing (422 `platform_unsupported`). Any value carried counts
 *     there, read or not.
 */
import { CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX } from "@nodaro/render-rules"
import {
  blurStrengthPctOfSetting,
  engineBlurStrengthPctMaxOf,
  engineDrawsFillSolid,
  fillSolidOn,
  type FaceMasking,
} from "../../lib/cast-swap-face-masking.js"
import { TREND_PUBLISH_ENVIRONMENTS, platformOf, type EngineEnvironment } from "./engine-environments.js"
import { PLATFORM_UNSUPPORTED, type PlatformHold } from "./nodaro-motion-face-mesh.js"

/** Whether a direct run's setting covers the faces with flat grey (on, faces hidden, `fill: "solid"`). */
export function fillsSolid(m: FaceMasking | undefined): boolean {
  return fillSolidOn(m)
}

/** The environments (of `TREND_PUBLISH_ENVIRONMENTS`, in that order) whose engine cannot draw the fill `"solid"`: none recorded, or one that does not list it. Empty = every one can. */
export function environmentsThatCannotFillSolid(environments: readonly EngineEnvironment[]): string[] {
  return TREND_PUBLISH_ENVIRONMENTS.filter((name) => {
    const env = environments.find((e) => e.env === name)
    return !env || !engineDrawsFillSolid(env.supports.castSwap)
  })
}

/** The refusal's sentence, naming the environments that cannot (`environmentsThatCannotFillSolid`). */
export function cannotFillSolidMessage(envs: readonly string[]): string {
  return `The Cast Swap engine in ${envs.join(" and ")} cannot cover the faces with a solid grey (the fill "Solid") yet, and this setting is shared by every environment: choose another fill, or wait for the engine.`
}

/**
 * The heaviest blur above 5 % a setting set draws (`blurStrengthPctOfSetting`,
 * the blur fill on), or undefined when none draws one: a blur within the old
 * bound is taken by every engine, so it never asks one.
 */
export function heavyBlurOfSettings(maskings: ReadonlyArray<FaceMasking | undefined>): number | undefined {
  const blurs = maskings.flatMap((m) => blurStrengthPctOfSetting(m) ?? []).filter((pct) => pct > CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX)
  return blurs.length === 0 ? undefined : Math.max(...blurs)
}

/** The environments (of `TREND_PUBLISH_ENVIRONMENTS`, in that order) whose engine cannot blur `pct` % (`engineBlurStrengthPctMaxOf`): none recorded, or one whose bound is lower. Empty = every one can. */
export function environmentsThatCannotBlurTo(environments: readonly EngineEnvironment[], pct: number): string[] {
  return TREND_PUBLISH_ENVIRONMENTS.filter((name) => {
    const env = environments.find((e) => e.env === name)
    return !env || pct > engineBlurStrengthPctMaxOf(env.supports.castSwap)
  })
}

/** The refusal's sentence, naming the blur and the environments that cannot draw it (`environmentsThatCannotBlurTo`). */
export function cannotBlurToMessage(pct: number, envs: readonly string[]): string {
  return `The Cast Swap engine in ${envs.join(" and ")} cannot blur faces by ${pct} % yet (at most ${CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX} %), and this setting is shared by every environment: lower the blur strength, or wait for the engine.`
}

/** Whether a setting, as saved, carries the fill `"solid"` at all (where it is not read too): an older platform refuses it either way. */
export function fillSolidCarried(m: Pick<FaceMasking, "fill"> | undefined): boolean {
  return m?.fill === "solid"
}

/** Whether a setting, as saved, carries a blur above the old bound at all (read or not): an older platform refuses it either way. */
export function heavyBlurCarried(m: Pick<FaceMasking, "blurStrengthPct"> | undefined): boolean {
  return typeof m?.blurStrengthPct === "number" && m.blurStrengthPct > CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX
}

/** The environments whose platform does not claim (fresh, `platformOf`) the claim named. Empty = every one does, now. */
function environmentsWhosePlatformLacks(
  environments: readonly EngineEnvironment[],
  claim: "preciseFillSolid" | "preciseBlurStrength20",
  now: number,
): string[] {
  return TREND_PUBLISH_ENVIRONMENTS.filter((name) => platformOf(environments.find((e) => e.env === name), now)?.[claim] !== true)
}

/**
 * The hold of a Precise save that carries the fill `"solid"` (`fillSolidCarried`)
 * or a blur above 5 % (`heavyBlurCarried`) while an environment's platform
 * does not take it in that setting, or null. The solid fill is checked first.
 */
export function platformHoldOfFillSolidOrHeavyBlur(
  maskings: ReadonlyArray<FaceMasking | undefined>,
  environments: readonly EngineEnvironment[],
  now: number = Date.now(),
): PlatformHold | null {
  const wait = (lacking: string[]) => `wait until ${lacking.join(" and ")} ${lacking.length === 1 ? "is" : "are"} updated`
  if (maskings.some(fillSolidCarried)) {
    const lacking = environmentsWhosePlatformLacks(environments, "preciseFillSolid", now)
    if (lacking.length > 0) {
      return {
        code: PLATFORM_UNSUPPORTED,
        message: `The platform in ${lacking.join(" and ")} does not take the fill "Solid" yet, and this setting is shared by every environment: choose another fill, or ${wait(lacking)}.`,
        envs: lacking,
      }
    }
  }
  if (maskings.some(heavyBlurCarried)) {
    const lacking = environmentsWhosePlatformLacks(environments, "preciseBlurStrength20", now)
    if (lacking.length > 0) {
      return {
        code: PLATFORM_UNSUPPORTED,
        message: `The platform in ${lacking.join(" and ")} does not take a blur above ${CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX} % yet, and this setting is shared by every environment: lower the blur strength, or ${wait(lacking)}.`,
        envs: lacking,
      }
    }
  }
  return null
}

/**
 * What the Motion setting's own masking may not name of these (the Precise
 * setting's alone): the fill `"solid"` and a blur above 5 %. A direct Motion
 * run does not draw them, so a save naming one is refused (400) rather than
 * kept and never used. Refused carried at all, read or not (a `"solid"` left
 * under Full depth too): the Motion row is shared, and an older platform's
 * schema would drop the whole entry for either. Null when it names neither.
 */
export function motionMaskingSolidOrHeavyBlurProblem(m: FaceMasking | undefined): { field: "fill" | "blurStrengthPct"; message: string } | null {
  if (!m) return null
  if (fillSolidCarried(m)) {
    return { field: "fill", message: 'The fill "solid" (the faces covered with flat grey) is the Precise setting\'s alone: choose the blur or depth fill here, or set it in the Precise column.' }
  }
  if (heavyBlurCarried(m)) {
    return {
      field: "blurStrengthPct",
      message: `A blur above ${CAST_SWAP_BLUR_STRENGTH_PCT_UNDECLARED_MAX} % is the Precise setting's alone: lower the blur strength here, or set it in the Precise column.`,
    }
  }
  return null
}
