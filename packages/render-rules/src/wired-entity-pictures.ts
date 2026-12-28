/**
 * How many pictures a run sends of a character, a place, an object or a creature
 * wired into an image node or a video, counted before the run: a character is every
 * view its prompt mentions, in a video beside the portrait its wire brings, and a
 * place that an image takes apart is the picture that stands for it and its
 * reference photos.
 */
import {
  aliasRetiredCharacterMentions,
  characterMentionableAssetArrays,
  characterMentionSlug,
  entityImageUrl,
  findCharacterMentionTokens,
  resolveEffectiveSourceType,
  wiredCharacterNamesOf,
} from "@nodaro/shared/entities"
import { FRAME_TARGET_HANDLES } from "@nodaro/shared/workflow"
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { nodesOf, wiresInto } from "./graph-index"
import { knownPromptMentions } from "./known-prompt-mentions"
import { placePicturesSent } from "./place-pictures"
import { hasText } from "./video-start-rows"

/** The graph around an image node or a video. */
export interface WiredImageGraph {
  readonly nodes: readonly EstimateGraphNode[]
  readonly edges: readonly FanOutGraphEdge[]
  /** The nodes the priced run makes again. Undefined for the node's own Run, in the browser. */
  readonly rerunIds?: ReadonlySet<string>
}

type NodeData = Readonly<Record<string, unknown>>
const dataOf = (node: EstimateGraphNode): NodeData => (node.data as NodeData | null | undefined) ?? {}

/** The name a mention begins with (`@maya:1`). Of one in parts it may be any (`@{Hero}:1`, `{Hero}:smile`). */
const nameIn = (mention: string): string => (mention.startsWith("@") ? mention.slice(1).split(":")[0] ?? "" : mention)
const mayName = (mention: string, slug: string): boolean => nameIn(mention) === slug || nameIn(mention).includes("{")

const VIDEOS: ReadonlySet<string> = new Set(["generate-video", "image-to-video", "text-to-video"])

/** What a Location is mentioned by. */
const placeSlug = ({ locationName, label }: NodeData): string => characterMentionSlug(String(locationName ?? label ?? "Location"))

/** The pictures of an object or a creature: the one it was made from, and the one its card shows when that is another (`isShown`: the wire brings that one as a reference). */
const objectPictures = (data: NodeData, isShown = true): number =>
  new Set([[data.sourceImageUrl, data.generatedImageUrl, data.url, data.referenceImageUrl].find(hasText), isShown ? entityImageUrl(data) : undefined].filter(hasText)).size

/** What a run sends of an entity as reference images. */
export interface EntityPictures {
  readonly pictures: number
  /** They are the views of one character, a single subject on Kling Image 4.0. */
  readonly isCharacter: boolean
  /** Its user took the character out of the references of a video that it gives a frame. */
  readonly isTakenOut?: boolean
}

/**
 * The count for the source of each wire into `node`. Undefined where the run
 * sends what the wire itself brings: any other source, and a place, an object or
 * a creature the run does not take apart. A video sends them all, but none that
 * holds no picture: one the run still draws is the wire's to count.
 */
