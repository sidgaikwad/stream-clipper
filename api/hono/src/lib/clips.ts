import { resolve, sep } from "node:path"

import type { StoredClip } from "@packages/clipper"

// A live clip was made when its window closed; a VOD clip has no wall-clock moment, so it takes the time its files were written.
export const clipValues = (
  userId: string,
  channelIds: Map<string, string>,
  { fileKey, meta, savedAt }: StoredClip,
) => ({
  channelId: channelIds.get(`${meta.platform}:${meta.channel}`) ?? null,
  channelName: meta.channel,
  createdAt: new Date(meta.vod ? savedAt : meta.to),
  durationMs: Math.round(meta.to - meta.from),
  fileKey,
  platform: meta.platform,
  reviewReason: meta.review?.reason ?? null,
  reviewScore: meta.review?.score ?? null,
  reviewTitle: meta.review?.title ?? null,
  signal: meta.spike.signal,
  sourceOffsetMs: meta.vod ? Math.round(meta.from) : null,
  sourceUrl: meta.vod?.url ?? null,
  spikeBaseline: meta.spike.baseline,
  spikeValue: meta.spike.value,
  startedAt: meta.vod ? null : new Date(meta.from),
  userId,
})

// Null when the key would leave the clips root, so a row can never address a file outside it.
export const clipPath = (root: string, fileKey: string) => {
  const base = resolve(root)
  const path = resolve(base, fileKey)
  return path.startsWith(base + sep) ? path : null
}

// The folder holding one clip, its video and its meta. Null for any key not shaped <stream>/<time>/clip.mp4, so a bad row can never have a whole stream folder, or the clips root, removed.
export const clipFolder = (root: string, fileKey: string) => {
  const parts = fileKey.split("/")
  if (parts.length !== 3 || parts[2] !== "clip.mp4" || parts.some((part) => /^\.*$/.test(part))) {
    return null
  }
  const file = clipPath(root, fileKey)
  return file ? file.slice(0, -"/clip.mp4".length) : null
}

// The words of a search, each to be found somewhere in a clip.
export const searchWords = (q: string | undefined) =>
  (q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)

const DAY_MS = 24 * 60 * 60_000

// Clips saved before this moment are past keeping. Null when clips are kept forever.
export const retentionCutoff = (now: number, days: number) =>
  days > 0 ? now - days * DAY_MS : null

// The clip rows a Short still needs, since writing its title and description reads them: behind one not posted yet, or last posted after the cutoff. A clip goes once every Short over it has been up for the retention days.
export const heldClipIds = (
  shorts: { clipIds: string[]; id: string }[],
  posts: { postedAt: Date; shortId: string }[],
  cutoff: number,
) => {
  const lastPosted = new Map<string, number>()
  for (const { postedAt, shortId } of posts) {
    lastPosted.set(shortId, Math.max(lastPosted.get(shortId) ?? 0, postedAt.getTime()))
  }
  const held = shorts.filter((short) => (lastPosted.get(short.id) ?? Infinity) >= cutoff)
  return new Set(held.flatMap((short) => short.clipIds))
}

// The clip files to delete: saved before the cutoff, and not held by a Short. Rows are every row over those files, one per owner.
export const expiredClips = (
  stored: { fileKey: string; savedAt: number }[],
  rows: { fileKey: string; id: string }[],
  held: ReadonlySet<string>,
  cutoff: number,
) => {
  const kept = new Set(rows.filter((row) => held.has(row.id)).map((row) => row.fileKey))
  return stored
    .filter((clip) => clip.savedAt < cutoff && !kept.has(clip.fileKey))
    .map((clip) => clip.fileKey)
}

// The one byte range a player asks for. Null means the header is absent or unusable and the whole file answers; "unsatisfiable" is a 416.
export const parseRange = (header: string | undefined, size: number) => {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "")
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start >= size || start > end) return "unsatisfiable" as const
  return { end, start }
}
