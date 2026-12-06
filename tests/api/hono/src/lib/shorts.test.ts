import { describe, expect, test } from "bun:test"

import {
  editNames,
  filterShorts,
  isBackgroundFile,
  nextShort,
  restoredShort,
  restoredThumbnails,
  savedFacecam,
  savedShort,
  shortProblem,
  sortShorts,
  type ShortJob,
} from "../../../../../api/hono/src/lib/shorts"

const entries = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ clipId: `clip-${index}` }))

const job = (id: string, status: ShortJob["status"], minute: number): ShortJob => ({
  auto: { kind: "countdown", reason: "Three rage moments, worst last." },
  clipIds: ["clip-a", "clip-b"],
  copy: {
    description: "Chat could not believe it.",
    reason: null,
    source: "ai",
    tags: ["xqc", "xqc clips"],
    title: "xQc did not see that coming #shorts",
  },
  createdAt: new Date(2026, 11, 4, 16, minute),
  edits: ["captions", "voiceover"],
  entryCount: 6,
  error: null,
  finishedAt: null,
  id,
  progress: null,
  status,
  template: "float",
  thumbnails: null,
  title: "Top 6",
  userId: "user-1",
})

describe("shortProblem", () => {
  test("accepts a request that fits its template", () => {
    expect(shortProblem({ entries: entries(6), template: "top", title: "Top 6" }, [])).toBeNull()
    expect(shortProblem({ entries: entries(2), template: "float", title: "Top 2" }, [])).toBeNull()
    expect(shortProblem({ entries: entries(1), template: "full", title: "Rant" }, [])).toBeNull()
    expect(shortProblem({ entries: entries(3), template: "story", title: "Wait" }, [])).toBeNull()
    expect(
      shortProblem({ entries: entries(1), template: "smart", title: "She saw it" }, []),
    ).toBeNull()
    expect(
      shortProblem({ background: "game.mp4", entries: entries(1), template: "split" }, [
        "game.mp4",
      ]),
    ).toBeNull()
  })

  test("says how many clips a template takes", () => {
    expect(shortProblem({ entries: entries(1), template: "top", title: "Top" }, [])).toBe(
      "A countdown needs at least 2 clips.",
    )
    expect(shortProblem({ entries: entries(11), template: "float", title: "Top" }, [])).toBe(
      "A countdown takes at most 10 clips.",
    )
    expect(shortProblem({ entries: entries(2), template: "full", title: "Rant" }, [])).toBe(
      "This template takes exactly 1 clip.",
    )
    expect(shortProblem({ entries: entries(2), template: "smart", title: "She saw it" }, [])).toBe(
      "This template takes exactly 1 clip.",
    )
    for (const count of [1, 5]) {
      expect(shortProblem({ entries: entries(count), template: "story", title: "Wait" }, [])).toBe(
        "A story takes 2 to 4 clips.",
      )
    }
  })

  test("takes a voiceover line for each place of a countdown but the last", () => {
    const voiceover = (places: string[]) => ({ voiceover: { places } })
    expect(
      shortProblem(
        {
          edits: voiceover(["one", "two"]),
          entries: entries(3),
          template: "float",
          title: "Top 3",
        },
        [],
      ),
    ).toBeNull()
    expect(
      shortProblem(
        { edits: voiceover(["a", "b", "c"]), entries: entries(3), template: "top", title: "Top 3" },
        [],
      ),
    ).toBe("A countdown takes a line for each place but the last, which opens on the hook.")
    expect(
      shortProblem(
        { edits: voiceover(["one"]), entries: entries(1), template: "full", title: "Rant" },
        [],
      ),
    ).toBe("A line for each clip works on countdowns, stories and versus.")
    expect(
      shortProblem(
        { edits: voiceover([]), entries: entries(1), template: "full", title: "Rant" },
        [],
      ),
    ).toBeNull()
  })

  test("takes a voiceover line for each part of a story but the first", () => {
    const voiceover = (places: string[]) => ({ voiceover: { places } })
    expect(
      shortProblem(
        {
          edits: voiceover(["two", "three"]),
          entries: entries(3),
          template: "story",
          title: "Arc",
        },
        [],
      ),
    ).toBeNull()
    expect(
      shortProblem(
        { edits: voiceover(["a", "b", "c"]), entries: entries(3), template: "story", title: "Arc" },
        [],
      ),
    ).toBe("A story takes a line for each part but the first, which opens on the hook.")
  })

  test("takes a voiceover line for each side of a versus, top first", () => {
    const voiceover = (places: string[]) => ({ voiceover: { places } })
    expect(
      shortProblem(
        { edits: voiceover(["top", "bottom"]), entries: entries(2), template: "versus" },
        [],
      ),
    ).toBeNull()
    expect(
      shortProblem(
        { edits: voiceover(["a", "b", "c"]), entries: entries(2), template: "versus" },
        [],
      ),
    ).toBe("A versus takes a line for each side, top first.")
  })

  test("refuses a repeated clip, a missing title and background footage it cannot find", () => {
    const twice = [{ clipId: "a" }, { clipId: "a" }]
    expect(shortProblem({ entries: twice, template: "top", title: "Top 2" }, [])).toBe(
      "The same clip is in the list twice.",
    )
    expect(shortProblem({ entries: entries(1), template: "full", title: "  " }, [])).toBe(
      "Give the Short a title.",
    )
    expect(shortProblem({ entries: entries(1), template: "split" }, ["game.mp4"])).toBe(
      "Pick the background footage for the bottom half.",
    )
    expect(
      shortProblem({ background: "../secret.mp4", entries: entries(1), template: "split" }, [
        "game.mp4",
      ]),
    ).toBe("That background footage is not in the backgrounds folder.")
  })
})

