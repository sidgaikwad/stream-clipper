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

// The one byte range a player asks for. Null means the header is absent or unusable and the whole file answers; "unsatisfiable" is a 416.
export const parseRange = (header: string | undefined, size: number) => {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "")
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (start >= size || start > end) return "unsatisfiable" as const
  return { end, start }
}
