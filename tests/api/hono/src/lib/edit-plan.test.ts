import { describe, expect, test } from "bun:test"

import {
  basicPlan,
  finishPlan,
  fitTemplate,
  MAX_HOOK_WORDS,
  MAX_SUGGESTIONS,
  MIN_SUGGESTIONS,
  newClipCount,
  planPrompt,
  planSchema,
  restoredPlan,
  streamsOf,
  TEMPLATE_GUIDE,
  toppedUp,
  unalias,
  withClips,
  type EditPlan,
  type PlanAnswer,
  type PlanClip,
} from "../../../../../api/hono/src/lib/edit-plan"

const HOUR = 60 * 60_000
const T0 = Date.parse("2026-12-05T08:00:00.000Z")

const clip = (id: string, extra: Partial<PlanClip> = {}): PlanClip => ({
  at: T0,
  channelName: "pixelpete",
  chat: [],
  durationMs: 40_000,
  id,
  language: null,
  momentSeconds: 30,
  platform: "twitch",
  reviewReason: null,
  reviewScore: null,
  reviewTitle: null,
  signal: "chat",
  stream: { key: `live:${id}`, label: "pixelpete live, 2026-12-05" },
  transcript: "",
  ...extra,
})

const answer = (suggestions: Partial<PlanAnswer["suggestions"][number]>[]): PlanAnswer => ({
  suggestions: suggestions.map((suggestion) => ({
    clips: [],
    hook: "Wait for it",
    kind: "countdown",
    reason: "Because.",
    template: "float",
    templateNote: "",
    thumbnailText: "NO WAY",
    title: "A title",
    voiceoverIntro: "Here we go.",
    voiceoverOutro: "",
    voiceoverPlaces: [],
    ...suggestion,
  })),
})

const library = [clip("a"), clip("b"), clip("c", { channelName: "novaqueen" })]

describe("streamsOf", () => {
  test("a channel's clips within hours of each other are one stream", () => {
    const streams = streamsOf([
      { at: T0, channelName: "pixelpete", id: "1", platform: "twitch", vod: null },
      { at: T0 + 2 * HOUR, channelName: "PixelPete", id: "2", platform: "twitch", vod: null },
      { at: T0 + 6 * HOUR, channelName: "pixelpete", id: "3", platform: "twitch", vod: null },
    ])
    expect(streams.get("1")!.key).toBe(streams.get("2")!.key)
    expect(streams.get("3")!.key).not.toBe(streams.get("1")!.key)
    expect(streams.get("1")!.label).toBe("pixelpete live, 2026-12-05")
  })

  test("a clip from a past stream is grouped by the stream it came from", () => {
    const streams = streamsOf([
      {
        at: null,
        channelName: "@nova",
        id: "1",
        platform: "youtube",
        vod: { id: "v1", title: "Finals" },
      },
      {
        at: null,
        channelName: "@nova",
        id: "2",
        platform: "youtube",
        vod: { id: "v1", title: "Finals" },
      },
    ])
    expect(streams.get("1")).toEqual({ key: "vod:youtube:v1", label: 'nova past stream "Finals"' })
    expect(streams.get("2")!.key).toBe("vod:youtube:v1")
  })
})

