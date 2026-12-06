import { toast } from "sonner"
import { PANEL_REQUEST_TIMEOUT_MS, PanelTimeoutError, getPanelView, postPanelView, sendPanelChangeOnLeave } from "@/ee/lib/admin-panels-api"
import type { PanelLang, PanelPostBody, PanelRowButton, PanelRowOpen, PanelView } from "@/ee/lib/admin-panels-types"
import { PANEL_CHROME } from "./panel-style"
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
  /** Sends a change still waiting for its pause, then shows nothing more. */
  dispose(): void
  /**
   * Sends a change still waiting for its pause now, as the page is left: at
   * once, best effort, as a request that outlives the page (`api.leave`). Its
   * answer is never read and its failure is not told.
   */
  flushOnLeave(): void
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
  /** The change sent as the page is left; `sendPanelChangeOnLeave` when not given. */
  readonly leave?: typeof sendPanelChangeOnLeave
}

/**
 * One panel page's conversation with the panel's route. Every answer replaces
 * the view; only the newest request's answer is shown (an older one that
 * arrives late is dropped). A field change waits `FIELD_DEBOUNCE_MS` and then
 * POSTs `{ lang, view, state, changed, changedAll }` (`changedAll` names the
 * one field, as `changed` does: a change to another field sends the waiting
 * one first); a button POSTs `{ lang,
 * view, state, action }`; a row's open POSTs `{ lang, view: open.view, state:
 * { ...state, ...open.state }, action: "open" }`; a row's button POSTs `{ lang,
 * view, state: { ...state, ...button.state }, action }`; a tab GETs
 * `?lang=&view=`. A file picked sends nothing by itself. `state` is the
 * view's state merged with every field's current value. The view id the host
 * sends is the one the last answer named (`view`), else the last one it asked
 * for (a tab's, an open's, or `firstView`: the one the page's own address
 * names, which the first GET asks for), else the view the first answer marks
 * as its selected tab, else "".
 *
 * A change is never folded silently into another request: one still waiting
 * for its pause is sent on its own, with its `changed`, BEFORE any other
 * request (a button, an open, a row button, a tab, a language switch,
 * another field's change) and when the session is disposed; and no request
 * goes out before a change sent ahead of it has been answered, so the route
 * always reads the change first. A change's failure is always told, even
 * when a newer request's answer is the one shown. As the page is left (the
 * tab closed or reloaded), a waiting change is sent at once, best effort,
 * waiting for nothing (`flushOnLeave`).
 *
 * No request holds the panel longer than `PANEL_REQUEST_TIMEOUT_MS`: past it
 * the session stops waiting, tells the admin (for a change: that it is not
 * known to be saved), and the requests waiting behind it go out.
 */
