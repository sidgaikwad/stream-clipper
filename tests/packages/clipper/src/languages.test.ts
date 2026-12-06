import { describe, expect, test } from "bun:test"

import {
  drawnLanguage,
  LANGUAGE_NAMES,
  languageRule,
  spokenLanguage,
  voiceFor,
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

describe("spokenLanguage", () => {
  test("keeps a language the voice speaks, and falls back to English otherwise", () => {
    expect(spokenLanguage("hi-Latn")).toBe("hi-Latn")
    expect(spokenLanguage("es")).toBe("es")
    expect(spokenLanguage("ja")).toBe("en")
    expect(spokenLanguage("ar")).toBe("en")
    expect(spokenLanguage(null)).toBe("en")
  })
})

describe("voiceFor", () => {
  test("picks the language's voice of the same kind as the English one picked", () => {
    expect(voiceFor("hi-Latn", "af_heart")).toEqual({ lang: "hi", voice: "hf_alpha" })
    expect(voiceFor("hi-Latn", "am_michael")).toEqual({ lang: "hi", voice: "hm_omega" })
    expect(voiceFor("pt", "bm_george")).toEqual({ lang: "pt-br", voice: "pm_alex" })
  })

  test("keeps the English voice for English and languages it cannot speak, British for a British one", () => {
    expect(voiceFor(null, "af_bella")).toEqual({ lang: "en-us", voice: "af_bella" })
    expect(voiceFor("ar", "am_puck")).toEqual({ lang: "en-us", voice: "am_puck" })
    expect(voiceFor("en", "bf_emma")).toEqual({ lang: "en-gb", voice: "bf_emma" })
  })
})
