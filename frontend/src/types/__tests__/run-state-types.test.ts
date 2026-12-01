// @vitest-environment node
import { describe, it, expectTypeOf } from "vitest"
import type { RunResultIdentity } from "@/lib/run-result-identity"
import type { VideoOverlayRunOutputFields } from "@/lib/video-overlay-run-output"
import type {
  DataMissingRunStatus,
  GeneratedResult,
  ManualEditData,
  RunWrittenExecutionStatus,
  SceneNodeData,
  SceneNodeDataRunStatusChecked,
  UgcCreatorData,
} from "../nodes"

/**
 * Compile-time only (expectTypeOf is type-level): the node data types' run
 * state follows what the run handlers write, and a take's type declares what
 * the typed lanes write on it.
 */

type FourStatuses = { [key: string]: unknown; label: string; executionStatus?: "idle" | "running" | "completed" | "failed" }
type EveryStatus = { [key: string]: unknown; label: string; executionStatus?: RunWrittenExecutionStatus }
type MoreStatuses = { [key: string]: unknown; label: string; executionStatus?: RunWrittenExecutionStatus | "awaiting-user" }
type NoStatus = { [key: string]: unknown; label: string }
type RequiredFourStatuses = { label: string; executionStatus: "idle" | "running" | "completed" | "failed" }

describe("executionStatus: every status the run handlers write", () => {
  it("lists a data type whose union leaves one out, by name", () => {
    expectTypeOf<DataMissingRunStatus<FourStatuses>>().toEqualTypeOf<FourStatuses>()
    expectTypeOf<DataMissingRunStatus<RequiredFourStatuses>>().toEqualTypeOf<RequiredFourStatuses>()
    expectTypeOf<DataMissingRunStatus<FourStatuses | EveryStatus | NoStatus>>().toEqualTypeOf<FourStatuses>()
  })

  it("lists none that accepts every one, declares more, or reads the field through its index signature", () => {
    expectTypeOf<DataMissingRunStatus<EveryStatus>>().toBeNever()
    expectTypeOf<DataMissingRunStatus<MoreStatuses>>().toBeNever()
    expectTypeOf<DataMissingRunStatus<NoStatus>>().toBeNever()
  })

  it("lists no node data type", () => {
    expectTypeOf<DataMissingRunStatus<SceneNodeData>>().toBeNever()
    expectTypeOf<SceneNodeDataRunStatusChecked>().toBeNever()
  })

  it("a node's data takes \"pending\", the status a run's start writes", () => {
    expectTypeOf<"pending">().toMatchTypeOf<NonNullable<UgcCreatorData["executionStatus"]>>()
    expectTypeOf<"awaiting-user">().toMatchTypeOf<NonNullable<ManualEditData["executionStatus"]>>()
  })
})

describe("GeneratedResult: what the typed lanes write on a take", () => {
  it("declares every field of a Video Overlay run's facts", () => {
    expectTypeOf<Exclude<keyof VideoOverlayRunOutputFields, keyof GeneratedResult>>().toBeNever()
    expectTypeOf<VideoOverlayRunOutputFields>().toMatchTypeOf<Partial<GeneratedResult>>()
  })

  it("declares every field of a take's identity (lib/run-result-identity.ts)", () => {
    expectTypeOf<Exclude<keyof RunResultIdentity, keyof GeneratedResult>>().toBeNever()
    expectTypeOf<RunResultIdentity>().toMatchTypeOf<Partial<GeneratedResult>>()
  })
})
