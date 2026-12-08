/**
 * The batches each agent applied in this tab, newest last, kept in memory only
 * (a reloaded panel starts with none; the editor still undoes a batch by its
 * id, the badge and the labels in answers are what a reload loses).
 *
 * Also every batch id this tab sent to the editor, in the order sent (never
 * sent twice): part of what tells a batch the editor no longer has from one
 * that is only not the newest.
 */
export interface BatchEntry {
  readonly batchId: string
  readonly label: string
}

export interface BatchStacks {
  push(agent: string, entry: BatchEntry): void
  /** The agent's newest batch. */
  top(agent: string): BatchEntry | undefined
  find(agent: string, batchId: string): BatchEntry | undefined
  drop(agent: string, batchId: string): void
  /** The agent whose batch this is, while the batch is kept. */
  ownerOf(batchId: string): string | undefined
  /** A batch id ever sent to the editor from this tab: never sent twice. */
  markSent(batchId: string): void
  wasSent(batchId: string): boolean
  /** A batch the editor refused as too late changed nothing: its id may be sent again. */
  unmarkSent(batchId: string): void
  /** Both were sent from this tab, `earlier` first. */
  sentBefore(earlier: string, later: string): boolean
  /** The agents with a batch kept, in the order they first applied one. */
  agents(): readonly string[]
}

/** Each agent's stack keeps at most this many batches (the editor's history is bounded too). */
const MAX_PER_AGENT = 100
const MAX_REMEMBERED = 1_000

/** Ids in the order added, forgetting the oldest past `max`. */
function rememberedIds(max: number) {
  let order: readonly string[] = []
  const ids = new Set<string>()
  return {
    add(id: string) {
      if (ids.has(id)) return
      order = [...order, id]
      ids.add(id)
      if (order.length > max) {
        const [oldest, ...rest] = order
        order = rest
        if (oldest) ids.delete(oldest)
      }
    },
    has: (id: string) => ids.has(id),
    indexOf: (id: string) => (ids.has(id) ? order.indexOf(id) : -1),
    delete(id: string) {
      if (!ids.delete(id)) return
      order = order.filter((entry) => entry !== id)
    },
  }
}

export function createBatchStacks(): BatchStacks {
  let stacks = new Map<string, readonly BatchEntry[]>()
  const sent = rememberedIds(MAX_REMEMBERED)

  const replace = (agent: string, entries: readonly BatchEntry[]) => {
    const next = new Map(stacks)
    if (entries.length > 0) next.set(agent, entries)
    else next.delete(agent)
    stacks = next
  }

  return {
    push: (agent, entry) => replace(agent, [...(stacks.get(agent) ?? []), entry].slice(-MAX_PER_AGENT)),
    top: (agent) => stacks.get(agent)?.at(-1),
    find: (agent, batchId) => stacks.get(agent)?.find((entry) => entry.batchId === batchId),
    drop: (agent, batchId) => {
      const entries = stacks.get(agent)
      if (entries) replace(agent, entries.filter((entry) => entry.batchId !== batchId))
    },
    ownerOf: (batchId) => [...stacks.entries()].find(([, entries]) => entries.some((entry) => entry.batchId === batchId))?.[0],
    markSent: (batchId) => sent.add(batchId),
    wasSent: (batchId) => sent.has(batchId),
    unmarkSent: (batchId) => sent.delete(batchId),
    sentBefore: (earlier, later) => {
      const [a, b] = [sent.indexOf(earlier), sent.indexOf(later)]
      return a >= 0 && b >= 0 && a < b
    },
    agents: () => [...stacks.keys()],
  }
}
