import { describe, expect, test } from "bun:test"

import type { CopyClip } from "../../../../../api/hono/src/lib/publish-copy"
import {
  basicVoiceover,
  finishVoiceover,
  MAX_LINE_WORDS,
  MAX_PLACE_WORDS,
  speakable,
  speakablePlace,
  voiceoverPrompt,
  voiceoverSchema,
  voicedClips,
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

describe("voicedClips", () => {
  test("voices every place of a countdown but the last, which plays first", () => {
    expect(voicedClips("float", 4)).toEqual([1, 2, 3])
    expect(voicedClips("ranked", 3)).toEqual([1, 2])
    expect(voicedClips("top", 2)).toEqual([1])
  })

  test("voices every part of a story but the first, which plays first", () => {
    expect(voicedClips("story", 4)).toEqual([2, 3, 4])
    expect(voicedClips("story", 2)).toEqual([2])
  })

  test("voices both sides of a versus, top first", () => {
    expect(voicedClips("versus", 2)).toEqual([1, 2])
    expect(voicedClips("versus", 1)).toEqual([])
  })

  test("voices nothing on a one-clip template", () => {
    expect(voicedClips("full", 1)).toEqual([])
    expect(voicedClips("split", 1)).toEqual([])
  })
})

describe("voiceoverSchema", () => {
  test("asks for numbered lines only when some clips are voiced, held to their numbers", () => {
    const schema = voiceoverSchema([2, 3])
    expect(schema.required).toContain("places")
    expect(schema.properties.places?.items.properties.place.enum).toEqual([2, 3])
    expect(voiceoverSchema([]).required).not.toContain("places")
    expect(Object.keys(voiceoverSchema([]).properties)).toEqual(["intro", "outro"])
  })
})

describe("finishVoiceover", () => {
  test("drops a line about missing details, and a place falls back to its plain line", () => {
    const lines = finishVoiceover(
      {
        intro: "Waiting for clip details to write voiceover",
        outro: "Chat lost it.",
        places: [{ line: "Unable to complete missing livestream notes", place: 2 }],
      },
      ["Number two, xqc."],
      [2],
    )
    expect(lines).toEqual({ intro: "", outro: "Chat lost it.", places: ["Number two, xqc."] })
  })

  test("cleans both lines and allows an empty closing line", () => {
    expect(finishVoiceover({ intro: " Watch this 🔥 ", outro: "" }, [], [])).toEqual({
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
      [1, 2, 3],
    )
    expect(lines.places).toEqual([
      "And number one broke chat.",
      "Number two gets so much worse.",
      "Number three, he did not see it coming.",
    ])
  })

  test("fills a place Claude left out or left empty with its plain line", () => {
    const lines = finishVoiceover(
      { intro: "Hook", outro: "", places: [{ line: " ", place: 1 }] },
      ["And number one, xqc.", "Number two, zackrawrr."],
      [1, 2],
    )
    expect(lines.places).toEqual(["And number one, xqc.", "Number two, zackrawrr."])
  })

  test("finds a story's lines by their clip numbers, which start at 2", () => {
    const lines = finishVoiceover(
      {
        intro: "He promised chat he would win.",
        outro: "",
        places: [
          { line: "And then it all fell apart.", place: 3 },
          { line: "Then the first try went badly.", place: 2 },
        ],
      },
      ["Part two.", "And the last part."],
      [2, 3],
    )
    expect(lines.places).toEqual(["Then the first try went badly.", "And then it all fell apart."])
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
    expect(
      basicVoiceover([clip("@xqc"), clip("zackrawrr"), clip("ninja")], "x", "float").places,
    ).toEqual(["And number one, xqc.", "Number two, zackrawrr."])
  })

  test("tells a story part by part, every part but the first", () => {
    expect(basicVoiceover([clip("@xqc"), clip("@xqc"), clip("@xqc")], "x", "story")).toEqual({
      intro: "Watch how this xqc stream unfolds.",
      outro: "Chat could not believe it.",
      places: ["Part two.", "And the last part."],
    })
  })

  test("has no place lines for a single clip", () => {
    expect(basicVoiceover([clip("xqc")], "x").places).toEqual([])
  })

  test("stays within the word limit", () => {
    const lines = basicVoiceover([clip("averyveryverylongstreamername")], "y")
    expect(lines.intro.split(" ").length).toBeLessThanOrEqual(MAX_LINE_WORDS)
  })
})

describe("versus voiceover", () => {
  test("asks Claude for a line about each side's reaction, top first", () => {
    const prompt = voiceoverPrompt("Who took it worse?", "versus", [clip("xqc"), clip("kai")])
    expect(prompt).toContain("place 1 about the top streamer's reaction")
    expect(prompt).toContain("Top: xqc.")
    expect(prompt).toContain("Bottom: kai.")
    expect(prompt).toContain("the top first")
  })

  test("names each side without Claude, top first", () => {
    const lines = basicVoiceover([clip("@xqc"), clip("kai")], "x", "versus")
    expect(lines.intro).toBe("xqc and kai saw the same moment.")
    expect(lines.places).toEqual(["Here is how xqc took it.", "And here is kai."])
  })
})

describe("voiceoverPrompt", () => {
  test("asks for the lines in Hinglish first and last, and in English for a language the voice cannot speak", () => {
    const hinglish = voiceoverPrompt("Bhai", "full", [
      clip("TotalGaming093", { language: "hi-Latn" }),
    ])
    expect(hinglish.startsWith("Write every line in Hinglish")).toBe(true)
    expect(hinglish.trimEnd().split("\n").at(-1)).toStartWith("Write every line in Hinglish")
    expect(hinglish).not.toContain("casual spoken English")
    const arabic = voiceoverPrompt("Yalla", "full", [clip("someone", { language: "ar" })])
    expect(arabic).not.toContain("Write every line in")
    expect(arabic).toContain("casual spoken English")
  })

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

  test("asks a story for a line before each part but the first, by clip number", () => {
    const prompt = voiceoverPrompt("He swore he would win", "story", [
      clip("xqc"),
      clip("xqc"),
      clip("xqc"),
    ])
    expect(prompt).toContain("so the intro is read over clip 1")
    expect(prompt).toContain("a line for each of clips 2 to 3")
    expect(prompt).toContain("in the order they play")
    expect(prompt).toContain("Clip 3: xqc.")
    expect(prompt).not.toContain("counts up to #1")
  })
})
