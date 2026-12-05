import { describe, expect, test } from "bun:test"

import {
  aboveChance,
  chatDeviation,
  chatNorm,
  chatOnset,
  defaultDetectorOptions,
  heldByRaid,
  isChatSpike,
  isRaidMessage,
  isRaidSpike,
  RAID_HOLD_MS,
  raidStarts,
  SpikeDetector,
  spikeOnset,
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

const every = (from: number, to: number, everyMs: number) =>
  Array.from({ length: Math.ceil((to - from) / everyMs) }, (_, i) => from + i * everyMs)

// Feeds chat to the detector as it arrives and checks every 2 seconds, as the live watcher does, returning the spikes it fires.
const live = (detector: SpikeDetector, times: number[], from: number, to: number) => {
  const spikes = []
  let next = 0
  for (let now = from; now <= to; now += 2_000) {
    while (next < times.length && times[next]! <= now) detector.add(times[next++]!)
    const spike = detector.check(now)
    if (spike) spikes.push(spike)
  }
  return spikes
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
    const sensitive = { ...options, threshold: 1.5 }
    const four = new SpikeDetector(0, sensitive)
    steadyChat(four, 500, 110_000, 10_000)
    steadyChat(four, 110_500, 120_000, 2_500)
    expect(four.check(120_000)).toBeNull()

    const five = new SpikeDetector(0, sensitive)
    steadyChat(five, 500, 110_000, 10_000)
    steadyChat(five, 110_500, 120_000, 2_000)
    expect(five.check(120_000)).toMatchObject({ baseline: 1, value: 5 })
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
    steadyChat(detector, 500, 110_000, 1_000)
    steadyChat(detector, 110_000, 130_000, 200)
    expect(detector.check(120_000)).not.toBeNull()
    expect(detector.check(130_000)).toBeNull()
  })

  test("learns a chat from its first message, so a chat reader that connects late is not a spike", () => {
    const detector = new SpikeDetector(0, defaultDetectorOptions)
    const late = [...every(118_000, 120_000, 12), ...every(120_000, 700_000, 200)]
    expect(live(detector, late, 0, 700_000)).toEqual([])
    expect(live(detector, every(700_001, 710_000, 80), 702_000, 710_000)).toMatchObject([
      { baseline: 50, signal: "chat" },
    ])
  })

  test("a mostly silent chat has no pace to spike from", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 1_000, 110_000, 25_000)
    steadyChat(detector, 110_500, 120_000, 800)
    expect(detector.check(120_000)).toBeNull()
  })

  test("restarting forgets the chat before it and warms up again, as when a stream goes live", () => {
    const offline = () => {
      const detector = new SpikeDetector(0, options)
      steadyChat(detector, 1_000, 300_000, 4_000)
      return detector
    }
    const streaming = every(300_001, 400_000, 125)
    expect(live(offline(), streaming, 300_000, 400_000)).not.toEqual([])

    const restarted = offline()
    restarted.restart(300_000)
    expect(live(restarted, streaming, 300_000, 400_000)).toEqual([])
    expect(live(restarted, every(400_001, 410_000, 40), 402_000, 410_000)).toMatchObject([
      { baseline: 80, signal: "chat" },
    ])
  })
})

