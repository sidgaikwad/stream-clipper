import { describe, expect, test } from "bun:test"

import {
  CLIP_ORDERS,
  clipTitle,
  deleteClipsWarning,
  formatDuration,
  sourceLink,
  spikeLabel,
  toClipOrder,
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

  test("gives the views of a clip added from Viral clips", () => {
    expect(spikeLabel({ signal: "viral", spikeBaseline: 0, spikeValue: 1_234_567 })).toBe(
      "From Viral clips, 1.2M views",
    )
  })
})

describe("sourceLink", () => {
  test("links a VOD clip to its moment in the stream", () => {
    expect(
      sourceLink({ sourceOffsetMs: 1_286_000, sourceUrl: "https://www.youtube.com/watch?v=abc" }),
    ).toEqual({ href: "https://www.youtube.com/watch?v=abc&t=1286s", label: "Source at 21:26" })
  })

  test("links a clip from Viral clips to its original as it is", () => {
    expect(
      sourceLink({ sourceOffsetMs: null, sourceUrl: "https://www.twitch.tv/pokimane/clip/x" }),
    ).toEqual({ href: "https://www.twitch.tv/pokimane/clip/x", label: "Original" })
  })

  test("answers nothing for a live clip", () => {
    expect(sourceLink({ sourceOffsetMs: null, sourceUrl: null })).toBeNull()
  })
})

describe("toClipOrder", () => {
  test("reads each order and falls back to newest", () => {
    expect(toClipOrder("reviewScore-desc")).toEqual({ dir: "desc", sort: "reviewScore" })
    expect(toClipOrder("channelName-asc")).toEqual({ dir: "asc", sort: "channelName" })
    expect(toClipOrder("nonsense")).toEqual({ dir: "desc", sort: "createdAt" })
    expect(new Set(CLIP_ORDERS.map(([key]) => key)).size).toBe(CLIP_ORDERS.length)
  })
})

describe("deleteClipsWarning", () => {
  test("says the videos go", () => {
    expect(deleteClipsWarning(1, 0)).toBe("The video is deleted from disk.")
    expect(deleteClipsWarning(3, 0)).toBe("The videos are deleted from disk.")
  })

  test("warns when some were made into Shorts", () => {
    expect(deleteClipsWarning(1, 1)).toBe(
      "The video is deleted from disk. It was made into a Short: that Short keeps playing, but Suggest title no longer reads its chat.",
    )
    expect(deleteClipsWarning(2, 1)).toBe(
      "The videos are deleted from disk. 1 of them was made into a Short: that Short keeps playing, but Suggest title no longer reads its chat.",
    )
    expect(deleteClipsWarning(5, 2)).toBe(
      "The videos are deleted from disk. 2 of them were made into Shorts: those Shorts keep playing, but Suggest title no longer reads their chat.",
    )
  })
})
