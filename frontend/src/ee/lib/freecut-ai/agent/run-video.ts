/**
 * The video an agent's Edit with AI run is on, found by the panel: named by
 * the agent with its media id in the editor (from the timeline it read), or,
 * when it names none, the video chosen in the panel. Its address is never the
 * agent's: it is the host page's own for that file (by the name the editor
 * shows), or the one this tab fetched when an agent added it (`run-port.ts`).
 * A video with no address here, or not on the timeline, cannot be run on.
 */
import type { AiPanelVideo } from "@nodaro/shared/media"
import { openedVideoMedia } from "../run-ai-edit"
import { timelineSeconds, type TimelineView } from "../edit-plan"
import { anglesIn } from "../run/cameras"
import type { AgentVideo } from "./run-port"

export interface RunVideo {
  readonly mediaId: string
  readonly name: string
  readonly url: string
  readonly seconds: number
  /** Other cameras of it the run can switch to. */
  readonly otherCameras: number
}

const sameName = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

export interface RunVideoSources {
  /** The panel's videos: the host's, and the ones agents added. */
  readonly videos: readonly AiPanelVideo[]
  readonly agentVideos: readonly AgentVideo[]
  /** The video chosen in the panel, used when the agent names none. */
  readonly chosen: AiPanelVideo | undefined
  /** The names are the editor's own (the host loaded each video under its name). */
  readonly matchByName: boolean
}

/** The video a run is on, or null when the panel has none it can run on. */
export function runVideoOf(view: TimelineView, named: string | null, sources: RunVideoSources): RunVideo | null {
  const media = view.media ?? []
  let mediaId: string
  let url: string | undefined
  if (named) {
    if (!view.items.some((i) => i.type === "video" && i.mediaId === named)) return null
    mediaId = named
    const fileName = media.find((m) => m.id === named)?.fileName
    url = sources.agentVideos.find((v) => v.mediaId === named)?.url ?? sources.videos.find((v) => sameName(v.name, fileName))?.url
  } else {
    if (!sources.chosen) return null
    let found
    try {
      found = openedVideoMedia(view, media, sources.chosen.url, sources.matchByName ? sources.chosen.name : undefined, true)
    } catch {
      return null
    }
    if (!found) return null
    mediaId = found.id
    url = sources.chosen.url
  }
  if (!url) return null
  const known = media.find((m) => m.id === mediaId)
  const clip = view.items.find((i) => i.mediaId === mediaId)
  const seconds = known?.duration ?? (clip?.sourceEnd !== undefined ? clip.sourceEnd / (clip.sourceFps ?? view.fps) : timelineSeconds(view))
  const urlOfName = (fileName: string) => sources.videos.find((v) => sameName(v.name, fileName))?.url
  return { mediaId, name: known?.fileName ?? sources.videos.find((v) => v.url === url)?.name ?? mediaId, url, seconds, otherCameras: anglesIn(view, mediaId, urlOfName).length }
}
