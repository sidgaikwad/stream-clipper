import { describe, expect, test } from "bun:test"

import type { Spike } from "../../../../packages/clipper/src/detector"
import {
  audioSpikes,
  chatSpikes,
  fillPeaks,
  pickBest,
  selectPeaks,
} from "../../../../packages/clipper/src/vod"

const options = {
  baselineMs: 60_000,
  cooldownMs: 30_000,
  minMessages: 5,
  multiplier: 1.2,
  threshold: 3,
  warmupMs: 30_000,
  windowMs: 10_000,
}

const message = (at: number) => ({ at, text: "W", user: "viewer" })

describe("chatSpikes", () => {
  test("finds bursts in a chat replay by video offset", () => {
    const steady = Array.from({ length: 150 }, (_, i) => message(i * 2_000))
    const burst = Array.from({ length: 60 }, (_, i) => message(200_100 + i * 150))
    const spikes = chatSpikes([...burst, ...steady], 300_000, options)
    expect(spikes).toHaveLength(1)
    expect(spikes[0]).toMatchObject({ signal: "chat" })
    expect(spikes[0]!.at).toBeGreaterThanOrEqual(190_000)
    expect(spikes[0]!.at).toBeLessThanOrEqual(210_000)
  })
})

describe("chatSpikes and raids", () => {
  test("leaves out a burst that is a raid's flood", () => {
    const steady = Array.from({ length: 150 }, (_, i) => message(i * 2_000))
    const flood = Array.from({ length: 60 }, (_, i) => ({
      at: 200_100 + i * 150,
      text: i % 6 === 0 ? "CURVY RAID" : "curvyeBlush",
      user: "raider",
    }))
    expect(chatSpikes([...flood, ...steady], 300_000, options)).toHaveLength(0)
  })
})

describe("chatSpikes on a busy chat", () => {
  test("finds a modest rise the old three-times rule could never reach", () => {
    const steady = Array.from({ length: 6_000 }, (_, i) => message(i * 50))
    const extra = Array.from({ length: 70 }, (_, i) => message(200_000 + i * 140))
    const spikes = chatSpikes([...steady, ...extra], 300_000, options)
    expect(spikes).toHaveLength(1)
    expect(spikes[0]!.value / spikes[0]!.baseline).toBeLessThan(1.5)
    expect(spikes[0]!.strength).toBeGreaterThan(3)
  })
})

describe("fillPeaks", () => {
  const spike = (at: number, signal: "audio" | "chat", strength: number): Spike => ({
    at,
    baseline: 0,
    detectedAt: at + 10_000,
    signal,
    strength,
    value: 0,
  })

  test("tops up with the strongest extra moments, in time order", () => {
    const filled = fillPeaks(
      [spike(100_000, "chat", 5)],
      [spike(300_000, "audio", 6), spike(200_000, "audio", 9), spike(400_000, "audio", 7)],
      3,
      30_000,
    )
    expect(filled.map((s) => s.at)).toEqual([100_000, 200_000, 400_000])
  })

  test("skips a moment that sits on one already chosen, and never drops a chosen one", () => {
    const chosen = [spike(100_000, "chat", 1)]
    const filled = fillPeaks(chosen, [spike(110_000, "audio", 50)], 2, 30_000)
    expect(filled).toEqual(chosen)
    expect(fillPeaks(chosen, [spike(200_000, "audio", 50)], 1, 30_000)).toEqual(chosen)
  })
})

describe("pickBest", () => {
  test("keeps the strongest spikes in time order", () => {
    const spike = (at: number, value: number): Spike => ({
      at,
      baseline: 10,
      detectedAt: at + 10_000,
      signal: "chat",
      value,
    })
    const best = pickBest([spike(100, 20), spike(200, 90), spike(300, 50), spike(400, 10)], 2)
    expect(best.map((s) => s.at)).toEqual([200, 300])
  })
})

describe("audioSpikes", () => {
  test("finds the loudest burst against the running median", () => {
    const levels = [...Array(120).fill(-30), ...Array(6).fill(-18), ...Array(60).fill(-30)]
    const samples = levels.map((db, i) => ({ at: i * 1000, db }))
    const spikes = audioSpikes(samples, {
      baselineMs: 60_000,
      cooldownMs: 30_000,
      minDb: -40,
      thresholdDb: 4,
      warmupMs: 30_000,
      windowMs: 4_000,
    })
    expect(spikes).toHaveLength(1)
    expect(spikes[0]).toMatchObject({ baseline: -30, signal: "audio", value: -18 })
  })
})

describe("selectPeaks", () => {
  test("keeps the strongest candidate in each neighborhood", () => {
    const candidate = (at: number, value: number): Spike => ({
      at,
      baseline: 10,
      detectedAt: at + 10_000,
      signal: "chat",
      value,
    })
    const peaks = selectPeaks(
      [candidate(0, 30), candidate(2_000, 50), candidate(4_000, 40), candidate(60_000, 25)],
      30_000,
    )
    expect(peaks.map((p) => p.at)).toEqual([2_000, 60_000])
  })
})
