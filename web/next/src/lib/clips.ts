// What the clips list answers per clip, restated here so the pure helpers below need nothing from the API client.
export type ClipSummary = {
  channelName: string
  durationMs: number
  platform: "kick" | "twitch" | "youtube"
  reviewTitle: string | null
  signal: "audio" | "chat"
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

// Why the clipper cut here, in the unit of whichever signal fired.
export function spikeLabel(
  clip: Pick<ClipSummary, "signal" | "spikeBaseline" | "spikeValue">,
): string {
  if (clip.signal === "audio") {
    return `${(clip.spikeValue - clip.spikeBaseline).toFixed(1)} dB louder than normal`
  }
  const times = clip.spikeValue / Math.max(clip.spikeBaseline, 1)
  return `Chat ${times.toFixed(1)}x busier than normal`
}

// Where a VOD clip starts in the stream it came from. YouTube and Twitch both read a t parameter in seconds; a live clip has no source to link.
export function sourceLink(
  clip: Pick<ClipSummary, "sourceOffsetMs" | "sourceUrl">,
): { href: string; label: string } | null {
  if (!clip.sourceUrl) return null
  const offsetMs = clip.sourceOffsetMs === null ? 0 : clip.sourceOffsetMs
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
