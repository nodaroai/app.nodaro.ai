/**
 * The fake database and admin check of the admin funnel route tests. The fake
 * applies the equality, range and page filters a read sends, so a test of what
 * is left out (staging, another site) sees it left out.
 */
type Result = { data: unknown; error: { code?: string; message: string } | null; count?: number | null }
export type Call = { table: string; columns: string; options: unknown; filters: Array<[string, ...unknown[]]> }

export const state = {
  /** table → answer for a select; a function sees the call. */
  tables: new Map<string, (call: Call) => Result>(),
  rpcs: new Map<string, (args: Record<string, unknown>) => Result>(),
  calls: [] as Call[],
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
}

export const admin = { allow: true }
export const internal = { ids: ["11111111-1111-4111-8111-111111111111"] as string[], reads: 0 }

export function resetFakes(): void {
  state.tables.clear()
  state.rpcs.clear()
  state.calls.length = 0
  state.rpcCalls.length = 0
  admin.allow = true
  internal.reads = 0
}

function from(table: string) {
  const call: Call = { table, columns: "", options: undefined, filters: [] }
  const answer = (): Result => {
    state.calls.push(call)
    const fn = state.tables.get(table)
    return fn ? fn(call) : { data: [], error: null }
  }
  const builder: Record<string, unknown> = {}
  const chain = (name: string) => (...args: unknown[]) => {
    if (name === "select") {
      call.columns = String(args[0] ?? "")
      call.options = args[1]
    } else call.filters.push([name, ...args])
    return builder
  }
  for (const m of ["select", "eq", "neq", "in", "not", "gte", "lte", "lt", "order", "limit", "range"]) builder[m] = chain(m)
  builder.maybeSingle = () => Promise.resolve(answer())
  builder.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject)
  return builder
}

/** The rows a select's eq/neq/gte/lte/lt filters, its limit and its page keep. */
export function apply<Row extends Record<string, unknown>>(rows: readonly Row[], call: Call): Row[] {
  let kept = rows.filter((r) =>
    call.filters.every(([op, col, value]) => {
      const v = r[col as string] as string
      if (op === "eq") return v === value
      if (op === "neq") return v !== value
      if (op === "gte") return v >= (value as string)
      if (op === "lte") return v <= (value as string)
      if (op === "lt") return v < (value as string)
      return true
    }),
  )
  const page = call.filters.find(([op]) => op === "range")
  if (page) kept = kept.slice(page[1] as number, (page[2] as number) + 1)
  const limit = call.filters.find(([op]) => op === "limit")
  if (limit) kept = kept.slice(0, limit[1] as number)
  return kept
}

export const fakeSupabase = {
  from,
  rpc: (fn: string, args: Record<string, unknown>) => {
    state.rpcCalls.push({ fn, args })
    const handler = state.rpcs.get(fn)
    return Promise.resolve(handler ? handler(args) : { data: null, error: null })
  },
}

export async function fakeRequireAdmin(_req: unknown, reply: { status: (n: number) => { send: (b: unknown) => unknown } }) {
  if (!admin.allow) return reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
}

export async function fakeReadInternalAccounts(): Promise<string[]> {
  internal.reads += 1
  return internal.ids
}
