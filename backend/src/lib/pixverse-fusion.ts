import { imageBindingFor } from "@nodaro/prompts/assembly"
import { getMaxVideoPromptChars, videoProviderReferenceSyntax, type VideoReferenceCounts } from "@nodaro/shared/models"

/** Keep the editor's numbered seats stable when giving a clip a custom name. */
export function pixverseFusionNames(prompt: string, counts: VideoReferenceCounts) {
  const names = new Map<string, string>()
  const aliases = new Set<string>()
  const sizes = { image: counts.images + (counts.frames ?? 0), video: counts.videos, audio: counts.audio }
  for (const [kind, count] of Object.entries(sizes)) {
    for (let i = 1; i <= count; i++) names.set(kind + i, kind + i)
  }
  const declarations = /@([a-zA-Z][a-zA-Z0-9]*):((?:image|video|audio)\d+)\b/g
  for (const [, name, seat] of prompt.matchAll(declarations)) {
    if (!seat || !name || !names.has(seat)) return { error: "The named Fusion reference is missing." }
    if (name.length > 64) return { error: "Use at most 64 characters per Fusion reference name." }
    if (names.get(seat) === name) continue
    if (names.get(seat) !== seat || aliases.has(name) || /^(image|video|audio)\d+$/.test(name)) {
      return { error: "Give each Fusion reference one unique name. Numbered input names are reserved." }
    }
    aliases.add(name)
    names.set(seat, name)
  }
  if (!prompt.trim()) return { error: "A PixVerse V7 Fusion prompt is required." }
  // Include the frame instruction in the same alias expansion and budget
  // during preflight and submission. Fusion cannot lock the first frame.
  const opening = counts.frames
    ? imageBindingFor(videoProviderReferenceSyntax("pixverse-v7")).frame(sizes.image, "opening")
    : ""
  const source = opening ? prompt.trimEnd() + " " + opening : prompt
  const canonical = source.replace(declarations, "@$2").replace(/@(image|video|audio)_(\d+)\b/g, "@$1$2")
  const budget = getMaxVideoPromptChars("pixverse-v7")
  let length = canonical.length
  const tooLong = "Shorten the Fusion prompt or its reference names."
  if (length > budget) return { error: tooLong }
  let error: string | undefined
  const text = canonical.replace(/@([a-zA-Z][a-zA-Z0-9]*)\b/g, (token, key: string, offset: number) => {
    const name = names.get(key) ?? (aliases.has(key) ? key : undefined)
    if (!name) {
      if (/^(image|video|audio)\d+$/.test(key)) error = `Missing Fusion reference ${token}.`
      return token
    }
    const replacement = `@${name}${canonical[offset + token.length] === " " ? "" : " "}`
    length += replacement.length - token.length
    if (length > budget) {
      error = tooLong
      return token
    }
    return replacement
  })
  return { names, text, error }
}

export function pixverseFusionProblem(prompt: unknown, counts: VideoReferenceCounts): string | undefined {
  if (!(counts.images || counts.audio || counts.videos)) return undefined
  if (typeof prompt !== "string" || !prompt.trim()) return "A PixVerse V7 Fusion prompt is required."
  return pixverseFusionNames(prompt, counts).error
}
