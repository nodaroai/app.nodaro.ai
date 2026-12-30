import type { BillingContext } from "../../lib/billing-context.js"
import { supabase } from "../../lib/supabase.js"
import { markReconnectNeeded, usableAccessToken } from "./connection-token.js"
import { FIRST_COMMENT_ACTION } from "./actions.js"
import { decryptToken } from "./encryption.js"
import { discardPhotoCopies, fitRequestPhotos } from "./photo-fit.js"
import type { PublishRequest, SubmissionHooks } from "./platforms/index.js"
import { getProvider } from "./providers/registry.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "./providers/types.js"
import { isTiktokPhotoPost, tiktokPhotoCopies, tiktokPhotoUrls } from "./tiktok-photos.js"
import { tiktokPlanProblem } from "./tiktok-plan.js"

/**
 * The ONE publish executor — shared by the synchronous
 * `POST /v1/social/publish` route and the scheduled-publish worker, so both
 * paths get identical token-refresh, reconnect-surfacing, and typed-error
 * semantics.
 *
 * Typed outcomes (callers map these to HTTP codes / retry policy):
 * - NotConnectedError    — no matching connection row.               No retry.
 * - RefreshTokenError    — token expired and could not self-heal
 *                          (`code` = "token_expired" | "refresh_failed").
 *                          Marks `reconnect_needed` for providers whose
 *                          tokens can't refresh (Meta family).        No retry.
 * - BadBodyError         — the platform DEFINITIVELY rejected the
 *                          content (publisher returned success:false, or the
 *                          publisher threw it). No retry.
 * - NotPublishedError    — the publisher PROVED nothing was posted and the
 *                          cause is transient (Instagram's container phase +
 *                          its 9007 rejection, or a photo re-encoded to fit
 *                          the network's limit that could not be stored).
 *                          Definite AND retryable.
 * - UnknownOutcomeError  — the provider call was already in flight when it
 *                          failed (throw/timeout): the platform MAY have
 *                          accepted the post. NEVER blind-retry these — a
 *                          duplicate post is user-visible. Surfaced for
 *                          manual retry.
 * - anything else        — failed BEFORE the provider call (DB/media/etc.):
 *                          safe to retry.
 */

export class NotConnectedError extends Error {}

export class UnknownOutcomeError extends Error {
  constructor(message: string, readonly causeErr?: unknown) {
    super(message)
  }
}

export interface SocialConnectionRow {
  id: string
  user_id: string
  platform: string
  access_token_encrypted: string
  refresh_token_encrypted: string | null
  token_expires_at: string | null
  metadata: Record<string, unknown> | null
}

export interface ExecutePublishInput {
  userId: string
  platform: string
  connectionId?: string
  request: PublishRequest
  /**
   * Only with the internal first-comment action: the network's id of the post
   * the request's `caption` goes under.
   */
  commentOn?: string
  /** Per-request metadata merged over the connection's (e.g. telegram chatId/parseMode). */
  extraMetadata?: Record<string, unknown>
  /**
   * The job this publish runs under: a photo re-encoded to fit the network's
   * byte limit is stored in its scratch folder (`photo-fit.ts`).
   */
  jobId: string
  /** Who pays for this publish; absent = the user. Decides whether the plan allows a TikTok post. */
  billingContext?: BillingContext
  /** A scheduled post: its account was judged when it was scheduled. */
  accountChecked?: boolean
}

/** The deadline a caller that must answer an open request set (`publishDeadlineMs`), if any. */
function publishDeadlineOf(metadata: Record<string, unknown>): number | undefined {
  const v = metadata.publishDeadlineMs
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined
}

export interface ExecutePublishSuccess {
  connectionId: string
  platformPostId?: string
  platformPostUrl?: string
  /** Taken by the network, which was still processing it (TikTok). */
  processing?: boolean
  /** The post is out, but not all that was asked for (a thumbnail YouTube refused). */
  warning?: string
}

/**
 * Which account to publish to when the node names none.
 *
 * Chosen in JS rather than by `.order("is_default")`, and that is not a style
 * preference: migrations apply on push to `main` while staging shares the
 * production database, so between a merge and the promotion this code runs
 * against a table without the column. A SQL order on a column that does not
 * exist is an error on EVERY publish; reading a missing field is just
 * `undefined`.
 *
 * Oldest-first is the tiebreak, and it replaces something worse: the previous
 * `limit(1)` had no ordering at all, so a user holding two accounts on one
 * platform published to an arbitrary one — a real bug, independent of any of
 * this.
 */
export function pickDefaultConnection(rows: readonly SocialConnectionRow[]): SocialConnectionRow | undefined {
  if (rows.length === 0) return undefined
  const chosen = rows.find((row) => (row as { is_default?: boolean }).is_default === true)
  if (chosen) return chosen
  // `created_at` is on the table but not on the narrowed row type; read it
  // structurally rather than widening a type the rest of this file relies on.
  const at = (row: SocialConnectionRow) => String((row as { created_at?: string }).created_at ?? "")
  return [...rows].sort((a, b) => at(a).localeCompare(at(b)))[0]
}

