import { describe, expect, test } from "bun:test"

import {
  concatList,
  coverArgs,
  framedArgs,
  splitArgs,
} from "../../../../../packages/clipper/src/shorts/graph"

const cut = {
  clip: "clip.mp4",
  durationMs: 8_000,
  output: "out.mp4",
  overlay: "overlay.png",
  startMs: 24_000,
}

describe("framedArgs", () => {
  test("seeks into the clip, places it at its row and lays the overlay on top", () => {
    const args = framedArgs({ ...cut, clipY: 340 })
    expect(args.slice(0, 8)).toEqual([
      "-ss",
      "24.00",
      "-t",
      "8.00",
      "-i",
      "clip.mp4",
      "-i",
      "overlay.png",
    ])
    const graph = args[args.indexOf("-filter_complex") + 1]!
    expect(graph).toContain("[bg][fg]overlay=0:340[framed]")
    expect(graph).toContain("[framed][1:v]overlay=0:0[v]")
    expect(args.at(-1)).toBe("out.mp4")
  })
})

describe("coverArgs", () => {
  test("fills the frame with the clip", () => {
    const graph = coverArgs(cut)[coverArgs(cut).indexOf("-filter_complex") + 1]!
    expect(graph).toContain(
      "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920[cover]",
    )
  })
})

describe("splitArgs", () => {
  test("loops the background, stacks the halves and takes sound from the clip only", () => {
    const args = splitArgs({ ...cut, background: "game.mp4" })
    expect(args.slice(0, 6)).toEqual(["-i", "clip.mp4", "-stream_loop", "-1", "-i", "game.mp4"])
    expect(args[args.indexOf("-filter_complex") + 1]).toContain("[top][bottom]vstack=inputs=2")
    expect(args.filter((arg) => arg === "0:a")).toHaveLength(1)
    expect(args).not.toContain("1:a")
  })
})

describe("concatList", () => {
  test("quotes each file, escaping a quote inside a name", () => {
    expect(concatList(["/tmp/a.mp4", "/tmp/it's.mp4"])).toBe(
      "file '/tmp/a.mp4'\nfile '/tmp/it'\\''s.mp4'",
    )
  })
})
