import { describe, expect, test } from "bun:test"

import {
  coldOpenLengthMs,
  defaultColdOpenOptions,
  planColdOpen,
} from "../../../../../packages/clipper/src/shorts/cold-open"

describe("planColdOpen", () => {
  test("teases the peak from a beat before it", () => {
    const plan = planColdOpen(15_000, 5_000)!
    expect(plan.teaser.startMs).toBe(5_000 - defaultColdOpenOptions.beforeMs)
    expect(plan.teaser.endMs - plan.teaser.startMs).toBe(defaultColdOpenOptions.teaserMs)
    expect(plan.flashMs).toBe(defaultColdOpenOptions.flashMs)
  })

  test("rewinds from the teaser's end to the start in a fraction of a second", () => {
    const plan = planColdOpen(15_000, 5_000)!
    expect(plan.rewind.lengthMs).toBeLessThanOrEqual(defaultColdOpenOptions.rewindMs)
    expect(plan.rewind.lengthMs).toBeGreaterThan(defaultColdOpenOptions.rewindMs / 2)
    const frames = Math.round((plan.teaser.endMs / 1000) * 30)
    expect(Math.ceil(frames / plan.rewind.every)).toBe(Math.round(plan.rewind.lengthMs * 0.03))
    expect(plan.rewind.soundMs).toBe(defaultColdOpenOptions.rewindSoundMs)
  })

  test("skips a long clip's build-up just as fast", () => {
    const short = planColdOpen(15_000, 5_000)!
    const long = planColdOpen(48_000, 28_000)!
    expect(long.rewind.every).toBeGreaterThan(short.rewind.every)
    expect(long.rewind.lengthMs).toBeLessThanOrEqual(defaultColdOpenOptions.rewindMs)
  })

  test("keeps the teaser inside the clip", () => {
    const plan = planColdOpen(6_000, 5_000)!
    expect(plan.teaser.endMs).toBe(6_000)
  })

  test("has nothing to tease when the moment already opens the clip", () => {
    expect(planColdOpen(15_000, 1_000)).toBeNull()
    expect(planColdOpen(15_000, 15_000)).toBeNull()
  })

  test("plays only as much reversed sound as there is", () => {
    const options = { ...defaultColdOpenOptions, minLeadMs: 500, teaserMs: 600 }
    const plan = planColdOpen(15_000, 600, options)!
    expect(plan.teaser.endMs).toBe(900)
    expect(plan.rewind.soundMs).toBe(900)
  })
})

describe("coldOpenLengthMs", () => {
  test("is the teaser and the rewind put in front of the clip", () => {
    const plan = planColdOpen(15_000, 5_000)!
    expect(coldOpenLengthMs(plan)).toBe(defaultColdOpenOptions.teaserMs + plan.rewind.lengthMs)
  })
})
