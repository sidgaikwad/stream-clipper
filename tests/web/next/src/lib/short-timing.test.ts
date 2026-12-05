import { describe, expect, test } from "bun:test"

import {
  autoClipStretch,
  autoEntryStretch,
  clipTime,
  ENTRY_LEAD_MS,
} from "../../../../../web/next/src/lib/short-timing"

describe("autoEntryStretch", () => {
  test("opens a moment before the peak and runs the seconds asked for", () => {
    expect(autoEntryStretch(28_000, 55_000, 8)).toEqual({
      endMs: 28_000 - ENTRY_LEAD_MS + 8_000,
      startMs: 28_000 - ENTRY_LEAD_MS,
    })
  })

  test("starts earlier when the clip ends too soon, and never before the clip", () => {
    expect(autoEntryStretch(53_000, 55_000, 8)).toEqual({ endMs: 55_000, startMs: 47_000 })
    expect(autoEntryStretch(500, 55_000, 8)).toEqual({ endMs: 8_000, startMs: 0 })
    expect(autoEntryStretch(4_000, 6_000, 8)).toEqual({ endMs: 6_000, startMs: 0 })
  })
})

describe("autoClipStretch", () => {
  const clip = { cuts: false, durationMs: 55_000, lengthSeconds: null, peakMs: 30_000 }

  test("plays the whole clip when nothing is asked for", () => {
    expect(autoClipStretch(clip)).toEqual({ endMs: 55_000, startMs: 0 })
  })

  test("keeps about 15 seconds around the moment with fast cuts", () => {
    expect(autoClipStretch({ ...clip, cuts: true })).toEqual({ endMs: 40_000, startMs: 25_000 })
    expect(autoClipStretch({ ...clip, cuts: true, peakMs: 2_000 })).toEqual({
      endMs: 12_000,
      startMs: 0,
    })
  })

  test("holds a typed length around the moment, a third before it", () => {
    expect(autoClipStretch({ ...clip, lengthSeconds: 30 })).toEqual({
      endMs: 50_000,
      startMs: 20_000,
    })
    expect(autoClipStretch({ ...clip, lengthSeconds: 90 })).toEqual({ endMs: 55_000, startMs: 0 })
  })
})

describe("clipTime", () => {
  test("reads to a tenth of a second", () => {
    expect(clipTime(7_500)).toBe("0:07.5")
    expect(clipTime(62_000)).toBe("1:02.0")
    expect(clipTime(59_960)).toBe("1:00.0")
    expect(clipTime(-5)).toBe("0:00.0")
  })
})
