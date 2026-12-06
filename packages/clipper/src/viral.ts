import { mkdir, readdir, rm, stat } from "node:fs/promises"
import { dirname, join } from "node:path"

import type { LiveSource, Platform } from "@/sources"
import { killTree } from "@/vod"

export const VIRAL_RANGES = ["24h", "7d", "30d", "all"] as const
export type ViralRange = (typeof VIRAL_RANGES)[number]

// A clip that took off for a streamer, as its platform lists it. Views are what the platform counted when it was listed.
export type ViralClip = {
  channel: string
  createdAt: string | null
  durationMs: number | null
  id: string
  platform: Platform
  title: string
  url: string
  views: number
}

// Why a clip took off, as a recipe for making one like it. Written by the API on request and kept in the clip's meta.
export type ViralStory = {
  by: "ai" | "basic"
  hook: string
  // The language Whisper heard in the clip, as its code; missing from a story written before it was kept.
  language?: string | null
  payoff: string
  setup: string
  template: string
  titleIdea: string
  transcript: string
  whyItWorked: string
}

// What sits beside a downloaded viral clip: the clip as listed, when it was saved, and its story once written.
export type ViralMeta = ViralClip & { savedAt: string; story?: ViralStory }

export type StoredViralClip = {
  fileKey: string
  meta: ViralMeta
}

const VIDEO = "clip.mp4"
const META = "viral.json"

// YouTube's Shorts tab lists newest first with no time filter, so this many of the latest are ranked by views instead.
const YOUTUBE_SCAN = 30

const twitchRange: Record<ViralRange, string> = {
  "24h": "24hr",
  "30d": "30d",
  "7d": "7d",
  all: "all",
}
const kickRange: Record<ViralRange, string> = {
  "24h": "day",
  "30d": "month",
  "7d": "week",
  all: "all",
}

const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null
const text = (value: unknown) => (typeof value === "string" ? value : "")
const iso = (seconds: number | null) =>
  seconds === null ? null : new Date(seconds * 1000).toISOString()
const ms = (seconds: number | null) => (seconds === null ? null : Math.round(seconds * 1000))

export const parseTwitchClipList = (data: any, channel: string): ViralClip[] =>
  (Array.isArray(data?.entries) ? data.entries : []).flatMap((entry: any) =>
    entry?.id && entry?.url
      ? [
          {
            channel,
            createdAt: iso(number(entry.timestamp)),
            durationMs: ms(number(entry.duration)),
            id: String(entry.id),
            platform: "twitch" as const,
            title: text(entry.title),
            url: String(entry.url),
            views: number(entry.view_count) ?? 0,
          },
        ]
      : [],
  )

export const parseKickClipList = (data: any, channel: string): ViralClip[] =>
  (Array.isArray(data?.clips) ? data.clips : []).flatMap((clip: any) =>
    clip?.id
      ? [
          {
            channel,
            createdAt: text(clip.created_at) || null,
            durationMs: ms(number(clip.duration)),
            id: String(clip.id),
            platform: "kick" as const,
            title: text(clip.title),
            url: `https://kick.com/${channel}/clips/${clip.id}`,
            views: number(clip.view_count) ?? number(clip.views) ?? 0,
          },
        ]
      : [],
  )

export const parseYoutubeShortsList = (data: any, channel: string): ViralClip[] =>
  (Array.isArray(data?.entries) ? data.entries : []).flatMap((entry: any) =>
    entry?.id
      ? [
          {
            channel,
            createdAt: iso(number(entry.timestamp)),
            durationMs: ms(number(entry.duration)),
            id: String(entry.id),
            platform: "youtube" as const,
            title: text(entry.title),
            url: text(entry.url) || `https://www.youtube.com/shorts/${entry.id}`,
            views: number(entry.view_count) ?? 0,
          },
        ]
      : [],
  )

// Most viewed first; a tie keeps the platform's own order.
export const topViral = (clips: ViralClip[], limit: number) =>
  clips.toSorted((a, b) => b.views - a.views).slice(0, Math.max(0, limit))

const ytdlp = async (args: string[], signal?: AbortSignal) => {
  signal?.throwIfAborted()
  const proc = Bun.spawn(["yt-dlp", "--no-warnings", "--no-update", ...args], {
    stderr: "pipe",
    stdout: "pipe",
  })
  const kill = () => killTree(proc.pid)
  signal?.addEventListener("abort", kill, { once: true })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  const code = await proc.exited
  signal?.removeEventListener("abort", kill)
  signal?.throwIfAborted()
  if (code !== 0) throw new Error(`yt-dlp failed: ${stderr.trim().split("\n").at(-1) ?? code}`)
  return stdout
}

