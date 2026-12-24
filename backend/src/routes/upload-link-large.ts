/**
 * The large-upload lane for an MCP upload link: the upload page and the
 * upload widget (`request_*_upload`, `upload_*_widget`) send a long video or
 * audio file straight to storage in parts, as the editor does
 * (routes/large-upload.ts), without a signed-in session. The link is the auth.
 *
 *   POST /v1/upload-page/large/limits   { link }                                → { data: what GET /v1/uploads/limits answers, link: { stored } }
 *   POST /v1/upload-page/large/start    { link, filename, mimeType, sizeBytes } → { state, token, partSize, partUrls, received } | { state: "completed", data }
 *   POST /v1/upload-page/large/parts    { token }                               → { data: { state, … the parts storage holds } }
 *   POST /v1/upload-page/large/complete { token }                               → the link's own upload answer: { ok, url, bytes, mime, asset_id }
 *   POST /v1/upload-page/large/abort    { token } | { link }                    → { data: { aborted, state? } }
 *
 * The link token travels in the JSON body, never in the address, so it is
 * never in a request line or its log; the upload's own token likewise. Link
 * uploads count against the link owner's large-upload limits (open uploads and
 * starts an hour), like the owner's own.
 *
 * WHAT THE LINK ALREADY SAID. The tool that minted the link told the agent the
 * file's address and Media id before any byte was sent, so a file sent this way
 * is stored at the link's own key and recorded under the link's own Media id,
 * never at a place of the lane's choosing. The upload's token carries both
 * (signed), and `via: "upload-link"`: these routes take only such tokens, and
 * the signed-in routes refuse them.
 *
 * ONE FILE PER LINK. A link stores one file. A start claims the link (its
 * single-use mark, routes/upload-proxy.ts), writing its own owner value into
 * the mark (`largeUploadClaim`), which the upload's token carries as
 * `linkClaim`: only that upload's abort or refusal for good gives the link back
 * (compare-and-delete), so a stale abort or completion of an upload since
 * replaced never frees the mark a later upload holds. A start is refused
 * (`409 upload_in_progress`, asked again after `Retry-After`) while a
 * one-request upload's body is still arriving on the link (its in-flight lock,
 * lib/token-upload-inflight.ts); that check and the claim are two steps, so a
 * one-request upload that starts between them is refused at its own claim
 * (`409 token_already_used`) and never stores a second file. The page's
 * one-request upload (`POST /v1/upload-page/send`) may take over a link whose
 * only claim is a large upload still open (a tab closed mid-upload): it takes
 * that upload's completion claim (so the two never both run), takes the mark,
 * then aborts it (routes/upload-link-takeover.ts). A start that replaces
 * the open upload takes that upload's completion claim, then moves the mark to
 * its own, and only then aborts the old upload (its claim settled as refused)
 * and opens its own; a completion running, or a move that loses, refuses the
 * start with nothing touched. Every read and write of the mark here fails
 * closed: when Redis cannot answer, `503` with `Retry-After`, nothing opened
 * or aborted. A mark given back while a file is recorded for the link becomes
 * the one-request upload's (used), never unused. The
 * link's own key names its open upload in the lane's start-key store
 * (lib/large-upload-start-key.ts), in a key space of its own (`upload-link/…`:
 * a `/` no signed-in `Idempotency-Key` can hold): a start sent again with the
 * same file — a reloaded page, a retry whose answer was lost — gets the same
 * upload back with the parts storage already holds; a start with another file
 * replaces the open upload (the newest file wins until one is recorded). Once
 * a file is recorded, a start is `409 token_already_used`: a start carries no
 * bytes, so it cannot be told to be the same file (a complete asked again with
 * the upload's own token still answers its file). A cancelled
 * upload (`abort`, which also clears the key's entry) and one refused for good
 * (too long, unreadable) give the link back, so it can take another file. An
 * abort takes the upload's completion claim first (a completion running is
 * answered `completing`, nothing aborted) and settles it as refused, so a
 * later complete joins nothing. A Cancel pressed before the start answered
 * aborts by the link (`{ link }`, authorized as a start is): the open upload
 * named under the link's key, whose token holds the link's mark.
 *
 * AFTER THE LINK EXPIRES. An upload started within the link's hour may finish
 * after it: parts, complete and abort take the upload's own token (signed; it
 * carries the user, the file's key, its Media id and the link's id), which is
 * good for the part addresses' life plus an hour (seven hours from the start).
 * The mark a large upload takes lives twice as long as that token, so a completion
 * joins the parts only while the mark is still its upload's: an upload
 * replaced, given back or taken over (or a mark gone for any reason) is
 * refused before anything is joined.
 *
 * The rest is the lane's own, unchanged: the type and size checks the link's
 * kind takes, the storage check at start and the reservation at complete, the
 * account's open-upload and starts-an-hour limits, the length probe, and the
 * lane being closed while an upload policy is registered. Offered only while
 * the deployment sends large files through the lane on its own
 * (`LARGE_UPLOAD_AUTO`, `GET /v1/uploads/limits` `large.thresholdBytes`); off,
 * a link takes only what one request carries, as before.
 */
