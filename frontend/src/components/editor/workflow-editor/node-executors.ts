import type { FrameFit, FrameDelivery, VideoCharacterReference } from "@nodaro/shared/video";
import type { DeclaredSeedanceTaskType } from "@nodaro/shared/models";
import type { ScriptSettings } from "@nodaro/shared/nodes";
import { runResultTaskFields } from "@nodaro/render-rules";
import { useWorkflowStore } from "@/hooks/use-workflow-store";
import { llmAdvancedParams } from "@/lib/llm-advanced-params"
import {
  generateImage,
  editImage,
  imageToImage,
  modifyImage,
  upscaleImage,
  removeBackground,
  generateVideo,
  videoToVideo,
  switchXApi,
  textToVideo,
  textToSpeech,
  generateScriptApi,
  generateMotionGraphics,
  combineVideos,
  applyEdl,
  cancelJob,
} from "@/lib/api";
import type {
  GeneratedScript,
  GeneratedScriptResult,
  EditImageData,
  ImageToImageData,
  GenerateScriptData,
} from "@/types/nodes";
import {
  WorkflowStaleError,
  checkStorageError,
  type ExecutionContext,
} from "./types";
import { jobGoneMessage, shouldStopPolling } from "./poll-connection";
import { pollJobWithNodeUpdate, guardedToast, getJobStatusLeanForNode, RUN_START_RESET } from "./poll-job";
import { recordedVideoLengthField, runResultIdentity } from "@/lib/run-result-identity";
import { shouldAbandonNode } from "./abandon-guard";
import { tx } from "@/lib/i18n";
import { failedJobError } from "@/lib/failed-job-error";
import { namingMissingPrompt } from "./routed-prompt-refusal";

/** Extract kieTaskId from output data for downstream video chaining. */
const extractKieTaskId = (od: Record<string, unknown>) => {
  const kieTaskId = od.kieTaskId as string | undefined;
  return kieTaskId ? { kieTaskId } : {};
};

/** The node type a video generation's take is recorded for: a generation, whose own task the take's is. */
const VIDEO_GENERATION_NODE_TYPE = "generate-video";

/** A video generation's result: a Seedance draft is marked `draft` (the tile's
 *  "Draft" badge), and the length its run recorded (an automatic length, a
 *  Seedance Edit / Extend) is the row's `duration`, what a Trim / Loop / Combine
 *  Videos after it is charged by. Both on the RESULT only, never the node: the
 *  node's `draft` and `duration` are its settings. */
const videoGenerationResultFields = (draft: boolean | undefined) => ({
  resultFields: (od: Record<string, unknown>) => ({
    ...(draft === true ? { draft: true } : {}),
    ...recordedVideoLengthField(od),
    // The task that made the take and the resolution its job recorded — the
    // row a Grok Extend's quote reads, as every other lane writes it.
    ...runResultTaskFields(VIDEO_GENERATION_NODE_TYPE, od),
  }),
});

// --- Image generation ---

export function runImageGeneration(
  nodeId: string,
  prompt: string,
  ctx: ExecutionContext,
  referenceImageUrls?: string[],
  provider?: string,
  aspectRatio?: string,
  resolution?: string,
  quality?: string,
  negativePrompt?: string,
  seed?: number,
  renderingSpeed?: string,
  styleType?: string,
  expandPrompt?: boolean,
  identity?: {
    /** Forward injectCharacterContext + attachToCharacterId to the
     *  /v1/generate-image route — backend appends the character's
     *  canonical_description to the prompt. */
    injectCharacterContext?: boolean
    attachToCharacterId?: string
  },
  /**
   * Internal-only LoRA hint for single-node Run of a generate-image node
   * whose single wired character has a successful LoRA. The api.ts
   * `generateImage` wrapper attaches this as `_internalLora` on the body
   * AND forces `provider = "flux-lora-character"`. Backend resolves the
   * `characterId` server-side (preventing a stolen JWT from spoofing
   * another user's LoRA version).
   */
  internalLora?: { readonly characterId: string },
  /** Per-call idempotency key. The click handler sets ctx.idempotencyKey;
   *  executeNode derives a per-iteration suffix for fan-out and passes
   *  the final key here. The backend dedupes POSTs sharing this key. */
  idempotencyKey?: string,
  /** Inpaint / i2i levers (base image + mask + strength + guidance scale).
   *  Forwarded verbatim to the api.ts `generateImage` body builder, which
   *  drops each onto the request only when present. */
  inpaint?: {
    baseImageUrl?: string
    maskUrl?: string
    strength?: number
    guidanceScale?: number
    background?: string
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    imageSetCount?: number
    referenceCharacters?: ReadonlyArray<import("@/lib/reference-characters").ReferenceCharacter>
  },
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () =>
      generateImage(
        prompt,
        referenceImageUrls,
        provider,
        undefined,
        aspectRatio,
        ctx.userId,
        resolution,
        quality,
        negativePrompt,
        seed,
        renderingSpeed,
        styleType,
        expandPrompt,
        identity,
        internalLora,
        idempotencyKey,
        inpaint,
      ),
    "generatedImageUrl",
    "Image generation",
    ctx,
    // KIE generations surface their task id — grok-2's task-chained
    // edit/segment ops consume it downstream.
    extractKieTaskId,
  );
}

