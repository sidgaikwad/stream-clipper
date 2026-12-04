import { describe, expect, test } from "bun:test"

import {
  aboveChance,
  chatDeviation,
  chatNorm,
  SpikeDetector,
  spikeStrength,
} from "../../../../packages/clipper/src/detector"

const options = {
  baselineMs: 60_000,
  cooldownMs: 30_000,
  minMessages: 5,
  multiplier: 1.2,
  threshold: 4,
  warmupMs: 30_000,
  windowMs: 10_000,
}

const steadyChat = (detector: SpikeDetector, from: number, to: number, everyMs: number) => {
  for (let t = from; t < to; t += everyMs) detector.add(t)
}

describe("SpikeDetector", () => {
  test("ignores steady chat", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 0, 120_000, 1_000)
    expect(detector.check(120_000)).toBeNull()
  })

  test("flags a burst well above the baseline", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 1_000, 110_000, 2_000)
    steadyChat(detector, 110_100, 120_000, 200)
    const spike = detector.check(120_000)
    expect(spike).toMatchObject({ at: 110_000, detectedAt: 120_000, signal: "chat", value: 50 })
    expect(spike!.baseline).toBeCloseTo(5)
  })

  test("waits for warmup", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 10_000, 20_000, 100)
    expect(detector.check(20_000)).toBeNull()
  })

  test("needs a minimum number of messages", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 110_000, 120_000, 2_500)
    expect(detector.check(120_000)).toBeNull()
  })

  test("a busy chat spikes on a modest rise", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 0, 110_000, 50)
    steadyChat(detector, 110_010, 120_000, 37)
    const spike = detector.check(120_000)
    expect(spike).toMatchObject({ baseline: 200, signal: "chat", value: 270 })
    expect(spike!.strength).toBeGreaterThan(4)
  })

  test("a quiet chat spikes on a clear burst, not on a handful of extra messages", () => {
    const burst = new SpikeDetector(0, options)
    steadyChat(burst, 2_500, 110_000, 5_000)
    steadyChat(burst, 110_500, 120_000, 750)
    expect(burst.check(120_000)).toMatchObject({ baseline: 2, value: 13 })

    const handful = new SpikeDetector(0, options)
    steadyChat(handful, 2_500, 110_000, 5_000)
    steadyChat(handful, 110_500, 120_000, 1_100)
    expect(handful.check(120_000)).toBeNull()
  })

  test("a chat that always swings does not spike on its usual swing", () => {
    const detector = new SpikeDetector(0, options)
    for (let window = 0; window < 11; window += 1) {
      const count = window % 2 ? 60 : 20
      steadyChat(detector, window * 10_000 + 1, (window + 1) * 10_000, 10_000 / count)
    }
    steadyChat(detector, 110_001, 120_000, 10_000 / 75)
    expect(detector.check(120_000)).toBeNull()
  })

  test("an earlier burst inside the baseline does not hide the next one", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 500, 110_000, 1_000)
    steadyChat(detector, 70_001, 80_000, 125)
    steadyChat(detector, 110_001, 120_000, 320)
    expect(detector.check(120_000)).toMatchObject({ baseline: 10, value: 32 })
  })

  test("a rise under the multiplier floor is not a spike, however steady the chat", () => {
    const detector = new SpikeDetector(0, { ...options, baselineMs: 60_000 })
    steadyChat(detector, 0, 110_000, 10)
    steadyChat(detector, 110_001, 120_000, 10_000 / 1_150)
    expect(detector.check(120_000)).toBeNull()
  })

  test("does not fire twice within the cooldown", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 110_000, 130_000, 200)
    expect(detector.check(120_000)).not.toBeNull()
    expect(detector.check(130_000)).toBeNull()
  })
})

describe("chatNorm", () => {
  test("reads the middle pace and how far the windows usually sit from it", () => {
    expect(chatNorm([10, 10, 10, 10])).toEqual({ baseline: 10, swing: 0 })
    expect(chatNorm([])).toEqual({ baseline: 0, swing: 0 })
    const jumpy = chatNorm([20, 60, 20, 60, 20, 60])
    expect(jumpy.baseline).toBe(40)
    expect(jumpy.swing).toBeCloseTo(29.65, 1)
  })

  test("is not moved by one earlier burst", () => {
    expect(chatNorm([10, 10, 90, 10, 10, 10])).toEqual({ baseline: 10, swing: 0 })
  })
})

describe("aboveChance", () => {
  test("does not mistake a few messages in a tiny chat for a rare event", () => {
    expect(aboveChance(5, 1)).toBeLessThan(3)
    expect(aboveChance(10, 1)).toBeGreaterThan(4)
  })

  test("matches the plain square-root rule once counts are large", () => {
    expect(aboveChance(270, 200)).toBeCloseTo((270 - 200) / Math.sqrt(200), 0)
    expect(aboveChance(200, 200)).toBe(0)
  })
})

describe("chatDeviation", () => {
  test("holds a steady chat to chance", () => {
    expect(chatDeviation(270, Array(30).fill(200)).strength).toBeCloseTo(4.6, 1)
    expect(chatDeviation(200, Array(30).fill(200)).strength).toBe(0)
  })

  test("holds a jumpy chat to its own swing", () => {
    const { baseline, strength } = chatDeviation(75, [20, 60, 20, 60, 20, 60])
    expect(baseline).toBe(40)
    expect(strength).toBeCloseTo(1.18, 1)
  })
})

describe("spikeStrength", () => {
  const spike = { at: 0, baseline: 10, detectedAt: 10_000, signal: "chat" as const, value: 30 }

  test("uses the spike's own strength, and the raw gap for one saved without it", () => {
    expect(spikeStrength({ ...spike, strength: 6.3 })).toBe(6.3)
    expect(spikeStrength(spike)).toBe(3)
    expect(spikeStrength({ ...spike, baseline: -30, signal: "audio", value: -18 })).toBe(12)
  })
})
