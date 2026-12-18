/** The two frame fields replace aspect_ratio on the image endpoint. */
export function kling45Request(args: {
  prompt: string
  durationSec?: number
  resolution?: string
  aspectRatio?: string
  firstFrameUrl?: string
  lastFrameUrl?: string
  draft?: boolean
  generateAudio?: boolean
}) {
  const { firstFrameUrl, lastFrameUrl, prompt, draft } = args
  const duration = args.durationSec ?? 5
  const resolution = draft ? "480p" : args.resolution ?? "1080p"
  const requiresRoute = draft === true || args.generateAudio === false
  const aspect = /^(auto|adaptive)$/i.test(args.aspectRatio ?? "") ? "auto" : args.aspectRatio ?? "16:9"
  if (!Number.isInteger(duration) || duration < (requiresRoute ? 4 : 3) || duration > 45) throw new Error("Invalid Kling 4.5 Preview duration")
  if (!["480p", "1080p"].includes(resolution)) throw new Error("Invalid Kling 4.5 Preview resolution")
  if (lastFrameUrl && !firstFrameUrl) throw new Error("An end frame needs a start frame")
  if ((!firstFrameUrl || requiresRoute) && !prompt.trim()) throw new Error("A prompt is required for this run")
  if (requiresRoute && (aspect === "auto" || (!draft && resolution === "480p"))) throw new Error("Choose a fixed aspect ratio and either Draft or 1080p")
  const body = {
    duration, resolution,
    ...(prompt.trim() ? { prompt } : {}),
    ...(firstFrameUrl ? { first_frame_url: firstFrameUrl } : { aspect_ratio: aspect }),
    ...(lastFrameUrl ? { last_frame_url: lastFrameUrl } : {}),
  }
  return {
    body, requiresRoute,
    routed: { ...body, aspect_ratio: aspect, generate_audio: args.generateAudio !== false, draft: draft === true },
  }
}