// --- Edit image ---

export function runEditImage(
  nodeId: string,
  imageUrl: string,
  ctx: ExecutionContext,
  prompt?: string,
  provider?: EditImageData["provider"],
  options?: {
    upscaleFactor?: string
    targetResolution?: string
    aspectRatio?: string
    negativePrompt?: string
    style?: string
    seed?: number
    referenceImageUrls?: string[]
    maskUrl?: string
  },
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => editImage(imageUrl, prompt, provider, ctx.userId, options),
    "generatedImageUrl",
    "Image editing",
    ctx,
  );
}

// --- Image to image ---

export function runImageToImage(
  nodeId: string,
  imageUrl: string,
  prompt: string,
  ctx: ExecutionContext,
  provider?: ImageToImageData["provider"],
  referenceImageUrls?: string[],
  options?: {
    strength?: number
    aspectRatio?: string
    resolution?: string
    quality?: string
    background?: string
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    negativePrompt?: string
    seed?: number
    renderingSpeed?: string
    guidanceScale?: number
    maskUrl?: string
    /** Forward injectCharacterContext + attachToCharacterId to the
     *  /v1/image-to-image route — backend (non-studio path) appends the
     *  character's canonical_description to the prompt. */
    injectCharacterContext?: boolean
    attachToCharacterId?: string
  },
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => imageToImage(imageUrl, prompt, provider, ctx.userId, referenceImageUrls, options),
    "generatedImageUrl",
    "Image transformation",
    ctx,
  );
}

// --- Modify image (delegates to edit-image or image-to-image) ---

export function runModifyImage(
  nodeId: string,
  imageUrl: string,
  prompt: string,
  ctx: ExecutionContext,
  provider?: string,
  referenceImageUrls?: string[],
  options?: {
    strength?: number
    aspectRatio?: string
    resolution?: string
    quality?: string
    background?: string
    outputFormat?: string
    gifFrames?: number
    gifFrameDurationMs?: number
    svgLevel?: string
    negativePrompt?: string
    seed?: number
    renderingSpeed?: string
    guidanceScale?: number
    maskUrl?: string
    style?: string
  },
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => modifyImage(imageUrl, prompt, provider, ctx.userId, referenceImageUrls, options),
    "generatedImageUrl",
    "Image modification",
    ctx,
  );
}

// --- Upscale image ---

export function runUpscaleImage(
  nodeId: string,
  imageUrl: string,
  ctx: ExecutionContext,
  provider?: string,
  options?: { upscaleFactor?: string; targetResolution?: string },
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => upscaleImage(imageUrl, provider, options),
    "generatedImageUrl",
    "Image upscale",
    ctx,
  );
}

// --- Remove background ---

export function runRemoveBackground(
  nodeId: string,
  imageUrl: string,
  ctx: ExecutionContext,
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => removeBackground(imageUrl),
    "generatedImageUrl",
    "Background removal",
    ctx,
  );
}

// --- Video generation ---

