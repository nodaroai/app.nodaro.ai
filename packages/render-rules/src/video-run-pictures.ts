/**
 * The pictures one run of a video sends. Both engines put them together by these
 * rules, and so does a price asked before the run: a model may charge for each
 * (MiniMax H3, past its fifth).
 */
import { isMinimaxH3Provider, isSeedance2Provider, pricesFramesWithReferencesApart, requestSendsFramesWithReferences } from "@nodaro/shared/models"

/** The pictures of one video run: its start frame and its references. */
export interface RunPictures {
  readonly startFrame: string | undefined
  readonly references: string[] | undefined
}

/**
 * `wired` with the pictures the run adds behind its references, each picture
 * once: those its prompt mentions, of the characters and places wired to it, and
 * those put on the node itself. A picture wired twice stays twice when nothing is
 * added. With no start frame the first one added takes its place, where the model
 * has it do so (`fillsStartFrame`).
 */
export function withAddedPictures(wired: RunPictures, added: readonly string[], fillsStartFrame: boolean): RunPictures {
  if (added.length === 0) return wired
  const fills = fillsStartFrame && !wired.startFrame
  const joining = fills ? added.slice(1) : added
  return {
    startFrame: fills ? added[0] : wired.startFrame,
    references: joining.length > 0 ? [...new Set([...(wired.references ?? []), ...joining].filter(Boolean))] : wired.references,
  }
}

/** What a run sends beside the pictures its prompt adds. */
export interface BesideAddedPictures {
  readonly remainingMentionCount: number
  readonly baseRefCount: number
  readonly refVideoCount: number
  readonly refAudioCount: number
}

/**
 * Whether the pictures a prompt adds stay references with no start frame: on a
 * model that numbers its frames behind its references, as soon as the run has
 * another reference. A lone one still takes the start frame's place.
 */
export function addedPicturesStayReferences(provider: string, { remainingMentionCount, baseRefCount, refVideoCount, refAudioCount }: BesideAddedPictures): boolean {
  return (isSeedance2Provider(provider) || isMinimaxH3Provider(provider)) && (remainingMentionCount > 1 || baseRefCount > 0 || refVideoCount > 0 || refAudioCount > 0)
}

/**
 * Whether a run sends its frames together with reference images on a model that
 * makes such a run apart (`requestSendsFramesWithReferences`, @nodaro/shared):
 * asked before its prompt is put together, whose limit goes by it. `added` gives
 * the pictures the prompt adds, and is asked on such a model only.
 */
export function willSendFramesWithReferences(
  provider: string | undefined,
  { endFrame, frameDelivery, ...wired }: RunPictures & { readonly endFrame?: string; readonly frameDelivery?: unknown },
  added: () => readonly string[],
): boolean {
  if (!pricesFramesWithReferencesApart(provider)) return false
  const { startFrame, references } = withAddedPictures(wired, added(), true)
  return requestSendsFramesWithReferences({ provider, imageUrl: startFrame, endFrameUrl: endFrame, referenceImageUrls: references, frameDelivery })
}

/** A picture of a wired character that a prompt can call for. */
export interface CharacterView {
  readonly url: string
  readonly characterSlug?: string
}

/**
 * The pictures of a run whose prompt is not known word for word: those of the one
 * that sends the most, of all the prompts it may have (`knownPromptMentions`). A
 * mention made of two texts (`@kira:1:{Mood}`) may be of any view the wired
 * characters have.
 */
export function mostPicturesSent(
  prompts: readonly string[],
  views: readonly CharacterView[],
  addedBy: (mentions: string) => readonly string[],
): (wired: RunPictures, fillsStartFrame: boolean) => RunPictures {
  const names = new Set(views.map(({ characterSlug }) => characterSlug))
  const mayBeOfOne = (mention: string) => {
    const name = /^@([a-z][a-z0-9-]*):/.exec(mention)?.[1]
    return name === undefined || names.has(name) || /^character(-asset)?$/.test(name)
  }
  const pictures = [...new Set(views.map(({ url }) => url))]
  const asked = prompts.map((prompt) => {
    const mentions = [...new Set(prompt.split("\n"))].filter(Boolean)
    const added = addedBy(mentions.filter((mention) => !mention.includes("{")).join("\n"))
    const inParts = mentions.filter((mention) => mention.includes("{") && mayBeOfOne(mention)).length
    return { added, others: inParts > 0 ? pictures.filter((url) => !added.includes(url)) : [], inParts }
  })
  return (wired, fillsStartFrame) => {
    let most: RunPictures | undefined
    for (const { added, others, inParts } of asked) {
      const unknown = inParts > 0 ? others.filter((url) => !wired.references?.includes(url)).slice(0, inParts) : []
      const sent = withAddedPictures(wired, [...added, ...unknown], fillsStartFrame)
      if (!most || pictureCount(sent) > pictureCount(most)) most = sent
    }
    return most ?? wired
  }
}

const pictureCount = ({ startFrame, references }: RunPictures): number => Number(!!startFrame) + (references?.length ?? 0)
