import { describe, expect, test } from "bun:test"

import {
  basicCopy,
  channelUrl,
  chatSample,
  clipNotes,
  copyPrompt,
  credits,
  finishCopy,
  fitTags,
  fitTitle,
  isNonAnswer,
  NO_META_RULE,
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
const viralCopy: CopyClip = {
  ...youtube,
  reviewTitle: "iShowSpeed Gets A Job at KFC!",
  story: {
    hook: "First time making fried chicken, let's go!",
    payoff: "At 0:41 he reveals the finished chicken.",
    setup: "He fumbles a KFC drive-through order.",
    transcript: "[0:00] First time making fried chicken, let's go!\n[0:05] What do you want?",
    whyItWorked: "Confidence meets chaos.",
  },
}

describe("clipNotes", () => {
  test("gives a clip's rated title, reason and chat", () => {
    expect(clipNotes(kick).filter(Boolean)).toEqual([
      "Rated title: xQc loses it on the final jump",
      "Why it was clipped: Chat erupts when the run ends on the last jump.",
      "Chat during it: OMEGALUL (x12) | no way",
    ])
  })

  test("gives a clip with no notes or chat what is said in it, on one line", () => {
    const quiet = {
      ...kick,
      chat: [],
      reviewReason: null,
      reviewTitle: null,
      transcript: "[0:00] I told chat\n[0:05] I would never lose",
    }
    expect(clipNotes(quiet).filter(Boolean)).toEqual([
      "What is said, a rough machine transcript: [0:00] I told chat [0:05] I would never lose",
    ])
  })

  test("gives a viral copy, which has no notes or chat, its breakdown on single lines", () => {
    const notes = clipNotes(viralCopy).filter(Boolean)
    expect(notes).toEqual([
      "Title: iShowSpeed Gets A Job at KFC!",
      "It went viral. What a breakdown of it found:",
      "- What hooks viewers: First time making fried chicken, let's go!",
      "- The setup: He fumbles a KFC drive-through order.",
      "- The payoff: At 0:41 he reveals the finished chicken.",
      "- Why it worked: Confidence meets chaos.",
      "- What is said: [0:00] First time making fried chicken, let's go! [0:05] What do you want?",
    ])
  })
})

describe("isNonAnswer", () => {
  test("catches an answer about the prompt instead of for the viewer", () => {
    for (const text of [
      "Unable to complete missing livestream notes",
      "Waiting for clip details to write voiceover",
      "Not enough information to write a hook",
      "Missing chat and notes",
      "I cannot write this without details",
      "I need the livestream notes and",
      "Please provide more context",
    ]) {
      expect(isNonAnswer(text)).toBe(true)
    }
  })

  test("lets real lines through, even ones with similar words", () => {
    for (const text of [
      "First time making fried chicken",
      "He can't believe what happened",
      "Waiting for this moment all stream",
      "Nobody saw this coming",
      "He needs the win so badly",
      "Chat had notes on that play",
    ]) {
      expect(isNonAnswer(text)).toBe(false)
    }
  })
})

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

  test("works from a viral copy's breakdown, and asks for an answer even with little to go on", () => {
    const prompt = copyPrompt("KFC", "full", [viralCopy])
    expect(prompt).toContain(NO_META_RULE)
    expect(prompt).toContain("- What hooks viewers: First time making fried chicken, let's go!")
    expect(prompt).not.toMatch(/\n\n\n/)
  })

  test("asks for the copy in the clips' language, any script, since it is not drawn", () => {
    expect(copyPrompt("Bhai", "full", [{ ...kick, language: "hi-Latn" }])).toContain(
      "Write the title, the description, the hashtags and most of the tags in Hinglish",
    )
    expect(copyPrompt("Yalla", "full", [{ ...kick, language: "ar" }])).toContain("in Arabic")
    expect(copyPrompt("Top 2", "full", [kick])).not.toContain("Write the title, the description")
  })

  test("asks for the copy last, as a draft a person checks, so words alone are enough", () => {
    const prompt = copyPrompt("Oven", "full", [
      { ...kick, chat: [], transcript: "[0:00] not on fire" },
    ])
    expect(prompt).toContain("What is said, a rough machine transcript: [0:00] not on fire")
    expect(prompt.trimEnd()).toEndWith("Write them now.")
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
