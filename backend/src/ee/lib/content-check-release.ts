import { randomBytes } from "node:crypto"
import { CopyObjectCommand } from "@aws-sdk/client-s3"
import { config } from "../../lib/config.js"
import type { HoldRecord } from "../../lib/content-check-hold.js"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { headR2Object, r2Url, s3, withObjectAcl } from "../../lib/storage.js"
import { storageDeletesSkipped } from "../../lib/storage-deletes-setting.js"
import { deleteKeysRecordingFailures } from "../../lib/storage-delete.js"
import { storageTransferOptions } from "../../lib/storage-timeouts.js"
import { supabase } from "../../lib/supabase.js"
import { viewableHeldKey } from "./content-check-held-admin.js"

interface Copy {
  heldKey: string
  bytes: number
  type: "video/mp4" | "image/png"
}
export function videoPlan(record: HoldRecord) {
  const job = record.jobId
  if (!job || record.severe || !record.heldUntil || !Number.isFinite(Date.parse(record.heldUntil)) ||
    record.sources.length !== record.keys.length || record.sources.length > 2) return null
  let video: Copy | undefined
  let thumbnail: Copy | undefined
  for (const [index, source] of record.sources.entries()) {
    const heldKey = viewableHeldKey(record, index)
    const bytes = source.bytes
    if (!heldKey || source.from !== "output" || !bytes || bytes < 1 || !Number.isSafeInteger(bytes) ||
      !heldKey.endsWith("/" + source.source.split("/").pop())) return null
    if (!video && source.source === `videos/${job}.mp4` && source.contentType === "video/mp4") {
      video = { heldKey, bytes, type: source.contentType }
    } else if (!thumbnail && source.source === `thumbnails/${job}.png` && source.contentType === "image/png") {
      thumbnail = { heldKey, bytes, type: source.contentType }
    } else return null
  }
  return video ? { video, thumbnail, job } : null
}

async function decide(record: HoldRecord, admin: string, delivery: Record<string, string> | null) {
  const { data, error } = await supabase.rpc("admin_release_held_video", {
    p_env: getRuntimeEnv(), p_check: record.checkId, p_job: record.jobId,
    p_admin: admin, p_keys: [...record.keys], p_delivery: delivery,
  })
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return "unavailable"
    // An ambiguous transport failure must never remove a published video's bytes.
    if (!/^[A-Z0-9]{5}$/.test(error.code)) throw new Error("Release status unknown")
    return "failed"
  }
  return data
}

export async function videoReleaseState(record: HoldRecord, admin: string) {
  if (!config.R2_PUBLIC_URL || storageDeletesSkipped() || !videoPlan(record)) return "unavailable"
  const state = await decide(record, admin, null)
  return state === "ready" || state === "released" ? state : "unavailable"
}

async function copy(file: Copy, key: string) {
  const bucket = config.R2_BUCKET_NAME
  await s3.send(new CopyObjectCommand(withObjectAcl({
    Bucket: bucket, Key: key, ContentType: file.type, MetadataDirective: "REPLACE",
    CopySource: `/${bucket}/${encodeURIComponent(file.heldKey).replace(/%2F/g, "/")}`,
  })), storageTransferOptions(file.bytes))
  const head = await headR2Object(key)
  if (!head.exists || head.sizeBytes !== file.bytes || head.contentType !== file.type) {
    throw new Error("Could not verify the restored file")
  }
}

/** Each attempt has fresh unguessable addresses. Only the winning transaction publishes them. */
export async function releaseVideo(record: HoldRecord, admin: string) {
  const plan = videoPlan(record)
  if (!plan) return "unavailable"
  const state = await videoReleaseState(record, admin)
  if (state !== "ready") return state
  const stem = plan.job + "-" + randomBytes(16).toString("hex")
  const key = "videos/" + stem + ".mp4"
  const thumbnailKey = "thumbnails/" + stem + ".png"
  const delivery: Record<string, string> = { key, url: r2Url(key) }
  const attempted = [key]
  let cleanup = true
  try {
    await copy(plan.video, key)
    if (plan.thumbnail) {
      attempted.push(thumbnailKey)
      await copy(plan.thumbnail, thumbnailKey)
      delivery.thumbnailKey = thumbnailKey
      delivery.thumbnailUrl = r2Url(thumbnailKey)
    }
    cleanup = false
    const result = await decide(record, admin, delivery)
    if (result === "published") return "released"
    cleanup = result === "unavailable" || result === "released" || result === "failed"
    if (result === "released" || result === "unavailable") return result
    throw new Error("Could not complete release")
  } finally {
    if (cleanup) await deleteKeysRecordingFailures(attempted, "job-policy")
  }
}
