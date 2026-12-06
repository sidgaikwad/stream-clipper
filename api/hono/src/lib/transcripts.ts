import { dirname, join } from "node:path"

import type { Word } from "@packages/clipper/shorts"

// Beside the clip's video and meta.json, so deleting the clip's folder takes it too.
export const TRANSCRIPT_FILE = "transcript.json"

// What is kept on disk: Whisper's words, times in milliseconds from the start of the clip. An empty list is a clip with no speech, kept so it is not transcribed again.
export type SavedTranscript = {
  createdAt: string
  // The language Whisper heard, as its two-letter code; null when it did not say, or for a file written before it was kept.
  language: string | null
  words: Word[]
}

export const transcriptPath = (video: string) => join(dirname(video), TRANSCRIPT_FILE)

export const savedTranscript = (
  words: Word[],
  language: string | null = null,
  now = new Date(),
): SavedTranscript => ({
  createdAt: now.toISOString(),
  language,
  words: words.map(({ endMs, startMs, text }) => ({ endMs, startMs, text })),
})

// The language a saved transcript was heard in, or null for none or a file written before it was kept.
export const restoredLanguage = (value: unknown): string | null => {
  if (typeof value !== "object" || value === null) return null
  const language = (value as Partial<SavedTranscript>).language
  return typeof language === "string" && /^[a-z]{2,3}$/.test(language) ? language : null
}

const isWord = (value: unknown): value is Word => {
  if (typeof value !== "object" || value === null) return false
  const word = value as Partial<Word>
  return (
    typeof word.text === "string" &&
    typeof word.startMs === "number" &&
    typeof word.endMs === "number" &&
    Number.isFinite(word.startMs) &&
    Number.isFinite(word.endMs)
  )
}

// Whisper, given game sound or music with no one talking, can write one sentence over and over. Runs of this many words are compared, and a transcript of at least LOOP_MIN_WORDS words whose runs are mostly repeats is that loop, not speech.
const LOOP_RUN = 4
const LOOP_MIN_WORDS = 16
const LOOP_REPEAT_SHARE = 0.5

export const isLooped = (words: Pick<Word, "text">[]) => {
  const tokens = words
    .map((word) => word.text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']/gu, ""))
    .filter(Boolean)
  if (tokens.length < LOOP_MIN_WORDS) return false
  const runs = tokens.length - LOOP_RUN + 1
  const distinct = new Set(
    Array.from({ length: runs }, (_, index) => tokens.slice(index, index + LOOP_RUN).join(" ")),
  )
  return 1 - distinct.size / runs > LOOP_REPEAT_SHARE
}

// The words of a saved transcript, or null for a file that is not one, so a broken file is made again rather than trusted. A loop Whisper wrote over sound with no speech reads as no words.
export const restoredTranscript = (value: unknown): Word[] | null => {
  if (typeof value !== "object" || value === null) return null
  const words = (value as Partial<SavedTranscript>).words
  if (!Array.isArray(words)) return null
  const kept = words.filter(isWord).map(({ endMs, startMs, text }) => ({ endMs, startMs, text }))
  return isLooped(kept) ? [] : kept
}

// A tool missing from this machine or the model failing to download, as opposed to one clip Whisper could not read: no other clip would do better, so the queue pauses instead of failing each one.
export const isMachineProblem = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return /is not installed|Executable not found|could not download|did not match its checksum/i.test(
    message,
  )
}

// The keys still to transcribe, in the order asked, each once, leaving out the ones queued, under way, or that failed already.
export const keysToQueue = (
  keys: string[],
  skip: { failed: ReadonlySet<string>; queued: readonly string[]; running: string | null },
) => {
  const seen = new Set([...skip.queued, ...skip.failed, ...(skip.running ? [skip.running] : [])])
  const fresh: string[] = []
  for (const key of keys) {
    if (seen.has(key)) continue
    seen.add(key)
    fresh.push(key)
  }
  return fresh
}
