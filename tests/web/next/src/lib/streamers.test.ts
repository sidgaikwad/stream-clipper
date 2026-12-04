import { describe, expect, test } from "bun:test"

import { sortStreamers, STATUS_COPY } from "../../../../../web/next/src/lib/streamers"

describe("sortStreamers", () => {
  test("puts live first, then waiting, then paused, each by name", () => {
    const rows = [
      { name: "zed", status: "paused" as const },
      { name: "@IShowSpeed", status: "offline" as const },
      { name: "xqc", status: "live" as const },
      { name: "adin", status: "offline" as const },
      { name: "Caseoh", status: "live" as const },
    ]
    expect(sortStreamers(rows).map((row) => row.name)).toEqual([
      "Caseoh",
      "xqc",
      "adin",
      "@IShowSpeed",
      "zed",
    ])
  })

  test("leaves the input untouched", () => {
    const rows = [
      { name: "b", status: "paused" as const },
      { name: "a", status: "live" as const },
    ]
    sortStreamers(rows)
    expect(rows.map((row) => row.name)).toEqual(["b", "a"])
  })
})

describe("STATUS_COPY", () => {
  test("has a label and a sentence for every status", () => {
    for (const copy of Object.values(STATUS_COPY)) {
      expect(copy.label.length).toBeGreaterThan(0)
      expect(copy.detail.length).toBeGreaterThan(0)
    }
  })
})
