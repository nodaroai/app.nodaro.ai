/**
 * `add_media`: an agent's files from the person's Media, added to the editor
 * by this tab.
 *
 * Each file is fetched here over https (its bytes never pass through the
 * server's relay) and imported with the editor's own import
 * (`NODARO_IMPORT_FILES`) under a fresh `ref`, with `source: { assetUrl,
 * assetId }` so the page saves it by its address. Files go one at a time
 * (each up to `MAX_MEDIA_BYTES`). Every change of a file's state is posted
 * (`/media`), which the agent reads in the session. Disconnect, the session's
 * end or the panel going away stops the fetch and the wait for the import, and
 * no further file is started.
 *
 * When `place` was asked and every file arrived, they are placed one after
 * another from `atSeconds` as ONE batch (one undo entry, kept as the agent's),
 * on the timeline revision read just before (a change by the person in
 * between refuses it): on `trackId` when one was named, else by the editor's
 * own track rule, with `newTrack` on the first file. An editor that keeps the
 * deadline (`agent-deadline`) is handed it and places nothing after it; any
 * other is asked only with enough of the time left for the edit to be likely
 * to land within it (it may first wait up to 15 s for the person to let go of
 * a drag). Otherwise the files are only added, and the answer says so. When
 * the time runs out first, the agent is answered at once with each file's state; the
 * import goes on and is reported, and nothing is ever placed after that
 * answer (the agent places the files itself with `placeMedia { ref }`).
 * Placing waits for an agent's Edit with AI run to reach a safe point
 * (`run/gate.ts`); when none comes in time the files are only added.
 *
 * A video added here is kept on the page's run port (its media id, address and
 * name), so an agent can ask for a run on it: an agent never gives an address.
 */
import { EditorLinkError } from "../editor-link"
import { landEdit, logEdit, playEdit } from "./agent-edit-show"
import type { MediaItemState } from "./agent-api"
import {
  commitByOf,
  fail,
  filedAgentOf,
  holdForRun,
  isRecord,
  keepsDeadline,
  lateAnswerTimeout,
  mayPostEdit,
  num,
  ok,
  refusedAsLate,
  revisionOf,
  text,
  type CommandContext,
  type Deadline,
  type Outcome,
} from "./command-kit"
import { fetchableAddress } from "./media-fetch"

/** How long the editor may take to import one file (the import goes on after the agent is answered). */
const IMPORT_TIMEOUT_MS = 5 * 60_000
const IMAGE_SECONDS = 3
const PLACE_YOURSELF = "They are in the editor's media: place them with an apply (placeMedia with each mediaId)."

type Kind = "image" | "video" | "audio"

interface Item {
  readonly assetId: string
  readonly url: string
  readonly name: string
  readonly mime: string
  readonly kind: Kind
  readonly ref: string
  readonly state: MediaItemState["state"]
  readonly mediaId?: string
  readonly itemId?: string
  readonly reason?: string
}

/** A failed file's reason, as the agent reads it. */
const IMPORT_REASONS: Readonly<Record<string, string>> = { unsupported: "unsupported_media", storage_full: "storage_full" }
const FETCH_REASONS: Readonly<Record<string, string>> = {
  not_found: "asset_not_found",
  too_large: "too_large",
  aborted: "failed",
  failed: "fetch_failed",
  not_https: "invalid_url",
}
/** The codes a tab may answer with when every file failed. */
const ERROR_OF: Readonly<Record<string, string>> = { too_large: "too_large", asset_not_found: "asset_not_found", unsupported_media: "unsupported_media" }

function readItems(value: unknown, newId: () => string): Item[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).flatMap((raw) => {
    const assetId = text(raw.assetId)
    const url = text(raw.url)
    const name = text(raw.name)
    const mime = text(raw.mime)
    const kind = mime?.split("/")[0]
    if (!assetId || !url || !name || !mime || (kind !== "image" && kind !== "video" && kind !== "audio")) return []
    return [{ assetId, url, name, mime, kind, ref: `agent-media-${newId()}`, state: "fetching" as const }]
  })
}

const stateOf = (item: Item): MediaItemState => ({
  assetId: item.assetId,
  ref: item.ref,
  state: item.state,
  ...(item.mediaId ? { mediaId: item.mediaId } : {}),
  ...(item.reason ? { reason: item.reason } : {}),
})

const shown = (item: Item) => ({
  assetId: item.assetId,
  ref: item.ref,
  name: item.name,
  kind: item.kind,
  state: item.state,
  ...(item.mediaId ? { mediaId: item.mediaId } : {}),
  ...(item.itemId ? { itemId: item.itemId } : {}),
  ...(item.reason ? { reason: item.reason } : {}),
})

