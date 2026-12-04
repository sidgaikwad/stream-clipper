import { describe, expect, test } from "bun:test"

import { channelFromInput } from "../../../../../api/hono/src/lib/channels"

describe("channelFromInput", () => {
  test("reads names, prefixes and channel links", () => {
    expect(channelFromInput("xQc")).toEqual({ name: "xqc", platform: "twitch" })
    expect(channelFromInput("kick:XQC")).toEqual({ name: "xqc", platform: "kick" })
    expect(channelFromInput("youtube:IShowSpeed")).toEqual({
      name: "@IShowSpeed",
      platform: "youtube",
    })
    expect(channelFromInput(" https://kick.com/xqc/ ")).toEqual({ name: "xqc", platform: "kick" })
  })

  test("refuses a VOD link or anything unreadable", () => {
    expect(channelFromInput("https://www.youtube.com/watch?v=IkhjzYsvCmw")).toBeNull()
    expect(channelFromInput("https://www.twitch.tv/videos/2917899069")).toBeNull()
    expect(channelFromInput("not a channel!")).toBeNull()
  })
})
