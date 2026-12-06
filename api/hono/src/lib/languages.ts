import { channel, db, type StreamLanguage } from "@packages/db"
import { and, eq } from "drizzle-orm"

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
