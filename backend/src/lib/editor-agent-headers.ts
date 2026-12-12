/**
 * The header an editor tab's Edit with AI panel names its paired agent
 * session with (the panel secret pairing handed out; `ee/routes/editor-agent.ts`).
 * Core, so the app's CORS settings can allow it without reaching into `ee/`.
 */
export const EDITOR_PANEL_HEADER = "x-editor-panel"

/**
 * The header the same panel names an agent-started Edit with AI run with, on
 * each job request of that run: `<sessionId>/<runId>`, beside its
 * `EDITOR_PANEL_HEADER` (`lib/editor-agent-run.ts`). A claim only: the server
 * keeps it for the request when the run checks out, and drops it otherwise.
 */
export const EDITOR_RUN_HEADER = "x-editor-run"
