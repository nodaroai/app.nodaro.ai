/** The id a Reference Audio node's file upload is tracked under: shown in its settings panel and on its card. */
export function referenceAudioUploadId(nodeId: string): string {
  return `${nodeId}:audio-file`
}
