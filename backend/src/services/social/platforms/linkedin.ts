import { BadBodyError } from "../providers/types.js"
import { readLinkPreview, readPreviewPicture, webAddress } from "../link-preview.js"
import { LINKEDIN_MAX_PHOTOS } from "../post-rules.js"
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

/** Wait until an uploaded picture or video can be posted. */
async function untilReady(steps: PublishSteps, accessToken: string, kind: "images" | "videos", urn: string): Promise<void> {
  const asset = `${REST}/${kind}/${encodeURIComponent(urn)}`
  await steps.waitUntilReady({ state: "processing", waitMs: POLL_INTERVAL_MS }, async () =>
    assetState(await steps.jsonBefore(asset, { headers: headersFor(accessToken) })),
  )
}

/** Upload the post's picture or video and wait until it can be posted. Returns its URN. */
async function uploadMedia(steps: PublishSteps, accessToken: string, owner: string, request: PublishRequest): Promise<string> {
  const isVideo = request.action === "post-video"
  const media = await steps.download(request.mediaUrl ?? request.mediaItems?.[0]?.url, isVideo ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES)
  const urn = isVideo
    ? await uploadVideo(steps, accessToken, owner, media)
    : await uploadImage(steps, accessToken, owner, media)
  await untilReady(steps, accessToken, isVideo ? "videos" : "images", urn)
  return urn
}

/** Upload several pictures, one at a time, then wait for them all. Returns their URNs in order. */
async function uploadPictures(steps: PublishSteps, accessToken: string, owner: string, urls: readonly string[]): Promise<string[]> {
  const urns: string[] = []
  for (const url of urls) {
    urns.push(await uploadImage(steps, accessToken, owner, await steps.download(url, IMAGE_MAX_BYTES)))
  }
  for (const urn of urns) await untilReady(steps, accessToken, "images", urn)
  return urns
}

/** The picture of a link's card, uploaded. Undefined when there is none to show: the card goes out without it. */
async function uploadThumbnail(steps: PublishSteps, accessToken: string, owner: string, url: string | undefined): Promise<string | undefined> {
  if (!url) return undefined
  try {
    const media = await readPreviewPicture(url, steps.timeFor(UPLOAD_TIMEOUT_MS))
    if (!media) return undefined
    const urn = await uploadImage(steps, accessToken, owner, media)
    await untilReady(steps, accessToken, "images", urn)
    return urn
  } catch {
    return undefined
  }
}

/** The card of a link. LinkedIn does not read the page of a post made through its API. */
async function articleOf(steps: PublishSteps, accessToken: string, owner: string, linkUrl: string): Promise<Record<string, unknown>> {
  const page = webAddress(linkUrl)
  if (!page) throw new BadBodyError("The link of this LinkedIn post is not a web address.")
  const preview = await readLinkPreview(page, steps.timeFor(UPLOAD_TIMEOUT_MS))
  const thumbnail = await uploadThumbnail(steps, accessToken, owner, preview.pictureUrl)
  return {
    source: page.href,
    title: preview.title,
    ...(preview.description ? { description: preview.description } : {}),
    ...(thumbnail ? { thumbnail } : {}),
  }
}

/** What is shown with the text: pictures, a video, or a link's card on a post without media. */
async function contentOf(steps: PublishSteps, accessToken: string, author: string, request: PublishRequest): Promise<Record<string, unknown> | undefined> {
  if (request.action === "post-text") {
    return request.linkUrl ? { article: await articleOf(steps, accessToken, author, request.linkUrl) } : undefined
  }
  const items = request.mediaItems ?? []
  if (items.length <= 1) return { media: { id: await uploadMedia(steps, accessToken, author, request) } }
  if (request.action !== "post-image" || items.length > LINKEDIN_MAX_PHOTOS || items.some((item) => item.type !== "photo")) {
    throw new BadBodyError(`A post on LinkedIn can have up to ${LINKEDIN_MAX_PHOTOS} pictures, or one video.`)
  }
  const urns = await uploadPictures(steps, accessToken, author, items.map((item) => item.url))
  return { multiImage: { images: urns.map((id) => ({ id })) } }
}

/** The person whose account this is. */
function authorOf(metadata: Record<string, unknown>): string {
  const author = metadata.person_urn
  if (typeof author !== "string" || !author) {
    throw new BadBodyError("This LinkedIn connection is incomplete. Reconnect the account in Integrations.")
  }
  return author
}

export const linkedinPublisher: PlatformPublisher = {
  async publish(accessToken: string, request: PublishRequest, metadata: Record<string, unknown>): Promise<PublishResult> {
    const author = authorOf(metadata)
    const { action } = request
    if (action !== "post-text" && action !== "post-image" && action !== "post-video") {
      throw new BadBodyError(`LinkedIn does not support the action ${action}.`)
    }
    const text = request.caption?.trim() ?? ""
    if (action === "post-text" && !text) throw new BadBodyError("A LinkedIn text post needs text.")

    const steps = publishSteps(NETWORK, metadata)
    const content = await contentOf(steps, accessToken, author, request)
    const res = await steps.callToPost(`${REST}/posts`, {
      method: "POST",
      headers: headersFor(accessToken),
      body: JSON.stringify({
        author,
        commentary: linkedinText(text),
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(content ? { content } : {}),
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

  /** `postId` is the urn the post was created with (a share or a ugcPost), which is what `object` takes. */
  async comment(accessToken, { postId, text }, metadata) {
    const res = await publishSteps(NETWORK, metadata).callToPost(
      `${REST}/socialActions/${encodeURIComponent(postId)}/comments`,
      {
        method: "POST",
        headers: headersFor(accessToken),
        body: JSON.stringify({ actor: authorOf(metadata), object: postId, message: { text } }),
      },
      { what: "comment", forbidden: "LinkedIn did not let this app add the comment. The post itself is up: add the comment there yourself." },
    )
    const commentId = res.headers.get("x-restli-id")
    return { success: true, ...(commentId ? { platformPostId: commentId } : {}) }
  },
}
