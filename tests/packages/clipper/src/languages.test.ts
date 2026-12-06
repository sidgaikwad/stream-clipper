import { describe, expect, test } from "bun:test"

import {
  drawnLanguage,
  LANGUAGE_NAMES,
  languageRule,
  writtenFromHeard,
} from "../../../../packages/clipper/src/languages"

describe("drawnLanguage", () => {
  test("keeps a language the Shorts font can draw, and falls back to English otherwise", () => {
    expect(drawnLanguage("hi-Latn")).toBe("hi-Latn")
    expect(drawnLanguage("de")).toBe("de")
    expect(drawnLanguage("ar")).toBe("en")
    expect(drawnLanguage("hi")).toBe("en")
    expect(drawnLanguage(null)).toBe("en")
  })
})

describe("writtenFromHeard", () => {
  test("writes Hindi heard as Hinglish, and nothing for a language it does not write", () => {
    expect(writtenFromHeard("hi")).toBe("hi-Latn")
    expect(writtenFromHeard("de")).toBe("de")
    expect(writtenFromHeard("sw")).toBeNull()
    expect(writtenFromHeard(null)).toBeNull()
  })
})

describe("languageRule", () => {
  test("asks for the language by name, and says nothing for English or none", () => {
    expect(languageRule("hi-Latn", "the hook")).toContain("Write the hook in Hinglish")
    expect(languageRule("hi-Latn")).toContain("never Devanagari")
    expect(languageRule("de")).toContain(`in ${LANGUAGE_NAMES.de}`)
    expect(languageRule("en")).toBe("")
    expect(languageRule(null)).toBe("")
    expect(languageRule("xx")).toBe("")
  })
})
