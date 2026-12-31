/**
 * An agent plays, pauses or moves the playhead of the editor in the person's
 * tab: what the person would do with the player's own buttons. Nothing in the
 * project changes, so a read session may do it.
 *
 * The time comes in seconds and goes to the editor as a frame of the open
 * timeline, so the timeline is read first (its frame rate and length). The
 * editor takes the request without an answer: this one says what it was told,
 * never that the browser really plays (one may hold sound back until the
 * person has clicked in the tab).
 */
import type { CommandContext, Deadline, Outcome } from "./command-kit"
import { fail, filedAgentOf, isRecord, noAnswer, num, ok } from "./command-kit"
import { pointEditAt } from "./agent-edit-show"

const PLAYBACK = "playback"
const ACTIONS = ["play", "pause", "seek"] as const
type Action = (typeof ACTIONS)[number]
const isAction = (value: unknown): value is Action => ACTIONS.includes(value as Action)

export async function playback(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const { action } = args
  const seconds = args.atSeconds === undefined ? undefined : num(args.atSeconds)
  if (!isAction(action) || (args.atSeconds !== undefined && (seconds === undefined || seconds < 0)) || (action === "seek" && seconds === undefined)) {
    return fail("invalid_command", "Playback takes play, pause or seek, and a time in seconds from 0 (a seek needs one).")
  }
  if (!ctx.capabilities().includes(PLAYBACK)) return fail("editor_too_old", "The editor in the tab cannot be played from outside.")
  let answer: Record<string, unknown>
  try {
    answer = await ctx.link.readTimeline({ withOperations: false, timeoutMs: deadline.editorTimeout() })
  } catch (error) {
    return noAnswer(error) ? fail("editor_not_answering", "The editor did not answer in time.") : fail("editor_unreachable", "The editor tab could not be reached.")
  }
  const timeline = isRecord(answer.timeline) ? answer.timeline : {}
  const fps = num(timeline.fps) || 30
  const length = Math.max(0, num(timeline.durationInFrames) ?? 0)
  // A time past the end is the timeline's end, as the player's own bar would have it.
  const frame = seconds === undefined ? undefined : Math.min(length, Math.round(seconds * fps))
  await pointEditAt(filedAgentOf(args), "transport.play", ctx, deadline)
  if (ctx.signal.aborted) return fail("editor_unreachable", "The session stopped before the editor was asked.")
  try {
    ctx.link.playback(action, frame)
  } catch {
    return fail("editor_unreachable", "The editor tab could not be reached.")
  }
  const at = frame ?? Math.max(0, num(timeline.currentFrame) ?? 0)
  const rounded = (frames: number) => Math.round((frames / fps) * 1000) / 1000
  return ok({ action, atSeconds: rounded(at), durationSeconds: rounded(length) })
}
