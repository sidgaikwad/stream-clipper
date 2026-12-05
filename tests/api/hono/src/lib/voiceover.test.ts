import { describe, expect, test } from "bun:test"

import type { CopyClip } from "../../../../../api/hono/src/lib/publish-copy"
import {
  basicVoiceover,
  finishVoiceover,
  MAX_LINE_WORDS,
  MAX_PLACE_WORDS,
  placeLineCount,
  speakable,
  speakablePlace,
  voiceoverPrompt,
  voiceoverSchema,
} from "../../../../../api/hono/src/lib/voiceover"

const clip = (channelName: string, extra: Partial<CopyClip> = {}): CopyClip => ({
  channelName,
  chat: [],
  platform: "twitch",
  reviewReason: null,
  reviewTitle: null,
  ...extra,
})

describe("speakable", () => {
  test("drops what a voice cannot read", () => {
    expect(speakable('"No way" 😂 #shorts [laughs] @xqc https://x.com/a')).toBe("No way xqc")
  })

  test("keeps the line to its word limit, cut at a word", () => {
    const long = Array.from({ length: 14 }, (_, index) => `word${index},`).join(" ")
    const line = speakable(long)
    expect(line.split(" ")).toHaveLength(MAX_LINE_WORDS)
    expect(line.endsWith(",")).toBe(false)
  })

  test("leaves an ordinary line as it is", () => {
    expect(speakable("Chat is still recovering.")).toBe("Chat is still recovering.")
  })

  test("takes a shorter limit for a place's line", () => {
    const long = Array.from({ length: 14 }, (_, index) => `word${index}`).join(" ")
    expect(speakablePlace(long).split(" ")).toHaveLength(MAX_PLACE_WORDS)
  })
})

describe("placeLineCount", () => {
  test("gives every place of a countdown a line but the one played first", () => {
    expect(placeLineCount("float", 4)).toBe(3)
    expect(placeLineCount("top", 2)).toBe(1)
  })

  test("gives a one-clip template none", () => {
    expect(placeLineCount("full", 1)).toBe(0)
    expect(placeLineCount("split", 1)).toBe(0)
  })
})

describe("voiceoverSchema", () => {
  test("asks for numbered place lines only on a countdown", () => {
    expect(voiceoverSchema(3).required).toContain("places")
    expect(voiceoverSchema(0).required).not.toContain("places")
    expect(Object.keys(voiceoverSchema(0).properties)).toEqual(["intro", "outro"])
  })
})

describe("finishVoiceover", () => {
  test("cleans both lines and allows an empty closing line", () => {
    expect(finishVoiceover({ intro: " Watch this 🔥 ", outro: "" }, [])).toEqual({
      intro: "Watch this",
      outro: "",
      places: [],
    })
  })

  test("puts each place's line in its place, whatever order Claude gave them in", () => {
    const lines = finishVoiceover(
      {
        intro: "Four moments chat will never forget.",
        outro: "",
        places: [
          { line: "Number three, he did not see it coming.", place: 3 },
          { line: "And number one 🔥 broke chat.", place: 1 },
          { line: "Number two gets so much worse.", place: 2 },
        ],
      },
      ["basic one", "basic two", "basic three"],
    )
    expect(lines.places).toEqual([
      "And number one broke chat.",
      "Number two gets so much worse.",
      "Number three, he did not see it coming.",
    ])
  })

  test("fills a place Claude left out or left empty with its plain line", () => {
    const lines = finishVoiceover({ intro: "Hook", outro: "", places: [{ line: " ", place: 1 }] }, [
      "And number one, xqc.",
      "Number two, zackrawrr.",
    ])
    expect(lines.places).toEqual(["And number one, xqc.", "Number two, zackrawrr."])
  })
})

describe("basicVoiceover", () => {
  test("names the streamer of a single clip and stays the same for the same clip", () => {
    const lines = basicVoiceover([clip("@zackrawrr")], "clip-1")
    expect(lines.intro).toContain("zackrawrr")
    expect(lines.outro.length).toBeGreaterThan(0)
    expect(basicVoiceover([clip("@zackrawrr")], "clip-1")).toEqual(lines)
  })

  test("counts the moments of a countdown", () => {
    expect(basicVoiceover([clip("a"), clip("b"), clip("c")], "x").intro).toBe(
      "3 moments that broke chat.",
    )
  })

  test("names each place of a countdown but the last, first place first", () => {
    expect(basicVoiceover([clip("@xqc"), clip("zackrawrr"), clip("ninja")], "x", 2).places).toEqual(
      ["And number one, xqc.", "Number two, zackrawrr."],
    )
  })

  test("has no place lines for a single clip", () => {
    expect(basicVoiceover([clip("xqc")], "x").places).toEqual([])
  })

  test("stays within the word limit", () => {
    const lines = basicVoiceover([clip("averyveryverylongstreamername")], "y")
    expect(lines.intro.split(" ").length).toBeLessThanOrEqual(MAX_LINE_WORDS)
  })
})

describe("voiceoverPrompt", () => {
  test("gives Claude the clips' notes and chat and asks for two short lines", () => {
    const prompt = voiceoverPrompt("He did not see that coming", "full", [
      clip("xqc", { chat: ["OMEGALUL (x12)"], reviewReason: "He fell off his chair" }),
    ])
    expect(prompt).toContain(`at most ${MAX_LINE_WORDS} words`)
    expect(prompt).toContain("Clip 1: xqc.")
    expect(prompt).toContain("Why it was clipped: He fell off his chair")
    expect(prompt).toContain("Chat during it: OMEGALUL (x12)")
    expect(prompt).not.toContain("\n\n\n")
    expect(prompt).not.toContain("places:")
  })

  test("asks a countdown for a numbered line before each place but the first played", () => {
    const prompt = voiceoverPrompt("Top 3 rage moments", "float", [
      clip("xqc"),
      clip("zackrawrr"),
      clip("ninja"),
    ])
    expect(prompt).toContain("it plays #3 first and counts up to #1")
    expect(prompt).toContain("a line for each of #2 down to #1")
    expect(prompt).toContain(`at most ${MAX_PLACE_WORDS} words each`)
    expect(prompt).toContain("#1: xqc.")
    expect(prompt).toContain("#3: ninja.")
  })
})
