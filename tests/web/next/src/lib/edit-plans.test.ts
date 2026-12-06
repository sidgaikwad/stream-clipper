import { describe, expect, test } from "bun:test"

import {
  clipDraft,
  clipEditorHref,
  draftFrom,
  editorHref,
  KIND_LABELS,
  newClipsLabel,
  planSummary,
  startLabel,
  type EditPlan,
  type EditSuggestion,
} from "../../../../../web/next/src/lib/edit-plans"

const suggestion = (extra: Partial<EditSuggestion> = {}): EditSuggestion => ({
  clips: [
    {
      channelName: "@pixelpete",
      clipId: "a",
      durationMs: 20_000,
      platform: "youtube",
      reviewScore: 8,
      reviewTitle: "Pete rage quits",
      startSeconds: 6,
    },
    {
      channelName: "novaqueen",
      clipId: "b",
      durationMs: 30_000,
      platform: "kick",
      reviewScore: null,
      reviewTitle: null,
      startSeconds: null,
    },
  ],
  hook: "He had one HP",
  id: "5f1c1f7a",
  kind: "story",
  reason: "Promise, fail, win.",
  template: "story",
  templateNote: null,
  thumbnailText: "ONE HP",
  title: "Pete swore he would beat it",
  voiceover: { intro: "He promised chat.", outro: "", places: [] },
  ...extra,
})

const plan = (extra: Partial<EditPlan> = {}): EditPlan => ({
  suggestions: [suggestion()],
  clipCount: 7,
  createdAt: "2026-12-05T10:00:00.000Z",
  newClips: 0,
  reason: null,
  source: "ai",
  transcribed: 7,
  ...extra,
})

describe("editorHref", () => {
  test("opens the Shorts editor on one suggestion", () => {
    expect(editorHref("5f1c1f7a")).toBe("/dashboard/shorts?suggestion=5f1c1f7a")
    expect(editorHref("a b")).toBe("/dashboard/shorts?suggestion=a%20b")
  })
})

describe("clipEditorHref", () => {
  test("opens the Shorts editor holding one clip", () => {
    expect(clipEditorHref("9a1d6f0e")).toBe("/dashboard/shorts?clip=9a1d6f0e")
    expect(clipEditorHref("a/b")).toBe("/dashboard/shorts?clip=a%2Fb")
  })

  test("carries the breakdown to start from, and leaves out blank parts", () => {
    const href = clipEditorHref("9a1d6f0e", {
      captions: true,
      hook: ' Opens mid-argument: "I am not wrong about this." ',
      payoff: "At 0:24 the replay proves her right.",
      setup: "Chat doubts her.",
      title: " [Streamer] can't believe [what happened] ",
    })
    const params = new URL(href, "http://localhost").searchParams
    expect(params.get("captions")).toBe("1")
    expect(params.get("clip")).toBe("9a1d6f0e")
    expect(params.get("hook")).toBe('Opens mid-argument: "I am not wrong about this."')
    expect(params.get("payoff")).toBe("At 0:24 the replay proves her right.")
    expect(params.get("setup")).toBe("Chat doubts her.")
    expect(params.get("title")).toBe("[Streamer] can't believe [what happened]")
    expect(
      clipEditorHref("9a1d6f0e", {
        captions: false,
        hook: " ",
        payoff: "",
        setup: " ",
        title: "  ",
      }),
    ).toBe("/dashboard/shorts?clip=9a1d6f0e")
  })
})

