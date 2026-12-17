import { toast } from "sonner";
import { useWorkflowStore } from "@/hooks/use-workflow-store";
import { runGraph } from "./run-graph";
import { createClient } from "@/lib/supabase";
import { resolveTemplate, applyTemplate } from "@/lib/prompt-templates";
import {
  generateCharacter,
  generateCharacterAsset,
  saveCharacter,
  generateFace,
  saveFace,
  generateObject,
  generateObjectAsset,
  saveObject,
  generateCreature,
  saveCreature,
  generateLocation,
  generateLocationAsset,
  saveLocation,
  cancelJob,
} from "@/lib/api";
import type {
  GeneratedResult,
  CharacterNodeData,
  FaceNodeData,
  ObjectNodeData,
  CreatureNodeData,
  LocationNodeData,
} from "@/types/nodes";
import {
  WorkflowStaleError,
  checkStorageError,
  type ExecutionContext,
} from "./types";
import { promptCreditsShortfall } from "./credits-shortfall";
import { jobGoneMessage, shouldStopPolling } from "./poll-connection";
import { pollJobToCompletion, guardedToast, getJobStatusLeanForNode, RUN_START_RESET } from "./poll-job";
import { shouldAbandonNode } from "./abandon-guard";
import { resolveCharacterAssets } from "./node-input-resolver";
import { tx, type MessageKey } from "@/lib/i18n";
import { walletOfferToastOptions } from "@/lib/wallet-refusal-copy";
import { failedJobError } from "@/lib/failed-job-error";
import { isNodeOf } from "@/lib/workflow-node";

type EntityAssetType = "expressions" | "poses" | "lighting" | "angles" | "materials" | "variations" | "timeOfDay" | "weather";

/** An entity asset kind's name for the progress toasts ("Generating poses... 2/6"). */
const ASSET_TYPE_LABEL_KEYS: Record<EntityAssetType, MessageKey> = {
  expressions: "nodeRun.assetExpressions",
  poses: "creature.bucketPoses",
  lighting: "studio.bucketLighting",
  angles: "studio.bucketAngles",
  materials: "studio.bucketMaterials",
  variations: "studio.bucketVariations",
  timeOfDay: "nodeRun.assetTimeOfDay",
  weather: "nodeRun.assetWeather",
};

function assetTypeLabel(assetType: EntityAssetType): string {
  return tx(ASSET_TYPE_LABEL_KEYS[assetType]);
}

// --- Character/Face/Object/Location generation ---

export function runCharacterGeneration(
  nodeId: string,
  data: CharacterNodeData,
  ctx: ExecutionContext,
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState();
  const { nodes, edges } = runGraph();
  updateNodeData(nodeId, { ...RUN_START_RESET });
  // Element/asset injection. The Assets/Prompt-wired ELEMENTS (held-prop, text,
  // pickers) now flow ONLY into downstream consumers of this character (folded
  // into their prompt via collectCinematographyHints) — NOT the character's own
  // portrait — so we don't send `injectedAssets` here. The char→char facet
  // (facetInjections) stays a portrait-composition feature.
  const { facetInjections } = resolveCharacterAssets({ id: nodeId }, edges, nodes);

  return new Promise<string>((resolve, reject) => {
    generateCharacter({
      name: data.characterName,
      description: data.description || undefined,
      gender: data.gender || undefined,
      style: data.style || undefined,
      baseOutfit: data.baseOutfit || undefined,
      sourceImageUrl: data.sourceImageUrl || undefined,
      provider: data.provider,
      userId: ctx.userId,
      // Canvas-node aspect-ratio toggle — overrides the backend's portrait
      // default (3:4) so the canvas render matches the chosen thumbnail crop.
      characterNodeAspectRatio: data.defaultAssetAspectRatio,
      facetInjections: facetInjections.length > 0 ? facetInjections : undefined,
    })
      .then(({ jobId }) => {
        if (ctx.signal?.aborted) {
          // Run discarded/aborted while the create-job request was in flight.
          // Don't re-attach currentJobId or start polling — that would defeat
          // the discard and paint the result over the existing one. Cancel
          // phase-aware (pre-call cancels+refunds; in-flight finishes → My
          // Library), then bail. `new Promise` → resolve "" (mirrors the
          // shouldAbandonNode abandon-branch below).
          cancelJob(jobId).catch(() => {});
          resolve("");
          return;
        }
        guardedToast.info(tx("nodeRun.characterGenerationStarted"), {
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
                const imageUrl = job.output_data?.imageUrl;
                const currentNode = useWorkflowStore
                  .getState()
                  .nodes.find((n) => n.id === nodeId);
                const currentData = isNodeOf(currentNode, "character") ? currentNode.data : undefined;
                const existingResults = currentData?.generatedResults ?? [];
                const newResult: GeneratedResult = {
                  url: imageUrl ?? "",
                  timestamp: new Date().toISOString(),
                  jobId,
                };
                updateNodeData(nodeId, {
                  executionStatus: "completed",
                  sourceImageUrl: imageUrl,
                  generatedResults: [newResult, ...existingResults],
                  activeResultIndex: 0,
                  currentJobId: undefined,
                });
                guardedToast.success(tx("nodeRun.characterPortraitGenerated"));

                const supabase = createClient();
                const {
                  data: { user },
                } = await supabase.auth.getUser();
                saveCharacter({
                  id: currentData?.characterDbId || undefined,
                  userId: user?.id,
                  nodeId,
                  projectId: ctx.projectId || undefined,
                  name: data.characterName,
                  description: data.description || undefined,
                  gender: data.gender || undefined,
                  style: data.style || undefined,
                  baseOutfit: data.baseOutfit || undefined,
                  sourceImageUrl: imageUrl || undefined,
                  expressions: currentData?.expressions ?? [],
                  poses: currentData?.poses ?? [],
                  lightingVariations: currentData?.lightingVariations ?? [],
                  angles: currentData?.angles ?? [],
                  motions: currentData?.motions ?? [],
                  voice: currentData?.voice ?? null,
                  personality: currentData?.personality ?? null,
                })
                  .then(({ id: dbId }) => {
                    if (!currentData?.characterDbId) {
                      updateNodeData(nodeId, { characterDbId: dbId });
                    }
                  })
                  .catch(() => {});

                resolve((imageUrl as string) ?? "");
              } else if (job.status === "failed") {
                ctx.untrackInterval(poll);
                const errMsg = job.error_message ?? "Unknown error";
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: errMsg,
                  errorDetail: job.error_detail ?? undefined,
                  currentJobId: undefined,
                });
                guardedToast.error(tx("nodeRun.characterGenerationFailed"), {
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
                guardedToast.error(tx("nodeRun.failedToCheckJobStatus"));
                reject(err);
              }
            }
          }, 2000),
        );
      })
      .catch((err) => {
        const errMsg = err instanceof Error ? err.message : "Unknown error";
        updateNodeData(nodeId, {
          executionStatus: "failed",
          errorMessage: errMsg,
          currentJobId: undefined,
        });
        if (!checkStorageError(err, ctx)) {
          guardedToast.error(tx("apiErr.startCharacterGeneration"), {
            description: errMsg,
            ...walletOfferToastOptions(err, errMsg),
          });
        }
        reject(err);
      });
  });
}

