/**
 * How many pictures a run sends of a character, a place, an object or a creature
 * wired into an image node, counted before the run: a character is every view its
 * prompt mentions, and a place that is taken apart is the picture that stands for
 * it and its reference photos.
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
import type { EstimateGraphNode } from "./apply-edl-estimate"
import type { FanOutGraphEdge } from "./clip-fan-out"
import { nodesOf, wiresInto } from "./graph-index"
import { promptMentionsWithin, walksOfOneEstimate, type PromptWalks, type ValueInRun } from "./known-prompt-mentions"
import { mostPlacePictures, placePicturesSent } from "./place-pictures"
import { hasText } from "./video-start-rows"

/** The graph around an image node. */
export interface WiredImageGraph {
  readonly nodes: readonly EstimateGraphNode[]
  readonly edges: readonly FanOutGraphEdge[]
  /** The nodes the priced run makes again. Undefined for the node's own Run, in the browser. */
  readonly rerunIds?: ReadonlySet<string>
  /** How many items a wire brings one run (`RunCounter`), counted for the same run. */
  readonly itemsOnWire: (wire: FanOutGraphEdge) => number
  /** Set where one run is asked about, not the one with the most pictures. */
  readonly inRun?: ValueInRun
  /** What this estimate may still read of its nodes' prompts. */
  readonly walks?: PromptWalks
}

type NodeData = Readonly<Record<string, unknown>>
const dataOf = (node: EstimateGraphNode): NodeData => (node.data as NodeData | null | undefined) ?? {}

/** The name a mention begins with (`@maya:1`). Of one in parts it may be any (`@{Hero}:1`, `{Hero}:smile`). */
const nameIn = (mention: string): string => (mention.startsWith("@") ? mention.slice(1).split(":")[0] ?? "" : mention)
const mayName = (mention: string, slug: string): boolean => nameIn(mention) === slug || nameIn(mention).includes("{")

/** What a Location is mentioned by. */
const placeSlug = ({ locationName, label }: NodeData): string => characterMentionSlug(String(locationName ?? label ?? "Location"))

/** The pictures of an object or a creature: the one it was made from, and the one its card shows when that is another. */
const objectPictures = (data: NodeData): number =>
  new Set([[data.sourceImageUrl, data.generatedImageUrl, data.url, data.referenceImageUrl].find(hasText), entityImageUrl(data)].filter(hasText)).size

/**
 * The count for the source of each wire into `node`. Undefined where the run
 * sends what the wire itself brings: any other source, and a place, an object or
 * a creature the run does not take apart. `isCharacter`: the pictures are the
 * views of one character, a single subject on Kling Image 4.0.
 */
export function entityPicturesOf(
  node: EstimateGraphNode,
  { nodes, edges, rerunIds, inRun, walks = walksOfOneEstimate() }: Omit<WiredImageGraph, "itemsOnWire">,
): (wire: FanOutGraphEdge, source: EstimateGraphNode) => { readonly pictures: number; readonly isCharacter: boolean } | undefined {
  if (node.type === "reference-board") return () => undefined
  const { prompt: typed, extraRefs } = dataOf(node)
  const edits = node.type === "modify-image"
  const nodeOf = nodesOf(nodes)
  const wires = wiresInto(edges)(node.id)
  const names = wiredCharacterNamesOf(node.id, wires.flatMap(({ source }) => nodeOf(source) ?? []), wires)

  let read: ReadonlyArray<{ readonly whole: string; readonly parts: readonly string[] }> | "anything" | undefined
  /**
   * What each prompt mentions, for a node with an entity wired to it only: the whole mentions, and those made of two texts
   * (`@maya:1:{Mood}`). "anything" where the graph is too large to tell.
   */
  const prompts = () => (read ??= promptMentionsWithin(node, nodes, edges, inRun, walks)?.map((said) => {
    const mentions = aliasRetiredCharacterMentions(said, names).split("\n")
    return { whole: mentions.filter((mention) => !mention.includes("{")).join("\n"), parts: mentions.filter((mention) => mention.includes("{")) }
  }) ?? "anything")
  /**
   * The most of any run, each with a prompt of its own; a mention in parts is a picture more. An entity is never sent as no
   * picture. `all`: those that any prompt may have it send.
   */
  const mostOf = (slug: string, all: () => readonly string[], sent: (prompt: string) => readonly string[]) => {
    const said = prompts()
    return said === "anything" ? Math.max(1, new Set(all()).size) : said.reduce((most, { whole, parts }) => Math.max(most, new Set([...sent(whole), ...parts.filter((part) => mayName(part, slug))]).size), 1)
  }

  const places = wires.flatMap(({ source: id, sourceHandle }) => {
    const source = nodeOf(id)
    return source && resolveEffectiveSourceType(source.type, sourceHandle) === "location" ? [placeSlug(dataOf(source))] : []
  })
  const mentionsMoreThanPlaces = () => {
    const said = prompts()
    return said === "anything" || said.some(({ whole, parts }) => [...whole.split("\n"), ...parts].some((mention) => mention !== "" && !places.includes(nameIn(mention))))
  }
  /**
   * Whether the run takes an entity apart: any that comes with a character or an
   * added reference; on a Modify Image a place, and what comes with one; on a
   * Generate Image what comes with a mention of something else than a place.
   */
  let apart: boolean | undefined
  const takesApart = () => (apart ??= names.size > 0 || (Array.isArray(extraRefs) && extraRefs.length > 0) || (edits ? places.length > 0 : mentionsMoreThanPlaces()))

  const viewsSent = (character: EstimateGraphNode) => {
    const views = new Map(Object.values(characterMentionableAssetArrays(dataOf(character))).flatMap((items) => items.map(({ name, url }) => [characterMentionSlug(name), url] as const)))
    const portrait = entityImageUrl(character.data) ?? ""
    const slug = names.get(character.id)?.slug ?? ""
    return mostOf(slug, () => [portrait, ...views.values()], (prompt) => findCharacterMentionTokens(prompt, [slug]).flatMap(({ variantSlug }) => {
      const view = variantSlug ? views.get(variantSlug) : undefined
      // A Modify Image reads no roles: there a third part that names no view is no mention.
      return view ? [view] : edits && variantSlug ? [] : [portrait]
    }))
  }

  const placeSent = (place: EstimateGraphNode, isSource: boolean) => {
    const data = dataOf(place)
    // A Generate Image's own Run, in the browser, leaves the reference photos out.
    const photos = edits || rerunIds ? data.referencePhotos : undefined
    const wired = { data: { ...data, referencePhotos: photos }, slug: placeSlug(data), typed: hasText(typed) ? typed : undefined, handedOn: isSource ? undefined : entityImageUrl(data) }
    return mostOf(wired.slug, () => mostPlacePictures(wired), (prompt) => placePicturesSent(wired, prompt, !edits))
  }

  // The first wire on Image brings what a Modify Image works on.
  const firstOnImage = wires.find(({ targetHandle }) => targetHandle === "image")
  return (wire, source) => {
    switch (resolveEffectiveSourceType(source.type, wire.sourceHandle)) {
      case "character":
        return { pictures: viewsSent(source), isCharacter: true }
      case "location":
        return takesApart() ? { pictures: placeSent(source, edits && wire === firstOnImage), isCharacter: false } : undefined
      case "object":
      case "creature":
        return takesApart() ? { pictures: read === "anything" ? Math.max(1, objectPictures(dataOf(source))) : objectPictures(dataOf(source)), isCharacter: false } : undefined
      default:
        return undefined
    }
  }
}
