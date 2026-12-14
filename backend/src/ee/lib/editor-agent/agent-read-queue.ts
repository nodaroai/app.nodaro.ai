/**
 * The agent-read slots of one server instance (`EDITOR_AGENT_FEATURES` lists
 * `projects`; `project-reads.ts`): each heavy job of an agent's read of stored
 * project bytes (a version's rebuild, the read itself) runs in one, never a
 * storage read. Those jobs share the editor projects' heavy-work threads with
 * everyone's saves, so at most `slots` run at a time (one fewer than the
 * threads: a save never waits behind more agent jobs than that), handed out
 * fairly:
 *
 *  - in arrival order, except that an account that just took a slot does not
 *    take the next one while another account waits (no account can keep the
 *    others out by sending reads back to back);
 *  - a job waits at most `waitMs` for a slot, then is refused 429 `busy`,
 *    and at most `MAX_WAITING` jobs wait at once (busy at once past that);
 *  - a slot is given back when its job ends, and by itself only after
 *    `holdMaxMs` (the longest the job can be on the pool, `heavyJobMaxMs`), so
 *    a job that hangs never keeps it and a slot is never given back while its
 *    job can still hold a worker.
 *
 * Kept in this process, one per registration of the routes. The per-account
 * turn (one read at a time per account) is the routes' gates; this queue is
 * what accounts share.
 */
import { refuse } from "../editor-projects/refusal.js"

/** The most reads that may wait for a slot at once on an instance. */
export const MAX_WAITING = 32

export interface AgentReadQueue {
  /** A slot for `account`'s read: the function to call when it ends. Rejects 429 `busy` past `waitMs`, or at once when `MAX_WAITING` already wait. */
  take(account: string, waitMs: number): Promise<() => void>
  /** Reads running now (tests and the routes' own checks). */
  running(): number
}

interface Waiter {
  account: string
  grant: () => void
}

/** `holdMaxMs`: a number, or a function read each time a slot is taken (the pool's limits in force). */
export function createAgentReadQueue(opts: { slots: number; holdMaxMs: number | (() => number) }): AgentReadQueue {
  const slots = Math.max(1, opts.slots)
  let running = 0
  /** The account that took the last slot handed out. */
  let lastAccount: string | null = null
  const waiting: Waiter[] = []

  /** A slot, held: given back once (a second call does nothing), at the latest after `holdMaxMs`. */
  const hold = (account: string): (() => void) => {
    running++
    lastAccount = account
    let held = true
    const giveBack = () => {
      if (!held) return
      held = false
      clearTimeout(limit)
      running--
      handOn()
    }
    const limit = setTimeout(giveBack, typeof opts.holdMaxMs === "function" ? opts.holdMaxMs() : opts.holdMaxMs)
    limit.unref?.()
    return giveBack
  }

  /** The next waiter: the first in line, unless it is the account that took the last slot and another account waits. */
  const handOn = () => {
    while (running < slots && waiting.length > 0) {
      const other = waiting[0]!.account === lastAccount ? waiting.findIndex((w) => w.account !== lastAccount) : -1
      const [next] = waiting.splice(other > 0 ? other : 0, 1)
      next!.grant()
    }
  }

  return {
    take(account, waitMs) {
      if (running < slots && waiting.length === 0) return Promise.resolve(hold(account))
      if (waiting.length >= MAX_WAITING) return Promise.reject(refuse(429, "busy"))
      return new Promise((resolve, reject) => {
        const waiter: Waiter = {
          account,
          grant: () => {
            clearTimeout(timer)
            resolve(hold(account))
          },
        }
        const timer = setTimeout(() => {
          const at = waiting.indexOf(waiter)
          if (at >= 0) waiting.splice(at, 1)
          reject(refuse(429, "busy"))
        }, waitMs)
        waiting.push(waiter)
      })
    },
    running: () => running,
  }
}
