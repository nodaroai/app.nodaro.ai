import type { z } from "zod"
import { VIDEO_REF_WIRE_MAX, videoRefWireCaps } from "@nodaro/shared/models"

/** Each flat reference list of the video route bodies, with the kind its bound is read as. */
const REFERENCE_LISTS = [
  ["referenceImageUrls", "images"],
  ["referenceVideoUrls", "videos"],
  ["referenceAudioUrls", "audio"],
  ["referenceVideoCaptions", "videos"],
  ["referenceAudioCaptions", "audio"],
] as const

type ReferenceListField = (typeof REFERENCE_LISTS)[number][0]

/**
 * Holds a video request's flat reference lists to the model it names
 * (`videoRefWireCaps`: the model's own cap, never below the legacy floor of
 * 30 images / 10 videos / 10 audio clips). A refine on the video route bodies
 * (`/v1/generate-video`, `/v1/text-to-video`), so a longer list is refused
 * where the flat bound always refused it: in the body's parse, as the same
 * `validation_error` 400 with the same message, before anything is held. Every
 * reader of those bodies takes it with the parse: both routes (and so MCP and
 * the editor's single-node Run, which post to them), `POST /v1/quote` and the
 * video-to-video Seedance lane (decided 2026-12-09: only a model whose own cap
 * is above the floor, HappyWan, takes a longer list than before). A list over
 * the bodies' outer bound (`VIDEO_REF_WIRE_MAX`) is already refused by the
 * array's own bound, so it is not reported twice.
 */
export function refineVideoReferenceListsToModel(
  body: { provider?: string } & Partial<Record<ReferenceListField, readonly unknown[]>>,
  ctx: z.RefinementCtx,
): void {
  const caps = videoRefWireCaps(body.provider)
  for (const [field, kind] of REFERENCE_LISTS) {
    const list = body[field]
    if (list && list.length > caps[kind] && list.length <= VIDEO_REF_WIRE_MAX[kind]) {
      ctx.addIssue({ code: "too_big", origin: "array", maximum: caps[kind], inclusive: true, input: list, path: [field] })
    }
  }
}
