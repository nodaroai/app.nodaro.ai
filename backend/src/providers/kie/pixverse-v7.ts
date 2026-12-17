import { pixverseFusionNames } from "../../lib/pixverse-fusion.js"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { applyVideoAudioToggle, getMaxVideoPromptChars, pricedOutputDurationSec, videoReferencesOverLimitProblem } from "@nodaro/shared/models"
import type { ProviderOptions } from "../provider.interface.js"

const id = "pixverse-v7"

/** Named Fusion seats are stable across the API, workflow and editor. A prompt
 * can name a seat explicitly with @hero:image1 and then use @hero throughout. */
export function buildPixverseV7Request(prompt: string, duration: number | undefined, aspect: string | undefined, start: string | undefined, options?: ProviderOptions) {
  const images = options?.referenceImageUrls ?? []
  const videos = options?.referenceVideoUrls ?? []
  const audio = options?.referenceAudioUrls ?? []
  const problem = videoReferencesOverLimitProblem(id, { images: images.length, videos: videos.length, audio: audio.length, frames: start ? 1 : 0 })
  if (problem) throw new Error(problem)
  const fusion = Boolean(images.length || videos.length || audio.length)
  const model = MODEL_CATALOG[id]!
  const quality = model.resolutions!.includes(options?.resolution ?? "") ? options!.resolution! : model.defaultResolution!
  const input: Record<string, unknown> = {
    quality, duration: pricedOutputDurationSec(id, duration), generate_audio_switch: true,
  }
  applyVideoAudioToggle(input, id, options)
  if (!fusion && start) input.image_urls = [start]
  else input.aspect_ratio = aspect && model.aspectRatios!.includes(aspect) && (fusion || aspect !== "auto") ? aspect : "16:9"

  let text = prompt.trim()
  if (fusion) {
    const resolved = pixverseFusionNames(prompt, { images: images.length, frames: start ? 1 : 0, videos: videos.length, audio: audio.length })
    if (resolved.error || !resolved.names || !resolved.text?.trim()) throw new Error(resolved.error ?? "A Fusion prompt is required.")
    text = resolved.text
    const names = resolved.names
    for (const [kind, urls] of [["image", start ? [...images, start] : images], ["video", videos], ["audio", audio]] as const) {
      if (!urls.length) continue
      input[`${kind}_references`] = urls.map((url, i) => ({
        [`${kind}_url`]: url, ref_name: names.get(kind + (i + 1)),
      }))
    }
  }
  if (text) input.prompt = text.slice(0, getMaxVideoPromptChars(id))
  else if (!start) throw new Error("A text-to-video prompt is required.")
  return { model: `${id}/${fusion ? "reference" : start ? "image" : "text"}-to-video`, input, quality }
}
