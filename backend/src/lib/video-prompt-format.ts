import { promptSource } from "./video-prompt-source.js"

const ratios = ["16:9", "9:16", "1:1", "4:3", "3:4", "2:3", "3:2", "4:5", "5:4", "21:9"]
function value(token: string) {
  const [w, h] = token.split(":").map(Number)
  return w && h && w > 0 && h > 0 ? Math.log(w / h) : NaN
}

// The new draft's copy, history and Create Video handoff all read this
// value. The original analysis and previously saved requests stay intact.
export function preparePromptShape(body: { input: string; maxRetries?: number }) {
  if (body.maxRetries !== 2 || !promptSource({ ...body, maxRetries: undefined })) return
  const selection = JSON.parse(body.input)
  if (typeof selection.aspectRatio !== "string") return
  const target = value(selection.aspectRatio)
  if (!Number.isFinite(target)) return
  const distance = (ratio: string) => Math.abs(value(ratio) - target)
  selection.aspectRatio = ratios.reduce((a, b) => distance(a) <= distance(b) ? a : b)
  body.input = JSON.stringify(selection)
}

export const timingDirection = `
Keep exact millisecond endMs for the machine timeline. In the prose, show shot windows and action times in local seconds with at most one decimal (4.167 becomes 4.2s, 5.0 becomes 5s). Describe very brief beats in sequence instead of printing a zero-length span. Do not include aspect ratio or total duration in the prose: the app appends the standard aspect ratio and whole seconds for each clip.`

export function formatPrompts(output: unknown, ratio: string) {
  if (!ratios.includes(ratio)) return output
  const data = output as { clips?: { endMs: number; prompt: string }[] }
  if (!Array.isArray(data?.clips)) return output
  let start = 0
  return { ...data, clips: data.clips.map(clip => {
    const seconds = Math.ceil((clip.endMs - start) / 1000)
    start = clip.endMs
    // Only time expressions. Leave lens sizes, pricing, dialogue and other
    // numbers alone. Never change endMs or accumulate rounded boundaries.
    const text = clip.prompt.replace(/“[^”]*”|"[^"]*"|(?<=[–—-])\d+\.\d+(?=\s*[:\]])|\b\d+\.\d+(?=\s*(?:s(?:ec(?:ond)?s?)?\b|[-–—]\s*\d+(?:\.\d+)?(?:\s*s\b|\s*[:\]])))/gi,
      token => Number.isFinite(Number(token)) ? String(Math.round(Number(token) * 10) / 10) : token)
    return { ...clip, prompt: text.trim() + "\n\n" + ratio + " · " + seconds + "s" }
  }) }
}
