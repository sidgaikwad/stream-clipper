// The languages a streamer's Shorts can be written in, named the way a prompt asks for them, A to Z by code. Hinglish is spelled out, since a model does not always read the bare word the same way.
export const LANGUAGE_NAMES: Record<string, string> = {
  ar: "Arabic",
  de: "German",
  en: "English",
  es: "Spanish",
  fr: "French",
  hi: "Hindi, in Devanagari",
  "hi-Latn":
    'Hinglish: Hindi mixed with English, written in Roman letters the way Indian viewers type it, never Devanagari and never plain English (like "bhai ne akele poora squad uda diya")',
  id: "Indonesian",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  pt: "Portuguese",
  ru: "Russian",
  tr: "Turkish",
}

// The ones the Shorts font can draw; text drawn on a Short in any other is written in English until it can.
const DRAWN = new Set(["de", "en", "es", "fr", "hi-Latn", "id", "it", "pt"])

// The language for text drawn on a Short or its thumbnail: the one asked for when the font can draw it, otherwise English.
export const drawnLanguage = (language: string | null | undefined) =>
  language && DRAWN.has(language) ? language : "en"

// What to write in, from the language Whisper heard: Hindi means Hinglish, since Indian viewers read it, and one this app does not write in means nothing.
export const writtenFromHeard = (heard: string | null | undefined) =>
  heard === "hi" ? "hi-Latn" : heard && heard in LANGUAGE_NAMES ? heard : null

// The line that tells a prompt what language to write in; nothing for English or none.
export const languageRule = (language: string | null | undefined, what = "every word you write") =>
  !language || language === "en" || !LANGUAGE_NAMES[language]
    ? ""
    : `Write ${what} in ${LANGUAGE_NAMES[language]}: it is the language this streamer and their viewers speak.`
