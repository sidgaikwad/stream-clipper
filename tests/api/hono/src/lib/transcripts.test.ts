import { describe, expect, test } from "bun:test"

import {
  isLooped,
  isMachineProblem,
  keysToQueue,
  restoredLanguage,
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
  test("keeps only the word fields, with the language heard and when it was made", () => {
    const words = [{ endMs: 900, extra: true, startMs: 400, text: "no" }]
    expect(savedTranscript(words, "hi", new Date("2026-12-05T10:00:00.000Z"))).toEqual({
      createdAt: "2026-12-05T10:00:00.000Z",
      language: "hi",
      words: [{ endMs: 900, startMs: 400, text: "no" }],
    })
    expect(savedTranscript(words).language).toBeNull()
  })

  test("round-trips through restoredTranscript", () => {
    const words = [
      { endMs: 500, startMs: 0, text: "what" },
      { endMs: 1200, startMs: 600, text: "happened" },
    ]
    expect(restoredTranscript(JSON.parse(JSON.stringify(savedTranscript(words))))).toEqual(words)
  })
})

describe("restoredLanguage", () => {
  test("reads the language heard, and null for a file from before it was kept", () => {
    expect(restoredLanguage(savedTranscript([], "hi"))).toBe("hi")
    expect(restoredLanguage({ createdAt: "x", words: [] })).toBeNull()
    expect(restoredLanguage({ language: "Hindi!", words: [] })).toBeNull()
    expect(restoredLanguage(null)).toBeNull()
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
    expect(isMachineProblem(new Error("could not download ggml-base.bin: HTTP 503"))).toBe(true)
    expect(isMachineProblem(new Error("ggml-base.bin did not match its checksum"))).toBe(true)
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

describe("isLooped", () => {
  const words = (text: string) =>
    text
      .split(" ")
      .map((word, index) => ({ endMs: index * 300 + 250, startMs: index * 300, text: ` ${word}` }))

  test("knows the one sentence Whisper writes over and over on game sound", () => {
    const loop = Array.from(
      { length: 8 },
      () => "I thought this game was pretty open for the other one.",
    ).join(" ")
    expect(isLooped(words(loop))).toBe(true)
    expect(restoredTranscript({ words: words(loop) })).toEqual([])
  })

  test("keeps real speech, repeated exclamations and all", () => {
    const speech =
      "They're smoking for a hit? Oh, I suck. Thirty seconds left. Oh, she has all of them. Oh, I'm getting ready. Oh, my God. The tracking was crazy. Oh, my God. Oh, my God. Oh, thank you. She can jump like that. Oh, no. Oh, no. Oh, no."
    expect(isLooped(words(speech))).toBe(false)
    expect(restoredTranscript({ words: words(speech) })).toHaveLength(speech.split(" ").length)
  })

  test("leaves a short line alone however it repeats", () => {
    expect(isLooped(words("no no no no no no no no"))).toBe(false)
  })
})
