import { describe, expect, test } from "bun:test"

import type { CopyClip } from "../../../../../api/hono/src/lib/publish-copy"
import {
  basicVoiceover,
  finishVoiceover,
  MAX_LINE_WORDS,
  speakable,
  voiceoverPrompt,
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
})

describe("finishVoiceover", () => {
  test("cleans both lines and allows an empty closing line", () => {
    expect(finishVoiceover({ intro: " Watch this 🔥 ", outro: "" })).toEqual({
      intro: "Watch this",
      outro: "",
    })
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
  })
})
