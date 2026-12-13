/**
 * A failure thrown out of a private plugin's ENGINE function (decided
 * 2026-12-14).
 *
 * A plugin contributes engines (lib/private-plugins/load.ts, `engines()`):
 * functions a BUILT-IN step calls in its own job (a continuation's composite,
 * a join's boundary matcher, a scene's render). When one fails, the error is
 * the engine's own: its text is written for operators, and may name the
 * engine's internal steps and the models underneath. The job is a built-in
 * type, so the rule that keeps a private plugin's failure detail for admins by
 * the job's type (lib/admin-only-detail.ts, lib/provider-words.ts) never sees
 * it.
 *
 * So the loader hands out every engine through {@link markingEngineFailures}:
 * each of its functions notes the error it throws (or the promise it returns
 * rejects with) as an engine failure, and throws the same error on. The two
 * places that turn an error into what a job keeps then read the note:
 *
 *  - `providerDetailOf` (lib/provider-error-detail.ts) answers the engine's
 *    words marked as kept for admins, in every writer that asks it;
 *  - `userFacingMessage` (lib/user-facing-error.ts) answers a plain sentence
 *    in place of an engine error's raw message (`engineSentenceFor`).
 *
 * A new engine, or a new function on one, is covered by construction: nothing
 * reaches a caller but through the loader. What is not covered, stated: a
 * failure thrown later by an object an engine function RETURNED (its return
 * values are handed on as they are), and a built-in step that copies an engine
 * error's message into a new error's text.
 *
 * Dependency-free on purpose: the error-to-text helpers and the loader both
 * import it.
 */

const engineFailures = new WeakSet<object>()

/** How deep an engine's object is walked for functions (an engine, a group of its functions, one more). */
const MAX_DEPTH = 4

/** How far an error's `cause` chain is read, as the other error-to-text helpers read it. */
const MAX_CAUSES = 8

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null

/** Notes `err` as thrown out of an engine function. A thrown value that is not an object cannot be noted (and carries no detail to keep). */
export function notePluginEngineFailure(err: unknown): void {
  if (isObject(err)) engineFailures.add(err)
}

/** Whether `err` itself was thrown out of an engine function. */
export function isPluginEngineFailure(err: unknown): boolean {
  return isObject(err) && engineFailures.has(err)
}

/** The first error on `err`'s `cause` chain that was thrown out of an engine function, or null. */
export function pluginEngineFailureIn(err: unknown): object | null {
  let cur: unknown = err
  for (let depth = 0; isObject(cur) && depth < MAX_CAUSES; depth++) {
    if (engineFailures.has(cur)) return cur
    cur = (cur as { cause?: unknown }).cause
  }
  return null
}

/**
 * The engine's own words for a failure of its own, as admins read them: the
 * error's name and message. Null when `err` is not an error with a message.
 * (An engine error that carries `internalDetails` is read for those first, by
 * `providerDetailOf`.)
 */
export function engineFailureWords(err: object): string | null {
  if (!(err instanceof Error) || err.message === "") return null
  return `${err.name}: ${err.message}`
}

/**
 * Whether an engine failure's own message is NOT a sentence for the job's
 * owner. By the plugins' convention an error that carries `internalDetails`
 * keeps its operator text there and a sentence in its message, and an error
 * may vouch for its message (`userSafeMessage`, read as the worker reads it:
 * an own property, exactly `true`). Any other engine error's message is the
 * engine's raw text ("…: could not probe frame count for /tmp/…").
 */
export function engineMessageIsRaw(err: unknown): boolean {
  if (!isPluginEngineFailure(err)) return false
  try {
    const record = err as { internalDetails?: unknown; userSafeMessage?: unknown }
    if (typeof record.internalDetails === "string") return false
    return !(Object.hasOwn(err as object, "userSafeMessage") && record.userSafeMessage === true)
  } catch {
    return true
  }
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") && value !== null && typeof (value as { then?: unknown }).then === "function"

/** `fn` (called on `owner`), noting whatever it throws, or the promise it returns rejects with, and throwing the same value on. */
function noting(fn: (...args: unknown[]) => unknown, owner: object): (...args: unknown[]) => unknown {
  return function engineFunction(...args: unknown[]): unknown {
    let out: unknown
    try {
      out = fn.apply(owner, args)
    } catch (err) {
      notePluginEngineFailure(err)
      throw err
    }
    if (!isThenable(out)) return out
    // Noted on the engine's own promise, which is handed back as it is (a
    // caller may hold more than a promise: a handle with its own methods). The
    // note is the first reaction registered, so it lands before the caller's.
    try {
      out.then(undefined, notePluginEngineFailure)
    } catch {
      // A `then` that throws when asked: the value is the engine's, handed back as it is.
    }
    return out
  }
}

/** Every key an object answers: its own and its prototypes', short of `Object.prototype`. */
function keysOf(value: object): string[] {
  const keys = new Set<string>()
  for (let cur: object | null = value; cur !== null && cur !== Object.prototype; cur = Object.getPrototypeOf(cur) as object | null) {
    for (const key of Object.getOwnPropertyNames(cur)) if (key !== "constructor") keys.add(key)
  }
  return [...keys]
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!isObject(value) || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as object | null
  return proto === null || proto === Object.prototype
}

/**
 * An engine itself (a value of the engines' map): a plain object, or one
 * written as a class. Never a list or a built-in value, whose methods are not
 * an engine's functions.
 */
const isEngineObject = (value: unknown): value is object =>
  isObject(value) &&
  !Array.isArray(value) &&
  !(value instanceof Date || value instanceof Map || value instanceof Set || value instanceof RegExp || value instanceof Promise || value instanceof Error) &&
  !ArrayBuffer.isView(value) &&
  !(value instanceof ArrayBuffer)

function facadeOf(target: object, depth: number, seen: WeakMap<object, object>): object {
  const known = seen.get(target)
  if (known) return known
  const facade: Record<string, unknown> = {}
  seen.set(target, facade)
  for (const key of keysOf(target)) {
    let value: unknown
    try {
      value = (target as Record<string, unknown>)[key]
    } catch {
      // A getter that throws on a plain read: handed on as it is, read when a caller reads it.
      Object.defineProperty(facade, key, { enumerable: true, get: () => (target as Record<string, unknown>)[key] })
      continue
    }
    if (typeof value === "function") {
      facade[key] = noting(value as (...args: unknown[]) => unknown, target)
    } else if (depth < MAX_DEPTH && (isPlainObject(value) || (depth === 0 && isEngineObject(value)))) {
      // An engine (plain or a class's), and every plain group of functions inside one.
      facade[key] = facadeOf(value, depth + 1, seen)
    } else {
      // Anything else (a figure, a list, a class's own state) is read from the engine each time: never a copy that goes stale.
      Object.defineProperty(facade, key, { enumerable: true, get: () => (target as Record<string, unknown>)[key] })
    }
  }
  return facade
}

/**
 * The engines as every caller receives them: each engine (a plain object or a
 * class's) and each plain group of functions inside one, as an object of the
 * same keys whose functions note what they throw. A function is called on the
 * object it came from, so an engine written as a class keeps its `this` and
 * its private state. A value that is not an object is answered as it is.
 */
export function markingEngineFailures<T>(engines: T): T {
  if (!isObject(engines)) return engines
  return facadeOf(engines, 0, new WeakMap()) as T
}