export async function addMedia(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const requestId = text(args.requestId)
  let items = readItems(args.items, ctx.newId)
  if (!requestId || items.length === 0) return fail("invalid_command", "The command came without its request id or files.")
  const label = text(args.label) ?? "Add media"
  const agent = filedAgentOf(args)
  const place = isRecord(args.place) && num(args.place.atSeconds) !== undefined ? args.place : null

  // States are posted in the order they change.
  let posting: Promise<unknown> = Promise.resolve()
  const post = (changed: readonly Item[]) => {
    // A stopped session takes no more states.
    if (ctx.signal.aborted) return
    const body = { requestId, items: changed.map(stateOf) }
    posting = posting.then(() => ctx.media(body)).catch(() => undefined)
  }
  const set = (ref: string, patch: Partial<Item>) => {
    items = items.map((item) => (item.ref === ref ? { ...item, ...patch } : item))
    post(items.filter((item) => item.ref === ref))
  }

  for (const item of items) ctx.importing.add(item.ref)
  post(items)

  const work = (async () => {
    for (const { ref, url, name, mime, assetId } of items) {
      if (ctx.signal.aborted) {
        ctx.importing.delete(ref)
        continue
      }
      try {
        const fetched = fetchableAddress(url) ? await ctx.fetchMedia(url, { fallbackType: mime, signal: ctx.signal }) : ({ ok: false, reason: "not_https" } as const)
        if (!fetched.ok) {
          set(ref, { state: "failed", reason: FETCH_REASONS[fetched.reason] ?? "fetch_failed" })
          continue
        }
        set(ref, { state: "importing" })
        const answer = await untilStopped(
          ctx.link.importFiles([{ ref, name, type: mime, buffer: fetched.buffer, source: { assetUrl: url, assetId } }], { timeoutMs: IMPORT_TIMEOUT_MS, signal: ctx.signal }),
          ctx.signal,
        )
        const imported = (Array.isArray(answer.imported) ? answer.imported : []).filter(isRecord).find((entry) => entry.ref === ref)
        const failed = (Array.isArray(answer.failed) ? answer.failed : []).filter(isRecord).find((entry) => entry.ref === ref)
        if (imported && text(imported.mediaId)) {
          set(ref, { state: "added", mediaId: text(imported.mediaId)! })
          if (mime.startsWith("video/")) ctx.runs?.addVideo({ mediaId: text(imported.mediaId)!, url, name })
        }
        else set(ref, { state: "failed", reason: IMPORT_REASONS[String(failed?.reason)] ?? "import_failed" })
      } catch (error) {
        set(ref, { state: "failed", reason: error instanceof EditorLinkError && error.reason === "no-answer" ? "editor_not_answering" : "import_failed" })
      } finally {
        ctx.importing.delete(ref)
      }
    }
  })()

  let timer: unknown = null
  const finished = await Promise.race([
    work.then(() => true),
    new Promise<boolean>((resolve) => (timer = ctx.clock.setTimeout(() => resolve(false), deadline.editorTimeout()))),
  ])
  ctx.clock.clearTimeout(timer)

  if (!finished) return ok({ requestId, placed: false, items: items.map(shown) })
  /** The states posted so far reach the session before the agent is answered (the time left allowing). */
  const posted = async () => {
    let wait: unknown = null
    await Promise.race([posting, new Promise<void>((resolve) => (wait = ctx.clock.setTimeout(resolve, Math.min(2_000, deadline.editorTimeout()))))])
    ctx.clock.clearTimeout(wait)
  }
  if (items.every((item) => item.state === "failed")) {
    const first = items[0]!
    return fail(ERROR_OF[first.reason ?? ""] ?? "add_media_failed", `No file could be added: ${first.name} (${first.reason ?? "failed"}).`, {
      assetId: first.assetId,
      items: items.map(shown),
    })
  }
  if (!place || !items.every((item) => item.state === "added")) {
    await posted()
    return ok({ requestId, placed: false, items: items.map(shown) })
  }

  const slot = await holdForRun(ctx, deadline)
  let placed: Placement
  try {
    placed = slot ? await placeAll(items, place, { label, agent }, ctx, deadline) : { kind: "refused", message: `An Edit with AI run in the editor tab left no gap to place the files in time. ${PLACE_YOURSELF}` }
  } finally {
    slot?.release()
  }
  if (placed.kind === "placed") {
    items = items.map((item, index) => ({ ...item, state: "placed" as const, ...(placed.itemIds[index] ? { itemId: placed.itemIds[index] } : {}) }))
    post(items)
    await posted()
    return ok({ requestId, placed: true, revision: placed.revision ?? null, batchId: placed.batchId, items: items.map(shown) })
  }
  return ok({
    requestId,
    placed: false,
    ...(placed.kind === "unconfirmed" ? { placementUnconfirmed: true, batchId: placed.batchId } : { placementError: placed.message }),
    items: items.map(shown),
  })
}