describe("shortProblem with edits", () => {
  test("takes exactly two clips for a versus, with no title and no fast cuts", () => {
    expect(shortProblem({ entries: entries(2), template: "versus" }, [])).toBeNull()
    expect(shortProblem({ entries: entries(3), template: "versus" }, [])).toBe(
      "A versus takes exactly 2 clips.",
    )
    expect(
      shortProblem({ edits: { cuts: true }, entries: entries(2), template: "versus" }, []),
    ).toBe("Fast cuts do not work on a versus.")
  })

  test("needs the camera box for a facecam stack, and no title", () => {
    const facecam = { height: 0.3, width: 0.25, x: 0.72, y: 0.65 }
    expect(shortProblem({ entries: entries(1), facecam, template: "facecam" }, [])).toBeNull()
    expect(shortProblem({ entries: entries(1), template: "facecam" }, [])).toBe(
      "Mark where the streamer's camera is.",
    )
    expect(shortProblem({ entries: entries(2), facecam, template: "facecam" }, [])).toBe(
      "This template takes exactly 1 clip.",
    )
  })

  test("takes a facecam top list as a countdown with a title, needing no camera box", () => {
    expect(shortProblem({ entries: entries(3), template: "ranked", title: "Top 3" }, [])).toBeNull()
    expect(shortProblem({ entries: entries(1), template: "ranked", title: "Top" }, [])).toBe(
      "A countdown needs at least 2 clips.",
    )
    expect(shortProblem({ entries: entries(11), template: "ranked", title: "Top" }, [])).toBe(
      "A countdown takes at most 10 clips.",
    )
    expect(shortProblem({ entries: entries(3), template: "ranked" }, [])).toBe(
      "Give the Short a title.",
    )
    expect(
      shortProblem(
        { edits: { cuts: true }, entries: entries(3), template: "ranked", title: "Top 3" },
        [],
      ),
    ).toBe("Fast cuts do not work on a countdown.")
  })

  test("takes a caption on each clip only on the facecam top list", () => {
    const captioned = entries(3).map((entry) => ({ ...entry, caption: "Normal day" }))
    expect(shortProblem({ entries: captioned, template: "ranked", title: "Top 3" }, [])).toBeNull()
    expect(shortProblem({ entries: captioned, template: "float", title: "Top 3" }, [])).toBe(
      "A caption on each clip works on the facecam top list.",
    )
    const blank = entries(3).map((entry) => ({ ...entry, caption: "  " }))
    expect(shortProblem({ entries: blank, template: "float", title: "Top 3" }, [])).toBeNull()
  })

  test("keeps fast cuts off a countdown", () => {
    const cuts = { cuts: true }
    expect(
      shortProblem({ edits: cuts, entries: entries(1), template: "full", title: "Rant" }, []),
    ).toBeNull()
    expect(
      shortProblem({ edits: cuts, entries: entries(3), template: "story", title: "Wait" }, []),
    ).toBeNull()
    expect(
      shortProblem({ edits: cuts, entries: entries(3), template: "float", title: "Top 3" }, []),
    ).toBe("Fast cuts do not work on a countdown.")
  })

  test("keeps the cold open to the one-clip templates", () => {
    const coldOpen = { coldOpen: true }
    expect(
      shortProblem({ edits: coldOpen, entries: entries(1), template: "split" }, ["game.mp4"]),
    ).toBe("Pick the background footage for the bottom half.")
    expect(
      shortProblem({ edits: coldOpen, entries: entries(1), template: "full", title: "Rant" }, []),
    ).toBeNull()
    expect(
      shortProblem({ edits: coldOpen, entries: entries(2), template: "top", title: "Top 2" }, []),
    ).toBe("The cold open works on one-clip templates.")
    expect(
      shortProblem({ edits: coldOpen, entries: entries(2), template: "story", title: "Two" }, []),
    ).toBe("The cold open works on one-clip templates.")
    expect(shortProblem({ edits: coldOpen, entries: entries(2), template: "versus" }, [])).toBe(
      "The cold open works on one-clip templates.",
    )
  })

  test("keeps a length to the one-clip templates", () => {
    const one = { entries: entries(1), lengthSeconds: 35, template: "full" as const, title: "Rant" }
    expect(shortProblem(one, [])).toBeNull()
    expect(shortProblem({ ...one, template: "smart" }, [])).toBeNull()
    const refused =
      "A length works on one-clip templates. A countdown, story or versus takes seconds per clip."
    expect(shortProblem({ ...one, entries: entries(2), template: "top" }, [])).toBe(refused)
    expect(shortProblem({ ...one, entries: entries(2), template: "story" }, [])).toBe(refused)
    expect(shortProblem({ ...one, entries: entries(2), template: "versus" }, [])).toBe(refused)
  })

  test("takes a stretch picked by hand on any template, start first", () => {
    const picked = (startSeconds?: number, endSeconds?: number) => [
      { clipId: "clip-0", endSeconds, startSeconds },
    ]
    expect(
      shortProblem({ entries: picked(4, 12.5), template: "full", title: "Rant" }, []),
    ).toBeNull()
    expect(
      shortProblem(
        { entries: [...picked(4, 12), { clipId: "clip-1" }], template: "top", title: "Top 2" },
        [],
      ),
    ).toBeNull()
    expect(shortProblem({ entries: picked(undefined, 12), template: "full", title: "R" }, [])).toBe(
      "A clip's stretch needs a start as well as an end.",
    )
    expect(shortProblem({ entries: picked(12, 12.5), template: "full", title: "R" }, [])).toBe(
      "A clip's stretch has to end at least 1 second after it starts.",
    )
  })
})

