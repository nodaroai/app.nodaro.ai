/**
 * What a script's `images` pip hands on: the scenes that the wire's range, or
 * its list of numbers, names, and all of them without one. Both run engines read
 * a run's scenes through it, so a wire that picks one scene makes one run, of
 * that scene. As a list for `readWire` it is `scriptSceneList`.
 */
import { selectListItems, type SelectorFields } from "@nodaro/shared/workflow"
import type { OutputList } from "./wire-reading"

type Wire = { readonly data?: unknown }

/**
 * The scenes of a script as the list its `images` pip holds: the words of each,
 * blank for a scene without any, and beside each row the scene it is, by which its
 * picture is found (`scenePicture`). Undefined for a script without scenes.
 */
export function scriptSceneList<Scene>(scenes: readonly Scene[], wordsOf: (scene: Scene) => string | undefined): OutputList | undefined {
  if (scenes.length === 0) return undefined
  return { rows: scenes.map((scene) => wordsOf(scene) ?? ""), selected: "last", alone: "first", itemCounts: "values", sceneOf: scenes.map((_, place) => place) }
}

/** The picture made for a scene, the one it shows. */
export function scenePicture(scene: unknown): string | undefined {
  const { generatedImages, activeImageIndex } = (scene ?? {}) as { readonly generatedImages?: ReadonlyArray<{ readonly url?: string } | null>; readonly activeImageIndex?: number }
  return generatedImages?.[activeImageIndex ?? 0]?.url || undefined
}

export function scenesOnWire<Scene>(scenes: readonly Scene[], wire: Wire): Scene[] {
  const places = selectListItems(scenes.map((_, place) => String(place)), (wire.data ?? undefined) as SelectorFields | undefined)
  return places.map((place) => scenes[Number(place)]!)
}

/** The pictures made for those scenes, the one each of them shows. They are handed on together, beside the prompts. */
export function scenePicturesOnWire(scenes: readonly unknown[], wire: Wire): string[] {
  return scenesOnWire(scenes, wire).flatMap((scene) => scenePicture(scene) ?? [])
}

/** The scenes of the script that a saved node shows: its active result's. */
export function savedScenes({ generatedResults, activeResultIndex, generatedScript }: Readonly<Record<string, unknown>>): readonly unknown[] {
  const active = Array.isArray(generatedResults) ? (generatedResults[Number(activeResultIndex ?? 0)] as { readonly script?: unknown } | null | undefined) : undefined
  const { scenes } = (active?.script ?? generatedScript ?? {}) as { readonly scenes?: unknown }
  return Array.isArray(scenes) ? scenes : []
}
