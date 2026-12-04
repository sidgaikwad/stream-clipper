import { describe, expect, test } from "bun:test"

import {
  clipPath,
  clipValues,
  expiredClips,
  parseRange,
  retentionCutoff,
} from "../../../../../api/hono/src/lib/clips"

const spike = {
  at: 1_000_000,
  baseline: 10,
  detectedAt: 1_010_000,
  signal: "chat" as const,
  value: 45,
}

const live = {
  fileKey: "twitch-xqc/2026-11-03_14-22-05/clip.mp4",
  meta: {
    channel: "xqc",
    chat: [],
    file: "/anywhere/clip.mp4",
    from: 970_000,
    platform: "twitch" as const,
    review: { reason: "Chat erupts.", score: 8, title: "He hit that" },
    spike,
    to: 1_025_000,
  },
  savedAt: 5_000_000,
}

describe("clipValues", () => {
  test("maps a live clip, linked to its tracked channel", () => {
    const values = clipValues("user-1", new Map([["twitch:xqc", "channel-1"]]), live)
    expect(values).toMatchObject({
      channelId: "channel-1",
      channelName: "xqc",
      durationMs: 55_000,
      fileKey: live.fileKey,
      reviewScore: 8,
      reviewTitle: "He hit that",
      signal: "chat",
      sourceOffsetMs: null,
      sourceUrl: null,
      userId: "user-1",
    })
    expect(values.createdAt).toEqual(new Date(1_025_000))
    expect(values.startedAt).toEqual(new Date(970_000))
  })

  test("maps an unrated VOD clip by its offset and the time it was saved", () => {
    const values = clipValues("user-1", new Map(), {
      ...live,
      meta: {
        ...live.meta,
        review: null,
        vod: { id: "abc", title: "Stream", url: "https://youtu.be/abc" },
      },
    })
    expect(values).toMatchObject({
      channelId: null,
      reviewReason: null,
      reviewScore: null,
      reviewTitle: null,
      sourceOffsetMs: 970_000,
      sourceUrl: "https://youtu.be/abc",
      startedAt: null,
    })
    expect(values.createdAt).toEqual(new Date(5_000_000))
  })
})

describe("clipPath", () => {
  test("resolves a key under the root", () => {
    expect(clipPath("/clips", "kick-xqc/a/clip.mp4")).toBe("/clips/kick-xqc/a/clip.mp4")
  })

  test("refuses a key that leaves the root", () => {
    expect(clipPath("/clips", "../secrets/clip.mp4")).toBeNull()
    expect(clipPath("/clips", "/etc/passwd")).toBeNull()
    expect(clipPath("/clips", "../clips-other/clip.mp4")).toBeNull()
  })
})

describe("parseRange", () => {
  test("reads closed, open-ended and suffix ranges", () => {
    expect(parseRange("bytes=0-99", 1000)).toEqual({ end: 99, start: 0 })
    expect(parseRange("bytes=500-", 1000)).toEqual({ end: 999, start: 500 })
    expect(parseRange("bytes=-200", 1000)).toEqual({ end: 999, start: 800 })
    expect(parseRange("bytes=900-5000", 1000)).toEqual({ end: 999, start: 900 })
  })

  test("answers the whole file when there is no usable header", () => {
    expect(parseRange(undefined, 1000)).toBeNull()
    expect(parseRange("bytes=0-10,20-30", 1000)).toBeNull()
    expect(parseRange("bytes=-", 1000)).toBeNull()
  })

  test("flags a range past the end", () => {
    expect(parseRange("bytes=1000-", 1000)).toBe("unsatisfiable")
    expect(parseRange("bytes=50-10", 1000)).toBe("unsatisfiable")
  })
})

describe("retentionCutoff", () => {
  test("goes back the given number of days", () => {
    expect(retentionCutoff(10 * 86_400_000, 7)).toBe(3 * 86_400_000)
  })

  test("keeps every clip at zero days", () => {
    expect(retentionCutoff(10 * 86_400_000, 0)).toBeNull()
  })
})

describe("expiredClips", () => {
  const old = { fileKey: "twitch-xqc/2026-11-01_10-00-00/clip.mp4", savedAt: 100 }
  const fresh = { fileKey: "twitch-xqc/2026-12-05_10-00-00/clip.mp4", savedAt: 900 }

  test("picks the clips saved before the cutoff", () => {
    expect(expiredClips([old, fresh], [], new Set(), 500)).toEqual([old.fileKey])
  })

  test("keeps a clip any owner made a Short from", () => {
    const rows = [
      { fileKey: old.fileKey, id: "row-1" },
      { fileKey: old.fileKey, id: "row-2" },
    ]
    expect(expiredClips([old], rows, new Set(["row-2"]), 500)).toEqual([])
    expect(expiredClips([old], rows, new Set(["row-3"]), 500)).toEqual([old.fileKey])
  })

  test("deletes a clip with no rows, one only ever on disk", () => {
    expect(expiredClips([old], [], new Set(["row-1"]), 500)).toEqual([old.fileKey])
  })
})