describe("planPrompt", () => {
  test("names each clip briefly, with its notes, words and chat", () => {
    const prompt = planPrompt(
      [
        clip("a", {
          chat: ["KEKW (x3)"],
          reviewReason: "He slams the desk.",
          reviewScore: 8,
          reviewTitle: "Pete rage quits",
          transcript: "[0:04] one HP I had it",
        }),
        clip("b"),
      ],
      [],
      ["float", "full"],
    )
    expect(prompt).toContain(
      "c1: pixelpete on Twitch, from pixelpete live, 2026-12-05 at 2026-12-05 08:00 UTC, 40s long, the moment about 30s in.",
    )
    expect(prompt).toContain(
      'Rated 8/10: "Pete rage quits". Why it was clipped: He slams the desk.',
    )
    expect(prompt).toContain("Said: [0:04] one HP I had it")
    expect(prompt).toContain("Chat: KEKW (x3)")
    expect(prompt).toContain("c2: pixelpete")
    expect(prompt).toContain("Said: (no transcript)")
  })

  test("marks a clip to write its Short in Hinglish, and leaves English and undrawable ones unmarked", () => {
    const prompt = planPrompt(
      [
        clip("a", { language: "hi-Latn" }),
        clip("b", { language: "en" }),
        clip("c", { language: "ar" }),
      ],
      [],
      ["full"],
    )
    expect(prompt).toContain("Write its Short in: Hinglish")
    expect(prompt.match(/Write its Short in:/g)).toHaveLength(1)
    expect(prompt).toContain(
      "its voice lines too when the voice speaks it (Spanish, French, Hindi, Hinglish, Italian, Portuguese)",
    )
  })

  test("says why a clip has no chat, and asks for suggestions last so words alone are enough", () => {
    const prompt = planPrompt(
      [
        clip("a", { signal: "audio", transcript: "[0:00] I could buy a house" }),
        clip("b", { signal: "viral" }),
        clip("c"),
      ],
      [],
      ["full"],
    )
    expect(prompt).toContain("Chat: none saved, it was cut where the stream got loud.")
    expect(prompt).toContain("Chat: none, it is a clip that went viral on its own.")
    expect(prompt).toContain("Chat: (none)")
    expect(prompt).toContain("that is enough to plan from")
    expect(prompt.trimEnd()).toEndWith(
      `Give ${MIN_SUGGESTIONS} to ${MAX_SUGGESTIONS} suggestions now.`,
    )
  })

  test("lists only the templates offered, and viral stories when there are some", () => {
    const without = planPrompt([clip("a")], [], ["float", "full"])
    expect(without).toContain(`- full: ${TEMPLATE_GUIDE.full.text}`)
    expect(without).not.toContain("- split:")
    expect(without).not.toContain("went viral")
    const withExamples = planPrompt(
      [clip("a")],
      [
        {
          channel: "@nova",
          hook: "She says she cannot lose",
          template: "[Streamer] boasts -> fails",
          titleIdea: "[Streamer] said what",
          views: 120000,
          whyItWorked: "The boast sets up the fail.",
        },
      ],
      ["float"],
    )
    expect(withExamples).toContain("nova, 120,000 views. Hook: She says she cannot lose")
  })
})

describe("planSchema", () => {
  test("holds the template to the ones offered", () => {
    const schema = planSchema(["float", "full"])
    const item = schema.properties.suggestions.items.properties
    expect(item.template.enum).toEqual(["float", "full"])
    expect(item.kind.enum).toEqual(["coldOpen", "countdown", "crossover", "story"])
  })
})

describe("fitTemplate", () => {
  const plain = { backgrounds: false, kind: "countdown" as const }

  test("one clip goes on a one-clip template", () => {
    expect(fitTemplate("float", 1, plain)).toBe("full")
    expect(fitTemplate("story", 1, { ...plain, kind: "story" })).toBe("full")
    expect(fitTemplate("top", 3, { ...plain, kind: "coldOpen" })).toBe("full")
  })

  test("several clips go on a story when they tell one, a versus for two streamers on one moment, a countdown otherwise", () => {
    expect(fitTemplate("full", 3, plain)).toBe("float")
    expect(fitTemplate("full", 3, { ...plain, kind: "story" })).toBe("story")
    expect(fitTemplate("full", 2, { ...plain, kind: "crossover" })).toBe("versus")
    expect(fitTemplate("full", 3, { ...plain, kind: "crossover" })).toBe("story")
    expect(fitTemplate("top", 3, { ...plain, kind: "story" })).toBe("top")
  })

  test("split needs background footage", () => {
    expect(fitTemplate("split", 1, plain)).toBe("full")
    expect(fitTemplate("split", 1, { ...plain, backgrounds: true })).toBe("split")
  })
})

