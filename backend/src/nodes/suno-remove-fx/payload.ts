import type { UnitPayload } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

// The orchestrator payload: the video-queue job worker.ts runs, holding the
// node's flat row, as the route does. A workflow run always sends the wired
// audio's FILE (it works for any audio: an upload, a Suno track, a separated
// stem), never a Suno track's ids, even when the wire carries them. A node
// with nothing wired sends its own audio. The shared prelude refuses a run
// with no audio (unit.json execution.requires); the check here holds it for a
// direct call.
export const payload: UnitPayload = (kit) => {
  const wired = kit.resolvedInputs.audioUrl
  const own = kit.data.audioUrl
  const audioUrl = typeof wired === "string" && wired.trim() !== "" ? wired : typeof own === "string" && own.trim() !== "" ? own : undefined
  if (!audioUrl) throw new Error("Remove FX needs an audio track: connect one to its Audio input.")
  return kit.ffmpegResult(descriptor.type, { jobId: kit.jobId, audioUrl, usageLogId: kit.usageLogId })
}
