import { Command } from "commander"
import { readFileSync } from "node:fs"
import { buildClient, handleError } from "../client.js"
import { emit, success, dim, info, warn, table, type OutputOpts } from "../output.js"
import { reportQueuedJob } from "../util.js"
import type { VcpAnalysis, VcpExportInput, VcpExportTrack, VoiceChangerProInput } from "@nodaro/sdk/voices"
import {
  DEFAULT_DUBBING_PROVIDER,
  DIALOGUE_PROVIDERS,
  DUBBING_PROVIDERS,
  SEED_AUDIO_DIALOGUE_ID,
  SEED_AUDIO_DUBBING_ID,
  SEED_AUDIO_DUBBING_LANGUAGE_CODES,
  SEED_AUDIO_OUTPUT_FORMATS,
  dialogueProviderOf,
  dialogueStabilityAccepted,
  getDialogueCapabilities,
  isSeedAudioDubbingLanguage,
  type DialogueProvider,
  type SeedAudioOutputFormat,
} from "@nodaro/shared/models"
import { VOICE_FAVORITE_TYPES, type VoiceFavoriteType } from "@nodaro/shared/pipeline"

interface GlobalOpts extends OutputOpts {
  profile?: string
}

interface WatchOpts extends GlobalOpts {
  watch?: boolean
  pollInterval: number
}

const FX_PRESETS = "room|bathroom|car|hall|concert-hall|church|cave|arena|outdoor|telephone|megaphone|echo|custom"

/** The columns of a list of the account's own voices. */
const OWN_VOICE_COLUMNS = ["name", "kind", "voice_id", "clone_id", "created"]

/** What one of the account's own voices is, in a word: a designed voice that was saved, or a clone. */
const ownVoiceKind = (voice: { source?: string }): string => (voice.source === "design" ? "designed" : "cloned")

interface VoiceFxFlags {
  voiceFx?: string
  voiceFxMix?: number
  voiceFxDelay?: number
  voiceFxDecay?: number
}

/**
 * Validate + build the `voiceFx` payload from the shared flag set. Exits with
 * the standard warning when tuning flags are passed without a preset.
 */
function buildVoiceFx(opts: VoiceFxFlags): VoiceChangerProInput["voiceFx"] {
  if ((opts.voiceFxMix !== undefined || opts.voiceFxDelay !== undefined || opts.voiceFxDecay !== undefined) && !opts.voiceFx) {
    warn("--voice-fx-mix / --voice-fx-delay / --voice-fx-decay require --voice-fx <preset>")
    process.exit(1)
  }
  return opts.voiceFx
    ? {
        preset: opts.voiceFx as NonNullable<VoiceChangerProInput["voiceFx"]>["preset"],
        ...(opts.voiceFxMix !== undefined ? { wetDryMix: opts.voiceFxMix } : {}),
        ...(opts.voiceFxDelay !== undefined ? { delayMs: opts.voiceFxDelay } : {}),
        ...(opts.voiceFxDecay !== undefined ? { decay: opts.voiceFxDecay } : {}),
      }
    : undefined
}

/**
 * Read a JSON value passed either inline (`--<base>-json <json>`) or as a file
 * (`--<base>-file <path>`). Exits on both-given or unparseable input; returns
 * `undefined` when neither flag was passed.
 */
function readJsonFlag(inline: string | undefined, file: string | undefined, flagBase: string): unknown {
  if (inline && file) {
    warn(`--${flagBase}-json and --${flagBase}-file are mutually exclusive — pass one`)
    process.exit(1)
  }
  const raw = file ? readFileSync(file, "utf8") : inline
  if (raw === undefined) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    warn(`--${flagBase}-${file ? "file" : "json"} is not valid JSON`)
    process.exit(1)
  }
}

/** The completed analyze job's `output_data` (loose — fields are best-effort). */
interface AnalyzeOutput {
  speakers?: Array<{ id?: string; firstStartSec?: number; wordCount?: number; snippet?: string }>
  languageCode?: string
  languageProbability?: number
  suggestedTitle?: string
  vocalsUrl?: string
  backgroundUrl?: string
}

/** Human rendering of a completed analyze job: speaker table + stems + chain hints. */
function renderAnalyzeOutput(outputData: unknown): void {
  const out = (outputData ?? {}) as AnalyzeOutput
  if (out.suggestedTitle) info(`title: ${out.suggestedTitle}`)
  if (out.languageCode) {
    const p = out.languageProbability !== undefined ? ` (confidence ${out.languageProbability.toFixed(2)})` : ""
    info(`language: ${out.languageCode}${p}`)
  }
  const speakers = Array.isArray(out.speakers) ? out.speakers : []
  table(
    speakers.map((s, i) => ({
      "#": i + 1,
      id: s.id,
      "first heard": s.firstStartSec !== undefined ? `${s.firstStartSec.toFixed(1)}s` : "",
      words: s.wordCount,
      snippet: s.snippet,
    })),
    ["#", "id", "first heard", "words", "snippet"],
  )
  if (out.vocalsUrl) dim(`vocals stem:     ${out.vocalsUrl}`)
  if (out.backgroundUrl) dim(`background stem: ${out.backgroundUrl}`)
  dim("next: nodaro voice recast --voices <v1,v2,...> maps entry N to speaker #N (`keep` keeps a speaker's original voice).")
  dim("      save this job's output_data as a JSON file and pass --analysis-file <path> to skip re-detection.")
}

