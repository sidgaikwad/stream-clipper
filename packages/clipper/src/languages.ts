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

// The ones the Shorts fonts can draw (text.ts falls back from DM Sans to Noto Sans for Arabic, Cyrillic, Devanagari, Japanese and Korean); text drawn on a Short in any other is written in English.
export const DRAWN_LANGUAGES = [
  "ar",
  "de",
  "en",
  "es",
  "fr",
  "hi",
  "hi-Latn",
  "id",
  "it",
  "ja",
  "ko",
  "pt",
  "ru",
  "tr",
] as const
const DRAWN = new Set<string>(DRAWN_LANGUAGES)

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

// The languages the voice can speak besides English, each with Kokoro's code and a female and a male voice. Hinglish is spoken as Hindi, from Devanagari, since Kokoro reads Roman Hindi as broken English. Japanese is left out: Kokoro reads kanji as the names of languages.
export const SPOKEN: Record<string, { female: string; lang: string; male: string }> = {
  es: { female: "ef_dora", lang: "es", male: "em_alex" },
  fr: { female: "ff_siwis", lang: "fr-fr", male: "ff_siwis" },
  hi: { female: "hf_alpha", lang: "hi", male: "hm_omega" },
  "hi-Latn": { female: "hf_alpha", lang: "hi", male: "hm_omega" },
  it: { female: "if_sara", lang: "it", male: "im_nicola" },
  pt: { female: "pf_dora", lang: "pt-br", male: "pm_alex" },
}

// What a voiceover can be read in, A to Z: English and every language in SPOKEN.
export const VOICE_LANGUAGES = ["en", "es", "fr", "hi", "hi-Latn", "it", "pt"] as const
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number]

// The language voice lines are written in: the one asked for when the voice can speak it, otherwise English.
export const spokenLanguage = (language: string | null | undefined) =>
  language && SPOKEN[language] ? language : "en"

// The voice and Kokoro language a line is read with: for a language the voice speaks, its voice of the same kind (female or male) as the English one picked; otherwise the English voice picked, British for a British voice.
export const voiceFor = (language: string | null | undefined, voice: string) => {
  const spoken = language ? SPOKEN[language] : undefined
  const male = voice[1] === "m"
  if (spoken) return { lang: spoken.lang, voice: male ? spoken.male : spoken.female }
  return { lang: voice.startsWith("b") ? "en-gb" : "en-us", voice }
}
