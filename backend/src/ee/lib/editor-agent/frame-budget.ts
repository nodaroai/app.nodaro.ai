import type { FastifyRequest } from "fastify"
import type { FramesAsked } from "./relay.js"
import type { SessionStore } from "./sessions.js"

/**
 * Settling the frames a command reserved out of the account's hourly budget
 * (`FRAME_BUDGET_PER_HOUR`): only stored images stay counted. Exactly one side
 * settles a command, so nothing is given back twice:
 *  - the agent's route, when the command was never sent or the relay took it
 *    back before any answer was taken (`RelayOutcome.withdrawn`): all of it;
 *  - the replies route, which took the tab's answer (`takePending`, GET+DEL in
 *    one step): all but what it stored — everything on a tab error, a refusal
 *    or a failed store, the images that did not reach storage on a partial one.
 * What neither side settles (an answer that never comes after the call gave up
 * without taking its entry back, a store that did not answer the give-back)
 * stays counted until the hour turns: the budget errs toward counting.
 */

/** How many images a frames command asked for: one per frame, and the sheet. */
export function framesAskedCount(asked: Pick<FramesAsked, "frames" | "sheet">): number {
  return asked.frames + (asked.sheet ? 1 : 0)
}

/** Gives back what `asked` reserved beyond the `stored` images. Never throws: a store that does not answer is logged. */
export async function giveBackFrames(req: Pick<FastifyRequest, "log">, store: SessionStore, userId: string, asked: FramesAsked, stored: number): Promise<void> {
  const unused = framesAskedCount(asked) - Math.max(0, stored)
  if (unused <= 0) return
  try {
    await store.releaseFrames(userId, unused, asked.hour)
  } catch (err) {
    req.log.warn({ err: (err as Error).message }, "editor agent frames could not be given back to the hourly budget")
  }
}