import { randomUUID } from "node:crypto"
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { sendInternalError } from "../lib/http-errors.js"
import { formatZodError } from "../lib/zod-error.js"
import {
  LargeUploadUnavailableError,
  abortLargeUpload,
  assertLargeUploadLaneOpen,
  listLargeUploadParts,
  isLargeUploadKind,
  largeUploadOrigin,
  largeUploadOriginNow,
  LARGE_UPLOAD_MAX_BYTES,
} from "../lib/large-upload-storage.js"
import { verifyLargeUploadToken, type LargeUploadTokenPayload } from "../lib/large-upload-token.js"
import { COMPLETE_BUDGETS, LINK_SPENT_CODE, type CompleteBudgets, type ClaimTiming } from "../lib/large-upload-complete.js"
import { MEDIA_TOO_LARGE_MESSAGE } from "../lib/media-import-length.js"
import { largeUploadThresholdBytes } from "../lib/upload-limits.js"
import { peekStartKey, releaseStartKey } from "../lib/large-upload-start-key.js"
import { claimCompletion, releaseClaim, settleClaim } from "../lib/large-upload-claim.js"
import { reopenShutReservation, releaseUnrecordedUpload } from "../lib/large-upload-release.js"
import { reopenUploadReservation } from "../lib/upload-storage-ledger.js"
import { releaseLargeUploadSlot } from "../lib/large-upload-slots.js"
import { isUploadLinkInFlight, uploadLinkId } from "../lib/token-upload-inflight.js"
import { uploadLinkRedis } from "../lib/upload-link-mark.js"
import { IDEMPOTENCY_EXPOSED_HEADERS, IDEMPOTENCY_TIMING, readKeyedUpload } from "../lib/upload-idempotency.js"
import {
  answerLargeUploadParts,
  busyBody,
  completeLargeUploadOnce,
  completing,
  isNoSuchUpload,
  LARGE_UPLOAD_TOKEN_TTL_MS,
  objectStored,
  redisErrorMessage,
  startKeyedLargeUpload,
  unavailableBody,
  type LargeUploadTarget,
  type ReplaceStep,
  type StartedFile,
} from "../lib/large-upload-start.js"
import { checkTokenUploadType } from "../utils/file-validation.js"
import {
  ONE_REQUEST_CLAIM,
  claimUploadTokenStrict,
  isLargeUploadClaim,
  largeUploadClaim,
  moveUploadTokenClaimStrict,
  readUploadTokenClaimStrict,
  releaseUploadTokenClaimStrict,
  tokenUploadRefusalBody,
  verifyUploadToken,
  type TokenPayload,
} from "./upload-proxy.js"
import { uploadLimits } from "./upload-limits.js"

/** `assets.source_detail`'s cap (lib/job-source.ts). */
const SOURCE_DETAIL_MAX = 80

const linkField = z.string().min(1).max(4096)
const limitsBody = z.object({ link: linkField })
const startBody = z.object({
  link: linkField,
  filename: z.string().trim().min(1).max(255),
  // The browser's type, which it leaves empty for some containers (Matroska, AVI): the type is then read from the
  // file's name, as the one-request upload reads it (`checkTokenUploadType`).
  mimeType: z.string().trim().max(255),
  sizeBytes: z.number().int().positive(),
})
const tokenBody = z.object({ token: z.string().min(1).max(4096) })
const abortBody = z.union([tokenBody.strict(), limitsBody.strict()])

const invalidLinkBody = { error: { code: "invalid_token", message: "Link expired or invalid." } }
const linkUsedBody = { error: { code: "token_already_used", message: "This upload link has already been used." } }
const notOfferedBody = {
  error: {
    code: "large_upload_unavailable",
    message: "Large uploads are not available for this link. Send a file within the upload's limit.",
  },
}

/** The link in a body, when it is a valid upload-page link that names its Media id; null otherwise. */
function readLink(link: string): (TokenPayload & { kind: "image" | "audio" | "video"; assetId: string }) | null {
  const payload = verifyUploadToken(link)
  if (!payload || payload.purpose !== "handoff" || !payload.kind || !payload.assetId) return null
  return payload as TokenPayload & { kind: "image" | "audio" | "video"; assetId: string }
}

/**
 * The start-key store's name for a link's open upload: the link's own id, never a value the caller chose, in a key
 * space a signed-in `Idempotency-Key` (`[A-Za-z0-9_.:-]`, lib/upload-idempotency.ts) can never reach: the `/`.
 */
function linkStartKey(linkId: string): string {
  return `upload-link/${linkId}`
}
export const startKeyOfLink = (link: TokenPayload & { assetId: string }) => linkStartKey(link.jti ?? link.assetId)

