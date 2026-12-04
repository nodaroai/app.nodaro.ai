import { toast } from "sonner"
import { getPanelView, postPanelView } from "@/ee/lib/admin-panels-api"
import type { PanelLang, PanelPostBody, PanelRowOpen, PanelView } from "@/ee/lib/admin-panels-types"
import { postedState, selectedTabOf, valuesOf, withPending, type FieldValue, type FieldValues } from "./panel-values"

/** How long a field waits after the last change before its view is asked again. */
export const FIELD_DEBOUNCE_MS = 400

export interface PanelSnapshot {
  /** The view shown; null until the first one arrives. */
  readonly view: PanelView | null
  readonly values: FieldValues
  /** A request is in flight. */
  readonly busy: boolean
  /** Why the first view could not be loaded (a later failure keeps the view shown and only toasts). */
  readonly failed: string | null
}

export interface PanelSession {
  subscribe(listener: () => void): () => void
  getSnapshot(): PanelSnapshot
  /** Loads the first view (again, after a `dispose`). */
  start(): void
  dispose(): void
  /** Shows the panel in another language, keeping where the admin is: a re-ask of the current view and state. */
  setLanguage(lang: PanelLang): void
  setField(name: string, value: FieldValue): void
  pressButton(action: string): void
  openRow(open: PanelRowOpen): void
  selectTab(view: string): void
  retry(): void
}

interface PanelApi {
  readonly get: typeof getPanelView
  readonly post: typeof postPanelView
}

/**
 * One panel page's conversation with the panel's route. Every answer replaces
 * the view; only the newest request's answer is shown (an older one that
 * arrives late is dropped). A field change waits `FIELD_DEBOUNCE_MS` and then
 * POSTs `{ lang, view, state, changed }`; a button POSTs `{ lang, view, state,
 * action }`; a row's open POSTs `{ lang, view: open.view, state: { ...state,
 * ...open.state }, action: "open" }`; a tab GETs `?lang=&view=`. `state` is the
 * view's state merged with every field's current value. The view id the host
 * sends is the one the last answer named (`view`), else the last one it asked
 * for (a tab's, an open's), else the view the first answer marks as its
 * selected tab, else "".
 */
export function createPanelSession(route: string, initialLang: PanelLang, api: PanelApi = { get: getPanelView, post: postPanelView }): PanelSession {
  let lang = initialLang
  let snapshot: PanelSnapshot = { view: null, values: {}, busy: false, failed: null }
  let viewId: string | undefined
  let seq = 0
  let active = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Fields changed since the last request went out: an answer keeps what the admin typed into them. */
  let pending: ReadonlySet<string> = new Set()
  let lastChanged: string | undefined
  const listeners = new Set<() => void>()

  const emit = (next: Partial<PanelSnapshot>): void => {
    snapshot = { ...snapshot, ...next }
    for (const listener of listeners) listener()
  }

  const cancelChange = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  const show = (view: PanelView, askedView: string | undefined): void => {
    // The view the answer names wins: a button may move the panel to another view.
    viewId = (typeof view.view === "string" && view.view.length > 0 ? view.view : undefined) ?? askedView ?? viewId ?? selectedTabOf(view)
    emit({ view, values: withPending(valuesOf(view), snapshot.values, pending), failed: null })
    if (view.toast && typeof view.toast.text === "string") {
      if (view.toast.tone === "error") toast.error(view.toast.text)
      else toast.success(view.toast.text)
    }
  }

  const run = async (request: () => Promise<PanelView>, askedView?: string): Promise<void> => {
    seq += 1
    const mine = seq
    emit({ busy: true })
    try {
      const view = await request()
      if (mine === seq && active) show(view, askedView)
    } catch (err) {
      if (mine !== seq || !active) return
      const message = err instanceof Error ? err.message : String(err)
      toast.error(message)
      if (!snapshot.view) emit({ failed: message })
    } finally {
      if (mine === seq && active) emit({ busy: false })
    }
  }

  const post = (body: Omit<PanelPostBody, "lang">, askedView?: string): void => {
    void run(() => api.post(route, { lang, ...body }), askedView)
  }

  const load = (): void => {
    void run(() => api.get(route, { lang, ...(viewId !== undefined ? { view: viewId } : {}) }))
  }

  /** The current view and the state to send with it; null before the first view. */
  const current = (): { view: PanelView; state: Readonly<Record<string, unknown>> } | null =>
    snapshot.view ? { view: snapshot.view, state: postedState(snapshot.view, snapshot.values) } : null

  /** Everything the admin did is in what goes out now: nothing is left waiting. */
  const sendNow = (): void => {
    cancelChange()
    pending = new Set()
  }

  const sendChange = (): void => {
    timer = undefined
    const now = current()
    if (!now) return
    const changed = lastChanged
    pending = new Set()
    post({ view: viewId ?? "", state: now.state, ...(changed !== undefined ? { changed } : {}) })
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    start() {
      active = true
      if (!snapshot.view) load()
    },
    dispose() {
      active = false
      cancelChange()
    },
    setLanguage(next) {
      if (next === lang) return
      lang = next
      const now = current()
      if (!now) {
        load()
        return
      }
      sendNow()
      post({ view: viewId ?? "", state: now.state })
    },
    setField(name, value) {
      pending = new Set([...pending, name])
      lastChanged = name
      emit({ values: { ...snapshot.values, [name]: value } })
      cancelChange()
      timer = setTimeout(sendChange, FIELD_DEBOUNCE_MS)
    },
    pressButton(action) {
      const now = current()
      if (!now) return
      sendNow()
      post({ view: viewId ?? "", state: now.state, action })
    },
    openRow(open) {
      const now = current()
      if (!now) return
      sendNow()
      const extra = typeof open.state === "object" && open.state !== null ? open.state : {}
      post({ view: open.view, state: { ...now.state, ...extra }, action: "open" }, open.view)
    },
    selectTab(view) {
      sendNow()
      void run(() => api.get(route, { lang, view }), view)
    },
    retry() {
      load()
    },
  }
}