export function createPanelSession(
  route: string,
  initialLang: PanelLang,
  api: PanelApi = { get: getPanelView, post: postPanelView },
  /** The view to open on, where the page's address names one; none: the panel's own first view. */
  firstView?: string,
): PanelSession {
  const leave = api.leave ?? sendPanelChangeOnLeave
  let lang = initialLang
  let snapshot: PanelSnapshot = { view: null, values: {}, busy: false, failed: null }
  let viewId: string | undefined = firstView
  let seq = 0
  let active = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Fields changed since the last request went out: an answer keeps what the admin typed into them. */
  let pending: ReadonlySet<string> = new Set()
  /** File fields with a file picked that no button, open or row button has sent yet: an answer keeps them. */
  let held: ReadonlySet<string> = new Set()
  let lastChanged: string | undefined
  /** Fields changed since the last change was sent, in the order changed: a change's `changedAll`. */
  let changedSince: readonly string[] = []
  /** The newest change sent and not answered yet: every later request goes out after it. */
  let changeInFlight: Promise<void> | null = null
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

  /** `send`, once the change sent ahead of it (if any) is answered; at once when none is. */
  const afterChanges = <T>(send: () => Promise<T>): Promise<T> => {
    const waiting = changeInFlight
    return waiting ? waiting.then(send) : send()
  }

  /** `request` as sent, given up on `PANEL_REQUEST_TIMEOUT_MS` after it went out (a late answer is dropped). */
  const timed =
    <T>(request: () => Promise<T>) =>
    (): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const clock = setTimeout(() => reject(new PanelTimeoutError()), PANEL_REQUEST_TIMEOUT_MS)
        const settle = () => clearTimeout(clock)
        let sent: Promise<T>
        try {
          sent = request()
        } catch (err) {
          settle()
          reject(err)
          return
        }
        sent.then(
          (value) => {
            settle()
            resolve(value)
          },
          (err: unknown) => {
            settle()
            reject(err)
          },
        )
      })

  /** What the admin is told of a failed request. */
  const failureText = (err: unknown, isChange: boolean): string => {
    if (err instanceof PanelTimeoutError) {
      const seconds = PANEL_REQUEST_TIMEOUT_MS / 1000
      return isChange ? PANEL_CHROME[lang].changeTimedOut(seconds) : PANEL_CHROME[lang].timedOut(seconds)
    }
    return err instanceof Error ? err.message : String(err)
  }

  /**
   * `onSucceeded` runs once this request went through, before its answer is
   * shown, and also when a newer request overtook it (its answer is then not
   * shown: `shown` false). Never for a failure. A failure is told only for the
   * newest request, except a change's (`tellFailure`), which is always told.
   */
  const run = async (
    request: () => Promise<PanelView>,
    askedView?: string,
    onSucceeded?: (shown: boolean) => void,
    tellFailure = false,
  ): Promise<void> => {
    seq += 1
    const mine = seq
    emit({ busy: true })
    try {
      const view = await afterChanges(timed(request))
      if (!active) return
      onSucceeded?.(mine === seq)
      if (mine === seq) show(view, askedView)
    } catch (err) {
      if (!active || (mine !== seq && !tellFailure)) return
      const message = failureText(err, tellFailure)
      toast.error(message)
      if (!snapshot.view && mine === seq) emit({ failed: message })
    } finally {
      if (mine === seq && active) emit({ busy: false })
    }
  }

  const post = (body: Omit<PanelPostBody, "lang">, askedView?: string, onSucceeded?: (shown: boolean) => void): void => {
    const sent = { lang, ...body }
    void run(() => api.post(route, sent), askedView, onSucceeded)
  }

  const load = (): void => {
    const args = { lang, ...(viewId !== undefined ? { view: viewId } : {}) }
    void run(() => api.get(route, args))
  }

  /** The current view and the state to send with it; null before the first view. */
  const current = (): { view: PanelView; state: Readonly<Record<string, unknown>> } | null =>
    snapshot.view ? { view: snapshot.view, state: postedState(snapshot.view, snapshot.values) } : null

  /** The body of the change made since the last request, which then counts as sent; null before the first view. */
  const takeChange = (): PanelPostBody | null => {
    timer = undefined
    const now = current()
    if (!now) return null
    const changed = lastChanged
    const all = changedSince
    pending = new Set()
    changedSince = []
    return {
      lang,
      view: viewId ?? "",
      state: now.state,
      ...(changed !== undefined ? { changed } : {}),
      ...(all.length > 0 ? { changedAll: all } : {}),
    }
  }

  /** POSTs the change made since the last request, with its `changed` and `changedAll`; later requests wait for its answer. */
  const sendChange = (): void => {
    const sent = takeChange()
    if (!sent) return
    const done = run(() => api.post(route, sent), undefined, undefined, true)
    changeInFlight = done
    void done.finally(() => {
      if (changeInFlight === done) changeInFlight = null
    })
  }

  /** A change still waiting for its pause goes out now, ahead of whatever asked. */
  const flushChange = (): void => {
    if (timer === undefined) return
    cancelChange()
    sendChange()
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
      flushChange()
      active = false
    },
    flushOnLeave() {
      // The page is going: no waiting for an answer, a change on its way, or fresh auth headers.
      if (timer === undefined) return
      cancelChange()
      const sent = takeChange()
      if (sent) leave(route, sent)
    },
    setLanguage(next) {
      if (next === lang) return
      // The change waiting goes out in the language it was made in, then the view is asked in the new one.
      flushChange()
      lang = next
      const now = current()
      if (!now) {
        load()
        return
      }
      post({ view: viewId ?? "", state: now.state })
    },
    setFile(name, file) {
      held = file ? new Set([...held, name]) : new Set([...held].filter((n) => n !== name))
      emit({ values: { ...snapshot.values, [name]: file ?? "" } })
    },
    setField(name, value) {
      // Another field's change waiting goes out first, on its own.
      if (lastChanged !== undefined && lastChanged !== name) flushChange()
      pending = new Set([...pending, name])
      lastChanged = name
      changedSince = [...changedSince.filter((n) => n !== name), name]
      emit({ values: { ...snapshot.values, [name]: value } })
      cancelChange()
      timer = setTimeout(sendChange, FIELD_DEBOUNCE_MS)
    },
    pressButton(action) {
      flushChange()
      const now = current()
      if (!now) return
      post({ view: viewId ?? "", state: now.state, action }, undefined, filesSentBy())
    },
    openRow(open) {
      flushChange()
      const now = current()
      if (!now) return
      const extra = typeof open.state === "object" && open.state !== null ? open.state : {}
      post({ view: open.view, state: { ...now.state, ...extra }, action: "open" }, open.view, filesSentBy())
    },
    pressRowButton(button) {
      flushChange()
      const now = current()
      if (!now) return
      const extra = typeof button.state === "object" && button.state !== null && !Array.isArray(button.state) ? button.state : {}
      post({ view: viewId ?? "", state: { ...now.state, ...extra }, action: button.action }, undefined, filesSentBy())
    },
    selectTab(view) {
      flushChange()
      const args = { lang, view }
      void run(() => api.get(route, args), view)
    },
    retry() {
      load()
    },
  }
}
