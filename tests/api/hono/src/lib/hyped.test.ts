import { describe, expect, test } from "bun:test"

import {
  HYPED_STRENGTH,
  hypedTitle,
  hypeStrength,
  notHyped,
  sameDay,
  SETTLE_MS,
} from "../../../../../api/hono/src/lib/hyped"

const started = 1_000_000
const later = started + SETTLE_MS + 60_000

const chat = (strength: number, baseline = 10, at = later) => ({
  at,
  baseline,
  detectedAt: at + 10_000,
  signal: "chat" as const,
  strength,
  value: 118,
})

const audio = (gapDb: number) => ({
  at: later,
  baseline: -30,
  detectedAt: later + 4_000,
  signal: "audio" as const,
  value: -30 + gapDb,
})

describe("notHyped", () => {
  test("takes a chat spike at the bar, well into the recording, with chat already talking", () => {
    expect(notHyped(chat(HYPED_STRENGTH), started)).toBeNull()
    expect(notHyped(chat(10.4), started)).toBeNull()
  })

  test("leaves an ordinary spike to the clip library", () => {
    expect(notHyped(chat(7.8), started)).toBe("chat did not go far enough")
    expect(notHyped({ ...chat(9), strength: undefined }, started)).toBe(
      "chat did not go far enough",
    )
  })

  test("skips a chat that went from silence to busy", () => {
    expect(notHyped(chat(24.6, 0), started)).toBe("chat was silent before it")
  })

  test("skips the first minutes of a recording, and a recording it does not know the start of", () => {
    expect(notHyped(chat(12, 10, started + 60_000), started)).toBe(
      "too soon after the recording started",
    )
    expect(notHyped(chat(12), null)).toBe("too soon after the recording started")
  })

  test("holds an audio spike to its own bar in decibels", () => {
    expect(notHyped(audio(16), started)).toBeNull()
    expect(notHyped(audio(12.1), started)).toBe("not loud enough")
  })
})

describe("hypeStrength", () => {
  test("is chat swings for chat and decibels for audio, to one decimal", () => {
    expect(hypeStrength(chat(10.40642886))).toBe(10.4)
    expect(hypeStrength(audio(16.26))).toBe(16.3)
  })
})

describe("hypedTitle", () => {
  test("uses the AI's title when the clip has one", () => {
    expect(hypedTitle("zackrawrr", " Zack loses it ")).toBe("Zack loses it")
  })

  test("builds one from the streamer otherwise", () => {
    expect(hypedTitle("@ishowspeed", null)).toBe("ishowspeed's chat went crazy")
    expect(hypedTitle("zackrawrr", "  ")).toBe("zackrawrr's chat went crazy")
  })
})

describe("sameDay", () => {
  test("compares calendar days on this machine's clock", () => {
    expect(sameDay(new Date(2026, 11, 5, 0, 1), new Date(2026, 11, 5, 23, 59))).toBe(true)
    expect(sameDay(new Date(2026, 11, 4, 23, 59), new Date(2026, 11, 5, 0, 1))).toBe(false)
  })
})
