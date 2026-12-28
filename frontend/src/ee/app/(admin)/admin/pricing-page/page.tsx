import { PricingExperiment } from "./experiment"
import { useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { NumbersLanguageFrom, useNumbersLanguage } from "@/ee/components/admin/numbers/language"
import { usePanelLanguage } from "@/ee/lib/admin-panel-language"
import { Loaded, NumbersPage } from "@/ee/components/admin/numbers/parts"
import { useAdminPricingPage, usePricingPageChanges, usePricingPagePreview, useSavePricingPage } from "@/ee/hooks/queries/use-admin-pricing-page"
import { useDebouncedValue } from "@/ee/hooks/queries/use-admin-user-lookup"
import type { PricingPageContent, PricingPageSaved } from "@/ee/lib/pricing-page-admin-types"
import { CONTROLS, NOTES, NOTES_H, PRICES_FROM, SUBTITLE, TITLE, TO_MODELS, UNAVAILABLE, shownIn } from "./copy"
import { sameContent } from "./logic"
import { ComparisonSection } from "./comparison-section"
import { HistorySection, RecommendedSection, StartSection, TableHiddenSection } from "./more-sections"
import { RowsSection } from "./rows-section"
import { SaveBar } from "./save-bar"
import { StruckSection } from "./struck-section"

/** How long the screen waits after an edit before it asks for the figures of the content not saved yet. */
const PREVIEW_DEBOUNCE_MS = 400

/**
 * Admin → Pricing page (Cloud): which models the pricing block's cards list,
 * in what order and how each is worded; the struck prices and their labels;
 * the models hidden in the full table; the recommended plan; and the fixed
 * start of "What do you make?". Every price and count beside them is read from
 * the system, live, also for changes not saved yet. Saving is never blocked,
 * and every save is recorded with who saved and when. In Hebrew or English:
 * the language of the plugin panels (the price router's among them), which
 * until an admin picks one is the app's own, so a Hebrew interface opens it in
 * Hebrew. Its switch changes that one choice.
 *
 * DIRECTION: logical Tailwind properties only; ids and figures are kept left to right.
 */
export default function AdminPricingPagePage() {
  const [lang, choose] = usePanelLanguage()
  const source = useMemo(() => ({ lang, choose }), [lang, choose])
  return (
    <NumbersLanguageFrom source={source}>
      <PricingPageScreen />
    </NumbersLanguageFrom>
  )
}

function PricingPageScreen() {
  const { say } = useNumbersLanguage()
  const { data, isLoading, error } = useAdminPricingPage()
  const changes = usePricingPageChanges()
  const save = useSavePricingPage()
  const [draft, setDraft] = useState<PricingPageContent | null>(null)
  const [savedNow, setSavedNow] = useState(false)
  const [replaced, setReplaced] = useState<PricingPageSaved | null>(null)
  // The save the draft started from (a refetch meanwhile may show a newer one): what a save names as its base.
  const [draftBase, setDraftBase] = useState<string | null>(null)

  const content = draft ?? data?.content ?? null
  const dirty = draft !== null && data !== undefined && !sameContent(draft, data.content)
  const asked = useDebouncedValue(content, PREVIEW_DEBOUNCE_MS)
  const preview = usePricingPagePreview(asked, dirty)
  const view = (dirty ? preview.data?.view : undefined) ?? data?.view ?? null
  const unavailable = (dirty ? preview.data?.unavailable : undefined) ?? data?.unavailable ?? null
  const models = data?.view?.models ?? []
  const plans = view?.page.plans ?? []

  const edit = (next: PricingPageContent) => {
    if (draft === null) setDraftBase(data?.saved?.at ?? null)
    setDraft(next)
    setSavedNow(false)
  }
  const onSave = () => {
    if (!content) return
    const sent = content
    // The save this screen was built on: a save another admin made meanwhile is replaced and named, never refused.
    save.mutate({ content: sent, basedOn: draft !== null ? draftBase : (data?.saved?.at ?? null) }, {
      onSuccess: (answer) => {
        setReplaced(answer.replaced)
        setDraftBase(answer.saved.at)
        // An edit made while the save was on its way stays a draft: only what was sent is now saved.
        setDraft((now) => (now !== null && !sameContent(now, sent) ? now : null))
        setSavedNow(true)
      },
    })
  }
  // The first bar (under the rows) announces, and only it says no row is shown, as in the drawing.
  const bar = (first: boolean) => (
    <SaveBar
      dirty={dirty}
      saving={save.isPending}
      savedNow={savedNow}
      noneShown={first && (content?.rows.length ?? 0) > 0 && view !== null && view.page.cardModels.length === 0}
      saved={data?.saved ?? null}
      error={save.error}
      onSave={onSave}
      announce={first}
      replaced={replaced}
    />
  )

  return (
    <NumbersPage title={say(TITLE)} subtitle={say(SUBTITLE)} crumbs={data?.environment ? <span className="font-medium text-foreground">{say(shownIn(data.environment))}</span> : undefined}>
      <Loaded isLoading={isLoading} error={error} ready={data !== undefined}>
        {content && (
          <div className="space-y-5">
            <PricingExperiment />
            <div role="note" className="space-y-1.5 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3.5 text-sm dark:border-blue-900 dark:bg-blue-950/40">
              <p>{say(CONTROLS)}</p>
              <p>
                {say(PRICES_FROM)}{" "}
                <Link to="/admin/models" className="text-blue-800 underline underline-offset-2 dark:text-blue-300">{say(TO_MODELS)}</Link>
              </p>
            </div>
            {unavailable && <p role="status" className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">{say(UNAVAILABLE[unavailable])}</p>}
            <RowsSection
              rows={content.rows}
              models={models}
              reports={view?.rows ?? []}
              plans={plans.map((p) => ({ id: p.id, name: p.name }))}
              onRows={(rows) => edit({ ...content, rows })}
              footer={bar(true)}
              isDefault={data?.isDefault === true && !dirty}
            />
            {view && (
              <StruckSection content={content} plans={view.page.plans} packs={view.page.packs} onStruck={(struck) => edit({ ...content, struck })} footer={bar(false)} />
            )}
            <RecommendedSection value={content.recommendedPlanId} plans={plans} onChange={(recommendedPlanId) => edit({ ...content, recommendedPlanId })} />
            <ComparisonSection
              value={content.comparison}
              plans={plans}
              units={(view?.page.cardModels ?? []).map((card) => ({ priceId: card.priceId, name: card.name.default || card.modelId }))}
              shown={view?.page.comparison}
              onChange={(comparison) => edit({ ...content, comparison })}
            />
            <TableHiddenSection hidden={content.tableHidden} models={models} onHidden={(tableHidden) => edit({ ...content, tableHidden })} />
            <StartSection start={content.start} now={view?.page.startingValues ?? null} onStart={(start) => edit({ ...content, start })} />
            <HistorySection changes={changes.data ?? []} />
            <section aria-labelledby="pricing-page-notes" className="space-y-2 rounded-xl border bg-card px-6 py-5">
              <h2 id="pricing-page-notes" className="text-base font-medium">{say(NOTES_H)}</h2>
              <ul className="list-disc space-y-1 ps-5 text-sm text-muted-foreground">
                {NOTES.map((note) => (
                  <li key={note.en}>{say(note)}</li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </Loaded>
    </NumbersPage>
  )
}
