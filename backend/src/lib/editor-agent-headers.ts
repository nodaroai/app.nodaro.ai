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
 * keeps it for the request when the run checks out; one that does not is
 * refused where the request would reserve a hold, and dropped only where it
 * cannot name one of the person's runs (runs off, another sign-in, malformed).
 */
export const EDITOR_RUN_HEADER = "x-editor-run"