// Every chat spike the live recorder cut from Twitch on 2026-12-05, as [channel, time, baseline, strength, messages]. Those against a baseline of 0 came from a chat reader that connected about two minutes late, or a stream that had just started, and their clips were empty or showed nothing.
const realSpikes: [string, string, number, number, number][] = [
  ["hasanabi", "01-01-50", 0, 24.64, 167],
  ["hasanabi", "01-03-20", 0, 16.02, 74],
  ["hasanabi", "01-06-02", 48, 5.24, 223],
  ["hasanabi", "01-26-09", 39, 4.38, 117],
  ["loltyler1", "00-56-21", 4.5, 4.83, 21],
  ["loltyler1", "01-02-14", 0, 19.1, 103],
  ["loltyler1", "01-03-46", 0, 4.2, 7],
  ["loltyler1", "01-09-34", 3, 4.89, 18],
  ["loltyler1", "01-11-20", 4, 4.15, 17],
  ["loltyler1", "01-13-18", 4.5, 4.45, 21],
  ["loltyler1", "01-20-40", 9, 4.49, 29],
  ["loltyler1", "01-24-59", 6, 4.04, 24],
  ["loltyler1", "01-31-51", 5.5, 4.61, 22],
  ["nickmercs", "01-02-54", 0, 13.11, 51],
  ["nickmercs", "01-05-38", 0, 4.2, 7],
  ["nickmercs", "01-13-26", 3, 4.41, 16],
  ["nickmercs", "01-24-05", 2, 4.04, 14],
  ["plaqueboymax", "01-27-29", 0, 11.16, 38],
  ["plaqueboymax", "01-30-27", 25.5, 4, 79],
  ["sodapoppin", "01-02-54", 0, 7.57, 19],
  ["sodapoppin", "01-04-32", 0, 5.21, 10],
  ["sodapoppin", "01-11-10", 8.5, 5.73, 34],
  ["sodapoppin", "01-21-58", 12, 4.38, 38],
  ["sodapoppin", "01-24-37", 10.5, 4.87, 43],
  ["sodapoppin", "01-32-31", 9, 5.6, 34],
  ["sodapoppin", "01-34-01", 9, 7.04, 43],
  ["timthetatman", "01-02-16", 0, 7.8, 20],
  ["timthetatman", "01-09-06", 3, 4.66, 17],
  ["zackrawrr", "00-13-59", 10, 10.4, 118],
  ["zackrawrr", "00-28-42", 23, 4.38, 49],
  ["zackrawrr", "00-35-33", 18, 5.12, 56],
  ["zackrawrr", "00-42-17", 25.5, 5.33, 69],
  ["zackrawrr", "00-47-00", 22, 6.2, 61],
  ["zackrawrr", "00-55-14", 15, 4.54, 38],
  ["zackrawrr", "01-03-36", 0, 17.47, 87],
  ["zackrawrr", "01-05-06", 0, 13.65, 55],
  ["zackrawrr", "01-21-56", 18.5, 5.02, 52],
  ["zackrawrr", "01-29-27", 25, 4.72, 81],
  ["zackrawrr", "01-31-01", 25, 4.43, 71],
  ["zackrawrr", "01-32-31", 33.5, 5.77, 149],
]

