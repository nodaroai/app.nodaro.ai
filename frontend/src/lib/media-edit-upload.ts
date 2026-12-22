/**
 * The id an editor's save is tracked under (the picture saved from the image
 * editor, the video exported from the video editor), per node: the editor
 * shows its progress with Cancel, or a failure with Retry, while it saves.
 */
export function mediaEditUploadId(nodeId: string, kind: "image" | "video"): string {
  return `${nodeId}:${kind}-edit`
}
