import { describe, expect, test } from "bun:test"

import {
  autoRequest,
  madeLastDay,
  overlaps,
  usedClipIds,
} from "../../../../../api/hono/src/lib/auto-plan"
import type { EditSuggestion } from "../../../../../api/hono/src/lib/edit-plan"
import type { ShortJob } from "../../../../../api/hono/src/lib/shorts"

const NOW = new Date("2026-12-06T12:00:00.000Z")
const HOUR = 60 * 60_000

const made = (
  clipIds: string[],
  extra: Partial<Pick<ShortJob, "auto" | "createdAt" | "status">> = {},
): Pick<ShortJob, "auto" | "clipIds" | "createdAt" | "status"> => ({
  auto: { kind: "coldOpen", reason: "It opens on the payoff." },
  clipIds,
  createdAt: new Date(NOW.getTime() - HOUR),
  status: "done",
  ...extra,
})

const suggestion = (extra: Partial<EditSuggestion> = {}): EditSuggestion => ({
  clips: ["a", "b", "c"].map((clipId, index) => ({
    channelName: "pixelpete",
    clipId,
    durationMs: 40_000,
    platform: "kick",
    reviewScore: null,
    reviewTitle: null,
    startSeconds: index === 1 ? 12 : null,
  })),
  hook: "Number 1 broke chat",
  id: "s1",
  kind: "countdown",
  reason: "Ranked, worst last.",
  template: "float",
  templateNote: null,
  thumbnailText: "TOP 3",
  title: "Pete's top 3 rage moments",
  voiceover: { intro: "Here we go.", outro: "Chat lost it.", places: ["One.", "Two.", "Three."] },
  ...extra,
})

describe("usedClipIds", () => {
  test("takes the clips of the app's own Shorts, but not of failed or canceled ones or made by hand", () => {
    const used = usedClipIds([
      made(["a", "b"]),
      made(["c"], { status: "running" }),
      made(["d"], { status: "failed" }),
      made(["e"], { status: "canceled" }),
      made(["f"], { auto: null }),
    ])
    expect([...used].toSorted()).toEqual(["a", "b", "c"])
  })
})

describe("madeLastDay", () => {
  test("counts the app's own Shorts from the last 24 hours", () => {
    const shorts = [
      made(["a"]),
      made(["b"], { createdAt: new Date(NOW.getTime() - 23 * HOUR) }),
      made(["c"], { createdAt: new Date(NOW.getTime() - 25 * HOUR) }),
      made(["d"], { status: "failed" }),
      made(["e"], { auto: null }),
    ]
    expect(madeLastDay(shorts, NOW)).toBe(2)
  })
})

describe("overlaps", () => {
  test("is true when any clip is taken", () => {
    expect(overlaps(suggestion(), new Set(["c"]))).toBe(true)
    expect(overlaps(suggestion(), new Set(["x"]))).toBe(false)
  })
})

describe("autoRequest", () => {
  test("a countdown gets captions, hook text and a line for each place but the one played first", () => {
    const request = autoRequest(suggestion())
    expect(request.template).toBe("float")
    expect(request.title).toBe("Pete's top 3 rage moments")
    expect(request.entries).toEqual([
      { clipId: "a" },
      { clipId: "b", startSeconds: 12 },
      { clipId: "c" },
    ])
    expect(request.edits).toMatchObject({
      captions: true,
      coldOpen: false,
      cuts: false,
      hookText: { text: "Number 1 broke chat" },
      voiceover: { intro: "Here we go.", outro: "Chat lost it.", places: ["One.", "Two."] },
    })
    expect(request.background).toBeUndefined()
  })

  test("a single clip gets fast cuts and a cold open", () => {
    const one = suggestion({
      clips: suggestion().clips.slice(0, 1),
      kind: "coldOpen",
      template: "full",
      voiceover: { intro: "Watch this.", outro: "", places: [] },
    })
    expect(autoRequest(one).edits).toMatchObject({
      coldOpen: true,
      cuts: true,
      voiceover: { places: [] },
    })
  })

  test("a story voices every part but the first, and split plays over the footage given", () => {
    const story = autoRequest(suggestion({ kind: "story", template: "story" }))
    expect(story.edits?.voiceover?.places).toEqual(["Two.", "Three."])
    expect(story.edits?.cuts).toBe(true)
    expect(story.edits?.coldOpen).toBe(false)
    const split = autoRequest(
      suggestion({ clips: suggestion().clips.slice(0, 1), kind: "coldOpen", template: "split" }),
      { background: "parkour.mp4" },
    )
    expect(split.background).toBe("parkour.mp4")
  })
})