describe("finishPlan", () => {
  test("maps clip names back to ids, in order, with their details", () => {
    const [suggestion] = finishPlan(
      answer([
        {
          clips: [{ clip: "c2" }, { clip: "c1" }],
        },
      ]),
      library,
      { backgrounds: false },
    )
    expect(suggestion!.clips.map((entry) => entry.clipId)).toEqual(["b", "a"])
    expect(suggestion!.clips[0]).toEqual({
      channelName: "pixelpete",
      clipId: "b",
      durationMs: 40_000,
      platform: "twitch",
      reviewScore: null,
      reviewTitle: null,
      startSeconds: null,
    })
    expect(suggestion!.id).toHaveLength(8)
  })

  test("leaves every clip to start before its own moment, whatever start Claude adds", () => {
    const loose = { suggestions: [{ clips: [{ clip: "c1" }, { clip: "c2" }] }] }
    const [suggestion] = finishPlan(
      answer(loose.suggestions as Parameters<typeof answer>[0]),
      library,
      { backgrounds: false },
    )
    expect(suggestion!.clips.map((entry) => entry.startSeconds)).toEqual([null, null])
  })

  test("asks Claude for clips by name only, never where they start", () => {
    const clipItem = planSchema(["float"]).properties.suggestions.items.properties.clips.items
    expect(clipItem.required).toEqual(["clip"])
    expect(Object.keys(clipItem.properties)).toEqual(["clip"])
  })

  test("drops unknown and repeated clips, and a suggestion left with none", () => {
    const suggestions = finishPlan(
      answer([
        {
          clips: [{ clip: "c1" }, { clip: "c9" }, { clip: "c1" }, { clip: "c3" }],
        },
        { clips: [{ clip: "zz" }], title: "Nothing real" },
      ]),
      library,
      { backgrounds: false },
    )
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]!.clips.map((entry) => entry.clipId)).toEqual(["a", "c"])
  })

  test("fits the template to the clips it got", () => {
    const [cold, single, split] = finishPlan(
      answer([
        {
          clips: [{ clip: "c1" }, { clip: "c2" }],
          kind: "coldOpen",
          template: "top",
          title: "Cold",
        },
        { clips: [{ clip: "c3" }], template: "float", title: "One" },
        { clips: [{ clip: "c2" }], template: "split", title: "Split" },
      ]),
      library,
      { backgrounds: false },
    )
    expect(cold!.template).toBe("full")
    expect(cold!.clips.map((entry) => entry.clipId)).toEqual(["a"])
    expect(cold!.clips).toHaveLength(1)
    expect(single!.template).toBe("full")
    expect(split!.template).toBe("full")
  })

  test("a story plays in the order things happened", () => {
    const clips = [clip("late", { at: T0 + HOUR }), clip("early", { at: T0 })]
    const [story] = finishPlan(
      answer([
        {
          clips: [{ clip: "c1" }, { clip: "c2" }],
          kind: "story",
          template: "story",
        },
      ]),
      clips,
      { backgrounds: false },
    )
    expect(story!.clips.map((entry) => entry.clipId)).toEqual(["early", "late"])
  })

  test("each voice line stays with its clip when clips are dropped or reordered", () => {
    const clips = [clip("late", { at: T0 + HOUR }), clip("early", { at: T0 })]
    const [story] = finishPlan(
      answer([
        {
          clips: [{ clip: "c1" }, { clip: "c9" }, { clip: "c2" }],
          kind: "story",
          template: "story",
          voiceoverPlaces: ["The win.", "Gone.", "The promise."],
        },
      ]),
      clips,
      { backgrounds: false },
    )
    expect(story!.clips.map((entry) => entry.clipId)).toEqual(["early", "late"])
    expect(story!.voiceover.places).toEqual(["The promise.", "The win."])
  })

  test("a long dash in the text becomes a comma", () => {
    const [suggestion] = finishPlan(
      answer([
        {
          clips: [{ clip: "c1" }],
          kind: "coldOpen",
          reason: "Opens on the peak \u2014 chat goes wild\u2013then calm.",
          template: "full",
        },
      ]),
      library,
      { backgrounds: false },
    )
    expect(suggestion!.reason).toBe("Opens on the peak, chat goes wild, then calm.")
  })

  test("a clip's prompt name in the text becomes its streamer", () => {
    const [suggestion] = finishPlan(
      answer([
        {
          clips: [{ clip: "c3" }],
          kind: "coldOpen",
          reason: "c3's clutch beats c1, and c9 is unknown.",
          template: "full",
        },
      ]),
      library,
      { backgrounds: false },
    )
    expect(suggestion!.reason).toBe("novaqueen's clutch beats pixelpete, and c9 is unknown.")
  })

  test("keeps a story to the clips the template plays", () => {
    const many = Array.from({ length: 6 }, (_, index) => clip(`s${index}`))
    const [story] = finishPlan(
      answer([
        {
          clips: many.map((_, index) => ({ clip: `c${index + 1}`, startSeconds: 0 })),
          kind: "story",
          template: "story",
        },
      ]),
      many,
      { backgrounds: false },
    )
    expect(story!.template).toBe("story")
    expect(story!.clips.map((entry) => entry.clipId)).toEqual(["s0", "s1", "s2", "s3"])
  })

  test("cuts text to fit and keeps a voice line per clip", () => {
    const [suggestion] = finishPlan(
      answer([
        {
          clips: [{ clip: "c1" }, { clip: "c2" }],
          hook: "one two three four five six seven eight nine ten",
          templateNote: "  ",
          thumbnailText: "THIS IS WAY TOO MANY WORDS",
          title: `${"x".repeat(120)}<b>`,
          voiceoverIntro: "Watch this 😂 #shorts",
          voiceoverPlaces: ["Number two."],
        },
      ]),
      library,
      { backgrounds: false },
    )
    expect(suggestion!.hook.split(" ")).toHaveLength(MAX_HOOK_WORDS)
    expect(suggestion!.thumbnailText).toBe("THIS IS WAY TOO")
    expect(suggestion!.title).toHaveLength(80)
    expect(suggestion!.templateNote).toBeNull()
    expect(suggestion!.voiceover).toEqual({
      intro: "Watch this",
      outro: "",
      places: ["Number two.", ""],
    })
  })

  test("leaves out repeats and stops at the most suggestions", () => {
    const one = {
      clips: [{ clip: "c1" }, { clip: "c2" }],
    }
    expect(finishPlan(answer([one, one]), library, { backgrounds: false })).toHaveLength(1)
    const many = Array.from({ length: 12 }, (_, index) => ({
      clips: [{ clip: `c${(index % 3) + 1}`, startSeconds: index }],
      kind: "coldOpen",
      template: index % 2 ? "full" : "split",
      title: `T${index}`,
    }))
    expect(finishPlan(answer(many), library, { backgrounds: true }).length).toBeLessThanOrEqual(
      MAX_SUGGESTIONS,
    )
  })

  test("an answer with no suggestions list gives none", () => {
    expect(finishPlan({} as PlanAnswer, library, { backgrounds: false })).toEqual([])
  })
})

