import { describe, it, expect } from "vitest"
import {
  LIP_SYNC_DURATION_BUCKETS,
  pickLipSyncBucket,
  lipSyncPricedLengths,
  pickLipSyncPricedLength,
  getLipSyncMaxAudioSeconds,
  isPerSecondLipSyncProvider,
  buildLipSyncCreditId,
  LIP_SYNC_CHARGED_AT_RUN_COST,
  isLipSyncChargedAtRunCost,
  infinitalkCreditId,
  infinitalkResolution,
} from "../lip-sync-pricing.js"

describe("pickLipSyncBucket", () => {
  it("rounds up to the next supported bucket", () => {
    expect(pickLipSyncBucket(1)).toBe(15)
    expect(pickLipSyncBucket(15)).toBe(15)
    expect(pickLipSyncBucket(15.001)).toBe(30)
    expect(pickLipSyncBucket(29)).toBe(30)
    expect(pickLipSyncBucket(30)).toBe(30)
    expect(pickLipSyncBucket(31)).toBe(60)
    expect(pickLipSyncBucket(60)).toBe(60)
    expect(pickLipSyncBucket(61)).toBe(120)
    expect(pickLipSyncBucket(120)).toBe(120)
    expect(pickLipSyncBucket(121)).toBe(300)
    expect(pickLipSyncBucket(300)).toBe(300)
  })

  it("clamps anything above 5min to the 300s bucket", () => {
    expect(pickLipSyncBucket(600)).toBe(300)
  })

  it("falls back to the smallest bucket for non-positive input", () => {
    expect(pickLipSyncBucket(0)).toBe(15)
    expect(pickLipSyncBucket(-5)).toBe(15)
    expect(pickLipSyncBucket(NaN)).toBe(15)
  })
})

describe("the lengths a model has a price row for", () => {
  /** The models priced for every second, and the longest audio each takes. */
  const BY_THE_SECOND: ReadonlyArray<readonly [string, number]> = [
    ["kling-avatar", 300], ["kling-avatar-pro", 300], ["volcengine-lipsync", 300], ["infinitalk", 15],
  ]

  it("is every whole second the model takes for Kling AI Avatar, Volcengine and InfiniTalk, the shared buckets for the others", () => {
    for (const [p, longest] of BY_THE_SECOND) {
      expect(lipSyncPricedLengths(p), p).toEqual(Array.from({ length: longest }, (_, i) => i + 1))
    }
    for (const p of ["omnihuman-1-5", "heygen-lipsync-precision", "lipsync-2-pro", "sync-lipsync-v3", "latentsync"]) {
      expect(lipSyncPricedLengths(p), p).toEqual([...LIP_SYNC_DURATION_BUCKETS])
    }
  })

  it("rounds a measured length up to the next one, held between the shortest and the longest", () => {
    for (const [p, longest] of BY_THE_SECOND) {
      expect(pickLipSyncPricedLength(p, 0.4), p).toBe(1)
      expect(pickLipSyncPricedLength(p, 12), p).toBe(12)
      expect(pickLipSyncPricedLength(p, 12.001), p).toBe(13)
      expect(pickLipSyncPricedLength(p, 999), p).toBe(longest)
      expect(pickLipSyncPricedLength(p, NaN), p).toBe(1)
    }
    for (const seconds of [1, 15, 15.001, 61, 300, 999, 0, NaN]) {
      expect(pickLipSyncPricedLength("lipsync-2-pro", seconds)).toBe(pickLipSyncBucket(seconds))
    }
  })
})

describe("getLipSyncMaxAudioSeconds", () => {
  it("reports 5min for Kling AI Avatar 2.0 (post-upgrade)", () => {
    expect(getLipSyncMaxAudioSeconds("kling-avatar")).toBe(300)
    expect(getLipSyncMaxAudioSeconds("kling-avatar-pro")).toBe(300)
  })

  it("keeps InfiniTalk at the 15s upstream cap", () => {
    expect(getLipSyncMaxAudioSeconds("infinitalk")).toBe(15)
  })

  it("reports 5min for the Replicate per-second dubbing models", () => {
    expect(getLipSyncMaxAudioSeconds("heygen-lipsync-precision")).toBe(300)
    expect(getLipSyncMaxAudioSeconds("lipsync-2-pro")).toBe(300)
  })

  it("reports 5min for the fal sync-lipsync-v3 model (NOT the 15s default)", () => {
    expect(getLipSyncMaxAudioSeconds("sync-lipsync-v3")).toBe(300)
  })

  it("reports 5min for the Volcengine dubbing model (NOT the 15s default)", () => {
    expect(getLipSyncMaxAudioSeconds("volcengine-lipsync")).toBe(300)
  })

  it("defaults unknown providers to 15s", () => {
    expect(getLipSyncMaxAudioSeconds("nope")).toBe(15)
  })
})

