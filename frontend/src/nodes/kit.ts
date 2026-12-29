// frontend/src/nodes/kit.ts — the node-unit kit of the editor (§5.8 B, decided
// 2026-10-16; tools/units/README.md). TYPE-ONLY: every import below is
// `import type` and this module declares no value, so a unit that imports it
// adds no run-time edge — it can never join the editor's import cycle
// (execute-node.ts, use-workflow-store.ts), which C1 and G5 forbid.
//
// What a unit file exports, by file:
//   definition.generated.ts → `definition: UnitDefinition` (generated from unit.json)
//   node.tsx                → `NodeComponent: UnitNodeComponent` (its store access: `UnitNodeKit`)
//   config.tsx              → `ConfigPanel: UnitConfigPanel`       (exec-kit.ts)
//   option.tsx              → `option: UnitOption`
//   exec.ts                 → `executor: UnitExecutor`             (exec-kit.ts)
//   labels.generated.ts     → `labels: UnitLabels` (generated from strings.json)
//   price-id.ts             → `creditId: UnitCreditId` (a unit priced by its settings)
// The aggregates (frontend/src/nodes/_generated/) are typed with these, so a
// unit whose export does not fit fails typecheck at its aggregate line.
//
// This file holds what the DEFINITION side needs and imports only light
// modules: types/nodes.ts reaches it through the definitions aggregate, and
// static import walks that count type imports too (the /embed/scene3d
// isolation guard) must not be led from there into the engine. The run-time
// kit of exec.ts / config.tsx is ./exec-kit.ts.
import type { ComponentType } from "react"
import type { NodeProps } from "@xyflow/react"
import type { HandleColorType } from "@/lib/handle-colors"
import type { NodeCategory } from "@/types/nodes"

/** What a handle carries — the keys of HANDLE_COLORS (tools/units/vocabulary.mjs HANDLE_KINDS). */
export type UnitHandleKind = HandleColorType

export interface UnitInputHandle {
  readonly id: string
  readonly label: string
  /** The kinds of source this input takes. */
  readonly accepts: ReadonlyArray<UnitHandleKind>
  /** The node-data field a wired value lands in. */
  readonly field?: string
  /** The input takes every wire, in order, each its own source (a video/audio input with no field). */
  readonly many?: true
}

export interface UnitOutputHandle {
  readonly id: string
  readonly label: string
  readonly kind: UnitHandleKind
  /** The node-data field that holds this output (declarative output extraction). */
  readonly from?: string
  /** Its medium is decided at run time (contract.producer "dynamic"): the pip gets no HANDLE_OUTPUT_TYPES row. */
  readonly runtimeTyped?: true
  /**
   * It carries one run's list of files (an image/video/audio output): its `from`
   * field holds the list, an Each wire runs the next node once per item (the
   * default) and a plain wire reads the first.
   */
  readonly list?: true
  /**
   * A JSON (look) output only: the list output of this unit whose items its
   * entries line up with, one for one. After a run once per upstream item both
   * hand on every row's, each entry with its row (@nodaro/render-rules
   * unitBatchSideOutputs).
   */
  readonly alignedWith?: string
}

/** `contract.producer` (tools/units/vocabulary.mjs PRODUCER_KINDS). */
export type UnitProducerKind = "audio" | "video" | "image" | "dynamic" | "model3d"

export type UnitExecutionKind = "source" | "inline" | "sync" | "worker" | "use-case"

export interface UnitRequiredMedia {
  readonly anyOf: ReadonlyArray<string>
  readonly kind: UnitHandleKind
  readonly noun: string
}

/**
 * One setting a published app may expose (unit.json `appFields`, tools/units/README.md
 * "A unit's app fields"): the node-data `field` it writes, its card (`kind`: a select
 * of fixed string values, or a whole number from `min` to `max` in steps of `step`),
 * and its label — a key of the unit's own strings.json, as is a select option's.
 */
export type UnitAppField =
  | {
      readonly field: string
      readonly kind: "select"
      readonly labelKey: string
      readonly options: ReadonlyArray<{ readonly value: string; readonly labelKey?: string }>
    }
  | {
      readonly field: string
      readonly kind: "integer"
      readonly labelKey: string
      readonly min: number
      readonly max: number
      readonly step: number
    }

/**
 * The keys a data type DECLARES: its named properties, without an index signature's `string` / `number` /
 * `symbol`. Every unit's `<Pascal>Data` carries `[key: string]: unknown`, under which `keyof` admits any
 * name — so a fit judged on `keyof` would pass a field the type never declares.
 */
type DeclaredKeys<T> = keyof { [K in keyof T as string extends K ? never : number extends K ? never : symbol extends K ? never : K]: T[K] }

/** `F` when its field is a declared key of `Data` whose type takes its values (a select's every value, an integer field's number), else never. */
type AppFieldFitting<Data, F> =
  F extends { readonly field: infer K; readonly kind: "select"; readonly options: ReadonlyArray<{ readonly value: infer V }> }
    ? K extends DeclaredKeys<Data> ? ([V] extends [NonNullable<Data[K & keyof Data]>] ? F : never) : never
    : F extends { readonly field: infer K; readonly kind: "integer" }
      ? K extends DeclaredKeys<Data> ? ([number] extends [NonNullable<Data[K & keyof Data]>] ? F : never) : never
      : never

