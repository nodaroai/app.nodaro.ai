import { z } from "zod"
import type { FastifyReply, FastifyRequest } from "fastify"
import { videoAnalysisResultSchema, type VideoAnalysisResult } from "@nodaro/shared/video"
import { referenceCategories } from "./video-prompt-references.js"
import { videoWriterBody } from "./video-prompt-writer.js"
import { promptSource } from "./video-prompt-source.js"
import { validTarget } from "./video-prompt-duration.js"
import { TRASHED_JOB_COLUMN } from "./public-job-data.js"
import { supabase } from "./supabase.js"
import { formatZodError } from "./zod-error.js"

const seconds = z.number().min(0).max(600)
export const promptRange = z.object({ startSec: seconds, endSec: seconds }).strict()
const request = z.object({
  analysisJobId: z.string().uuid(),
  ranges: z.array(promptRange).min(1).max(100).optional(),
  references: referenceCategories.optional(),
  targetSeconds: z.number().int().min(2).max(1200).optional(),
  maxSeconds: z.number().int().min(2).max(45).optional(),
  instructions: z.string().max(4000).optional(),
  promptQuoteCredits: z.number().int().nonnegative(),
  workflowId: z.string().optional(), nodeId: z.string().optional(),
  mcp_client: z.string().optional(), userId: z.string().optional(),
}).strict()
type Controls = z.infer<typeof request>
const round = (n: number) => Math.round(n * 1000) / 1000

export function writerSelection(result: VideoAnalysisResult, options: Controls) {
  const { meta, look, scenes } = result
  const { analysisJobId, instructions, references, targetSeconds, maxSeconds } = options
  const end = round(meta.durationSec)
  const ranges = options.ranges ?? [{ startSec: 0, endSec: end }]
  const spans: [number, number][] = []
  for (const range of ranges) {
    const a = round(range.startSec), b = round(range.endSec)
    const prev = spans.at(-1)
    if (a < 0 || b > end || b <= a || (prev && a < prev[1])) return
    if (prev && a === prev[1]) prev[1] = b
    else spans.push([a, b])
  }
  let elapsed = 0
  const selected = spans.flatMap(([a, b]) => {
    const base = elapsed
    elapsed += b - a
    return scenes.flatMap(s => {
      const from = round(Math.max(a, s.startSec)), to = round(Math.min(b, s.endSec))
      if (from >= to) return []
      return [{ ...s, source: { shotStartSec: s.startSec, shotEndSec: s.endSec, keepFromSec: from, keepToSec: to },
        startSec: round(base + from - a), endSec: round(base + to - a),
        transition: s.endSec < b ? s.transition : undefined, transitionOut: s.endSec < b ? s.transitionOut : undefined }]
    })
  })
  const totalMs = Math.round(elapsed * 1000)
  if (!selected.length || selected.length > 1000 || totalMs < 1 || totalMs > 600000) return
  const used = new Set(selected.flatMap(s => s.slotRefs))
  const subjects = result.slots.filter(s => used.has(s.slotId)).map(s => ({
    slotId: s.slotId, label: s.label, role: s.role, description: s.description,
    variations: s.variations?.filter(v => selected.some(shot => shot.slotVariations?.[s.slotId] === v.variationId))
      .map(v => ({ variationId: v.variationId, label: v.label, description: v.description })),
  }))
  const shots = selected.map((s, i) => ({
    source: s.source, startSec: s.startSec, endSec: s.endSec, timeOfDay: s.timeOfDay, storyJump: s.storyJump,
    shotType: s.shotType, camera: s.camera, angle: s.angle, speed: s.speed, effects: s.effects,
    transitionOut: i < selected.length - 1 ? s.transitionOut : undefined, audio: s.audio,
    visual: s.visualResolved || s.visual, text: s.onScreenText, textKind: s.onScreenTextKind,
    slotRefs: s.slotRefs, slotVariations: s.slotVariations, transition: i < selected.length - 1 ? s.transition : undefined,
  }))
  const durationSec = totalMs / 1000
  const body = videoWriterBody({
    analysisId: analysisJobId, subjects, shots, look, durationSec, totalMs, technique: false,
    selection: { startSec: spans[0]![0], endSec: spans.at(-1)![1], ranges: spans.length > 1 ? spans : undefined },
    aspectRatio: meta.aspectRatio, language: meta.language, transitionIn: spans[0]![0] === 0 ? result.transitionIn : undefined,
    instructions, references, targetSeconds, changeDuration: targetSeconds !== undefined,
    autoClip: maxSeconds === undefined, maxSeconds: Math.min(maxSeconds ?? 45, Math.max(2, Math.ceil(targetSeconds ?? durationSec))),
  })
  return validTarget(body.input) && promptSource(body) ? body : undefined
}

// Resolve the owner and immutable source before the standard structured-job
// credit guard. Never forward a caller-supplied model, timeline or schema.
export async function prepareVideoPrompts(req: FastifyRequest, reply: FastifyReply) {
  if (!req.userId) return reply.code(401).send({ error: { code: "unauthorized", message: "Authentication required." } })
  const parsed = request.safeParse(req.body)
  if (!parsed.success) return reply.code(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  const { analysisJobId, promptQuoteCredits, workflowId, nodeId, mcp_client } = parsed.data
  const { data, error } = await supabase.from("jobs").select("output_data")
    .eq("id", analysisJobId).eq("user_id", req.userId).is(TRASHED_JOB_COLUMN, null)
    .eq("status", "completed").eq("job_type", "video-analysis").eq("input_data->>type", "video-analysis")
    .in("input_data->>llmModel", ["smart", "lite"]).maybeSingle()
  if (error) return reply.code(503).send({ error: { code: "source_unavailable", message: "Unable to read the analysis." } })
  const result = videoAnalysisResultSchema.safeParse(data?.output_data?.json)
  if (!result.success) return reply.code(422).send({ error: { code: "invalid_analysis", message: "Choose your own completed Smart or Lite analysis." } })
  const body = writerSelection(result.data, parsed.data)
  if (!body) return reply.code(400).send({ error: { code: "invalid_selection", message: "Check source ranges and target duration, or select a shorter section." } })
  req.body = { ...body, promptQuoteCredits, workflowId, nodeId, mcp_client }
}
