import { describe, expect, test } from "bun:test"

import {
  connectResult,
  parseTags,
  suggestedUploadTitle,
  tagsLength,
  thumbnailNote,
  uploadLine,
  uploadTextProblem,
} from "../../../../../web/next/src/lib/youtube"

describe("uploadTextProblem", () => {
  test("matches what the API refuses", () => {
    expect(uploadTextProblem("Fine #shorts", "")).toBeNull()
    expect(uploadTextProblem(" ", "")).toBe("Give the video a title.")
    expect(uploadTextProblem("x".repeat(101), "")).toBe("Keep the title to 100 characters.")
    expect(uploadTextProblem("ok", "<b>")).toBe("YouTube does not allow < or > here.")
  })
})

describe("suggestedUploadTitle", () => {
  test("adds the Shorts tag once and stays inside the limit", () => {
    expect(suggestedUploadTitle("Top 6 moments")).toBe("Top 6 moments #shorts")
    expect(suggestedUploadTitle("Already #Shorts")).toBe("Already #Shorts")
    expect(suggestedUploadTitle("")).toBe("Stream moment #shorts")
    expect([...suggestedUploadTitle("y".repeat(98))].length).toBeLessThanOrEqual(100)
  })
})

describe("uploadLine", () => {
  const upload = {
    channelTitle: "Clips Daily",
    error: null,
    privacy: null,
    requestedPrivacy: "public" as const,
    status: "queued" as const,
  }

  test("follows an upload through its states", () => {
    expect(uploadLine(upload)).toBe("Waiting to upload to Clips Daily")
    expect(uploadLine({ ...upload, status: "running" })).toBe("Uploading to Clips Daily")
    expect(uploadLine({ ...upload, error: "quota", status: "failed" })).toBe(
      "Upload to Clips Daily failed: quota",
    )
    expect(uploadLine({ ...upload, privacy: "public", status: "done" })).toBe(
      "On Clips Daily, public",
    )
  })

  test("says when YouTube held a video back as private", () => {
    expect(uploadLine({ ...upload, privacy: "private", status: "done" })).toBe(
      "On Clips Daily, private (YouTube kept it private until your project is audited)",
    )
  })
})

describe("connectResult", () => {
  test("reads the callback's message and nothing else", () => {
    expect(connectResult("?youtube=connected&channel=Clips+Daily")).toEqual({
      message: "Connected Clips Daily",
      ok: true,
    })
    expect(connectResult("?youtube=error&message=Google+access+was+not+granted.")).toEqual({
      message: "Google access was not granted.",
      ok: false,
    })
    expect(connectResult("?tab=1")).toBeNull()
  })
})

describe("parseTags and tagsLength", () => {
  test("split on commas, drop hashes, blanks and repeats", () => {
    expect(parseTags(" xqc, #XQC ,, stream  highlights ,kick clips")).toEqual([
      "xqc",
      "stream highlights",
      "kick clips",
    ])
    expect(parseTags("")).toEqual([])
  })

  test("count the way YouTube counts, and flag a list that is too long", () => {
    expect(tagsLength(["xqc", "stream highlights"])).toBe(3 + 1 + 17 + 2)
    const long = Array.from({ length: 40 }, (_, index) => `tag number ${index}`)
    expect(uploadTextProblem("ok", "", long)).toBe("Keep the tags to 500 characters in all.")
    expect(uploadTextProblem("ok", "", ["a<b"])).toBe("YouTube does not allow < or > here.")
  })
})

describe("thumbnailNote", () => {
  test("follows the thumbnail after the upload", () => {
    expect(thumbnailNote({ error: null, status: "waiting" })).toBe(
      "Thumbnail goes up once YouTube has processed the video.",
    )
    expect(thumbnailNote({ error: null, status: "set" })).toBe("Thumbnail set.")
    expect(thumbnailNote({ error: "YouTube refused the thumbnail.", status: "failed" })).toBe(
      "Thumbnail not set: YouTube refused the thumbnail.",
    )
  })
})