const linkBusyBody = {
  error: { code: "upload_in_progress", message: "This upload link is already receiving a file. Wait for that upload to finish." },
}

/** An upload link's upload token from a body (and the token itself), or the reply it was refused with. */
function readUploadToken(req: FastifyRequest, reply: FastifyReply): (LargeUploadTokenPayload & { readonly raw: string }) | null {
  const parsed = tokenBody.safeParse(req.body)
  if (!parsed.success) {
    void reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    return null
  }
  const payload = verifyLargeUploadToken(parsed.data.token)
  if (!payload || payload.via !== "upload-link" || !payload.assetId) {
    void reply.status(400).send({ error: { code: "invalid_token", message: "This upload is invalid or has expired. Start the upload again." } })
    return null
  }
  return { ...payload, raw: parsed.data.token }
}

/**
 * How long a large upload's mark lives: twice its token's life. The mark is written before the upload is opened and
 * its token signed (storage calls run in between), and a complete asked near the token's end must still find it.
 */
export const MARK_TTL_MS = 2 * LARGE_UPLOAD_TOKEN_TTL_MS
/** The one-request upload's mark, after a takeover: as long as any link lives. */
export const ONE_REQUEST_MARK_TTL_MS = 2 * 60 * 60 * 1000
/** How long a completion claim settled as refused is kept: longer than any upload token lives. */
export const SHUT_TTL_MS = LARGE_UPLOAD_TOKEN_TTL_MS + 60 * 60 * 1000

function retryLater(reply: FastifyReply, status: number, body: unknown): FastifyReply {
  return reply
    .status(status)
    .header("retry-after", String(IDEMPOTENCY_TIMING.retryAfterSec))
    .header("access-control-expose-headers", IDEMPOTENCY_EXPOSED_HEADERS)
    .send(body)
}

/** What a completion of an upload the link no longer belongs to answers. */
const shutBody = { error: { code: "upload_ended", message: "This upload was replaced or cancelled. Send the file again." } }
export const shutRecorded = { kind: "refused" as const, status: 409, body: shutBody }

/**
 * Give the link back (its single-use mark), so it can take another file: only while the mark is still `value`. A
 * link with a recorded file is never left looking unused: its mark becomes the one-request upload's (used) instead.
 * `recorded`, when the caller knows it (a start that wrote a fresh mark itself knows nothing can be recorded);
 * otherwise the database is asked, and when it cannot answer the mark is left as it is (`kept`): neither free nor
 * used, for a later request to decide. Throws when Redis cannot answer.
 */
async function giveLinkBack(userId: string, assetId: string, linkId: string, value: string, recorded?: boolean): Promise<"given" | "kept"> {
  let isRecorded = recorded
  if (isRecorded === undefined) {
    try {
      isRecorded = (await readKeyedUpload(userId, assetId)) !== null
    } catch {
      return "kept"
    }
  }
  if (isRecorded) await moveUploadTokenClaimStrict(linkId, value, ONE_REQUEST_CLAIM, ONE_REQUEST_MARK_TTL_MS)
  else await releaseUploadTokenClaimStrict(linkId, value)
  return "given"
}

/**
 * What became of an open upload whose completion this request holds: still `open` in storage, `gone` (aborted or
 * expired, nothing at its key), `recorded` (joined and recorded as the link's file), or `orphan`: joined by a
 * completion that stopped before recording it (an object at the key, no record; its storage reservation held).
 * Throws when storage or the database cannot say.
 */
async function uploadState(p: LargeUploadTokenPayload): Promise<"open" | "gone" | "recorded" | "orphan"> {
  const open = await listLargeUploadParts(p.key, p.uploadId).then(
    () => true,
    (err: unknown) => {
      if (isNoSuchUpload(err)) return false
      throw err
    },
  )
  if (open) return "open"
  if (!(await objectStored(p.key))) return "gone"
  return (await readKeyedUpload(p.userId, p.assetId!)) ? "recorded" : "orphan"
}

/**
 * {@link giveLinkBack} for an upload's own token: `given` (or nothing to give: `none`), or `kept` when Redis or the
 * database could not answer (the mark left as it is; the caller answers 503, and a retry gives it back).
 */
async function releaseLink(payload: LargeUploadTokenPayload): Promise<"given" | "kept" | "none"> {
  if (!payload.linkId || !payload.linkClaim || !payload.assetId) return "none"
  return giveLinkBack(payload.userId, payload.assetId, payload.linkId, payload.linkClaim).catch(() => "kept" as const)
}

/**
 * {@link releaseLink} after a refusal for good, unless the upload left a file joined and not recorded at the link's
 * key (its storage reservation may still be held): the link then stays the upload's (`held`), for the next start to
 * release the file. `kept` when Redis, storage or the database could not answer.
 */
