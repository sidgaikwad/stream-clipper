import { describe, expect, test } from "bun:test"

import {
  basicCopy,
  channelUrl,
  chatSample,
  copyPrompt,
  credits,
  finishCopy,
  fitTags,
  fitTitle,
  type CopyClip,
} from "../../../../../api/hono/src/lib/publish-copy"
import { tagsLength } from "../../../../../api/hono/src/lib/youtube"

const kick: CopyClip = {
  channelName: "xqc",
  chat: ["OMEGALUL (x12)", "no way"],
  platform: "kick",
  reviewReason: "Chat erupts when the run ends on the last jump.",
  reviewTitle: "xQc loses it on the final jump",
}
const youtube: CopyClip = {
  channelName: "@IShowSpeed",
  chat: [],
  platform: "youtube",
  reviewReason: null,
  reviewTitle: null,
}

describe("channelUrl and credits", () => {
  test("link each streamer on their platform, once", () => {
    expect(channelUrl("kick", "xqc")).toBe("https://kick.com/xqc")
    expect(channelUrl("twitch", "kaicenat")).toBe("https://www.twitch.tv/kaicenat")
    expect(channelUrl("youtube", "@IShowSpeed")).toBe("https://www.youtube.com/@IShowSpeed")
    expect(credits([kick, kick, youtube])).toEqual([
      "xqc: https://kick.com/xqc",
      "IShowSpeed: https://www.youtube.com/@IShowSpeed",
    ])
  })
})

describe("chatSample", () => {
  test("puts the most repeated reactions first and counts them", () => {
    expect(chatSample(["W", "lol", "W", "  W ", "OMEGALUL", "lol", ""], 3)).toEqual([
      "W (x3)",
      "lol (x2)",
      "OMEGALUL",
    ])
  })
})

describe("fitTitle and fitTags", () => {
  test("keep a title inside YouTube's limit and rules", () => {
    expect(fitTitle("  a <b>  c ")).toBe("a b c")
    expect([...fitTitle("x".repeat(150))].length).toBe(100)
  })

  test("drop repeats, hashes and commas, and stop at 500 characters as YouTube counts them", () => {
    expect(fitTags(["#xqc", "XQC", "kick, clips", "stream highlights"])).toEqual([
      "xqc",
      "kick clips",
      "stream highlights",
    ])
    const many = fitTags(Array.from({ length: 80 }, (_, index) => `long tag number ${index}`))
    expect(tagsLength(many)).toBeLessThanOrEqual(500)
    expect(many.length).toBeGreaterThan(10)
  })
})

describe("basicCopy", () => {
  test("builds a credited description and tags from the clips", () => {
    const copy = basicCopy("Top 2 moments this week", [kick, youtube])
    expect(copy.title).toBe("Top 2 moments this week #shorts")
    expect(copy.description).toContain("Chat erupts when the run ends on the last jump.")
    expect(copy.description).toContain("Watch them live:\nxqc: https://kick.com/xqc")
    expect(copy.description.split("\n\n")).toHaveLength(3)
    expect(copy.description).toContain("#shorts #xqc #IShowSpeed #streamer")
    expect(copy.tags.slice(0, 2)).toEqual(["xqc", "IShowSpeed"])
    expect(copy.tags).toContain("Kick clips")
  })

  test("names the streamers when the Short has no title, and copes with no clips at all", () => {
    expect(basicCopy("", [kick]).title).toBe("xqc moments #shorts")
    expect(basicCopy("", []).title).toBe("Stream moments #shorts")
  })
})

describe("copyPrompt", () => {
  test("gives Claude each clip's streamer, notes and chat, and nothing it would have to guess", () => {
    const prompt = copyPrompt("Top 2", "float", [kick, youtube])
    expect(prompt).toContain("Clip 1: xqc on Kick.")
    expect(prompt).toContain("Why it was clipped: Chat erupts")
    expect(prompt).toContain("Chat during it: OMEGALUL (x12) | no way")
    expect(prompt).toContain("Clip 2: IShowSpeed on YouTube.")
    expect(prompt).not.toContain("Rated title: null")
    expect(prompt).not.toMatch(/\n\n\n/)
  })
})

describe("finishCopy", () => {
  test("holds Claude's answer to the limits and adds the credits it was told to leave out", () => {
    const copy = finishCopy(
      {
        description: "He was one jump away.",
        hashtags: ["#xqc", "speedrun"],
        tags: ["xqc rage", "xqc"],
        title: "xQc was ONE jump away <3",
      },
      [kick],
    )
    expect(copy.title).toBe("xQc was ONE jump away 3 #shorts")
    expect(copy.description.startsWith("He was one jump away.\n\nWatch them live:")).toBe(true)
    expect(copy.description.endsWith("#shorts #xqc #speedrun")).toBe(true)
    expect(copy.tags.slice(0, 3)).toEqual(["xqc rage", "xqc", "xqc clips"])
  })
})
