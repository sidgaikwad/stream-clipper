import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { loadFont, textWidth } from "../../../../../packages/clipper/src/shorts/text"
import {
  arrowMark,
  balancedLines,
  basicPicks,
  basicTexts,
  circleMark,
  composeThumbnail,
  coverCrop,
  designs,
  fitHeadline,
  frameTimes,
  headline,
  inCrop,
  loudnessAt,
  rankFrames,
  THUMBNAIL_LAYOUTS,
  type ThumbnailFrame,
} from "../../../../../packages/clipper/src/shorts/thumbnail"

const font = await loadFont()

const frame = (atMs: number, loudness: number, sharpness: number): ThumbnailFrame => ({
  atMs,
  file: `frame-${atMs}.jpg`,
  focus: { x: 0.5, y: 0.5 },
  height: 1080,
  loudness,
  sharpness,
  width: 1920,
})

describe("frameTimes", () => {
  test("runs from 2 seconds before the peak to 6 after, evenly", () => {
    const times = frameTimes(30_000, 60_000, 5)
    expect(times).toEqual([28_000, 30_000, 32_000, 34_000, 36_000])
  })

  test("stays inside a clip whose peak is near its start or end", () => {
    expect(frameTimes(500, 60_000, 3)).toEqual([0, 4_000, 8_000])
    expect(frameTimes(59_000, 60_000, 3)).toEqual([51_800, 55_800, 59_800])
  })

  test("spreads over the whole of a clip shorter than the span", () => {
    expect(frameTimes(2_000, 4_200, 3)).toEqual([0, 2_000, 4_000])
  })
})

describe("loudnessAt", () => {
  test("averages the second around a moment", () => {
    const samples = [
      { at: 0, db: -30 },
      { at: 500, db: -20 },
      { at: 1_000, db: -10 },
      { at: 1_500, db: -40 },
    ]
    expect(loudnessAt(samples, 500)).toBe(-20)
  })

  test("reads silence where there is no audio", () => {
    expect(loudnessAt([], 1_000)).toBe(-91)
  })
})

describe("rankFrames", () => {
  test("puts loud, sharp frames first and keeps picks apart", () => {
    const frames = [
      frame(0, -30, 10),
      frame(700, -10, 30),
      frame(1_400, -11, 29),
      frame(2_100, -25, 12),
      frame(2_800, -12, 28),
    ]
    expect(rankFrames(frames, 3)).toEqual([1, 4, 2])
  })

  test("takes frames closer together when there are not enough far apart", () => {
    const frames = [frame(0, -10, 10), frame(500, -12, 10), frame(1_000, -14, 10)]
    expect(rankFrames(frames, 3)).toEqual([0, 2, 1])
  })

  test("returns what there is when there are fewer frames than asked", () => {
    expect(rankFrames([frame(0, -10, 10)], 3)).toEqual([0])
  })
})

describe("basicTexts", () => {
  test("uses a short title first, then stock lines", () => {
    expect(basicTexts("He lost it #shorts")).toEqual(["HE LOST IT", "NO WAY", "WAIT FOR IT"])
  })

  test("falls back to stock lines for a long or empty title", () => {
    const stock = ["NO WAY", "WAIT FOR IT", "CHAT LOST IT"]
    expect(basicTexts("He did not see that coming at all")).toEqual(stock)
    expect(basicTexts("")).toEqual(stock)
  })
})

describe("basicPicks and designs", () => {
  const frames = [
    frame(0, -30, 10),
    frame(1_000, -10, 30),
    frame(2_000, -25, 12),
    frame(3_000, -12, 28),
  ]

  test("pick a frame and words per layout, with no mark", () => {
    const picks = basicPicks(frames, "No way")
    expect(picks.map((pick) => pick.frame)).toEqual([1, 3, 2])
    expect(picks.map((pick) => pick.text)).toEqual(["NO WAY", "WAIT FOR IT", "CHAT LOST IT"])
    expect(picks.every((pick) => pick.mark === "none")).toBe(true)
  })

  test("give each layout a pick, pairing the split with the earliest frame", () => {
    const made = designs(frames, basicPicks(frames, "No way"))
    expect(made.map((design) => design.layout)).toEqual([...THUMBNAIL_LAYOUTS])
    expect(made[2]!.before).toBe(frames[0])
  })

  test("pair the split with the last frame when its pick is the earliest", () => {
    const made = designs(frames, [
      { focus: { x: 0.5, y: 0.5 }, frame: 0, mark: "none", text: "A", zoom: 1 },
    ])
    expect(made).toHaveLength(3)
    expect(made[2]!.before).toBe(frames[3])
  })

  test("make nothing without a pick", () => {
    expect(designs(frames, [])).toEqual([])
  })
})

