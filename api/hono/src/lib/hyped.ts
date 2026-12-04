import type { Spike } from "@packages/clipper"

// When a clip the recorder cut is hyped enough to become a Short on its own, without anyone asking.

// Twice the live detector's threshold of 4: chat stood 8 of its usual swings above its pace. On the first real clips this was a clear break, 4 clips above it and the next at 7.8.
export const HYPED_STRENGTH = 8
// Twice the live audio threshold of 8 dB, for Kick, whose chat is not read.
export const HYPED_AUDIO_DB = 16
// Chat must have been talking already: one that goes from silence to busy, as when a stream starts or the chat reader connects, scores huge for nothing.
export const MIN_BASELINE = 1
// The first minutes of a recording are the stream's greeting burst, or a detector still learning the chat.
export const SETTLE_MS = 5 * 60_000
// So a long night of one streamer does not bury the rest.
export const MAX_HYPED_PER_DAY = 3

// Why a spike does not make a hyped Short, or null when it does. `recordingSince` is when the recording it came from started.
export const notHyped = (spike: Spike, recordingSince: number | null) => {
  if (recordingSince === null || spike.at - recordingSince < SETTLE_MS) {
    return "too soon after the recording started"
  }
  if (spike.signal === "audio") {
    return spike.value - spike.baseline >= HYPED_AUDIO_DB ? null : "not loud enough"
  }
  if (spike.baseline < MIN_BASELINE) return "chat was silent before it"
  return (spike.strength ?? 0) >= HYPED_STRENGTH ? null : "chat did not go far enough"
}

// How strongly the moment stood out, rounded for showing: chat swings for a chat spike, decibels for an audio one.
export const hypeStrength = (spike: Spike) =>
  Math.round(
    (spike.signal === "audio" ? spike.value - spike.baseline : (spike.strength ?? 0)) * 10,
  ) / 10

// The title on the Short: the AI's title for the clip when it rated it, otherwise one built from the streamer.
export const hypedTitle = (channelName: string, reviewTitle: string | null | undefined) =>
  reviewTitle?.trim() ? reviewTitle.trim() : `${channelName.replace(/^@/, "")}'s chat went crazy`

// Whether two moments fall on the same day on this machine's clock.
export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate()