export async function executePublish(input: ExecutePublishInput): Promise<ExecutePublishSuccess> {
  const provider = getProvider(input.platform)
  if (!provider) throw new NotConnectedError(`Unknown platform ${input.platform}`)

  // A first comment goes out under its post or not at all, never as a post.
  const isComment = input.request.action === FIRST_COMMENT_ACTION
  const comment = { postId: input.commentOn ?? "", text: input.request.caption?.trim() ?? "" }
  if (isComment && (!provider.publisher.comment || !comment.postId || !comment.text)) {
    throw new BadBodyError("This comment has no post to go under. Nothing was sent.")
  }

  // Load connection — by id if named, otherwise the user's default for this
  // platform. "Named none" is not an oversight: the Copilot is forbidden to
  // write a destination, so a node it built says which platform and leaves the
  // account to the user. This is where that choice is honoured.
  let query = supabase
    .from("social_connections")
    .select("*")
    .eq("user_id", input.userId)
    .eq("platform", input.platform)
  if (input.connectionId) query = query.eq("id", input.connectionId)
  const { data: rows, error: connErr } = await query
  const connection = input.connectionId
    ? ((rows?.[0] as SocialConnectionRow | undefined) ?? undefined)
    : pickDefaultConnection((rows ?? []) as SocialConnectionRow[])
  if (connErr || !connection) {
    throw new NotConnectedError(
      `No ${input.platform} account connected. Please connect in Settings > Integrations.`,
    )
  }

  // Not for a post an earlier attempt already sent: that one is only followed.
  const newTiktokPost = input.platform === "tiktok" && !input.extraMetadata?.submittedPostId
  if (newTiktokPost) {
    const pictureUrls = tiktokPhotoUrls(input.request)
    const problem = await tiktokPlanProblem({
      userId: input.userId,
      billingContext: input.billingContext,
      mediaUrl: input.request.mediaUrl,
      ...(pictureUrls.length > 0 ? { pictureUrls } : {}),
      accountChecked: input.accountChecked,
    })
    if (problem) throw new BadBodyError(problem)
  }

  // Refreshed first when it has expired (connection-token.ts).
  const accessToken = await usableAccessToken(connection, provider)

  // Connection metadata (+ decrypted page token) + per-request extras.
  const metadata: Record<string, unknown> = { ...(connection.metadata ?? {}) }
  if (metadata.page_access_token && typeof metadata.page_access_token === "string") {
    metadata.page_access_token = decryptToken(metadata.page_access_token)
  }
  Object.assign(metadata, input.extraMetadata ?? {})

  // Photos over the network's byte limit are re-encoded to fit, BEFORE the
  // provider call: a failure here sent nothing, so it is never "unknown".
  const fitOptions = { deadlineMs: publishDeadlineOf(metadata) }
  const fitted = newTiktokPost && isTiktokPhotoPost(input.request)
    ? await tiktokPhotoCopies(input.request, input.jobId, fitOptions)
    : await fitRequestPhotos(input.request, provider.photoMaxBytes, input.jobId, fitOptions)

  // Recorded before the comment is sent, so a run cut off after this never sends it again.
  if (isComment) await (metadata as SubmissionHooks).onSending?.()

  // The provider call. From here on a failure is an UNKNOWN outcome — the
  // platform may have accepted the post before the error surfaced.
  let result
  // Whether the network may still download the copies: TikTok does so after it took the post.
  let copiesInUse = false
  try {
    result = isComment
      ? await provider.publisher.comment!(accessToken, comment, metadata)
      : await provider.publisher.publish(accessToken, fitted.request, metadata)
    copiesInUse = result.processing === true
  } catch (err) {
    // A publisher that already CLASSIFIED its failure knows more than this
    // catch does — rethrow untouched. Wrapping a proven non-publish as
    // "MAY have been published" both misinforms the user and suppresses a
    // retry that is provably duplicate-free.
    if (err instanceof NotPublishedError || err instanceof BadBodyError) throw err
    // The network refused the sign-in itself, before taking the post.
    if (err instanceof RefreshTokenError) {
      await markReconnectNeeded(connection.id, true)
      throw err
    }
    copiesInUse = newTiktokPost
    const msg = err instanceof Error ? err.message : "Publish failed"
    if (isComment) throw new UnknownOutcomeError(`The comment MAY have been added, so it is not sent again. Check the post: ${msg}`, err)
    throw new UnknownOutcomeError(`Publish outcome unknown — the post MAY have been published: ${msg}`, err)
  } finally {
    // The network fetched the copy during the call; nothing reads it after,
    // unless it is still processing: the daily age sweep deletes those.
    // Not awaited: the answer for a post that went out never waits on storage
    // (it never throws, and the daily age sweep backs it up).
    if (!copiesInUse) void discardPhotoCopies(fitted.copies, input.jobId)
  }

  if (!result.success) {
    // Application-level rejection reported by the platform — definitive, permanent.
    throw new BadBodyError(result.error ?? "Publish failed")
  }

  return {
    connectionId: connection.id,
    platformPostId: result.platformPostId,
    platformPostUrl: result.platformPostUrl,
    ...(result.processing ? { processing: true } : {}),
    ...(result.warning ? { warning: result.warning } : {}),
  }
}
