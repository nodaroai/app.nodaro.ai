/**
 * The agent's side, as the tests of its newer routes drive it: a request of
 * the MCP hop acting for an account through an OAuth app (with the MCP
 * session's grant), a tab paired straight through the panel's pairing route
 * (naming the command kinds it runs), and a command answered as that tab.
 */
import { expect } from "vitest"
import { withJobSubmissionContext } from "../../../lib/job-submission-context.js"
import { MCP_APP_HEADER, MCP_AUTH_KIND_HEADER } from "../../../lib/mcp-caller-auth.js"
import type { RelayCommand } from "../../lib/editor-agent/relay.js"
import { ME, PROJECT, jwt, until, type TestApp } from "./editor-agent-test-app.js"

/** Both editor scopes: what a connection granted the editor holds. */
export const EDITOR_SCOPES = ["workflows:read", "editor:read", "editor:write"] as const

export interface Who {
  userId?: string
  /** The credential the MCP session was opened with (null: none named). */
  credential?: string | null
  /** The OAuth app the MCP session was opened through (null: none named). */
  app?: string | null
  /** The MCP session's grant, carried into the request as `mcpInject` carries it; "none" carries no grant at all. */
  scopes?: readonly string[] | "none"
}

/** One request of the MCP hop: its headers, and the grant of the MCP session behind it. */
export function agentInject(t: TestApp, request: { method: "GET" | "POST" | "PUT"; url: string; payload?: unknown }, who: Who = {}) {
  const userId = who.userId ?? ME
  const scopes = who.scopes === undefined ? EDITOR_SCOPES : who.scopes
  const credential = who.credential === undefined ? "app_token" : who.credential
  const app = who.app === undefined ? "app-1" : who.app
  const send = () =>
    t.app.inject({
      ...request,
      payload: request.payload as never,
      headers: {
        "x-test-user": userId,
        "x-test-kind": "internal",
        "x-internal-import-via": "mcp",
        ...(credential === null ? {} : { [MCP_AUTH_KIND_HEADER]: credential }),
        ...(app === null ? {} : { [MCP_APP_HEADER]: app }),
      },
    })
  if (scopes === "none") return send()
  return withJobSubmissionContext({ userId, method: request.method, url: request.url, grant: scopes }, send)
}

export interface Tab {
  sessionId: string
  panelSecret: string
  rejoinToken: string
  /** The commands the tab's stream received. */
  commands: RelayCommand[]
  /** How often the stream heard that the crew changed. */
  crewChanges: () => number
  detach: () => Promise<void>
}

/**
 * A session of ME's opened by app-1, paired with a tab that names `commandKinds`
 * (none: a panel older than the list) and says whether it draws the crew
 * (`drawsCrew`: by default a tab that runs shows does), its stream attached
 * through the relay.
 */
export async function pairedTab(
  t: TestApp,
  opts: { grant?: "read" | "edit"; commandKinds?: string[]; drawsCrew?: boolean; attach?: boolean; userId?: string; appId?: string } = {},
): Promise<Tab> {
  const drawsCrew = opts.drawsCrew ?? opts.commandKinds?.includes("show") ?? false
  const userId = opts.userId ?? ME
  const created = await t.store.create({ userId, appId: opts.appId ?? "app-1", clientName: "Example App", agentName: null, grant: opts.grant ?? "edit", projectId: PROJECT })
  const pair = await t.app.inject({
    method: "POST",
    url: "/v1/editor-agent/pair",
    headers: jwt(userId),
    payload: { token: created.token, projectId: PROJECT, editorReady: true, ...(opts.commandKinds ? { commandKinds: opts.commandKinds } : {}), ...(drawsCrew ? { drawsCrew } : {}) },
  })
  expect(pair.statusCode, pair.body).toBe(200)
  const { sessionId, panelSecret, rejoinToken } = pair.json() as { sessionId: string; panelSecret: string; rejoinToken: string }
  const commands: RelayCommand[] = []
  let crewChanges = 0
  let detach: () => Promise<void> = async () => undefined
  if (opts.attach !== false) {
    const attached = await t.relay.attach(sessionId, "stream-1", {
      onCommand: (command) => commands.push(command),
      onEnded: () => undefined,
      onSuperseded: () => undefined,
      onCrewChanged: () => void crewChanges++,
    })
    if (!attached) throw new Error("the stream did not attach")
    detach = attached
  }
  return { sessionId, panelSecret, rejoinToken, commands, crewChanges: () => crewChanges, detach }
}

/** Sends a command as the agent `who` and answers it as the tab with `answer`. */
export async function roundTrip(t: TestApp, tab: Tab, kind: string, args: Record<string, unknown>, answer: Record<string, unknown>, who: Who = {}) {
  const before = tab.commands.length
  const call = agentInject(t, { method: "POST", url: `/v1/editor-agent/internal/sessions/${tab.sessionId}/commands`, payload: { kind, args } }, who)
  await until(() => tab.commands.length > before)
  const command = tab.commands.at(-1)!
  const panelAnswer = await t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${tab.sessionId}/replies`,
    headers: { ...jwt(), "x-editor-panel": tab.panelSecret },
    payload: { commandId: command.commandId, ...answer },
  })
  return { command, panelAnswer, res: await call }
}

/** The tab's heartbeat, saying what it runs and whether it draws the crew (neither: a panel older than both). */
export function heartbeatOf(t: TestApp, tab: Pick<Tab, "sessionId" | "panelSecret">, says: { commandKinds?: string[]; drawsCrew?: boolean } = {}) {
  return t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${tab.sessionId}/heartbeat`,
    headers: { ...jwt(), "x-editor-panel": tab.panelSecret },
    payload: { projectId: PROJECT, ...says },
  })
}