async function releaseLinkUnlessUnfinished(payload: LargeUploadTokenPayload): Promise<"given" | "kept" | "none" | "held"> {
  let state: Awaited<ReturnType<typeof uploadState>>
  try {
    state = await uploadState(payload)
  } catch {
    return "kept"
  }
  return state === "orphan" ? "held" : releaseLink(payload)
}

/**
 * Joined by a completion that stopped before recording (see {@link uploadState}), and not released: the release
 * (lib/large-upload-release.ts) is not in the database yet, or failed. The object and its storage reservation then
 * stay as they are, and the link stays the upload's: the same file sent again finishes it, and a later start (or the
 * hourly cleanup) releases it.
 */
const unfinishedBody = {
  error: {
    code: "upload_unfinished",
    message: "The file sent earlier through this link was not finished. Send the same file again to finish it.",
  },
}

/**
 * Shut an upload's completion: take its completion claim. `claimed` (with the owner, to settle or release it);
 * `recorded` when it already ended (joined and recorded, or refused: nothing to shut); `busy` while a completion
 * runs. Throws when Redis cannot answer.
 */
export async function shutCompletion(
  uploadId: string,
): Promise<{ kind: "claimed"; owner: string } | { kind: "recorded"; done: boolean; spent: boolean } | { kind: "busy" }> {
  const claim = await claimCompletion(uploadId)
  if (claim.kind === "claimed") return { kind: "claimed", owner: claim.owner }
  if (claim.kind === "busy") return { kind: "busy" }
  return { kind: "recorded", done: claim.kind === "done", spent: claim.kind === "refused" && isSpent(claim.body) }
}

/** Whether a refusal is the one a replace, a cancel or a takeover settles an upload's completion with. */
function isShut(body: unknown): boolean {
  return (body as { error?: { code?: unknown } } | null)?.error?.code === shutBody.error.code
}

/** Whether a refusal says the link can take no other file (its Media id's storage was given up). */
function isSpent(body: unknown): boolean {
  return (body as { error?: { code?: unknown } } | null)?.error?.code === LINK_SPENT_CODE
}
const linkSpentBody = {
  error: { code: LINK_SPENT_CODE, message: "This upload link can no longer take a file. Ask the assistant for a new upload link." },
}

const completingBody = { error: { code: "upload_completing", message: "This upload is already being completed. Ask again in a moment." } }

/**
 * A link whose last upload was given up (`upload_link_spent`: its storage returned, so nothing could be recorded under
 * the link's Media id) takes a file again once that upload's returned reservation is removed (migration 988): only for
 * that upload, whose completion has ended, and only while no Media row has the id. `reopened` when the link may go
 * on; `spent` when it may not (a Media row, another upload's row, or the database without the function). Throws when
 * the database cannot answer.
 */
export async function reopenSpentLink(old: LargeUploadTokenPayload): Promise<"reopened" | "spent"> {
  if (!old.assetId) return "spent"
  const answer = await reopenUploadReservation(old.userId, old.assetId, old.uploadId)
  return answer === "reopened" || answer === "none" ? "reopened" : "spent"
}

/**
 * A start's replacement of the link's open upload (`old`, held under the mark `held`) by its own (`mark`): the old
 * upload's completion is shut, then the mark moves, and only then (`drop`) is the old upload aborted and its slot
 * freed. A completion running (or recorded as a file) refuses the start with nothing touched; a mark that changed
 * meanwhile gives the completion claim back and refuses. An old upload given up for good (`upload_link_spent`) is
 * reopened first ({@link reopenSpentLink}). A file the old upload joined and never recorded (an object at the link's
 * key, no record) is released before the mark moves (lib/large-upload-release.ts: its reservation given back once,
 * the file deleted): the newest file sent to a link wins until one is recorded. Where it cannot be released (the
 * database without the release, or a failure), the start is refused as unfinished and nothing is touched. `undo`,
 * when the start then cannot take the key, moves the mark back and gives the claim back.
 */