describe("isChatSpike on real clips", () => {
  const fires = ([, , baseline, strength, messages]: (typeof realSpikes)[number]) =>
    isChatSpike(messages, { baseline, strength }, defaultDetectorOptions)

  test("drops every spike against a silent chat and keeps every other one", () => {
    const dropped = realSpikes.filter((spike) => !fires(spike))
    expect(dropped.map(([channel, at]) => `${channel} ${at}`)).toEqual([
      "hasanabi 01-01-50",
      "hasanabi 01-03-20",
      "loltyler1 01-02-14",
      "loltyler1 01-03-46",
      "nickmercs 01-02-54",
      "nickmercs 01-05-38",
      "plaqueboymax 01-27-29",
      "sodapoppin 01-02-54",
      "sodapoppin 01-04-32",
      "timthetatman 01-02-16",
      "zackrawrr 01-03-36",
      "zackrawrr 01-05-06",
    ])
    expect(dropped.every(([, , baseline]) => baseline === 0)).toBe(true)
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

// Message times, in seconds into a clip, from two real clutch clips whose spike window opened 30 seconds in.
const goatClip = [
  3.7, 10, 10.1, 14, 16.7, 19.3, 22.5, 22.6, 29.9, 33.3, 35.2, 36, 36, 37.1, 37.5, 38.6, 38.7, 38.8,
  39.1, 39.7, 41.1,
]
const clutchClip = [7.7, 13.4, 15.1, 28, 29.5, 30.1, 31.9, 33.5, 33.6, 33.6, 35, 36.6, 38.1, 38.1]
const ms = (seconds: number[]) => seconds.map((second) => second * 1000)
const spikeAt30 = { at: 30_000, detectedAt: 40_000, from: 0 }

describe("chatOnset", () => {
  test("finds the first message of the burst chat reacted with, not where the spike window opened", () => {
    expect(chatOnset(ms(goatClip), spikeAt30)).toBe(33_300)
    expect(chatOnset(ms(clutchClip), spikeAt30)).toBe(28_000)
  })

  test("asks more of a busy chat before it calls a run a burst", () => {
    const run = [26_000, 26_200, 26_400, 26_600, 26_800, 27_000, 27_200, 27_400, 27_600, 27_800]
    const busy = Array.from({ length: 40 }, (_, index) => index * 500)
    expect(chatOnset([...busy, ...run], spikeAt30)).toBeNull()
    expect(chatOnset([5_000, 12_000, ...run], spikeAt30)).toBe(26_000)
  })

  test("is null when chat never bunches up near the spike", () => {
    expect(chatOnset(ms([5, 12, 25, 31, 39, 47]), spikeAt30)).toBeNull()
    expect(chatOnset([], spikeAt30)).toBeNull()
  })
})

describe("spikeOnset", () => {
  test("reads the burst from the messages saved with a clip, in their own clock", () => {
    const chat = ms(clutchClip).map((at) => ({ at: 1_000_000 + at, text: "W" }))
    expect(spikeOnset(chat, { at: 1_030_000, detectedAt: 1_040_000 }, 1_000_000)).toBe(1_028_000)
    expect(spikeOnset(chat, { at: 1_030_000 }, 1_000_000)).toBe(1_028_000)
    expect(spikeOnset([], { at: 1_030_000 }, 1_000_000)).toBeNull()
  })
})

describe("isRaidMessage", () => {
  test("knows a raid arriving", () => {
    for (const text of [
      "milksooda just raided the channel with 1200 viewers",
      "welcome raiders groupHug",
      "CURVY RAID curvyeBlush curvyeBlush",
      "CURVYYY RAIIDDDD",
      "curvy raid!!!!",
    ]) {
      expect(isRaidMessage(text)).toBe(true)
    }
  })

  test("leaves talk about raids in a game alone", () => {
    for (const text of [
      "back to being a raid puller",
      "@TimTheTatman Do you think its essential to have .5 set for raiding?",
      "Tim the goat scump wants to join the guild for the raids",
      "W",
    ]) {
      expect(isRaidMessage(text)).toBe(false)
    }
  })
})

describe("raidStarts and heldByRaid", () => {
  test("a raid starts at the first of two raid messages close together, and one is enough only with a partner", () => {
    expect(raidStarts([31_900, 33_500, 41_200])).toEqual([31_900])
    expect(raidStarts([31_900])).toEqual([])
    expect(
      raidStarts([10_000, 20_000, 10_000 + RAID_HOLD_MS + 5_000, 10_000 + RAID_HOLD_MS + 9_000]),
    ).toEqual([10_000, 10_000 + RAID_HOLD_MS + 5_000])
  })

  test("holds a window that the raid's flood covers, including the greetings just before it is named", () => {
    expect(heldByRaid(30_000, 40_000, [31_900])).toBe(true)
    expect(heldByRaid(20_000, 30_000, [35_000])).toBe(true)
    expect(heldByRaid(150_000, 160_000, [31_900])).toBe(false)
    expect(heldByRaid(0, 10_000, [31_900])).toBe(false)
  })

  test("tells a saved raid spike from a clutch", () => {
    const raid = [
      { at: 31_900, text: "CURVY RAID curvyeBlush" },
      { at: 33_500, text: "Curvy RAID KPOPlove raeHi" },
      { at: 33_600, text: "welcome raiders groupHug" },
    ]
    expect(isRaidSpike(raid, { at: 30_000, detectedAt: 40_000 })).toBe(true)
    const clutch = ms(clutchClip).map((at) => ({ at, text: "CLUTCH QUEEN MUGA" }))
    expect(isRaidSpike(clutch, { at: 30_000, detectedAt: 40_000 })).toBe(false)
  })
})

describe("SpikeDetector and raids", () => {
  const flood = (detector: SpikeDetector, from: number, text: (index: number) => string) => {
    for (let index = 0; index < 30; index += 1) detector.add(from + index * 300, text(index))
  }

  test("calls no spike on a raid's flood, from the raid messages in it", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 0, 60_000, 5_000)
    flood(detector, 60_000, (index) => (index % 5 === 0 ? "CURVY RAID" : "curvyeBlush"))
    expect(detector.check(70_000)).toBeNull()
  })

  test("calls no spike after the platform announces a raid", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 0, 60_000, 5_000)
    detector.raid(59_000)
    flood(detector, 60_000, () => "hiii")
    expect(detector.check(70_000)).toBeNull()
  })

  test("still calls the same burst a spike when it is no raid", () => {
    const detector = new SpikeDetector(0, options)
    steadyChat(detector, 0, 60_000, 5_000)
    flood(detector, 60_000, () => "CLUTCH QUEEN")
    expect(detector.check(70_000)).not.toBeNull()
  })
})
