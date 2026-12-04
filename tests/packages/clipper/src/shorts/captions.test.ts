import { describe, expect, test } from "bun:test"

import {
  captionStates,
  groupWords,
  imageList,
  parseWhisper,
  respell,
} from "../../../../../packages/clipper/src/shorts/captions"

const word = (text: string, startMs: number, endMs = startMs + 300) => ({ endMs, startMs, text })

describe("parseWhisper", () => {
  test("reads one timed word per segment and skips what is not speech", () => {
    const words = parseWhisper({
      transcription: [
        { offsets: { from: 0, to: 400 }, text: " [BLANK_AUDIO]" },
        { offsets: { from: 400, to: 700 }, text: " No" },
        { offsets: { from: 700, to: 1000 }, text: " way!" },
        { offsets: { from: 1000, to: 1200 }, text: " (laughs)" },
        { offsets: { from: 1200, to: 1300 }, text: " ..." },
        { offsets: { from: 1300, to: 1500 }, text: " ♪" },
        { text: " untimed" },
      ],
    })
    expect(words).toEqual([word("No", 400), word("way!", 700)])
  })

  test("answers nothing for an empty transcript", () => {
    expect(parseWhisper({})).toEqual([])
  })
})

describe("groupWords", () => {
  test("puts at most three words on screen at once", () => {
    const words = ["he", "did", "not", "see", "that"].map((text, i) => word(text, i * 300))
    expect(groupWords(words).map((group) => group.length)).toEqual([3, 2])
  })

  test("starts a new caption after a pause or the end of a sentence", () => {
    const groups = groupWords([word("what.", 0), word("no", 300), word("way", 2_000)])
    expect(groups.map((group) => group.map((item) => item.text))).toEqual([
      ["what."],
      ["no"],
      ["way"],
    ])
  })

  test("keeps a caption short enough to read", () => {
    const groups = groupWords([word("absolutely", 0), word("unbelievable", 300), word("ok", 600)])
    expect(groups[0]!.map((item) => item.text)).toEqual(["absolutely"])
  })
})

describe("captionStates", () => {
  test("covers the whole video back to back, lighting each word in turn", () => {
    const states = captionStates([[word("no", 1_000), word("way", 1_300)]], 5_000)
    expect(states).toEqual([
      { active: -1, endMs: 1_000, startMs: 0, words: [] },
      { active: 0, endMs: 1_300, startMs: 1_000, words: ["no", "way"] },
      { active: 1, endMs: 2_000, startMs: 1_300, words: ["no", "way"] },
      { active: -1, endMs: 5_000, startMs: 2_000, words: [] },
    ])
  })

  test("runs one caption straight into the next when they follow closely", () => {
    const states = captionStates([[word("one", 0)], [word("two", 400)]], 2_000)
    expect(states.map((state) => [state.startMs, state.endMs, state.words[0]])).toEqual([
      [0, 400, "one"],
      [400, 1_100, "two"],
      [1_100, 2_000, undefined],
    ])
  })

  test("stops at the end of the video", () => {
    const states = captionStates([[word("late", 900, 1_400)]], 1_000)
    expect(states.at(-1)).toEqual({ active: 0, endMs: 1_000, startMs: 900, words: ["late"] })
  })
})

describe("imageList", () => {
  test("holds each image for its time and names the last one twice", () => {
    expect(
      imageList([
        { durationMs: 1_000, file: "a.png" },
        { durationMs: 250, file: "it's.png" },
      ]),
    ).toBe(
      [
        "ffconcat version 1.0",
        "file 'a.png'",
        "duration 1.000",
        "file 'it'\\''s.png'",
        "duration 0.250",
        "file 'it'\\''s.png'",
      ].join("\n"),
    )
  })
})

describe("respell", () => {
  const line = { endMs: 3_000, startMs: 300, text: "Zack was not ready for this." }

  test("spells a word heard during a line the way the line does, keeping its punctuation", () => {
    expect(respell([word("Zach,", 100)], [line])[0]!.text).toBe("Zack,")
  })

  test("leaves words that already match, are far off, or are heard outside the line", () => {
    const words = [word("was", 600), word("pizza", 900), word("Zach", 5_000), word("to", 1_000)]
    expect(respell(words, [line]).map((item) => item.text)).toEqual(["was", "pizza", "Zach", "to"])
  })

  test("changes nothing without a voiceover", () => {
    expect(respell([word("Zach", 100)], [])[0]!.text).toBe("Zach")
  })
})
