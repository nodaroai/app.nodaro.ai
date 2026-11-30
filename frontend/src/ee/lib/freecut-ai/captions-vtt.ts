/**
 * The original video's captions as a WebVTT file, made from what was heard of
 * it: the same cues the Captions agent lays on the edit, timed on the original
 * itself (the words are in seconds of the media). Every word said is kept,
 * fillers too, since the original still says them.
 */
import { captionCues } from "./edit-plan"
import type { HeardVideo } from "./run/types"

const pad = (n: number, width = 2) => String(n).padStart(width, "0")

/** A WebVTT timestamp, `hh:mm:ss.ttt`. */
export function vttTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000))
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`
}

/** Cue text as WebVTT reads it: one line, no markup, never an arrow ("-->" becomes "--&gt;"). */
const cueText = (text: string) => text.replace(/\s+/g, " ").trim().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/** The video's captions file, or null when nothing heard makes a cue. */
export function captionsVtt(heard: HeardVideo): string | null {
  const cues = captionCues(heard.words)
    .map((c) => ({ start: Math.max(0, Math.round(c.start * 1000)), end: Math.round(c.end * 1000), text: cueText(c.text) }))
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start && c.text !== "")
    .sort((a, b) => a.start - b.start)
  if (cues.length === 0) return null
  const blocks = cues.map((c) => `${vttTime(c.start / 1000)} --> ${vttTime(c.end / 1000)}\n${c.text}`)
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`
}
