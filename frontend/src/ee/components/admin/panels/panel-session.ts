import { toast } from "sonner"
import { getPanelView, postPanelView } from "@/ee/lib/admin-panels-api"
import type { PanelLang, PanelPostBody, PanelRowButton, PanelRowOpen, PanelView } from "@/ee/lib/admin-panels-types"
import { postedState, selectedTabOf, valuesOf, withPending, type FieldValue, type FieldValues, type PanelFileValue } from "./panel-values"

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
  /** A file field's file (null: none). Sends nothing: the next request carries it, and the answer to a button, an open or a row button marks it sent. */
  setFile(name: string, file: PanelFileValue | null): void
  pressButton(action: string): void
  openRow(open: PanelRowOpen): void
  /** A table row's button: as a button, with the row's own state merged in. */
  pressRowButton(button: PanelRowButton): void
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
 * ...open.state }, action: "open" }`; a row's button POSTs `{ lang, view,
 * state: { ...state, ...button.state }, action }`; a tab GETs `?lang=&view=`.
 * A file picked sends nothing by itself. `state` is the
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
  /** File fields with a file picked that no button, open or row button has sent yet: an answer keeps them. */
  let held: ReadonlySet<string> = new Set()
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
    emit({ view, values: withPending(valuesOf(view), snapshot.values, new Set([...pending, ...held])), failed: null })
    if (view.toast && typeof view.toast.text === "string") {
      if (view.toast.tone === "error") toast.error(view.toast.text)
      else toast.success(view.toast.text)
    }
  }

  /**
   * `onSucceeded` runs once this request went through, before its answer is
   * shown, and also when a newer request overtook it (its answer is then not
   * shown: `shown` false). Never for a failure.
   */
  const run = async (request: () => Promise<PanelView>, askedView?: string, onSucceeded?: (shown: boolean) => void): Promise<void> => {
    seq += 1
    const mine = seq
    emit({ busy: true })
    try {
      const view = await request()
      if (!active) return
      onSucceeded?.(mine === seq)
      if (mine === seq) show(view, askedView)
    } catch (err) {
      if (mine !== seq || !active) return
      const message = err instanceof Error ? err.message : String(err)
      toast.error(message)
      if (!snapshot.view) emit({ failed: message })
    } finally {
      if (mine === seq && active) emit({ busy: false })
    }
  }

  const post = (body: Omit<PanelPostBody, "lang">, askedView?: string, onSucceeded?: (shown: boolean) => void): void => {
    void run(() => api.post(route, { lang, ...body }), askedView, onSucceeded)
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

  /**
   * An action carries the picked files. Once its request went through they
   * count as sent: the view that answers it shows them empty, and so does the
   * field at once when a newer request overtook it (its answer is never shown).
   * A failed action keeps them for the next one. A file picked again while it
   * was on its way is not the one sent: it is kept.
   */
  const filesSentBy = (): ((shown: boolean) => void) => {
    const sent = new Map([...held].map((name) => [name, snapshot.values[name]] as const))
    return (shown) => {
      const done = [...sent.keys()].filter((name) => held.has(name) && snapshot.values[name] === sent.get(name))
      if (done.length === 0) return
      held = new Set([...held].filter((name) => !done.includes(name)))
      if (!shown) emit({ values: { ...snapshot.values, ...Object.fromEntries(done.map((name) => [name, ""])) } })
    }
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
    setFile(name, file) {
      held = file ? new Set([...held, name]) : new Set([...held].filter((n) => n !== name))
      emit({ values: { ...snapshot.values, [name]: file ?? "" } })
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
      post({ view: viewId ?? "", state: now.state, action }, undefined, filesSentBy())
    },
    openRow(open) {
      const now = current()
      if (!now) return
      sendNow()
      const extra = typeof open.state === "object" && open.state !== null ? open.state : {}
      post({ view: open.view, state: { ...now.state, ...extra }, action: "open" }, open.view, filesSentBy())
    },
    pressRowButton(button) {
      const now = current()
      if (!now) return
      sendNow()
      const extra = typeof button.state === "object" && button.state !== null && !Array.isArray(button.state) ? button.state : {}
      post({ view: viewId ?? "", state: { ...now.state, ...extra }, action: button.action }, undefined, filesSentBy())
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