/**
 * A unit's app fields held to its data type (the definitions aggregate writes
 * one per unit that declares `appFields`): each field a key of `Data` whose type
 * takes every value the field lists. A field that does not fit fails the
 * constraint, so typecheck fails at that unit's aggregate line.
 */
export type UnitAppFieldsFit<Data, Fields extends { readonly [I in keyof Fields]: AppFieldFitting<Data, Fields[I]> }> = Fields

/** frontend/src/nodes/<type>/definition.generated.ts — the editor's projection of unit.json. */
export interface UnitDefinition {
  readonly type: string
  readonly label: string
  readonly category: NodeCategory
  readonly inputs: ReadonlyArray<string>
  readonly outputs: ReadonlyArray<string>
  readonly defaultData: Readonly<Record<string, unknown>>
  /** Where the unit sits in NODE_DEFINITIONS order: right after this type (null = first). */
  readonly position: { readonly after: string | null }
  /** The add-node picker entry, or null when the node is not offered there. */
  readonly picker: {
    readonly family: string
    /** The type it follows in its family and in NODE_OPTIONS (null = first). */
    readonly after: string | null
    readonly pickerCategory?: string
    readonly keywords?: ReadonlyArray<string>
    /** Other picker tabs it is also shown on (TAB_SUPERSET), besides its family's own. */
    readonly alsoOnTabs?: ReadonlyArray<string>
  } | null
  readonly handles: { readonly inputs: ReadonlyArray<UnitInputHandle>; readonly outputs: ReadonlyArray<UnitOutputHandle> }
  readonly execution: {
    readonly kind: UnitExecutionKind
    readonly queue?: string
    readonly requires?: UnitRequiredMedia
    /** execution.kind "use-case": its graph builder's key in USE_CASE_SPECS (@nodaro/render-rules). */
    readonly builder?: string
  }
  /** Memberships central seams read (tools/units/capabilities.mjs). */
  readonly capabilities: ReadonlyArray<string>
  /** The settings a published app may expose (unit.json `appFields`), when declared — presentation/exposable-fields.ts reads them. */
  readonly appFields?: ReadonlyArray<UnitAppField>
  /** The medium of its output, `contract.producer` of unit.json (null: it outputs no media). Validated against its output handles by gen:units. */
  readonly producer: UnitProducerKind | null
  readonly docs: { readonly page?: string; readonly awaiting?: string; readonly useCase?: string }
  /** The editor's price mirror before the server answers: every `staticCosts` row of price.ee.ts, projected by gen:units — never hand-written. */
  readonly priceRows: Readonly<Record<string, number>>
  /** The unit's job declares a budget (its backend budget.ts), projected by gen:units: a reload re-attaches its poll for the long horizon (single-node-restore.ts). */
  readonly longRunning?: true
}

/**
 * price-id.ts — the credit id a run of the unit reserves, named from the node's
 * data by the same rule as its backend price.ee.ts `creditId` (a unit priced by
 * its settings: the editor's Run button, config panel and run estimate quote
 * that row). Composed by lib/unit-price-ids.ts. `wiredInputs`, when the caller
 * has the canvas's edges: the ids of the node's inputs that carry a wire, for a
 * unit priced by the inputs it is sent (Long Image's pictures). Without it the
 * rule prices from the data alone, as the server's estimate does.
 */
export type UnitCreditId = (data: Readonly<Record<string, unknown>>, wiredInputs?: ReadonlySet<string>) => string

/** node.tsx — the canvas component. */
export type UnitNodeComponent = ComponentType<NodeProps>

/**
 * The editor services a node.tsx reaches, bound to its node — given by
 * `useUnitNodeKit(id)` (components/nodes/use-unit-node-kit.ts), which reads the
 * workflow store so the unit never imports it (G5: the store sits in the
 * editor's import cycle).
 */
export interface UnitNodeKit {
  /** The node's config panel is the one open. */
  readonly isSettingsOpen: boolean
  readonly videoAutoplay: boolean
  updateNodeData(patch: Record<string, unknown>): void
  /** Run this node alone (the Run button). */
  run(): void
  /** Open its config panel, or close it when it is the one open. */
  toggleSettings(): void
  /**
   * Open a video result in the FreeCut editor. Call it only from the `onEdit`
   * of `VideoResultOverlay` or `EditVideoButton`, which offer the action where
   * the install has an editor (`edit-video-action-funnel.test.ts`).
   */
  openFreeCut(videoUrl: string, freecutProjectUrl?: string): void
}

/** option.tsx — what the picker entry needs beyond unit.json: its icon. */
export interface UnitOption {
  readonly icon: ComponentType<{ readonly className?: string }>
}

/** The label locales of strings.json (tools/units/vocabulary.mjs LABEL_LOCALES); "pt-br" is LocaleId "pt-BR". */
export type UnitLabelLocale = "de" | "es" | "he" | "ja" | "ko" | "pt-br"

/** labels.generated.ts — node-label translations: English label → locale → text. */
export type UnitLabels = Readonly<Record<string, Readonly<Partial<Record<UnitLabelLocale, string>>>>>