export function runVideoGeneration(
  nodeId: string,
  startFrameUrl: string,
  ctx: ExecutionContext,
  endFrameUrl?: string,
  audioUrl?: string,
  provider?: string,
  generateAudio?: boolean,
  duration?: number,
  prompt?: string,
  mode?: string,
  sound?: boolean,
  aspectRatio?: string,
  multiShot?: boolean,
  shots?: Array<{ prompt: string; duration: number }>,
  elements?: Array<{
    name: string;
    description: string;
    type: "image" | "video";
    urls: string[];
  }>,
  negativePrompt?: string,
  cfgScale?: number,
  resolution?: string,
  grokMode?: string,
  videoSize?: string,
  seed?: number,
  cameraFixed?: boolean,
  referenceImageUrls?: string[],
  generationType?: string,
  extras?: {
    referenceVideoUrls?: string[];
    /** Rail captions, index-aligned with `referenceVideoUrls` — the Scene3D
     *  layout-scoping line rides this seat on the canvas exactly as it does on
     *  the orchestrated run and on an API call. */
    referenceVideoCaptions?: string[];
    referenceAudioUrls?: string[];
    webSearch?: boolean;
    nsfwChecker?: boolean;
    /** VEO 3.x: opt out of KIE's auto-translate-to-English. */
    enableTranslation?: boolean;
    /** Smart-loop-cut post-process (replaces legacy autoLoopTrim). */
    loopTrim?: {
      enabled: boolean;
      framesToTest?: number;
      quality?: "lossless" | "precise";
    };
    seedance2InputMode?: "frames" | "references";
    /** Forward injectCharacterContext + attachToCharacterId to the
     *  /v1/generate-video route — backend appends the character's
     *  canonical_description to the prompt. */
    injectCharacterContext?: boolean;
    attachToCharacterId?: string;
    /** "Save result to character" — a non-empty variant label tells the
     *  backend to append the completed clip to the character's
     *  reference_videos_by_variant on job completion. Independent of
     *  injectCharacterContext. */
    attachReferenceVideoVariant?: string;
    videoTrimStart?: number;
    videoTrimEnd?: number;
    /** Start/end frame handling — same two fields the orchestrator sends
     *  (payload-builder). Absent = platform defaults. */
    frameFit?: FrameFit;
    frameDelivery?: FrameDelivery;
    /** Seedance Draft: a 480p draft the Seedance 2.5 HD upscale can finalize. */
    draft?: boolean;
    /** Seedance 2.5: what the reference video is for. Absent = Auto (nothing sent). */
    referenceTaskType?: DeclaredSeedanceTaskType;
    /** Kling 4.0: wired characters as named subjects. */
    characterReferences?: VideoCharacterReference[];
    /** Kling 4.0: keep the reference videos' own sound. */
    keepOriginalSound?: boolean;
    /** Kling 4.0: "hdr" renders HDR at 1080p / 4K (the route refuses it at 720p). */
    dynamicRange?: "sdr" | "hdr";
    /** Kling 4.0: play the first audio clip as the soundtrack (unset = on). */
    audioSoundtrack?: boolean;
    /** Frame rate (LTX 2.5), as stored — a number or a numeric string; the route ignores it for a model without the setting. */
    fps?: number | string;
  },
  /** Per-call idempotency key — see runImageGeneration for rationale. */
  idempotencyKey?: string,
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () =>
      generateVideo({
        startFrameUrl,
        endFrameUrl,
        audioUrl,
        prompt,
        provider,
        generateAudio,
        duration,
        mode,
        sound,
        negativePrompt,
        cfgScale,
        aspectRatio,
        multiShot,
        shots,
        elements,
        resolution,
        ...(extras?.fps !== undefined ? { fps: extras.fps } : {}),
        draft: extras?.draft,
        ...(extras?.referenceTaskType ? { referenceTaskType: extras.referenceTaskType } : {}),
        grokMode,
        videoSize,
        seed,
        cameraFixed,
        referenceImageUrls,
        referenceVideoUrls: extras?.referenceVideoUrls,
        referenceVideoCaptions: extras?.referenceVideoCaptions,
        referenceAudioUrls: extras?.referenceAudioUrls,
        characterReferences: extras?.characterReferences,
        keepOriginalSound: extras?.keepOriginalSound,
        ...(extras?.dynamicRange ? { dynamicRange: extras.dynamicRange } : {}),
        audioSoundtrack: extras?.audioSoundtrack,
        webSearch: extras?.webSearch,
        nsfwChecker: extras?.nsfwChecker,
        generationType,
        seedance2InputMode: extras?.seedance2InputMode,
        enableTranslation: extras?.enableTranslation,
        loopTrim: extras?.loopTrim,
        frameFit: extras?.frameFit,
        frameDelivery: extras?.frameDelivery,
        videoTrimStart: extras?.videoTrimStart,
        videoTrimEnd: extras?.videoTrimEnd,
        injectCharacterContext: extras?.injectCharacterContext,
        attachToCharacterId: extras?.attachToCharacterId,
        attachReferenceVideoVariant: extras?.attachReferenceVideoVariant,
        userId: ctx.userId,
        idempotencyKey,
      })
        // A routed model's refusal of a run sent with no prompt says the prompt is missing (routed-prompt-refusal.ts).
        .catch((err: unknown) => {
          throw namingMissingPrompt(err, prompt, useWorkflowStore.getState().nodes.find((n) => n.id === nodeId)?.data?.label as string | undefined)
        }),
    "generatedVideoUrl",
    "Video generation",
    ctx,
    extractKieTaskId,
    undefined,
    videoGenerationResultFields(extras?.draft),
  );
}

