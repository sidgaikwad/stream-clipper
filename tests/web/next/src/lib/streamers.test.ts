import { describe, expect, test } from "bun:test"

import { parseSource } from "../../../../../packages/clipper/src/sources"
import { STREAM_LANGUAGES } from "../../../../../packages/db/src/schema/clipper"
import {
  LANGUAGE_CHOICES,
  LANGUAGE_LABELS,
  sortStreamers,
  STATUS_COPY,
  SUGGESTED_STREAMERS,
  suggestionSource,
  untrackedSuggestions,
} from "../../../../../web/next/src/lib/streamers"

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

describe("SUGGESTED_STREAMERS", () => {
  test("is in A to Z order by name, ignoring the @", () => {
    const names = SUGGESTED_STREAMERS.map((row) => row.name.replace(/^@/, ""))
    expect(names).toEqual(
      names.toSorted((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
    )
  })

  test("every source parses back to the same channel", () => {
    for (const suggestion of SUGGESTED_STREAMERS) {
      expect(parseSource(suggestionSource(suggestion))).toEqual({
        channel: suggestion.name,
        kind: "live",
        platform: suggestion.platform,
      })
    }
  })
})

describe("untrackedSuggestions", () => {
  test("drops what is tracked already, whatever the case of the name", () => {
    const left = untrackedSuggestions([
      { name: "pokimane", platform: "twitch" },
      { name: "@valkyrae", platform: "youtube" },
    ])
    expect(left.map((row) => row.name)).not.toContain("pokimane")
    expect(left.map((row) => row.name)).not.toContain("@Valkyrae")
    expect(left).toHaveLength(SUGGESTED_STREAMERS.length - 2)
  })

  test("keeps a name tracked on another platform", () => {
    expect(untrackedSuggestions([{ name: "pokimane", platform: "kick" }])).toHaveLength(
      SUGGESTED_STREAMERS.length,
    )
  })
})

describe("LANGUAGE_CHOICES", () => {
  test("offers auto first, then every language the API takes, by name", () => {
    expect(LANGUAGE_CHOICES[0]).toEqual(["", "Language: auto"])
    const rest = LANGUAGE_CHOICES.slice(1)
    expect(rest.map(([code]) => code).toSorted()).toEqual([...STREAM_LANGUAGES].toSorted())
    const names = rest.map(([, name]) => name)
    expect(names).toEqual(names.toSorted((a, b) => a.localeCompare(b)))
    expect(LANGUAGE_LABELS["hi-Latn"]).toBe("Hinglish")
  })
})
