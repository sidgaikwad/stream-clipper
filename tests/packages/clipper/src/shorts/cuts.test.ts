import { describe, expect, test } from "bun:test"

import {
  defaultCutOptions,
  findPeak,
  planCuts,
  planPart,
  spikeOffset,
} from "../../../../../packages/clipper/src/shorts/cuts"

// Half-second loudness samples from a list of levels, one per half second.
const levels = (dbs: number[]) => dbs.map((db, index) => ({ at: index * 500, db }))
const flat = (seconds: number, db: number) => Array.from({ length: seconds * 2 }, () => db)
const total = (cuts: { endMs: number; startMs: number }[]) =>
  cuts.reduce((sum, cut) => sum + cut.endMs - cut.startMs, 0)

describe("findPeak", () => {
  test("finds the loudest second around where chat took off", () => {
    const loudness = levels([...flat(26, -25), ...flat(1, -10), ...flat(28, -25)])
    expect(findPeak(loudness, 30_000, 55_000)).toBe(26_000)
  })

  test("falls back to just before the spike when nothing stands out", () => {
    expect(findPeak(levels(flat(55, -20)), 30_000, 55_000)).toBe(28_000)
  })

  test("falls back when there is no audio to read", () => {
    expect(findPeak([], 30_000, 55_000)).toBe(28_000)
  })
})

describe("planCuts", () => {
  test("keeps the stretch around the peak and nothing outside it", () => {
    const plan = planCuts(55_000, levels(flat(55, -20)), 28_000)
    expect(plan.cuts[0]!.startMs).toBe(28_000 - defaultCutOptions.leadMs)
    expect(plan.cuts.at(-1)!.endMs).toBe(28_000 + defaultCutOptions.tailMs)
    expect(plan.peakMs).toBe(defaultCutOptions.leadMs)
  })

  test("opens a few seconds before the peak and ends on the reaction", () => {
    const plan = planCuts(55_000, levels(flat(55, -20)), 28_000)
    expect(defaultCutOptions.leadMs).toBeLessThanOrEqual(5_000)
    expect(total(plan.cuts)).toBeLessThanOrEqual(15_000)
    expect(total(plan.cuts)).toBeGreaterThan(defaultCutOptions.minTotalMs)
  })

  test("cuts out a long quiet stretch, keeping a pad of sound either side", () => {
    const loudness = levels([...flat(29, -20), ...flat(4, -48), ...flat(22, -20)])
    const plan = planCuts(55_000, loudness, 25_000)
    const { padMs } = defaultCutOptions
    expect(plan.cuts.some((cut) => cut.startMs < 32_000 && cut.endMs > 30_000)).toBe(false)
    expect(plan.cuts.some((cut) => cut.endMs === 29_000 + padMs)).toBe(true)
    expect(plan.cuts.some((cut) => cut.startMs === 33_000 - padMs)).toBe(true)
    expect(plan.peakMs).toBe(defaultCutOptions.leadMs)
    expect(total(plan.cuts)).toBe(15_000 - (4_000 - 2 * padMs))
  })

  test("leaves short pauses alone", () => {
    const loudness = levels([...flat(20, -20), -50, ...flat(34, -20)])
    const plan = planCuts(55_000, loudness, 28_000)
    expect(total(plan.cuts)).toBe(defaultCutOptions.leadMs + defaultCutOptions.tailMs)
  })

  test("never cuts right around the peak, even in silence", () => {
    const loudness = levels([...flat(26, -20), ...flat(4, -60), ...flat(25, -20)])
    const plan = planCuts(55_000, loudness, 28_000)
    const kept = (ms: number) => plan.cuts.some((cut) => cut.startMs <= ms && cut.endMs > ms)
    expect(kept(28_000 - defaultCutOptions.protectBeforeMs)).toBe(true)
    expect(kept(28_000 + defaultCutOptions.protectAfterMs - 1)).toBe(true)
  })

  test("punches in on the peak and changes framing on every other cut", () => {
    const plan = planCuts(55_000, levels(flat(55, -20)), 28_000)
    const punch = plan.cuts.find((cut) => cut.zoom === defaultCutOptions.punchZoom)!
    expect(punch.startMs).toBe(27_800)
    expect(punch.endMs - punch.startMs).toBe(defaultCutOptions.punchMs)
    const others = plan.cuts.filter((cut) => cut !== punch)
    for (const [index, cut] of others.entries()) {
      expect(cut.zoom).toBe(index % 2 ? defaultCutOptions.altZoom : 1)
    }
  })

  test("breaks up long takes so no shot runs past the limit", () => {
    const plan = planCuts(55_000, levels(flat(55, -20)), 28_000)
    for (const cut of plan.cuts) {
      expect(cut.endMs - cut.startMs).toBeLessThanOrEqual(defaultCutOptions.maxTakeMs)
    }
    for (const [index, cut] of plan.cuts.slice(1).entries()) {
      expect(cut.startMs).toBe(plan.cuts[index]!.endMs)
    }
  })

  test("drops a fragment of sound stranded between two cuts", () => {
    const loudness = levels([
      ...flat(31, -20),
      ...flat(2, -48),
      ...flat(1, -20),
      ...flat(2, -48),
      ...flat(19, -20),
    ])
    const plan = planCuts(55_000, loudness, 25_000)
    expect(plan.cuts.some((cut) => cut.startMs < 33_500 && cut.endMs > 33_000)).toBe(false)
  })

  test("plays the window whole when cutting would leave too little", () => {
    const loudness = levels([...flat(26, -60), ...flat(3, -20), ...flat(26, -60)])
    const plan = planCuts(55_000, loudness, 27_000)
    expect(total(plan.cuts)).toBe(defaultCutOptions.leadMs + defaultCutOptions.tailMs)
  })

  test("stays inside the clip", () => {
    const plan = planCuts(10_000, levels(flat(10, -20)), 4_000)
    expect(plan.cuts[0]!.startMs).toBe(0)
    expect(plan.cuts.at(-1)!.endMs).toBe(10_000)
  })
})

