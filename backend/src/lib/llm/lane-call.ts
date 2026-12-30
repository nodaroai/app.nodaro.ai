/**
 * The one door of every supplier call the text client makes.
 *
 * Every lane adapter (KIE, the direct Anthropic SDK, the direct Google API) is
 * reached only through it, streamed or not, so whatever a call needs around it
 * is put here once and no route has to remember it:
 *  - a refusal of the platform's own account is typed at the lane
 *    (`guardLaneAccount`, `lib/llm-errors.ts`);
 *  - the call is watched for the job it serves (`watchSyncLlmCall`,
 *    `lib/sync-call-watch.ts`; the rules: `lib/live-stream-heartbeat.ts`): the
 *    job keeps looking live while the call is under way, and when its process
 *    dies with no cost recorded, its credits come back.
 *
 * A call inside another (KIE's Claude stream under its router) goes through
 * twice; both parts take that. `lib/__tests__/live-stream-heartbeat-sites.test.ts`
 * fails an adapter called around this door.
 */
import { guardLaneAccount } from "../llm-errors.js"
import { watchSyncLlmCall } from "../sync-call-watch.js"

export function laneCall<T>(ctx: Parameters<typeof guardLaneAccount>[0], call: () => Promise<T>): Promise<T> {
  return guardLaneAccount(ctx, () => watchSyncLlmCall(call))
}
