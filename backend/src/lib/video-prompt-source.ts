import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"

// Origin is attribution, never an entitlement. Pin the authored system and
// output contract. A changed writer must be reviewed before it gets a grant.
const writerDigest = "7934d01ddb7749f8fc4ccb4a925347b8f97520a0a07f09f4be89eefc74afbd4b"
export const videoPromptSchema = { type: "object", required: ["clips"], properties: {
  clips: { type: "array", items: { type: "object", required: ["endMs", "prompt"],
    properties: { endMs: { type: "integer" }, prompt: { type: "string" } } } },
} }
export function promptSource(raw: unknown): string | undefined {
  const b = raw as Record<string, unknown> | undefined
  if (b?.origin !== "video-analysis" || b.schemaName !== "video_prompts" || b.llmModel !== "claude-opus-5.5"
    || b.videoUrl || b.analysisJobId || b.advancedMode || b.reasoningEffort || b.maxTokens || b.maxRetries != null
    || typeof b.system !== "string" || typeof b.input !== "string" || b.input.length > 100000
    || createHash("sha256").update(b.system).digest("hex") !== writerDigest || !isDeepStrictEqual(b.jsonSchema, videoPromptSchema)) return
  try {
    const selection = JSON.parse(b.input)
    if (typeof selection.analysisId === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(selection.analysisId)
      && Array.isArray(selection.shots) && selection.shots.length && selection.totalMs > 0 && selection.totalMs <= 600000
      && Number.isInteger(selection.maxSeconds) && selection.maxSeconds >= 2 && selection.maxSeconds <= 45) return selection.analysisId
  } catch { return }
}
