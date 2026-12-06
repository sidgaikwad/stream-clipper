import { channel, db, type StreamLanguage } from "@packages/db"
import { and, eq, inArray } from "drizzle-orm"

// The language a streamer's Shorts are written in, as picked on the Streamers page; null when it is left to auto or they are not tracked. Found by platform and handle, like an imported clip finds its streamer.
export const streamerLanguage = async (
  userId: string,
  clip: { channelName: string; platform: string },
): Promise<StreamLanguage | null> => {
  const [row] = await db
    .select({ language: channel.language })
    .from(channel)
    .where(
      and(
        eq(channel.userId, userId),
        eq(channel.platform, clip.platform as "kick" | "twitch" | "youtube"),
        eq(channel.name, clip.channelName),
      ),
    )
    .limit(1)
  return row?.language ?? null
}

// The languages picked for the streamers of these clips, keyed by platform and handle; a streamer left on auto, or not tracked, is missing.
export const streamerLanguages = async (
  userId: string,
  clips: { channelName: string; platform: string }[],
) => {
  const names = [...new Set(clips.map((clip) => clip.channelName))]
  if (!names.length) return new Map<string, StreamLanguage>()
  const rows = await db
    .select({ language: channel.language, name: channel.name, platform: channel.platform })
    .from(channel)
    .where(and(eq(channel.userId, userId), inArray(channel.name, names)))
  return new Map(
    rows.flatMap((row) =>
      row.language ? [[`${row.platform}:${row.name}`, row.language] as const] : [],
    ),
  )
}

export const streamerKey = (clip: { channelName: string; platform: string }) =>
  `${clip.platform}:${clip.channelName}`

// What a Short is written in: its first clip's language, or the first one any of its clips has; null for English.
export const shortLanguage = (clips: { language?: string | null }[]) =>
  clips.find((clip) => clip.language)?.language ?? null
