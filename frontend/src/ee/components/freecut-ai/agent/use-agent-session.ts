/**
 * An agent session in the framed Edit with AI panel. Inert until the page's
 * INIT carries an agent link or a rejoin: before that it makes no request,
 * posts nothing and listens for nothing, so the panel works exactly as without
 * it. From then on, for the frame's life, it hands every INIT to the session
 * (`agent-session.ts`) and the page's NODARO_AGENT_DISCONNECT to Disconnect.
 *
 * It keeps its own line to the editor beside the panel's. Unmounting ends
 * nothing (a reload rejoins); the session is let go a tick later, so React's
 * development double mount keeps the one session it started.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { createEditorLink, type AgentLinkRequests, type EditorLink } from "@/ee/lib/freecut-ai/editor-link"
import type { HostInit } from "@/ee/lib/freecut-ai/frame-host"
import { createAgentApi } from "@/ee/lib/freecut-ai/agent/agent-api"
import { NODARO_AGENT_DISCONNECT } from "@/ee/lib/freecut-ai/agent/agent-protocol"
import { createAgentSession, type AgentSession, type AgentSessionView } from "@/ee/lib/freecut-ai/agent/agent-session"
import { browserClock } from "@/ee/lib/freecut-ai/agent/agent-stream"

interface Held {
  readonly session: AgentSession
  readonly link: EditorLink & AgentLinkRequests
  letGo: ReturnType<typeof setTimeout> | null
}

export interface AgentSessionHandle {
  readonly view: AgentSessionView
  readonly disconnect: () => void
}

export function useAgentSession({ host, userId }: { readonly host: HostInit | null; readonly userId: string | null }): AgentSessionHandle {
  const offered = !!host && (host.init.agentLink !== undefined || host.init.agentRejoin !== undefined)
  const [active, setActive] = useState(false)
  if (offered && !active) setActive(true)
  const [view, setView] = useState<AgentSessionView>({ phase: "idle" })
  const held = useRef<Held | null>(null)
  const origin = active ? (host?.origin ?? null) : null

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
      })
      current = { session, link, letGo: null }
      held.current = current
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== origin) return
      const data = event.data as { type?: unknown } | null
      if (data?.type === NODARO_AGENT_DISCONNECT) held.current?.session.disconnect()
    }
    window.addEventListener("message", onMessage)
    const mine = current
    return () => {
      window.removeEventListener("message", onMessage)
      mine.letGo = setTimeout(() => {
        mine.session.dispose()
        mine.link.dispose()
        if (held.current === mine) held.current = null
      }, 0)
    }
  }, [origin])

  useEffect(() => {
    if (origin && host) held.current?.session.update(host.init, userId)
  }, [origin, host, userId])

  const disconnect = useCallback(() => held.current?.session.disconnect(), [])
  return { view, disconnect }
}