/** The promise, or a rejection once `signal` stops it (the editor's import cannot be called back, only no longer waited for). */
function untilStopped<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new EditorLinkError("stopped"))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new EditorLinkError("stopped"))
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort))
  })
}

type Placement =
  | { readonly kind: "placed"; readonly batchId: string; readonly revision?: number; readonly itemIds: ReadonlyArray<string | undefined> }
  | { readonly kind: "unconfirmed"; readonly batchId: string }
  | { readonly kind: "refused"; readonly message: string }

async function placeAll(
  items: readonly Item[],
  place: Readonly<Record<string, unknown>>,
  { label, agent }: { readonly label: string; readonly agent: string },
  ctx: CommandContext,
  deadline: Deadline,
): Promise<Placement> {
  let report: Record<string, unknown>
  try {
    report = await ctx.link.readTimeline({ withOperations: false, timeoutMs: deadline.editorTimeout() })
  } catch {
    return { kind: "refused", message: "The editor did not report its timeline, so nothing was placed." }
  }
  const revision = revisionOf(report.revision)
  // Placing is pinned to the revision read here, so a change by the person in between refuses it. Without one,
  // nothing could tell: the files stay added, as when the timeline changed.
  if (revision === undefined) {
    return { kind: "refused", message: `The editor did not report its timeline revision, so nothing was placed. ${PLACE_YOURSELF}` }
  }
  const timeline = isRecord(report.timeline) ? report.timeline : {}
  const fps = num(timeline.fps) ?? 30
  const media = new Map((Array.isArray(timeline.media) ? timeline.media : []).filter(isRecord).map((entry) => [entry.id, entry]))
  const trackId = text(place.trackId)
  const newTrack = place.newTrack === "above" || place.newTrack === "below" ? place.newTrack : undefined
  let from = Math.round(num(place.atSeconds)! * fps)
  const ops: Array<Record<string, unknown>> = []
  for (const [index, item] of items.entries()) {
    // As long as the editor makes the item: an image 3 s, a video or a sound its whole length.
    const seconds = item.kind === "image" ? IMAGE_SECONDS : num(media.get(item.mediaId)?.duration)
    if (seconds === undefined || seconds <= 0) return { kind: "refused", message: `The editor does not know how long ${item.name} is yet, so nothing was placed.` }
    ops.push({ op: "placeMedia", mediaId: item.mediaId, from, ...(trackId ? { trackId } : index === 0 && newTrack ? { newTrack } : {}) })
    from += item.kind === "image" ? Math.round(fps * IMAGE_SECONDS) : Math.floor(seconds * fps)
  }
  if (!mayPostEdit(ctx, deadline)) {
    return {
      kind: "refused",
      message: keepsDeadline(ctx)
        ? `The call's time ran out before the files could be placed. ${PLACE_YOURSELF}`
        : `Too little of the call's time was left to place the files safely. ${PLACE_YOURSELF}`,
    }
  }
  if (!(await playEdit(agent, ops, ctx, deadline, timeline))) return { kind: "refused", message: "The session stopped before the files were placed." }
  const batchId = `b_${ctx.newId()}`
  ctx.stacks.markSent(batchId)
  let answer
  try {
    answer = await ctx.link.applyOps(label, ops, {
      batchId,
      agent,
      expectRevision: revision,
      ...commitByOf(ctx, deadline),
      timeoutMs: lateAnswerTimeout(deadline),
    })
  } catch (error) {
    if (error instanceof EditorLinkError && error.reason === "no-answer") {
      ctx.stacks.push(agent, { batchId, label })
      return { kind: "unconfirmed", batchId }
    }
    return { kind: "refused", message: "The editor tab could not be reached, so nothing was placed." }
  }
  if (!answer.ok) {
    if (refusedAsLate(answer)) {
      ctx.stacks.unmarkSent(batchId)
      return { kind: "refused", message: `The call's time ran out before the editor could place the files, so nothing was placed. ${PLACE_YOURSELF}` }
    }
    if (answer.reason === "revision_changed") return { kind: "refused", message: `The timeline changed just before the files were placed, so nothing was placed. ${PLACE_YOURSELF}` }
    return { kind: "refused", message: text(answer.error?.message) ?? "The editor refused to place the files." }
  }
  ctx.stacks.push(agent, { batchId, label })
  const results = Array.isArray(answer.results) ? answer.results : []
  landEdit(agent, ops, results, ctx)
  logEdit(agent, label, ctx)
  return { kind: "placed", batchId, revision: num(answer.revision), itemIds: results.map((result) => (isRecord(result) ? text(result.id) : undefined)) }
}
