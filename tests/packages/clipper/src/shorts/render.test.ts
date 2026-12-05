import { describe, expect, test } from "bun:test"

import { defaultCutOptions, spanAround } from "../../../../../packages/clipper/src/shorts/cuts"
import {
  ENTRY_LEAD_MS,
  entryStartMs,
  MIN_PICK_MS,
  peakIn,
  pickedSpan,
  VERSUS_LINES_FROM_MS,
  versusLines,
  voiceTimes,
} from "../../../../../packages/clipper/src/shorts/render"
import * as editor from "../../../../../web/next/src/lib/short-timing"

describe("voiceTimes", () => {
  test("starts the hook a moment in and ends the closing line a moment before the Short", () => {
    expect(voiceTimes(18_000, 2_500, 2_000)).toEqual({ intro: 300, outro: 15_700, places: [] })
  })

  test("leaves out a closing line that would run into the hook", () => {
    expect(voiceTimes(6_000, 3_000, 2_500)).toEqual({ intro: 300, outro: null, places: [] })
  })

  test("plays a closing line alone when there is no hook", () => {
    expect(voiceTimes(18_000, 0, 2_000)).toEqual({ intro: null, outro: 15_700, places: [] })
  })

  test("has nothing to place without a closing line", () => {
    expect(voiceTimes(18_000, 2_500, null)).toEqual({ intro: 300, outro: null, places: [] })
  })

  test("reads each place's line a moment into its part of the countdown", () => {
    const places = [
      { endMs: 16_000, lengthMs: 2_000, startMs: 8_000 },
      { endMs: 24_000, lengthMs: 2_200, startMs: 16_000 },
    ]
    expect(voiceTimes(24_000, 2_500, 2_000, places)).toEqual({
      intro: 300,
      outro: 21_700,
      places: [8_300, 16_300],
    })
  })

  test("holds a place's line until the line before it is done", () => {
    const places = [{ endMs: 6_000, lengthMs: 2_000, startMs: 3_000 }]
    expect(voiceTimes(6_000, 3_000, null, places).places).toEqual([3_600])
  })

  test("leaves out a place's line that would run into the next part", () => {
    const places = [
      { endMs: 6_000, lengthMs: 3_000, startMs: 3_000 },
      { endMs: 9_000, lengthMs: 2_000, startMs: 6_000 },
    ]
    expect(voiceTimes(9_000, 2_500, null, places).places).toEqual([null, 6_300])
  })

  test("times the closing line from the last line read, so it never runs into a place", () => {
    const places = [{ endMs: 8_000, lengthMs: 2_500, startMs: 4_000 }]
    expect(voiceTimes(8_000, 2_000, 2_000, places)).toEqual({
      intro: 300,
      outro: null,
      places: [4_300],
    })
  })
})

describe("entryStartMs", () => {
  test("opens a countdown place a moment before its peak", () => {
    expect(entryStartMs(28_000, 50_000, 8_000)).toBe(28_000 - ENTRY_LEAD_MS)
  })

  test("starts earlier when the clip ends before the place is filled", () => {
    expect(entryStartMs(28_000, 32_000, 8_000)).toBe(24_000)
  })

  test("never starts before the clip", () => {
    expect(entryStartMs(1_000, 50_000, 8_000)).toBe(0)
    expect(entryStartMs(28_000, 5_000, 5_000)).toBe(0)
  })
})

