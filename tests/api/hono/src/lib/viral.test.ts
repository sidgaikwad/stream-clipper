import { describe, expect, test } from "bun:test"

import { clipFolder } from "../../../../../api/hono/src/lib/clips"
import {
  basicStory,
  filterViral,
  finishStory,
  idleFetch,
  sameChannel,
  sortViral,
  storyPrompt,
  trackedOnly,
  transcriptText,
  viralClipKey,
  viralClipValues,
  viralFolderOf,
  viralFolderOfClip,
  viralId,
  viralStorySchema,
} from "../../../../../api/hono/src/lib/viral"

type ViralMeta = Parameters<typeof storyPrompt>[0]

const meta = (overrides: Partial<ViralMeta> = {}): ViralMeta => ({
  channel: "pokimane",
  createdAt: null,
  durationMs: 30_000,
  id: "2978435372",
  platform: "twitch",
  savedAt: "2026-12-05T10:00:00.000Z",
  title: "she was right all along",
  url: "https://www.twitch.tv/pokimane/clip/x",
  views: 12_345,
  ...overrides,
})

describe("viralId and viralFolderOf", () => {
  test("round-trip a clip's folder, with or without the video name", () => {
    const id = viralId("youtube/@Valkyrae/gH53wo7vSt4/clip.mp4")
    expect(id).toBe(viralId("youtube/@Valkyrae/gH53wo7vSt4"))
    expect(id).not.toContain("/")
    expect(viralFolderOf(id)).toBe("youtube/@Valkyrae/gH53wo7vSt4")
  })

  test("refuse anything that could leave the viral root or is not a clip folder", () => {
    for (const folder of [
      "twitch/../x",
      "twitch/..",
      "../../etc/passwd",
      "twitch/a",
      "vimeo/a/b",
      "twitch/a/b/c",
    ]) {
      expect(viralFolderOf(Buffer.from(folder).toString("base64url"))).toBeNull()
    }
    expect(viralFolderOf("not base64 at all!")).toBeNull()
  })
})

describe("viralClipKey", () => {
  test("gives the copy a stream folder of its own in the shape a clip delete removes", () => {
    const key = viralClipKey("youtube/@Valkyrae/gH53wo7vSt4")
    expect(key).toBe("viral-youtube-@Valkyrae/gH53wo7vSt4/clip.mp4")
    expect(clipFolder("/clips", key)).toBe("/clips/viral-youtube-@Valkyrae/gH53wo7vSt4")
  })
})

describe("viralFolderOfClip", () => {
  test("reads a copy's viral folder back from its key", () => {
    for (const folder of ["youtube/@Valkyrae/gH53wo7vSt4", "kick/some-streamer/clip_01"]) {
      expect(viralFolderOfClip(viralClipKey(folder))).toBe(folder)
    }
  })

  test("gives nothing for a clip that is not a viral copy, or a key that could climb out", () => {
    for (const key of [
      "twitch-xqc/2026-12-05_10-00-00/clip.mp4",
      "viral-vimeo-a/b/clip.mp4",
      "viral-twitch-../b/clip.mp4",
      "viral-twitch-a/b/c/clip.mp4",
      "viral-twitch-a/b/meta.json",
    ]) {
      expect(viralFolderOfClip(key)).toBeNull()
    }
  })
})

describe("viralClipValues", () => {
  test("names the clip by its title, keeps its views and links back to the original", () => {
    expect(
      viralClipValues({
        channelId: "c1",
        durationMs: 30_000,
        fileKey: "viral-twitch-pokimane/2978435372/clip.mp4",
        meta: meta({ title: "  she was right all along " }),
        userId: "u1",
      }),
    ).toEqual({
      channelId: "c1",
      channelName: "pokimane",
      durationMs: 30_000,
      fileKey: "viral-twitch-pokimane/2978435372/clip.mp4",
      platform: "twitch",
      reviewReason: null,
      reviewScore: null,
      reviewTitle: "she was right all along",
      signal: "viral",
      sourceOffsetMs: null,
      sourceUrl: "https://www.twitch.tv/pokimane/clip/x",
      spikeBaseline: 0,
      spikeValue: 12_345,
      startedAt: null,
      userId: "u1",
    })
  })

  test("leaves an untitled clip unnamed, so it reads as a clip from its streamer", () => {
    const values = viralClipValues({
      channelId: null,
      durationMs: 1,
      fileKey: "k",
      meta: meta({ title: " " }),
      userId: "u1",
    })
    expect(values.reviewTitle).toBeNull()
  })
})

