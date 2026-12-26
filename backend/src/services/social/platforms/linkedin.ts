import { BadBodyError } from "../providers/types.js"
import type { PlatformPublisher, PublishRequest, PublishResult } from "./index.js"
import { publishSteps, UPLOAD_TIMEOUT_MS, type PublishMedia, type PublishSteps, type UploadState } from "./publish-steps.js"

/**
 * LinkedIn, on its versioned REST API: the Posts API, with the Images and
 * Videos APIs for media. They replace `ugcPosts` and `assets`.
 */

const NETWORK = "LinkedIn"
const REST = "https://api.linkedin.com/rest"
/**
 * The API version every call names. LinkedIn supports a version for at least a
 * year and then refuses it, so move this forward within a year of its month.
 */
export const LINKEDIN_VERSION = "202611"
const IMAGE_MAX_BYTES = 100_000_000
const VIDEO_MAX_BYTES = 500_000_000
const POLL_INTERVAL_MS = 3_000

/**
 * A post's text is in LinkedIn's "little text" format, where these characters
 * are markup: unescaped, a bracket can cut the post short. A #word is written
 * as a hashtag, so it stays a link.
 */
export function linkedinText(caption: string): string {
  const hashtagOrReserved = /(?<=^|[\s(])#([\p{L}\p{M}\p{N}]+)(?![\p{L}\p{M}\p{N}_])|[\\|{}@[\]()<>#*_~]/gu
  return caption.replace(hashtagOrReserved, (match, tag?: string) => (tag ? `{hashtag|\\#|${tag}}` : `\\${match}`))
}

function headersFor(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
    "LinkedIn-Version": LINKEDIN_VERSION,
    "X-Restli-Protocol-Version": "2.0.0",
  }
}

function assetState(asset: { status?: string; processingFailureReason?: string }): UploadState {
  if (asset.status === "AVAILABLE") return { state: "ready" }
  if (asset.status === "PROCESSING_FAILED") return { state: "failed", reason: asset.processingFailureReason }
  return { state: "processing", waitMs: POLL_INTERVAL_MS }
}

async function uploadImage(steps: PublishSteps, accessToken: string, owner: string, media: PublishMedia): Promise<string> {
  const { value } = await steps.jsonBefore<{ value?: { uploadUrl?: string; image?: string } }>(
    `${REST}/images?action=initializeUpload`,
    {
      method: "POST",
      headers: headersFor(accessToken),
      body: JSON.stringify({ initializeUploadRequest: { owner } }),
    },
  )
  if (!value?.uploadUrl || !value.image) throw new BadBodyError("LinkedIn did not accept the picture. Nothing was posted.")

  await steps.callBefore(
    value.uploadUrl,
    { method: "PUT", headers: { Authorization: `Bearer ${accessToken}` }, body: new Uint8Array(media.bytes) },
    { timeoutMs: UPLOAD_TIMEOUT_MS },
  )
  return value.image
}

interface VideoUpload {
  video?: string
  uploadToken?: string
  uploadInstructions?: Array<{ uploadUrl: string; firstByte: number; lastByte: number }>
}

async function uploadVideo(steps: PublishSteps, accessToken: string, owner: string, media: PublishMedia): Promise<string> {
  const headers = headersFor(accessToken)
  const { value } = await steps.jsonBefore<{ value?: VideoUpload }>(`${REST}/videos?action=initializeUpload`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      initializeUploadRequest: { owner, fileSizeBytes: media.bytes.length, uploadCaptions: false, uploadThumbnail: false },
    }),
  })
  if (!value?.video || !value.uploadInstructions?.length) {
    throw new BadBodyError("LinkedIn did not accept the video. Nothing was posted.")
  }

  const uploadedPartIds: string[] = []
  for (const part of value.uploadInstructions) {
    // The link itself is signed: LinkedIn asks for no Authorization header here.
    const sent = await steps.callBefore(
      part.uploadUrl,
      {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Uint8Array(media.bytes.subarray(part.firstByte, part.lastByte + 1)),
      },
      { timeoutMs: UPLOAD_TIMEOUT_MS },
    )
    uploadedPartIds.push((sent.headers.get("etag") ?? "").replace(/^"|"$/g, ""))
  }

  await steps.callBefore(`${REST}/videos?action=finalizeUpload`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      finalizeUploadRequest: { video: value.video, uploadToken: value.uploadToken ?? "", uploadedPartIds },
    }),
  })
  return value.video
}

/** Upload the post's picture or video and wait until it can be posted. Returns its URN. */
async function uploadMedia(steps: PublishSteps, accessToken: string, owner: string, request: PublishRequest): Promise<string> {
  const isVideo = request.action === "post-video"
  const media = await steps.download(request.mediaUrl, isVideo ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES)
  const urn = isVideo
    ? await uploadVideo(steps, accessToken, owner, media)
    : await uploadImage(steps, accessToken, owner, media)

  const asset = `${REST}/${isVideo ? "videos" : "images"}/${encodeURIComponent(urn)}`
  await steps.waitUntilReady({ state: "processing", waitMs: POLL_INTERVAL_MS }, async () =>
    assetState(await steps.jsonBefore(asset, { headers: headersFor(accessToken) })),
  )
  return urn
}

export const linkedinPublisher: PlatformPublisher = {
  async publish(accessToken: string, request: PublishRequest, metadata: Record<string, unknown>): Promise<PublishResult> {
    const author = metadata.person_urn
    if (typeof author !== "string" || !author) {
      throw new BadBodyError("This LinkedIn connection is incomplete. Reconnect the account in Integrations.")
    }
    const { action } = request
    if (action !== "post-text" && action !== "post-image" && action !== "post-video") {
      throw new BadBodyError(`LinkedIn does not support the action ${action}.`)
    }
    const text = request.caption?.trim() ?? ""
    if (action === "post-text" && !text) throw new BadBodyError("A LinkedIn text post needs text.")

    const steps = publishSteps(NETWORK, metadata)
    const mediaUrn = action === "post-text" ? undefined : await uploadMedia(steps, accessToken, author, request)
    const res = await steps.callToPost(`${REST}/posts`, {
      method: "POST",
      headers: headersFor(accessToken),
      body: JSON.stringify({
        author,
        commentary: linkedinText(text),
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(mediaUrn ? { content: { media: { id: mediaUrn } } } : {}),
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      }),
    })
    const postUrn = res.headers.get("x-restli-id")
    return {
      success: true,
      ...(postUrn ? { platformPostId: postUrn, platformPostUrl: `https://www.linkedin.com/feed/update/${postUrn}/` } : {}),
    }
  },
}
