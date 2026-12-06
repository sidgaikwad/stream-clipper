import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { Word } from "@packages/clipper/shorts"
import { env } from "@packages/env/api-hono"

import { clipPath } from "@/lib/clips"
import { modelsDir, shortsAvailable } from "@/lib/short-runner"
import { onShutdown } from "@/lib/shutdown"
import {
  isMachineProblem,
  keysToQueue,
  restoredLanguage,
  restoredTranscript,
  savedTranscript,
  transcriptPath,
} from "@/lib/transcripts"
import { errorSummary } from "@/lib/vods"

type TranscriptQueue = {
  abort: AbortController | null
  // Clips Whisper could not read; not tried again until a restart.
  failed: Set<string>
  // Set after a machine-wide failure, such as whisper-cli missing: nothing is transcribed before then.
  pausedUntil: number
  queue: string[]
  running: string | null
}

declare global {
  var transcriptQueue: TranscriptQueue | undefined
}

const PAUSE_MS = 10 * 60_000

// On the global so a hot reload finds the queue already running instead of starting a second one.
const state = (globalThis.transcriptQueue ??= {
  abort: null,
  failed: new Set(),
  pausedUntil: 0,
  queue: [],
  running: null,
})

// The same gate as rendering: Whisper and ffmpeg run on this machine, over the clips on its disk.
export const transcriptsAvailable = () => shortsAvailable() && Boolean(env.CLIPS_DIR)

const videoOf = (fileKey: string) => (env.CLIPS_DIR ? clipPath(env.CLIPS_DIR, fileKey) : null)

// The words said in a clip, once it has been transcribed. Null until then, and for a clip not on this disk.
export const readTranscript = async (fileKey: string): Promise<Word[] | null> => {
  const video = videoOf(fileKey)
  if (!video) return null
  const file = Bun.file(transcriptPath(video))
  if (!(await file.exists())) return null
  return restoredTranscript(await file.json().catch(() => null))
}

// The language Whisper heard in a clip, once it has been transcribed; null until then, or for a transcript from before it was kept.
export const readTranscriptLanguage = async (fileKey: string) => {
  const video = videoOf(fileKey)
  if (!video) return null
  const file = Bun.file(transcriptPath(video))
  if (!(await file.exists())) return null
  return restoredLanguage(await file.json().catch(() => null))
}

// Loaded by name at run time, as the render queue does: the Shorts engine needs sharp, which the bundled API must not pull in.
const loadEngine = async () => {
  const name = "@packages/clipper/shorts"
  return (await import(name)) as typeof import("@packages/clipper/shorts")
}

const transcribeOne = async (fileKey: string, signal: AbortSignal) => {
  const video = videoOf(fileKey)
  if (!video || !(await Bun.file(video).exists())) return
  if (await Bun.file(transcriptPath(video)).exists()) return
  const work = await mkdtemp(join(tmpdir(), "clip-transcript-"))
  try {
    const { transcribeSpeech } = await loadEngine()
    // Hindi comes out as Whisper's English, which reads more clearly to Claude than its rough Hinglish; the language heard is kept so what is written can still be Hinglish.
    const heard = await transcribeSpeech({ audio: video, modelsDir: modelsDir(), signal, work })
    await Bun.write(
      transcriptPath(video),
      `${JSON.stringify(savedTranscript(heard.words, heard.language), null, 2)}\n`,
    )
  } finally {
    await rm(work, { force: true, recursive: true })
  }
}

// One clip at a time, so transcribing never competes with a recording for more than one core.
const pump = () => {
  if (state.running || Date.now() < state.pausedUntil) return
  const next = state.queue.shift()
  if (!next) return
  state.running = next
  const abort = (state.abort = new AbortController())
  void transcribeOne(next, abort.signal)
    .catch((error) => {
      if (abort.signal.aborted) return
      if (isMachineProblem(error)) {
        state.pausedUntil = Date.now() + PAUSE_MS
        state.queue = []
        console.error(`[transcripts] paused: ${errorSummary(error)}`)
        return
      }
      state.failed.add(next)
      console.error(`[transcripts] ${next}: ${errorSummary(error)}`)
    })
    .finally(() => {
      state.running = null
      state.abort = null
      pump()
    })
}

// Whisper is a child process, which would outlive a plain kill of this one.
const stopAll = () => {
  state.queue = []
  state.abort?.abort()
}

// Transcribes these clips in the background, in the order given; ones already done are skipped when their turn comes. Answers at once: nothing waits on Whisper.
export const queueTranscripts = (fileKeys: string[]) => {
  if (!transcriptsAvailable() || Date.now() < state.pausedUntil) return
  const fresh = keysToQueue(fileKeys, {
    failed: state.failed,
    queued: state.queue,
    running: state.running,
  })
  if (!fresh.length) return
  state.queue.push(...fresh)
  onShutdown(stopAll)
  pump()
}

// What is known of each clip's words right now, queueing the ones not transcribed yet. A clip still waiting is missing from the map.
export const transcriptsFor = async (fileKeys: string[]) => {
  const found = new Map<string, Word[]>()
  const missing: string[] = []
  for (const fileKey of fileKeys) {
    const words = await readTranscript(fileKey)
    if (words) found.set(fileKey, words)
    else missing.push(fileKey)
  }
  queueTranscripts(missing)
  return found
}

// Like transcriptsFor, then waits up to timeoutMs while the queue works through the ones missing, answering what is known by then.
export const transcriptsWithin = async (fileKeys: string[], timeoutMs: number) => {
  const found = await transcriptsFor(fileKeys)
  const deadline = Date.now() + timeoutMs
  let missing = fileKeys.filter((fileKey) => !found.has(fileKey))
  while (missing.length && Date.now() < deadline && (state.running || state.queue.length)) {
    await Bun.sleep(500)
    for (const fileKey of missing) {
      const words = await readTranscript(fileKey)
      if (words) found.set(fileKey, words)
    }
    missing = missing.filter((fileKey) => !found.has(fileKey))
  }
  return found
}
