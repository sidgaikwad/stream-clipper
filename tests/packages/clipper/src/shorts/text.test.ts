import { describe, expect, test } from "bun:test"

import {
  fitText,
  isRtl,
  loadFont,
  runsOf,
  textPath,
  textWidth,
  wrapText,
} from "../../../../../packages/clipper/src/shorts/text"

const font = await loadFont()

describe("textPath", () => {
  test("draws one path per visible glyph and reports the line's width", () => {
    const run = textPath(font, "TOP 6", 100, 0, 0)
    expect(run.svg.match(/<path /g)).toHaveLength(4)
    expect(run.width).toBeCloseTo(textWidth(font, "TOP 6", 100))
    expect(textWidth(font, "TOP 6", 200)).toBeCloseTo(run.width * 2)
  })
})

describe("fitText", () => {
  test("leaves text that fits alone", () => {
    expect(fitText(font, "xqc", 40, 500)).toEqual({ size: 40, text: "xqc" })
  })

  test("shrinks a line that is a little too wide, without cutting it", () => {
    const width = textWidth(font, "3. cohhcarnage", 68)
    const fitted = fitText(font, "3. cohhcarnage", 68, width * 0.8)
    expect(fitted.text).toBe("3. cohhcarnage")
    expect(fitted.size).toBeLessThan(68)
    expect(textWidth(font, fitted.text, fitted.size)).toBeLessThanOrEqual(width * 0.8)
  })

  test("cuts a line that is far too wide and marks the cut", () => {
    const fitted = fitText(font, "a very long streamer name that cannot fit", 40, 300)
    expect(fitted.text.endsWith("…")).toBe(true)
    expect(fitted.size).toBe(24)
    expect(textWidth(font, fitted.text, fitted.size)).toBeLessThanOrEqual(300)
  })
})

describe("wrapText", () => {
  test("breaks by words and never past the line limit", () => {
    expect(wrapText(font, "TOP 6 MOMENTS THIS WEEK", 84, 960, 2)).toEqual([
      "TOP 6 MOMENTS THIS",
      "WEEK",
    ])
    expect(wrapText(font, "one two three four five six seven eight nine", 84, 400, 2)).toHaveLength(
      2,
    )
    expect(wrapText(font, "short", 84, 960, 2)).toEqual(["short"])
    expect(wrapText(font, "   ", 84, 960, 2)).toEqual([])
  })
})

describe("runsOf", () => {
  const family = (text: string) =>
    runsOf(font, text).map((run) => `${run.font.familyName.replace(/ Thin$/, "")}:${run.text}`)

  test("draws each script in a font that has it, keeping spaces and marks with their word", () => {
    expect(family("TOP 6")).toEqual(["DM Sans 9pt:TOP 6"])
    expect(family("Ты не")).toEqual(["Noto Sans:Ты не"])
    expect(family("भाई ने")).toEqual(["Noto Sans Devanagari:भाई ने"])
    expect(family("لن تصدق")).toEqual(["Noto Sans Arabic:لن تصدق"])
    expect(family("最後に")).toEqual(["Noto Sans JP:最後に"])
    expect(family("마지막")).toEqual(["Noto Sans KR:마지막"])
    expect(family("XQC ने")).toEqual(["DM Sans 9pt:XQC ", "Noto Sans Devanagari:ने"])
  })

  test("every script draws outlines, none of them empty", () => {
    for (const text of ["ĞÜŞ", "Ты", "भाई", "لن", "最後", "마지막"]) {
      expect(textPath(font, text, 100, 0, 100).svg.length).toBeGreaterThan(100)
    }
  })
})

describe("isRtl", () => {
  test("reads text that starts in Arabic as right to left", () => {
    expect(isRtl("لن تصدق")).toBe(true)
    expect(isRtl("123 لن")).toBe(true)
    expect(isRtl("XQC لن")).toBe(false)
    expect(isRtl("Ты не")).toBe(false)
  })
})