async function replaceLinkUpload(
  linkId: string,
  held: string,
  mark: string,
  old: LargeUploadTokenPayload | null,
  onMoved: () => void,
  log: FastifyBaseLogger,
): Promise<ReplaceStep> {
  let owner: string | null = null
  if (old) {
    const shut = await shutCompletion(old.uploadId)
    if (shut.kind === "busy") return { kind: "refuse", status: 409, body: completingBody, retryAfterSec: IDEMPOTENCY_TIMING.retryAfterSec }
    if (shut.kind === "recorded" && shut.done) return { kind: "refuse", status: 409, body: linkUsedBody }
    if (shut.kind === "recorded" && shut.spent && (await reopenSpentLink(old)) === "spent") return { kind: "refuse", status: 409, body: linkSpentBody }
    if (shut.kind === "claimed") owner = shut.owner
  }
  const giveBack = async () => {
    if (old && owner) await releaseClaim(old.uploadId, owner).catch(() => undefined)
  }
  let moved: boolean
  try {
    // Only an upload that still holds the link's mark is asked what storage holds at the link's key (the key and
    // the Media id are the link's, shared by every upload on it). Its completion is shut (claimed here, or settled):
    // none runs. Recorded refuses as used; joined and not recorded is released, or refuses as unfinished.
    const state = old && old.linkClaim === held ? await uploadState(old) : "open"
    if (state === "recorded") {
      await giveBack()
      return { kind: "refuse", status: 409, body: linkUsedBody }
    }
    if (state === "orphan") {
      const released = await releaseUnrecordedUpload(
        { userId: old!.userId, assetId: old!.assetId!, key: old!.key, uploadId: old!.uploadId, file: { sizeBytes: old!.sizeBytes, tag: old!.objectTag ?? null } },
        log,
      )
      if (released !== "released") {
        await giveBack()
        return { kind: "refuse", status: 409, body: released === "recorded" ? linkUsedBody : unfinishedBody }
      }
    }
    moved = await moveUploadTokenClaimStrict(linkId, held, mark, MARK_TTL_MS)
  } catch (err) {
    await giveBack()
    throw err
  }
  if (!moved) {
    // Another start moved it first: asked again, never "used".
    await giveBack()
    return { kind: "refuse", status: 409, body: linkBusyBody, retryAfterSec: IDEMPOTENCY_TIMING.retryAfterSec }
  }
  onMoved()
  return {
    kind: "ok",
    drop: async () => {
      if (!old) return
      const settled = owner ? await settleClaim(old.uploadId, owner, shutRecorded, SHUT_TTL_MS).catch(() => false) : true
      await abortLargeUpload(old.key, old.uploadId).catch(() => undefined)
      await releaseLargeUploadSlot(old.userId, old.key)
      // A reservation an earlier upload left returned under the link's Media id (its file released, here or before)
      // is removed once that upload is shut, so the link's next file is recorded whichever way it is sent (a
      // one-request upload writes no reservation of its own). Best-effort: a later start or takeover asks again.
      if (settled && old.assetId) await reopenShutReservation(old.userId, old.assetId, log, { upload: old.uploadId })
    },
    undo: async () => {
      await moveUploadTokenClaimStrict(linkId, mark, held, MARK_TTL_MS).catch(() => undefined)
      await giveBack()
    },
  }
}

/**
 * Cancel a link's upload, exclusive with its completion: the completion claim is taken first (a completion running
 * answers `completing`, one that ended answers its state, nothing aborted). An upload that no longer holds the
 * link's mark only has its own multipart upload aborted and its claim settled: the link's key, Media id, slot and
 * mark belong to the upload that holds it now. One that holds it is asked what storage holds: still open, it is
 * aborted; a file recorded after all answers `completed`; parts joined and not recorded answer `unfinished`, nothing
 * touched (the same file sent again finishes them). Then the link is given back (never while a file is recorded for
 * it), the claim settled as refused (a later `/complete` joins nothing), the slot freed and the key's entry dropped
 * (only while it still names this upload). `retry` when the link could not be given back (Redis or the database did
 * not answer): the claim is given back and nothing else changed, for the abort to be asked again. Throws when Redis,
 * storage or the database cannot answer, before anything is aborted.
 */
