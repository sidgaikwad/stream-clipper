import { describe, expect, test } from "bun:test"

import {
  planRecording,
  recordingStatus,
  streamKey,
} from "../../../../../api/hono/src/lib/recording"

describe("planRecording", () => {
  test("starts what is wanted and stops what is not", () => {
    expect(planRecording(["kick:xqc", "twitch:shroud"], ["twitch:shroud", "twitch:tarik"])).toEqual(
      { start: ["twitch:tarik"], stop: ["kick:xqc"] },
    )
  })

  test("does nothing when both sides agree, and counts a stream once", () => {
    expect(planRecording(["kick:xqc"], ["kick:xqc", "kick:xqc"])).toEqual({ start: [], stop: [] })
    expect(planRecording([], ["kick:xqc", "kick:xqc"]).start).toEqual(["kick:xqc"])
  })
})

describe("recordingStatus", () => {
  const row = { enabled: true, name: "xqc", platform: "kick" }
  const live = new Set([streamKey(row)])

  test("reads live and offline from the running recordings", () => {
    expect(recordingStatus(row, { available: true, live })).toBe("live")
    expect(recordingStatus(row, { available: true, live: new Set() })).toBe("offline")
    expect(recordingStatus({ ...row, platform: "twitch" }, { available: true, live })).toBe(
      "offline",
    )
  })

  test("a paused channel is paused even while its stream is recorded for someone else", () => {
    expect(recordingStatus({ ...row, enabled: false }, { available: true, live })).toBe("paused")
  })

  test("says unavailable where the server does not record at all", () => {
    expect(recordingStatus(row, { available: false, live })).toBe("unavailable")
    expect(recordingStatus({ ...row, enabled: false }, { available: false, live })).toBe(
      "unavailable",
    )
  })
})
