import { describe, expect, test } from "bun:test"

import {
  DRAWN_LANGUAGES,
  VOICE_LANGUAGES as SPOKEN_CODES,
} from "../../../../../packages/clipper/src/languages"
import {
  autoRunLine,
  boxBetween,
  CAPTION_LANGUAGES,
  cameraNote,
  cameraStreamers,
  copyNote,
  defaultSeconds,
  deleteShortsWarning,
  draftProblem,
  facecamFor,
  facecamNote,
  isFacecamBox,
  languageChoices,
  lengthNote,
  linesByClip,
  moveEntry,
  openingLabel,
  placeLines,
  SHORT_TEMPLATES,
  suggestedTitle,
  templateOf,
  thumbnailLine,
  thumbnailUrl,
  toShortOrder,
  voiceFields,
  voicedPlaces,
  VOICE_LANGUAGES,
} from "../../../../../web/next/src/lib/shorts"

const draft = {
  background: "",
  entryCount: 6,
  facecam: false,
  template: "float" as const,
  title: "Top 6",
}

describe("draftProblem", () => {
  test("lets a complete draft through", () => {
    expect(draftProblem(draft, [])).toBeNull()
    expect(draftProblem({ ...draft, entryCount: 1, template: "full" }, [])).toBeNull()
    expect(
      draftProblem({ ...draft, background: "game.mp4", entryCount: 1, template: "split" }, [
        "game.mp4",
      ]),
    ).toBeNull()
  })

  test("names what is missing", () => {
    expect(draftProblem({ ...draft, entryCount: 1 }, [])).toBe("Add at least 2 clips.")
    expect(draftProblem({ ...draft, entryCount: 11 }, [])).toBe(
      "A countdown takes at most 10 clips.",
    )
    expect(draftProblem({ ...draft, entryCount: 0, template: "full" }, [])).toBe("Add a clip.")
    expect(draftProblem({ ...draft, entryCount: 2, template: "full" }, [])).toBe(
      "This template takes exactly 1 clip.",
    )
    expect(draftProblem({ ...draft, title: " " }, [])).toBe("Give the Short a title.")
  })

  test("takes exactly two clips for a versus, and no title", () => {
    const versus = { ...draft, entryCount: 2, template: "versus" as const, title: "" }
    expect(draftProblem(versus, [])).toBeNull()
    expect(draftProblem({ ...versus, entryCount: 1 }, [])).toBe("Add 2 clips.")
    expect(draftProblem({ ...versus, entryCount: 3 }, [])).toBe("A versus takes exactly 2 clips.")
  })

  test("takes one clip and a title for a smart crop", () => {
    const smart = { ...draft, entryCount: 1, template: "smart" as const, title: "She saw it" }
    expect(draftProblem(smart, [])).toBeNull()
    expect(draftProblem({ ...smart, title: "" }, [])).toBe("Give the Short a title.")
    expect(draftProblem({ ...smart, entryCount: 2 }, [])).toBe(
      "This template takes exactly 1 clip.",
    )
  })

  test("needs the camera marked for a facecam stack, and no title", () => {
    const stack = { ...draft, entryCount: 1, template: "facecam" as const, title: "" }
    expect(draftProblem(stack, [])).toBe("Mark where the streamer's camera is.")
    expect(draftProblem({ ...stack, facecam: true }, [])).toBeNull()
  })

  test("takes 2 to 4 clips for a story", () => {
    const story = { ...draft, template: "story" as const, title: "Wait for it" }
    expect(draftProblem({ ...story, entryCount: 3 }, [])).toBeNull()
    expect(draftProblem({ ...story, entryCount: 1 }, [])).toBe("Add at least 2 clips.")
    expect(draftProblem({ ...story, entryCount: 5 }, [])).toBe("A story takes at most 4 clips.")
  })

  test("asks for background footage on the split template, and needs no title there", () => {
    const split = { ...draft, entryCount: 1, template: "split" as const, title: "" }
    expect(draftProblem(split, [])).toBe("Put a gameplay video in the backgrounds folder first.")
    expect(draftProblem(split, ["game.mp4"])).toBe("Pick the background footage.")
    expect(draftProblem({ ...split, background: "game.mp4" }, ["game.mp4"])).toBeNull()
  })

  test("takes a one-clip length of 5 to 180 whole seconds, or none", () => {
    const full = { ...draft, entryCount: 1, template: "full" as const }
    const refused = "Make it 5 to 180 seconds long, or leave the length empty."
    expect(draftProblem({ ...full, lengthSeconds: null }, [])).toBeNull()
    expect(draftProblem({ ...full, lengthSeconds: 35 }, [])).toBeNull()
    expect(draftProblem({ ...full, lengthSeconds: 3 }, [])).toBe(refused)
    expect(draftProblem({ ...full, lengthSeconds: 181 }, [])).toBe(refused)
    expect(draftProblem({ ...full, lengthSeconds: 30.5 }, [])).toBe(refused)
    expect(draftProblem({ ...draft, lengthSeconds: 3 }, [])).toBeNull()
  })
})

