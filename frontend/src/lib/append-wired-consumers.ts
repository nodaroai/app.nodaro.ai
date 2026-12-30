/** Consumers that APPEND the wired prompt to the typed one (`appendWired` in
 *  computeNodePrompt) instead of using it as a fallback — so a typed prompt
 *  never makes their wire dead. */
export const APPEND_WIRED_CONSUMERS: ReadonlySet<string> = new Set(["generate-image", "generate-video", "generate-video-pro", "edit-video-pro", "generate-3d-scene"])
