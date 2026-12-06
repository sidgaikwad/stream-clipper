import { join } from "node:path"

import { askClaude } from "@/ai"
import { ensureModel, MODELS } from "@/shorts/models"
import { run } from "@/shorts/run"

export type Word = {
  endMs: number
  startMs: number
  text: string
}

// One caption on screen: up to a few words, with the one being spoken lit. A state with no words is a gap with nothing shown.
export type CaptionState = {
  active: number
  endMs: number
  startMs: number
  words: string[]
}

type WhisperJson = {
  result?: { language?: string }
  transcription?: { offsets?: { from?: number; to?: number }; text?: string }[]
}

// The language Whisper heard, as its two-letter code, or null when it did not say.
export const parseWhisperLanguage = (json: WhisperJson) => {
  const language = json.result?.language?.trim().toLowerCase()
  return language && /^[a-z]{2,3}$/.test(language) ? language : null
}

// A line of Hinglish for Whisper to follow, so Hindi it hears comes out in Roman letters rather than Devanagari or translated into English.
export const HINGLISH_PROMPT = "bhai kya scene hai, chalo shuru karte hain, ekdum mast"

// The language Whisper's detection pass names in its log, or null when it names none.
export const parseDetected = (log: string) =>
  log.match(/auto-detected language:\s*([a-z]{2,3})\b/)?.[1] ?? null

// What Whisper is told to listen for: the spoken language of a code a Short is written in (Hinglish is spoken Hindi), or auto to find it.
export const whisperLanguage = (language?: string | null) =>
  language ? (language.split("-")[0] ?? "auto").toLowerCase() : "auto"

// Whether heard words are written in Roman letters: for a Hinglish Short, and for one with no language set whose speech is Hindi, since Indian viewers read Hinglish.
export const romanizes = (language: string | null | undefined, heard: string | null) =>
  language === "hi-Latn" || (!language && heard === "hi")

const NOT_LATIN = /(?=\p{L})\P{Script=Latin}/u

const romanizeSchema = {
  properties: { words: { items: { type: "string" }, type: "array" } },
  required: ["words"],
  type: "object",
}

// How many words go to Claude at once: a whole clip's worth came back with a word missing or extra too often to line up.
const RESPELL_BATCH = 40

// The scripts captions can be respelled into: Roman Hinglish, or Devanagari for Hindi, which Whisper often writes in Urdu's Arabic letters.
const RESPELLINGS = {
  devanagari: {
    ask: "Write each of these spoken Hindi words in Devanagari, the way Hindi is written: a speech model wrote them in Urdu script. Leave English words as they are.",
    done: (text: string) => !/\p{Script=Arabic}/u.test(text),
    needs: (text: string) => /\p{Script=Arabic}/u.test(text),
  },
  latin: {
    ask: "Spell each of these spoken words in Roman letters, the way Indian viewers type Hinglish in comments: simple, common spellings, no accents.",
    done: (text: string) => !NOT_LATIN.test(text),
    needs: (text: string) => NOT_LATIN.test(text),
  },
}

const respellBatch = async (heard: string[], ask: string, signal?: AbortSignal) => {
  try {
    const answer = await askClaude<{ words: string[] }>(
      [
        ask,
        `Answer with exactly ${heard.length} words in the same order, one for each, and nothing else.`,
        "",
        JSON.stringify(heard),
      ].join("\n"),
      romanizeSchema,
      { signal, thinking: false },
    )
    return Array.isArray(answer.words) && answer.words.length === heard.length ? answer.words : null
  } catch {
    return null
  }
}

// Words in the wrong script for the captions, respelled one for one, a batch at a time; the rest are left as they are. A batch Claude cannot respell, or whose answer does not line up word for word, keeps its words as heard.
const respellWords = async (
  words: Word[],
  into: keyof typeof RESPELLINGS,
  signal?: AbortSignal,
): Promise<Word[]> => {
  const { ask, done, needs } = RESPELLINGS[into]
  const indexes = words.flatMap((word, index) => (needs(word.text) ? [index] : []))
  if (!indexes.length) return words
  const spelled = words.slice()
  for (let from = 0; from < indexes.length; from += RESPELL_BATCH) {
    const batch = indexes.slice(from, from + RESPELL_BATCH)
    const answer = await respellBatch(
      batch.map((index) => words[index]!.text),
      ask,
      signal,
    )
    if (!answer) continue
    for (const [position, index] of batch.entries()) {
      const text = String(answer[position] ?? "").trim()
      if (text && done(text)) spelled[index] = { ...words[index]!, text }
    }
  }
  return spelled
}

