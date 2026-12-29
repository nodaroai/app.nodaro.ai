// The ONE delivery of a finished Texture a Mesh run (tools/units/README.md, "A
// worker unit's recovery"): the provider's package and the run's settings to
// finalizeJobWithMedia as a 3D model job — the same result kind, the same
// store and the same limits as a model made from photos. The completion brings
// the package into storage itself, inside its claim (lib/model3d-store.ts):
// the model file of a single-file format, or the whole package of a format
// that is several files, under `models/<job id>`, filed in the Library. The
// provider's link is temporary, so nothing here keeps it. The worker
// (worker.ts) calls this after its provider call; the reconcile (`recover`,
// below — the cron and the worker's stall re-pick, lib/reconcile/kie.ts) calls
// it with the same inputs, read back from the job's saved task and
// `input_data`, so a recovered job is delivered and charged exactly as the
// worker would have delivered it.
//
// The hold is committed as it stands (the row of the run's texture size). A
// model that cannot be stored — the download fails, the package is over the
// size cap or is not the layout the format documents — fails the run as a
// plain error, and the run is refunded: nothing was delivered.
import { meshTextureRunSettings } from "@nodaro/render-rules"
import { finalizeJobWithMedia, type FinalizeClaimant, type FinalizeOutcome } from "../../lib/job-finalize.js"
import { kieRecoveredCostUsd } from "../../providers/kie/billed-cost.js"
import { SEED3D_TEXTURE_MODEL_KEY } from "../../providers/kie/models.js"
import { seed3dImageResultOf, type Seed3dImageResult } from "../../providers/kie/seed3d-image.js"
import { seed3dTextureCostUsd } from "../../providers/kie/seed3d-texture.js"
import type { UnitRecover } from "../kit.js"

/** What the one delivery is handed — the same on the worker's path and the reconcile's. */
export interface TextureAMeshDelivery {
  readonly jobId: string
  /** The finished task's result (`seed3dImageResultOf`: the package link). */
  readonly result: Seed3dImageResult
  /** The run's settings as its job carries them (its queue payload, or `jobs.input_data`), unread. */
  readonly settings: Readonly<Record<string, unknown>>
  /** Who finalizes: the worker (its run, or its stall re-pick), or the reconcile cron. */
  readonly claimant: FinalizeClaimant
}

/** Finalize a finished run: its package stored as the format it asked for. */
export async function deliverTextureAMesh(d: TextureAMeshDelivery): Promise<FinalizeOutcome> {
  const run = meshTextureRunSettings(d.settings)
  return finalizeJobWithMedia({
    jobId: d.jobId,
    jobType: "model-3d",
    claimant: d.claimant,
    model: { format: run.fileFormat },
    result: {
      url: d.result.packageUrl,
      // Recorded only (jobs.provider_cost): the task's own bill, else the listed figure of the run's texture size.
      cost: kieRecoveredCostUsd(d.result.kieCredits) ?? seed3dTextureCostUsd(run.textureResolution),
      providerUsed: SEED3D_TEXTURE_MODEL_KEY,
      kieTaskId: d.result.taskId,
      ...(d.result.providerMs !== undefined ? { providerMs: d.result.providerMs } : {}),
    },
  })
}

/**
 * The reconcile's recovery (backend/src/nodes/kit.ts `UnitRecover`): the saved
 * task's package link, read back exactly as the worker's run reads it, and the
 * settings off the job's `input_data`, through the one delivery. A result with
 * no package throws (the parser's error), and so does a package that cannot be
 * stored: the reconcile fails the job and refunds it.
 */
export const recover: UnitRecover = async (task) =>
  deliverTextureAMesh({
    jobId: task.jobId,
    result: seed3dImageResultOf({ taskId: task.taskId, resultJson: task.result, kieCredits: task.providerCredits, providerMs: task.providerMs }),
    settings: task.input,
    claimant: task.claimant,
  })
