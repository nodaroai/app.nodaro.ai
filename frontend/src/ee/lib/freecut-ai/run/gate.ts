/**
 * An agent's edits held to an Edit with AI run's safe points (decided
 * 2026-12-10: "held to the run's safe points").
 *
 * While a run an agent started is going, its turns compute their edits from
 * the timeline as the run last read it; an outside edit landing in the middle
 * of a turn could make the run cut or place at the wrong spot. So an agent's
 * edit (an apply, an undo, placing media, a show with an edit) waits here until
 * the run reaches a safe point: between two of its turns, or while a turn waits
 * for a job before its first edit. There the held edits go through one at a
 * time, each to its end, and the run reads the timeline again before it goes
 * on. An edit that finds no safe point in its time is refused (`run_busy`) with
 * nothing applied. With no run going, an edit passes at once.
 */
/** The timers the gate waits with (the session's clock). */
export interface GateClock {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** An edit let through: released once it is done (the run waits for it). */
export interface GateSlot {
  release(): void
}

/** The run's side: what `runAiEdit` calls at its safe points. */
export interface RunGate {
  /** A safe point: every edit waiting now goes through, one at a time; answers whether any did. */
  pass(): Promise<boolean>
  /** Calls `onWaiting` whenever an edit starts waiting; answers the stop. */
  watch(onWaiting: () => void): () => void
}

/** The gate, as the panel holds it: the run's side, the edits' side, and the run's start and end. */
export interface EditGate extends RunGate {
  /** A run that holds edits started (an agent's run). */
  begin(): void
  /** It ended: every edit still waiting passes at once. */
  end(): void
  /** Whether a run holds edits now. */
  holding(): boolean
  /** An edit's turn: at once with no run, at the run's next safe point, or null when none came within `timeoutMs`. */
  whenSafe(timeoutMs: number): Promise<GateSlot | null>
}

const FREE: GateSlot = { release: () => undefined }

interface Waiter {
  settled: boolean
  readonly grant: (slot: GateSlot) => void
}

export function createEditGate(clock: GateClock): EditGate {
  let running = false
  let waiting: Waiter[] = []
  const watchers = new Set<() => void>()

  const take = (): Waiter | undefined => {
    const [first, ...rest] = waiting
    waiting = rest
    return first
  }

  return {
    begin: () => {
      running = true
    },
    end: () => {
      running = false
      for (let next = take(); next; next = take()) next.grant(FREE)
    },
    holding: () => running,
    async pass() {
      let any = false
      for (let next = take(); next; next = take()) {
        any = true
        await new Promise<void>((done) => (next.settled ? done() : next.grant({ release: done })))
      }
      return any
    },
    watch: (onWaiting) => {
      watchers.add(onWaiting)
      return () => {
        watchers.delete(onWaiting)
      }
    },
    whenSafe: (timeoutMs) => {
      if (!running) return Promise.resolve(FREE)
      return new Promise<GateSlot | null>((resolve) => {
        let released = false
        const waiter: Waiter = {
          settled: false,
          grant: (slot) => {
            if (waiter.settled) return
            waiter.settled = true
            clock.clearTimeout(timer)
            // Released once, whatever its edit did.
            resolve({
              release: () => {
                if (released) return
                released = true
                slot.release()
              },
            })
          },
        }
        const timer = clock.setTimeout(() => {
          if (waiter.settled) return
          waiter.settled = true
          waiting = waiting.filter((w) => w !== waiter)
          resolve(null)
        }, Math.max(0, timeoutMs))
        waiting = [...waiting, waiter]
        for (const watcher of [...watchers]) watcher()
      })
    },
  }
}