export function voiceCommand(): Command {
  const cmd = new Command("voice").description("voice tools — revoice an audio track or a whole talking video")

  cmd
    .command("changer")
    .alias("change")
    .description("replace the voice in an audio track (--audio) or a talking video (--video) with a different voice")
    .requiredOption("--voice <id>", "target voice — premade name (Rachel, Aria, Roger, ...) or an ElevenLabs clone UUID")
    .option("--audio <url>", "audio URL to revoice (audio → audio)")
    .option("--video <url>", "video URL to revoice (returns the video + the new audio track). Wins over --audio when both are given.")
    .option("--model <id>", "speech-to-speech model override")
    .option("--stability <n>", "voice stability 0..1", parseFloat)
    .option("--similarity <n>", "similarity boost 0..1", parseFloat)
    .option("--style <n>", "style exaggeration 0..1 — amplifies the source's delivery (default 0; higher adds latency / less stable)", parseFloat)
    .option("--use-speaker-boost", "sharpen fidelity to the target speaker (small latency cost)")
    .option("--seed <n>", "deterministic speech-to-speech seed for reproducible output (integer)", (v) => parseInt(v, 10))
    .option("--remove-background-noise", "clean, voice-only output; omit to keep the music/SFX bed under the new voice")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro voice changer --audio https://.../speech.mp3 --voice Rachel --watch
  $ nodaro voice changer --video https://.../talking.mp4 --voice Aria --watch
  $ nodaro voice changer --video https://.../talking.mp4 --voice Roger --remove-background-noise --watch`)
    .action(
      async (
        opts: {
          voice: string
          audio?: string
          video?: string
          model?: string
          stability?: number
          similarity?: number
          style?: number
          useSpeakerBoost?: boolean
          seed?: number
          removeBackgroundNoise?: boolean
        } & WatchOpts,
      ) => {
        try {
          if (!opts.audio && !opts.video) {
            warn("Provide --audio <url> or --video <url> (one is required)")
            process.exit(1)
          }
          const client = buildClient(opts.profile)
          const result = await client.voices.change({
            voiceId: opts.voice,
            audioUrl: opts.audio,
            videoUrl: opts.video,
            model: opts.model,
            stability: opts.stability,
            similarityBoost: opts.similarity,
            style: opts.style,
            useSpeakerBoost: opts.useSpeakerBoost,
            seed: opts.seed,
            removeBackgroundNoise: opts.removeBackgroundNoise,
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), {
            ...opts,
            note: `${opts.video ? "video" : "audio"} mode`,
          })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("recast")
    .alias("pro")
    .description(
      "multi-speaker recast (Voice Changer Pro, Cloud only) — detects each speaker and recasts speaker N to the N-th entry of --voices; a `keep` entry keeps that speaker's original voice",
    )
    .option("--audio <url>", "audio URL to recast (audio → audio)")
    .option("--video <url>", "video URL to recast (the audio track is recast and remuxed). Wins over --audio when both are given.")
    .option(
      "--voices <list>",
      "comma-separated voices in speaker order — each entry is a premade name (Rachel), an ElevenLabs clone UUID, or the literal `keep` to keep that speaker's original voice",
    )
    .option(
      "--voices-json <json>",
      'JSON array for per-voice settings — entries are a voice id string, a {"voiceId","engine","stability","similarityBoost","style","useSpeakerBoost","seed","volumeMode","volume"} object, or null to keep that speaker\'s original voice',
    )
    .option(
      "--v3 <indexes>",
      "comma-separated 1-based speaker indexes converted with the Re-speak (eleven_v3) engine instead of the recast — the performance is regenerated from the transcript ([audio tags] supported; delivery replaced; lips won't match on video). With --analysis-file the analysis text is the script; without one the engine re-speaks from its own transcription",
    )
    .option(
      "--v4 <indexes>",
      "comma-separated 1-based speaker indexes converted with the Re-speak (eleven_v4) engine — like --v3, but stability takes any value 0–1, similarityBoost is honoured, and each line is generated with its neighbouring lines as context. An index may appear in --v3 or --v4, not both",
    )
    .option("--model <id>", "speech-to-speech model override")
    .option("--output <mode>", "output mode: video (default — merged, rendered result) or stems (dry per-track stems for an interactive mix; render later with `voice export`)")
    .option("--analysis-json <json>", "a completed `voice analyze` job's output_data, inline — skips re-detection (the interactive-flow fast-path)")
    .option("--analysis-file <path>", "same as --analysis-json but read from a JSON file")
    .option("--no-preserve-background", "drop the separated music/SFX bed for a clean voice-only result (kept by default)")
    .option("--separation-quality <q>", "voice/music separation quality: fast (default) or best")
    .option("--music-volume-mode <mode>", "preserved background level: match (default), normalize, or manual")
    .option("--music-volume <n>", "background level % (0-200) when --music-volume-mode is manual", parseFloat)
    .option("--remove-background-noise", "denoise for a cleaner voice-only result")
    .option("--voice-fx <preset>", `reverb/echo on the combined recast voices: ${FX_PRESETS}`)
    .option("--voice-fx-mix <n>", "reverb wet/dry mix % (0-100) — reverb presets", parseFloat)
    .option("--voice-fx-delay <ms>", "echo delay in ms (20-2000) — echo/custom presets", (v) => parseInt(v, 10))
    .option("--voice-fx-decay <n>", "echo decay (0-1) — echo/custom presets", parseFloat)
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro voice recast --audio https://.../podcast.mp3 --voices Rachel,Aria --watch
  $ nodaro voice recast --video https://.../panel.mp4 --voices Rachel,keep,Aria --watch
      # speaker 1 → Rachel, speaker 2 keeps their original voice, speaker 3 → Aria
  $ nodaro voice recast --audio https://.../ad.mp3 \\
      --voices-json '[{"voiceId":"Rachel","stability":0.6},null,"Aria"]' --no-preserve-background
  $ nodaro voice recast --video https://.../panel.mp4 --voices Rachel,Aria \\
      --analysis-file analysis.json --output stems --watch
      # interactive flow: reuse a \`voice analyze\` result, get dry stems to mix, render with \`voice export\`
  $ nodaro voice recast --audio https://.../podcast.mp3 --voices Rachel,Aria --v4 2 --watch
      # speaker 2 is re-spoken from the transcript on the v4 Re-speak engine; speaker 1 is a recast`)
    .action(
      async (
        opts: {
          audio?: string
          video?: string
          voices?: string
          voicesJson?: string
          v3?: string
          v4?: string
          model?: string
          output?: string
          analysisJson?: string
          analysisFile?: string
          preserveBackground: boolean
          separationQuality?: string
          musicVolumeMode?: string
          musicVolume?: number
          removeBackgroundNoise?: boolean
        } & VoiceFxFlags &
          WatchOpts,
      ) => {
        try {
          if (!opts.audio && !opts.video) {
            warn("Provide --audio <url> or --video <url> (one is required)")
            process.exit(1)
          }
          if (opts.voices && opts.voicesJson) {
            warn("--voices and --voices-json are mutually exclusive — pass one")
            process.exit(1)
          }
          if (!opts.voices && !opts.voicesJson) {
            warn("Provide --voices <v1,v2,...> (use `keep` to keep a speaker's original voice) or --voices-json <json>")
            process.exit(1)
          }
          if (opts.output && opts.output !== "video" && opts.output !== "stems") {
            warn(`--output must be "video" or "stems" (got "${opts.output}")`)
            process.exit(1)
          }

          let orderedVoices: VoiceChangerProInput["orderedVoices"]
          if (opts.voices) {
            const entries = opts.voices.split(",").map((s) => s.trim())
            if (entries.some((e) => e === "")) {
              warn(`--voices has an empty entry: ${JSON.stringify(opts.voices)}`)
              process.exit(1)
            }
            // The literal `keep` (any case) marks a keep-slot — that speaker's
            // original voice is kept (a null entry on the wire). Collision-free:
            // premade voice names and ElevenLabs UUIDs never equal "keep".
            orderedVoices = entries.map((e) => (e.toLowerCase() === "keep" ? null : e))
          } else {
            let parsed: unknown
            try {
              parsed = JSON.parse(opts.voicesJson!)
            } catch {
              warn("--voices-json is not valid JSON")
              process.exit(1)
            }
            if (
              !Array.isArray(parsed) ||
              parsed.length === 0 ||
              !parsed.every((v) => v === null || typeof v === "string" || (typeof v === "object" && !Array.isArray(v)))
            ) {
              warn("--voices-json must be a non-empty JSON array of voice id strings, per-voice settings objects, or null keep-slots")
              process.exit(1)
            }
            orderedVoices = parsed as VoiceChangerProInput["orderedVoices"]
          }
          if (!orderedVoices.some((v) => v !== null)) {
            warn("At least one speaker must get a new voice — `keep` only marks speakers whose original voice stays")
            process.exit(1)
          }

          // --v3 / --v4: 1-based indexes into --voices, marking Re-speak
          // speakers and their engine (index-addressed like dropSpeakerIndexes
          // — a parallel list would drift out of sync with --voices length; an
          // index cannot). A speaker runs on one engine, so an index named in
          // both flags is refused before either flag touches the list.
          const respeakIndexes = (raw: string | undefined): number[] =>
            raw === undefined ? [] : raw.split(",").map((s) => parseInt(s.trim(), 10))
          const v3Idxs = respeakIndexes(opts.v3)
          const v4Idxs = respeakIndexes(opts.v4)
          const inBoth = v3Idxs.filter((n) => v4Idxs.includes(n))
          if (inBoth.length > 0) {
            warn(`speaker index ${inBoth.join(", ")} is named in both --v3 and --v4 — a speaker is re-spoken by one engine`)
            process.exit(1)
          }
          for (const [flag, idxs, engine] of [
            ["--v3", v3Idxs, "v3"],
            ["--v4", v4Idxs, "v4"],
          ] as const) {
            if (idxs.length === 0) continue
            if (idxs.some((n) => !Number.isInteger(n) || n < 1 || n > orderedVoices.length)) {
              warn(`${flag} indexes must be 1..${orderedVoices.length} (matching --voices positions)`)
              process.exit(1)
            }
            for (const n of idxs) {
              const v = orderedVoices[n - 1]
              if (v === null) {
                warn(`${flag} index ${n} is a keep-slot — a kept speaker is not converted at all`)
                process.exit(1)
              }
              orderedVoices[n - 1] = typeof v === "string" ? { voiceId: v, engine } : { ...v, engine }
            }
          }

          const voiceFx = buildVoiceFx(opts)

          // A prior analyze result skips re-detection. Accept the completed
          // job's output_data verbatim: pick only the analysis keys, so the
          // extra reporting fields it carries (suggestedTitle, …) never leak
          // into the request body.
          const analysisRaw = readJsonFlag(opts.analysisJson, opts.analysisFile, "analysis")
          let analysis: VcpAnalysis | undefined
          if (analysisRaw !== undefined) {
            const a = analysisRaw as Partial<VcpAnalysis> | null
            if (!a || typeof a !== "object" || Array.isArray(a) || typeof a.vocalsUrl !== "string" || !Array.isArray(a.speakers)) {
              warn("--analysis-json/--analysis-file must be an analyze result object (vocalsUrl + speakers[]) — pass a completed `voice analyze` job's output_data")
              process.exit(1)
            }
            analysis = {
              vocalsUrl: a.vocalsUrl,
              ...(a.backgroundUrl !== undefined ? { backgroundUrl: a.backgroundUrl } : {}),
              speakers: a.speakers,
              ...(a.languageCode !== undefined ? { languageCode: a.languageCode } : {}),
              ...(a.languageProbability !== undefined ? { languageProbability: a.languageProbability } : {}),
            }
          }

          const client = buildClient(opts.profile)
          const input: VoiceChangerProInput = {
            orderedVoices,
            // Video wins when both are given (matches the route + `voice changer`).
            ...(opts.video ? { videoUrl: opts.video } : { audioUrl: opts.audio }),
            ...(opts.model ? { model: opts.model } : {}),
            ...(opts.output ? { output: opts.output as NonNullable<VoiceChangerProInput["output"]> } : {}),
            ...(analysis ? { analysis } : {}),
            // Only sent when --no-preserve-background was used; otherwise omitted
            // so the server default (true) applies.
            ...(opts.preserveBackground === false ? { preserveBackground: false } : {}),
            ...(opts.separationQuality ? { separationQuality: opts.separationQuality as NonNullable<VoiceChangerProInput["separationQuality"]> } : {}),
            ...(opts.musicVolumeMode ? { musicVolumeMode: opts.musicVolumeMode as NonNullable<VoiceChangerProInput["musicVolumeMode"]> } : {}),
            ...(opts.musicVolume !== undefined ? { musicVolume: opts.musicVolume } : {}),
            ...(opts.removeBackgroundNoise ? { removeBackgroundNoise: true } : {}),
            ...(voiceFx ? { voiceFx } : {}),
          }
          const result = await client.voices.recast(input)
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), {
            ...opts,
            note: `${opts.video ? "video" : "audio"} mode${opts.output === "stems" ? ", stems output" : ""}`,
          })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("analyze")
    .description(
      "detect the speakers in a clip WITHOUT recasting (Voice Changer Pro, Cloud only) — the first step of the interactive flow: pick voices against the printed speaker list, then `voice recast`",
    )
    .option("--audio <url>", "audio URL to analyze")
    .option("--video <url>", "video URL to analyze (its audio track is used). Wins over --audio when both are given.")
    .option("--separation-quality <q>", "voice/music separation quality: fast (default) or best")
    .option("--suggest-title", "also suggest a title for the clip from its transcript")
    .option("--watch", "poll until the job completes, then print the detected speakers")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro voice analyze --video https://.../panel.mp4 --watch
  $ nodaro voice analyze --audio https://.../podcast.mp3 --separation-quality best --suggest-title --watch

The completed job's output_data carries the separated stems + the speaker list;
save it to a file and pass it to \`voice recast --analysis-file\` to skip re-detection.`)
    .action(
      async (
        opts: {
          audio?: string
          video?: string
          separationQuality?: string
          suggestTitle?: boolean
        } & WatchOpts,
      ) => {
        try {
          if (!opts.audio && !opts.video) {
            warn("Provide --audio <url> or --video <url> (one is required)")
            process.exit(1)
          }
          const client = buildClient(opts.profile)
          const result = await client.voices.analyze({
            // Video wins when both are given (matches `voice recast`).
            ...(opts.video ? { videoUrl: opts.video } : { audioUrl: opts.audio }),
            ...(opts.separationQuality ? { separationQuality: opts.separationQuality as "fast" | "best" } : {}),
            ...(opts.suggestTitle ? { suggestTitle: true } : {}),
          })
          const terminal = await reportQueuedJob(result, () => client.jobs.get(result.jobId), {
            ...opts,
            note: "speaker detection",
          })
          // Render the speaker list on a watched non-JSON completion (failed /
          // cancelled runs exit inside the watch loop; --json already emitted).
          if (terminal && !opts.json && terminal.data.status === "completed") {
            renderAnalyzeOutput((terminal.data as { output_data?: unknown }).output_data)
          }
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("export")
    .description(
      "render the final video from a mixed set of stems (Voice Changer Pro, Cloud only) — the last step of the interactive flow, after `voice recast --output stems`",
    )
    .requiredOption("--source <url>", "the source video to remux the mixed audio onto (stream-copied, never re-encoded)")
    .option("--tracks-json <json>", 'the mix, inline — a JSON array of { "url", "gain" (0-200), "muted", "kind"? ("voice"|"background") } lanes (max 16)')
    .option("--tracks-file <path>", "same as --tracks-json but read from a JSON file")
    .option("--voice-fx <preset>", `reverb/echo on the voice lanes at render time: ${FX_PRESETS}`)
    .option("--voice-fx-mix <n>", "reverb wet/dry mix % (0-100) — reverb presets", parseFloat)
    .option("--voice-fx-delay <ms>", "echo delay in ms (20-2000) — echo/custom presets", (v) => parseInt(v, 10))
    .option("--voice-fx-decay <n>", "echo decay (0-1) — echo/custom presets", parseFloat)
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Examples:
  $ nodaro voice export --source https://.../panel.mp4 --tracks-file mix.json --watch
  $ nodaro voice export --source https://.../panel.mp4 --voice-fx hall --voice-fx-mix 30 \\
      --tracks-json '[{"url":"https://.../s0.mp3","gain":100,"muted":false},
                      {"url":"https://.../bg.mp3","gain":80,"muted":false,"kind":"background"}]'

Track urls come from a \`voice recast --output stems\` job's output_data. --voice-fx
lands on the voice lanes only (never a "background" lane).`)
    .action(
      async (
        opts: {
          source: string
          tracksJson?: string
          tracksFile?: string
        } & VoiceFxFlags &
          WatchOpts,
      ) => {
        try {
          const parsed = readJsonFlag(opts.tracksJson, opts.tracksFile, "tracks")
          if (parsed === undefined) {
            warn("Provide --tracks-json <json> or --tracks-file <path> — the mix's track list")
            process.exit(1)
          }
          if (
            !Array.isArray(parsed) ||
            parsed.length === 0 ||
            !parsed.every((t) => t !== null && typeof t === "object" && !Array.isArray(t) && typeof (t as { url?: unknown }).url === "string")
          ) {
            warn('tracks must be a non-empty JSON array of { "url", "gain", "muted", "kind"? } objects')
            process.exit(1)
          }
          const tracks = parsed as VcpExportTrack[]
          if (tracks.every((t) => t.muted === true)) {
            warn("At least one track must be un-muted — an all-muted mix renders silence and the server rejects it")
            process.exit(1)
          }
          const voiceFx = buildVoiceFx(opts)

          const client = buildClient(opts.profile)
          const input: VcpExportInput = {
            videoUrl: opts.source,
            tracks,
            ...(voiceFx ? { voiceFx } : {}),
          }
          const result = await client.voices.exportMix(input)
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), {
            ...opts,
            note: `${tracks.length} track${tracks.length === 1 ? "" : "s"}`,
          })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("design")
    .description("design a brand-new synthetic voice from a text description (ElevenLabs text-to-voice)")
    .requiredOption("--text <line>", "a preview line (100-1000 chars) spoken in the designed voice")
    .requiredOption("--description <desc>", "natural-language description of the voice to create")
    .option("--model <id>", "voice-design model override")
    .option("--loudness <n>", "output loudness (-1..1)", parseFloat)
    .option("--guidance-scale <n>", "how strongly the description steers the design (0-100)", parseFloat)
    .option("--seed <n>", "deterministic seed for a reproducible design (integer)", (v) => parseInt(v, 10))
    .option("--quality <n>", "design quality knob (provider-specific)", parseFloat)
    .option("--enhance", "enhance the generated voice")
    .option("--user-prompt <text>", "optional extra prompt context")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Example:
  $ nodaro voice design --description "a warm, gravelly narrator in his 60s" \\
      --text "Some stories don't begin at the beginning; they begin the moment everything changes, and this one is no different." --watch`)
    .action(
      async (
        opts: {
          text: string
          description: string
          model?: string
          loudness?: number
          guidanceScale?: number
          seed?: number
          quality?: number
          enhance?: boolean
          userPrompt?: string
        } & WatchOpts,
      ) => {
        try {
          const client = buildClient(opts.profile)
          const result = await client.voices.design({
            text: opts.text,
            voiceDescription: opts.description,
            ...(opts.model ? { model: opts.model } : {}),
            ...(opts.loudness !== undefined ? { loudness: opts.loudness } : {}),
            ...(opts.guidanceScale !== undefined ? { guidanceScale: opts.guidanceScale } : {}),
            ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
            ...(opts.quality !== undefined ? { quality: opts.quality } : {}),
            ...(opts.enhance ? { shouldEnhance: true } : {}),
            ...(opts.userPrompt ? { userPrompt: opts.userPrompt } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "voice design" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("save <jobId>")
    .description(
      "save the result of a completed `voice design` job as a voice you can use again — prints its voice_id for --voice / --voices (free; where the deployment has saved voices switched on)",
    )
    .requiredOption("--name <name>", "the name to keep the voice under (one line, at most 100 characters)")
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Until a design job is saved, the id on it is a preview and is not a voice: saving
the job is what makes one. Saving the same job again prints the voice already
saved. On Nodaro Cloud saving is for accounts with a subscription (credits bought
without one do not count); an account keeps a few saved voices and can save a few
times in any 30 days.

Example:
  $ nodaro voice design --description "a warm, gravelly narrator in his 60s" --text "..." --watch
  $ nodaro voice save 11111111-2222-4333-8444-555555555555 --name "Narrator"
  $ nodaro voice changer --audio https://.../speech.mp3 --voice <voice_id> --watch`)
    .action(async (jobId: string, opts: { name: string } & GlobalOpts) => {
      try {
        const voice = await buildClient(opts.profile).voices.saveDesign({ jobId, name: opts.name })
        if (opts.json) {
          emit(voice, opts)
          return
        }
        success(`saved "${voice.name}" — voice_id ${voice.elevenlabsVoiceId}`)
        dim("pass voice_id to --voice / --voices; `nodaro voice clones list` shows your saved voices")
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("remix")
    .description("speak a text in a voice described in natural language, without cloning (ElevenLabs voice remix)")
    .requiredOption("--text <text>", "the text (1-5000 chars) to speak")
    .requiredOption("--description <desc>", "natural-language description of the voice to speak in")
    .option("--user-prompt <text>", "optional extra prompt context")
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .action(
      async (
        opts: {
          text: string
          description: string
          userPrompt?: string
        } & WatchOpts,
      ) => {
        try {
          const client = buildClient(opts.profile)
          const result = await client.voices.remix({
            text: opts.text,
            voiceDescription: opts.description,
            ...(opts.userPrompt ? { userPrompt: opts.userPrompt } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "voice remix" })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("dub")
    .description("dub audio OR video into another language while preserving each speaker's voice (video in -> dubbed video out)")
    .option("--audio <url>", "audio URL to dub")
    .option("--video <url>", "video URL to dub — the result is the dubbed VIDEO (+ dubbed audio track)")
    .option("--source-url <url>", "public YouTube/TikTok/direct link — ElevenLabs fetches it directly")
    .requiredOption("--target-language <code>", 'target language ISO code, e.g. "es", "fr", "pt-BR"')
    .option("--source-language <code>", "source language ISO code (auto-detected when omitted)")
    .option("--num-speakers <n>", "expected number of speakers (1-20; 0 = auto) — improves separation when known", (v) => parseInt(v, 10))
    .option("--disable-voice-cloning", "keep the original voices instead of cloning them into the target language")
    .option("--drop-background-audio", "drop the background/music bed from the dubbed output")
    .option("--start-time <sec>", "dub only from this second of the source", (v) => parseFloat(v))
    .option("--end-time <sec>", "dub only up to this second of the source", (v) => parseFloat(v))
    .option("--highest-resolution", "keep the source resolution on video dubs (slower render)")
    .option("--profanity-filter", "apply ElevenLabs' profanity filter to the dubbed speech")
    .option("--target-accent <accent>", "experimental: steer dubbed voices toward an accent")
    .option("--el-watermark", "apply ElevenLabs' own watermark to video dubs")
    .option("--provider <id>", `dubbing model: ${DUBBING_PROVIDERS.join(" | ")} (default ${DEFAULT_DUBBING_PROVIDER}); seed-audio-1-5-dubbing dubs a --video (4-360 s, Chinese or English speech) and reads only --target-language and --output-format`)
    .option("--output-format <f>", `seed-audio-1-5-dubbing: the dubbed audio's file, ${SEED_AUDIO_OUTPUT_FORMATS.join(" | ")} (default mp3)`)
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Priced per minute of the dubbed span; max 30 minutes — use --start-time/--end-time for longer sources.
Seed Audio 1.5 (--provider seed-audio-1-5-dubbing) is priced per second of the video instead.

Examples:
  $ nodaro voice dub --audio https://.../interview.mp3 --target-language es --num-speakers 2 --watch
  $ nodaro voice dub --video https://.../talk.mp4 --target-language fr --highest-resolution --watch
  $ nodaro voice dub --source-url https://youtube.com/watch?v=... --target-language he --watch
  $ nodaro voice dub --provider seed-audio-1-5-dubbing --video https://.../clip.mp4 --target-language ja --watch`)
    .action(
      async (
        opts: {
          audio?: string
          video?: string
          sourceUrl?: string
          targetLanguage: string
          sourceLanguage?: string
          numSpeakers?: number
          disableVoiceCloning?: boolean
          dropBackgroundAudio?: boolean
          startTime?: number
          endTime?: number
          highestResolution?: boolean
          profanityFilter?: boolean
          targetAccent?: string
          elWatermark?: boolean
          provider?: string
          outputFormat?: string
        } & WatchOpts,
      ) => {
        try {
          const sources = [opts.audio, opts.video, opts.sourceUrl].filter(Boolean)
          if (sources.length !== 1) {
            throw new Error("provide exactly one source: --audio, --video, or --source-url")
          }
          if (opts.provider !== undefined && !(DUBBING_PROVIDERS as readonly string[]).includes(opts.provider)) {
            throw new Error(`--provider must be one of ${DUBBING_PROVIDERS.join(", ")}`)
          }
          if (opts.outputFormat !== undefined && !(SEED_AUDIO_OUTPUT_FORMATS as readonly string[]).includes(opts.outputFormat)) {
            throw new Error(`--output-format must be one of ${SEED_AUDIO_OUTPUT_FORMATS.join(", ")}`)
          }
          if (opts.provider === SEED_AUDIO_DUBBING_ID) {
            if (!opts.video) throw new Error(`${SEED_AUDIO_DUBBING_ID} dubs a video: pass --video`)
            if (!isSeedAudioDubbingLanguage(opts.targetLanguage)) {
              throw new Error(`${SEED_AUDIO_DUBBING_ID} dubs into ${SEED_AUDIO_DUBBING_LANGUAGE_CODES.join(", ")}`)
            }
            const client = buildClient(opts.profile)
            const result = await client.voices.dub({
              provider: SEED_AUDIO_DUBBING_ID,
              videoUrl: opts.video,
              targetLanguage: opts.targetLanguage,
              ...(opts.outputFormat ? { outputFormat: opts.outputFormat as SeedAudioOutputFormat } : {}),
            })
            await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: `dub → ${opts.targetLanguage}` })
            return
          }
          if (opts.outputFormat !== undefined) throw new Error(`--output-format is Seed Audio 1.5's (--provider ${SEED_AUDIO_DUBBING_ID})`)
          const client = buildClient(opts.profile)
          const result = await client.voices.dub({
            ...(opts.audio ? { audioUrl: opts.audio } : {}),
            ...(opts.video ? { videoUrl: opts.video } : {}),
            ...(opts.sourceUrl ? { sourceUrl: opts.sourceUrl } : {}),
            targetLanguage: opts.targetLanguage,
            ...(opts.sourceLanguage ? { sourceLanguage: opts.sourceLanguage } : {}),
            ...(opts.numSpeakers !== undefined ? { numSpeakers: opts.numSpeakers } : {}),
            ...(opts.disableVoiceCloning ? { disableVoiceCloning: true } : {}),
            ...(opts.dropBackgroundAudio ? { dropBackgroundAudio: true } : {}),
            ...(opts.startTime !== undefined ? { startTime: opts.startTime } : {}),
            ...(opts.endTime !== undefined ? { endTime: opts.endTime } : {}),
            ...(opts.highestResolution ? { highestResolution: true } : {}),
            ...(opts.profanityFilter ? { useProfanityFilter: true } : {}),
            ...(opts.targetAccent ? { targetAccent: opts.targetAccent } : {}),
            ...(opts.elWatermark ? { watermark: true } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), {
            ...opts,
            note: `dub → ${opts.targetLanguage}`,
          })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("dialogue")
    .description("voice a multi-speaker script as one audio file (ElevenLabs Dialogue v3 by default, another model with --model) — each --line is \"Voice: text\"; Seed Audio 1.5 takes one --prompt instead")
    .requiredOption(
      "--line <line>",
      'one script line as "Voice: text" (e.g. "Rachel: Hello there") — repeat in speaking order; the voice is a premade name or an ElevenLabs voice UUID',
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .option("--model <id>", `dialogue model: ${[...DIALOGUE_PROVIDERS, SEED_AUDIO_DIALOGUE_ID].join(" | ")} (default elevenlabs-dialogue, v3)`)
    .option("--stability <n>", "v3: 0 (most variable) | 0.5 (balanced) | 1 (most stable); v4: any value 0..1", (v) => parseFloat(v))
    .option("--similarity <n>", "v4 only (v3 ignores it): how closely each line keeps its voice's character, 0..1", (v) => parseFloat(v))
    .option("--language <code>", 'ISO 639-1 language hint, e.g. "en" (auto-detected when omitted)')
    .option("--seed <n>", "deterministic sampling seed (0-4294967295); omit for random", (v) => parseInt(v, 10))
    .option("--text-normalization <mode>", "spell out numbers/dates: auto | on | off")
    .option("--prompt <text>", `${SEED_AUDIO_DIALOGUE_ID}: the whole scene in place of --line — every spoken line in double quotes, the sounds and music around them`)
    .option(
      "--reference-audio <url>",
      `${SEED_AUDIO_DIALOGUE_ID}: a reference voice (MP3/WAV, 2-30 s) — repeat up to 6, named in the prompt in this order`,
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .option("--reference-image <url>", `${SEED_AUDIO_DIALOGUE_ID}: one image of the scene (never with --reference-audio)`)
    .option("--output-format <f>", `${SEED_AUDIO_DIALOGUE_ID}: ${SEED_AUDIO_OUTPUT_FORMATS.join(" | ")} (default mp3)`)
    .option("--watch", "poll until the job completes")
    .option("--poll-interval <ms>", "watch poll interval in ms", (v) => parseInt(v, 10), 2000)
    .option("--profile <name>")
    .option("--json")
    .addHelpText("after", `
Limits: 5,000 characters total on Dialogue v3, 10,000 on Dialogue v4 (under 2,000 recommended), up to 10 unique voices.
Line text may carry [audio tags] like [laughs].
Seed Audio 1.5 (--model ${SEED_AUDIO_DIALOGUE_ID}) takes --prompt instead of --line, and is priced per second of the audio it makes.

Examples:
  $ nodaro voice dialogue --line "Rachel: [excited] We did it!" --line "Daniel: I never doubted us." --watch
  $ nodaro voice dialogue --model elevenlabs-dialogue-v4 --stability 0.3 --similarity 0.8 --line "Rachel: Hello there"
  $ nodaro voice dialogue --model ${SEED_AUDIO_DIALOGUE_ID} --prompt 'Rain on a tin roof. A man whispers: "Did you hear that?"' --watch`)
    .action(
      async (
        opts: {
          line: string[]
          model?: string
          stability?: number
          similarity?: number
          language?: string
          seed?: number
          textNormalization?: string
          prompt?: string
          referenceAudio: string[]
          referenceImage?: string
          outputFormat?: string
        } & WatchOpts,
      ) => {
        try {
          if (opts.model === SEED_AUDIO_DIALOGUE_ID) {
            if (!opts.prompt) throw new Error(`${SEED_AUDIO_DIALOGUE_ID} takes --prompt (the whole scene), not --line`)
            if (opts.line.length > 0) throw new Error(`${SEED_AUDIO_DIALOGUE_ID} takes no --line: put each spoken line in --prompt, in double quotes`)
            if (opts.outputFormat !== undefined && !(SEED_AUDIO_OUTPUT_FORMATS as readonly string[]).includes(opts.outputFormat)) {
              throw new Error(`--output-format must be one of ${SEED_AUDIO_OUTPUT_FORMATS.join(", ")}`)
            }
            const client = buildClient(opts.profile)
            const result = await client.voices.textToDialogue({
              provider: SEED_AUDIO_DIALOGUE_ID,
              prompt: opts.prompt,
              ...(opts.referenceAudio.length > 0 ? { referenceAudioUrls: opts.referenceAudio } : {}),
              ...(opts.referenceImage ? { referenceImageUrl: opts.referenceImage } : {}),
              ...(opts.outputFormat ? { outputFormat: opts.outputFormat as SeedAudioOutputFormat } : {}),
            })
            await reportQueuedJob(result, () => client.jobs.get(result.jobId), { ...opts, note: "dialogue (seed audio 1.5)" })
            return
          }
          if (opts.prompt !== undefined || opts.referenceAudio.length > 0 || opts.referenceImage !== undefined || opts.outputFormat !== undefined) {
            throw new Error(`--prompt, --reference-audio, --reference-image and --output-format are ${SEED_AUDIO_DIALOGUE_ID}'s (--model ${SEED_AUDIO_DIALOGUE_ID})`)
          }
          // requiredOption is inert here: the collecting default ([]) satisfies
          // commander's "has a value" check, so a bare `nodaro voice dialogue`
          // reaches the action with zero lines — guard explicitly or the user
          // gets a confusing downstream error instead of the real problem.
          if (opts.line.length === 0) {
            throw new Error('at least one --line is required (e.g. --line "Rachel: Hello there")')
          }
          const dialogue = opts.line.map((raw) => {
            const idx = raw.indexOf(":")
            if (idx < 1 || idx === raw.length - 1) {
              throw new Error(`--line must be "Voice: text", got: ${raw}`)
            }
            return { voice: raw.slice(0, idx).trim(), text: raw.slice(idx + 1).trim() }
          })
          // The model's own rule (its capability sheet in @nodaro/shared): v3
          // dialogue takes three steps, v4 any 0..1 — never a hand-kept list.
          if (opts.model !== undefined && !(DIALOGUE_PROVIDERS as readonly string[]).includes(opts.model)) {
            throw new Error(`--model must be one of ${[...DIALOGUE_PROVIDERS, SEED_AUDIO_DIALOGUE_ID].join(", ")}`)
          }
          const model = opts.model as DialogueProvider | undefined
          if (opts.stability !== undefined && !dialogueStabilityAccepted(dialogueProviderOf(model), opts.stability)) {
            const steps = getDialogueCapabilities(model).stabilitySteps
            throw new Error(
              steps
                ? `--stability must be exactly ${steps.slice(0, -1).join(", ")}, or ${steps[steps.length - 1]}`
                : "--stability must be between 0 and 1",
            )
          }
          if (opts.similarity !== undefined && !(opts.similarity >= 0 && opts.similarity <= 1)) {
            throw new Error("--similarity must be between 0 and 1")
          }
          if (opts.textNormalization !== undefined && !["auto", "on", "off"].includes(opts.textNormalization)) {
            throw new Error("--text-normalization must be auto, on, or off")
          }
          const client = buildClient(opts.profile)
          const result = await client.voices.textToDialogue({
            dialogue,
            ...(model !== undefined ? { provider: model } : {}),
            ...(opts.stability !== undefined ? { stability: opts.stability } : {}),
            ...(opts.similarity !== undefined ? { similarityBoost: opts.similarity } : {}),
            ...(opts.language ? { languageCode: opts.language } : {}),
            ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
            ...(opts.textNormalization ? { applyTextNormalization: opts.textNormalization as "auto" | "on" | "off" } : {}),
          })
          await reportQueuedJob(result, () => client.jobs.get(result.jobId), {
            ...opts,
            note: `dialogue (${dialogue.length} lines)`,
          })
        } catch (err) {
          handleError(err)
        }
      },
    )

  cmd
    .command("list")
    .description("list the premade voices you can pass to --voice / --voices (or your own voices with --clones)")
    .option("--clones", "list your own voices instead of the premade catalog: the designed voices you saved and your voice clones")
    .option("--profile <name>")
    .option("--json")
    .action(async (opts: { clones?: boolean } & GlobalOpts) => {
      try {
        const client = buildClient(opts.profile)
        if (opts.clones) {
          const clones = await client.voices.listClones()
          if (opts.json) {
            emit(clones, opts)
            return
          }
          table(
            clones.map((c) => ({ name: c.name, kind: ownVoiceKind(c), voice_id: c.elevenlabsVoiceId, clone_id: c.id, created: c.createdAt })),
            OWN_VOICE_COLUMNS,
          )
          dim(`${clones.length} voice${clones.length === 1 ? "" : "s"} of your own — pass voice_id to --voice / --voices`)
          return
        }
        const voices = await client.voices.list()
        if (opts.json) {
          emit(voices, opts)
          return
        }
        table(
          voices.map((v) => ({ name: v.name, voice_id: v.voice_id, gender: v.gender, accent: v.accent, age: v.age, category: v.category })),
          ["name", "voice_id", "gender", "accent", "age", "category"],
        )
        dim(`${voices.length} premade voice${voices.length === 1 ? "" : "s"} — pass a name or voice_id to --voice / --voices`)
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("favorites")
    .description("list your favorite voices, newest first (premade, library or clone), with the voice_id to pass to --voice")
    .option("--profile <name>")
    .option("--json")
    .action(async (opts: GlobalOpts) => {
      try {
        const favorites = await buildClient(opts.profile).voices.listFavorites()
        if (opts.json) {
          emit(favorites, opts)
          return
        }
        table(
          favorites.map((f) => ({ name: f.name, voice_id: f.voiceId, type: f.voiceType, starred: f.createdAt })),
          ["name", "voice_id", "type", "starred"],
        )
        dim(`${favorites.length} favorite${favorites.length === 1 ? "" : "s"} — pass voice_id to --voice / --voices`)
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("favorite <voiceId>")
    .description("star a voice (a premade voice, a Voice Library voice or one of your clones) — idempotent")
    .requiredOption("--name <name>", "the voice's name, as your favorites list will show it")
    .requiredOption("--type <type>", "what the voice is: premade | library | custom (a library voice starred as premade would render on the wrong path)")
    .option("--preview <url>", "the voice's preview audio URL, if you have it")
    .option("--profile <name>")
    .option("--json")
    .action(async (voiceId: string, opts: { name: string; type: string; preview?: string } & GlobalOpts) => {
      try {
        if (!(VOICE_FAVORITE_TYPES as readonly string[]).includes(opts.type)) {
          throw new Error(`--type must be ${VOICE_FAVORITE_TYPES.join(", ")} (got "${opts.type}")`)
        }
        const favorite = await buildClient(opts.profile).voices.favorite({
          voiceId,
          voiceType: opts.type as VoiceFavoriteType,
          name: opts.name,
          ...(opts.preview ? { previewUrl: opts.preview } : {}),
        })
        if (opts.json) {
          emit(favorite, opts)
          return
        }
        dim(`Starred ${favorite.name} (${favorite.voiceId}).`)
      } catch (err) {
        handleError(err)
      }
    })

  cmd
    .command("unfavorite <voiceId>")
    .description("unstar a voice — idempotent")
    .option("--profile <name>")
    .option("--json")
    .action(async (voiceId: string, opts: GlobalOpts) => {
      try {
        await buildClient(opts.profile).voices.unfavorite(voiceId)
        if (opts.json) {
          emit({ success: true, voiceId }, opts)
          return
        }
        dim(`Unstarred ${voiceId}.`)
      } catch (err) {
        handleError(err)
      }
    })

  const clones = new Command("clones").description(
    "manage your own voices (list / delete): the designed voices you saved (`voice save`) and the voice clones you already have — cloning new voices is no longer offered",
  )

  clones
    .command("list")
    .description("list your own voices: saved designed voices and voice clones")
    .option("--profile <name>")
    .option("--json")
    .action(async (opts: GlobalOpts) => {
      try {
        const client = buildClient(opts.profile)
        const rows = await client.voices.listClones()
        if (opts.json) {
          emit(rows, opts)
          return
        }
        table(
          rows.map((c) => ({ name: c.name, kind: ownVoiceKind(c), voice_id: c.elevenlabsVoiceId, clone_id: c.id, created: c.createdAt })),
          OWN_VOICE_COLUMNS,
        )
        dim(`${rows.length} voice${rows.length === 1 ? "" : "s"} of your own — pass voice_id to --voice / --voices`)
      } catch (err) {
        handleError(err)
      }
    })

  clones
    .command("delete <id>")
    .description("delete one of your own voices, saved or cloned (the clone_id column, not the voice_id) — frees its place in your saved voices")
    .option("--profile <name>")
    .option("--json")
    .action(async (id: string, opts: GlobalOpts) => {
      try {
        const client = buildClient(opts.profile)
        await client.voices.deleteClone(id)
        if (opts.json) emit({ id, deleted: true }, opts)
        else success(`deleted voice ${id}`)
      } catch (err) {
        handleError(err)
      }
    })

  cmd.addCommand(clones)

  return cmd
}
