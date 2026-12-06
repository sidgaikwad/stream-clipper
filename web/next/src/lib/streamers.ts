import type { InferResponseType } from "hono/client"

import type { apiClient } from "@/lib/api/client"

export type RecordingStatus = "live" | "offline" | "paused" | "unavailable"

// The short word on the badge and the sentence under the name, so a status never reads differently in two places.
export const STATUS_COPY: Record<RecordingStatus, { detail: string; label: string }> = {
  live: { detail: "Live now. Recording, and clipping when a moment spikes.", label: "Recording" },
  offline: {
    detail: "Not live. Recording starts by itself when the stream does.",
    label: "Waiting",
  },
  paused: { detail: "Paused. Not recorded until you turn it back on.", label: "Paused" },
  unavailable: { detail: "Saved, but this server is not recording.", label: "Recorder off" },
}

// Live channels first, then the ones waiting, then paused, each group by name: the order a person checking "who is on?" reads in.
const ORDER: RecordingStatus[] = ["live", "offline", "unavailable", "paused"]

export function sortStreamers<T extends { name: string; status: RecordingStatus }>(rows: T[]): T[] {
  return rows.toSorted(
    (a, b) =>
      ORDER.indexOf(a.status) - ORDER.indexOf(b.status) ||
      a.name.replace(/^@/, "").localeCompare(b.name.replace(/^@/, ""), undefined, {
        sensitivity: "base",
      }),
  )
}

export type Suggestion = { name: string; platform: "kick" | "twitch" | "youtube" }

// Female gaming and variety streamers, each checked live in December 2026, to track in one click. A to Z by name, ignoring the @; names are in the form the API stores them.
export const SUGGESTED_STREAMERS: Suggestion[] = [
  { name: "emiru", platform: "twitch" },
  { name: "fanfan", platform: "twitch" },
  { name: "@fuslie", platform: "youtube" },
  { name: "ironmouse", platform: "twitch" },
  { name: "kkatamina", platform: "twitch" },
  { name: "kyedae", platform: "twitch" },
  { name: "lilypichu", platform: "twitch" },
  { name: "pokimane", platform: "twitch" },
  { name: "qtcinderella", platform: "twitch" },
  { name: "sweet_anita", platform: "twitch" },
  { name: "@Valkyrae", platform: "youtube" },
  { name: "xchocobars", platform: "twitch" },
]

// What the add form would take for this streamer: a bare Twitch name, or the platform prefix.
export function suggestionSource({ name, platform }: Suggestion): string {
  return platform === "twitch" ? name : `${platform}:${name}`
}

// The suggestions not tracked yet. Names compare without case, since a YouTube handle keeps whatever capitals it was typed with.
export function untrackedSuggestions(tracked: Suggestion[]): Suggestion[] {
  const key = ({ name, platform }: Suggestion) => `${platform}:${name.toLowerCase()}`
  const seen = new Set(tracked.map(key))
  return SUGGESTED_STREAMERS.filter((suggestion) => !seen.has(key(suggestion)))
}

export type StreamLanguage = NonNullable<
  InferResponseType<typeof apiClient.v1.channels.$get, 200>["data"]["channels"][number]["language"]
>

// How each language a streamer's Shorts can be written in is named in the picker, A to Z by code; Hinglish is Hindi and English mixed in Roman letters.
export const LANGUAGE_LABELS: Record<StreamLanguage, string> = {
  ar: "Arabic",
  de: "German",
  en: "English",
  es: "Spanish",
  fr: "French",
  hi: "Hindi",
  "hi-Latn": "Hinglish",
  id: "Indonesian",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  pt: "Portuguese",
  ru: "Russian",
  tr: "Turkish",
}

// The picker's choices, by name, with finding it from what they say first.
export const LANGUAGE_CHOICES: [StreamLanguage | "", string][] = [
  ["", "Language: auto"],
  ...(Object.entries(LANGUAGE_LABELS) as [StreamLanguage, string][])
    .toSorted(([, a], [, b]) => a.localeCompare(b))
    .map(([code, name]): [StreamLanguage, string] => [code, name]),
]
