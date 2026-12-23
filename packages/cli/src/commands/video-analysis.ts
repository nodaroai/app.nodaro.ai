import { Command, InvalidArgumentError, Option } from "commander"
import type { VideoAnalysisPromptsInput } from "@nodaro/sdk/llm"
import { buildClient, handleError } from "../client.js"
import { reportQueuedJob } from "../util.js"

type Flags = { profile?: string; watch?: boolean; json?: boolean; pollInterval?: number }
type Client = ReturnType<typeof buildClient>

function runFlags(cmd: Command) {
  return cmd.option("--profile <name>").option("--json").option("--watch", "wait for the job result")
    .option("--poll-interval <ms>", "polling interval", integer, 2000)
}

function integer(value: string) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new InvalidArgumentError("Expected a whole number.")
  return Number(value)
}

function ranges(value: string, previous: NonNullable<VideoAnalysisPromptsInput["ranges"]> = []) {
  if (!/^\d+(\.\d+)?:\d+(\.\d+)?$/.test(value)) throw new InvalidArgumentError("Expected start:end in seconds.")
  const [startSec, endSec] = value.split(":").map(Number) as [number, number]
  if (endSec <= startSec || endSec > 600 || startSec < (previous.at(-1)?.endSec ?? 0)) {
    throw new InvalidArgumentError("Use ordered, non-overlapping ranges within the source.")
  }
  return [...previous, { startSec, endSec }]
}

async function submit(opts: Flags, start: (client: Client) => Promise<{ jobId: string }>) {
  try {
    const client = buildClient(opts.profile)
    const result = await start(client)
    await reportQueuedJob(result, () => client.jobs.getStatus(result.jobId), {
      json: opts.json, watch: opts.watch, pollInterval: opts.pollInterval,
    })
  } catch (err) {
    handleError(err)
  }
}

export function videoAnalysisCommand() {
  const cmd = new Command("video-analysis").description("analyze a video and write prompts from a completed analysis")
  runFlags(cmd.command("analyze <url>").description("analyze a video with Lite (one tuned pass) or Smart (subscription required, multiple models and passes), both with automated checks"))
    .addOption(new Option("--quality <tier>").choices(["smart", "lite"]).default("smart"))
    .option("--youtube", "treat the URL as a page link")
    .option("--focus <text>", "analysis focus")
    .option("--looks", "record changes of clothes, hair or styling between scenes (Smart only)")
    .option("--state-looks", "with --looks, also a lasting state such as soaked or muddy")
    .action((url: string, opts: Flags & { quality: "smart" | "lite"; youtube?: boolean; focus?: string; looks?: boolean; stateLooks?: boolean }) =>
      submit(opts, client => client.llm.analyzeVideo({
        ...(opts.youtube ? { youtubeUrl: url } : { videoUrl: url }), llmModel: opts.quality, analysisFocus: opts.focus,
        ...(opts.looks || opts.stateLooks ? { variations: true } : {}), ...(opts.stateLooks ? { stateLooks: true } : {}),
      })))
  runFlags(cmd.command("prompts <analysisJobId>").description("write prompts for the whole video or selected ranges"))
    .requiredOption("--quote-credits <n>", "confirmed prompt quote, or 0 for a free prompt only", integer)
    .option("--range <start:end>", "source seconds, repeat in chronological order", ranges)
    .addOption(new Option("--use-refs <categories...>", "named references for these categories, with a guide to each").choices(["character", "location", "object"]))
    .option("--target-seconds <n>", "total output seconds", integer)
    .option("--max-seconds <n>", "maximum seconds per clip (2–45)", integer)
    .option("--instructions <text>", "creative instructions")
    .action((analysisJobId: string, opts: Flags & {
      quoteCredits: number; range?: VideoAnalysisPromptsInput["ranges"]; useRefs?: VideoAnalysisPromptsInput["references"]
      targetSeconds?: number; maxSeconds?: number; instructions?: string
    }) => submit(opts, client => client.llm.videoAnalysisPrompts({
      analysisJobId, promptQuoteCredits: opts.quoteCredits, ranges: opts.range, references: opts.useRefs,
      targetSeconds: opts.targetSeconds, maxSeconds: opts.maxSeconds, instructions: opts.instructions,
    })))
  return cmd
}
