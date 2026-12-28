/**
 * What a script's `images` pip hands on: the scenes that the wire's range, or
 * its list of numbers, names, and all of them without one. Both run engines read
 * a run's scenes through it, so a wire that picks one scene makes one run, of
 * that scene.
 */
import { selectListItems, type SelectorFields } from "@nodaro/shared/workflow"

type Wire = { readonly data?: unknown }

export function scenesOnWire<Scene>(scenes: readonly Scene[], wire: Wire): Scene[] {
  const places = selectListItems(scenes.map((_, place) => String(place)), (wire.data ?? undefined) as SelectorFields | undefined)
  return places.map((place) => scenes[Number(place)]!)
}

/** The pictures made for those scenes, the one each of them shows. They are handed on together, beside the prompts. */
export function scenePicturesOnWire(scenes: readonly unknown[], wire: Wire): string[] {
  return scenesOnWire(scenes, wire).flatMap((scene) => {
    const { generatedImages, activeImageIndex } = (scene ?? {}) as { readonly generatedImages?: ReadonlyArray<{ readonly url?: string } | null>; readonly activeImageIndex?: number }
    return generatedImages?.[activeImageIndex ?? 0]?.url || []
  })
}

/** The scenes of the script that a saved node shows: its active result's. */
export function savedScenes({ generatedResults, activeResultIndex, generatedScript }: Readonly<Record<string, unknown>>): readonly unknown[] {
  const active = Array.isArray(generatedResults) ? (generatedResults[Number(activeResultIndex ?? 0)] as { readonly script?: unknown } | null | undefined) : undefined
  const { scenes } = (active?.script ?? generatedScript ?? {}) as { readonly scenes?: unknown }
  return Array.isArray(scenes) ? scenes : []
}