describe("isPerSecondLipSyncProvider", () => {
  it("flags the Kling Avatar models", () => {
    expect(isPerSecondLipSyncProvider("kling-avatar")).toBe(true)
    expect(isPerSecondLipSyncProvider("kling-avatar-pro")).toBe(true)
  })

  it("flags the Replicate per-second dubbing models", () => {
    expect(isPerSecondLipSyncProvider("heygen-lipsync-precision")).toBe(true)
    expect(isPerSecondLipSyncProvider("lipsync-2-pro")).toBe(true)
  })

  it("flags the fal sync-lipsync-v3 model", () => {
    expect(isPerSecondLipSyncProvider("sync-lipsync-v3")).toBe(true)
  })

  it("flags the Volcengine dubbing model", () => {
    expect(isPerSecondLipSyncProvider("volcengine-lipsync")).toBe(true)
  })

  it("flags InfiniTalk: each resolution is priced by its audio's length", () => {
    expect(isPerSecondLipSyncProvider("infinitalk")).toBe(true)
  })

  it("returns false for everything else", () => {
    expect(isPerSecondLipSyncProvider("seedance-2")).toBe(false)
    expect(isPerSecondLipSyncProvider("omnihuman-2-0")).toBe(false)
  })

  it("flags LatentSync: its work grows with its audio's length", () => {
    expect(isPerSecondLipSyncProvider("latentsync")).toBe(true)
    expect(getLipSyncMaxAudioSeconds("latentsync")).toBe(300)
  })
})

describe("models charged what the run used (the bucket row is their hold)", () => {
  it("is LatentSync, and no other", () => {
    expect([...LIP_SYNC_CHARGED_AT_RUN_COST]).toEqual(["latentsync"])
    expect(isLipSyncChargedAtRunCost("latentsync")).toBe(true)
    for (const p of ["kling-avatar", "lipsync-2-pro", "omnihuman-2-0", "infinitalk", undefined, 7]) {
      expect(isLipSyncChargedAtRunCost(p), String(p)).toBe(false)
    }
  })

  it("every member is a bucketed model: the hold is its bucket row", () => {
    for (const p of LIP_SYNC_CHARGED_AT_RUN_COST) expect(isPerSecondLipSyncProvider(p), p).toBe(true)
  })
})

describe("buildLipSyncCreditId", () => {
  it("names the audio's own whole second for Kling Avatar models, never a longer tier", () => {
    expect(buildLipSyncCreditId("kling-avatar", 10)).toBe("kling-avatar:10s")
    expect(buildLipSyncCreditId("kling-avatar", 44.2)).toBe("kling-avatar:45s")
    expect(buildLipSyncCreditId("kling-avatar-pro", 200)).toBe("kling-avatar-pro:200s")
  })

  it("falls back to the 5-min ceiling when duration is missing", () => {
    expect(buildLipSyncCreditId("kling-avatar", undefined)).toBe("kling-avatar:300s")
    expect(buildLipSyncCreditId("kling-avatar-pro", undefined)).toBe("kling-avatar-pro:300s")
  })

  it("clamps overly long durations to the 300s row", () => {
    expect(buildLipSyncCreditId("kling-avatar", 999)).toBe("kling-avatar:300s")
  })

  it("emits composite IDs for the Replicate per-second dubbing models", () => {
    expect(buildLipSyncCreditId("heygen-lipsync-precision", 12)).toBe("heygen-lipsync-precision:15s")
    expect(buildLipSyncCreditId("heygen-lipsync-precision", 45)).toBe("heygen-lipsync-precision:60s")
    expect(buildLipSyncCreditId("lipsync-2-pro", 200)).toBe("lipsync-2-pro:300s")
    expect(buildLipSyncCreditId("lipsync-2-pro", undefined)).toBe("lipsync-2-pro:300s")
  })

  it("emits composite IDs for the fal sync-lipsync-v3 model", () => {
    expect(buildLipSyncCreditId("sync-lipsync-v3", 12)).toBe("sync-lipsync-v3:15s")
    expect(buildLipSyncCreditId("sync-lipsync-v3", 200)).toBe("sync-lipsync-v3:300s")
    expect(buildLipSyncCreditId("sync-lipsync-v3", undefined)).toBe("sync-lipsync-v3:300s")
  })

  it("names the audio's own whole second for the Volcengine dubbing model, 5 minutes for longer audio or no length", () => {
    expect(buildLipSyncCreditId("volcengine-lipsync", 3)).toBe("volcengine-lipsync:3s")
    expect(buildLipSyncCreditId("volcengine-lipsync", 12)).toBe("volcengine-lipsync:12s")
    expect(buildLipSyncCreditId("volcengine-lipsync", 44.2)).toBe("volcengine-lipsync:45s")
    expect(buildLipSyncCreditId("volcengine-lipsync", 200)).toBe("volcengine-lipsync:200s")
    expect(buildLipSyncCreditId("volcengine-lipsync", 999)).toBe("volcengine-lipsync:300s")
    expect(buildLipSyncCreditId("volcengine-lipsync", undefined)).toBe("volcengine-lipsync:300s")
  })

  it("reads the resolution for InfiniTalk only", () => {
    expect(buildLipSyncCreditId("volcengine-lipsync", 12, "480p")).toBe("volcengine-lipsync:12s")
    expect(buildLipSyncCreditId("kling-avatar", 12, "720p")).toBe("kling-avatar:12s")
    expect(buildLipSyncCreditId("omnihuman-1-5", 12, "1080p")).toBe("omnihuman-1-5:15s")
  })

  it("returns the bare provider for non-per-second models", () => {
    expect(buildLipSyncCreditId("seedance-2", 10)).toBe("seedance-2")
  })

  it("emits composite IDs for LatentSync (its hold)", () => {
    expect(buildLipSyncCreditId("latentsync", 12)).toBe("latentsync:15s")
    expect(buildLipSyncCreditId("latentsync", 26.9)).toBe("latentsync:30s")
    expect(buildLipSyncCreditId("latentsync", 999)).toBe("latentsync:300s")
    expect(buildLipSyncCreditId("latentsync", undefined)).toBe("latentsync:300s")
  })
})