describe("planPart", () => {
  const window = { endMs: 18_000, startMs: 10_000 }

  test("plays only the part's own stretch", () => {
    const plan = planPart(55_000, levels(flat(55, -20)), window, false)
    expect(plan.cuts[0]!.startMs).toBe(10_000)
    expect(plan.cuts.at(-1)!.endMs).toBe(18_000)
    expect(total(plan.cuts)).toBe(8_000)
  })

  test("cuts all the dead air out of a part with no peak to keep whole", () => {
    const loudness = levels([...flat(12, -20), ...flat(2, -50), ...flat(41, -20)])
    const plan = planPart(55_000, loudness, window, true)
    const { padMs } = defaultCutOptions
    expect(
      plan.cuts.some((cut) => cut.startMs < 14_000 - padMs && cut.endMs > 12_000 + padMs),
    ).toBe(false)
    expect(total(plan.cuts)).toBe(8_000 - (2_000 - 2 * padMs))
    expect(plan.cuts.some((cut) => cut.zoom === defaultCutOptions.punchZoom)).toBe(false)
  })

  test("keeps the seconds around a part's peak whole", () => {
    const loudness = levels([...flat(12, -20), ...flat(2, -50), ...flat(1, -5), ...flat(40, -20)])
    const plan = planPart(55_000, loudness, window, false)
    const kept = (ms: number) => plan.cuts.some((cut) => cut.startMs <= ms && cut.endMs > ms)
    expect(kept(13_500)).toBe(true)
  })

  test("punches in on the loudest second of the payoff and nowhere else", () => {
    const loudness = levels([...flat(15, -20), ...flat(1, -5), ...flat(39, -20)])
    const payoff = planPart(55_000, loudness, window, true)
    const punch = payoff.cuts.find((cut) => cut.zoom === defaultCutOptions.punchZoom)!
    expect(punch.startMs).toBe(14_800)
    const setup = planPart(55_000, loudness, window, false)
    expect(setup.cuts.some((cut) => cut.zoom === defaultCutOptions.punchZoom)).toBe(false)
  })
})

describe("spikeOffset", () => {
  test("is the spike's time from the start of the clip", () => {
    expect(spikeOffset({ from: 1_000_000, spike: { at: 1_030_000 } })).toBe(30_000)
  })
})