// --- Video to video ---

export function runVideoToVideoGeneration(
  nodeId: string,
  sourceVideoUrl: string,
  ctx: ExecutionContext,
  prompt?: string,
  provider?: string,
  options?: {
    duration?: string;
    resolution?: string;
    audio?: boolean;
    multiShots?: boolean;
    aspectRatio?: string;
    seed?: number;
    referenceImageUrl?: string;
    // Wan video edit (wan-videoedit) params
    negativePrompt?: string;
    videoEditDuration?: string;
    audioSetting?: string;
    promptExtend?: boolean;
  },
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => videoToVideo(sourceVideoUrl, prompt, provider, ctx.userId, options),
    "generatedVideoUrl",
    "Video-to-video generation",
    ctx,
  );
}

// --- SwitchX (Relight & Switch) ---

export function runSwitchXGeneration(
  nodeId: string,
  sourceVideoUrl: string,
  ctx: ExecutionContext,
  options: {
    alphaMode: "auto" | "fill" | "select" | "custom";
    referenceImageUrl?: string;
    prompt?: string;
    maskUrl?: string;
    alphaKeyframeIndex?: number;
    maxResolution?: 720 | 1080;
    seed?: number;
  },
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => switchXApi(sourceVideoUrl, { ...options, userId: ctx.userId }),
    "generatedVideoUrl",
    "Relight & Switch generation",
    ctx,
  );
}

// --- Text to video ---

export function runTextToVideoGeneration(
  nodeId: string,
  prompt: string,
  ctx: ExecutionContext,
  provider?: string,
  kling3Options?: {
    duration?: number;
    mode?: string;
    sound?: boolean;
    negativePrompt?: string;
    cfgScale?: number;
    aspectRatio?: string;
    multiShot?: boolean;
    shots?: Array<{ prompt: string; duration: number }>;
    elements?: Array<{
      name: string;
      description: string;
      type: "image" | "video";
      urls: string[];
    }>;
    seed?: number;
    resolution?: string;
    /** Seedance Draft — see runVideoGeneration's `extras.draft`. */
    draft?: boolean;
    /** Seedance 2.5 — see runVideoGeneration's `extras.referenceTaskType`. */
    referenceTaskType?: DeclaredSeedanceTaskType;
    generateAudio?: boolean;
    referenceImageUrls?: string[];
    referenceVideoUrls?: string[];
    /** See runVideoGeneration's `extras.referenceVideoCaptions`. */
    referenceVideoCaptions?: string[];
    referenceAudioUrls?: string[];
    webSearch?: boolean;
    nsfwChecker?: boolean;
    /** VEO 3.x: opt out of KIE's auto-translate-to-English. */
    enableTranslation?: boolean;
    /** Kling 4.0: wired characters as named subjects. */
    characterReferences?: VideoCharacterReference[];
    /** Kling 4.0: keep the reference videos' own sound. */
    keepOriginalSound?: boolean;
    /** Kling 4.0: "hdr" renders HDR at 1080p / 4K (the route refuses it at 720p). */
    dynamicRange?: "sdr" | "hdr";
    /** Kling 4.0: play the first audio clip as the soundtrack (unset = on). */
    audioSoundtrack?: boolean;
    /** Frame rate (LTX 2.5), as stored — a number or a numeric string; the route ignores it for a model without the setting. */
    fps?: number | string;
  },
  /** Per-call idempotency key — see runImageGeneration for rationale. */
  idempotencyKey?: string,
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => textToVideo(prompt, provider, ctx.userId, { ...kling3Options, idempotencyKey }),
    "generatedVideoUrl",
    "Text-to-video generation",
    ctx,
    extractKieTaskId,
    undefined,
    videoGenerationResultFields(kling3Options?.draft),
  );
}

