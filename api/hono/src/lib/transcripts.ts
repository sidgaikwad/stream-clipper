import { dirname, join } from "node:path"

import type { Word } from "@packages/clipper/shorts"

// Beside the clip's video and meta.json, so deleting the clip's folder takes it too.
export const TRANSCRIPT_FILE = "transcript.json"

// What is kept on disk: Whisper's words, times in milliseconds from the start of the clip. An empty list is a clip with no speech, kept so it is not transcribed again.
export type SavedTranscript = {
  createdAt: string
  words: Word[]
}

export const transcriptPath = (video: string) => join(dirname(video), TRANSCRIPT_FILE)

export const savedTranscript = (words: Word[], now = new Date()): SavedTranscript => ({
  createdAt: now.toISOString(),
  words: words.map(({ endMs, startMs, text }) => ({ endMs, startMs, text })),
})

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

// The words of a saved transcript, or null for a file that is not one, so a broken file is made again rather than trusted.
export const restoredTranscript = (value: unknown): Word[] | null => {
  if (typeof value !== "object" || value === null) return null
  const words = (value as Partial<SavedTranscript>).words
  if (!Array.isArray(words)) return null
  return words.filter(isWord).map(({ endMs, startMs, text }) => ({ endMs, startMs, text }))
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
