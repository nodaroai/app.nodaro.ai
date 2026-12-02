/**
 * The look of an action on a result, drawn as a button with a label.
 *
 * Save to Library, under the settings panel's Latest results, is the
 * reference: an action a node type adds beside it (a Voice Design node's Save
 * voice, on the node and in the panel) wears the same shape and the same
 * accent, so it reads as a button of the same kind. Declared once: a restyle
 * moves every such action together.
 */

/** The button's shape, at the size of a result's actions. */
export const RESULT_ACTION_SHAPE = "px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors"

/** Ready to be pressed: the accent, soft, with a ground of its own. */
export const RESULT_ACTION_IDLE = "bg-[#ff0073]/10 text-primary-ink hover:bg-[#ff0073]/20"
