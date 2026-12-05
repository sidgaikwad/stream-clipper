import { parseSource } from "@packages/clipper"

import { ApiError } from "@/lib/error"

// What a person typed into "add a streamer", reduced to the channel it names. Null for a VOD link or anything unreadable: only a channel can be tracked.
export const channelFromInput = (input: string) => {
  const source = parseSource(input)
  if (!source || source.kind !== "live") return null
  return { name: source.channel, platform: source.platform }
}

// The channel typed into any field that takes one, or a 400 that says what it takes.
export const readChannel = (input: string) => {
  const parsed = channelFromInput(input)
  if (!parsed) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Enter a channel like xqc, kick:xqc, youtube:@handle, or a channel link.",
    )
  }
  return parsed
}
