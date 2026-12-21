/**
 * An agent session in the framed Edit with AI panel. Inert until the page's
 * INIT carries an agent link or a rejoin: before that it makes no request,
 * posts nothing and listens for nothing, so the panel works exactly as without
 * it. From then on, for the frame's life, it hands every INIT to the session
 * (`agent-session.ts`) and the page's NODARO_AGENT_DISCONNECT to Disconnect.
 *
 * It keeps its own line to the editor beside the panel's. What the session's
 * crew draws over the editor goes to the frame's presence board (`board`), as
 * its agent layer, so it never wipes out the panel's own run; the crew's lines
 * go to the editor's log. Unmounting ends nothing (a reload rejoins); the
 * session is let go a tick later, so React's development double mount keeps
 * the one session it started.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useT } from "@/lib/i18n"
import { createEditorLink, type AgentLinkRequests, type EditorLink } from "@/ee/lib/freecut-ai/editor-link"
import type { HostInit } from "@/ee/lib/freecut-ai/frame-host"
import type { PresenceBoard } from "@/ee/lib/freecut-ai/presence-board"
import type { RunPort } from "@/ee/lib/freecut-ai/agent/run-port"
import type { ExportFlow } from "@/ee/lib/freecut-ai/agent/export-flow"
import { createAgentApi } from "@/ee/lib/freecut-ai/agent/agent-api"
import { NODARO_AGENT_DISCONNECT } from "@/ee/lib/freecut-ai/agent/agent-protocol"
import { createAgentSession, type AgentSession, type AgentSessionView } from "@/ee/lib/freecut-ai/agent/agent-session"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"
import { crewDrawnHere } from "@/ee/lib/freecut-ai/agent/crew-drawn"

interface Held {
  readonly session: AgentSession
  readonly link: EditorLink & AgentLinkRequests
  letGo: ReturnType<typeof setTimeout> | null
}

export interface AgentSessionHandle {
  readonly view: AgentSessionView
  readonly disconnect: () => void
}

export function useAgentSession({
  host,
  userId,
  board,
  cardsInView = true,
  runs,
  exports,
}: {
  readonly host: HostInit | null
  readonly userId: string | null
  readonly board?: PresenceBoard
  /** The page's run port: the panel beside it can carry out the session's agent runs (none: no runs here). */
  readonly runs?: RunPort
  /** The page's agent exports (none: no exports here). */
  readonly exports?: ExportFlow
  /** The page's current view shows the agent badge, and with it the crew's cards. */
  readonly cardsInView?: boolean
}): AgentSessionHandle {
  const t = useT()
  const offered = !!host && (host.init.agentLink !== undefined || host.init.agentRejoin !== undefined)
  const [active, setActive] = useState(false)
  if (offered && !active) setActive(true)
  const [view, setView] = useState<AgentSessionView>({ phase: "idle" })
  const held = useRef<Held | null>(null)
  const origin = active ? (host?.origin ?? null) : null
  // What the session reads when it draws or says what it draws: always the newest.
  const latest = useRef({ t, board, cardsInView })
  useEffect(() => {
    latest.current = { t, board, cardsInView }
  })

  useEffect(() => {
    if (!origin) return
    let current = held.current
    if (current?.letGo) {
      clearTimeout(current.letGo)
      current.letGo = null
    }
    if (!current) {
      const link = createEditorLink(() => window.parent, origin)
      const session = createAgentSession({
        api: createAgentApi(),
        link,
        clock: browserClock,
        post: (type, payload) => window.parent.postMessage({ type, payload }, origin),
        onChange: setView,
        stage: {
          presence: (cursors, highlights, crew) => latest.current.board?.setAgent(cursors, highlights, crew),
          activity: (lines) => {
            link.activity?.(lines)
            latest.current.board?.wroteLines(lines)
          },
        },
        notesShown: () => latest.current.board?.notesShown() ?? false,
        watchNotes: (listener) => latest.current.board?.watchNotes(listener) ?? (() => undefined),
        drawsCrew: (init) => crewDrawnHere(init ?? { capabilities: [] }, { cardsInView: latest.current.cardsInView }),
        outsideName: () => latest.current.t("freecutAi.agent.crew.outsideAgent"),
        ...(runs ? { runs } : {}),
        ...(exports ? { exports } : {}),
      })
      current = { session, link, letGo: null }
      held.current = current
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== origin) return
      const data = event.data as { type?: unknown } | null
      if (data?.type === NODARO_AGENT_DISCONNECT) held.current?.session.disconnect()
    }
    // The frame shown or hidden changes its size: whether the crew is drawn may have changed with it.
    const onResize = () => held.current?.session.recheck()
    window.addEventListener("message", onMessage)
    window.addEventListener("resize", onResize)
    const mine = current
    return () => {
      window.removeEventListener("message", onMessage)
      window.removeEventListener("resize", onResize)
      mine.letGo = setTimeout(() => {
        mine.session.dispose()
        mine.link.dispose()
        if (held.current === mine) held.current = null
      }, 0)
    }
  }, [origin, runs, exports])

  useEffect(() => {
    if (origin && host) held.current?.session.update(host.init, userId)
  }, [origin, host, userId])

  const disconnect = useCallback(() => held.current?.session.disconnect(), [])
  return { view, disconnect }
}