export function runFaceGeneration(
  nodeId: string,
  data: FaceNodeData,
  ctx: ExecutionContext,
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState();
  updateNodeData(nodeId, { ...RUN_START_RESET });

  const faceUserTemplates = useWorkflowStore.getState().userPromptTemplates;
  const faceFlowTemplates = useWorkflowStore.getState().flowPromptTemplates;
  const faceTemplate = resolveTemplate(
    "face-generation",
    faceUserTemplates,
    faceFlowTemplates,
  );
  const faceDescParts = [data.faceName, data.description]
    .filter(Boolean)
    .join(", ");
  const facePrompt = applyTemplate(faceTemplate, {
    description: faceDescParts,
    style: data.style || "realistic",
  });

  return new Promise<string>((resolve, reject) => {
    generateFace({
      name: data.faceName,
      description: data.description || undefined,
      style: data.style || undefined,
      prompt: facePrompt,
      sourceImageUrl: data.sourceImageUrl || undefined,
      provider: data.provider,
      userId: ctx.userId,
    })
      .then(({ jobId }) => {
        if (ctx.signal?.aborted) {
          // Run discarded/aborted while the create-job request was in flight.
          // Don't re-attach currentJobId or start polling — that would defeat
          // the discard and paint the result over the existing one. Cancel
          // phase-aware (pre-call cancels+refunds; in-flight finishes → My
          // Library), then bail. `new Promise` → resolve "" (mirrors the
          // shouldAbandonNode abandon-branch below).
          cancelJob(jobId).catch(() => {});
          resolve("");
          return;
        }
        guardedToast.info(tx("nodeRun.faceHeadshotGenerationStarted"), {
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
                const imageUrl = job.output_data?.imageUrl;
                const currentNode = useWorkflowStore
                  .getState()
                  .nodes.find((n) => n.id === nodeId);
                const currentData = isNodeOf(currentNode, "face") ? currentNode.data : undefined;
                const existingResults = currentData?.generatedResults ?? [];
                const newResult: GeneratedResult = {
                  url: imageUrl ?? "",
                  timestamp: new Date().toISOString(),
                  jobId,
                };
                updateNodeData(nodeId, {
                  executionStatus: "completed",
                  sourceImageUrl: data.sourceImageUrl || imageUrl,
                  generatedResults: [newResult, ...existingResults],
                  activeResultIndex: 0,
                  currentJobId: undefined,
                });
                guardedToast.success(tx("nodeRun.faceHeadshotGenerated"));

                const supabase = createClient();
                const {
                  data: { user: faceUser },
                } = await supabase.auth.getUser();
                saveFace({
                  id: currentData?.faceDbId || undefined,
                  userId: faceUser?.id,
                  nodeId,
                  projectId: ctx.projectId || undefined,
                  name: data.faceName,
                  description: data.description || undefined,
                  style: data.style || undefined,
                  sourceImageUrl: imageUrl || undefined,
                })
                  .then(({ id: dbId }) => {
                    if (!currentData?.faceDbId) {
                      updateNodeData(nodeId, { faceDbId: dbId });
                    }
                  })
                  .catch(() => {});

                resolve((imageUrl as string) ?? "");
              } else if (job.status === "failed") {
                ctx.untrackInterval(poll);
                const errMsg = job.error_message ?? "Unknown error";
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: errMsg,
                  errorDetail: job.error_detail ?? undefined,
                  currentJobId: undefined,
                });
                guardedToast.error(tx("nodeRun.faceHeadshotGenerationFailed"), {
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
                guardedToast.error(tx("nodeRun.failedToCheckJobStatus"));
                reject(err);
              }
            }
          }, 2000),
        );
      })
      .catch((err) => {
        const errMsg = err instanceof Error ? err.message : "Unknown error";
        updateNodeData(nodeId, {
          executionStatus: "failed",
          errorMessage: errMsg,
          currentJobId: undefined,
        });
        if (!checkStorageError(err, ctx)) {
          guardedToast.error(tx("apiErr.startFaceHeadshotGeneration"), {
            description: errMsg,
            ...walletOfferToastOptions(err, errMsg),
          });
        }
        reject(err);
      });
  });
}

