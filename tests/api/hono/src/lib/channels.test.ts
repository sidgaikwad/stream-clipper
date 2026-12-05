import { describe, expect, test } from "bun:test"

import { channelFromInput, readChannel } from "../../../../../api/hono/src/lib/channels"
import { ApiError } from "../../../../../api/hono/src/lib/error"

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

describe("readChannel", () => {
  test("answers the channel a field was given", () => {
    expect(readChannel("youtube:@IShowSpeed")).toEqual({ name: "@IShowSpeed", platform: "youtube" })
    expect(readChannel("https://www.twitch.tv/pokimane")).toEqual({
      name: "pokimane",
      platform: "twitch",
    })
  })

  test("refuses a VOD link with a 400 that says what it takes", () => {
    let thrown: unknown
    try {
      readChannel("https://www.twitch.tv/videos/2917899069")
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(ApiError)
    expect((thrown as ApiError).status).toBe(400)
    expect((thrown as ApiError).message).toContain("kick:xqc")
  })
})