describe("infinitalk (by the second at its resolution)", () => {
  it("names the resolution it renders and the audio's own whole second", () => {
    expect(buildLipSyncCreditId("infinitalk", 3, "480p")).toBe("infinitalk:480p:3s")
    expect(buildLipSyncCreditId("infinitalk", 3, "720p")).toBe("infinitalk:720p:3s")
    expect(buildLipSyncCreditId("infinitalk", 9.2, "480p")).toBe("infinitalk:480p:10s")
    expect(buildLipSyncCreditId("infinitalk", 0.4, "720p")).toBe("infinitalk:720p:1s")
  })

  it("holds the 15 seconds it takes for longer audio, and for a length nobody knows", () => {
    for (const seconds of [15, 15.2, 60, undefined, 0, -3]) {
      expect(buildLipSyncCreditId("infinitalk", seconds, "480p"), String(seconds)).toBe("infinitalk:480p:15s")
      expect(buildLipSyncCreditId("infinitalk", seconds, undefined), String(seconds)).toBe("infinitalk:720p:15s")
    }
  })

  it("is sent and priced at 480p when asked, at 720p otherwise", () => {
    expect(infinitalkResolution("480p")).toBe("480p")
    expect(infinitalkCreditId("480p")).toBe("infinitalk:480p")
    // Left out, unreadable, or a resolution it does not render: its default, never the cheaper row.
    for (const resolution of ["720p", undefined, null, "", "1080p", "480P", 480]) {
      expect(infinitalkResolution(resolution), String(resolution)).toBe("720p")
      expect(infinitalkCreditId(resolution), String(resolution)).toBe("infinitalk:720p")
      expect(buildLipSyncCreditId("infinitalk", 6, resolution), String(resolution)).toBe("infinitalk:720p:6s")
    }
  })
})

describe("omnihuman-1-5 (per-second, 60s cap)", () => {
  it("is per-second and capped at 60s", () => {
    expect(isPerSecondLipSyncProvider("omnihuman-1-5")).toBe(true)
    expect(getLipSyncMaxAudioSeconds("omnihuman-1-5")).toBe(60)
  })
  it("buckets to 15/30/60 and clamps anything longer (and missing) to 60", () => {
    expect(buildLipSyncCreditId("omnihuman-1-5", 8)).toBe("omnihuman-1-5:15s")
    expect(buildLipSyncCreditId("omnihuman-1-5", 25)).toBe("omnihuman-1-5:30s")
    expect(buildLipSyncCreditId("omnihuman-1-5", 59)).toBe("omnihuman-1-5:60s")
    expect(buildLipSyncCreditId("omnihuman-1-5", 999)).toBe("omnihuman-1-5:60s")
    expect(buildLipSyncCreditId("omnihuman-1-5", undefined)).toBe("omnihuman-1-5:60s")
  })
})
