// The node fields a Seed Audio 1.5 separation's tracks fill (pure, so a test reads it without the worker).

/** Which node handle each of the model's track names fills. A prompted track the table does not name fills the first free one. */
const LAYER_FIELDS: Readonly<Record<string, string>> = {
  speaker: "vocalUrl",
  bgm: "instrumentalUrl",
  sfx: "otherUrl",
}
const SPARE_FIELDS = ["vocalUrl", "instrumentalUrl", "otherUrl", "drumsUrl", "bassUrl", "guitarUrl", "pianoUrl"] as const

/** The separation's tracks → the node's output fields (and every track, in order, under `tracks`). */
export function separationOutputFields(stored: ReadonlyArray<{ url: string; layer?: string }>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const spare = (): string | undefined => SPARE_FIELDS.find((f) => out[f] === undefined)
  for (const t of stored) {
    const named = t.layer ? LAYER_FIELDS[t.layer] : undefined
    const field = named && out[named] === undefined ? named : spare()
    if (field) out[field] = t.url
  }
  out.tracks = stored.map((t) => ({ url: t.url, ...(t.layer ? { layer: t.layer } : {}) }))
  out.audioUrl = out.vocalUrl ?? out.instrumentalUrl ?? stored[0]?.url
  return out
}