describe("suggestedTitle", () => {
  test("counts the clips for a countdown and leaves the others blank", () => {
    expect(suggestedTitle("float", 6)).toBe("Top 6 moments this week")
    expect(suggestedTitle("top", 0)).toBe("Top 2 moments this week")
    expect(suggestedTitle("full", 1)).toBe("")
  })
})

describe("moveEntry", () => {
  test("moves one entry and leaves the input untouched", () => {
    const entries = ["a", "b", "c"]
    expect(moveEntry(entries, 2, 0)).toEqual(["c", "a", "b"])
    expect(moveEntry(entries, 0, 1)).toEqual(["b", "a", "c"])
    expect(entries).toEqual(["a", "b", "c"])
  })

  test("ignores a move that goes nowhere", () => {
    const entries = ["a", "b"]
    expect(moveEntry(entries, 0, -1)).toBe(entries)
    expect(moveEntry(entries, 1, 2)).toBe(entries)
    expect(moveEntry(entries, 1, 1)).toBe(entries)
  })
})

describe("templateOf", () => {
  test("finds every template by its id", () => {
    for (const template of SHORT_TEMPLATES) expect(templateOf(template.id)).toBe(template)
  })
})

describe("autoRunLine", () => {
  test("says how many are being made, or why none were", () => {
    expect(autoRunLine({ queued: 1, reason: null })).toBe("Making 1 Short.")
    expect(autoRunLine({ queued: 3, reason: "Planned without AI." })).toBe(
      "Making 3 Shorts. Planned without AI.",
    )
    expect(autoRunLine({ queued: 0, reason: "Waiting for 3 new clips; there are 1." })).toBe(
      "Waiting for 3 new clips; there are 1.",
    )
    expect(autoRunLine({ queued: 0, reason: null })).toBe("Nothing to make right now.")
  })
})

describe("copyNote", () => {
  test("says who wrote the copy, and why not Claude", () => {
    expect(copyNote({ reason: null, source: "ai" }, "posting")).toBe(
      "Written by Claude from the clips and their chat. Check it before posting.",
    )
    expect(copyNote({ reason: "Claude is not signed in.", source: "basic" }, "uploading")).toBe(
      "Filled in from the clips. Claude is not signed in.",
    )
    expect(copyNote({ reason: null, source: "basic" }, "uploading")).toBe(
      "Filled in from the clips.",
    )
  })
})

describe("toShortOrder", () => {
  test("reads each order and falls back to newest", () => {
    expect(toShortOrder("title-asc")).toEqual({ dir: "asc", sort: "title" })
    expect(toShortOrder("nonsense")).toEqual({ dir: "desc", sort: "createdAt" })
  })
})

describe("deleteShortsWarning", () => {
  test("says posts stay up", () => {
    expect(deleteShortsWarning(1)).toContain("stays up")
    expect(deleteShortsWarning(4)).toContain("Posts already on YouTube or Instagram stay up")
  })
})

