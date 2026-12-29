/** The kinds of value a published Component's input or output handle can carry. */
export const COMPONENT_HANDLE_KINDS = ["image", "video", "audio", "text"] as const

/**
 * The handles a Component cannot be published with: one whose value is not a
 * picture, a video, a sound or a text (a 3D model, today). The publish dialog
 * names them and holds the Publish button, so the creator reads why before a
 * request is sent.
 */
export function unpublishableComponentHandles<T extends { readonly type: string }>(handles: { readonly inputs: readonly T[]; readonly outputs: readonly T[] }): T[] {
  const kinds: readonly string[] = COMPONENT_HANDLE_KINDS
  return [...handles.inputs, ...handles.outputs].filter((handle) => !kinds.includes(handle.type))
}
