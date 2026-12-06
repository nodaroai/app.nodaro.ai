/**
 * Stop a character's training that is still in flight, for its owner: Remove
 * trained model (`DELETE /v1/characters/:id/lora`) and Delete character.
 *
 * Its run was already sent to the provider, so its credits are charged, never
 * refunded (the stop rule, `lib/stop-rule.ts`, decided 2026-12-05). The hold is
 * committed BEFORE the provider's cancel: the cancel's webhook refunds what is
 * still reserved (it also serves a cancel the provider reports on its own), so
 * this order is what keeps a stop charged. The job then reads `cancelled`.
 */
import { CHARACTER_LORA_TRAINING_JOB_TYPE } from "@nodaro/shared/models"
import { supabase } from "./supabase.js"
import { commitReservedCreditsForJob } from "./credits-job-lifecycle.js"
import { cancelCharacterTraining } from "../providers/replicate/training.js"

export async function stopTrainingInFlight(userId: string, replicateTrainingId: string): Promise<void> {
  const { data: trainingJob } = await supabase
    // trash-read: a training job's own lifecycle.
    .from("jobs")
    .select("id")
    .eq("user_id", userId)
    .eq("job_type", CHARACTER_LORA_TRAINING_JOB_TYPE)
    .eq("provider_task_id", replicateTrainingId)
    .order("created_at", { ascending: false })
    .limit(1)
    .single()
  if (trainingJob) {
    await commitReservedCreditsForJob(trainingJob.id).catch((err) => {
      console.error(`[training-stop] commit failed job=${trainingJob.id}: ${(err as Error).message}`)
    })
  }
  await cancelCharacterTraining(replicateTrainingId)
  if (trainingJob) {
    await supabase
      .from("jobs")
      .update({ status: "cancelled" })
      .eq("id", trainingJob.id)
      .eq("user_id", userId)
      .then(() => {}, () => {})
  }
}
