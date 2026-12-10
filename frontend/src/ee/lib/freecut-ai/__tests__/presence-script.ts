import { vi } from "vitest"
import { presencePoster, type EditorLink } from "../editor-link"
import { createPresenceBoard, type PresenceBoard } from "../presence-board"
import { restingCrew, Show } from "../run/show"
import type { AgentId } from "../abilities"

// A scripted run of the panel's own show, and a window that records every message it is sent.

export const HOST = "https://tools.example"
const NAMES = Object.fromEntries(["lead", "cutter", "captions", "sound", "broll", "picture", "color", "framer", "director"].map((a) => [a, `Name of ${a}`])) as Record<AgentId, string>

/** The run's show as a module gives it (the panel's own, or a copy of an earlier one). */
export interface ShowModule {
  readonly restingCrew: typeof restingCrew
  readonly Show: typeof Show
}

/** A run as the panel plays one in a studio-layout editor: the crew at rest, a run with moves, marks and a question, the crew at rest again. */
export function playRun(link: EditorLink, run: ShowModule = { restingCrew, Show }) {
  link.presence(run.restingCrew(NAMES))
  const show = new run.Show(link, true, NAMES, () => 1, new AbortController().signal, true)
  show.setCrew(["cutter", "captions", "sound"])
  show.at("cutter", { item: "v1" }, { gesture: { kind: "click" }, note: "Cutting the pauses" })
  show.mark("cut-1", { color: "#ff7a5c", trackId: "t1", from: 30, to: 60 })
  show.at("captions", { target: "panel.media" }, { gesture: { kind: "type", text: "Hello", durationMs: 500 } })
  show.ask("cutter", true)
  show.push()
  show.ask("cutter", false)
  show.progress("sound", "prop.gain", 0.4, "Levels")
  show.unmark("cut-1")
  show.clear("captions")
  show.setCrew(["sound"])
  show.end()
  link.presence(run.restingCrew(NAMES))
}

/** Every message the editor's window was sent, whole. */
export function recorder() {
  const editor = { postMessage: vi.fn() }
  return { editor, frame: () => editor as unknown as Window, calls: () => editor.postMessage.mock.calls }
}

export function boardFor(frame: () => Window): PresenceBoard {
  return createPresenceBoard(presencePoster(frame, HOST))
}
