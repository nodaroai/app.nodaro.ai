/**
 * What a run on the server is given the item of the list that drives it as,
 * whatever input the list is wired to: a media link is its picture, clip or
 * sound (a picture unless its name says otherwise), words are its prompt. In the
 * browser Generate Video takes it so too, and another node takes any link as the
 * medium it works on.
 */
import { isFanOutUrlItem } from "@nodaro/shared/workflow"

/** What the files are called that an upload stores as a clip or a sound, and those that links from elsewhere name. */
const CLIP_FILE = /\.(mp4|m4v|mov|webm|avi|mkv)([?#]|$)/i
const SOUND_FILE = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba)([?#]|$)/i

/** The medium of an item that is a media link; undefined for words. */
export function drivingLinkMedium(item: string): "image" | "video" | "audio" | undefined {
  if (!isFanOutUrlItem(item)) return undefined
  const link = item.trim()
  if (CLIP_FILE.test(link)) return "video"
  return SOUND_FILE.test(link) ? "audio" : "image"
}

/**
 * The picture that drives a run of a video, which is its start frame whatever
 * input the list is wired to. A clip or a sound that drives one is no picture:
 * its own wire brings it as the reference it is.
 */
export function drivingPictureOf(item: string | undefined): string | undefined {
  return item !== undefined && drivingLinkMedium(item) === "image" ? item : undefined
}