// --- Text to speech ---

export function runTextToSpeechGeneration(
  nodeId: string,
  text: string,
  ctx: ExecutionContext,
  voice?: string,
  provider?: string,
  // The API client's own options (voice settings, neighbour text, style direction), so a field it sends is one this passes.
  options?: Parameters<typeof textToSpeech>[4],
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => textToSpeech(text, voice, provider, ctx.userId, options),
    "generatedAudioUrl",
    "Text-to-speech generation",
    ctx,
  );
}

// --- Script generation ---

export function runScriptGeneration(
  nodeId: string,
  prompt: string,
  ctx: ExecutionContext,
  /** Already normalized by `readScriptSettings`, the server's reader too. */
  settings: ScriptSettings = {},
  model: { provider?: string; llmModel?: string; reasoningEffort?: string } = {},
): Promise<string> {
  const { updateNodeData, nodes } = useWorkflowStore.getState();
  updateNodeData(nodeId, { ...RUN_START_RESET });
  // This executor takes positional params rather than the node, so the Advanced
  // trio is read from the store. Without it the config panel's toggle is dead on
  // single-node Run: the badge shows the bumped price while the request omits
  // the flag entirely.
  const advanced = llmAdvancedParams(
    nodes.find((n) => n.id === nodeId)?.data as Record<string, unknown> | undefined,
  );

  return new Promise<string>((resolve, reject) => {
    generateScriptApi({ prompt, ...settings, ...model, ...advanced, userId: ctx.userId })
      .then(({ jobId }) => {
        if (ctx.signal?.aborted) {
          // Run discarded/aborted while the create-job request was in flight.
          // Don't re-attach currentJobId or start polling — that would defeat
          // the discard and paint the result over the existing one. Cancel
          // phase-aware (pre-call cancels+refunds; in-flight finishes → My
          // Library), then bail. `new Promise` → unwind by resolving "",
          // mirroring the shouldAbandonNode abandon-branch below.
          cancelJob(jobId).catch(() => {});
          resolve("");
          return;
        }
        guardedToast.info(tx("nodeRun.scriptGenerationStarted"), {
          description: tx("run.jobIdLine", { id: jobId }),
        });
        updateNodeData(nodeId, { currentJobId: jobId });

        let pollFailures = 0;
        const poll = ctx.trackInterval(
          setInterval(async () => {
            if (ctx.isWorkflowStale()) {
              ctx.untrackInterval(poll);
              reject(new WorkflowStaleError());
              return;
            }
            try {
              const job = await getJobStatusLeanForNode(jobId, nodeId);
              pollFailures = 0;
              if (job.status === "completed" || job.status === "failed") {
                if (shouldAbandonNode(nodeId, jobId)) {
                  // Run discarded/replaced — the job still lands in My Library,
                  // but we must not write its result/error onto the canvas.
                  ctx.untrackInterval(poll);
                  resolve("");
                  return;
                }
              }
              if (job.status === "completed") {
                ctx.untrackInterval(poll);
                const script = job.output_data?.script as
                  | GeneratedScript
                  | undefined;
                const existingResults =
                  (
                    useWorkflowStore
                      .getState()
                      .nodes.find((n) => n.id === nodeId)?.data as
                      | GenerateScriptData
                      | undefined
                  )?.generatedResults ?? [];
                const newResult: GeneratedScriptResult = {
                  script: script ?? {
                    title: "",
                    totalDuration: 0,
                    scenes: [],
                  },
                  timestamp: new Date().toISOString(),
                  jobId,
                };
                updateNodeData(nodeId, {
                  executionStatus: "completed",
                  generatedScript: script,
                  generatedResults: [newResult, ...existingResults],
                  activeResultIndex: 0,
                  currentJobId: undefined,
                });
                guardedToast.success(tx("nodeRun.scriptGenerated"), {
                  description: script?.title,
                });
                resolve(script?.title || "");
              } else if (job.status === "failed") {
                ctx.untrackInterval(poll);
                const errMsg = job.error_message ?? "Unknown error";
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: errMsg,
                  errorDetail: job.error_detail ?? undefined,
                  currentJobId: undefined,
                });
                guardedToast.error(tx("nodeRun.scriptGenerationFailed"), {
                  description: errMsg,
                });
                reject(failedJobError(errMsg, job));
              }
            } catch (err) {
              pollFailures++;
              if (shouldStopPolling(err, pollFailures, { nodeId, jobId })) {
                ctx.untrackInterval(poll);
                if (shouldAbandonNode(nodeId, jobId)) {
                  // Run discarded/replaced — don't write a failure to the canvas.
                  resolve("");
                  return;
                }
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: jobGoneMessage(),
                  currentJobId: undefined,
                  jobConnectionLost: undefined,
                });
                guardedToast.error(tx("nodeRun.failedToCheckScriptGeneration"));
                reject(err);
              }
            }
          }, 2000),
        );
      })
      .catch((err) => {
        updateNodeData(nodeId, {
          executionStatus: "failed",
          currentJobId: undefined,
        });
        if (!checkStorageError(err, ctx)) {
          guardedToast.error(tx("apiErr.startScriptGeneration"), {
            description: err instanceof Error ? err.message : tx("lib.unknownError"),
          });
        }
        reject(err);
      });
  });
}

