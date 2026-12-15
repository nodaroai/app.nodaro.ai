/**
 * The repository's realistic project (`editor-agent/__tests__/fixtures/realistic-project.json`) as the editor page
 * actually saves it. The fixture was written for an agent's read: it holds what an editor keeps only in memory (each
 * clip's `blob:` source and its thumbnail), what a save leaves out (the playhead, the zoom, a checksum, the old inline
 * cover once a cover id is written), and one source no editor writes (a clip's `https:` source). The editor's save
 * takes them out before anything is written, and this does the same, field by field:
 *
 *  - a timeline item (at the top or in a sub-composition) loses its `thumbnailUrl`, and a media-backed one (with a
 *    `mediaId`) has a `blob:` `src` or `audioSrc` emptied (""), as every save does;
 *  - a media-backed clip's `src` that is not `blob:` is emptied too: no editor code writes one (a clip made in the
 *    editor has a `blob:` source, emptied on save; one opened from a saved project has none), so "" is what the
 *    editor holds for that clip;
 *  - the project's inline `thumbnail` is left out where it has a `thumbnailId` (a save that writes the cover id clears
 *    the inline one);
 *  - the timeline's `currentFrame`, `zoomLevel` and `scrollPosition` are left out (`stripVolatileFields`);
 *  - no `checksum` (`includeChecksum: false`).
 *
 * Everything else is kept as it is.
 */
type Item = Record<string, unknown>

function asSavedItem(item: Item): Item {
  const { thumbnailUrl: _thumbnail, ...rest } = item
  const mediaBacked = typeof rest.mediaId === "string" && rest.mediaId !== ""
  if (mediaBacked && typeof rest.src === "string") rest.src = ""
  if (mediaBacked && typeof rest.audioSrc === "string" && rest.audioSrc.startsWith("blob:")) rest.audioSrc = ""
  return rest
}

/**
 * `saved` (an envelope in the form above) grown to about `targetBytes` of canonical text: its timeline's items, again
 * and again, each copy under new ids (as a long, dense project has many clips, captions and titles), and its media
 * entries once. Ids are made from a counter, so the result is the same every run.
 */
export function grownProject(saved: Record<string, unknown>, targetBytes: number): Record<string, unknown> {
  const out = structuredClone(saved) as { projectJson: { project: { timeline: { items: Item[] } } } }
  const items = out.projectJson.project.timeline.items
  const template = JSON.stringify(items)
  const perCopy = template.length
  let n = 0
  const copies: Item[] = [...items]
  while ((copies.length / items.length) * perCopy < targetBytes) {
    n += 1
    const copy = JSON.parse(template.replace(/"id":"([0-9a-f-]{36})"/g, (_whole, id: string) => `"id":"${id.slice(0, 24)}${String(n).padStart(12, "0")}"`)) as Item[]
    copies.push(...copy)
  }
  out.projectJson.project.timeline.items = copies
  return out as unknown as Record<string, unknown>
}

export function editorSavedForm(envelope: { projectJson: Record<string, unknown> } & Record<string, unknown>): Record<string, unknown> {
  const { checksum: _checksum, ...projectJson } = structuredClone(envelope.projectJson) as Record<string, unknown> & { project: Record<string, unknown> & { timeline?: Record<string, unknown> } }
  if (typeof projectJson.project.thumbnailId === "string") delete projectJson.project.thumbnail
  const timeline = projectJson.project.timeline
  if (timeline) {
    delete timeline.currentFrame
    delete timeline.zoomLevel
    delete timeline.scrollPosition
    if (Array.isArray(timeline.items)) timeline.items = (timeline.items as Item[]).map(asSavedItem)
    if (Array.isArray(timeline.compositions)) {
      timeline.compositions = (timeline.compositions as Item[]).map((c) => (Array.isArray(c.items) ? { ...c, items: (c.items as Item[]).map(asSavedItem) } : c))
    }
  }
  return { ...structuredClone(envelope), projectJson }
}
