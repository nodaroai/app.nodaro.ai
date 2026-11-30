import type { MergeMode, TableSpec } from "./bigquery.js"
import type { BqType, Row } from "./types.js"

/**
 * What is said to BigQuery: the table a spec makes, the one statement a copy
 * is applied with, and how a query is asked and answered. Pure: no I/O.
 */

/** Rows per load: a load is one request, so it must stay well under BigQuery's request size. */
export const LOAD_BATCH = 5_000
/** A query that would read more than this is refused by BigQuery, so a mistake cannot cost money. */
const QUERY_BYTES_CAP = 20 * 1024 ** 3
const QUERY_WAIT_MS = 30_000
const DAY_MS = 86_400_000

export interface ApiField {
  name: string
  type: string
  mode?: string
  description?: string
}

const API_TYPE: Readonly<Record<BqType, string>> = {
  STRING: "STRING", INT64: "INTEGER", FLOAT64: "FLOAT", NUMERIC: "NUMERIC", BOOL: "BOOLEAN", TIMESTAMP: "TIMESTAMP", DATE: "DATE",
}

const IDENTIFIER = /^[a-z][a-z0-9_]{0,120}$/

function identifier(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`[warehouse] "${name}" is not a table or column name`)
  return name
}

/** A name in a statement. */
export const quoted = (name: string): string => `\`${identifier(name)}\``

export interface TableResource {
  tableReference: { projectId: string; datasetId: string; tableId: string }
  description: string
  schema: { fields: ApiField[] }
  timePartitioning?: { type: "DAY"; field: string; expirationMs?: string }
}

/** The table as BigQuery is told to make it. */
export function tableResource(spec: TableSpec, tableReference: TableResource["tableReference"]): TableResource {
  return {
    tableReference,
    description: spec.description,
    schema: {
      fields: spec.columns.map((c) => ({ name: identifier(c.name), type: API_TYPE[c.type], mode: "NULLABLE", description: c.description })),
    },
    ...(spec.partitionBy
      ? {
          timePartitioning: {
            type: "DAY" as const,
            field: identifier(spec.partitionBy),
            ...(spec.keepDays ? { expirationMs: String(spec.keepDays * DAY_MS) } : {}),
          },
        }
      : {}),
  }
}

/** The one statement a copy is applied with. Rows with the same key in the staging table count once. */
export function mergeSql(input: { target: string; staging: string; columns: readonly string[]; keys: readonly string[]; mode: MergeMode }): string {
  const { target, staging, mode } = input
  const keys = input.keys.map(quoted)
  const columns = input.columns.map(quoted)
  const others = columns.filter((c) => !keys.includes(c))
  const partition = keys.join(", ")
  return [
    `MERGE ${target} T`,
    `USING (SELECT * FROM ${staging} WHERE TRUE QUALIFY ROW_NUMBER() OVER (PARTITION BY ${partition} ORDER BY ${partition}) = 1) S`,
    `ON ${keys.map((k) => `T.${k} = S.${k}`).join(" AND ")}`,
    others.length > 0 ? `WHEN MATCHED THEN UPDATE SET ${others.map((c) => `${c} = S.${c}`).join(", ")}` : "",
    `WHEN NOT MATCHED THEN INSERT (${columns.join(", ")}) VALUES (${columns.map((c) => `S.${c}`).join(", ")})`,
    mode === "mirror" ? "WHEN NOT MATCHED BY SOURCE THEN DELETE" : "",
  ].filter(Boolean).join("\n")
}

/** Values a statement takes: text and whole numbers, never pasted into it. */
export type QueryParams = Readonly<Record<string, string | number>>

export function queryBody(sql: string, params: QueryParams, location: string, requestId: string): Record<string, unknown> {
  const names = Object.keys(params)
  return {
    query: sql,
    useLegacySql: false,
    location,
    requestId,
    timeoutMs: QUERY_WAIT_MS,
    maximumBytesBilled: String(QUERY_BYTES_CAP),
    formatOptions: { useInt64Timestamp: true },
    ...(names.length > 0
      ? {
          parameterMode: "NAMED",
          queryParameters: names.map((name) => ({
            name: identifier(name),
            parameterType: { type: typeof params[name] === "number" ? "INT64" : "STRING" },
            parameterValue: { value: String(params[name]) },
          })),
        }
      : {}),
  }
}

export interface QueryAnswer {
  jobReference?: { jobId?: string; location?: string }
  jobComplete?: boolean
  numDmlAffectedRows?: string
  pageToken?: string
  schema?: { fields?: { name: string; type: string }[] }
  rows?: { f?: { v?: unknown }[] }[]
}

function cell(type: string, value: unknown): Row[string] {
  if (value === null || value === undefined) return null
  const text = String(value)
  switch (type) {
    case "INTEGER":
    case "INT64":
    case "FLOAT":
    case "FLOAT64":
    case "NUMERIC":
    case "BIGNUMERIC":
      return Number(text)
    case "BOOLEAN":
    case "BOOL":
      return text === "true"
    case "TIMESTAMP":
      // Microseconds since 1970, as asked for with useInt64Timestamp.
      return new Date(Math.floor(Number(text) / 1000)).toISOString()
    default:
      return text
  }
}

export function parseRows(schema: QueryAnswer["schema"], rows: QueryAnswer["rows"]): Row[] {
  const fields = schema?.fields ?? []
  return (rows ?? []).map((r) => Object.fromEntries(fields.map((f, i) => [f.name, cell(f.type, r.f?.[i]?.v)])))
}