// --- Motion Graphics (Lottie engine — async LLM authoring job) ---

export function runLottiePlanGeneration(
  nodeId: string,
  params: {
    prompt: string;
    fps: number;
    aspectRatio?: string;
    width?: number;
    height?: number;
    durationSeconds: number;
    backgroundColor?: string;
    llmModel?: string;
    reasoningEffort?: string;
    previousSids?: string[];
  },
  ctx: ExecutionContext,
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState();
  updateNodeData(nodeId, {
    ...RUN_START_RESET,
    motionPlan: undefined,
  });

  return new Promise<string>((resolve, reject) => {
    generateMotionGraphics({ ...params, engine: "lottie", userId: ctx.userId! })
      .then(({ jobId }) => {
        if (ctx.signal?.aborted) {
          // Run discarded/aborted while the create-job request was in flight.
          // Don't re-attach currentJobId or start polling — that would defeat
          // the discard and paint the result over the existing one. Cancel
          // phase-aware (pre-call cancels+refunds; in-flight finishes → My
          // Library), then bail. `new Promise` → unwind by resolving "",
          // mirroring the shouldAbandonNode abandon-branch below.
          cancelJob(jobId).catch(() => {});
          resolve("");
          return;
        }
        guardedToast.info(tx("nodeRun.lottieGenerationStarted"), {
          description: tx("run.jobIdLine", { id: jobId }),
        });
        updateNodeData(nodeId, { currentJobId: jobId });

        let pollFailures = 0;
        const poll = ctx.trackInterval(
          setInterval(async () => {
            if (ctx.isWorkflowStale()) {
              ctx.untrackInterval(poll);
              reject(new WorkflowStaleError());
              return;
            }
            try {
              const job = await getJobStatusLeanForNode(jobId, nodeId);
              pollFailures = 0;
              if (job.status === "completed" || job.status === "failed") {
                if (shouldAbandonNode(nodeId, jobId)) {
                  // Run discarded/replaced — the job still lands in My Library,
                  // but we must not write its result/error onto the canvas.
                  ctx.untrackInterval(poll);
                  resolve("");
                  return;
                }
              }
              if (job.status === "completed") {
                ctx.untrackInterval(poll);
                const motionPlan = job.output_data?.motionPlan as
                  | Record<string, unknown>
                  | undefined;
                updateNodeData(nodeId, {
                  executionStatus: "completed",
                  motionPlan,
                  // R2 URL of the authored Lottie JSON — flows over the `lottie`
                  // source handle into a Lottie Overlay node (Phase 4).
                  lottieUrl: job.output_data?.lottieUrl as string | undefined,
                  currentJobId: undefined,
                });
                guardedToast.success(tx("nodeRun.lottieAnimationGenerated"));
                resolve("plan-ready");
              } else if (job.status === "failed") {
                ctx.untrackInterval(poll);
                const errMsg = job.error_message ?? "Unknown error";
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: errMsg,
                  errorDetail: job.error_detail ?? undefined,
                  currentJobId: undefined,
                });
                guardedToast.error(tx("nodeRun.lottieGenerationFailed"), {
                  description: errMsg,
                });
                reject(failedJobError(errMsg, job));
              }
            } catch (err) {
              pollFailures++;
              if (shouldStopPolling(err, pollFailures, { nodeId, jobId })) {
                ctx.untrackInterval(poll);
                if (shouldAbandonNode(nodeId, jobId)) {
                  // Run discarded/replaced — don't write a failure to the canvas.
                  resolve("");
                  return;
                }
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: jobGoneMessage(),
                  currentJobId: undefined,
                  jobConnectionLost: undefined,
                });
                guardedToast.error(tx("nodeRun.failedToCheckLottieGeneration"));
                reject(err);
              }
            }
          }, 2000),
        );
      })
      .catch((err) => {
        updateNodeData(nodeId, {
          executionStatus: "failed",
          currentJobId: undefined,
        });
        if (!checkStorageError(err, ctx)) {
          guardedToast.error(tx("nodeRun.failedToStartLottieGeneration"), {
            description: err instanceof Error ? err.message : tx("lib.unknownError"),
          });
        }
        reject(err);
      });
  });
}

