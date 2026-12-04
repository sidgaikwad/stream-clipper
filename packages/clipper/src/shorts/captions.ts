import { join } from "node:path"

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
  transcription?: { offsets?: { from?: number; to?: number }; text?: string }[]
}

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

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "")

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
    const spelled = original.replace(/[^\p{L}\p{N}']/gu, "")
    return { ...word, text: word.text.replace(/[\p{L}\p{N}']+/u, spelled) }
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
  log?: (message: string) => void
  modelsDir: string
  signal?: AbortSignal
  work: string
}

// The words heard in an audio file, each with when it is said, from Whisper run locally. Whisper wants 16 kHz mono, so the audio is converted first.
export const transcribe = async ({ audio, log, modelsDir, signal, work }: TranscribeOptions) => {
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
  const base = join(work, "speech")
  await run(
    ["whisper-cli", "-m", model, "-f", wav, "-ml", "1", "-sow", "-oj", "-of", base, "-np", "-sns"],
    { signal },
  )
  return parseWhisper((await Bun.file(`${base}.json`).json()) as WhisperJson)
}
