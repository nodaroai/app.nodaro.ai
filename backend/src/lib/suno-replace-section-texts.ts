/**
 * The title and the full lyrics a Replace Section request needs (decided
 * 2026-12-05). The provider refuses the request without them ("title cannot
 * be blank", "fullLyrics cannot be blank", 2026-12-05), while the editor, the
 * MCP tool and the API all treat both as optional. So a request that leaves
 * one out takes the song's own, from the provider's record of the task that
 * made it (the record Replace Section edits must exist anyway); a song with
 * no lyrics there takes the new section's words, and one with no title there
 * the fallback title.
 */
import { SUNO_HARD_CEILING, SUNO_TITLE_MAX } from "@nodaro/shared/models"
import { cutToUnits } from "../providers/kie/suno-mashup.js"
import { readSunoTrackTexts } from "../providers/kie/suno-track-texts.js"

/** The title sent when neither the request nor the provider's record names one. */
export const SUNO_REPLACE_SECTION_FALLBACK_TITLE = "Untitled"

export interface ReplaceSectionTextsRequest {
  readonly taskId: string
  readonly audioId: string
  /** The words of the new section. */
  readonly prompt: string
  readonly title?: string
  readonly fullLyrics?: string
}

export interface ReplaceSectionTexts {
  readonly title: string
  readonly fullLyrics: string
}

const trimmed = (v: string | undefined): string | undefined => v?.trim() || undefined

/** The request's title and full lyrics, each filled from the song when the request left it out. */
export async function replaceSectionTexts(req: ReplaceSectionTextsRequest): Promise<ReplaceSectionTexts> {
  const title = trimmed(req.title)
  const fullLyrics = trimmed(req.fullLyrics)
  if (title && fullLyrics) return { title, fullLyrics }
  const texts = await readSunoTrackTexts(req.taskId)
  const track = texts.find((t) => t.id === req.audioId)
  return {
    title: title ?? cutToUnits(track?.title, SUNO_TITLE_MAX) ?? SUNO_REPLACE_SECTION_FALLBACK_TITLE,
    fullLyrics: fullLyrics ?? cutToUnits(track?.lyrics, SUNO_HARD_CEILING) ?? req.prompt.trim(),
  }
}
