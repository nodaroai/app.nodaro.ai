/**
 * `/embed/edit-with-ai` — Edit with AI for a product that embeds the video
 * editor (Studio): the same panel the workflow editor shows beside its editor,
 * framed beside the host's.
 *
 * Three handshakes, all with the page that frames this one and no other:
 * - the session: that page hands over its sign-in (`useEmbedSessionHandoff`,
 *   first-party origins only). Until it lands nothing can start, and without
 *   one the panel says to sign in; it never redirects inside the frame.
 * - the editor: that page says what the editor can do and which videos it can
 *   give an address for (`useAiPanelHost`), and carries every edit request on
 *   to the editor, which takes commands only from the page that frames it.
 * - closing: the panel's close button asks that page to close it.
 * - an agent session, only when that page hands over an agent's link or a
 *   rejoin (`useAgentSession`): its badge shows above the panel, with a live
 *   card for each agent the session declared.
 *
 * What the panel's run and an agent session draw over the editor goes out
 * through one presence board, so neither wipes out the other's picture.
 *
 * One run port, made here beside the board, lets the agent session hand the
 * panel an Edit with AI run an agent asked for (`run-port.ts`). When such a run
 * waits for the person (its spending limit, its question) while the page does
 * not show the panel, the page is asked to show it (NODARO_AI_PANEL_NEEDS_YOU).
 *
 * Beside it, the page's agent exports (`export-flow.ts`): the session hands an
 * agent's export to the page through it, and an export waiting for the
 * person's Allow shows its dialog here, over the panel or the note.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { NODARO_AI_PANEL_CLOSE, NODARO_AI_PANEL_LAYOUT, aiPanelOffered } from "@nodaro/shared/media"
import { useAuth } from "@/hooks/use-auth"
import { useEmbedSessionHandoff } from "@/hooks/use-embed-session-handoff"
import { hasCredits } from "@/lib/edition"
import { useT, type MessageKey } from "@/lib/i18n"
import AiEditPanel from "@/ee/components/freecut-ai/ai-edit-panel"
import { PRESENCE_NOTES_UNLOGGED_CAPABILITY, presencePoster } from "@/ee/lib/freecut-ai/editor-link"
import { createPresenceBoard } from "@/ee/lib/freecut-ai/presence-board"
import { createRunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import { NODARO_AI_PANEL_NEEDS_YOU } from "@/ee/lib/freecut-ai/agent/agent-protocol"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"
import { createExportFlow } from "@/ee/lib/freecut-ai/agent/export-flow"
import { useExportAllowDialog } from "@/ee/components/freecut-ai/agent/export-allow-dialog"
import { useAiPanelHost } from "@/ee/components/freecut-ai/frame/use-ai-panel-host"
import AgentBadge from "@/ee/components/freecut-ai/agent/agent-badge"
import { useAgentSession } from "@/ee/components/freecut-ai/agent/use-agent-session"

export default function EditWithAiFramePage() {
  const t = useT()
  const host = useAiPanelHost()
  const { awaitingHandoff } = useEmbedSessionHandoff()
  const { user, loading } = useAuth()
  const parent = useCallback(() => window.parent, [])
  const hostOrigin = host.kind === "ready" ? host.origin : null
  // What the editor can do now, read by the board at each post; whether the page shows the panel, read by the run port.
  const capabilities = useRef<readonly string[]>([])
  const panelShown = useRef<boolean | undefined>(undefined)
  useEffect(() => {
    if (host.kind === "ready") {
      capabilities.current = host.init.capabilities
      panelShown.current = host.init.pageLayout?.panelShown
    }
  })
  const board = useMemo(
    () => (hostOrigin ? createPresenceBoard(presencePoster(parent, hostOrigin), { notesUnlogged: () => capabilities.current.includes(PRESENCE_NOTES_UNLOGGED_CAPABILITY) }) : undefined),
    [parent, hostOrigin],
  )
  const runPort = useMemo(
    () =>
      hostOrigin
        ? createRunPort({
            clock: browserClock,
            panelShown: () => panelShown.current !== false,
            needsYou: () => {
              if (panelShown.current !== true) window.parent.postMessage({ type: NODARO_AI_PANEL_NEEDS_YOU, payload: {} }, hostOrigin)
            },
          })
        : undefined,
    [hostOrigin],
  )
  const exports = useMemo(
    () =>
      hostOrigin && runPort
        ? createExportFlow({
            clock: browserClock,
            post: (type, payload) => window.parent.postMessage({ type, payload }, hostOrigin),
            window,
            parent: () => window.parent,
            origin: hostOrigin,
            runs: runPort,
          })
        : undefined,
    [hostOrigin, runPort],
  )
  useEffect(() => exports?.attach(), [exports])
  const exportDialog = useExportAllowDialog(exports, runPort)
  // The page's word on whether the panel is on screen changed: a dialog asking the person starts its wait over.
  const shownNow = host.kind === "ready" ? host.init.pageLayout?.panelShown : undefined
  useEffect(() => {
    runPort?.layoutChanged()
  }, [runPort, shownNow])
  // Every view of this page with an agent session shows its badge, and with it the crew's cards.
  const agent = useAgentSession({ host: host.kind === "ready" && hasCredits() ? host : null, userId: user?.id ?? null, board, cardsInView: host.kind === "ready" && hasCredits(), runs: runPort, exports })
  const badge =
    agent.view.phase === "idle" ? null : (
      <>
        <AgentBadge view={agent.view} onDisconnect={agent.disconnect} />
        {exportDialog}
      </>
    )
  const close = useCallback(() => {
    if (hostOrigin) window.parent.postMessage({ type: NODARO_AI_PANEL_CLOSE, payload: {} }, hostOrigin)
  }, [hostOrigin])
  const layout = useCallback(
    (wide: boolean) => {
      if (hostOrigin) window.parent.postMessage({ type: NODARO_AI_PANEL_LAYOUT, payload: { wide } }, hostOrigin)
    },
    [hostOrigin],
  )

  // Once shown, the panel stays: a later INIT (a list that changed, an editor reloading) never
  // unmounts it, which would end a run in progress and forget what it did and what it can undo.
  // It shows before the host has a video for it too: everything it can do, with a note on which videos it works on.
  const ready = host.kind === "ready" && !!user && aiPanelOffered(host.init.capabilities)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (ready) setShown(true)
  }, [ready])

  if (!hasCredits()) return <FrameNote text={t("freecutAi.frame.unavailable")} />
  if (host.kind === "ready" && (ready || shown)) {
    // The host loaded each video under the name it sends, so the run tells them apart by it.
    return (
      <div className="flex h-dvh w-full flex-col bg-[#161616]">
        {badge}
        <div className="flex min-h-0 w-full flex-1">
          <AiEditPanel
            editorWindow={parent}
            editorOrigin={host.origin}
            videos={host.init.videos}
            openedVideoUrl={host.init.openedVideoUrl}
            matchByName
            capabilities={host.init.capabilities}
            onClose={close}
            onLayout={layout}
            project={host.init.project ?? 0}
            className="w-full"
            noVideoNote={t("freecutAi.frame.noVideos")}
            presenceBoard={board}
            runPort={runPort}
          />
        </div>
      </div>
    )
  }
  if (host.kind === "alone") return <FrameNote text={t("freecutAi.frame.openFromEditor")} />
  if (host.kind === "waiting") return <FrameNote text={t("freecutAi.frame.connecting")} busy />
  if (awaitingHandoff || loading) {
    if (!user) return <FrameNote text={t("freecutAi.frame.signingIn")} busy top={badge} />
  }
  if (!user) return <FrameNote text={t("freecutAi.frame.signIn")} link={{ href: "/login", key: "freecutAi.frame.signInLink" }} top={badge} />
  if (!aiPanelOffered(host.init.capabilities)) {
    return host.init.capabilities.length === 0
      ? <FrameNote text={t("freecutAi.frame.waitingEditor")} busy top={badge} />
      : <FrameNote text={t("freecutAi.frame.editorTooOld")} top={badge} />
  }
  return <FrameNote text={t("freecutAi.frame.connecting")} busy top={badge} />
}

function FrameNote({ text, busy = false, link, top }: { readonly text: string; readonly busy?: boolean; readonly link?: { readonly href: string; readonly key: MessageKey }; readonly top?: ReactNode }) {
  const t = useT()
  return (
    <div className="relative flex h-dvh w-full flex-col items-center justify-center gap-3 bg-[#161616] px-6 text-center text-white" role="status">
      {top ? <div className="absolute inset-x-0 top-0 text-start">{top}</div> : null}
      {busy ? <Loader2 className="h-5 w-5 animate-spin text-white/50" aria-hidden /> : null}
      <p className="text-sm leading-relaxed text-white/75">{text}</p>
      {link ? (
        <a href={link.href} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-white underline underline-offset-2">
          {t(link.key)}
        </a>
      ) : null}
    </div>
  )
}
