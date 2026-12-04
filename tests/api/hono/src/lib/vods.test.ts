import { describe, expect, test } from "bun:test"

import {
  errorSummary,
  expiredJobs,
  nextJob,
  vodFromInput,
  vodSection,
  type VodJob,
} from "../../../../../api/hono/src/lib/vods"

const job = (id: string, status: VodJob["status"], minute: number, userId = "user-1"): VodJob => ({
  clipCount: 0,
  createdAt: new Date(2026, 11, 4, 15, minute),
  error: null,
  finishedAt: null,
  id,
  maxClips: 5,
  platform: "youtube",
  progress: null,
  sectionEnd: null,
  sectionStart: null,
  sourceUrl: "https://youtu.be/IkhjzYsvCmw",
  startedAt: null,
  status,
  title: null,
  userId,
  vodId: "IkhjzYsvCmw",
})

describe("vodFromInput", () => {
  test("reads VOD links on every platform", () => {
    expect(vodFromInput("https://www.youtube.com/watch?v=IkhjzYsvCmw")).toMatchObject({
      id: "IkhjzYsvCmw",
      platform: "youtube",
    })
    expect(vodFromInput("https://www.twitch.tv/videos/2948867853")).toMatchObject({
      id: "2948867853",
      platform: "twitch",
    })
  })

  test("refuses a channel or anything unreadable", () => {
    expect(vodFromInput("kick:xqc")).toBeNull()
    expect(vodFromInput("https://www.twitch.tv/xqc")).toBeNull()
    expect(vodFromInput("hello there")).toBeNull()
  })
})

describe("vodSection", () => {
  test("is both ends or neither", () => {
    expect(vodSection(undefined, undefined)).toBeUndefined()
    expect(vodSection(600, 1200)).toEqual({ end: 1200, start: 600 })
    expect(vodSection(0, 90)).toEqual({ end: 90, start: 0 })
  })

  test("refuses half a section or an end that is not after the start", () => {
    expect(vodSection(600, undefined)).toBeNull()
    expect(vodSection(undefined, 1200)).toBeNull()
    expect(vodSection(1200, 600)).toBeNull()
    expect(vodSection(600, 600)).toBeNull()
  })
})

describe("nextJob", () => {
  test("picks the oldest queued job", () => {
    const jobs = [job("b", "queued", 5), job("a", "queued", 1), job("c", "done", 0)]
    expect(nextJob(jobs)?.id).toBe("a")
  })

  test("waits while a job is running, and has nothing to do with an empty queue", () => {
    expect(nextJob([job("a", "queued", 1), job("b", "running", 0)])).toBeUndefined()
    expect(nextJob([job("a", "done", 1), job("b", "failed", 0)])).toBeUndefined()
  })
})

describe("expiredJobs", () => {
  test("drops one person's oldest finished jobs past the limit and never an active one", () => {
    const jobs = [
      job("old", "done", 1),
      job("mid", "failed", 2),
      job("new", "canceled", 3),
      job("active", "running", 0),
      job("other", "done", 0, "user-2"),
    ]
    expect(expiredJobs(jobs, "user-1", 2).map((entry) => entry.id)).toEqual(["old"])
    expect(expiredJobs(jobs, "user-1", 5)).toEqual([])
  })
})

describe("errorSummary", () => {
  test("keeps the last line that names an error", () => {
    const error = new Error(
      "yt-dlp failed: [youtube] abc: Downloading webpage\nERROR: [youtube] abc: Video unavailable\n",
    )
    expect(errorSummary(error)).toBe("ERROR: [youtube] abc: Video unavailable")
  })

  test("falls back to the last line, and trims a long one", () => {
    expect(errorSummary("first\nsecond")).toBe("second")
    expect(errorSummary("x".repeat(400))).toHaveLength(300)
    expect(errorSummary("")).toBe("Unknown error")
  })
})