describe("boxBetween", () => {
  test("is the same box whichever way it was dragged", () => {
    const box = { height: 0.25, width: 0.25, x: 0.5, y: 0.5 }
    expect(boxBetween({ x: 0.5, y: 0.5 }, { x: 0.75, y: 0.75 })).toEqual(box)
    expect(boxBetween({ x: 0.75, y: 0.75 }, { x: 0.5, y: 0.5 })).toEqual(box)
  })

  test("stops at the edges of the frame", () => {
    expect(boxBetween({ x: 0.75, y: 0.5 }, { x: 1.4, y: -0.2 })).toEqual({
      height: 0.5,
      width: 0.25,
      x: 0.75,
      y: 0,
    })
  })
})

describe("isFacecamBox", () => {
  test("takes a stray click for no box", () => {
    expect(isFacecamBox({ height: 0.3, width: 0.25, x: 0.7, y: 0.6 })).toBe(true)
    expect(isFacecamBox({ height: 0.01, width: 0.3, x: 0.7, y: 0.6 })).toBe(false)
  })
})

describe("thumbnailUrl", () => {
  test("asks for one thumbnail with the time its set was made", () => {
    expect(thumbnailUrl("http://localhost:4340", "abc", 2, "2026-12-05T10:40:00.000Z")).toBe(
      "http://localhost:4340/api/v1/shorts/abc/thumbnails/2?v=2026-12-05T10%3A40%3A00.000Z",
    )
  })
})

describe("thumbnailLine", () => {
  test("says which one goes up and that Claude picked them", () => {
    expect(thumbnailLine({ chosen: 2, reason: null, source: "ai" })).toBe(
      "Thumbnail 2 goes up with the Short. Claude picked the frames and wrote the words.",
    )
  })

  test("says none goes up, and why Claude did not pick them", () => {
    expect(
      thumbnailLine({
        chosen: null,
        reason: "Claude is not signed in on this machine. Run claude, then /login.",
        source: "basic",
      }),
    ).toBe(
      "No thumbnail: YouTube and Instagram pick a frame. Picked by loudness: Claude is not signed in on this machine. Run claude, then /login.",
    )
    expect(thumbnailLine({ chosen: 1, reason: null, source: "basic" })).toBe(
      "Thumbnail 1 goes up with the Short. Picked by loudness.",
    )
  })
})

describe("voicedPlaces", () => {
  test("voices every place of a countdown but the last, which opens on the hook", () => {
    expect(voicedPlaces("float", 4)).toEqual([1, 2, 3])
    expect(voicedPlaces("top", 2)).toEqual([1])
  })

  test("voices every part of a story but the first, which plays first", () => {
    expect(voicedPlaces("story", 3)).toEqual([2, 3])
  })

  test("voices nothing on a one-clip template or a list still short of clips", () => {
    expect(voicedPlaces("full", 1)).toEqual([])
    expect(voicedPlaces("float", 1)).toEqual([])
    expect(voicedPlaces("story", 1)).toEqual([])
  })
})

describe("voiceFields", () => {
  test("lists a countdown's lines in the order heard, up to first place", () => {
    expect(voiceFields("float", 3).map((field) => [field.number, field.label])).toEqual([
      [2, "Line as #2 starts"],
      [1, "Line as #1 starts"],
    ])
  })

  test("lists a story's lines from its second part on", () => {
    expect(voiceFields("story", 3).map((field) => [field.number, field.label])).toEqual([
      [2, "Line as clip 2 starts"],
      [3, "Line as clip 3 starts"],
    ])
  })
})

describe("openingLabel", () => {
  test("names the clip the opening line is read over", () => {
    expect(openingLabel("float", 3)).toBe("Opening line, over #3")
    expect(openingLabel("story", 3)).toBe("Opening line, over clip 1")
    expect(openingLabel("full", 1)).toBe("Opening line")
  })
})

describe("placeLines", () => {
  test("sends one trimmed line per voiced place, a missing one empty", () => {
    expect(placeLines([" And number one ", "Number two"], [1, 2, 3])).toEqual([
      "And number one",
      "Number two",
      "",
    ])
  })

  test("drops lines for places that are gone", () => {
    expect(placeLines(["one", "two", "three"], [1])).toEqual(["one"])
  })
})

