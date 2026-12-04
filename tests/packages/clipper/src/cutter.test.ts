import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { cutClip, pickSegments } from "../../../../packages/clipper/src/cutter"

const run = (starts: number[]) => starts.map((start) => ({ path: `${start}.ts`, start }))
const segments = run([0, 10_000, 20_000, 30_000, 40_000])
const starts = (picked: { segments: { start: number }[] }) => picked.segments.map((s) => s.start)

describe("pickSegments", () => {
  test("picks every segment overlapping the window and the offset into the first", () => {
    const { offsetMs, segments: picked } = pickSegments(segments, 15_000, 32_000)
    expect(picked.map((s) => s.start)).toEqual([10_000, 20_000, 30_000])
    expect(offsetMs).toBe(5_000)
  })

  test("counts the newest segment as running about its own length, not forever", () => {
    expect(starts(pickSegments(segments, 45_000, 60_000))).toEqual([40_000])
    expect(starts(pickSegments(segments, 80_000, 95_000))).toEqual([])
  })

  test("returns nothing when the window predates the buffer", () => {
    expect(pickSegments(segments.slice(2), 0, 5_000).segments).toEqual([])
  })

  test("picks nothing for a moment after the recording stopped, as the first empty clips were", () => {
    expect(starts(pickSegments(segments, 80_000, 135_000, { from: 110_000, to: 120_000 }))).toEqual(
      [],
    )
  })

  test("cuts only from the stretch of recording that holds the moment, never across a gap", () => {
    const resumed = [...segments.slice(0, 3), ...run([100_000, 110_000, 120_000, 130_000])]
    const picked = pickSegments(resumed, 70_000, 125_000, { from: 100_000, to: 110_000 })
    expect(starts(picked)).toEqual([100_000, 110_000, 120_000])
    expect(picked.offsetMs).toBe(0)
  })

  test("needs the moment itself on video, not just some of the window", () => {
    const late = run([105_000, 115_000, 125_000, 135_000])
    expect(starts(pickSegments(late, 70_000, 125_000, { from: 100_000, to: 110_000 }))).toEqual([])
    expect(starts(pickSegments(late, 80_000, 135_000, { from: 110_000, to: 120_000 }))).toEqual([
      105_000, 115_000, 125_000,
    ])
  })
})

describe("cutClip", () => {
  const dir = mkdtemp(join(tmpdir(), "clip-cutter-"))
  afterAll(async () => rm(await dir, { force: true, recursive: true }))

  test("writes nothing when no recorded video covers the moment", async () => {
    const output = join(await dir, "none.mp4")
    await expect(
      cutClip(segments, 80_000, 135_000, output, { from: 110_000, to: 120_000 }),
    ).rejects.toThrow("no recorded video covers this moment")
    expect(await Bun.file(output).exists()).toBe(false)
  })

  describe.skipIf(!Bun.which("ffmpeg"))("with ffmpeg", () => {
    const segment = async () => {
      const path = join(await dir, "0.ts")
      const ffmpeg = Bun.spawn([
        "ffmpeg",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=160x90:rate=30",
        "-f",
        "lavfi",
        "-i",
        "sine",
        "-t",
        "3",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        "-f",
        "mpegts",
        path,
      ])
      expect(await ffmpeg.exited).toBe(0)
      return [{ path, start: 0 }]
    }

    test("writes nothing when the cut comes out empty, instead of a 261 byte clip", async () => {
      const output = join(await dir, "empty.mp4")
      await expect(cutClip(await segment(), 8_000, 13_000, output)).rejects.toThrow("ffmpeg failed")
      expect(await Bun.file(output).exists()).toBe(false)
    })

    test("cuts a moment the recording holds", async () => {
      const output = join(await dir, "clip.mp4")
      await cutClip(await segment(), 1_000, 2_500, output)
      expect(Bun.file(output).size).toBeGreaterThan(1_000)
    })
  })
})
