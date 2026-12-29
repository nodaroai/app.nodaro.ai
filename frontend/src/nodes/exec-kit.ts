// frontend/src/nodes/exec-kit.ts — the run-time half of the node-unit kit
// (§5.8 B, decided 2026-10-16; ./kit.ts holds the definition half). TYPE-ONLY:
// every import is `import type` and nothing here is a value, so a unit that
// imports it adds no run-time edge into the editor's import cycle.
//   config.tsx → `ConfigPanel: UnitConfigPanel`
//   exec.ts    → `executor: UnitExecutor`
import type { ComponentType } from "react"
import type { MessageKey } from "@/lib/i18n"
import type { WorkflowNode } from "@/types/nodes"
import type { ConfigProps } from "@/components/editor/config-panels/types"
import type { FrontendResolvedInputs } from "@/components/editor/workflow-editor/node-input-resolver"
import type { OutputKeySpec } from "@/components/editor/workflow-editor/poll-job"

/**
 * What config.tsx is handed beside its ConfigProps: the editor services it may
 * not import (G5: labels.ts composes every unit's labels, so a unit never
 * imports it). config-panel.tsx builds it.
 */
export interface UnitConfigKit {
  /** A node label in the interface language ("Extract Audio" → its translation). */
  localizeNodeLabel(label: string): string
}

/**
 * config.tsx — the config panel body; `nodeId` is the node the panel shows.
 * `Data` is the unit's own data type (types.ts): the configs aggregate types each
 * unit's panel with its node's data (UnitNodeDataByType), so a panel written for
 * another shape fails typecheck at its aggregate line.
 */
export type UnitConfigPanel<Data> = ComponentType<ConfigProps<Data> & { readonly kit: UnitConfigKit; readonly nodeId: string }>

/**
 * The engine services exec.ts reaches. execute-node.ts builds one per run
 * (workflow-editor/unit-exec-kit.ts), so a unit never imports an engine module.
 */
export interface UnitExecKit {
  /** The node's resolved inputs (wired values, field mappings applied). */
  readonly inputs: FrontendResolvedInputs
  /** A list fan-out's per-iteration media URL, which wins over a wired one. */
  readonly overrideMediaUrl: string | undefined
  readonly userId: string | undefined
  /**
   * Start a server job (`start` calls the unit's api.ts) and poll it into the
   * store key `resultField` (generatedVideoUrl, generatedAudioUrl, …); resolves with the result.
   * A unit whose media take carries side outputs (a list output, JSON beside
   * it) also gets them emptied at the start and landed beside the take — on
   * the node and on the take — as every server-run lane lands them.
   */
  runProcessingNode(start: () => Promise<{ jobId: string }>, resultField: OutputKeySpec, label: string): Promise<string>
  /**
   * Start a server job whose result is JSON (the unit's look outputs) and poll
   * it to completion: each output's value lands on its `from` field, as every
   * server-run lane lands it (unitJobLanding); resolves with the first output
   * as a wire carries it ("" when the job wrote none of it).
   */
  runJsonNode(start: () => Promise<{ jobId: string }>, label: string): Promise<string>
  /**
   * Start a server job whose result is a 3D model file (the unit's one
   * `model3d` output) and poll it to completion: the model fields land on
   * `generatedModel` and the model file on the output's `from` field, as every
   * server-run lane lands them (unitModelRunPatch); resolves with the download.
   */
  runModelNode(start: () => Promise<{ jobId: string }>, label: string): Promise<string>
  /** `Node "<label>": <message>` in the interface language, for a toast or an error. */
  nodeRunError(key: MessageKey, vars?: Record<string, string | number>): string
  setUserPromptTemplate(template: string | undefined): void
  /** The node's current data in the store. */
  nodeData(): Readonly<Record<string, unknown>> | undefined
  updateNodeData(patch: Record<string, unknown>): void
  /**
   * The id of the run over a list this run is one item of: this node's own, or
   * that of a nested-workflow step it is inside of. Undefined for a single run.
   */
  listRunId(): string | undefined
}

/** exec.ts — the editor's DAG executor for the unit. */
export interface UnitExecutor {
  execute(node: WorkflowNode, kit: UnitExecKit): Promise<string>
}
