import { describe, expect, test } from "bun:test"

import type { ClipMeta } from "../../../../../packages/clipper/src/output"
import {
  aiChoice,
  cleanText,
  regionCell,
  searchArea,
  thumbnailContext,
  thumbnailPrompt,
  thumbnailSchema,
  type ClaudeThumbnails,
} from "../../../../../packages/clipper/src/shorts/thumbnail-ai"

const pick = (frame: number, extra: Partial<ClaudeThumbnails["picks"][number]> = {}) => ({
  frame,
  mark: "none",
  region: "bottom-left",
  size: "small",
  text: "no way",
  ...extra,
})

describe("aiChoice", () => {
  test("numbers frames from 0, centers on the face's cell and pushes in by its size", () => {
    const choice = aiChoice(
      {
        calm: 2,
        picks: [
          pick(9, { mark: "arrow", text: "Chat lost it" }),
          pick(4, { region: "center", size: "large" }),
        ],
      },
      12,
    )
    expect(choice.calm).toBe(1)
    const [first, second] = choice.picks
    expect(first).toMatchObject({ frame: 8, mark: "arrow", text: "CHAT LOST IT", zoom: 2 })
    expect(first!.focus.x).toBeCloseTo(1 / 6)
    expect(first!.focus.y).toBeCloseTo(5 / 6)
    expect(second).toMatchObject({
      focus: { x: 0.5, y: 0.5 },
      frame: 3,
      mark: "none",
      text: "NO WAY",
      zoom: 1.1,
    })
    expect(choice.picks[0]!.cell).toEqual(regionCell("bottom-left"))
  })

  test("drops frames that do not exist, repeats, and picks with no words", () => {
    const choice = aiChoice(
      { calm: 40, picks: [pick(0), pick(13), pick(3), pick(3), pick(5, { text: "🔥🔥" })] },
      12,
    )
    expect(choice.picks.map((each) => each.frame)).toEqual([2])
    expect(choice.calm).toBeUndefined()
  })

  test("reads anything but an arrow as no mark, and an unknown place as the middle", () => {
    const [only] = aiChoice(
      { calm: 1, picks: [pick(2, { mark: "circle", region: "elsewhere", size: "huge" })] },
      12,
    ).picks
    expect(only).toMatchObject({ focus: { x: 0.5, y: 0.5 }, mark: "none", zoom: 1.1 })
  })

  test("fails when nothing usable was picked, so the loudest frames are used instead", () => {
    expect(() => aiChoice({ calm: 1, picks: [pick(20)] }, 12)).toThrow("picked no frame")
  })
})

describe("cleanText", () => {
  test("keeps at most four printable words, in capitals", () => {
    expect(cleanText('  "He did NOT" see that coming 😱 #shorts ')).toBe("HE DID NOT SEE")
    expect(cleanText("wait... what?!")).toBe("WAIT... WHAT?!")
  })
})

describe("regionCell and searchArea", () => {
  test("put each cell in the right third", () => {
    expect(regionCell("top-right")).toEqual({ height: 1 / 3, left: 2 / 3, top: 0, width: 1 / 3 })
    expect(regionCell("left")).toEqual({ height: 1 / 3, left: 0, top: 1 / 3, width: 1 / 3 })
  })

  test("look half a cell around the one named, inside the frame", () => {
    const area = searchArea(regionCell("left"))
    expect(area.left).toBe(0)
    expect(area.width).toBeCloseTo(0.5)
    expect(area.top).toBeCloseTo(1 / 6)
    expect(area.height).toBeCloseTo(2 / 3)
  })
})

describe("thumbnailContext", () => {
  const meta = {
    channel: "@democaster",
    chat: [
      { at: 1_000, text: "too early", user: "a" },
      { at: 29_000, text: "NO WAY", user: "b" },
      { at: 31_000, text: "LMAO", user: "c" },
    ],
    file: "clip.mp4",
    from: 0,
    platform: "twitch",
    review: { reason: "Chat exploded.", score: 9, title: "The comeback" },
    spike: { at: 30_000, baseline: 2, detectedAt: 31_000, signal: "chat", value: 20 },
    to: 60_000,
  } as ClipMeta

  test("names the streamer and title, and quotes chat at the moment only", () => {
    const context = thumbnailContext("Did that just happen", meta)
    expect(context).toContain("Streamer: democaster")
    expect(context).toContain("The Short's title: Did that just happen")
    expect(context).toContain("The comeback. Chat exploded.")
    expect(context).toContain("NO WAY\nLMAO")
    expect(context).not.toContain("too early")
  })

  test("is empty without notes or a title", () => {
    expect(thumbnailContext("", null)).toBe("")
  })

  test("gives a viral clip's breakdown to write the words from, leaving out blank parts", () => {
    const context = thumbnailContext("Not wrong", null, {
      hook: 'Opens mid-argument: "I am not wrong about this."',
      payoff: "The replay proves her right and chat explodes.",
      whyItWorked: " ",
    })
    expect(context).toContain(
      "This clip went viral. Its breakdown, to write each pick's text from:",
    )
    expect(context).toContain(
      'What hooks viewers: Opens mid-argument: "I am not wrong about this."',
    )
    expect(context).toContain("The payoff: The replay proves her right and chat explodes.")
    expect(context).not.toContain("Why it worked")
  })
})

describe("thumbnailPrompt and thumbnailSchema", () => {
  test("ask for frames in the range shown, and only the arrow as a mark", () => {
    const schema = thumbnailSchema(12)
    const item = schema.properties.picks.items.properties
    expect(item.frame).toEqual({ maximum: 12, minimum: 1, type: "integer" })
    expect(item.mark.enum).toEqual(["arrow", "none"])
    expect(thumbnailPrompt(12, "")).toContain("Read sheet.jpg in this folder, and only that file")
  })

  test("asks for each pick's words in the Short's language when the font can draw it", () => {
    expect(thumbnailPrompt(12, "", "hi-Latn")).toContain("Write each pick's text in Hinglish")
    expect(thumbnailPrompt(12, "", "ko")).not.toContain("Write each pick's text")
    expect(thumbnailPrompt(12, "")).not.toContain("Write each pick's text")
  })
})
