import { parseSource } from "@packages/clipper"

// What a person typed into "add a streamer", reduced to the channel it names. Null for a VOD link or anything unreadable: only a channel can be tracked.
export const channelFromInput = (input: string) => {
  const source = parseSource(input)
  if (!source || source.kind !== "live") return null
  return { name: source.channel, platform: source.platform }
}