describe("trackedOnly", () => {
  test("keeps the clips of tracked channels, names compared without case", () => {
    const clips = [
      { meta: meta() },
      { meta: meta({ channel: "@Valkyrae", platform: "youtube" }) },
      { meta: meta({ channel: "xqc" }) },
      { meta: meta({ channel: "pokimane", platform: "kick" }) },
    ]
    const kept = trackedOnly(clips, [
      { name: "pokimane", platform: "twitch" },
      { name: "@valkyrae", platform: "youtube" },
    ])
    expect(kept.map((clip) => `${clip.meta.platform}:${clip.meta.channel}`)).toEqual([
      "twitch:pokimane",
      "youtube:@Valkyrae",
    ])
  })
})

describe("transcriptText", () => {
  test("starts a timestamped line every few seconds", () => {
    const words = [
      { startMs: 0, text: "I" },
      { startMs: 400, text: "am" },
      { startMs: 5200, text: "right" },
      { startMs: 61_000, text: "see?" },
    ]
    expect(transcriptText(words)).toBe("[0:00] I am\n[0:05] right\n[1:01] see?")
  })

  test("is empty for a clip with no speech", () => {
    expect(transcriptText([])).toBe("")
  })
})

describe("storyPrompt", () => {
  test("names the streamer, the numbers, and the words", () => {
    const prompt = storyPrompt(meta({ channel: "@Valkyrae", platform: "youtube" }), "[0:00] hi")
    expect(prompt).toContain("Valkyrae on YouTube: 12,345 views, 30 seconds long")
    expect(prompt).toContain("[0:00] hi")
    expect(prompt).not.toContain("@Valkyrae")
  })

  test("says so when there is no speech", () => {
    expect(storyPrompt(meta({ durationMs: null }), "")).toContain("no speech was found")
  })

  test("asks for the breakdown in Hinglish first and last for a Hindi creator", () => {
    const prompt = storyPrompt(meta(), "[0:00] bhai", "hi-Latn")
    expect(prompt.startsWith("Write every field in Hinglish")).toBe(true)
    expect(prompt.trimEnd().split("\n").at(-1)).toStartWith("Write every field in Hinglish")
    expect(prompt).toContain("Write it now.")
    const english = storyPrompt(meta(), "[0:00] hi")
    expect(english).not.toContain("Write every field in")
    expect(english.trimEnd()).toEndWith("Write it now.")
  })
})

describe("basicStory", () => {
  test("quotes the opening and closing words", () => {
    const spoken = Array.from({ length: 40 }, (_, index) => `w${index}`)
    const story = basicStory(meta(), spoken)
    expect(story.hook).toBe(`Opens on: "${spoken.slice(0, 12).join(" ")}"`)
    expect(story.payoff).toBe(`Ends on: "${spoken.slice(-12).join(" ")}"`)
    expect(story.setup.startsWith('In between: "w12')).toBe(true)
    expect(story.template).toContain("30s")
    expect(story.whyItWorked).toContain("12,345 views on Twitch")
  })

  test("falls back to the title when nothing was said", () => {
    const story = basicStory(meta({ durationMs: null }), [])
    expect(story.hook).toContain("she was right all along")
    expect(story.template).toContain("a short clip")
  })
})

describe("finishStory", () => {
  test("tidies each field to one capped line and keeps the transcript whole", () => {
    const long = "word ".repeat(200)
    const story = finishStory(
      {
        hook: "  a\n\nhook ",
        payoff: long,
        setup: "s",
        template: "t",
        titleIdea: "x".repeat(150),
        whyItWorked: "w",
      },
      "[0:00] a\n[0:05] b",
      "ai",
    )
    expect(story.hook).toBe("a hook")
    expect(story.payoff.length).toBeLessThanOrEqual(400)
    expect(story.payoff.endsWith("...")).toBe(true)
    expect(story.titleIdea.length).toBe(100)
    expect(story.transcript).toBe("[0:00] a\n[0:05] b")
    expect(story.by).toBe("ai")
  })
})

