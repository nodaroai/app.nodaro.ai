import { useLayoutEffect, useRef } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"
import type { PanelLang, PanelSentencePart } from "@/ee/lib/admin-panels-types"
import { PanelBlocks, type PanelBlockContext } from "./panel-blocks"
import { PanelHeadingShift } from "./panel-heading"
import { SentenceBlock } from "./panel-line"
import type { DrawnDialog } from "./panel-values"
import { FOCUS_RING } from "./panel-style"

/** The window's head and foot: white, a line and a soft shadow towards its body. */
const BAR = "relative z-[1] flex-none bg-white dark:bg-zinc-900 border-[#C9CED6] dark:border-zinc-700"

/**
 * A view's window over the page (`dialog`): its title and close button at its
 * head, its blocks scrolling under them, and its footer line in sight at its
 * foot. Radix's dialog does the modal work: the focus goes into the window
 * (onto the window itself, so its name is read first) and stays in it; the
 * page behind it is hidden from a screen reader and does not scroll; as it
 * closes, the focus goes back to what had it as it opened (the row's button
 * that opened it), while that is still on the page, else to the page's heading.
 * Another window in its place (another title) starts at its top.
 *
 * It is open while the view gives it, and only then: its close button, Escape
 * and a press on the dimmed page send its close action (none while a request
 * is in flight, as every button waits), and the answer decides. An answer that
 * keeps the window keeps its element, so its scroll and the focus in it stay.
 */
export function PanelDialog({
  dialog,
  ctx,
  lang,
  returnFocusTo = [],
}: {
  readonly dialog: DrawnDialog
  readonly ctx: PanelBlockContext
  readonly lang: PanelLang
  /** Ids of the page's elements the focus goes to, the first on the page, when what opened the window is gone. */
  readonly returnFocusTo?: readonly string[]
}) {
  const backdrop = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const opener = useRef<Element | null>(null)
  const shownTitle = useRef(dialog.title)
  // Another window in its place (another title) starts at its top; the same window updated keeps its place.
  useLayoutEffect(() => {
    if (shownTitle.current === dialog.title) return
    shownTitle.current = dialog.title
    if (body.current) body.current.scrollTop = 0
  }, [dialog.title])
  const close = () => {
    if (!ctx.busy) ctx.onAction(dialog.close.action)
  }
  // Its parts are read as a sentence's are: one the host cannot draw shows nothing.
  const footer = { kind: "sentence", parts: dialog.footer as ReadonlyArray<PanelSentencePart> } as const
  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          ref={backdrop}
          data-dialog-backdrop=""
          className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(21,23,28,0.6)] p-2 sm:p-6"
        >
          <DialogPrimitive.Content
            dir={ctx.dir}
            lang={lang}
            aria-modal="true"
            // Its title names it; it has no separate description.
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => {
              // What had the focus as it opened (the row's button): where the focus goes back to.
              opener.current = document.activeElement
              event.preventDefault()
              ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
            }}
            onCloseAutoFocus={(event) => {
              // Back to what opened it, while it is on the page (Radix itself would go back only to a trigger of its own);
              // else to the page's heading or content, never lost on the body.
              event.preventDefault()
              const back = opener.current
              const target =
                back instanceof HTMLElement && back.isConnected
                  ? back
                  : returnFocusTo.map((id) => document.getElementById(id)).find((element): element is HTMLElement => element !== null)
              target?.focus({ preventScroll: true })
            }}
            onPointerDownOutside={(event) => {
              // Only a press on the dimmed page closes it (never one on a toast, say).
              if (event.target !== backdrop.current) event.preventDefault()
            }}
            className="relative flex max-h-[min(100%,780px)] w-full max-w-[1040px] flex-col overflow-hidden rounded-[14px] bg-white text-[#16181D] shadow-[0_24px_64px_rgba(15,17,21,0.4)] outline-none dark:bg-zinc-900 dark:text-zinc-100"
          >
            <div className={cn(BAR, "flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 shadow-[0_4px_10px_rgba(15,17,21,0.14)] sm:px-6")}>
              <DialogPrimitive.Title className="m-0 text-2xl font-bold">{dialog.title}</DialogPrimitive.Title>
              <button
                type="button"
                aria-disabled={ctx.busy || undefined}
                onClick={close}
                className={cn(
                  "inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#C9CED6] bg-white px-3.5 py-1.5 text-sm text-[#16181D] aria-disabled:cursor-wait aria-disabled:opacity-70 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100",
                  FOCUS_RING,
                )}
              >
                <X aria-hidden="true" className="size-4" strokeWidth={2.2} />
                {dialog.close.label}
              </button>
            </div>
            <div
              ref={body}
              data-dialog-body=""
              aria-busy={ctx.busy || undefined}
              className="min-h-0 flex-1 overflow-y-scroll overscroll-contain bg-[#F4F5F7] [scrollbar-color:#5B6472_#DDE1E7] dark:bg-zinc-950 dark:[scrollbar-color:#71717a_#27272a]"
            >
              <div className="flex flex-col gap-5 px-4 py-5 sm:px-6">
                <PanelHeadingShift.Provider value={1}>
                  <PanelBlocks blocks={dialog.blocks} ctx={ctx} />
                </PanelHeadingShift.Provider>
              </div>
            </div>
            {dialog.footer.length > 0 && (
              <div data-dialog-footer="" className={cn(BAR, "border-t px-4 py-3.5 shadow-[0_-4px_10px_rgba(15,17,21,0.14)] sm:px-6")}>
                <SentenceBlock block={footer} ctx={ctx} />
              </div>
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
