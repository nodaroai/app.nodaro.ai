/**
 * Typed test doubles for the tests outside the editor's config panels, node
 * components and workflow editor (hooks, query hooks, lib), beside the shared
 * ones in `typed-mocks.ts` (whose header explains the patterns). Product code
 * is imported as TYPES only.
 */
import type { Mock } from "vitest"
import type { UseMutationOptions, UseMutationResult } from "@tanstack/react-query"

// ---------------------------------------------------------------------------
// A mutation hook's options, read from a mocked useMutation
// ---------------------------------------------------------------------------

/**
 * A mocked `useMutation`, as a query-hook test declares it:
 *
 *   const mockUseMutation = vi.fn<UseMutationMock>()
 *   vi.mock("@tanstack/react-query", () => ({ useMutation: (opts: unknown) => mockUseMutation(opts) }))
 */
export type UseMutationMock = (options: unknown) => unknown

/** A function type without its last parameter. */
type WithoutLastParameter<F> = F extends (...args: infer A) => infer R
  ? A extends [...infer Rest, unknown] ? (...args: Rest) => R : never
  : never

/** The callbacks of a mutation's options. */
type CallbackName = "mutationFn" | "onMutate" | "onSuccess" | "onError" | "onSettled"

/**
 * A mutation's callbacks as these tests call them: each without the context
 * useMutation adds as its last argument (the client, the meta), which no hook
 * under test reads. Derived from `UseMutationOptions`, so every other
 * parameter keeps the hook's own type.
 */
type MutationCallbacks<TData, TError, TVariables, TOnMutateResult> = {
  readonly [K in CallbackName]?: WithoutLastParameter<
    NonNullable<UseMutationOptions<TData, TError, TVariables, TOnMutateResult>[K]>
  >
}

/**
 * The options a mutation hook gave `useMutation`, typed by the hook's own
 * result: each callback called as useMutation calls it, less the context. A
 * callback the hook did not give throws when called. `onSuccess` takes what
 * `onMutate` returned as useMutation passes it: `undefined` for a hook without
 * `onMutate`.
 */
export type CapturedMutation<TData, TError, TVariables, TOnMutateResult> = {
  readonly [K in CallbackName]-?: NonNullable<MutationCallbacks<TData, TError, TVariables, TOnMutateResult>[K]>
}

/**
 * The one narrowing of this module. `useMutation<D, E, V, C>(options:
 * UseMutationOptions<D, E, V, C>)` returns `UseMutationResult<D, E, V, C>`, so
 * the result type a hook returns fixes the type of the options it passed. The
 * generic is erased where the mock receives them, so their type is restored
 * here, once, after checking that an options object arrived. (A callback
 * that read the context it is not given would fail its test loudly.)
 */
function isOptionsOf<TData, TError, TVariables, TOnMutateResult>(
  _hook: () => UseMutationResult<TData, TError, TVariables, TOnMutateResult>,
  given: unknown,
): given is MutationCallbacks<TData, TError, TVariables, TOnMutateResult> {
  return typeof given === "object" && given !== null
}

function missing(name: CallbackName): never {
  throw new Error(`the hook gave useMutation no ${name}`)
}

/**
 * Calls `hook` once with `useMutationMock` capturing what it is given, and
 * returns those options typed from the hook's result:
 *
 *   const mutation = captureMutation(mockUseMutation, useSaveTemplatesMutation)
 *   await mutation.mutationFn({ userId: "u1", promptTemplates: {} })
 *   mutation.onSuccess(undefined, { userId: "u1", promptTemplates: {} }, undefined)
 */
export function captureMutation<TData, TError, TVariables, TOnMutateResult>(
  useMutationMock: Mock<UseMutationMock>,
  hook: () => UseMutationResult<TData, TError, TVariables, TOnMutateResult>,
): CapturedMutation<TData, TError, TVariables, TOnMutateResult> {
  let given: unknown
  useMutationMock.mockImplementationOnce((options) => {
    given = options
    return {}
  })
  hook()
  if (!isOptionsOf(hook, given)) throw new Error("the hook did not call useMutation with its options")
  const options = given
  return {
    mutationFn: (...args) => (options.mutationFn ?? missing("mutationFn"))(...args),
    onMutate: (...args) => (options.onMutate ?? missing("onMutate"))(...args),
    onSuccess: (...args) => (options.onSuccess ?? missing("onSuccess"))(...args),
    onError: (...args) => (options.onError ?? missing("onError"))(...args),
    onSettled: (...args) => (options.onSettled ?? missing("onSettled"))(...args),
  }
}