export function entityPicturesOf(
  node: EstimateGraphNode,
  { nodes, edges, rerunIds }: WiredImageGraph,
): (wire: FanOutGraphEdge, source: EstimateGraphNode) => EntityPictures | undefined {
  if (node.type === "reference-board") return () => undefined
  const { prompt: typed, extraRefs, suppressedCanonicalCharacterIds: takenOut } = dataOf(node)
  const edits = node.type === "modify-image"
  const isVideo = VIDEOS.has(node.type ?? "")
  const nodeOf = nodesOf(nodes)
  const wires = wiresInto(edges)(node.id)
  const names = wiredCharacterNamesOf(node.id, wires.flatMap(({ source }) => nodeOf(source) ?? []), wires)

  let read: ReadonlyArray<{ readonly whole: string; readonly parts: readonly string[] }> | undefined
  /** What each prompt mentions, for a node with an entity wired to it only: the whole mentions, and those made of two texts (`@maya:1:{Mood}`). */
  const prompts = () => (read ??= knownPromptMentions(node, nodes, edges).map((said) => {
    const mentions = aliasRetiredCharacterMentions(said, names).split("\n")
    return { whole: mentions.filter((mention) => !mention.includes("{")).join("\n"), parts: mentions.filter((mention) => mention.includes("{")) }
  }))
  /** The most of any run, each with a prompt of its own; a mention in parts is a picture more. An image node never sends an entity as no picture. */
  const mostOf = (slug: string, sent: (prompt: string) => readonly string[], least = 1) =>
    prompts().reduce((most, { whole, parts }) => Math.max(most, new Set([...sent(whole), ...parts.filter((part) => mayName(part, slug))]).size), least)

  const places = wires.flatMap(({ source: id, sourceHandle }) => {
    const source = nodeOf(id)
    return source && resolveEffectiveSourceType(source.type, sourceHandle) === "location" ? [placeSlug(dataOf(source))] : []
  })
  const mentionsMoreThanPlaces = () => prompts().some(({ whole, parts }) => [...whole.split("\n"), ...parts].some((mention) => mention !== "" && !places.includes(nameIn(mention))))
  /**
   * Whether the run takes an entity apart: any that comes with a character or an
   * added reference; on a Modify Image a place, and what comes with one; on a
   * Generate Image what comes with a mention of something else than a place.
   */
  let apart: boolean | undefined
  const takesApart = () => (apart ??= names.size > 0 || (Array.isArray(extraRefs) && extraRefs.length > 0) || (edits ? places.length > 0 : mentionsMoreThanPlaces()))

  const viewsSent = (character: EstimateGraphNode, isFrame: boolean): EntityPictures => {
    const views = new Map(Object.values(characterMentionableAssetArrays(dataOf(character))).flatMap((items) => items.map(({ name, url }) => [characterMentionSlug(name), url] as const)))
    const portrait = entityImageUrl(character.data) ?? ""
    const slug = names.get(character.id)?.slug ?? ""
    const mentioned = (prompt: string) => findCharacterMentionTokens(prompt, [slug]).flatMap(({ variantSlug }) => {
      const view = variantSlug ? views.get(variantSlug) : undefined
      // A Modify Image reads no roles: there a third part that names no view is no mention.
      return view ? [view] : edits && variantSlug ? [] : [portrait]
    })
    if (!isVideo) return { pictures: mostOf(slug, mentioned), isCharacter: true }
    // The portrait goes when the wire brings it as a reference, and for a character that no mention names.
    const isTakenOut = isFrame && Array.isArray(takenOut) && takenOut.includes(slug)
    const sent = (prompt: string) => {
      const called = mentioned(prompt)
      return [...called, ...(isFrame && (called.length > 0 || isTakenOut) ? [] : [portrait])].filter(hasText)
    }
    return { pictures: mostOf(slug, sent, 0), isCharacter: true, isTakenOut }
  }

  const placeSent = (place: EstimateGraphNode, isSource: boolean) => {
    const data = dataOf(place)
    // A Generate Image's own Run, in the browser, leaves the reference photos out.
    const photos = edits || rerunIds ? data.referencePhotos : undefined
    const wired = { data: { ...data, referencePhotos: photos }, slug: placeSlug(data), typed: hasText(typed) ? typed : undefined, handedOn: isSource ? undefined : entityImageUrl(data) }
    return mostOf(wired.slug, (prompt) => placePicturesSent(wired, prompt, !edits))
  }

  return (wire, source) => {
    const type = resolveEffectiveSourceType(source.type, wire.sourceHandle)
    const isFrame = isVideo && FRAME_TARGET_HANDLES.has(wire.targetHandle ?? "")
    if (isVideo && (type === "location" || type === "object" || type === "creature")) return { pictures: objectPictures(dataOf(source), !isFrame), isCharacter: false }
    switch (type) {
      case "character":
        return viewsSent(source, isFrame)
      case "location":
        return takesApart() ? { pictures: placeSent(source, edits && wire.targetHandle === "image"), isCharacter: false } : undefined
      case "object":
      case "creature":
        return takesApart() ? { pictures: objectPictures(dataOf(source)), isCharacter: false } : undefined
      default:
        return undefined
    }
  }
}