// --- Combine videos ---

export function runCombineVideos(
  nodeId: string,
  videoUrls: string[],
  transition: string,
  transitionDuration: number,
  audioMode: "keep" | "crossfade" | "remove",
  ctx: ExecutionContext,
  trimStartFrames?: number,
  trimEndFrames?: number,
  upstreamDurations?: ReadonlyArray<number | undefined>,
  audioCrossfadeCurve?: string,
  audioCrossfadeDuration?: number,
  smartCutEnabled?: boolean,
  smartCutFramesPrev?: number,
  smartCutFramesNext?: number,
  smartCutMode?: "best-pair" | "preroll-keep-prev" | "preroll-keep-next",
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => combineVideos(videoUrls, transition, transitionDuration, audioMode, ctx.userId, trimStartFrames, trimEndFrames, upstreamDurations, audioCrossfadeCurve, audioCrossfadeDuration, smartCutEnabled, smartCutFramesPrev, smartCutFramesNext, smartCutMode),
    "generatedVideoUrl",
    "Combine videos",
    ctx,
  );
}

/**
 * apply-edl single-node Run. The output is video OR audio (per `output`), so
 * BOTH result keys are listed — pollJobWithNodeUpdate stores whichever
 * output_data URL the job returned (and clears the other so a video result can't
 * survive into an audio run). The remapped Transcript rides `output_data.json`
 * into `generatedJson`, so the `json` output handle resolves on a single-node
 * Run exactly as it does on a server DAG run (audit-dag parity). Always written,
 * on the node and on the new take: a render cut with no transcript wired CLEARS
 * the Transcript output an earlier take left, which is timed to another cut
 * (lib/apply-edl-cut.ts).
 */
export function runApplyEdl(
  nodeId: string,
  params: { edl: unknown; output?: "video" | "audio"; quality?: "proxy" | "final"; crossfadeMs?: number; sources?: string[]; transcript?: unknown; clipKey?: string; planBasis?: string },
  ctx: ExecutionContext,
): Promise<string> {
  return pollJobWithNodeUpdate(
    nodeId,
    () => applyEdl({ ...params, userId: ctx.userId }),
    ["generatedVideoUrl", "generatedAudioUrl"],
    "Apply EDL",
    ctx,
    (od) => ({ generatedJson: od.json ?? undefined }),
    undefined,
    // The take's identity — its quality ("proxy" is a Preview), plan clip,
    // planBasis and renderBasis (lib/run-result-identity.ts) —
    // goes on the RESULT only, never the node: `quality` there is the node's
    // own setting, which a one-shot Render final must not flip.
    { resultFields: (od) => runResultIdentity("apply-edl", od) },
  );
}