describe("basicPlan", () => {
  const clips = [
    clip("p1", {
      at: T0,
      reviewScore: 8,
      reviewTitle: "Pete rage quits",
      stream: { key: "s1", label: "x" },
    }),
    clip("p2", { at: T0 + 30 * 60_000, reviewScore: 7, stream: { key: "s1", label: "x" } }),
    clip("p3", {
      at: T0 + HOUR,
      reviewScore: 9,
      reviewTitle: "Pete wins",
      stream: { key: "s1", label: "x" },
    }),
    clip("n1", {
      at: T0 + HOUR + 2 * 60_000,
      channelName: "novaqueen",
      platform: "kick",
      reviewScore: 9,
      stream: { key: "s2", label: "y" },
    }),
    clip("t1", {
      at: T0 + HOUR + 5 * 60_000,
      channelName: "turbotom",
      reviewScore: 5,
      stream: { key: "s3", label: "z" },
    }),
  ]

  test("makes every kind the library allows, each one renderable", () => {
    const plan = basicPlan(clips, { backgrounds: false })
    expect(plan.length).toBeGreaterThanOrEqual(MIN_SUGGESTIONS)
    expect(plan.length).toBeLessThanOrEqual(MAX_SUGGESTIONS)
    expect(new Set(plan.map((item) => item.kind))).toEqual(
      new Set(["coldOpen", "countdown", "crossover", "story"]),
    )
    for (const suggestion of plan) {
      const { max, min } = TEMPLATE_GUIDE[suggestion.template]
      expect(suggestion.clips.length).toBeGreaterThanOrEqual(min)
      expect(suggestion.clips.length).toBeLessThanOrEqual(max)
      expect(suggestion.title.length).toBeGreaterThan(0)
    }
  })

  test("the countdown is the best rated first, and the story runs in order", () => {
    const plan = basicPlan(clips, { backgrounds: false })
    const countdown = plan.find((item) => item.kind === "countdown")!
    expect(countdown.clips.map((entry) => entry.clipId).slice(0, 2)).toEqual(["n1", "p3"])
    const story = plan.find((item) => item.kind === "story")!
    expect(story.clips.map((entry) => entry.clipId)).toEqual(["p1", "p2", "p3"])
    expect(story.template).toBe("story")
    const crossover = plan.find((item) => item.kind === "crossover")!
    expect(crossover.template).toBe("versus")
    expect(crossover.templateNote).toBeNull()
    expect(crossover.clips.map((entry) => entry.channelName)).toEqual(["pixelpete", "novaqueen"])
  })

  test("a library of unrated clips still gets enough to choose from", () => {
    const unrated = Array.from({ length: 12 }, (_, index) =>
      clip(`u${index}`, {
        at: T0 + index * HOUR,
        signal: "audio",
        stream: { key: `s${index}`, label: "x" },
      }),
    )
    const plan = basicPlan(unrated, { backgrounds: false })
    expect(plan.length).toBe(MIN_SUGGESTIONS)
    expect(new Set(plan.map((item) => item.id)).size).toBe(MIN_SUGGESTIONS)
  })

  test("a lone clip still gets a cold open", () => {
    const plan = basicPlan([clip("solo", { reviewTitle: "He did it" })], { backgrounds: false })
    expect(plan).toHaveLength(1)
    expect(plan[0]).toMatchObject({ kind: "coldOpen", template: "full", title: "He did it" })
  })

  test("an empty library gives nothing", () => {
    expect(basicPlan([], { backgrounds: false })).toEqual([])
  })
})