async function abortLinkUpload(
  payload: LargeUploadTokenPayload,
  token: string,
  log: FastifyBaseLogger,
): Promise<{ data: Record<string, unknown> } | { retry: true }> {
  const shut = await shutCompletion(payload.uploadId)
  if (shut.kind === "busy") return { data: { aborted: false, state: "completing" } }
  if (shut.kind === "recorded") return { data: { aborted: false, state: shut.done ? "completed" : "refused" } }
  const owner = shut.owner
  const giveBack = () => releaseClaim(payload.uploadId, owner).catch(() => undefined)
  const abortOwn = async (): Promise<boolean> => {
    try {
      await abortLargeUpload(payload.key, payload.uploadId)
      return true
    } catch (err) {
      // Best-effort: storage's expiry rule removes an upload left open.
      log.warn(`[upload-link-large] abort failed: ${(err as Error)?.name ?? "error"}`)
      return false
    }
  }
  let holds: boolean
  try {
    holds = !!payload.linkId && !!payload.linkClaim && (await readUploadTokenClaimStrict(payload.linkId)) === payload.linkClaim
  } catch (err) {
    await giveBack()
    throw err
  }
  if (!holds) {
    const aborted = await abortOwn()
    await settleClaim(payload.uploadId, owner, shutRecorded, SHUT_TTL_MS).catch(() => undefined)
    return { data: { aborted } }
  }
  let state: Awaited<ReturnType<typeof uploadState>>
  try {
    state = await uploadState(payload)
  } catch (err) {
    await giveBack()
    throw err
  }
  if (state === "recorded") {
    // A completion recorded it and stopped before settling: a repeat of the complete answers the file.
    await giveBack()
    return { data: { aborted: false, state: "completed" } }
  }
  if (state === "orphan") {
    // Joined by a completion that stopped before recording: cancelled, so released (its reservation given back once,
    // the file deleted). Where it cannot be, nothing is touched and the same file sent again finishes it.
    const released = await releaseUnrecordedUpload(
      { userId: payload.userId, assetId: payload.assetId!, key: payload.key, uploadId: payload.uploadId, file: { sizeBytes: payload.sizeBytes, tag: payload.objectTag ?? null } },
      log,
    )
    if (released !== "released") {
      await giveBack()
      return { data: { aborted: false, state: released === "recorded" ? "completed" : "unfinished" } }
    }
  }
  const aborted = state === "open" ? await abortOwn() : true
  // The slot first, while the mark is still this upload's (once the link is given back, a new start may take a slot
  // for the same key).
  await releaseLargeUploadSlot(payload.userId, payload.key).catch(() => undefined)
  if ((await releaseLink(payload)) === "kept") {
    await giveBack()
    return { retry: true }
  }
  const settled = await settleClaim(payload.uploadId, owner, shutRecorded, SHUT_TTL_MS).catch(() => false)
  // A reservation left returned under the link's Media id (this upload's file released above, or an earlier
  // upload's): once its upload's completion is settled (it can never record), the reservation is removed, so any
  // later upload on the link (a one-request one included) can be recorded under the link's Media id.
  if (settled && payload.assetId) await reopenShutReservation(payload.userId, payload.assetId, log, { upload: payload.uploadId })
  if (payload.linkId) await releaseStartKey(payload.userId, linkStartKey(payload.linkId), token).catch(() => undefined)
  return { data: { aborted } }
}

/**
 * Before a link upload's parts are joined (its completion claim held): the link's mark must still be this upload's.
 * The mark lives as long as the upload's token, so a missing mark is never this upload's: given back, replaced, or
 * taken over.
 */
async function linkStillThisUploads(payload: LargeUploadTokenPayload): Promise<{ status: number; body: unknown } | null> {
  if (!payload.linkId || !payload.linkClaim) return { status: 409, body: shutBody }
  let mark: string | null
  try {
    mark = await readUploadTokenClaimStrict(payload.linkId)
  } catch {
    // Redis cannot say: nothing is joined, the completion claim is given back, and the complete is asked again.
    return { status: 503, body: busyBody }
  }
  // Replaced by another upload, cancelled, or taken over: this upload ended (whatever the link now holds).
  return mark === payload.linkClaim ? null : { status: 409, body: shutBody }
}

/** The link's own answer for a stored file (`POST /v1/upload-page/:token`'s shape). */
function linkAnswer(data: { url: string; sizeBytes: number; mimeType: string; assetId: string | null }, assetId: string) {
  return { ok: true, url: data.url, bytes: data.sizeBytes, mime: data.mimeType, asset_id: data.assetId ?? assetId }
}

export interface UploadLinkLargeRoutesOptions {
  /** `/complete`'s time budgets (tests pass small ones). */
  readonly budgets?: CompleteBudgets
  /** The running claim's life and renewal (tests pass short ones). */
  readonly claimTiming?: ClaimTiming
}

