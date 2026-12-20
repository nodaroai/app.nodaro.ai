/**
 * The person's say-so before an agent saves finished videos to their Media:
 * the first export an app starts in a session waits for it (`export-flow.ts`).
 * The dialog names the app (as text, in its own `<bdi>`) and says what an
 * export does: render the open project, save the video to Media and add an
 * "Exported" version to History, which the person can cancel from the editor
 * page. Allow lets this app's exports in the session go without asking again;
 * the server takes it first, and only then is the page told to start. An Allow
 * the server did not take leaves the question open with a note. "Not now"
 * declines the export; so do Escape and the browser closing the dialog.
 *
 * How it opens and when Allow works are the shared dialog's
 * (`agent-allow-dialog.tsx`), as for a run's spending limit.
 */
import { useSyncExternalStore } from "react"
import { interpolateNodes, useT } from "@/lib/i18n"
import type { ExportFlow, ExportWaiting } from "@/ee/lib/freecut-ai/agent/export-flow"
import type { RunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import { AgentAllowDialog } from "./agent-allow-dialog"

export function ExportAllowDialog({ waiting, port, onAllow, onDecline }: {
  readonly waiting: ExportWaiting
  readonly port: RunPort
  /** Sends the person's Allow: `failed` leaves the question open. */
  readonly onAllow: () => Promise<"taken" | "failed" | "gone">
  readonly onDecline: () => void
}) {
  const t = useT()
  const app = waiting.clientName ? <bdi>{waiting.clientName}</bdi> : null
  return (
    <AgentAllowDialog
      port={port}
      title={app ? interpolateNodes(t("freecutAi.agent.export.title"), { app }) : t("freecutAi.agent.export.titleOutside")}
      restartKey={waiting.exportId}
      enabled
      onAllow={async () => ((await onAllow()) === "failed" ? "failed" : null)}
      noteText={() => t("freecutAi.agent.export.allowFailed")}
      onDecline={onDecline}
    >
      <p className="text-xs leading-snug text-white/85">{t("freecutAi.agent.export.will")}</p>
    </AgentAllowDialog>
  )
}

const noop = () => () => undefined

/** The dialog for the export waiting for the person, if any: keyed by the export, so another one's is a new dialog with its own wait. */
export function useExportAllowDialog(flow: ExportFlow | undefined, port: RunPort | undefined) {
  const waiting = useSyncExternalStore(flow?.subscribe ?? noop, () => flow?.waiting() ?? null)
  if (!waiting || !flow || !port) return null
  return <ExportAllowDialog key={waiting.exportId} waiting={waiting} port={port} onAllow={() => flow.allow(waiting.exportId)} onDecline={() => flow.decline(waiting.exportId)} />
}
