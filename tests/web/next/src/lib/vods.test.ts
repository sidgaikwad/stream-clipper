import { describe, expect, test } from "bun:test"

import {
  jobDetail,
  parseSection,
  parseTimestamp,
  sectionLabel,
} from "../../../../../web/next/src/lib/vods"

describe("parseTimestamp", () => {
  test("reads hours, minutes and plain seconds", () => {
    expect(parseTimestamp("1:02:03")).toBe(3723)
    expect(parseTimestamp("62:03")).toBe(3723)
    expect(parseTimestamp(" 90 ")).toBe(90)
    expect(parseTimestamp("0")).toBe(0)
  })

  test("refuses anything that is not a time", () => {
    expect(parseTimestamp("")).toBeNull()
    expect(parseTimestamp("1:75")).toBeNull()
    expect(parseTimestamp("1:2:3:4")).toBeNull()
    expect(parseTimestamp("ten")).toBeNull()
    expect(parseTimestamp("-5")).toBeNull()
    expect(parseTimestamp("1:")).toBeNull()
  })
})

describe("parseSection", () => {
  test("takes both ends or neither", () => {
    expect(parseSection("", " ")).toEqual({})
    expect(parseSection("1:00:00", "1:30:00")).toEqual({ sectionEnd: 5400, sectionStart: 3600 })
  })

  test("explains what is wrong", () => {
    expect(parseSection("10:00", "")).toEqual({
      error: "Fill in both From and To, or leave both empty.",
    })
    expect(parseSection("soon", "later")).toEqual({
      error: "Write times like 1:05:30, 65:30, or a number of seconds.",
    })
    expect(parseSection("30:00", "10:00")).toEqual({ error: "To has to come after From." })
  })
})

describe("sectionLabel", () => {
  test("names the section or the whole stream", () => {
    expect(sectionLabel({ sectionEnd: 5400, sectionStart: 3600 })).toBe("1:00:00 to 1:30:00")
    expect(sectionLabel({ sectionEnd: null, sectionStart: null })).toBe("Whole stream")
  })
})

describe("jobDetail", () => {
  const job = { clipCount: 0, error: null, progress: null, status: "queued" as const }

  test("follows a job through its states", () => {
    expect(jobDetail(job)).toBe("Waiting for the job ahead of it.")
    expect(jobDetail({ ...job, status: "running" })).toBe("Starting.")
    expect(
      jobDetail({ ...job, clipCount: 1, progress: "Cutting clip 2 of 5", status: "running" }),
    ).toBe("Cutting clip 2 of 5. 1 clip so far.")
    expect(jobDetail({ ...job, clipCount: 3, status: "done" })).toBe(
      "3 clips added to your library.",
    )
    expect(jobDetail({ ...job, status: "done" })).toBe("No moment stood out enough to clip.")
    expect(jobDetail({ ...job, clipCount: 2, status: "canceled" })).toBe("Stopped. 2 clips kept.")
  })

  test("shows why a job failed", () => {
    expect(jobDetail({ ...job, error: "ERROR: Video unavailable", status: "failed" })).toBe(
      "ERROR: Video unavailable",
    )
    expect(jobDetail({ ...job, status: "failed" })).toBe("Something went wrong.")
  })
})
