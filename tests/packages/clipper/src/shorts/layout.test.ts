import { describe, expect, test } from "bun:test"

import {
  floatingOverlay,
  fullOverlay,
  splitOverlay,
  topOverlay,
} from "../../../../../packages/clipper/src/shorts/layout"
import { loadFont } from "../../../../../packages/clipper/src/shorts/text"

const font = await loadFont()
const labels = ["speed", "xqc", "kai", "adin", "jynxzi", "caseoh"]
const count = (svg: string, pattern: RegExp) => (svg.match(pattern) ?? []).length

describe("topOverlay", () => {
  test("draws a row per place and highlights only the one being played", () => {
    const svg = topOverlay({ current: 3, font, labels, title: "Top 6 moments" })
    expect(
      svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">'),
    ).toBe(true)
    expect(count(svg, /<rect /g)).toBe(6)
    expect(count(svg, /<rect [^>]*fill="#ffd60a"/g)).toBe(1)
  })

  test("hides the names of places not reached yet", () => {
    const early = topOverlay({ current: 5, font, labels, title: "Top 6 moments" })
    const late = topOverlay({ current: 0, font, labels, title: "Top 6 moments" })
    expect(late.length).toBeGreaterThan(early.length)
  })
})

describe("floatingOverlay", () => {
  test("floats the list with no panel behind it, the place being played in the accent color", () => {
    const svg = floatingOverlay({ current: 2, font, labels, title: "Top 6 moments" })
    expect(count(svg, /<rect /g)).toBe(0)
    expect(count(svg, /<g fill="#ffd60a"/g)).toBe(1)
    expect(count(svg, /<g fill="#fff"/g)).toBeGreaterThanOrEqual(6)
  })
})

describe("fullOverlay", () => {
  test("adds the name tag only when there is one", () => {
    expect(count(fullOverlay({ font, title: "He goes off" }), /<rect /g)).toBe(0)
    expect(count(fullOverlay({ font, subtitle: "xqc", title: "He goes off" }), /<rect /g)).toBe(1)
  })
})

describe("splitOverlay", () => {
  test("always draws the seam, and the title pill only with a title", () => {
    expect(count(splitOverlay({ font }), /<rect /g)).toBe(1)
    expect(count(splitOverlay({ font, title: "No way" }), /<rect /g)).toBe(2)
  })
})
