/** What a Scene of a production hands on by the pip its wire leaves from: its last frame, its sound, or its clip. Both run engines read it here. */
export function sceneOutput(data: Readonly<Record<string, unknown>>, pip: string | null | undefined): string | undefined {
  const asset = pip === "last_frame" ? data.last_frame : pip === "audio_track" ? data.scene_audio_track : data.composite_video
  const url = asset !== null && typeof asset === "object" ? (asset as { readonly url?: unknown }).url : undefined
  return typeof url === "string" ? url : undefined
}
