import { describe, expect, test } from "bun:test"

import {
  basicHookText,
  finishHookText,
  hookExamples,
  hookTextPrompt,
  hookWords,
  MAX_HOOK_WORDS,
} from "../../../../../api/hono/src/lib/hook-text"

const clip = (overrides: Partial<Parameters<typeof basicHookText>[0][number]> = {}) => ({
  channelName: "xqc",
  chat: ["NO WAY", "CLIP IT"],
  platform: "twitch" as const,
  reviewReason: "He lands an impossible shot and chat explodes.",
  reviewTitle: null,
  ...overrides,
})

const viral = (by: string, hook: string, views: number) => ({
  meta: { story: { by, hook }, title: `Clip with ${views} views`, views },
})

describe("hookExamples", () => {
  test("keeps the hooks Claude wrote, most watched first", () => {
    const examples = hookExamples([
      viral("ai", "Opens on him yelling", 20_000),
      viral("basic", 'Opens on: "so"', 900_000),
      viral("ai", "  Starts   mid fight ", 500_000),
      { meta: { title: "No story yet", views: 1_000_000 } },
    ])
    expect(examples.map((example) => example.hook)).toEqual([
      "Starts mid fight",
      "Opens on him yelling",
    ])
    expect(examples[0]!.views).toBe(500_000)
  })

  test("shows only a handful", () => {
    const many = Array.from({ length: 20 }, (_, index) => viral("ai", `Hook ${index}`, index))
    expect(hookExamples(many).length).toBeLessThan(10)
  })
})

describe("hookTextPrompt", () => {
  test("gives a viral copy's breakdown in place of the notes and chat it lacks", () => {
    const prompt = hookTextPrompt(
      "",
      "full",
      [
        clip({
          chat: [],
          reviewReason: null,
          reviewTitle: "Gets A Job at KFC!",
          story: {
            hook: "First time making fried chicken, let's go!",
            payoff: "He reveals the finished chicken.",
            setup: "He fumbles a KFC order.",
            transcript: "",
            whyItWorked: "Confidence meets chaos.",
          },
        }),
      ],
      [],
    )
    expect(prompt).toContain("Title: Gets A Job at KFC!")
    expect(prompt).toContain("- The setup: He fumbles a KFC order.")
    expect(prompt).toContain("Never write about missing notes, chat or details.")
  })

  test("asks for the hook in the clips' language, Arabic included now that it can be drawn", () => {
    expect(
      hookTextPrompt("Bhai ne kar diya", "full", [clip({ language: "hi-Latn" })], []),
    ).toContain("Write the hook in Hinglish")
    expect(hookTextPrompt("Title", "full", [clip({ language: "ar" })], [])).toContain(
      "Write the hook in Arabic",
    )
    expect(hookTextPrompt("Title", "full", [clip()], [])).not.toContain("Write the hook in")
  })

  test("asks for a few words from the clips' notes and chat", () => {
    const prompt = hookTextPrompt("He did not see that", "full", [clip()], [])
    expect(prompt).toContain("3 to 6 words")
    expect(prompt).toContain("Clip 1: xqc.")
    expect(prompt).toContain("He lands an impossible shot")
    expect(prompt).toContain("NO WAY | CLIP IT")
    expect(prompt).not.toContain("went viral")
  })

  test("shows the viral hooks as patterns to learn from", () => {
    const examples = [{ hook: "Opens on him yelling", title: "He snapped", views: 1_200_000 }]
    const prompt = hookTextPrompt("", "full", [clip()], examples)
    expect(prompt).toContain('- Opens on him yelling (1,200,000 views, "He snapped")')
    expect(prompt).toContain("do not copy the words")
    expect(prompt).toContain('titled "untitled"')
  })
})

describe("hookWords", () => {
  test("keeps plain words and the punctuation that reads", () => {
    expect(hookWords('"Wait for it!" 😱 #clips')).toBe("Wait for it!")
    expect(hookWords("He actually did it?")).toBe("He actually did it?")
  })

  test("cuts at the word limit", () => {
    const text = hookWords("one two three four five six seven eight")
    expect(text.split(" ")).toHaveLength(MAX_HOOK_WORDS)
    expect(text).toBe("one two three four five six")
  })

  test("drops bracketed notes, links and lone dashes", () => {
    expect(hookWords("[on screen] watch this - https://x.co now")).toBe("watch this now")
  })
})

describe("finishHookText", () => {
  test("drops an answer about missing notes, so the plain hook is used instead", () => {
    expect(finishHookText({ text: "Unable to complete missing livestream notes" })).toBe("")
  })

  test("keeps an answer of a few words", () => {
    expect(finishHookText({ text: "Nobody saw this coming" })).toBe("Nobody saw this coming")
  })

  test("takes the first option that fits when Claude lists several anyway", () => {
    const text =
      'Hook options for "Chat loses it" Short:\n\n1. HE ACTUALLY HIT IT\n2. ONE IN A MILLION SHOT\n\nEach teases the moment.'
    expect(finishHookText({ text })).toBe("HE ACTUALLY HIT IT")
  })

  test("skips a label or an explanation that is not a hook", () => {
    const text =
      "Here is the hook for this Short featuring the streamer:\nWait he made that\nIt works because it teases the shot."
    expect(finishHookText({ text })).toBe("Wait he made that")
    expect(finishHookText({ text: "Option one is good\nBut so is this very long line here" })).toBe(
      "Option one is good",
    )
  })

  test("cuts a single answer that runs a little long", () => {
    expect(finishHookText({ text: "He actually hit the impossible shot live" })).toBe(
      "He actually hit the impossible shot",
    )
  })

  test("refuses one too short to hook anyone", () => {
    expect(finishHookText({ text: "Wow!" })).toBe("")
    expect(finishHookText({ text: "😱 🔥" })).toBe("")
  })
})

describe("basicHookText", () => {
  test("counts the moments in a Short of several clips", () => {
    expect(basicHookText([clip(), clip()], "a,b")).toBe("2 moments that broke chat")
  })

  test("uses the AI's title for the clip when it reads as a hook", () => {
    expect(basicHookText([clip({ reviewTitle: "Impossible long shot lands" })], "a")).toBe(
      "Impossible long shot lands",
    )
  })

  test("falls back to a plain line about the streamer, the same each time", () => {
    const long = clip({
      channelName: "@Jynxzi",
      reviewTitle: "A title far too long to be a hook here",
    })
    const text = basicHookText([long], "seed")
    expect(text).toBe(basicHookText([long], "seed"))
    const words = text.split(" ").length
    expect(words).toBeGreaterThanOrEqual(3)
    expect(words).toBeLessThanOrEqual(MAX_HOOK_WORDS)
    expect(text).not.toContain("@")
  })
})
