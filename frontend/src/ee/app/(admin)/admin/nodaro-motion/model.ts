// Admin → Video Remake's form model (pure): the per-engine drafts as they are saved.

import type { AdminTrendFaceMasking, NodaroMotionEngine, NodaroMotionEngineSupports, NodaroMotionMasking, NodaroMotionMotion, NodaroMotionMotionEntry } from "@/lib/api"
import { clipPreparationIssues, clipPreparationOf, depthBlurKindOf } from "../trends/clip-preparation"
import { FULL_DEPTH_SCENES, sceneOf } from "../trends/prompt-style"
import { cleanMasking, maskingIssues } from "../trends/model"

/** The setting as it is saved: each engine's cleaned setting; an engine left Off with nothing else set is left out. */
export function toSaved(draft: NodaroMotionMasking): NodaroMotionMasking {
  const out: NodaroMotionMasking = {}
  for (const [id, m] of Object.entries(draft) as Array<[NodaroMotionEngine, AdminTrendFaceMasking | undefined]>) {
    if (m) out[id] = cleanMasking(m)
  }
  return out
}

/**
 * The Motion setting as it is saved: each engine's masking cleaned and its
 * prompt style, an engine with neither left out (the defaults: Full depth,
 * the scene from a description, the Flexible prompt). A masking the engine
 * ignores (saved before Flex was always Full depth) is kept as it is.
 */
export function motionToSaved(draft: NodaroMotionMotion): NodaroMotionMotion {
  const out: NodaroMotionMotion = {}
  for (const [id, entry] of Object.entries(draft) as Array<[NodaroMotionEngine, NodaroMotionMotionEntry | undefined]>) {
    const kept: NodaroMotionMotionEntry = {
      ...(entry?.masking ? { masking: cleanMasking(entry.masking) } : {}),
      ...(entry?.promptStyle ? { promptStyle: entry.promptStyle } : {}),
    }
    if (Object.keys(kept).length > 0) out[id] = kept
  }
  return out
}

/** What the server would refuse in an engine's Motion masking, as sentences (Save is held on any). */
export function motionIssues(entry: NodaroMotionMotionEntry | undefined): string[] {
  const m = entry?.masking
  if (!m) return []
  // The Precise column's own Faces hidden choices: a direct Motion run does not draw them (the server refuses them here).
  const preciseOnly = [
    ...(clipPreparationOf(m) === "faces" && m.fill === "none" ? ['the fill "None" is the Precise column\'s alone: choose Blur or Depth colors.'] : []),
    // Refused carried at all (the shared row's older readers would drop the entry): also under Full depth.
    ...(m.fill === "solid" ? ['the fill "Solid" is the Precise column\'s alone: choose Blur or Depth colors.'] : []),
    ...(depthBlurKindOf(m) === "depth-fill" && typeof m.depthBlur === "number" && m.depthBlur > 0
      ? ["a blur on the depth fill is the Precise column's alone: set it there."]
      : []),
    // The mask model likewise, carried at all (the server's Motion schema does not take the key).
    ...(m.maskModel !== undefined || m.maskModelAutoMinRoles !== undefined ? ["the mask model is the Precise column's alone: set it there."] : []),
    // The wide head cover likewise.
    ...(m.headCover !== undefined ? ["the wide head cover is the Precise column's alone: set it there."] : []),
  ]
  return [...clipPreparationIssues(m), ...maskingIssues(m), ...preciseOnly].map((i) => `Motion: ${i}`)
}

/**
 * What this environment's Cast Swap engine cannot do yet of an engine's Motion
 * setting, as phrases (`supports` from GET /v1/admin/video-remake/motion;
 * unknown when left out: nothing is said). The Motion style itself
 * (`styles`), Full depth (`sourceModes`), its scene (`fullDepthScenes`;
 * absent = the original only) and a prompt style other than Flexible
 * (`promptStyles`; an engine without them words every Motion run Flexible).
 */
export function motionEngineGaps(entry: NodaroMotionMotionEntry | undefined, supports: NodaroMotionEngineSupports | undefined): string[] {
  if (!supports) return []
  const out: string[] = []
  if (!(supports.styles ?? []).includes("motion")) out.push("the Motion style")
  const m = entry?.masking
  if (m && m.mode !== "off" && clipPreparationOf(m) === "full-depth") {
    if (!(supports.sourceModes ?? []).includes("full-depth")) out.push("Full depth")
    const scene = sceneOf(m)
    if (!(supports.fullDepthScenes ?? ["original"]).includes(scene)) {
      out.push(`the scene "${FULL_DEPTH_SCENES.find((s) => s.value === scene)?.label ?? scene}"`)
    }
  }
  const style = entry?.promptStyle ?? "flexible"
  if (style !== "flexible" && !(supports.promptStyles ?? []).includes(style)) out.push("the Precise prompt style")
  return out
}
