import { useId, useMemo, type ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { panelTitleOf } from "@/ee/lib/admin-panels-api"
import type { AdminPanelEntry, PanelLang } from "@/ee/lib/admin-panels-types"
import { PanelBlocks, type PanelAnchors, type PanelBlockContext } from "./panel-blocks"
import { PanelDialog } from "./panel-dialog"
import { dialogOf, jumpTargetsOf, tabsOf } from "./panel-values"
import { FOCUS_RING, MUTED_TEXT, PANEL_CHROME } from "./panel-style"
import { usePanelSession } from "./use-panel-session"

const LANGUAGES: ReadonlyArray<{ readonly lang: PanelLang; readonly label: string; readonly dir: "rtl" | "ltr" }> = [
  { lang: "he", label: "עברית", dir: "rtl" },
  { lang: "en", label: "English", dir: "ltr" },
]

function LanguageSwitch({ lang, onChange }: { readonly lang: PanelLang; readonly onChange: (lang: PanelLang) => void }) {
  return (
    <div role="group" aria-label={PANEL_CHROME[lang].language} className="flex overflow-hidden rounded-full border border-[#C9CED6] dark:border-zinc-700">
      {LANGUAGES.map((option) => (
        <button
          key={option.lang}
          type="button"
          lang={option.lang}
          dir={option.dir}
          aria-pressed={option.lang === lang}
          onClick={() => onChange(option.lang)}
          className={cn(
            "min-h-11 px-4 text-sm",
            FOCUS_RING,
            option.lang === lang ? "bg-[#1F4FB8] text-white dark:bg-blue-600" : "bg-white text-[#16181D] dark:bg-zinc-900 dark:text-zinc-100",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** Where a view's `jumps` links go: an element id per jumped-to block, unique on the page (`prefix`). */
function anchorsOf(blocks: unknown, prefix: string): PanelAnchors {
  const targets = [...jumpTargetsOf(blocks)]
  const byTarget = new Map(targets.map(([to], i) => [to, `${prefix}-jump-${i}`] as const))
  const byBlock = new Map(targets.map(([to, block]) => [block, byTarget.get(to)!] as const))
  return { ofBlock: (block) => byBlock.get(block), ofTarget: (to) => byTarget.get(to) }
}

/**
 * The page around a panel: full width, the language switch beside the title
 * (none on an inner screen that hides it, which it does only where it draws
 * its link back), a small link back above the title where the view gives one,
 * `dir` from the view (else the language).
 */
export function PanelFrame(props: {
  readonly lang: PanelLang
  readonly dir: "rtl" | "ltr"
  /** The page's heading; none while the panel is not known yet. */
  readonly title?: string
  /** The heading's id: where the focus goes when a window closes and what opened it is gone. */
  readonly titleId?: string
  readonly subtitle?: string
  readonly busy?: boolean
  /** A link back above the title ("Back to all items"): pressed, it sends its action. */
  readonly back?: { readonly label: string; readonly onPress: () => void }
  readonly hideLanguage?: boolean
  readonly onLanguage: (lang: PanelLang) => void
  readonly children?: ReactNode
}) {
  const chrome = PANEL_CHROME[props.lang]
  return (
    <div
      dir={props.dir}
      lang={props.lang}
      className="flex min-h-full w-full flex-col gap-5 bg-[#F4F5F7] px-4 py-6 text-[#16181D] md:px-10 md:py-8 dark:bg-zinc-950 dark:text-zinc-100"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          {props.back && (
            <button
              type="button"
              // While a request is in flight it waits, as every other button does (a press then is no press).
              aria-disabled={props.busy || undefined}
              onClick={() => {
                if (!props.busy) props.back?.onPress()
              }}
              className={cn(
                "min-h-11 self-start text-sm text-[#1F4FB8] underline underline-offset-4 hover:text-[#163C8C] aria-disabled:cursor-wait aria-disabled:opacity-70 dark:text-blue-300",
                FOCUS_RING,
              )}
            >
              {props.back.label}
            </button>
          )}
          {props.title && (
            <h1 id={props.titleId} tabIndex={props.titleId ? -1 : undefined} className="text-[28px] font-bold leading-tight outline-none">
              {props.title}
            </h1>
          )}
          {props.subtitle && <p className={cn("text-base", MUTED_TEXT)}>{props.subtitle}</p>}
        </div>
        <div className="flex items-center gap-3">
          {/* aria-live named outright: a screen reader still hears it while a window hides the page (Radix keeps live regions in reach). */}
          <span role="status" aria-live="polite" className={cn("flex items-center", MUTED_TEXT)}>
            {props.busy && (
              <>
                <Loader2 aria-hidden="true" className="size-5 animate-spin" />
                <span className="sr-only">{chrome.updating}</span>
              </>
            )}
          </span>
          {!props.hideLanguage && <LanguageSwitch lang={props.lang} onChange={props.onLanguage} />}
        </div>
      </header>
      {props.children}
    </div>
  )
}

/** One plugin admin panel: what its route answers, drawn as it says, every interaction sent back to it. It opens on `firstView` where the page's address names one. */
export function PanelPage({
  panel,
  lang,
  firstView,
  onLanguage,
}: {
  readonly panel: AdminPanelEntry
  readonly lang: PanelLang
  readonly firstView?: string
  readonly onLanguage: (lang: PanelLang) => void
}) {
  const { view, values, busy, failed, session } = usePanelSession(panel.route, lang, firstView)
  const chrome = PANEL_CHROME[lang]
  const tabsId = useId()
  const anchorPrefix = useId()
  const dialogAnchorPrefix = useId()
  const titleId = useId()
  const contentId = useId()
  const anchors = useMemo(() => anchorsOf(view?.blocks, anchorPrefix), [view, anchorPrefix])
  const dialog = useMemo(() => (view ? dialogOf(view) : null), [view])
  // A window's links go to its own blocks: the page behind it is out of reach while it is open.
  const dialogAnchors = useMemo(() => anchorsOf(dialog?.blocks, dialogAnchorPrefix), [dialog, dialogAnchorPrefix])
  const dir = view ? (view.dir === "rtl" ? "rtl" : "ltr") : lang === "he" ? "rtl" : "ltr"

  if (!view) {
    return (
      <PanelFrame lang={lang} dir={dir} title={panelTitleOf(panel, lang)} busy={busy} onLanguage={onLanguage}>
        {failed ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-[#B42318] bg-[#FDECEC] px-5 py-4 dark:border-red-500 dark:bg-red-950/40">
            <span className="text-[15px]">
              {chrome.loadFailed} {failed}
            </span>
            <button
              type="button"
              onClick={() => session.retry()}
              className={cn("min-h-11 rounded-[10px] border border-[#1F4FB8] bg-white px-4 text-[#1F4FB8] dark:bg-transparent dark:text-blue-300", FOCUS_RING)}
            >
              {chrome.retry}
            </button>
          </div>
        ) : (
          <p className={cn("text-[15px]", MUTED_TEXT)}>{chrome.loading}</p>
        )}
      </PanelFrame>
    )
  }

  const tabs = tabsOf(view)
  const selected = tabs.findIndex((tab) => tab.selected === true)
  const ctx: PanelBlockContext = {
    values,
    dir,
    chrome,
    busy,
    onField: (name, value) => session.setField(name, value),
    onFile: (name, file) => session.setFile(name, file),
    onAction: (action) => session.pressButton(action),
    onOpen: (open) => session.openRow(open),
    onRowButton: (button) => session.pressRowButton(button),
    anchors,
  }

  const backAction = typeof view.back === "object" && view.back !== null && typeof view.back.label === "string" && view.back.label !== "" ? view.back.action : undefined
  const back = typeof backAction === "string" && backAction !== "" ? { label: view.back!.label, onPress: () => session.pressButton(backAction) } : undefined
  return (
    <PanelFrame
      lang={lang}
      dir={dir}
      title={view.title}
      titleId={titleId}
      subtitle={typeof view.subtitle === "string" ? view.subtitle : undefined}
      busy={busy}
      back={back}
      // A screen hides the language switch only with a way back drawn: never one with neither.
      hideLanguage={back !== undefined && view.hideLanguage === true}
      onLanguage={onLanguage}
    >
      {tabs.length > 0 && (
        <div role="tablist" aria-label={view.title} className="flex flex-wrap gap-2 border-b border-[#DDE1E7] dark:border-zinc-800">
          {tabs.map((tab, i) => (
            <button
              key={`${tab.view}-${i}`}
              id={`${tabsId}-${i}`}
              type="button"
              role="tab"
              aria-selected={i === selected}
              onClick={() => session.selectTab(tab.view)}
              className={cn(
                "-mb-px min-h-11 border-b-[3px] px-4 text-[15px]",
                FOCUS_RING,
                i === selected ? "border-[#1F4FB8] font-medium text-[#16181D] dark:border-blue-400 dark:text-zinc-100" : cn("border-transparent", MUTED_TEXT),
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      <div
        id={contentId}
        tabIndex={-1}
        role={tabs.length > 0 ? "tabpanel" : undefined}
        aria-labelledby={tabs.length > 0 && selected >= 0 ? `${tabsId}-${selected}` : undefined}
        aria-busy={busy}
        className="flex min-w-0 flex-col gap-5 outline-none"
      >
        <PanelBlocks blocks={view.blocks} ctx={ctx} />
      </div>
      {dialog && <PanelDialog dialog={dialog} ctx={{ ...ctx, anchors: dialogAnchors }} lang={lang} returnFocusTo={[titleId, contentId]} />}
    </PanelFrame>
  )
}