describe("unalias", () => {
  test("leaves words that only look like a name alone", () => {
    expect(unalias("c1 and abc1 and C1", [clip("a")])).toBe("pixelpete and abc1 and C1")
  })
})

describe("toppedUp", () => {
  test("adds plain suggestions until there are enough, never one already there", () => {
    const basic = basicPlan(
      [clip("a", { reviewScore: 9 }), clip("b", { reviewScore: 8 }), clip("c", { reviewScore: 7 })],
      { backgrounds: false },
    )
    const topped = toppedUp([basic[0]!], basic, 3)
    expect(topped).toHaveLength(3)
    expect(new Set(topped.map((item) => item.id)).size).toBe(3)
    expect(toppedUp(basic, basic)).toEqual(basic)
  })
})

describe("restoredPlan and withClips", () => {
  const plan: EditPlan = {
    suggestions: basicPlan([clip("a", { reviewScore: 9 }), clip("b", { reviewScore: 8 })], {
      backgrounds: false,
    }),
    clipCount: 2,
    createdAt: "2026-12-05T10:00:00.000Z",
    read: ["a", "b"],
    reason: null,
    source: "basic",
    transcribed: 1,
  }

  test("reads back what was saved", () => {
    expect(restoredPlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan)
  })

  test("refuses a file that is not a plan, and drops a template that is gone", () => {
    expect(restoredPlan(null)).toBeNull()
    expect(restoredPlan({ createdAt: "x", source: "ai" })).toBeNull()
    const old = { ...plan, suggestions: [{ ...plan.suggestions[0]!, template: "retired" }] }
    expect(restoredPlan(old)!.suggestions).toEqual([])
  })

  test("a plan saved before it kept what it read reads back with nothing read", () => {
    const { read: _read, ...saved } = plan
    expect(restoredPlan(saved)!.read).toEqual([])
    expect(restoredPlan({ ...plan, read: ["a", 7, null] })!.read).toEqual(["a"])
  })

  test("a deleted clip takes its suggestions with it", () => {
    const kept = withClips(plan, new Set(["a"]))
    expect(
      kept.suggestions.every((item) => item.clips.every((entry) => entry.clipId === "a")),
    ).toBe(true)
    expect(kept.suggestions.length).toBeLessThan(plan.suggestions.length)
  })
})

describe("newClipCount", () => {
  test("counts the newest clips a plan did not read", () => {
    expect(newClipCount(["d", "c", "b", "a"], { read: ["b", "a"] })).toBe(2)
    expect(newClipCount(["b", "a"], { read: ["b", "a", "gone"] })).toBe(0)
    expect(newClipCount([], { read: [] })).toBe(0)
  })

  test("a plan that kept nothing it read counts every clip as new", () => {
    expect(newClipCount(["b", "a"], { read: [] })).toBe(2)
  })
})
