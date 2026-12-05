import { describe, expect, test } from "bun:test"

import {
  ENTRY_LEAD_MS,
  entryStartMs,
  voiceTimes,
} from "../../../../../packages/clipper/src/shorts/render"

describe("voiceTimes", () => {
  test("starts the hook a moment in and ends the closing line a moment before the Short", () => {
    expect(voiceTimes(18_000, 2_500, 2_000)).toEqual({ intro: 300, outro: 15_700 })
  })

  test("leaves out a closing line that would run into the hook", () => {
    expect(voiceTimes(6_000, 3_000, 2_500)).toEqual({ intro: 300, outro: null })
  })

  test("plays a closing line alone when there is no hook", () => {
    expect(voiceTimes(18_000, 0, 2_000)).toEqual({ intro: null, outro: 15_700 })
  })

  test("has nothing to place without a closing line", () => {
    expect(voiceTimes(18_000, 2_500, null)).toEqual({ intro: 300, outro: null })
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
