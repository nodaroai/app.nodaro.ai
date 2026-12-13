/**
 * The agent reads of stored project bytes one server instance runs at once
 * (`EDITOR_AGENT_FEATURES` lists `projects`; `project-reads.ts`). Those reads
 * share the editor projects' heavy-work threads with everyone's saves, so at
 * most `slots` run at a time (one fewer than the threads: a save never waits
 * behind more agent reads than that), handed out fairly:
 *
 *  - in arrival order, except that an account that just took a slot does not
 *    take the next one while another account waits (no account can keep the
 *    others out by sending reads back to back);
 *  - a read waits at most `waitMs` for a slot, then is refused 429 `busy`,
 *    and at most `MAX_WAITING` reads wait at once (busy at once past that);
 *  - a slot is given back when its read ends, and at the latest after
 *    `holdMaxMs` (the time limits of the jobs a read runs), so a read that
 *    hangs never keeps it.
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

export function createAgentReadQueue(opts: { slots: number; holdMaxMs: number }): AgentReadQueue {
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
    const limit = setTimeout(giveBack, opts.holdMaxMs)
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