describe("coverCrop", () => {
  const size = { height: 1080, width: 1920 }

  test("takes a 9:16 slice of the full height around the focus", () => {
    expect(coverCrop(size, 9 / 16, { x: 0.5, y: 0.5 })).toEqual({
      height: 1080,
      left: 656,
      top: 0,
      width: 608,
    })
  })

  test("keeps the slice inside the frame when the focus is near an edge", () => {
    expect(coverCrop(size, 9 / 16, { x: 0.02, y: 0.9 }).left).toBe(0)
    expect(coverCrop(size, 9 / 16, { x: 0.99, y: 0.9 }).left).toBe(1920 - 608)
  })

  test("pushes in by the zoom, centered on the focus", () => {
    const crop = coverCrop(size, 9 / 16, { x: 0.25, y: 0.75 }, 2)
    expect(crop).toEqual({ height: 540, left: 328, top: 540, width: 304 })
    expect(inCrop(crop, size, { x: 0.25, y: 0.75 })).toEqual({ x: 0.5, y: 0.5 })
  })

  test("takes the full width from a frame narrower than the aspect", () => {
    expect(coverCrop({ height: 1920, width: 1080 }, 4 / 3, { x: 0.5, y: 0.5 })).toEqual({
      height: 810,
      left: 0,
      top: 555,
      width: 1080,
    })
  })
})

describe("headline", () => {
  test("keeps short words on one line", () => {
    expect(fitHeadline(font, "no way", 184, 940).lines).toEqual(["NO WAY"])
  })

  test("breaks longer words into two lines of about the same width", () => {
    const fitted = fitHeadline(font, "he really did not see that", 184, 940)
    expect(fitted.lines).toHaveLength(2)
    for (const line of fitted.lines) {
      expect(textWidth(font, line, fitted.size)).toBeLessThanOrEqual(940)
    }
    expect(balancedLines(font, "WAIT FOR IT NOW", 100)).toEqual(["WAIT FOR", "IT NOW"])
  })

  test("is drawn in the accent color over a shadow", () => {
    const svg = headline(font, "no way", { centerX: 540, centerY: 500, maxWidth: 940, size: 184 })
    expect(svg).toContain('fill="#ffd60a"')
    expect(svg).toContain('opacity="0.5"')
  })
})

describe("marks", () => {
  test("rings the subject", () => {
    expect(circleMark({ x: 300, y: 900 }, 150)).toContain('cx="300.0" cy="900.0" r="150.0"')
  })

  test("points an arrow in from the open side", () => {
    const area = { height: 1920, left: 0, top: 0, width: 1080 }
    const svg = arrowMark({ x: 300, y: 1200 }, 150, area)
    expect(svg).toContain("<polygon")
    expect(svg).toContain("translate(660.0 840.0)")
  })
})

describe("composeThumbnail", () => {
  let work = ""
  afterAll(() => (work ? rm(work, { force: true, recursive: true }) : undefined))

  test("draws every layout as a 1080x1920 JPEG under YouTube's 2 MB limit", async () => {
    // sharp is the clipper's dependency, so it is found from there; its types are not, hence the shape it is used by here.
    const clipper = join(import.meta.dir, "../../../../../packages/clipper/src")
    const { default: sharp } = (await import(Bun.resolveSync("sharp", clipper))) as {
      default: (file: string) => {
        metadata(): Promise<{ format?: string; height?: number; width?: number }>
      }
    }
    work = await mkdtemp(join(tmpdir(), "thumbnail-test-"))
    const file = join(work, "frame.svg")
    await Bun.write(
      file,
      '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#3355aa"/><circle cx="1500" cy="800" r="180" fill="#e0a070"/></svg>',
    )
    const still = { ...frame(1_000, -10, 20), file, focus: { x: 0.78, y: 0.74 } }
    const frames = [{ ...still, atMs: 0 }, still]
    const picks = [
      { focus: still.focus, frame: 1, mark: "circle" as const, text: "No way", zoom: 1.6 },
      { focus: still.focus, frame: 1, mark: "arrow" as const, text: "Wait for it", zoom: 1 },
      { focus: still.focus, frame: 1, mark: "none" as const, text: "Chat lost it", zoom: 1 },
    ]
    for (const [index, design] of designs(frames, picks).entries()) {
      const output = join(work, `thumb-${index}.jpg`)
      await composeThumbnail(design, output)
      const meta = await sharp(output).metadata()
      expect({ format: meta.format, height: meta.height, width: meta.width }).toEqual({
        format: "jpeg",
        height: 1920,
        width: 1080,
      })
      expect(Bun.file(output).size).toBeLessThan(2 * 1024 * 1024)
    }
  })
})
