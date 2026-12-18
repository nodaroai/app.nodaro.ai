/**
 * The page the agent-run spending-limit dialog's browser check frames (run-limit-dialog.spec.ts): the REAL dialog
 * (run-limit-dialog.tsx), with its real press rule (allow-press.ts) and presence tracker (panel-presence.ts), on a
 * panel-sized page. Stand-ins: the run it asks about, the run port (what the press rule reads of it), the answer
 * callbacks, and the language module and store (vite.config.ts: the real English and Hebrew strings only).
 * Built by vite.config.ts in production mode; never part of the app's own build.
 *
 * Query: `lang` (`he`: Hebrew, laid out right to left; anything else: English).
 */
import "@/globals.css"
import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { RunLimitDialog, type WaitingRun } from "@/ee/components/freecut-ai/agent/run-limit-dialog"
import { panelPresence } from "@/ee/components/freecut-ai/agent/panel-presence"
import type { RunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import { MUSIC_STYLE_MAX, PICTURE_INSTRUCTION_MAX } from "@/ee/lib/freecut-ai/agent/run-plan-caps"
import { EDIT_STEPS } from "@/ee/lib/freecut-ai/edit-plan"
import { useLocaleStore } from "@/lib/locale-store"

/** What the check opens: a short run, or one at the real caps (a 100-character app name, every step, both texts at their longest). */
export interface OpenOptions {
  readonly long?: boolean
}

declare global {
  interface Window {
    __dialog?: {
      readonly open: (options?: OpenOptions) => void
      readonly answers: () => { readonly allows: number; readonly declines: number }
    }
  }
}

const { locale } = useLocaleStore.getState()
document.documentElement.lang = locale
document.documentElement.dir = locale === "he" ? "rtl" : "ltr"

// The panel watches whether the person is at work in it from its start, before any dialog opens.
panelPresence()

// The run port as the press rule reads it: the panel on screen, no limit told yet, and no layout news (the editor's
// page is not here to send any).
const port = {
  panelShown: () => true,
  limit: () => null,
  subscribe: () => () => {},
  onLayout: () => () => {},
} as Partial<RunPort> as RunPort
const answers = { allows: 0, declines: 0 }
let ask: (run: WaitingRun | null) => void = () => {}
let n = 0

function runOf({ long = false }: OpenOptions): WaitingRun {
  n += 1
  const steps = long ? [...EDIT_STEPS] : ["pauses", "captions", "music"]
  return {
    runId: `run_check_${n}`,
    quote: {
      quoteId: `q_check_${n}`,
      plan: { steps, musicStyle: long ? "M".repeat(MUSIC_STYLE_MAX) : "calm piano", picture: { instruction: long ? "P".repeat(PICTURE_INSTRUCTION_MAX) : "warmer colours" } } as never,
      asked: null,
      video: null,
      parts: [],
      willDo: steps.map((step) => ({ step })) as never,
      cannot: [],
      alreadyDone: [],
      total: 30,
      estimate: long,
    },
    limit: { set: false, credits: 0, spent: 0, left: 0 },
    // The app's name at the cap the server keeps it to.
    clientName: long ? "N".repeat(100) : "Example App",
    start: () => {},
  }
}

function Panel() {
  const [run, setRun] = useState<WaitingRun | null>(null)
  useEffect(() => {
    ask = setRun
  }, [])
  return (
    <div className="flex h-dvh w-full flex-col gap-2 bg-[#161616] p-3 text-white">
      <button id="panel-button" type="button" className="rounded border px-2 py-1">
        Panel
      </button>
      <div className="flex-1" />
      {run ? (
        <RunLimitDialog
          key={run.runId}
          run={run}
          port={port}
          onAllow={async () => {
            answers.allows += 1
            setRun(null)
            return null
          }}
          onDecline={() => {
            answers.declines += 1
            setRun(null)
          }}
        />
      ) : null}
    </div>
  )
}

window.__dialog = {
  open: (options = {}) => ask(runOf(options)),
  answers: () => ({ ...answers }),
}
createRoot(document.getElementById("root")!).render(<Panel />)
