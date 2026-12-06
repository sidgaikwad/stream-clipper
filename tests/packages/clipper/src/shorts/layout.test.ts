import { describe, expect, test } from "bun:test"

import {
  CAPTION_HEIGHT,
  CAPTION_TOP,
  captionOverlay,
  clampBox,
  facecamOverlay,
  floatingOverlay,
  fullLayout,
  fullOverlay,
  HOOK_HEIGHT,
  HOOK_TOP,
  hookOverlay,
  RANKED_PANEL,
  RANKED_SEAM,
  rankedOverlay,
  rankedRows,
  splitOverlay,
  storyOverlay,
  titleOverlay,
  topOverlay,
  versusOverlay,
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

describe("rankedRows", () => {
  test("puts the first half of the places over the seam and the rest under it, first place on top", () => {
    const rows = rankedRows(5)
    expect(rows.filter((y) => y < RANKED_SEAM)).toHaveLength(3)
    expect(rows.filter((y) => y > RANKED_SEAM)).toHaveLength(2)
    expect(rows).toEqual(rows.toSorted((a, b) => a - b))
  })

  test("leaves the seam clear for the caption", () => {
    for (let count = 2; count <= 10; count += 1) {
      for (const y of rankedRows(count))
        expect(Math.abs(y - RANKED_SEAM)).toBeGreaterThanOrEqual(60)
    }
  })

  test("draws closer together with more places, staying on the panel", () => {
    const few = rankedRows(4)
    const many = rankedRows(10)
    expect(many[1]! - many[0]!).toBeLessThan(few[1]! - few[0]!)
    const bottom = RANKED_PANEL.y + RANKED_PANEL.camHeight + RANKED_PANEL.playHeight
    expect(many[0]!).toBeGreaterThan(RANKED_PANEL.y + 100)
    expect(many.at(-1)!).toBeLessThan(bottom)
  })
})

describe("rankedOverlay", () => {
  test("floats the list with no boxes behind it, the place being played in the accent color", () => {
    const svg = rankedOverlay({ current: 2, font, labels, title: "Top 6" })
    expect(count(svg, /<rect /g)).toBe(0)
    expect(count(svg, /<g fill="#ffd60a"/g)).toBe(1)
    expect(count(svg, /<g fill="#fff"/g)).toBe(6)
  })

  test("draws the caption across the seam in the accent color only when there is one", () => {
    const plain = rankedOverlay({ caption: " ", current: 2, font, labels, title: "Top 6" })
    const captioned = rankedOverlay({
      caption: "Normal day in CS",
      current: 2,
      font,
      labels,
      title: "Top 6",
    })
    expect(count(plain, /<g fill="#ffd60a"/g)).toBe(1)
    expect(count(captioned, /<g fill="#ffd60a"/g)).toBe(2)
  })

  test("draws a title's second line in the accent color", () => {
    const svg = rankedOverlay({
      current: 5,
      font,
      labels,
      title: "Ranking the best funny moments in CS2",
    })
    expect(count(svg, /<g fill="#ffd60a"/g)).toBe(2)
  })

  test("hides the names of places not reached yet", () => {
    const early = rankedOverlay({ current: 5, font, labels, title: "Top 6" })
    const late = rankedOverlay({ current: 0, font, labels, title: "Top 6" })
    expect(late.length).toBeGreaterThan(early.length)
  })
})

describe("storyOverlay", () => {
  test("draws a bar for each part, lit up to the one playing, and no list", () => {
    const svg = storyOverlay({ current: 1, font, parts: 3, title: "Wait for it" })
    expect(count(svg, /<rect /g)).toBe(3)
    expect(count(svg, /<rect [^>]*fill="#ffd60a"/g)).toBe(2)
    expect(count(svg, /<rect [^>]*fill="#fff"/g)).toBe(1)
  })

  test("lights every bar on the payoff", () => {
    const svg = storyOverlay({ current: 3, font, parts: 4, title: "Wait for it" })
    expect(count(svg, /<rect [^>]*fill="#ffd60a"/g)).toBe(4)
  })
})

describe("titleOverlay", () => {
  test("draws only the title", () => {
    const svg = titleOverlay({ font, title: "She saw it coming" })
    expect(count(svg, /<rect /g)).toBe(0)
    expect(count(svg, /<g fill="#fff"/g)).toBe(1)
  })
})

describe("versusOverlay", () => {
  test("draws the seam, the VS badge and a name for each side", () => {
    const svg = versusOverlay({ font, names: ["xqc", "kai"] })
    expect(count(svg, /<circle /g)).toBe(1)
    expect(count(svg, /<rect [^>]*rx="42"/g)).toBe(2)
    expect(svg).toContain('y="956"')
  })

  test("adds the title only when there is one", () => {
    const plain = versusOverlay({ font, names: ["xqc", "kai"] })
    const titled = versusOverlay({ font, names: ["xqc", "kai"], title: "Who took it worse?" })
    expect(count(titled, /<g fill="#fff"/g)).toBe(count(plain, /<g fill="#fff"/g) + 1)
  })
})

describe("fullOverlay", () => {
  test("adds the name tag only when there is one", () => {
    expect(count(fullOverlay({ font, title: "He goes off" }), /<rect /g)).toBe(0)
    expect(count(fullOverlay({ font, subtitle: "xqc", title: "He goes off" }), /<rect /g)).toBe(1)
  })

  test("puts the name tag under the title for a tall clip", () => {
    const layout = fullLayout({ height: 1920, width: 1080 })
    const tag = fullOverlay({ font, layout, subtitle: "xqc", title: "He goes off" })
    expect(tag).toContain(`y="${layout.tagY}"`)
  })
})

describe("fullLayout", () => {
  test("keeps a 16:9 clip in the band across the middle", () => {
    expect(fullLayout({ height: 1080, width: 1920 })).toEqual({
      captionTop: CAPTION_TOP.full,
      clipHeight: 608,
      clipWidth: 1080,
      clipY: 620,
      hookTop: HOOK_TOP.full,
      tagY: 1264,
      titleBottom: 564,
      titleSize: 92,
    })
    expect(fullLayout({ height: 720, width: 1280 }).clipHeight).toBe(608)
  })

  test("fills the frame with a vertical clip", () => {
    const layout = fullLayout({ height: 1280, width: 720 })
    expect(layout).toMatchObject({ clipHeight: 1920, clipWidth: 1080, clipY: 0 })
    expect(layout.captionTop).toBe(CAPTION_TOP.smart)
  })

  test("gives a square or 4:3 clip a box its own shape, centered", () => {
    expect(fullLayout({ height: 1080, width: 1080 })).toMatchObject({
      clipHeight: 1080,
      clipWidth: 1080,
      clipY: 420,
    })
    expect(fullLayout({ height: 480, width: 640 })).toMatchObject({
      clipHeight: 810,
      clipWidth: 1080,
      clipY: 556,
    })
  })

  test("narrows the box for a clip taller than the frame, so it is never cropped", () => {
    expect(fullLayout({ height: 2340, width: 1080 })).toMatchObject({
      clipHeight: 1920,
      clipWidth: 886,
      clipY: 0,
    })
  })

  test("keeps the title, name tag, hook and captions in order down a tall frame", () => {
    const layout = fullLayout({ height: 1920, width: 1080 })
    expect(layout.titleBottom).toBeLessThan(layout.tagY)
    expect(layout.tagY + 84).toBeLessThanOrEqual(layout.hookTop)
    expect(layout.hookTop + HOOK_HEIGHT).toBeLessThanOrEqual(layout.captionTop)
  })
})

describe("splitOverlay", () => {
  test("always draws the seam, and the title pill only with a title", () => {
    expect(count(splitOverlay({ font }), /<rect /g)).toBe(1)
    expect(count(splitOverlay({ font, title: "No way" }), /<rect /g)).toBe(2)
  })
})

describe("facecamOverlay", () => {
  test("draws the seam where the camera meets the gameplay, and the pill only with a title", () => {
    expect(facecamOverlay({ font })).toContain('y="716"')
    expect(count(facecamOverlay({ font, title: "No way" }), /<rect /g)).toBe(2)
  })
})

describe("clampBox", () => {
  test("keeps a box inside the frame and no smaller than the least worth cutting", () => {
    expect(clampBox({ height: 0.3, width: 0.25, x: 0.9, y: -0.1 })).toEqual({
      height: 0.3,
      width: 0.25,
      x: 0.75,
      y: 0,
    })
    expect(clampBox({ height: 0.01, width: 2, x: 0.2, y: 0.2 })).toEqual({
      height: 0.05,
      width: 1,
      x: 0,
      y: 0.2,
    })
  })
})

describe("captionOverlay", () => {
  test("draws a band the width of the frame with the spoken word in the accent color", () => {
    const svg = captionOverlay({ active: 1, font, words: ["no", "way", "bro"] })
    expect(
      svg.startsWith(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${CAPTION_HEIGHT}">`,
      ),
    ).toBe(true)
    expect(count(svg, /<g fill="#ffd60a"/g)).toBe(1)
    expect(count(svg, /<g fill="#fff"/g)).toBe(2)
  })

  test("is an empty band between captions", () => {
    expect(captionOverlay({ active: -1, font, words: [] })).not.toContain("<path")
  })

  test("shrinks a long caption to fit the frame", () => {
    const short = captionOverlay({ active: 0, font, words: ["ok"] })
    const long = captionOverlay({
      active: 0,
      font,
      words: ["unbelievably", "ridiculous", "comeback"],
    })
    const scales = (svg: string) => [...svg.matchAll(/scale\(([\d.]+) /g)].map((m) => Number(m[1]))
    expect(Math.max(...scales(long))).toBeLessThan(Math.max(...scales(short)))
  })
})

describe("hookOverlay", () => {
  test("draws the hook in the accent color on a band the width of the frame", () => {
    const svg = hookOverlay({ font, text: "Nobody saw this coming" })
    expect(
      svg.startsWith(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${HOOK_HEIGHT}">`,
      ),
    ).toBe(true)
    expect(count(svg, /<g fill="#ffd60a"/g)).toBeGreaterThanOrEqual(1)
    expect(count(svg, /<g fill="#fff"/g)).toBe(0)
  })

  test("breaks a long hook onto a second line rather than shrinking it to nothing", () => {
    const short = hookOverlay({ font, text: "No way" })
    const long = hookOverlay({ font, text: "He actually hit the impossible shot" })
    expect(count(short, /<g fill/g)).toBe(1)
    expect(count(long, /<g fill/g)).toBe(2)
  })

  test("sits clear of each template's captions", () => {
    for (const layout of Object.keys(CAPTION_TOP) as (keyof typeof CAPTION_TOP)[]) {
      expect(HOOK_TOP[layout] + HOOK_HEIGHT).toBeLessThanOrEqual(CAPTION_TOP[layout])
    }
  })
})