describe("editNames", () => {
  test("lists the edits turned on, A to Z", () => {
    expect(editNames({ captions: true, cuts: false, voiceover: { intro: "" } })).toEqual([
      "captions",
      "voiceover",
    ])
    expect(editNames({ coldOpen: true, cuts: true })).toEqual(["coldOpen", "cuts"])
    expect(editNames({ captions: true, hookText: { text: "" } })).toEqual(["captions", "hookText"])
    expect(editNames({})).toEqual([])
  })
})

describe("savedFacecam", () => {
  const box = { height: 0.3, width: 0.25, x: 0.72, y: 0.65 }
  const channels = [
    { facecam: box, name: "xqc", platform: "kick" },
    { facecam: null, name: "speed", platform: "youtube" },
  ]

  test("finds the box saved for a clip's streamer by platform and handle", () => {
    expect(savedFacecam(channels, { channelName: "xqc", platform: "kick" })).toEqual(box)
  })

  test("is null for a streamer with no box, on another platform, or not tracked", () => {
    expect(savedFacecam(channels, { channelName: "speed", platform: "youtube" })).toBeNull()
    expect(savedFacecam(channels, { channelName: "xqc", platform: "twitch" })).toBeNull()
    expect(savedFacecam(channels, { channelName: "kai", platform: "kick" })).toBeNull()
  })
})