describe("viralStorySchema", () => {
  test("asks for every field the story stores, except who wrote it and the transcript", () => {
    expect(viralStorySchema.required).toEqual([
      "hook",
      "payoff",
      "setup",
      "template",
      "titleIdea",
      "whyItWorked",
    ])
  })
})

describe("idleFetch", () => {
  test("is a fresh state each time", () => {
    const first = idleFetch()
    first.saved = 3
    expect(idleFetch().saved).toBe(0)
    expect(idleFetch().skipped).toBe(0)
    expect(idleFetch().status).toBe("idle")
  })

  test("is for every streamer and added nobody", () => {
    expect(idleFetch().channel).toBeNull()
    expect(idleFetch().added).toBe(false)
  })
})

const listed = (fileKey: string, overrides: Partial<ViralMeta>) => ({
  fileKey,
  meta: meta(overrides),
})

describe("filterViral", () => {
  const clips = [
    listed("twitch/pokimane/a/clip.mp4", { title: "Chat lost it", views: 800 }),
    listed("twitch/pokimane/b/clip.mp4", { title: "She was right all along", views: 25_000 }),
    listed("kick/xqc/c/clip.mp4", {
      channel: "xqc",
      platform: "kick",
      title: "Juice",
      views: 90_000,
    }),
  ]
  const keys = (rows: typeof clips) => rows.map((row) => row.fileKey.split("/")[2])

  test("drops clips under the views floor", () => {
    expect(keys(filterViral(clips, { minViews: 10_000 }))).toEqual(["b", "c"])
    expect(keys(filterViral(clips, {}))).toEqual(["a", "b", "c"])
  })

  test("matches every typed word in the title or the streamer name, any case", () => {
    expect(keys(filterViral(clips, { q: "RIGHT along" }))).toEqual(["b"])
    expect(keys(filterViral(clips, { q: "xqc" }))).toEqual(["c"])
    expect(keys(filterViral(clips, { q: "pokimane chat" }))).toEqual(["a"])
    expect(keys(filterViral(clips, { q: "  " }))).toEqual(["a", "b", "c"])
  })

  test("narrows to one platform", () => {
    expect(keys(filterViral(clips, { platform: "kick" }))).toEqual(["c"])
  })

  test("narrows to one streamer on one platform, any case", () => {
    const pokimane = { name: "pokimane", platform: "twitch" }
    expect(keys(filterViral(clips, { channel: { name: "XQC", platform: "kick" } }))).toEqual(["c"])
    expect(keys(filterViral(clips, { channel: pokimane }))).toEqual(["a", "b"])
    expect(keys(filterViral(clips, { channel: { name: "xqc", platform: "twitch" } }))).toEqual([])
  })

  test("keeps the other filters with a streamer", () => {
    const channel = { name: "pokimane", platform: "twitch" }
    expect(keys(filterViral(clips, { channel, minViews: 10_000 }))).toEqual(["b"])
  })
})

describe("sameChannel", () => {
  test("is the same handle on the same platform, whatever the case", () => {
    const speed = { name: "@IShowSpeed", platform: "youtube" }
    expect(sameChannel(speed, { name: "@ishowspeed", platform: "youtube" })).toBe(true)
    expect(sameChannel(speed, { name: "@IShowSpeed", platform: "kick" })).toBe(false)
  })
})

describe("sortViral", () => {
  const clips = [
    listed("t/p/a/clip.mp4", { createdAt: "2026-12-01T00:00:00.000Z", views: 500 }),
    listed("t/p/b/clip.mp4", { createdAt: null, views: 50_000 }),
    listed("t/p/c/clip.mp4", { createdAt: "2026-12-04T00:00:00.000Z", views: 500 }),
  ]
  const keys = (rows: typeof clips) => rows.map((row) => row.fileKey.split("/")[2])

  test("orders by views either way, a tie by file key", () => {
    expect(keys(sortViral(clips, "views", "desc"))).toEqual(["b", "a", "c"])
    expect(keys(sortViral(clips, "views", "asc"))).toEqual(["a", "c", "b"])
  })

  test("puts a clip with no date last both ways", () => {
    expect(keys(sortViral(clips, "createdAt", "desc"))).toEqual(["c", "a", "b"])
    expect(keys(sortViral(clips, "createdAt", "asc"))).toEqual(["a", "c", "b"])
  })
})
