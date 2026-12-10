import { describe, expect, it } from "vitest"
import type { CrewEntry } from "../crew.js"
import { crewFeed } from "../crew-feed.js"

const entry = (agent: string): CrewEntry => ({ agent, name: agent, color: "#2dd4bf", role: null, home: "lane.video" })

/** A store whose reads the test answers one at a time. */
function slowStore() {
  let crew: CrewEntry[] = []
  const waiting: Array<() => void> = []
  let reads = 0
  return {
    set: (next: CrewEntry[]) => void (crew = next),
    read: () => {
      reads++
      return new Promise<CrewEntry[]>((resolve) => waiting.push(() => resolve(crew)))
    },
    /** Answers the oldest read with the crew stored now. */
    answer: async () => {
      waiting.shift()?.()
      await new Promise((r) => setTimeout(r, 0))
    },
    reads: () => reads,
  }
}

describe("the crew on a tab's stream", () => {
  it("a change heard while a read is under way is read again after it, so the newest crew is sent last", async () => {
    const store = slowStore()
    const sent: string[][] = []
    const feed = crewFeed({ read: store.read, send: (crew) => sent.push(crew.map((c) => c.agent)), isOpen: () => true })
    store.set([entry("a")])
    const first = feed.refresh()
    await new Promise((r) => setTimeout(r, 0))
    // Two changes while the first read waits: one more read covers both.
    store.set([entry("b")])
    const second = feed.refresh()
    store.set([entry("c")])
    const third = feed.refresh()
    expect(third).toBe(second)
    await store.answer()
    await first
    await store.answer()
    await second
    expect(sent).toEqual([["c"], ["c"]])
    expect(store.reads()).toBe(2)
  })

  it("a read that fails sends nothing, and the next change sends the crew", async () => {
    let fail = true
    const sent: CrewEntry[][] = []
    const feed = crewFeed({
      read: async () => {
        if (fail) throw new Error("store down")
        return [entry("a")]
      },
      send: (crew) => sent.push(crew),
      isOpen: () => true,
    })
    await feed.refresh()
    expect(sent).toEqual([])
    fail = false
    await feed.refresh()
    expect(sent).toEqual([[entry("a")]])
  })

  it("sends nothing once the stream has closed, even for a read under way", async () => {
    const store = slowStore()
    let isOpen = true
    const sent: CrewEntry[][] = []
    const feed = crewFeed({ read: store.read, send: (crew) => sent.push(crew), isOpen: () => isOpen })
    const pending = feed.refresh()
    await new Promise((r) => setTimeout(r, 0))
    isOpen = false
    await store.answer()
    await pending
    await feed.refresh()
    expect(sent).toEqual([])
    expect(store.reads()).toBe(1)
  })
})
