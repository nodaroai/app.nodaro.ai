import { extractAppInputSchema } from "./mcp/extract-app-inputs.js"

/** A graph node as every estimate surface holds it (an id-less node cannot be an input and is skipped). */
type GraphNode = { id?: string; type?: string; data?: Record<string, unknown> }

/**
 * The nodes whose MEDIA a published app's user replaces: every exposed image,
 * video or audio input, from the same classifier (`extractAppInputSchema`).
 * With no presentation items that is every upload node, as the runner shows
 * them. The listing prices these with no length (decided 2026-10-07): the
 * creator's sample recording is not the app user's, so a price that follows
 * the recording's length is listed per minute (ee/billing/credits.ts ::
 * listingEstimate). A template's cloner replaces every upload node: the same
 * call with no settings.
 */
export function exposedMediaNodeIds(
  snapshotSettings: Record<string, unknown> | null | undefined,
  snapshotNodes: ReadonlyArray<GraphNode> | null | undefined,
): ReadonlySet<string> {
  const withIds = snapshotNodes?.filter((n): n is GraphNode & { id: string } => typeof n.id === "string")
  const { fields, keyMap } = extractAppInputSchema({ snapshotSettings, snapshotNodes: withIds ?? null })
  const ids = new Set<string>()
  for (const field of fields) {
    if (field.type !== "image" && field.type !== "video" && field.type !== "audio") continue
    const target = keyMap[field.key]
    if (target) ids.add(target.nodeId)
  }
  // A Video URL (YouTube or any link) is replaced like a recording (decided
  // 2026-10-07): its link is the one thing a cloner changes, and an app that
  // exposes the link hands it to the user. The input classifier types it as
  // text, so it is found by its node type and its link field.
  const typeOf = new Map((withIds ?? []).map((n) => [n.id, n.type]))
  if (!snapshotSettings) for (const n of withIds ?? []) if (n.type === VIDEO_URL_NODE_TYPE) ids.add(n.id)
  for (const field of fields) {
    const target = keyMap[field.key]
    if (target && typeOf.get(target.nodeId) === VIDEO_URL_NODE_TYPE && VIDEO_URL_LINK_FIELDS.has(target.fieldKey)) ids.add(target.nodeId)
  }
  return ids
}

/** The Video URL node (UI label "Video URL"; the type id stays `youtube-video`). */
const VIDEO_URL_NODE_TYPE = "youtube-video"
/** What an exposed Video URL writes: its link (`youtubeUrl`), or `value`, where the input classifier puts a node exposed whole. */
const VIDEO_URL_LINK_FIELDS: ReadonlySet<string> = new Set(["youtubeUrl", "value"])
