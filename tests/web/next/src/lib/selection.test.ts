import { describe, expect, test } from "bun:test"

import { deletedLine, deleteInBatches } from "../../../../../web/next/src/lib/selection"

describe("deleteInBatches", () => {
  test("sends at most 100 ids a request and counts each outcome", async () => {
    const ids = Array.from({ length: 230 }, (_, index) => `id-${index}`)
    const sizes: number[] = []
    const tally = await deleteInBatches(ids, async (group) => {
      sizes.push(group.length)
      return {
        data: { results: group.map((id) => ({ id, ok: id !== "id-7" })) },
        error: null,
      }
    })
    expect(sizes).toEqual([100, 100, 30])
    expect(tally).toEqual({ deleted: 229, error: null, failed: 1 })
  })

  test("counts a refused request as all of its ids failing", async () => {
    const tally = await deleteInBatches(["a", "b"], async () => ({
      data: null,
      error: { message: "Server is down" },
    }))
    expect(tally).toEqual({ deleted: 0, error: "Server is down", failed: 2 })
  })
})

describe("deletedLine", () => {
  test("says how many went, and why some did not", () => {
    expect(deletedLine({ deleted: 1, error: null, failed: 0 }, "clip")).toBe("Deleted 1 clip.")
    expect(deletedLine({ deleted: 3, error: "Server is down", failed: 2 }, "clip")).toBe(
      "Deleted 3 clips. 2 could not be deleted: Server is down.",
    )
  })
})