describe("isBackgroundFile", () => {
  test("takes video files in the folder itself and nothing else", () => {
    expect(isBackgroundFile("gameplay.mp4")).toBe(true)
    expect(isBackgroundFile("Subway run 2.MOV")).toBe(true)
    expect(isBackgroundFile(".hidden.mp4")).toBe(false)
    expect(isBackgroundFile("notes.txt")).toBe(false)
    expect(isBackgroundFile("../clips/a.mp4")).toBe(false)
    expect(isBackgroundFile("folder/a.mp4")).toBe(false)
  })
})

describe("nextShort", () => {
  test("renders the oldest queued job, one at a time", () => {
    expect(nextShort([job("b", "queued", 5), job("a", "queued", 1)])?.id).toBe("a")
    expect(nextShort([job("a", "queued", 1), job("b", "running", 0)])).toBeUndefined()
    expect(nextShort([job("a", "done", 1)])).toBeUndefined()
  })
})

describe("savedShort and restoredShort", () => {
  test("a finished Short comes back from its record as done", () => {
    const original = job("a", "done", 3)
    const restored = restoredShort(JSON.parse(JSON.stringify(savedShort(original))))
    expect(restored).toMatchObject({
      entryCount: 6,
      id: "a",
      status: "done",
      template: "float",
      title: "Top 6",
      userId: "user-1",
    })
    expect(restored!.createdAt).toEqual(original.createdAt)
    expect(restored!.clipIds).toEqual(["clip-a", "clip-b"])
    expect(restored!.edits).toEqual(["captions", "voiceover"])
    expect(restored!.auto).toEqual(original.auto)
    expect(restored!.copy).toEqual(original.copy)
  })

  test("reads a Short made by hand, or one written before auto and copy were kept, as made by hand", () => {
    const saved = savedShort({ ...job("a", "done", 3), auto: null, copy: null })
    const back = restoredShort(JSON.parse(JSON.stringify(saved)))
    expect(back?.auto).toBeNull()
    expect(back?.copy).toBeNull()
    const { auto: _auto, copy: _copy, ...older } = saved
    expect(restoredShort(older)?.auto).toBeNull()
    expect(restoredShort({ ...older, auto: { kind: "remix", reason: "x" } })?.auto).toBeNull()
    expect(restoredShort({ ...older, copy: { title: "x" } })?.copy).toBeNull()
  })

  test("a Short the recorder made from a hyped clip before they were removed reads as made by hand", () => {
    const { auto: _auto, ...saved } = savedShort(job("a", "done", 3))
    const hyped = { ...saved, hype: { channelName: "zackrawrr", strength: 10.4 } }
    expect(restoredShort(hyped)?.auto).toBeNull()
  })

  test("reads a record written before edits were kept, and drops edits it does not know", () => {
    const { edits: _edits, ...older } = savedShort(job("a", "done", 3))
    expect(restoredShort(older)?.edits).toEqual([])
    expect(restoredShort({ ...older, edits: ["cuts", "glitter"] })?.edits).toEqual(["cuts"])
  })

  test("keeps a Short's thumbnails and which one is chosen", () => {
    const thumbnails = {
      chosen: 2,
      items: [
        { atMs: 31_000, layout: "cover" as const, text: "NO WAY" },
        { atMs: 33_500, layout: "framed" as const, text: "CHAT LOST IT" },
        { atMs: 29_000, layout: "split" as const, text: "WAIT FOR IT" },
      ],
      madeAt: new Date(2026, 11, 5, 10, 40),
      reason: null,
      source: "ai" as const,
    }
    const saved = savedShort({ ...job("a", "done", 3), thumbnails })
    expect(restoredShort(JSON.parse(JSON.stringify(saved)))?.thumbnails).toEqual(thumbnails)
  })

  test("reads a record written before thumbnails, or with a shape it does not know, as having none", () => {
    const { thumbnails: _thumbnails, ...older } = savedShort(job("a", "done", 3))
    expect(restoredShort(older)?.thumbnails).toBeNull()
    expect(
      restoredThumbnails({
        items: [{ atMs: 1, layout: "glitter", text: "A" }],
        madeAt: "2026-12-05T10:40:00.000Z",
      }),
    ).toBeNull()
    expect(restoredThumbnails({ items: [], madeAt: "not a date" })).toBeNull()
  })

  test("drops a chosen number that has no thumbnail, and reads an unknown source as not Claude's", () => {
    const restored = restoredThumbnails({
      chosen: 5,
      items: [{ atMs: 1, layout: "cover", text: "A" }],
      madeAt: "2026-12-05T10:40:00.000Z",
      reason: "Claude is not signed in on this machine.",
      source: "magic",
    })
    expect(restored).toMatchObject({
      chosen: null,
      reason: "Claude is not signed in on this machine.",
      source: "basic",
    })
  })

  test("reads a record written before clip ids were kept", () => {
    const { clipIds: _clipIds, ...older } = savedShort(job("a", "done", 3))
    expect(restoredShort(older)?.clipIds).toEqual([])
  })

  test("ignores a file that is not one of ours", () => {
    expect(restoredShort(null)).toBeNull()
    expect(restoredShort({ id: "a" })).toBeNull()
    expect(restoredShort({ ...savedShort(job("a", "done", 3)), template: "other" })).toBeNull()
    expect(restoredShort({ ...savedShort(job("a", "done", 3)), createdAt: "soon" })).toBeNull()
  })
})

