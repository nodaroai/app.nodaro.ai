/**
 * The header an editor tab's Edit with AI panel names its paired agent
 * session with (the panel secret pairing handed out; `ee/routes/editor-agent.ts`).
 * Core, so the app's CORS settings can allow it without reaching into `ee/`.
 */
export const EDITOR_PANEL_HEADER = "x-editor-panel"