describe("versusLines", () => {
  test("reads the top's line then the bottom's, both from once the reactions have landed", () => {
    const parts = versusLines([" Watch him up top ", "And her"], 12_000)
    expect(parts).toEqual([
      { endMs: 12_000, label: "the top", startMs: VERSUS_LINES_FROM_MS, text: "Watch him up top" },
      { endMs: 12_000, label: "the bottom", startMs: VERSUS_LINES_FROM_MS, text: "And her" },
    ])
    const times = voiceTimes(
      12_000,
      2_000,
      null,
      parts.map((part) => ({ ...part, lengthMs: 1_500 })),
    )
    expect(times.places[0]).toBe(VERSUS_LINES_FROM_MS + 300)
    expect(times.places[1]).toBe(VERSUS_LINES_FROM_MS + 300 + 1_500 + 300)
  })

  test("leaves out a side's line that would run past the end", () => {
    const parts = versusLines(["Top", "Bottom"], 8_000)
    const times = voiceTimes(
      8_000,
      2_000,
      null,
      parts.map((part) => ({ ...part, lengthMs: 1_500 })),
    )
    expect(times.places[1]).toBeNull()
  })

  test("skips an empty side and ignores lines past the two sides", () => {
    expect(versusLines(["", "Bottom", "extra"], 12_000).map((part) => part.label)).toEqual([
      "the bottom",
    ])
  })
})

describe("pickedSpan", () => {
  test("keeps a stretch picked by hand as it is when it fits the clip", () => {
    expect(pickedSpan(55_000, 12_000, 20_500)).toEqual({ endMs: 20_500, startMs: 12_000 })
  })

  test("holds it inside the clip", () => {
    expect(pickedSpan(55_000, -2_000, 70_000)).toEqual({ endMs: 55_000, startMs: 0 })
    expect(pickedSpan(55_000, 60_000, 62_000)).toEqual({ endMs: 55_000, startMs: 54_000 })
  })

  test("never runs shorter than the least a stretch may", () => {
    expect(pickedSpan(55_000, 10_000, 10_200)).toEqual({
      endMs: 10_000 + MIN_PICK_MS,
      startMs: 10_000,
    })
  })
})

describe("peakIn", () => {
  const loudness = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((second) => ({
    at: second * 1000,
    db: second === 3 ? -10 : second === 8 ? -12 : -30,
  }))

  test("is the clip's own peak when the stretch holds it", () => {
    expect(peakIn(loudness, 3_000, { endMs: 6_000, startMs: 2_000 })).toBe(1_000)
  })

  test("is the stretch's loudest second when the peak is outside it", () => {
    expect(peakIn(loudness, 3_000, { endMs: 10_000, startMs: 6_000 })).toBe(2_000)
  })

  test("is the stretch's start when there is nothing to hear in it", () => {
    expect(peakIn([], 3_000, { endMs: 10_000, startMs: 6_000 })).toBe(0)
  })
})

describe("the Shorts editor's copy of the render's timing", () => {
  test("matches the render's own numbers", () => {
    expect(editor.ENTRY_LEAD_MS).toBe(ENTRY_LEAD_MS)
    expect(editor.CUT_LEAD_MS).toBe(defaultCutOptions.leadMs)
    expect(editor.CUT_TAIL_MS).toBe(defaultCutOptions.tailMs)
    expect(editor.MIN_PICK_MS).toBe(MIN_PICK_MS)
  })

  test("shades the stretch the render plays", () => {
    for (const [peak, duration, seconds] of [
      [28_000, 55_000, 8],
      [1_000, 55_000, 8],
      [53_000, 55_000, 8],
      [10_000, 6_000, 8],
    ] as const) {
      const stretch = editor.autoEntryStretch(peak, duration, seconds)
      const length = Math.min(seconds * 1000, duration)
      expect(stretch.startMs).toBe(entryStartMs(peak, duration, length))
      expect(stretch.endMs - stretch.startMs).toBe(length)
    }
    const typed = { cuts: false, durationMs: 55_000, lengthSeconds: 30, peakMs: 30_000 }
    expect(editor.autoClipStretch(typed)).toEqual(spanAround(55_000, 30_000, 30_000))
    for (const [start, end] of [
      [12_000, 20_500],
      [-2_000, 70_000],
      [60_000, 62_000],
      [10_000, 10_200],
    ] as const) {
      expect(editor.pickedStretch(55_000, start, end)).toEqual(pickedSpan(55_000, start, end))
    }
  })
})