describe("filterShorts", () => {
  const shorts = [
    { ...job("a", "done", 1), auto: null, title: "Top 6 clutch plays" },
    { ...job("b", "done", 2), title: "Chat went crazy" },
    { ...job("c", "done", 3), title: "Big win" },
  ]
  const ids = (rows: typeof shorts) => rows.map((row) => row.id)

  test("splits the ones made by hand from the ones the app made", () => {
    expect(ids(filterShorts(shorts, { auto: false }))).toEqual(["a"])
    expect(ids(filterShorts(shorts, { auto: true }))).toEqual(["b", "c"])
    expect(ids(filterShorts(shorts, {}))).toEqual(["a", "b", "c"])
  })

  test("finds every word in the title", () => {
    expect(ids(filterShorts(shorts, { q: "CLUTCH top" }))).toEqual(["a"])
    expect(ids(filterShorts(shorts, { q: "crazy chat" }))).toEqual(["b"])
    expect(ids(filterShorts(shorts, { q: "lacy" }))).toEqual([])
  })
})

describe("sortShorts", () => {
  const shorts = [
    { ...job("a", "done", 5), auto: null, title: "Beta" },
    { ...job("b", "done", 1), title: "alpha" },
    { ...job("c", "done", 9), title: "Gamma" },
  ]
  const ids = (rows: typeof shorts) => rows.map((row) => row.id)

  test("orders by when it was made", () => {
    expect(ids(sortShorts(shorts, "createdAt", "desc"))).toEqual(["c", "a", "b"])
    expect(ids(sortShorts(shorts, "createdAt", "asc"))).toEqual(["b", "a", "c"])
  })

  test("orders titles A to Z regardless of case", () => {
    expect(ids(sortShorts(shorts, "title", "asc"))).toEqual(["b", "a", "c"])
  })
})