describe("clipDraft", () => {
  const clip = {
    channelName: "@Valkyrae",
    durationMs: 31_000,
    id: "9a1d6f0e",
    platform: "youtube" as const,
    reviewScore: null,
    reviewTitle: "she was right all along",
  }

  test("plays the one clip whole under its own title and leaves every edit to the person", () => {
    expect(clipDraft(clip)).toEqual({
      captions: false,
      cuts: false,
      entries: [{ clip, end: null, label: "Valkyrae", start: null }],
      hook: "",
      intro: "",
      outro: "",
      places: [],
      template: "full",
      title: "she was right all along",
      voiceover: false,
    })
  })

  test("starts a clip not broken down from its own title, so it can render as it is", () => {
    expect(
      clipDraft({
        ...clip,
        reviewTitle: "EASY 999 IQ MOMENT | GARENA FREE FIRE #shorts #youtubeshorts",
      }).title,
    ).toBe("EASY 999 IQ MOMENT | GARENA FREE FIRE")
    expect(clipDraft({ ...clip, reviewTitle: "#shorts #fyp" }).title).toBe("Clip from Valkyrae")
    expect(clipDraft({ ...clip, reviewTitle: null }).title).toBe("Clip from Valkyrae")
    expect(clipDraft({ ...clip, reviewTitle: "y".repeat(100) }).title).toHaveLength(80)
  })

  test("starts from the title it was opened with, cut to what the API takes", () => {
    expect(clipDraft(clip, { title: " [Streamer] can't believe [what happened] " }).title).toBe(
      "[Streamer] can't believe [what happened]",
    )
    expect(clipDraft(clip, { title: "x".repeat(100) }).title).toHaveLength(80)
    expect(clipDraft(clip, { title: "   " }).title).toBe("she was right all along")
  })

  test("starts hook text from the spoken line its breakdown's hook quotes, and only that", () => {
    expect(clipDraft(clip, { hook: 'Opens mid-argument: "I am not wrong about this."' }).hook).toBe(
      "I am not wrong about this",
    )
    expect(clipDraft(clip, { hook: "Opens mid-clutch with chat already screaming." }).hook).toBe("")
  })

  test("turns captions on only when the breakdown heard speech", () => {
    expect(clipDraft(clip, { captions: true }).captions).toBe(true)
    expect(clipDraft(clip).captions).toBe(false)
  })

  test("reads its setup over the start and its payoff to close on, as far as each fits", () => {
    const draft = clipDraft(clip, {
      payoff: "At 0:24 the replay proves her right and chat explodes.",
      setup: "Chat doubts her: she swears the map was wrong.",
    })
    expect(draft.voiceover).toBe(true)
    expect(draft.intro).toBe("Chat doubts her: she swears the map was wrong.")
    expect(draft.outro).toBe("The replay proves her right and chat explodes.")
    const long = clipDraft(clip, {
      setup:
        "She keeps insisting that she was right about the map the whole time while chat argues",
    })
    expect(long.intro).toBe("")
    expect(long.voiceover).toBe(false)
  })
})

describe("startLabel", () => {
  test("names an auto start the way the editor does", () => {
    expect(startLabel(null)).toBe("Auto")
    expect(startLabel(8)).toBe("0:08")
  })
})

describe("KIND_LABELS", () => {
  test("names every kind", () => {
    expect(Object.keys(KIND_LABELS).sort()).toEqual(["coldOpen", "countdown", "crossover", "story"])
  })
})

describe("newClipsLabel", () => {
  test("counts new clips in words", () => {
    expect(newClipsLabel(1)).toBe("1 new clip")
    expect(newClipsLabel(4)).toBe("4 new clips")
  })
})

describe("planSummary", () => {
  const now = new Date("2026-12-05T10:05:00.000Z")

  test("says who read how many clips, and how many had words", () => {
    expect(planSummary(plan(), now)).toBe(
      "Claude read 7 clips, all with what was said, 5 min. ago.",
    )
    expect(planSummary(plan({ source: "basic", transcribed: 3 }), now)).toBe(
      "Built without AI from 7 clips, 3 with what was said, 5 min. ago.",
    )
  })

  test("an empty library says so plainly", () => {
    expect(planSummary(plan({ clipCount: 0, transcribed: 0 }), now)).toBe(
      "Claude read 0 clips, 5 min. ago.",
    )
  })
})

describe("draftFrom", () => {
  test("fills the editor with the template, title, clips and their starts", () => {
    const draft = draftFrom(suggestion())
    expect(draft.template).toBe("story")
    expect(draft.title).toBe("Pete swore he would beat it")
    expect(draft.entries).toEqual([
      {
        clip: {
          channelName: "@pixelpete",
          durationMs: 20_000,
          id: "a",
          platform: "youtube",
          reviewScore: 8,
          reviewTitle: "Pete rage quits",
        },
        end: null,
        label: "pixelpete",
        start: 6,
      },
      {
        clip: {
          channelName: "novaqueen",
          durationMs: 30_000,
          id: "b",
          platform: "kick",
          reviewScore: null,
          reviewTitle: null,
        },
        end: null,
        label: "novaqueen",
        start: null,
      },
    ])
  })

  test("turns the voiceover on only when there are lines to read", () => {
    expect(draftFrom(suggestion())).toMatchObject({
      intro: "He promised chat.",
      outro: "",
      voiceover: true,
    })
    expect(
      draftFrom(suggestion({ voiceover: { intro: "", outro: "", places: [] } })).voiceover,
    ).toBe(false)
  })

  test("carries the suggested hook into the hook text", () => {
    expect(draftFrom(suggestion()).hook).toBe("He had one HP")
  })

  test("carries a countdown's line per clip into the editor, in the clips' order", () => {
    const places = ["And number one, pixelpete.", "Number two, novaqueen."]
    const draft = draftFrom(
      suggestion({ template: "float", voiceover: { intro: "", outro: "", places } }),
    )
    expect(draft.places).toEqual(places)
    expect(draft.voiceover).toBe(true)
  })

  test("captions always, fast cuts wherever the template takes them", () => {
    expect(draftFrom(suggestion())).toMatchObject({ captions: true, cuts: true })
    expect(draftFrom(suggestion({ template: "float" }))).toMatchObject({
      captions: true,
      cuts: false,
    })
    expect(draftFrom(suggestion({ template: "versus" })).cuts).toBe(false)
  })
})
