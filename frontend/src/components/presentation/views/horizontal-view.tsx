import { useMemo, type KeyboardEvent } from "react"
import { NodeSection } from "../node-section"
import { useT } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import type { EditableViewProps } from "./types"

/** The inputs column's share of the width, in percent: the divider stays between these. */
export const SPLIT_MIN = 25
export const SPLIT_MAX = 75

interface HorizontalViewProps extends EditableViewProps {
  splitRatio: number
  containerRef: React.RefObject<HTMLDivElement | null>
  handleDividerMouseDown: (e: React.MouseEvent) => void
  /** Sets the inputs column's share (the divider's keyboard path). */
  onSplitRatioChange: (ratio: number) => void
}

export function HorizontalView({
  orderedInputNodes,
  orderedOutputNodes,
  isEditing,
  sensors,
  handleInputDragEnd,
  handleOutputDragEnd,
  handleRemoveNode,
  handleRemoveItem,
  settings,
  updateCardMeta,
  setPickerSection,
  renderInputCard,
  renderOutputCard,
  getNodeColumns,
  inputItems,
  outputItems,
  renderInputItem,
  renderOutputItem,
  addGroup,
  splitRatio,
  containerRef,
  handleDividerMouseDown,
  onSplitRatioChange,
}: HorizontalViewProps) {
  const t = useT()
  const rtl = useAppDir() === "rtl"
  const leftColumnStyle = useMemo(() => ({
    width: `${splitRatio}%`,
    minWidth: '280px',
  }), [splitRatio])
  const rightColumnStyle = useMemo(() => ({
    width: `${100 - splitRatio}%`,
    minWidth: '280px',
  }), [splitRatio])

  // The divider's keys: an arrow moves it the way it points (the inputs column is on the
  // start side, so in right-to-left Left widens it), Up/Down and Page Up/Down by the same
  // and twice the step, Home/End to the ends.
  const handleDividerKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = 5
    const moves: Record<string, number> = {
      ArrowRight: rtl ? -step : step,
      ArrowLeft: rtl ? step : -step,
      ArrowUp: step,
      ArrowDown: -step,
      PageUp: step * 2,
      PageDown: -step * 2,
    }
    let next: number | null = null
    if (e.key === "Home") next = SPLIT_MIN
    else if (e.key === "End") next = SPLIT_MAX
    else if (e.key in moves) next = splitRatio + moves[e.key]!
    if (next === null) return
    e.preventDefault()
    onSplitRatioChange(Math.max(SPLIT_MIN, Math.min(SPLIT_MAX, next)))
  }

  return (
    <div className="flex-1 flex flex-col overflow-auto px-3 pt-3 md:px-6 md:pt-5 pb-20 md:pb-5">
      <div ref={containerRef} className="pres-horiz-container flex gap-0 flex-1 min-h-[400px] overflow-x-auto">
        {/* Inputs column — width overridden to 100% on mobile via CSS */}
        <div className="pres-horiz-column flex flex-col overflow-y-auto md:pe-3" style={leftColumnStyle}>
          <NodeSection
            label={t("preview.inputs")}
            nodes={orderedInputNodes}
            isEditing={isEditing}
            sensors={sensors}
            onDragEnd={handleInputDragEnd}
            onAdd={() => setPickerSection("inputs")}
            onRemove={handleRemoveNode}
            onRemoveItem={(sortId) => handleRemoveItem(sortId, "inputs")}
            settings={settings}
            updateCardMeta={updateCardMeta}
            renderCard={renderInputCard}
            getNodeColumns={getNodeColumns}
            items={inputItems}
            renderItem={renderInputItem}
            onAddGroup={addGroup ? () => addGroup("input") : undefined}
            showDisplayConfig={false}
          />
        </div>

        {/* Resizable divider — hidden on mobile via CSS. While editing it is a slider of the
            inputs column's width: dragged by the mouse, moved by the keys. */}
        {isEditing ? (
          <div
            role="slider"
            tabIndex={0}
            aria-label={t("present.inputsWidth")}
            aria-valuemin={SPLIT_MIN}
            aria-valuemax={SPLIT_MAX}
            aria-valuenow={splitRatio}
            aria-valuetext={`${splitRatio}%`}
            className="pres-horiz-divider relative shrink-0 flex items-center justify-center w-4 cursor-col-resize group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#ff0073]"
            onMouseDown={handleDividerMouseDown}
            onKeyDown={handleDividerKeyDown}
          >
            <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-[#ff0073]/30 group-hover:bg-[#ff0073]/60 transition-colors" />
            <div className="relative z-10 w-3 h-8 rounded-full bg-[#ff0073]/20 group-hover:bg-[#ff0073]/40 border border-[#ff0073]/30 flex items-center justify-center transition-colors">
              <div className="w-0.5 h-3 bg-[#ff0073]/60 rounded-full" />
            </div>
          </div>
        ) : (
          <div className="pres-horiz-divider relative shrink-0 flex items-center justify-center w-4" />
        )}

        {/* Mobile separator between In/Out — shown via CSS on <768px */}
        <div className="pres-horiz-separator py-3">
          <div className="border-t border-border" />
        </div>

        {/* Outputs column — width overridden to 100% on mobile via CSS */}
        <div className="pres-horiz-column flex flex-col overflow-y-auto md:ps-3" style={rightColumnStyle}>
          <NodeSection
            label={t("preview.outputs")}
            nodes={orderedOutputNodes}
            isEditing={isEditing}
            sensors={sensors}
            onDragEnd={handleOutputDragEnd}
            onAdd={() => setPickerSection("outputs")}
            onRemove={handleRemoveNode}
            onRemoveItem={(sortId) => handleRemoveItem(sortId, "outputs")}
            settings={settings}
            updateCardMeta={updateCardMeta}
            renderCard={renderOutputCard}
            getNodeColumns={getNodeColumns}
            items={outputItems}
            renderItem={renderOutputItem}
            onAddGroup={addGroup ? () => addGroup("output") : undefined}
          />
        </div>
      </div>
    </div>
  )
}