// Words in another script spelled in Roman letters, the way Indian viewers type Hinglish.
export const romanizeWords = (words: Word[], signal?: AbortSignal) =>
  respellWords(words, "latin", signal)

// Hindi words Whisper wrote in Urdu's Arabic letters, written in Devanagari for Hindi captions; any still in Arabic letters are left out.
export const devanagariWords = async (words: Word[], signal?: AbortSignal) =>
  (await respellWords(words, "devanagari", signal)).filter(
    (word) => !/\p{Script=Arabic}/u.test(word.text),
  )

// The words a Roman-letter caption can show: one still in another script is left out rather than drawn as boxes.
export const latinWords = (words: Word[]) => words.filter((word) => !NOT_LATIN.test(word.text))

// Sound effects and music Whisper writes in brackets or between asterisks, and its own markers such as [BLANK_AUDIO], are not speech.
const NOT_SPEECH = /^[[(*♪]|[\])*♪]$/

// Whisper's JSON, split one word per segment, as timed words.
export const parseWhisper = (json: WhisperJson): Word[] =>
  (json.transcription ?? []).flatMap((segment) => {
    const text = (segment.text ?? "").trim()
    const startMs = segment.offsets?.from
    const endMs = segment.offsets?.to
    if (!text || NOT_SPEECH.test(text) || startMs === undefined || endMs === undefined) return []
    if (!/[\p{L}\p{N}]/u.test(text)) return []
    return [{ endMs: Math.max(endMs, startMs), startMs, text }]
  })

export type GroupOptions = {
  // A pause this long starts a new caption.
  maxGapMs: number
  maxLetters: number
  maxWords: number
}

export const defaultGroupOptions: GroupOptions = { maxGapMs: 700, maxLetters: 20, maxWords: 3 }

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']/gu, "")

// How many letters must change to turn one word into the other.
const distance = (a: string, b: string) => {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (const [i, left] of [...a].entries()) {
    const current = [i + 1]
    for (const [j, right] of [...b].entries()) {
      current.push(
        Math.min(previous[j + 1]! + 1, current[j]! + 1, previous[j]! + (left === right ? 0 : 1)),
      )
    }
    previous = current
  }
  return previous[b.length]!
}

// Whisper's word times drift by a few hundred milliseconds either way.
const RESPELL_SLACK_MS = 500

