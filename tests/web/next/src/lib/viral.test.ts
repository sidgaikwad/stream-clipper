import { describe, expect, test } from "bun:test"

import {
  fetchLine,
  formatViews,
  isRange,
  RANGE_LABELS,
  STORY_PARTS,
  type FetchState,
} from "../../../../../web/next/src/lib/viral"

const state = (overrides: Partial<FetchState> = {}): FetchState => ({
  channelsDone: 0,
  channelsTotal: 0,
  current: null,
  error: null,
  failed: 0,
  saved: 0,
  status: "idle",
  ...overrides,
})

describe("formatViews", () => {
  test("shortens big counts the way platforms do", () => {
    expect(formatViews(453)).toBe("453 views")
    expect(formatViews(12_345)).toBe("12.3K views")
    expect(formatViews(1_200_000)).toBe("1.2M views")
    expect(formatViews(1)).toBe("1 view")
  })
})

describe("isRange", () => {
  test("accepts every range the API takes and nothing else", () => {
    for (const [range] of RANGE_LABELS) expect(isRange(range)).toBe(true)
    expect(isRange("1y")).toBe(false)
    expect(isRange(undefined)).toBe(false)
  })
})

describe("STORY_PARTS", () => {
  test("names every field of a story but who wrote it and the transcript", () => {
    const keys: string[] = STORY_PARTS.map(([key]) => key)
    expect(keys.toSorted()).toEqual([
      "hook",
      "payoff",
      "setup",
      "template",
      "titleIdea",
      "whyItWorked",
    ])
  })
})

describe("fetchLine", () => {
  test("says where a running fetch is, without the platform prefix", () => {
    expect(
      fetchLine(
        state({
          channelsDone: 2,
          channelsTotal: 12,
          current: "youtube:@Valkyrae",
          saved: 1,
          status: "running",
        }),
      ),
    ).toBe("Checked 2 of 12 streamers, now @Valkyrae. 1 new clip saved.")
  })

  test("sums up a finished fetch, failures included", () => {
    expect(fetchLine(state({ channelsTotal: 1, failed: 2, saved: 5, status: "done" }))).toBe(
      "Checked 1 streamer. 5 new clips saved, 2 failed.",
    )
  })

  test("points to tracking a streamer when there was nobody to check", () => {
    expect(fetchLine(state({ status: "done" }))).toContain("Track a streamer first")
  })

  test("is empty before any fetch", () => {
    expect(fetchLine(state())).toBe("")
  })
})
