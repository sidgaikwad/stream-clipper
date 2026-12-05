import { describe, expect, test } from "bun:test"

import {
  defaultFollowOptions,
  followFace,
  type FaceSample,
} from "../../../../../packages/clipper/src/shorts/faces"

// A 9:16 crop of a 16:9 frame takes this share of its width.
const CROP = 9 / 16 / (16 / 9)
const face = (center: number, height = 0.2) => ({
  height,
  score: 0.9,
  width: height * 0.6,
  x: center - height * 0.3,
  y: 0.3,
})
// One look every 250 ms, the face's center at each.
const looks = (centers: (number | null)[]): FaceSample[] =>
  centers.map((center, index) => ({
    at: index * 250,
    faces: center === null ? [] : [face(center)],
  }))
const place = (center: number) => (center - CROP / 2) / (1 - CROP)

describe("followFace", () => {
  test("stays in the middle when no face is found", () => {
    expect(followFace(looks([null, null, null]), CROP)).toEqual([{ at: 0, x: 0.5 }])
  })

  test("starts on the face, wherever it is", () => {
    const [start] = followFace(looks([0.3, 0.3, 0.3]), CROP)
    expect(start!.at).toBe(0)
    expect(start!.x).toBeCloseTo(place(0.3))
  })

  test("holds still while the face moves a little", () => {
    expect(
      followFace(looks(Array.from({ length: 40 }, (_, i) => 0.5 + (i % 2) * 0.04)), CROP),
    ).toHaveLength(1)
  })

  test("pans from the moment the face left, since the whole clip is known", () => {
    const moves = followFace(looks([...Array(12).fill(0.3), ...Array(12).fill(0.7)]), CROP)
    expect(moves).toHaveLength(2)
    expect(moves[1]!.x).toBeCloseTo(place(0.7))
    expect(moves[1]!.at).toBe(3_000)
  })

  test("waits a moment after a pan before moving again, unless the face has left the crop", () => {
    const near = followFace(
      looks([...Array(12).fill(0.5), ...Array(4).fill(0.6), ...Array(8).fill(0.7)]),
      CROP,
    )
    for (const [index, move] of near.slice(1).entries()) {
      const gap = move.at - near[index]!.at
      if (index > 0)
        expect(gap).toBeGreaterThanOrEqual(defaultFollowOptions.panMs + defaultFollowOptions.holdMs)
    }
    const gone = followFace(looks([...Array(12).fill(0.2), 0.9, 0.9, 0.9]), CROP)
    expect(gone.at(-1)!.x).toBe(1)
    expect(gone.at(-1)!.at).toBe(3_000)
  })

  test("ignores a face too small to be who the crop is for", () => {
    const samples = looks(Array(12).fill(null)).map((sample) => ({
      ...sample,
      faces: [face(0.85, 0.05)],
    }))
    expect(followFace(samples, CROP)).toEqual([{ at: 0, x: 0.5 }])
  })

  test("follows the larger of two faces", () => {
    const samples = looks(Array(4).fill(null)).map((sample) => ({
      ...sample,
      faces: [face(0.2, 0.15), face(0.75, 0.3)],
    }))
    expect(followFace(samples, CROP)[0]!.x).toBeCloseTo(place(0.75))
  })

  test("never moves a crop that already fills the width", () => {
    expect(followFace(looks([0.2, 0.9]), 1.2)).toEqual([{ at: 0, x: 0.5 }])
  })
})

describe("followFace aims ahead", () => {
  test("pans to where a moving face is when the pan ends", () => {
    const walking = Array.from({ length: 12 }, (_, index) => 0.3 + index * 0.04)
    const moves = followFace(looks([0.3, 0.3, 0.3, 0.3, ...walking, ...Array(8).fill(0.74)]), CROP)
    const pan = moves[1]!
    const landing = Math.round((pan.at + defaultFollowOptions.panMs) / 250)
    const center = [0.3, 0.3, 0.3, 0.3, ...walking, ...Array(8).fill(0.74)][landing]!
    expect(pan.x).toBeCloseTo(place(center))
  })
})