// Words heard while a known line is being read, spelled the way the line spells them: Whisper hears the voiceover's names by sound, so "Zack" can come back as "Zach". A word one letter away from a word of the line takes the line's spelling, keeping its own punctuation.
export const respell = (words: Word[], lines: { endMs: number; startMs: number; text: string }[]) =>
  words.map((word) => {
    const line = lines.find(
      (item) =>
        word.startMs >= item.startMs - RESPELL_SLACK_MS &&
        word.startMs < item.endMs + RESPELL_SLACK_MS,
    )
    const heard = bare(word.text)
    if (!line || heard.length < 3) return word
    const known = line.text.split(/\s+/).map(bare).filter(Boolean)
    if (known.includes(heard)) return word
    const match = known.find((candidate) => distance(candidate, heard) <= 1)
    if (!match) return word
    const original = line.text.split(/\s+/).find((item) => bare(item) === match)!
    const spelled = original.replace(/[^\p{L}\p{M}\p{N}']/gu, "")
    return { ...word, text: word.text.replace(/[\p{L}\p{M}\p{N}']+/u, spelled) }
  })

// Words gathered into short captions, broken at a pause, at the end of a sentence, or when one fills up.
export const groupWords = (words: Word[], options: GroupOptions = defaultGroupOptions) => {
  const groups: Word[][] = []
  let group: Word[] = []
  for (const word of words) {
    const last = group.at(-1)
    const letters = group.reduce((sum, item) => sum + item.text.length + 1, word.text.length)
    const breaks =
      last &&
      (group.length >= options.maxWords ||
        letters > options.maxLetters ||
        word.startMs - last.endMs > options.maxGapMs ||
        /[.!?]$/.test(last.text))
    if (breaks) {
      groups.push(group)
      group = []
    }
    group.push(word)
  }
  if (group.length) groups.push(group)
  return groups
}

// How long a caption lingers after its last word when nothing follows straight away.
const LINGER_MS = 400

// Every change on screen from the start of the video to `durationMs`, back to back: a gap, then each word of a caption lit in turn.
export const captionStates = (groups: Word[][], durationMs: number): CaptionState[] => {
  const states: CaptionState[] = []
  let cursor = 0
  const gapTo = (ms: number) => {
    if (ms > cursor) states.push({ active: -1, endMs: ms, startMs: cursor, words: [] })
    cursor = Math.max(cursor, ms)
  }
  for (const [index, group] of groups.entries()) {
    const next = groups[index + 1]?.[0]?.startMs ?? durationMs
    const texts = group.map((word) => word.text)
    gapTo(Math.min(group[0]!.startMs, durationMs))
    for (const [position, word] of group.entries()) {
      const end =
        position < group.length - 1
          ? group[position + 1]!.startMs
          : Math.min(next, word.endMs + LINGER_MS)
      const endMs = Math.min(Math.max(end, cursor), durationMs)
      if (endMs > cursor) {
        states.push({ active: position, endMs, startMs: cursor, words: texts })
        cursor = endMs
      }
    }
  }
  gapTo(durationMs)
  return states
}

// Turns a run of images, each held for its time, into the list ffmpeg's concat reader plays. The last image is named twice, or the reader drops its time.
export const imageList = (frames: { durationMs: number; file: string }[]) => {
  const quote = (file: string) => `file '${file.replaceAll("'", "'\\''")}'`
  const lines = ["ffconcat version 1.0"]
  for (const frame of frames) {
    lines.push(quote(frame.file), `duration ${(frame.durationMs / 1000).toFixed(3)}`)
  }
  const last = frames.at(-1)
  if (last) lines.push(quote(last.file))
  return lines.join("\n")
}

export type TranscribeOptions = {
  audio: string
  // Hindi heard is written in Roman letters, Hinglish, rather than Devanagari.
  hinglish?: boolean
  // The spoken language to listen for, as Whisper's code; auto (the default) finds it first.
  language?: string
  log?: (message: string) => void
  modelsDir: string
  signal?: AbortSignal
  work: string
}

// The words heard in an audio file, each with when it is said, and the language Whisper heard them in, from Whisper run locally. Whisper wants 16 kHz mono, so the audio is converted first.
export const transcribeSpeech = async ({
  audio,
  hinglish = false,
  language = "auto",
  log,
  modelsDir,
  signal,
  work,
}: TranscribeOptions) => {
  const model = await ensureModel(modelsDir, MODELS.whisper, log)
  const wav = join(work, "speech.wav")
  await run(
    [
      "ffmpeg",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      audio,
      "-vn",
      "-ar",
      "16000",
      "-ac",
      "1",
      "-c:a",
      "pcm_s16le",
      wav,
    ],
    { signal },
  )
  // Found first in a pass of under a second, since Whisper left to find it as it goes tends to write Hindi as English.
  const spoken =
    language === "auto"
      ? (parseDetected(
          await run(["whisper-cli", "-m", model, "-f", wav, "-l", "auto", "-dl"], {
            read: "stderr",
            signal,
          }),
        ) ?? "auto")
      : language
  const base = join(work, "speech")
  await run(
    [
      "whisper-cli",
      "-m",
      model,
      "-f",
      wav,
      "-l",
      spoken,
      ...(hinglish && spoken === "hi" ? ["--prompt", HINGLISH_PROMPT] : []),
      "-ml",
      "1",
      "-sow",
      "-oj",
      "-of",
      base,
      "-np",
      "-sns",
    ],
    { signal },
  )
  const json = (await Bun.file(`${base}.json`).json()) as WhisperJson
  return {
    language: parseWhisperLanguage(json) ?? (spoken === "auto" ? null : spoken),
    words: parseWhisper(json),
  }
}

// The words heard, each with when it is said.
export const transcribe = async (options: TranscribeOptions) =>
  (await transcribeSpeech(options)).words
