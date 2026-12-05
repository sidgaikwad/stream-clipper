import { describe, expect, test } from "bun:test"

import {
  channelInput,
  channelLabel,
  DEFAULT_MIN_VIEWS,
  fetchLine,
  formatViews,
  isRange,
  MIN_VIEWS_LABELS,
  RANGE_LABELS,
  spokenHook,
  voiceLine,
  STORY_PARTS,
  toMinViews,
  toViralOrder,
  VIRAL_ORDERS,
  type FetchState,
} from "../../../../../web/next/src/lib/viral"

const state = (overrides: Partial<FetchState> = {}): FetchState => ({
  added: false,
  channel: null,
  channelsDone: 0,
  channelsTotal: 0,
  current: null,
  error: null,
  failed: 0,
  saved: 0,
  skipped: 0,
  status: "idle",
  ...overrides,
})

describe("spokenHook", () => {
  test("takes the spoken line a hook quotes, in straight or curly quotes", () => {
    expect(spokenHook('Opens mid-argument: "I am not wrong about this."')).toBe(
      "I am not wrong about this",
    )
    expect(spokenHook("He yells \u201Cthat is not possible!\u201D as it lands")).toBe(
      "that is not possible!",
    )
  })

  test("gives nothing for a description, or a quote too short or too long for the screen", () => {
    expect(spokenHook("Opens mid-clutch with chat already screaming.")).toBe("")
    expect(spokenHook('Opens on: "no way"')).toBe("")
    expect(spokenHook('Opens on: "so I was walking down the street and then this happened"')).toBe(
      "",
    )
    expect(spokenHook("")).toBe("")
  })
})

describe("voiceLine", () => {
  test("reads a short description as it is, without its timestamp or quote marks", () => {
    expect(voiceLine("Down to one life, everyone watching.")).toBe(
      "Down to one life, everyone watching.",
    )
    expect(voiceLine("At 0:24, the replay proves her right and chat explodes.")).toBe(
      "The replay proves her right and chat explodes.",
    )
    expect(voiceLine('The shot lands around 0:31 and she screams "no way".')).toBe(
      "The shot lands and she screams no way.",
    )
  })

  test("keeps the first sentence, cut back to whole phrases that fit in ten words", () => {
    expect(
      voiceLine(
        "Chat doubts her, so she pulls up the replay frame by frame to prove it. Then it lands.",
      ),
    ).toBe("Chat doubts her")
  })

  test("gives nothing when even the first phrase is too long to read in time", () => {
    expect(
      voiceLine(
        "She keeps insisting that she was right about the map the whole time while chat argues",
      ),
    ).toBe("")
    expect(voiceLine("Ends.")).toBe("")
    expect(voiceLine("")).toBe("")
  })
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

describe("fetchLine when stopped or leaving clips out", () => {
  test("says where a stopped fetch got to and how to go on", () => {
    expect(
      fetchLine(state({ channelsDone: 3, channelsTotal: 12, saved: 7, status: "stopped" })),
    ).toBe(
      "Stopped after 3 of 12 streamers. 7 new clips saved. Fetch again to pick up where it stopped.",
    )
  })

  test("counts the clips under the views floor", () => {
    expect(fetchLine(state({ channelsTotal: 2, saved: 1, skipped: 4, status: "done" }))).toBe(
      "Checked 2 streamers. 1 new clip saved, 4 under the views floor left out.",
    )
  })
})

describe("fetchLine for one streamer", () => {
  const speed = { name: "ishowspeed", platform: "twitch" } as const

  test("names who it is checking and says when it added them paused", () => {
    const running = state({ added: true, channel: speed, channelsTotal: 1, status: "running" })
    expect(fetchLine(running)).toBe(
      "Checking ishowspeed on Twitch. 0 new clips saved. Added to your streamers, paused, so they are not recorded.",
    )
  })

  test("sums up a finished or stopped fetch of one streamer", () => {
    const done = state({ channel: speed, channelsDone: 1, saved: 3, skipped: 2, status: "done" })
    expect(fetchLine(done)).toBe(
      "Checked ishowspeed on Twitch. 3 new clips saved, 2 under the views floor left out.",
    )
    expect(fetchLine(state({ channel: speed, saved: 1, status: "stopped" }))).toBe(
      "Stopped checking ishowspeed on Twitch. 1 new clip saved. Fetch again to pick up where it stopped.",
    )
  })
})

describe("channelLabel and channelInput", () => {
  test("name a streamer with their platform, and fill the box the way the API reads it", () => {
    const valkyrae = { name: "@Valkyrae", platform: "youtube" } as const
    expect(channelLabel(valkyrae)).toBe("@Valkyrae on YouTube")
    expect(channelInput(valkyrae)).toBe("youtube:@Valkyrae")
    expect(channelInput({ name: "xqc", platform: "kick" })).toBe("kick:xqc")
  })
})

describe("views floor", () => {
  test("starts at 10K, one of the choices", () => {
    expect(DEFAULT_MIN_VIEWS).toBe(10_000)
    expect(MIN_VIEWS_LABELS.map(([floor]) => floor)).toContain(DEFAULT_MIN_VIEWS)
  })

  test("reads a choice back and falls back to the default for anything else", () => {
    expect(toMinViews("50000")).toBe(50_000)
    expect(toMinViews("0")).toBe(0)
    expect(toMinViews("123")).toBe(DEFAULT_MIN_VIEWS)
  })
})

describe("toViralOrder", () => {
  test("reads each order and falls back to most viewed", () => {
    expect(toViralOrder("createdAt-asc")).toEqual({ dir: "asc", sort: "createdAt" })
    expect(toViralOrder("nonsense")).toEqual({ dir: "desc", sort: "views" })
    expect(new Set(VIRAL_ORDERS.map(([key]) => key)).size).toBe(VIRAL_ORDERS.length)
  })
})
