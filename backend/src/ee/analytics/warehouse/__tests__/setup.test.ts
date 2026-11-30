import { describe, expect, it } from "vitest"
import { BigQueryStore } from "../bigquery.js"
import { resolveWarehouse, warehouseStore } from "../setup.js"

const KEY = "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n"
const KEY_FILE = JSON.stringify({ project_id: "nodaro-analytics", client_email: "writer@nodaro-analytics.iam.gserviceaccount.com", private_key: KEY })
const env = (over: Partial<Parameters<typeof resolveWarehouse>[0]> = {}) => ({ serviceAccountJson: KEY_FILE, projectId: "", dataset: "analytics", location: "EU", ...over })

describe("the warehouse's settings", () => {
  it("are off, and not a problem, without a key", () => {
    expect(resolveWarehouse(env({ serviceAccountJson: "  " }))).toMatchObject({ wanted: false, account: null, problems: [] })
  })

  it("take the project from the key file, or from its own variable", () => {
    expect(resolveWarehouse(env())).toMatchObject({ wanted: true, projectId: "nodaro-analytics", problems: [] })
    expect(resolveWarehouse(env({ projectId: "another-project" })).projectId).toBe("another-project")
  })

  it("read the key file as it is or as its base64", () => {
    const encoded = Buffer.from(KEY_FILE, "utf8").toString("base64")
    expect(resolveWarehouse(env({ serviceAccountJson: encoded }))).toMatchObject({ projectId: "nodaro-analytics", problems: [] })
  })

  it.each([
    ["a key that is not one", env({ serviceAccountJson: "hello" }), "ANALYTICS_WAREHOUSE_SERVICE_ACCOUNT_JSON"],
    ["a project that cannot be one", env({ projectId: "My Project" }), "ANALYTICS_WAREHOUSE_PROJECT_ID"],
    ["a dataset that cannot be one", env({ dataset: "a b" }), "ANALYTICS_WAREHOUSE_DATASET"],
    ["a location that cannot be one", env({ location: "Europe" }), "ANALYTICS_WAREHOUSE_LOCATION"],
  ])("name the variable of %s", (_what, given, variable) => {
    const setup = resolveWarehouse(given)
    expect(setup.problems.join()).toContain(variable)
    expect(warehouseStore(setup)).toBeNull()
  })

  it("never put the key in a problem", () => {
    const setup = resolveWarehouse(env({ serviceAccountJson: JSON.stringify({ client_email: "a@b.c", private_key: "SECRET-KEY-BYTES" }) }))
    expect(setup.problems.join()).not.toContain("SECRET")
  })

  it("make one client, and the same one again", () => {
    const setup = resolveWarehouse(env())
    const store = warehouseStore(setup)
    expect(store).toBeInstanceOf(BigQueryStore)
    expect(warehouseStore(setup)).toBe(store)
    expect(warehouseStore(resolveWarehouse(env({ dataset: "other" })))).not.toBe(store)
  })

  it("accept a region as a location", () => {
    expect(resolveWarehouse(env({ location: "europe-west1" })).problems).toEqual([])
  })
})
