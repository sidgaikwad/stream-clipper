import { describe, expect, test } from "bun:test"

import {
  clipTitle,
  formatDuration,
  sourceLink,
  spikeLabel,
} from "../../../../../web/next/src/lib/clips"

describe("formatDuration", () => {
  test("reads as a player would", () => {
    expect(formatDuration(49_000)).toBe("0:49")
    expect(formatDuration(65_400)).toBe("1:05")
    expect(formatDuration(3_725_000)).toBe("1:02:05")
    expect(formatDuration(-5)).toBe("0:00")
  })
})

describe("clipTitle", () => {
  test("prefers the AI title and falls back to the channel", () => {
    expect(clipTitle({ channelName: "xqc", reviewTitle: "He hit that" })).toBe("He hit that")
    expect(clipTitle({ channelName: "xqc", reviewTitle: null })).toBe("Clip from xqc")
  })
})

describe("spikeLabel", () => {
  test("speaks decibels for audio and a multiple for chat", () => {
    expect(spikeLabel({ signal: "audio", spikeBaseline: -31.2, spikeValue: -19.4 })).toBe(
      "11.8 dB louder than normal",
    )
    expect(spikeLabel({ signal: "chat", spikeBaseline: 12, spikeValue: 58 })).toBe(
      "Chat 4.8x busier than normal",
    )
    expect(spikeLabel({ signal: "chat", spikeBaseline: 0, spikeValue: 20 })).toBe(
      "Chat 20.0x busier than normal",
    )
  })
})

describe("sourceLink", () => {
  test("links a VOD clip to its moment in the stream", () => {
    expect(
      sourceLink({ sourceOffsetMs: 1_286_000, sourceUrl: "https://www.youtube.com/watch?v=abc" }),
    ).toEqual({ href: "https://www.youtube.com/watch?v=abc&t=1286s", label: "Source at 21:26" })
  })

  test("answers nothing for a live clip", () => {
    expect(sourceLink({ sourceOffsetMs: null, sourceUrl: null })).toBeNull()
  })
})