/**
 * Phase E3/3 (Object Studio) — auto-attach + seed-prompt payload passed
 * through to `generateObject`. All fields are optional; omitting them
 * preserves the pre-Studio single-shot behavior. `count` defaults to 1
 * (canvas-side multi-candidate is a Phase-2 follow-up).
 */
export interface ObjectGenerationExtras {
  readonly seedPromptHint?: string;
  readonly attachToObjectId?: string;
  readonly attachName?: string;
  readonly expectedUpdatedAt?: string;
  readonly count?: 1 | 2 | 4;
}

export function runObjectGeneration(
  nodeId: string,
  data: ObjectNodeData,
  ctx: ExecutionContext,
  extras: ObjectGenerationExtras = {},
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState();
  updateNodeData(nodeId, { ...RUN_START_RESET });

  return new Promise<string>((resolve, reject) => {
    generateObject({
      name: data.objectName,
      description: data.description || undefined,
      category: data.category || undefined,
      style: data.style || undefined,
      sourceImageUrl: data.sourceImageUrl || undefined,
      provider: data.provider,
      userId: ctx.userId,
      // Auto-attach + seed-hint pass-through. Backend ignores undefined
      // keys via Zod's `.optional()`, so leaving them off pre-Studio is a
      // no-op.
      count: extras.count ?? 1,
      attachToObjectId: extras.attachToObjectId,
      attachName: extras.attachName,
      seedPromptHint: extras.seedPromptHint,
      expectedUpdatedAt: extras.expectedUpdatedAt,
    })
      .then((result) => {
        // generateObject returns { jobId } when count omitted/=1, and
        // { jobIds } when count > 1. Canvas executor defaults count=1
        // (multi-candidate is the Studio's job, not the DAG), but the
        // return type is a union — normalize defensively here (E1
        // calibration finding) so a future `count: 2` from the DAG
        // doesn't crash this branch. We follow the first job's
        // lifecycle and ignore the rest.
        const jobId = "jobId" in result ? result.jobId : result.jobIds[0]
        if (!jobId) {
          reject(new Error("Backend returned no job id"))
          return
        }
        if (ctx.signal?.aborted) {
          // Run discarded/aborted while the create-job request was in flight.
          // Don't re-attach currentJobId or start polling — that would defeat
          // the discard and paint the result over the existing one. Cancel
          // phase-aware (pre-call cancels+refunds; in-flight finishes → My
          // Library), then bail. `new Promise` → resolve "" (mirrors the
          // shouldAbandonNode abandon-branch below).
          cancelJob(jobId).catch(() => {});
          resolve("");
          return;
        }
        guardedToast.info(tx("nodeRun.objectGenerationStarted"), {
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
                const imageUrl = job.output_data?.imageUrl;
                const currentNode = useWorkflowStore
                  .getState()
                  .nodes.find((n) => n.id === nodeId);
                const currentData = isNodeOf(currentNode, "object") ? currentNode.data : undefined;
                const existingResults = currentData?.generatedResults ?? [];
                const newResult: GeneratedResult = {
                  url: imageUrl ?? "",
                  timestamp: new Date().toISOString(),
                  jobId,
                };
                updateNodeData(nodeId, {
                  executionStatus: "completed",
                  sourceImageUrl: imageUrl,
                  generatedResults: [newResult, ...existingResults],
                  activeResultIndex: 0,
                  currentJobId: undefined,
                });
                guardedToast.success(tx("nodeRun.objectImageGenerated"));

                const supabaseObj = createClient();
                const {
                  data: { user: objUser },
                } = await supabaseObj.auth.getUser();
                saveObject({
                  id: currentData?.objectDbId || undefined,
                  userId: objUser?.id,
                  nodeId,
                  projectId: ctx.projectId || undefined,
                  name: data.objectName,
                  description: data.description || undefined,
                  category: data.category || undefined,
                  style: data.style || undefined,
                  sourceImageUrl: imageUrl || undefined,
                  angles: currentData?.angles ?? [],
                  materials: currentData?.materials ?? [],
                  variations: currentData?.variations ?? [],
                })
                  .then(({ id: dbId }) => {
                    if (!currentData?.objectDbId) {
                      updateNodeData(nodeId, { objectDbId: dbId });
                    }
                  })
                  .catch(() => {});

                resolve((imageUrl as string) ?? "");
              } else if (job.status === "failed") {
                ctx.untrackInterval(poll);
                const errMsg = job.error_message ?? "Unknown error";
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: errMsg,
                  errorDetail: job.error_detail ?? undefined,
                  currentJobId: undefined,
                });
                guardedToast.error(tx("nodeRun.objectGenerationFailed"), {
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
                guardedToast.error(tx("nodeRun.failedToCheckJobStatus"));
                reject(err);
              }
            }
          }, 2000),
        );
      })
      .catch((err) => {
        const errMsg = err instanceof Error ? err.message : "Unknown error";
        updateNodeData(nodeId, {
          executionStatus: "failed",
          errorMessage: errMsg,
          currentJobId: undefined,
        });
        if (!checkStorageError(err, ctx)) {
          guardedToast.error(tx("apiErr.startObjectGeneration"), {
            description: errMsg,
            ...walletOfferToastOptions(err, errMsg),
          });
        }
        reject(err);
      });
  });
}

