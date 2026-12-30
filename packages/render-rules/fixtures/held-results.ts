/**
 * A saved canvas as it stands after a run: every node that makes something holds
 * a result of its own, so a test can see which node each value in a request came
 * from. What a node was saved with stays.
 */
import { AUDIO_PRODUCER_TYPES, IMAGE_PRODUCER_TYPES, VIDEO_PRODUCER_TYPES } from "@nodaro/shared/nodes"

interface CanvasNode {
  readonly id: string
  readonly type?: string
  readonly data?: Record<string, unknown>
}

const address = (id: string, ending: string): string => `https://cdn.example.com/${id}.${ending}`

/** What a run of this node leaves on it, by the kind of thing it makes. */
function madeBy({ id, type = "" }: CanvasNode): Record<string, unknown> {
  if (type === "upload-image") return { url: address(id, "png") }
  if (type === "upload-video") return { url: address(id, "mp4") }
  if (type === "upload-audio") return { url: address(id, "mp3") }
  if (IMAGE_PRODUCER_TYPES.has(type)) return { generatedImageUrl: address(id, "png"), generatedResults: [{ url: address(id, "png") }] }
  if (VIDEO_PRODUCER_TYPES.has(type)) return { generatedVideoUrl: address(id, "mp4"), generatedResults: [{ url: address(id, "mp4") }] }
  if (AUDIO_PRODUCER_TYPES.has(type)) return { generatedAudioUrl: address(id, "mp3"), generatedResults: [{ url: address(id, "mp3") }] }
  if (type === "split-text") return { splitResults: [`${id} one`, `${id} two`], __listResults: [`${id} one`, `${id} two`] }
  if (type === "selector") return { pickedResults: [`${id} picked`], restResults: [`${id} rest`] }
  return { generatedText: `words of ${id}` }
}

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)

/** The nodes, each holding a result. */
export function holdingResults<N extends CanvasNode>(nodes: readonly N[]): N[] {
  return nodes.map((node) => {
    const saved = node.data ?? {}
    const made = Object.entries(madeBy(node)).filter(([key]) => isEmpty(saved[key]))
    return { ...node, data: { ...saved, ...Object.fromEntries(made) } }
  })
}

/** A value with its keys in order and without the empty ones, so two equal requests read the same. */
export function inOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inOrder)
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(Object.entries(value).filter(([, held]) => held !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, held]) => [key, inOrder(held)]))
}

/** A short name for a request: two requests that differ have different ones. */
export function shortNameOf(request: unknown): string {
  const text = JSON.stringify(inOrder(request)) ?? "nothing"
  let [low, high] = [0xdeadbeef, 0x41c6ce57]
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    low = Math.imul(low ^ code, 2654435761)
    high = Math.imul(high ^ code, 1597334677)
  }
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909)
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909)
  return (4294967296 * (2097151 & high) + (low >>> 0)).toString(36)
}