describe("facecamFor", () => {
  const saved = { height: 0.3, width: 0.25, x: 0.72, y: 0.65 }
  const box = { height: 0.2, width: 0.2, x: 0.05, y: 0.05 }

  test("starts from the box saved for the streamer", () => {
    expect(facecamFor("clip-1", null, saved)).toBe(saved)
    expect(facecamFor("clip-1", null, null)).toBeNull()
  })

  test("uses a box drawn on this clip, and drops one drawn on another", () => {
    expect(facecamFor("clip-1", { box, clipId: "clip-1" }, saved)).toBe(box)
    expect(facecamFor("clip-2", { box, clipId: "clip-1" }, saved)).toBe(saved)
  })
})

describe("facecamNote", () => {
  const base = { drawn: false, saved: false, streamer: "xqc", tracked: true }

  test("says a drawn box is saved for a tracked streamer", () => {
    expect(facecamNote({ ...base, drawn: true })).toBe(
      "Saved for xqc when you render, so their next facecam Short starts here.",
    )
    expect(facecamNote({ ...base, saved: true })).toBe(
      "Saved for xqc from an earlier Short. Draw over it to change it.",
    )
    expect(facecamNote(base)).toBeNull()
  })

  test("says a box for a streamer who is not tracked is used once", () => {
    expect(facecamNote({ ...base, drawn: true, tracked: false })).toBe(
      "xqc is not one of your streamers, so this box is used for this Short only.",
    )
  })
})

describe("linesByClip", () => {
  test("puts a story's lines back from its second clip on", () => {
    expect(linesByClip(["Then it gets worse.", "And then it fell apart."], [2, 3])).toEqual([
      "",
      "Then it gets worse.",
      "And then it fell apart.",
    ])
  })

  test("keeps a countdown's lines where they are, and sends them back unchanged", () => {
    const lines = ["And number one.", "Number two."]
    expect(linesByClip(lines, [1, 2])).toEqual(lines)
    expect(placeLines(linesByClip(["b", "c"], [2, 3]), [2, 3])).toEqual(["b", "c"])
  })
})

describe("versus voiceover fields", () => {
  test("voices both sides, with a field for each and an opening line before the moment", () => {
    expect(voicedPlaces("versus", 2)).toEqual([1, 2])
    expect(voicedPlaces("versus", 1)).toEqual([])
    expect(voiceFields("versus", 2).map((field) => field.label)).toEqual([
      "Line for the top",
      "Line for the bottom",
    ])
    expect(openingLabel("versus", 2)).toBe("Opening line, before the moment")
  })

  test("puts both written lines back on their sides", () => {
    expect(linesByClip(["Top", "Bottom"], [1, 2])).toEqual(["Top", "Bottom"])
  })

  test("gives a versus the time for both reactions and their lines", () => {
    expect(defaultSeconds("versus")).toBe(12)
    expect(defaultSeconds("float")).toBe(8)
  })
})

describe("lengthNote", () => {
  const note = { clipMs: 52_534, coldOpen: false, cuts: false, seconds: null }

  test("says what plays when no length is typed", () => {
    expect(lengthNote(note)).toBe("Empty plays the whole clip. This clip runs 53 seconds.")
    expect(lengthNote({ ...note, cuts: true })).toBe(
      "Empty keeps about 15 seconds around the moment. This clip runs 53 seconds.",
    )
    expect(lengthNote({ ...note, clipMs: null })).toBe("Empty plays the whole clip.")
  })

  test("says how a length is met, with or without fast cuts", () => {
    expect(lengthNote({ ...note, seconds: 35 })).toBe(
      "Plays this long from around the moment: a third before it, the rest after.",
    )
    expect(lengthNote({ ...note, cuts: true, seconds: 35 })).toBe(
      "Fast cuts keep more of the clip around the moment until the cut version runs this long.",
    )
    expect(lengthNote({ ...note, coldOpen: true, cuts: true, seconds: 35 })).toBe(
      "Fast cuts keep more of the clip around the moment until the cut version runs this long. The cold open counts toward it.",
    )
  })

  test("says when the clip is too short for the length typed", () => {
    expect(lengthNote({ ...note, clipMs: 17_000, seconds: 35 })).toBe(
      "This clip runs only 17 seconds, so the Short plays all of it.",
    )
    expect(lengthNote({ ...note, clipMs: 17_000, cuts: true, seconds: 35 })).toBe(
      "This clip runs only 17 seconds, so the Short plays all of it less its dead air.",
    )
  })
})