/**
 * Animal/Creature single-node generation — a faithful mirror of
 * `runObjectGeneration` with the creature DELTA: `generateCreature` /
 * `saveCreature`, `creatureName` / `creatureDbId`, `attachToCreatureId`,
 * `poses` (not `materials`), + the free-text `species` field. All extras are
 * optional. Reference-sheet / asset generation is DEFERRED, so this only runs
 * the main-image generation + persists the row (exactly what the object DAG
 * block does on the canvas).
 */
export interface CreatureGenerationExtras {
  readonly seedPromptHint?: string;
  readonly attachToCreatureId?: string;
  readonly attachName?: string;
  readonly expectedUpdatedAt?: string;
  readonly count?: 1 | 2 | 4;
}

export function runCreatureGeneration(
  nodeId: string,
  data: CreatureNodeData,
  ctx: ExecutionContext,
  extras: CreatureGenerationExtras = {},
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState();
  updateNodeData(nodeId, { ...RUN_START_RESET });

  return new Promise<string>((resolve, reject) => {
    generateCreature({
      name: data.creatureName,
      description: data.description || undefined,
      // Creature delta vs object — free-text species/type.
      species: data.species || undefined,
      category: data.category || undefined,
      style: data.style || undefined,
      sourceImageUrl: data.sourceImageUrl || undefined,
      provider: data.provider,
      userId: ctx.userId,
      // Auto-attach + seed-hint pass-through. Backend ignores undefined keys
      // via Zod's `.optional()`, so leaving them off is a no-op.
      count: extras.count ?? 1,
      attachToCreatureId: extras.attachToCreatureId,
      attachName: extras.attachName,
      seedPromptHint: extras.seedPromptHint,
      expectedUpdatedAt: extras.expectedUpdatedAt,
    })
      .then((result) => {
        // generateCreature returns { jobId } when count omitted/=1, and
        // { jobIds } when count > 1. Canvas executor defaults count=1
        // (multi-candidate is the Studio's job, not the DAG), but the return
        // type is a union — normalize defensively here (mirrors object). We
        // follow the first job's lifecycle and ignore the rest.
        const jobId = "jobId" in result ? result.jobId : result.jobIds[0]
        if (!jobId) {
          reject(new Error("Backend returned no job id"))
          return
        }
        if (ctx.signal?.aborted) {
          // Run discarded/aborted while the create-job request was in flight.
          // Cancel phase-aware (pre-call cancels+refunds; in-flight finishes →
          // My Library), then bail without re-attaching currentJobId. Mirrors
          // the object branch.
          cancelJob(jobId).catch(() => {});
          resolve("");
          return;
        }
        guardedToast.info(tx("nodeRun.creatureGenerationStarted"), {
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
                const imageUrl = job.output_data?.imageUrl;
                const currentNode = useWorkflowStore
                  .getState()
                  .nodes.find((n) => n.id === nodeId);
                const currentData = isNodeOf(currentNode, "creature") ? currentNode.data : undefined;
                const existingResults = currentData?.generatedResults ?? [];
                const newResult: GeneratedResult = {
                  url: imageUrl ?? "",
                  timestamp: new Date().toISOString(),
                  jobId,
                };
                updateNodeData(nodeId, {
                  executionStatus: "completed",
                  sourceImageUrl: imageUrl,
                  generatedResults: [newResult, ...existingResults],
                  activeResultIndex: 0,
                  currentJobId: undefined,
                });
                guardedToast.success(tx("nodeRun.creatureImageGenerated"));

                const supabaseCreature = createClient();
                const {
                  data: { user: creatureUser },
                } = await supabaseCreature.auth.getUser();
                saveCreature({
                  id: currentData?.creatureDbId || undefined,
                  userId: creatureUser?.id,
                  nodeId,
                  projectId: ctx.projectId || undefined,
                  name: data.creatureName,
                  description: data.description || undefined,
                  species: data.species || undefined,
                  category: data.category || undefined,
                  style: data.style || undefined,
                  sourceImageUrl: imageUrl || undefined,
                  angles: currentData?.angles ?? [],
                  poses: currentData?.poses ?? [],
                  variations: currentData?.variations ?? [],
                })
                  .then(({ id: dbId }) => {
                    if (!currentData?.creatureDbId) {
                      updateNodeData(nodeId, { creatureDbId: dbId });
                    }
                  })
                  .catch(() => {});

                resolve((imageUrl as string) ?? "");
              } else if (job.status === "failed") {
                ctx.untrackInterval(poll);
                const errMsg = job.error_message ?? "Unknown error";
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: errMsg,
                  errorDetail: job.error_detail ?? undefined,
                  currentJobId: undefined,
                });
                guardedToast.error(tx("nodeRun.creatureGenerationFailed"), {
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
                guardedToast.error(tx("nodeRun.failedToCheckJobStatus"));
                reject(err);
              }
            }
          }, 2000),
        );
      })
      .catch((err) => {
        const errMsg = err instanceof Error ? err.message : "Unknown error";
        updateNodeData(nodeId, {
          executionStatus: "failed",
          errorMessage: errMsg,
          currentJobId: undefined,
        });
        if (!checkStorageError(err, ctx)) {
          guardedToast.error(tx("apiErr.startCreatureGeneration"), {
            description: errMsg,
            ...walletOfferToastOptions(err, errMsg),
          });
        }
        reject(err);
      });
  });
}

