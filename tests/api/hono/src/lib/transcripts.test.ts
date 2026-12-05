import { describe, expect, test } from "bun:test"

import {
  isMachineProblem,
  keysToQueue,
  restoredTranscript,
  savedTranscript,
  TRANSCRIPT_FILE,
  transcriptPath,
} from "../../../../../api/hono/src/lib/transcripts"

describe("transcriptPath", () => {
  test("sits beside the clip's video", () => {
    expect(transcriptPath("/clips/twitch_xqc/2026-12-01_20-00-00/clip.mp4")).toBe(
      `/clips/twitch_xqc/2026-12-01_20-00-00/${TRANSCRIPT_FILE}`,
    )
  })
})

describe("savedTranscript", () => {
  test("keeps only the word fields, with when it was made", () => {
    const words = [{ endMs: 900, extra: true, startMs: 400, text: "no" }]
    expect(savedTranscript(words, new Date("2026-12-05T10:00:00.000Z"))).toEqual({
      createdAt: "2026-12-05T10:00:00.000Z",
      words: [{ endMs: 900, startMs: 400, text: "no" }],
    })
  })

  test("round-trips through restoredTranscript", () => {
    const words = [
      { endMs: 500, startMs: 0, text: "what" },
      { endMs: 1200, startMs: 600, text: "happened" },
    ]
    expect(restoredTranscript(JSON.parse(JSON.stringify(savedTranscript(words))))).toEqual(words)
  })
})

describe("restoredTranscript", () => {
  test("an empty list is a clip with no speech, not a missing transcript", () => {
    expect(restoredTranscript({ createdAt: "2026-12-05T10:00:00.000Z", words: [] })).toEqual([])
  })

  test("refuses a file that is not a transcript", () => {
    expect(restoredTranscript(null)).toBeNull()
    expect(restoredTranscript("words")).toBeNull()
    expect(restoredTranscript({ words: "hello" })).toBeNull()
  })

  test("drops a broken word and keeps the rest", () => {
    expect(
      restoredTranscript({
        words: [
          { endMs: 500, startMs: 0, text: "ok" },
          { endMs: "x", startMs: 0, text: "bad" },
          { endMs: Number.NaN, startMs: 0, text: "nan" },
        ],
      }),
    ).toEqual([{ endMs: 500, startMs: 0, text: "ok" }])
  })
})

describe("isMachineProblem", () => {
  test("a missing tool or model download pauses the queue", () => {
    expect(isMachineProblem(new Error("whisper-cli is not installed. Run: brew install"))).toBe(
      true,
    )
    expect(isMachineProblem(new Error("could not download ggml-base.en.bin: HTTP 503"))).toBe(true)
    expect(isMachineProblem(new Error("ggml-base.en.bin did not match its checksum"))).toBe(true)
  })

  test("one clip Whisper could not read is not", () => {
    expect(isMachineProblem(new Error("ffmpeg failed: Invalid data found"))).toBe(false)
  })
})

describe("keysToQueue", () => {
  const none = { failed: new Set<string>(), queued: [], running: null }

  test("keeps the order asked, each key once", () => {
    expect(keysToQueue(["b", "a", "b", "c"], none)).toEqual(["b", "a", "c"])
  })

  test("leaves out keys queued, under way, or that failed", () => {
    expect(
      keysToQueue(["a", "b", "c", "d"], { failed: new Set(["c"]), queued: ["a"], running: "b" }),
    ).toEqual(["d"])
  })
})
