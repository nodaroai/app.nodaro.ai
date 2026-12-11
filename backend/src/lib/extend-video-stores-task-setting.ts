/**
 * EXTEND_VIDEO_STORES_TASK (lib/config.ts): whether a followed Extend Video
 * stores its provider task on the job here (decided 2026-12-10).
 *
 * `off` (the default, and what a deployment that never set it runs): the
 * extend's send is the one every release before this setting made. No record
 * of the run is written on the job (`keepExtendSentRecord`) and no task id is
 * saved (`extendTaskHook`), so a worker that dies mid-render leaves a send
 * with no task, as before (the dead-send rule fails and refunds it).
 *
 * `on`: the record is written before the send and the task id when it comes
 * back; a re-pick or the reconcile then finishes that task (polled, stitched,
 * delivered) and never sends again (lib/extend-sent-task.ts).
 *
 * Every READER of a stored task is in place either way — the worker's resume,
 * the reconcile's branch that never delivers the raw clip, the job budget —
 * so a release that reads comes first, and the writers are turned on after
 * it. Only the video worker reads the setting, when a followed extend sends.
 *
 * Asked at call time, not at import: `config` is parsed once at boot, and a
 * test sets the field on its config. A config with no such field (a test's
 * plain stub) reads as `off`.
 */
import { config } from "./config.js"

/** Whether a followed Extend Video stores its provider task here (`EXTEND_VIDEO_STORES_TASK=on`). */
export function extendVideoStoresTaskOn(): boolean {
  return config.EXTEND_VIDEO_STORES_TASK === "on"
}

/** The line the worker logs at boot, naming itself and the mode in effect. */
export function extendVideoStoresTaskBootLine(processName: string): string {
  return extendVideoStoresTaskOn()
    ? `[extend-video] ${processName}: a followed Extend Video stores its provider task, and a restart finishes it (EXTEND_VIDEO_STORES_TASK=on)`
    : `[extend-video] ${processName}: a followed Extend Video stores no provider task (EXTEND_VIDEO_STORES_TASK is off)`
}
