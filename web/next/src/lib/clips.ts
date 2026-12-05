import { formatViews } from "@/lib/viral"

// What the clips list answers per clip, restated here so the pure helpers below need nothing from the API client.
export type ClipSummary = {
  channelName: string
  durationMs: number
  platform: "kick" | "twitch" | "youtube"
  reviewTitle: string | null
  signal: "audio" | "chat" | "viral"
  sourceOffsetMs: number | null
  sourceUrl: string | null
  spikeBaseline: number
  spikeValue: number
}

export const PLATFORM_LABELS = { kick: "Kick", twitch: "Twitch", youtube: "YouTube" } as const

const pad = (value: number) => String(value).padStart(2, "0")

// m:ss under an hour, h:mm:ss past it, the way a player shows it.
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

// An unrated clip still needs a name to be told apart by.
export function clipTitle(clip: Pick<ClipSummary, "channelName" | "reviewTitle">): string {
  return clip.reviewTitle ? clip.reviewTitle : `Clip from ${clip.channelName}`
}

// Why the clipper cut here, in the unit of whichever signal fired. A clip added from Viral clips was not cut here: it holds its views instead.
export function spikeLabel(
  clip: Pick<ClipSummary, "signal" | "spikeBaseline" | "spikeValue">,
): string {
  if (clip.signal === "viral") return `From Viral clips, ${formatViews(clip.spikeValue)}`
  if (clip.signal === "audio") {
    return `${(clip.spikeValue - clip.spikeBaseline).toFixed(1)} dB louder than normal`
  }
  const times = clip.spikeValue / Math.max(clip.spikeBaseline, 1)
  return `Chat ${times.toFixed(1)}x busier than normal`
}

// Where a VOD clip starts in the stream it came from. YouTube and Twitch both read a t parameter in seconds; a live clip has no source to link, and a clip from Viral clips links its original whole.
export function sourceLink(
  clip: Pick<ClipSummary, "sourceOffsetMs" | "sourceUrl">,
): { href: string; label: string } | null {
  if (!clip.sourceUrl) return null
  if (clip.sourceOffsetMs === null) return { href: clip.sourceUrl, label: "Original" }
  const offsetMs = clip.sourceOffsetMs
  let href = clip.sourceUrl
  try {
    const url = new URL(clip.sourceUrl)
    url.searchParams.set("t", `${Math.floor(offsetMs / 1000)}s`)
    href = url.toString()
  } catch {
    href = clip.sourceUrl
  }
  return { href, label: `Source at ${formatDuration(offsetMs)}` }
}

export type ClipOrder = {
  dir: "asc" | "desc"
  sort: "channelName" | "createdAt" | "durationMs" | "reviewScore"
}

// Each order as the one value a select holds.
export const CLIP_ORDERS: [string, string, ClipOrder][] = [
  ["createdAt-desc", "Newest", { dir: "desc", sort: "createdAt" }],
  ["createdAt-asc", "Oldest", { dir: "asc", sort: "createdAt" }],
  ["reviewScore-desc", "Top rated", { dir: "desc", sort: "reviewScore" }],
  ["reviewScore-asc", "Lowest rated", { dir: "asc", sort: "reviewScore" }],
  ["durationMs-desc", "Longest", { dir: "desc", sort: "durationMs" }],
  ["channelName-asc", "Streamer A to Z", { dir: "asc", sort: "channelName" }],
]

export const toClipOrder = (value: string): ClipOrder =>
  (CLIP_ORDERS.find(([key]) => key === value) ?? CLIP_ORDERS[0])[2]

// What deleting clips does, said before it happens: the videos leave the disk, and a Short made from one keeps playing without its chat.
export function deleteClipsWarning(count: number, inShorts: number): string {
  const removed =
    count === 1 ? "The video is deleted from disk." : "The videos are deleted from disk."
  if (inShorts === 0) return removed
  const which =
    inShorts === count
      ? count === 1
        ? "It was"
        : "They were"
      : `${inShorts} of them ${inShorts === 1 ? "was" : "were"}`
  const shorts = inShorts === 1 ? "that Short keeps" : "those Shorts keep"
  const into = inShorts === 1 ? "a Short" : "Shorts"
  return `${removed} ${which} made into ${into}: ${shorts} playing, but Suggest title no longer reads ${inShorts === 1 ? "its" : "their"} chat.`
}