// The channel's most viewed clips over the range, most viewed first. YouTube has no clips page, so its Shorts stand in, and the range does not apply.
export const listViralClips = async (
  source: LiveSource,
  options: { limit?: number; range?: ViralRange; signal?: AbortSignal } = {},
) => {
  const { limit = 5, range = "7d", signal } = options
  const { channel, platform } = source
  if (platform === "kick") {
    const response = await fetch(
      `https://kick.com/api/v2/channels/${channel}/clips?sort=view&time=${kickRange[range]}`,
      { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }, signal },
    )
    if (!response.ok) throw new Error(`kick answered ${response.status} for ${channel}'s clips`)
    return topViral(parseKickClipList(await response.json(), channel), limit)
  }
  if (platform === "youtube") {
    const url = `https://www.youtube.com/${channel}/shorts`
    const data = JSON.parse(
      await ytdlp(["--flat-playlist", "-J", "-I", `1:${YOUTUBE_SCAN}`, url], signal),
    )
    return topViral(parseYoutubeShortsList(data, channel), limit)
  }
  const url = `https://www.twitch.tv/${channel}/clips?filter=clips&range=${twitchRange[range]}`
  const data = JSON.parse(await ytdlp(["--flat-playlist", "-J", "-I", `1:${limit}`, url], signal))
  return topViral(parseTwitchClipList(data, channel), limit)
}

// The video's own length, for a platform that lists none (YouTube Shorts). Null when ffprobe cannot tell.
const probeDurationMs = async (file: string) => {
  const proc = Bun.spawn(
    ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file],
    { stderr: "ignore", stdout: "pipe" },
  )
  const seconds = Number.parseFloat(await new Response(proc.stdout).text())
  await proc.exited
  return Number.isFinite(seconds) ? Math.round(seconds * 1000) : null
}

const safe = (part: string) => part.replace(/[^\w@.-]/g, "_")

// Where a viral clip lives under the root, one folder per clip: platform, then channel, then the platform's own id.
export const viralFolder = (clip: Pick<ViralClip, "channel" | "id" | "platform">) =>
  [clip.platform, safe(clip.channel), safe(clip.id)].join("/")

export const viralFileKey = (clip: Pick<ViralClip, "channel" | "id" | "platform">) =>
  `${viralFolder(clip)}/${VIDEO}`

// Downloads the clip and writes its meta beside it, last, so a folder without meta is a download that never finished. Answers false when it was saved already.
export const saveViralClip = async (root: string, clip: ViralClip, signal?: AbortSignal) => {
  const dir = join(root, viralFolder(clip))
  if (await Bun.file(join(dir, META)).exists()) return false
  await rm(dir, { force: true, recursive: true })
  await mkdir(dir, { recursive: true })
  try {
    await ytdlp(
      [
        "--no-part",
        "-f",
        "bv*[height<=720]+ba/b[height<=720]/b",
        "--merge-output-format",
        "mp4",
        "-o",
        join(dir, "clip.%(ext)s"),
        clip.url,
      ],
      signal,
    )
    if (!(await readdir(dir)).includes(VIDEO)) throw new Error("yt-dlp did not produce clip.mp4")
    const durationMs = clip.durationMs ?? (await probeDurationMs(join(dir, VIDEO)))
    const meta: ViralMeta = { ...clip, durationMs, savedAt: new Date().toISOString() }
    await Bun.write(join(dir, META), `${JSON.stringify(meta, null, 2)}\n`)
    return true
  } catch (error) {
    await rm(dir, { force: true, recursive: true })
    throw error
  }
}

// Every finished viral clip under the root, most viewed first.
export const readViralLibrary = async (root: string): Promise<StoredViralClip[]> => {
  const clips: StoredViralClip[] = []
  if (!(await stat(root).catch(() => null))) return clips
  for await (const path of new Bun.Glob(`*/*/*/${META}`).scan({ cwd: root })) {
    const fileKey = `${dirname(path).replaceAll("\\", "/")}/${VIDEO}`
    if (!(await Bun.file(join(root, fileKey)).exists())) continue
    try {
      clips.push({ fileKey, meta: (await Bun.file(join(root, path)).json()) as ViralMeta })
    } catch {
      continue
    }
  }
  return clips.sort((a, b) => b.meta.views - a.meta.views || a.fileKey.localeCompare(b.fileKey))
}
