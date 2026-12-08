/**
 * `frames`: stills of the open timeline an agent asked for, rendered by the
 * editor (`NODARO_RENDER_FRAMES` → `FREECUT_FRAMES`) and sent in the answer as
 * base64 JPEGs, exactly one per time asked and in that order, with a contact
 * sheet of them exactly when the agent asked for one. The server refuses any
 * other count; it checks and stores the images and adds their addresses to
 * the result itself.
 *
 * A hidden tab may not render at all: the editor answers `tab_hidden` when its
 * render makes no progress, and the agent is told to have the tab brought to
 * the front.
 */
import { EditorLinkError } from "../editor-link"
import { fail, isRecord, num, ok, text, type CommandContext, type Deadline, type Outcome } from "./command-kit"

const WIDTHS = new Set([320, 480, 640])
/** The most frames one command may ask for (the server's limit). */
const MAX_FRAMES = 12
/** Kept back from the editor's time to draw the sheet in. */
const SHEET_RESERVE_MS = 2_000
/** The largest image the server takes (each frame, and the sheet). */
const MAX_IMAGE_BYTES = 512 * 1024
/** The base64 characters one answer may carry (the server takes 4 MiB a body). */
export const MAX_IMAGE_CHARS = 3.5 * 1024 * 1024

/** Bytes as standard base64. */
export function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ""
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

interface RenderedFrame {
  readonly seconds: number
  readonly frame: number
  readonly width: number
  readonly height: number
  readonly buffer: ArrayBuffer
}

function readFrames(value: unknown): RenderedFrame[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).flatMap((raw) => {
    const seconds = num(raw.seconds)
    const width = num(raw.width)
    const height = num(raw.height)
    if (seconds === undefined || width === undefined || height === undefined || !(raw.buffer instanceof ArrayBuffer)) return []
    return [{ seconds, frame: num(raw.frame) ?? 0, width, height, buffer: raw.buffer }]
  })
}

export async function renderFrames(args: Readonly<Record<string, unknown>>, ctx: CommandContext, deadline: Deadline): Promise<Outcome> {
  const asked: readonly unknown[] = Array.isArray(args.seconds) ? args.seconds : []
  const seconds = asked.flatMap((at) => (typeof at === "number" && Number.isFinite(at) && at >= 0 ? [at] : []))
  if (seconds.length === 0 || seconds.length !== asked.length || seconds.length > MAX_FRAMES) {
    return fail("invalid_command", `The command must name 1 to ${MAX_FRAMES} times, each a number of seconds from 0.`)
  }
  const width = typeof args.width === "number" && WIDTHS.has(args.width) ? args.width : 640
  const wantSheet = args.sheet === true
  let answer: Record<string, unknown>
  try {
    answer = await ctx.link.renderFrames(seconds, width, { timeoutMs: deadline.editorTimeout(wantSheet ? SHEET_RESERVE_MS : 0) })
  } catch (error) {
    return error instanceof EditorLinkError && error.reason === "no-answer"
      ? fail("frames_not_ready", "The editor did not finish the frames in time. Ask for fewer frames or a smaller width, or try again.")
      : fail("editor_unreachable", "The editor tab could not be reached.")
  }
  if (answer.ok !== true) {
    const said = text(answer.message)
    switch (answer.error) {
      case "out_of_range":
        return fail("out_of_range", said ?? "A time is past the end of the timeline.", { durationSeconds: num(answer.durationSeconds) ?? null })
      case "render_failed":
        return fail("render_failed", said ?? "The editor could not render the frames.")
      case "tab_hidden":
        return fail("tab_hidden", "The editor tab is in the background, so it cannot draw frames right now. Ask the person to bring the editor tab to the front, then call again.")
      default:
        return fail("editor_error", said ?? "The editor did not render the frames.")
    }
  }
  const frames = readFrames(answer.frames)
  if (frames.length !== seconds.length) {
    return fail("render_failed", `The editor answered ${frames.length} of the ${seconds.length} frames asked, so none were sent. Try again.`)
  }
  if (frames.some((frame) => frame.buffer.byteLength > MAX_IMAGE_BYTES)) {
    return fail("frames_too_large", "A frame is larger than the 512 KiB the server takes. Ask for a smaller width.")
  }
  const encoded = frames.map((frame) => toBase64(frame.buffer))
  const sheetBytes = wantSheet ? await ctx.composeSheet(frames) : null
  if (wantSheet && !sheetBytes) {
    return fail("render_failed", "The frames rendered, but this tab could not draw their contact sheet, so nothing was sent. Ask again with sheet: false.")
  }
  const sheet = sheetBytes ? toBase64(sheetBytes) : undefined
  const warnings = Array.isArray(answer.warnings) ? answer.warnings.filter((w): w is string => typeof w === "string") : []
  const chars = encoded.reduce((sum, image) => sum + image.length, 0) + (sheet?.length ?? 0)
  if (chars > MAX_IMAGE_CHARS) return fail("frames_too_large", "These frames are too large to send in one answer. Ask for fewer frames or a smaller width.")
  return ok(
    {
      revision: num(answer.revision) ?? null,
      sequenceId: answer.sequenceId ?? null,
      frames: frames.map(({ seconds: at, frame, width: w, height }) => ({ seconds: at, frame, width: w, height })),
      ...(warnings.length > 0 ? { warnings } : {}),
    },
    { frames: encoded, ...(sheet ? { sheet } : {}) },
  )
}
