import { vi } from "vitest"
import type { ApiResult } from "../agent-api"
import { NODARO_AGENT_EXPORT_STATE } from "../agent-protocol"
import { browserClock } from "../agent-stream"
import { createExportFlow, type ExportFlowDeps, type ExportServer } from "../export-flow"
import type { ExportReport } from "../export-reporter"
import { createRunPort, type RunControls } from "../run-port"

export const EXP = "exp_0f8fad5b-d9cb-469f-a165-70867728950e"
export const EXP2 = "exp_7c9e6679-7425-40de-944b-e07fc1f90ae7"
export const ASSET = "11111111-2222-4333-8444-555555555555"
export const ORIGIN = "https://tools.example"
/** The page that frames the panel, as `window.parent` is compared: by identity. */
export const PARENT = { name: "page" }

/** The panel's window as the flow listens to it: messages are handed to its listeners as sent. */
export function fakeWindow() {
  const listeners = new Set<(event: MessageEvent) => void>()
  return {
    addEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MessageEvent) => void) => listeners.delete(listener),
    send(event: { readonly data: unknown; readonly origin: string; readonly source: unknown }) {
      for (const listener of [...listeners]) listener(event as MessageEvent)
    },
    listening: () => listeners.size,
  }
}

/** A run port whose panel holds no run unless told. */
export function runPortWith(held: () => string | null = () => null, personBusy: () => boolean = () => false) {
  const port = createRunPort({ clock: browserClock })
  const controls: RunControls = {
    quote: vi.fn(),
    start: vi.fn(),
    answer: vi.fn(),
    stop: vi.fn(),
    held: vi.fn(held),
    stopAgentRuns: vi.fn(),
    personBusy: vi.fn(personBusy),
  }
  port.register(controls)
  return { port, controls }
}

/** An export flow on a page that answers as the test says, with a server that takes everything. */
export function exportFlowHarness(overrides: Partial<ExportFlowDeps> = {}, serverOverrides: Partial<ExportServer> = {}) {
  const win = fakeWindow()
  const posted: Array<{ readonly type: string; readonly payload: Record<string, unknown> }> = []
  const reports: ExportReport[] = []
  const server: ExportServer = {
    clientName: "Example Desktop",
    report: vi.fn(async (_id: string, body: ExportReport): Promise<ApiResult<null>> => {
      reports.push(body)
      return { ok: true, value: null }
    }),
    allow: vi.fn(async (): Promise<ApiResult<{ readonly state: string }>> => ({ ok: true, value: { state: "starting" } })),
    ...serverOverrides,
  }
  const runs = overrides.runs ?? runPortWith().port
  const flow = createExportFlow({
    clock: browserClock,
    post: (type, payload) => posted.push({ type, payload }),
    window: win as unknown as Pick<Window, "addEventListener" | "removeEventListener">,
    parent: () => PARENT,
    origin: ORIGIN,
    runs,
    ...overrides,
  })
  const detach = flow.attach()
  flow.setServer(server)
  /** The page says how the export stands. */
  const page = (payload: Record<string, unknown>, from: { readonly origin?: string; readonly source?: unknown } = {}) =>
    win.send({ data: { type: NODARO_AGENT_EXPORT_STATE, payload }, origin: from.origin ?? ORIGIN, source: from.source ?? PARENT })
  return { flow, win, posted, reports, server, runs, page, detach }
}
