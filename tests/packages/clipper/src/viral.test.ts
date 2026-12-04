import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  parseKickClipList,
  parseTwitchClipList,
  parseYoutubeShortsList,
  readViralLibrary,
  topViral,
  viralFileKey,
  viralFolder,
  type ViralClip,
} from "../../../../packages/clipper/src/viral"

const clip = (id: string, views: number): ViralClip => ({
  channel: "pokimane",
  createdAt: null,
  durationMs: 30_000,
  id,
  platform: "twitch",
  title: id,
  url: `https://www.twitch.tv/pokimane/clip/${id}`,
  views,
})

describe("parseTwitchClipList", () => {
  test("reads what yt-dlp lists for a clips page", () => {
    const data = {
      entries: [
        {
          duration: 30.0,
          id: "2978435372",
          timestamp: 1795970152,
          title: "a moment",
          url: "https://www.twitch.tv/pokimane/clip/Plucky-meP5",
          view_count: 453,
        },
        { title: "no id or url" },
      ],
    }
    expect(parseTwitchClipList(data, "pokimane")).toEqual([
      {
        channel: "pokimane",
        createdAt: new Date(1795970152 * 1000).toISOString(),
        durationMs: 30_000,
        id: "2978435372",
        platform: "twitch",
        title: "a moment",
        url: "https://www.twitch.tv/pokimane/clip/Plucky-meP5",
        views: 453,
      },
    ])
  })

  test("answers nothing for a page with no entries", () => {
    expect(parseTwitchClipList(null, "x")).toEqual([])
    expect(parseTwitchClipList({ entries: "nope" }, "x")).toEqual([])
  })
})

describe("parseKickClipList", () => {
  test("reads Kick's clips API and links each clip's page", () => {
    const data = {
      clips: [
        {
          created_at: "2026-11-29T15:11:15.757218Z",
          duration: 104,
          id: "clip_01M8",
          title: "Renaissance",
          view_count: 83,
        },
        { duration: 10, id: "clip_02", title: "older shape", views: 7 },
      ],
    }
    const clips = parseKickClipList(data, "amouranth")
    expect(clips[0]).toEqual({
      channel: "amouranth",
      createdAt: "2026-11-29T15:11:15.757218Z",
      durationMs: 104_000,
      id: "clip_01M8",
      platform: "kick",
      title: "Renaissance",
      url: "https://kick.com/amouranth/clips/clip_01M8",
      views: 83,
    })
    expect(clips[1]!.views).toBe(7)
  })
})

describe("parseYoutubeShortsList", () => {
  test("reads a Shorts tab, with no duration or date to give", () => {
    const data = {
      entries: [
        {
          id: "gH53wo7vSt4",
          title: "Valkyrae Clutches",
          url: "https://www.youtube.com/shorts/gH53wo7vSt4",
          view_count: 68000,
        },
        { id: "k3skWo1nKaI", title: "no url" },
      ],
    }
    const clips = parseYoutubeShortsList(data, "@Valkyrae")
    expect(clips[0]).toMatchObject({ createdAt: null, durationMs: null, views: 68000 })
    expect(clips[1]).toMatchObject({ url: "https://www.youtube.com/shorts/k3skWo1nKaI", views: 0 })
  })
})

describe("topViral", () => {
  test("keeps the most viewed, most viewed first", () => {
    const ranked = topViral([clip("a", 5), clip("b", 50), clip("c", 20)], 2)
    expect(ranked.map((row) => row.id)).toEqual(["b", "c"])
  })

  test("answers nothing for a limit under one", () => {
    expect(topViral([clip("a", 5)], 0)).toEqual([])
  })
})

describe("viralFolder", () => {
  test("is platform, channel, then id, with unsafe characters swapped out", () => {
    expect(viralFolder({ channel: "@Valkyrae", id: "gH53wo7vSt4", platform: "youtube" })).toBe(
      "youtube/@Valkyrae/gH53wo7vSt4",
    )
    expect(viralFolder({ channel: "../x", id: "a/b", platform: "twitch" })).toBe("twitch/.._x/a_b")
    expect(viralFileKey({ channel: "x", id: "1", platform: "kick" })).toBe("kick/x/1/clip.mp4")
  })
})

describe("readViralLibrary", () => {
  test("lists finished clips most viewed first and skips a folder with no video", async () => {
    const root = await mkdtemp(join(tmpdir(), "viral-"))
    try {
      for (const [id, views, video] of [
        ["a", 10, true],
        ["b", 99, true],
        ["c", 500, false],
      ] as const) {
        const dir = join(root, viralFolder(clip(id, views)))
        await mkdir(dir, { recursive: true })
        await Bun.write(
          join(dir, "viral.json"),
          JSON.stringify({ ...clip(id, views), savedAt: "x" }),
        )
        if (video) await Bun.write(join(dir, "clip.mp4"), "video")
      }
      const library = await readViralLibrary(root)
      expect(library.map((row) => row.meta.id)).toEqual(["b", "a"])
      expect(library[0]!.fileKey).toBe("twitch/pokimane/b/clip.mp4")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("answers nothing for a root that does not exist", async () => {
    expect(await readViralLibrary(join(tmpdir(), "no-such-viral-root"))).toEqual([])
  })
})