export async function uploadLinkLargeRoutes(app: FastifyInstance, opts: UploadLinkLargeRoutesOptions = {}): Promise<void> {
  const budgets = opts.budgets ?? COMPLETE_BUDGETS
  // Read the parts' origin now, so the upload widget's Content-Security-Policy can name it from the first MCP
  // session on (lib/mcp/widgets/registrar.ts asks for it without waiting).
  largeUploadOriginNow()

  // What the link's page and widget check a file against before they send it: the same answer as GET /v1/uploads/limits.
  app.post("/v1/upload-page/large/limits", async (req, reply) => {
    const parsed = limitsBody.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    const link = readLink(parsed.data.link)
    if (!link) return reply.status(403).send(invalidLinkBody)
    const limits = uploadLimits(await largeUploadOrigin())
    // Whether the link already stored its file: a tab reopened after its upload ended says so, and nothing else (the
    // file's address and id stay out of it). Unknown when the database cannot answer: left out.
    const stored = await readKeyedUpload(link.userId, link.assetId).then(
      (r) => r !== null,
      () => null,
    )
    return reply
      .header("Cache-Control", "private, no-store")
      .send(stored === null ? limits : { data: { ...limits.data, link: { stored } } })
  })

  app.post("/v1/upload-page/large/start", async (req, reply) => {
    const parsed = startBody.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    const link = readLink(parsed.data.link)
    if (!link) return reply.status(403).send(invalidLinkBody)
    const kind = link.kind
    if (!isLargeUploadKind(kind)) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Large uploads take video and audio files only." } })
    }
    if (largeUploadThresholdBytes() === null) return reply.status(409).send(notOfferedBody)
    try {
      assertLargeUploadLaneOpen()
    } catch (err) {
      if (err instanceof LargeUploadUnavailableError) return reply.status(409).send(unavailableBody(err))
      throw err
    }
    const { filename, sizeBytes } = parsed.data
    if (sizeBytes > LARGE_UPLOAD_MAX_BYTES) {
      return reply.status(422).send({ error: { code: "media_too_large", message: MEDIA_TOO_LARGE_MESSAGE } })
    }
    // The types the link's kind takes, read as its one-request upload reads them.
    const type = checkTokenUploadType(kind, parsed.data.mimeType, filename)
    if (!type.ok) return reply.status(type.status).send(tokenUploadRefusalBody(type))

    const userId = link.userId
    const file: StartedFile = { filename, mimeType: type.mime, category: kind, sizeBytes }
    const startKey = startKeyOfLink(link)

    const linkId = link.jti
    if (!linkId) return reply.status(409).send(notOfferedBody)

    // Every read and write of the link's mark below fails closed: without Redis nothing is opened or dropped.
    try {
      // A one-request upload arriving on the link right now: asked again once it has finished (its file, or its
      // refusal that leaves the link usable, then answers).
      if (await isUploadLinkInFlight(uploadLinkId(parsed.data.link, linkId), await uploadLinkRedis())) return retryLater(reply, 409, linkBusyBody)

      // The link's single-use mark, written with this start's own value and living as long as the upload's token
      // (an upload started within the link's hour may finish after it). Already set: by this lane (its open upload is
      // named under the link's key, and the start goes on to answer it, or to replace it with another file), or by
      // the one-request upload (the link is used).
      const mark = largeUploadClaim(randomUUID())
      const claimed = await claimUploadTokenStrict(linkId, mark, MARK_TTL_MS)
      let current: string | null = null
      if (!claimed) {
        current = await readUploadTokenClaimStrict(linkId)
        // A file is recorded: a start sends no bytes, so it cannot be told to be the same file, and is refused.
        // The one-request upload's: "used" only when a file is recorded; otherwise its file is still arriving.
        if (!isLargeUploadClaim(current)) {
          if (await readKeyedUpload(link.userId, link.assetId)) return reply.status(409).send(linkUsedBody)
          return retryLater(reply, 409, linkBusyBody)
        }
      }
      const held = current
      // Whether the mark is this start's: written above, or moved to it from the upload it replaces.
      let owns = claimed
      const target: LargeUploadTarget = {
        assetId: link.assetId,
        objectKey: link.key,
        tokenExtras: {
          via: "upload-link",
          ...(link.client ? { client: link.client.slice(0, SOURCE_DETAIL_MAX) } : {}),
          linkId,
          linkClaim: mark,
        },
        otherFile: "replace",
        busyRetryAfter: true,
        // Answered again only while the upload still holds the link's mark; any other goes through a replace.
        mayResume: async (open: LargeUploadTokenPayload) => open.linkClaim !== undefined && open.linkClaim === held,
        usedAnswer: () => ({ status: 409, body: linkUsedBody }),
        recordedIsUsed: true,
        // The upload the key names is replaced (another file, or one that could not go on): its completion is shut
        // first, then the mark moves to this start, and only then is the old upload dropped. A completion running,
        // or a mark that changed meanwhile, refuses this start with nothing touched.
        ...(held !== null ? { replaceOld: (old: LargeUploadTokenPayload | null) => replaceLinkUpload(linkId, held, mark, old, () => { owns = true }, req.log) } : {}),
        // No upload named under the key, and the mark is another large upload's (left with nothing open): the mark
        // moves to this start before anything is opened. Lost: refused, nothing opened.
        ...(held !== null
          ? {
              beforeCreate: async () => {
                if (owns) return true
                owns = await moveUploadTokenClaimStrict(linkId, held, mark, MARK_TTL_MS)
                // Lost: another start moved it first, asked again (never "used").
                return owns || { kind: "refuse" as const, status: 409, body: linkBusyBody, retryAfterSec: IDEMPOTENCY_TIMING.retryAfterSec }
              },
            }
          : {}),
      }
      const answered = await startKeyedLargeUpload(req, reply, link.userId, file, startKey, target)
      // Nothing opened (storage full, the account's limits, the lane closed): the link is given back, only while the
      // mark is still this start's, and never while a file is recorded for it.
      // A mark this request wrote itself (`claimed`) was fresh: nothing can be recorded under it, so it is released
      // without asking the database. A mark moved here from another upload is given back only once the database says
      // whether a file is recorded; when it cannot, the mark is left as it is for a later request to decide.
      if (owns && reply.statusCode !== 200) await giveLinkBack(link.userId, link.assetId, linkId, mark, claimed ? false : undefined).catch(() => undefined)
      return answered
    } catch (err) {
      if (reply.sent) throw err
      req.log.warn(`[upload-link-large] the link's mark could not be read or written: ${redisErrorMessage(err)}`)
      return retryLater(reply, 503, busyBody)
    }
  })

  app.post("/v1/upload-page/large/parts", async (req, reply) => {
    const payload = readUploadToken(req, reply)
    if (!payload) return reply
    return answerLargeUploadParts(req, reply, payload)
  })

  app.post("/v1/upload-page/large/complete", async (req, reply) => {
    const startedAt = Date.now()
    const payload = readUploadToken(req, reply)
    if (!payload) return reply
    const answer = await completeLargeUploadOnce(req, {
      payload,
      userId: payload.userId,
      sourceColumns: { source: "mcp", source_detail: payload.client ? payload.client.slice(0, SOURCE_DETAIL_MAX) : null },
      startedAt,
      budgets,
      ...(opts.claimTiming ? { claimTiming: opts.claimTiming } : {}),
      mayJoin: () => linkStillThisUploads(payload),
      // The link's mark still this upload's: every other upload under its Media id was replaced.
      isCurrent: async () => {
        const refusal = await linkStillThisUploads(payload)
        return refusal === null ? "current" : refusal.status === 503 ? "unknown" : "not"
      },
    })
    if (answer.kind === "done") return reply.send(linkAnswer(answer.data, payload.assetId!))
    if (answer.kind === "completing") return completing(reply)
    // Redis could not take the completion claim: nothing was done, asked again later.
    if (answer.kind === "failed" && answer.claimUnavailable) return retryLater(reply, 503, busyBody)
    if (answer.kind === "failed") return sendInternalError(reply, req, answer.err, "Failed to complete the upload")
    // The link's mark, or its record right before the join, could not be read (nothing joined): asked again later.
    if (answer.status === 503) return retryLater(reply, 503, answer.body)
    // Refused for good (too long, unreadable, …): nothing was kept, and the link can take another file.
    // The link given back only once Redis and the database answer; until then the complete is asked again (its
    // settled claim answers the same refusal, and gives the link back then).
    // Not given back: a link whose last upload was given up (`upload_link_spent`: the next start reopens it); an
    // upload ended by a replace, a cancel or a takeover (`upload_ended`: what ended it owns the link now); and a file
    // joined and kept unrecorded (the next start releases it). A request that does not hold the completion never gets
    // here: it is answered `upload_completing`.
    if (answer.ended && !isSpent(answer.body) && !isShut(answer.body)) {
      // A reservation this upload left returned (its file released after its record failed) is removed first, once
      // its completion is settled, so the link's next file records under the link's id however it is sent.
      if (payload.assetId) await reopenShutReservation(payload.userId, payload.assetId, req.log, { upload: payload.uploadId })
      if ((await releaseLinkUnlessUnfinished(payload)) === "kept") return retryLater(reply, 503, busyBody)
    }
    return reply.status(answer.status).send(answer.body)
  })

  app.post("/v1/upload-page/large/abort", async (req, reply) => {
    const parsed = abortBody.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    try {
      if ("token" in parsed.data) {
        const payload = verifyLargeUploadToken(parsed.data.token)
        if (!payload || payload.via !== "upload-link" || !payload.assetId) {
          return reply.status(400).send({ error: { code: "invalid_token", message: "This upload is invalid or has expired. Start the upload again." } })
        }
        const done = await abortLinkUpload(payload, parsed.data.token, req.log)
        return "retry" in done ? retryLater(reply, 503, busyBody) : reply.send(done)
      }
      // By the link (a Cancel pressed while the start was answering, so the tab holds no upload token): the link's
      // open upload, named under its key, whose token holds the link's mark. Authorized as a start is.
      const link = readLink(parsed.data.link)
      if (!link || !link.jti) return reply.status(403).send(invalidLinkBody)
      const held = await peekStartKey(link.userId, startKeyOfLink(link))
      if (held?.kind === "starting") return retryLater(reply, 409, linkBusyBody)
      if (held?.kind !== "open") return reply.send({ data: { aborted: false, state: "none" } })
      const named = verifyLargeUploadToken(held.token)
      const mark = await readUploadTokenClaimStrict(link.jti)
      if (!named || named.userId !== link.userId || named.linkId !== link.jti || named.linkClaim !== mark) {
        return reply.send({ data: { aborted: false, state: "none" } })
      }
      const done = await abortLinkUpload(named, held.token, req.log)
      return "retry" in done ? retryLater(reply, 503, busyBody) : reply.send(done)
    } catch (err) {
      if (reply.sent) throw err
      req.log.warn(`[upload-link-large] the upload could not be cancelled: ${redisErrorMessage(err)}`)
      return retryLater(reply, 503, busyBody)
    }
  })
}
