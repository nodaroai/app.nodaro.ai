/**
 * The crew on a tab's stream: sent when the stream attaches, and again after
 * every change heard on the session's crew channel. Each time it is read again
 * from the store, one read at a time and in order: a change heard while a read
 * is under way reads once more after it (changes heard before that next read
 * starts share it), so the last crew sent is the newest.
 *
 * A read that fails sends nothing: the tab keeps the crew it has (from its
 * pairing, its rejoin or an earlier event) until the next change or attach.
 */
import type { CrewEntry } from "./crew.js"

export interface CrewFeed {
  /** Reads the crew and sends it; resolves once a read that started after this call was sent (or failed). */
  refresh(): Promise<void>
}

export function crewFeed(deps: { read: () => Promise<CrewEntry[]>; send: (crew: CrewEntry[]) => void; isOpen: () => boolean }): CrewFeed {
  let tail: Promise<void> = Promise.resolve()
  /** A read queued and not started yet: a change heard now is read by it. */
  let queued: Promise<void> | null = null
  return {
    refresh() {
      if (queued) return queued
      const next = tail.then(async () => {
        // Started: a change heard from now on needs a read of its own.
        queued = null
        if (!deps.isOpen()) return
        const crew = await deps.read().catch(() => null)
        if (crew && deps.isOpen()) deps.send(crew)
      })
      queued = next
      tail = next
      return next
    },
  }
}