export function runLocationGeneration(
  nodeId: string,
  data: LocationNodeData,
  ctx: ExecutionContext,
): Promise<string> {
  const { updateNodeData } = useWorkflowStore.getState();
  updateNodeData(nodeId, { ...RUN_START_RESET });

  return new Promise<string>((resolve, reject) => {
    generateLocation({
      name: data.locationName,
      description: data.description || undefined,
      category: data.category || undefined,
      style: data.style || undefined,
      sourceImageUrl: data.sourceImageUrl || undefined,
      provider: data.provider,
      userId: ctx.userId,
    })
      .then(({ jobId: maybeJobId, jobIds }) => {
        // Legacy single-candidate path: backend returns { jobId }. The studio
        // batch path returns { jobIds[] } and is handled by AppearanceTab —
        // this executor is the workflow-canvas Run-Node fallback and only
        // ever generates count=1.
        const jobId = maybeJobId ?? jobIds?.[0];
        if (!jobId) {
          reject(new Error("Backend returned no job id"));
          return;
        }
        if (ctx.signal?.aborted) {
          // Run discarded/aborted while the create-job request was in flight.
          // Don't re-attach currentJobId or start polling — that would defeat
          // the discard and paint the result over the existing one. Cancel
          // phase-aware (pre-call cancels+refunds; in-flight finishes → My
          // Library), then bail. `new Promise` → resolve "" (mirrors the
          // shouldAbandonNode abandon-branch below).
          cancelJob(jobId).catch(() => {});
          resolve("");
          return;
        }
        guardedToast.info(tx("nodeRun.locationGenerationStarted"), {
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
                const imageUrl = job.output_data?.imageUrl;
                const currentNode = useWorkflowStore
                  .getState()
                  .nodes.find((n) => n.id === nodeId);
                const currentData = isNodeOf(currentNode, "location") ? currentNode.data : undefined;
                const existingResults = currentData?.generatedResults ?? [];
                const newResult: GeneratedResult = {
                  url: imageUrl ?? "",
                  timestamp: new Date().toISOString(),
                  jobId,
                };
                updateNodeData(nodeId, {
                  executionStatus: "completed",
                  sourceImageUrl: imageUrl,
                  generatedResults: [newResult, ...existingResults],
                  activeResultIndex: 0,
                  currentJobId: undefined,
                });
                guardedToast.success(tx("nodeRun.locationImageGenerated"));

                const supabaseLoc = createClient();
                const {
                  data: { user: locUser },
                } = await supabaseLoc.auth.getUser();
                saveLocation({
                  id: currentData?.locationDbId || undefined,
                  userId: locUser?.id,
                  nodeId,
                  projectId: ctx.projectId || undefined,
                  name: data.locationName,
                  description: data.description || undefined,
                  category: data.category || undefined,
                  style: data.style || undefined,
                  sourceImageUrl: imageUrl || undefined,
                  timeOfDay: currentData?.timeOfDay ?? [],
                  weather: currentData?.weather ?? [],
                  angles: currentData?.angles ?? [],
                })
                  .then(({ id: dbId }) => {
                    if (!currentData?.locationDbId) {
                      updateNodeData(nodeId, { locationDbId: dbId });
                    }
                  })
                  .catch(() => {});

                resolve((imageUrl as string) ?? "");
              } else if (job.status === "failed") {
                ctx.untrackInterval(poll);
                const errMsg = job.error_message ?? "Unknown error";
                updateNodeData(nodeId, {
                  executionStatus: "failed",
                  errorMessage: errMsg,
                  errorDetail: job.error_detail ?? undefined,
                  currentJobId: undefined,
                });
                guardedToast.error(tx("nodeRun.locationGenerationFailed"), {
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
                guardedToast.error(tx("nodeRun.failedToCheckJobStatus"));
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
          const description = err instanceof Error ? err.message : tx("lib.unknownError");
          guardedToast.error(tx("apiErr.startLocationGeneration"), {
            description,
            ...walletOfferToastOptions(err, description),
          });
        }
        reject(err);
      });
  });
}

// --- Asset variant generation ---

const ASSET_VARIANTS: Record<string, { variants: string[]; names: string[] }> =
  {
    expressions: {
      variants: ["neutral", "smile", "angry", "surprised", "sad", "talking"],
      names: ["Neutral", "Smile", "Angry", "Surprised", "Sad", "Talking"],
    },
    poses: {
      variants: ["standing", "walking", "sitting", "running"],
      names: ["Standing", "Walking", "Sitting", "Running"],
    },
    lighting: {
      variants: ["daylight", "night", "dramatic"],
      names: ["Daylight", "Night", "Dramatic"],
    },
    angles: {
      variants: ["front", "side", "back"],
      names: ["Front View", "Side View", "Back View"],
    },
  };

const OBJECT_ASSET_VARIANTS: Record<
  string,
  { variants: string[]; names: string[] }
> = {
  angles: {
    variants: ["front", "side", "top", "back", "three-quarter"],
    names: ["Front", "Side", "Top", "Back", "Three-Quarter"],
  },
  materials: {
    variants: ["wood", "metal", "glass", "plastic", "fabric", "stone"],
    names: ["Wood", "Metal", "Glass", "Plastic", "Fabric", "Stone"],
  },
  variations: {
    variants: ["clean", "weathered", "damaged", "ornate", "minimal"],
    names: ["Clean", "Weathered", "Damaged", "Ornate", "Minimal"],
  },
};

const LOCATION_ASSET_VARIANTS: Record<
  string,
  { variants: string[]; names: string[] }
> = {
  timeOfDay: {
    variants: ["dawn", "morning", "noon", "afternoon", "dusk", "night"],
    names: ["Dawn", "Morning", "Noon", "Afternoon", "Dusk", "Night"],
  },
  weather: {
    variants: ["clear", "cloudy", "rain", "storm", "snow", "fog"],
    names: ["Clear", "Cloudy", "Rain", "Storm", "Snow", "Fog"],
  },
  angles: {
    variants: ["wide", "medium", "closeup", "aerial", "low-angle"],
    names: ["Wide", "Medium", "Close-up", "Aerial", "Low Angle"],
  },
};

export async function handleGenerateCharacterAsset(
  nodeId: string,
  assetType: "expressions" | "poses" | "lighting" | "angles",
  ctx: ExecutionContext,
): Promise<void> {
  const { updateNodeData } = useWorkflowStore.getState();
  const node = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId);
  if (!isNodeOf(node, "character")) return;
  const data = node.data;
  if (!data.characterName) {
    toast.error(tx("nodeRun.setACharacterNameFirst"));
    return;
  }
  const activeResult = (data.generatedResults ?? [])[
    data.activeResultIndex ?? 0
  ];
  const portraitUrl = activeResult?.url ?? data.sourceImageUrl;
  if (!portraitUrl) {
    toast.error(tx("entity.mainPortraitFirst"));
    return;
  }

  const statusKeyMap: Record<string, string> = {
    expressions: "expressionStatus",
    poses: "poseStatus",
    lighting: "lightingStatus",
    angles: "anglesStatus",
  };
  const itemsKeyMap: Record<string, string> = {
    expressions: "expressions",
    poses: "poses",
    lighting: "lightingVariations",
    angles: "angles",
  };
  const statusKey = statusKeyMap[assetType];
  const itemsKey = itemsKeyMap[assetType];

  const config = ASSET_VARIANTS[assetType];
  if (!config) return;

  updateNodeData(nodeId, { [statusKey]: "running" });

  const results: Array<{ name: string; url: string }> = [];

  try {
    for (let i = 0; i < config.variants.length; i++) {
      const variant = config.variants[i];
      const variantName = config.names[i];
      guardedToast.info(
        tx("nodeRun.generating", { assetType: assetTypeLabel(assetType), current: i + 1, total: config.variants.length, variant: variantName }),
      );

      const { jobId } = await generateCharacterAsset({
        assetType,
        variant,
        name: data.characterName,
        description: data.description || undefined,
        gender: data.gender || undefined,
        style: data.style || undefined,
        baseOutfit: data.baseOutfit || undefined,
        sourceImageUrl: portraitUrl,
        provider: data.provider,
        userId: ctx.userId,
        characterNodeAspectRatio: data.defaultAssetAspectRatio,
      });

      const imageUrl = await pollJobToCompletion(jobId, ctx);
      results.push({ name: variantName, url: imageUrl });

      updateNodeData(nodeId, { [itemsKey]: [...results] });
    }

    updateNodeData(nodeId, { [statusKey]: "completed" });
    guardedToast.success(tx("nodeRun.generatedImages", { assetType: assetTypeLabel(assetType), count: results.length }));

    const latestNode = useWorkflowStore
      .getState()
      .nodes.find((n) => n.id === nodeId);
    const latestData = isNodeOf(latestNode, "character") ? latestNode.data : undefined;
    if (latestData?.characterDbId) {
      const supabaseSync = createClient();
      supabaseSync.auth
        .getUser()
        .then(
          ({
            data: { user: syncUser },
          }: {
            data: { user: { id: string } | null };
          }) => {
            saveCharacter({
              id: latestData.characterDbId,
              userId: syncUser?.id,
              nodeId,
              projectId: ctx.projectId || undefined,
              name: latestData.characterName,
              sourceImageUrl: latestData.sourceImageUrl || undefined,
              expressions: latestData.expressions ?? [],
              poses: latestData.poses ?? [],
              lightingVariations: latestData.lightingVariations ?? [],
              angles: latestData.angles ?? [],
              motions: latestData.motions ?? [],
              voice: latestData.voice ?? null,
              personality: latestData.personality ?? null,
            }).catch(() => {});
          },
        );
    }
  } catch (err) {
    if (err instanceof WorkflowStaleError) return;
    updateNodeData(nodeId, { [statusKey]: "failed" });
    // A variant refused for a credits shortfall opens the not-enough-credits
    // dialog. The summary still shows how many the batch generated — that is
    // not the refusal's notice — but the refusal's sentence is the dialog's,
    // so it is not repeated under the count.
    const creditsDialog = promptCreditsShortfall(err, ctx);
    const failureText = err instanceof Error ? err.message : tx("lib.unknownError");
    guardedToast.error(
      tx("nodeRun.failedToGenerateCompleted", { assetType: assetTypeLabel(assetType), count: results.length, total: config.variants.length }),
      creditsDialog
        ? undefined
        : {
            description: failureText,
            ...walletOfferToastOptions(err, failureText),
          },
    );
  }
}

export async function handleGenerateObjectAsset(
  nodeId: string,
  assetType: "angles" | "materials" | "variations",
  ctx: ExecutionContext,
): Promise<void> {
  const { updateNodeData } = useWorkflowStore.getState();
  const node = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId);
  if (!isNodeOf(node, "object")) return;
  const data = node.data;
  if (!data.objectName) {
    toast.error(tx("nodeRun.setAnObjectNameFirst"));
    return;
  }
  const activeResult = (data.generatedResults ?? [])[
    data.activeResultIndex ?? 0
  ];
  const imageUrl = activeResult?.url ?? data.sourceImageUrl;
  if (!imageUrl) {
    toast.error(tx("entity.mainImageFirst"));
    return;
  }

  const statusKeyMap: Record<string, string> = {
    angles: "anglesStatus",
    materials: "materialsStatus",
    variations: "variationsStatus",
  };
  const itemsKeyMap: Record<string, string> = {
    angles: "angles",
    materials: "materials",
    variations: "variations",
  };
  const statusKey = statusKeyMap[assetType];
  const itemsKey = itemsKeyMap[assetType];

  const config = OBJECT_ASSET_VARIANTS[assetType];
  if (!config) return;

  updateNodeData(nodeId, { [statusKey]: "running" });

  const results: Array<{ name: string; url: string }> = [];

  try {
    for (let i = 0; i < config.variants.length; i++) {
      const variant = config.variants[i];
      const variantName = config.names[i];
      guardedToast.info(
        tx("nodeRun.generating", { assetType: assetTypeLabel(assetType), current: i + 1, total: config.variants.length, variant: variantName }),
      );

      const { jobId } = await generateObjectAsset({
        assetType,
        variant,
        name: data.objectName,
        description: data.description || undefined,
        category: data.category || undefined,
        style: data.style || undefined,
        sourceImageUrl: imageUrl,
        provider: data.provider,
        userId: ctx.userId,
      });

      const resultUrl = await pollJobToCompletion(jobId, ctx);
      results.push({ name: variantName, url: resultUrl });

      updateNodeData(nodeId, { [itemsKey]: [...results] });
    }

    updateNodeData(nodeId, { [statusKey]: "completed" });
    guardedToast.success(tx("nodeRun.generatedImages", { assetType: assetTypeLabel(assetType), count: results.length }));

    const latestNode = useWorkflowStore
      .getState()
      .nodes.find((n) => n.id === nodeId);
    const latestData = isNodeOf(latestNode, "object") ? latestNode.data : undefined;
    if (latestData?.objectDbId) {
      const supabaseObjSync = createClient();
      supabaseObjSync.auth
        .getUser()
        .then(
          ({
            data: { user: objSyncUser },
          }: {
            data: { user: { id: string } | null };
          }) => {
            saveObject({
              id: latestData.objectDbId,
              userId: objSyncUser?.id,
              nodeId,
              projectId: ctx.projectId || undefined,
              name: latestData.objectName,
              sourceImageUrl: latestData.sourceImageUrl || undefined,
              angles: latestData.angles ?? [],
              materials: latestData.materials ?? [],
              variations: latestData.variations ?? [],
            }).catch(() => {});
          },
        );
    }
  } catch (err) {
    if (err instanceof WorkflowStaleError) return;
    updateNodeData(nodeId, { [statusKey]: "failed" });
    // A variant refused for a credits shortfall opens the not-enough-credits
    // dialog. The summary still shows how many the batch generated — that is
    // not the refusal's notice — but the refusal's sentence is the dialog's,
    // so it is not repeated under the count.
    const creditsDialog = promptCreditsShortfall(err, ctx);
    const failureText = err instanceof Error ? err.message : tx("lib.unknownError");
    guardedToast.error(
      tx("nodeRun.failedToGenerateCompleted", { assetType: assetTypeLabel(assetType), count: results.length, total: config.variants.length }),
      creditsDialog
        ? undefined
        : {
            description: failureText,
            ...walletOfferToastOptions(err, failureText),
          },
    );
  }
}

export async function handleGenerateLocationAsset(
  nodeId: string,
  assetType: "timeOfDay" | "weather" | "angles",
  ctx: ExecutionContext,
): Promise<void> {
  const { updateNodeData } = useWorkflowStore.getState();
  const node = useWorkflowStore.getState().nodes.find((n) => n.id === nodeId);
  if (!isNodeOf(node, "location")) return;
  const data = node.data;
  if (!data.locationName) {
    toast.error(tx("nodeRun.setALocationNameFirst"));
    return;
  }
  const activeResult = (data.generatedResults ?? [])[
    data.activeResultIndex ?? 0
  ];
  const imageUrl = activeResult?.url ?? data.sourceImageUrl;
  if (!imageUrl) {
    toast.error(tx("entity.mainImageFirst"));
    return;
  }

  const statusKeyMap: Record<string, string> = {
    timeOfDay: "timeOfDayStatus",
    weather: "weatherStatus",
    angles: "anglesStatus",
  };
  const itemsKeyMap: Record<string, string> = {
    timeOfDay: "timeOfDay",
    weather: "weather",
    angles: "angles",
  };
  const statusKey = statusKeyMap[assetType];
  const itemsKey = itemsKeyMap[assetType];

  const config = LOCATION_ASSET_VARIANTS[assetType];
  if (!config) return;

  updateNodeData(nodeId, { [statusKey]: "running" });

  const results: Array<{ name: string; url: string }> = [];

  try {
    for (let i = 0; i < config.variants.length; i++) {
      const variant = config.variants[i];
      const variantName = config.names[i];
      guardedToast.info(
        tx("nodeRun.generating", { assetType: assetTypeLabel(assetType), current: i + 1, total: config.variants.length, variant: variantName }),
      );

      const { jobId } = await generateLocationAsset({
        assetType,
        variant,
        name: data.locationName,
        description: data.description || undefined,
        category: data.category || undefined,
        style: data.style || undefined,
        sourceImageUrl: imageUrl,
        provider: data.provider,
        userId: ctx.userId,
      });

      const resultUrl = await pollJobToCompletion(jobId, ctx);
      results.push({ name: variantName, url: resultUrl });

      updateNodeData(nodeId, { [itemsKey]: [...results] });
    }

    updateNodeData(nodeId, { [statusKey]: "completed" });
    guardedToast.success(tx("nodeRun.generatedImages", { assetType: assetTypeLabel(assetType), count: results.length }));

    const latestNode = useWorkflowStore
      .getState()
      .nodes.find((n) => n.id === nodeId);
    const latestData = isNodeOf(latestNode, "location") ? latestNode.data : undefined;
    if (latestData?.locationDbId) {
      const supabaseLocSync = createClient();
      supabaseLocSync.auth
        .getUser()
        .then(
          ({
            data: { user: locSyncUser },
          }: {
            data: { user: { id: string } | null };
          }) => {
            saveLocation({
              id: latestData.locationDbId,
              userId: locSyncUser?.id,
              nodeId,
              projectId: ctx.projectId || undefined,
              name: latestData.locationName,
              sourceImageUrl: latestData.sourceImageUrl || undefined,
              timeOfDay: latestData.timeOfDay ?? [],
              weather: latestData.weather ?? [],
              angles: latestData.angles ?? [],
            }).catch(() => {});
          },
        );
    }
  } catch (err) {
    if (err instanceof WorkflowStaleError) return;
    updateNodeData(nodeId, { [statusKey]: "failed" });
    // A variant refused for a credits shortfall opens the not-enough-credits
    // dialog. The summary still shows how many the batch generated — that is
    // not the refusal's notice — but the refusal's sentence is the dialog's,
    // so it is not repeated under the count.
    const creditsDialog = promptCreditsShortfall(err, ctx);
    const failureText = err instanceof Error ? err.message : tx("lib.unknownError");
    guardedToast.error(
      tx("nodeRun.failedToGenerateCompleted", { assetType: assetTypeLabel(assetType), count: results.length, total: config.variants.length }),
      creditsDialog
        ? undefined
        : {
            description: failureText,
            ...walletOfferToastOptions(err, failureText),
          },
    );
  }
}