describe("the facecam top list", () => {
  test("is a countdown of 2 to 10 named clips with a title and no fast cuts", () => {
    expect(templateOf("ranked")).toMatchObject({
      countdown: true,
      cuts: false,
      maxClips: 10,
      minClips: 2,
      named: true,
      titled: true,
    })
    expect(draftProblem({ ...draft, template: "ranked" }, [])).toBeNull()
    expect(suggestedTitle("ranked", 5)).toBe("Top 5 moments this week")
    expect(voicedPlaces("ranked", 3)).toEqual([1, 2])
  })
})

describe("cameraStreamers", () => {
  const box = { height: 0.3, width: 0.25, x: 0.72, y: 0.65 }
  const clip = (id: string, channelName: string, platform = "kick") => ({
    channelName,
    id,
    platform,
  })

  test("lists each streamer once, in the order their first clip is given, with their channel and box", () => {
    const channels = [{ facecam: box, id: "ch1", name: "xqc", platform: "kick" }]
    expect(
      cameraStreamers(
        [clip("c1", "xqc"), clip("c2", "@speed", "youtube"), clip("c3", "xqc")],
        channels,
      ),
    ).toEqual([
      { channelId: "ch1", clipId: "c1", facecam: box, name: "xqc" },
      { channelId: null, clipId: "c2", facecam: null, name: "speed" },
    ])
  })

  test("matches a channel by platform as well as handle", () => {
    const channels = [{ facecam: box, id: "ch1", name: "xqc", platform: "twitch" }]
    expect(cameraStreamers([clip("c1", "xqc")], channels)[0]!.channelId).toBeNull()
  })
})

describe("cameraNote", () => {
  const box = { height: 0.3, width: 0.25, x: 0.72, y: 0.65 }

  test("says so when every camera is marked", () => {
    expect(cameraNote([{ channelId: "a", clipId: "c1", facecam: box, name: "xqc" }])).toBe(
      "Every streamer's camera is marked, so each clip is cut into their camera over their gameplay.",
    )
  })

  test("names who still needs a camera marked and who is not tracked", () => {
    expect(
      cameraNote([
        { channelId: "a", clipId: "c1", facecam: null, name: "xqc" },
        { channelId: "b", clipId: "c2", facecam: null, name: "speed" },
        { channelId: "c", clipId: "c3", facecam: box, name: "kai" },
        { channelId: null, clipId: "c4", facecam: null, name: "carryislive" },
      ]),
    ).toBe(
      "No camera marked yet for xqc and speed, so their clips fill the panel. Mark it below and it is saved for them. carryislive is not one of your streamers, so their clips fill the panel.",
    )
  })
})

describe("language pickers", () => {
  test("offer what the engine can draw and speak, no more", () => {
    expect([...CAPTION_LANGUAGES].toSorted()).toEqual([...DRAWN_LANGUAGES].toSorted())
    expect([...VOICE_LANGUAGES].toSorted()).toEqual([...SPOKEN_CODES].toSorted())
  })

  test("put the streamer's own first, then the languages by name", () => {
    const choices = languageChoices(VOICE_LANGUAGES)
    expect(choices[0]).toEqual(["", "Auto (the streamer's language)"])
    expect(choices.slice(1).map(([, name]) => name)).toEqual([
      "English",
      "French",
      "Hindi",
      "Hinglish",
      "Italian",
      "Portuguese",
      "Spanish",
    ])
  })
})
