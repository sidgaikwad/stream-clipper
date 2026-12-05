import { mkdir, mkdtemp, rename, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import {
  askClaude,
  listViralClips,
  readViralLibrary,
  saveViralClip,
  type ViralMeta,
  type ViralRange,
  type ViralStory,
} from "@packages/clipper"
import { channel, clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, asc, eq, sql } from "drizzle-orm"

import { clipPath } from "@/lib/clips"
import { recorderAvailable } from "@/lib/recorder"
import { whyNoAi } from "@/lib/short-copy"
import { modelsDir } from "@/lib/short-runner"
import { onShutdown } from "@/lib/shutdown"
import {
  basicStory,
  finishStory,
  idleFetch,
  storyPrompt,
  trackedOnly,
  transcriptText,
  viralClipKey,
  viralClipValues,
  viralFolderOf,
  viralFolderOfClip,
  viralStorySchema,
  type StoryAnswer,
  type ViralFetch,
} from "@/lib/viral"
import { errorSummary } from "@/lib/vods"

type ViralRun = { abort: AbortController; done: Promise<void> }

declare global {
  var viralAbort: AbortController | undefined
  var viralFetches: Map<string, ViralFetch> | undefined
  var viralRuns: Map<string, ViralRun> | undefined
}

const fetches = (globalThis.viralFetches ??= new Map<string, ViralFetch>())
const runs = (globalThis.viralRuns ??= new Map<string, ViralRun>())

// The same gate as the recorder: downloading needs yt-dlp, a long-lived process, and a disk.
export const viralAvailable = () => recorderAvailable()

// Beside the clips folder, where `bun run viral` also saves by default.
export const viralDir = () => join(dirname(env.CLIPS_DIR ?? "."), "viral")

// One controller for every fetch, aborted on shutdown so no yt-dlp is left running.
const shutdownSignal = () => {
  if (!globalThis.viralAbort) {
    const controller = (globalThis.viralAbort = new AbortController())
    onShutdown(() => controller.abort())
  }
  return globalThis.viralAbort.signal
}

const trackedChannels = (userId: string) =>
  db
    .selectDistinct({ name: channel.name, platform: channel.platform })
    .from(channel)
    .where(eq(channel.userId, userId))
    .orderBy(asc(channel.platform), asc(channel.name))

export const viralFetchState = (userId: string) => fetches.get(userId) ?? idleFetch()

export type FetchOptions = { minViews: number; range: ViralRange; top: number }

// A stop kills the download under way, and a failure that only says so is not counted as one.
const runFetch = async (
  state: ViralFetch,
  rows: { name: string; platform: "kick" | "twitch" | "youtube" }[],
  options: FetchOptions,
  signal: AbortSignal,
) => {
  for (const row of rows) {
    if (signal.aborted) break
    state.current = `${row.platform}:${row.name}`
    try {
      const listed = await listViralClips(
        { channel: row.name, kind: "live", platform: row.platform },
        { limit: options.top, range: options.range, signal },
      )
      const clips = listed.filter((clip) => clip.views >= options.minViews)
      state.skipped += listed.length - clips.length
      for (const clip of clips) {
        if (signal.aborted) break
        try {
          if (await saveViralClip(viralDir(), clip, signal)) state.saved += 1
        } catch (error) {
          if (signal.aborted) break
          state.failed += 1
          state.error = `${clip.url}: ${errorSummary(error)}`
        }
      }
    } catch (error) {
      if (signal.aborted) break
      state.failed += 1
      state.error = `${state.current}: ${errorSummary(error)}`
    }
    if (!signal.aborted) state.channelsDone += 1
  }
  state.current = null
  state.finishedAt = new Date()
  state.status = signal.aborted ? "stopped" : "done"
}

// Downloads the top clips of every channel this person tracks, paused ones included. A second ask while one runs answers the running one.
export const startViralFetch = async (userId: string, options: FetchOptions) => {
  const running = fetches.get(userId)
  if (running?.status === "running") return running
  const rows = await trackedChannels(userId)
  const state: ViralFetch = {
    ...idleFetch(),
    channelsTotal: rows.length,
    startedAt: new Date(),
    status: "running",
  }
  fetches.set(userId, state)
  const abort = new AbortController()
  const done = runFetch(state, rows, options, AbortSignal.any([shutdownSignal(), abort.signal]))
    .catch((error) => {
      state.error = errorSummary(error)
      state.finishedAt = new Date()
      state.status = "done"
    })
    .finally(() => runs.delete(userId))
  runs.set(userId, { abort, done })
  return state
}

// Stops this person's running fetch and answers once it has: the clips it saved stay, the one it was downloading is removed, and the next fetch skips what is already saved, so fetching again picks up where it stopped.
export const stopViralFetch = async (userId: string) => {
  const run = runs.get(userId)
  if (run) {
    run.abort.abort()
    await run.done
  }
  return viralFetchState(userId)
}

export const listViral = async (userId: string) =>
  trackedOnly(await readViralLibrary(viralDir()), await trackedChannels(userId))

// One of this person's viral clips by id, with the paths of its video and meta. Undefined when the id is bad, the clip is gone, or its channel is not tracked.
export const findViral = async (userId: string, id: string) => {
  const folder = viralFolderOf(id)
  if (!folder) return undefined
  const dir = join(viralDir(), folder)
  const metaFile = Bun.file(join(dir, "viral.json"))
  const video = join(dir, "clip.mp4")
  if (!(await metaFile.exists()) || !(await Bun.file(video).exists())) return undefined
  const meta = (await metaFile.json().catch(() => null)) as ViralMeta | null
  if (!meta) return undefined
  const [owned] = trackedOnly([{ meta }], await trackedChannels(userId))
  return owned ? { dir, folder, meta, video } : undefined
}

export type AddedViralClip = { clipId: string; created: boolean } | "gone" | "unreadable"

// Copies one of this person's viral clips into the clips folder and gives them a clip row over the copy, so the Shorts editor can use it like any clip. Safe to repeat: the copy is made once, and the row already there is answered.
export const addViralClip = async (userId: string, id: string): Promise<AddedViralClip> => {
  const found = await findViral(userId, id)
  const root = env.CLIPS_DIR
  if (!found || !root) return "gone"
  if (found.meta.durationMs === null) return "unreadable"
  const fileKey = viralClipKey(found.folder)
  const path = clipPath(root, fileKey)
  if (!path) return "gone"
  if (!(await Bun.file(path).exists())) {
    await mkdir(dirname(path), { recursive: true })
    // Written beside it and renamed, so a copy cut short is never taken for a whole one.
    const part = `${path}.part`
    await Bun.write(part, Bun.file(found.video))
    await rename(part, path)
  }
  const [tracked] = await db
    .select({ id: channel.id })
    .from(channel)
    .where(
      and(
        eq(channel.userId, userId),
        eq(channel.platform, found.meta.platform),
        eq(sql`lower(${channel.name})`, found.meta.channel.toLowerCase()),
      ),
    )
    .limit(1)
  const values = viralClipValues({
    channelId: tracked ? tracked.id : null,
    durationMs: found.meta.durationMs,
    fileKey,
    meta: found.meta,
    userId,
  })
  const [inserted] = await db
    .insert(clip)
    .values(values)
    .onConflictDoNothing({ target: [clip.userId, clip.fileKey] })
    .returning({ id: clip.id })
  if (inserted) return { clipId: inserted.id, created: true }
  const [existing] = await db
    .select({ id: clip.id })
    .from(clip)
    .where(and(eq(clip.userId, userId), eq(clip.fileKey, fileKey)))
    .limit(1)
  return existing ? { clipId: existing.id, created: false } : "gone"
}

// The breakdown of the viral clip a copy in the clips was made from, read fresh so one written after the copy counts. Null for any other clip, or once the viral clip is gone or has none.
export const viralStoryOfClip = async (fileKey: string) => {
  const folder = viralFolderOfClip(fileKey)
  if (!folder) return null
  const meta = (await Bun.file(join(viralDir(), folder, "viral.json"))
    .json()
    .catch(() => null)) as ViralMeta | null
  return meta?.story ?? null
}

export const deleteViral = async (userId: string, id: string) => {
  const found = await findViral(userId, id)
  if (!found) return false
  await rm(found.dir, { force: true, recursive: true })
  return true
}

// Loaded by name at run time, as the render queue does: transcribing goes through the Shorts engine, which needs sharp.
const loadEngine = async () => {
  const name = "@packages/clipper/shorts"
  return (await import(name)) as typeof import("@packages/clipper/shorts")
}

const transcribeClip = async (video: string) => {
  const work = await mkdtemp(join(tmpdir(), "viral-story-"))
  try {
    const { transcribe } = await loadEngine()
    return await transcribe({ audio: video, modelsDir: modelsDir(), work })
  } finally {
    await rm(work, { force: true, recursive: true })
  }
}

// Why the clip took off, written once and kept in its meta; fresh writes it again. Reason says why Claude did not write it, when it did not.
export const writeViralStory = async (userId: string, id: string, fresh: boolean) => {
  const found = await findViral(userId, id)
  if (!found) return undefined
  if (found.meta.story && !fresh) return { reason: null, story: found.meta.story }
  const words = await transcribeClip(found.video).catch(() => [])
  const transcript = transcriptText(words)
  let story: ViralStory
  let reason: string | null = null
  try {
    const answer = await askClaude<StoryAnswer>(
      storyPrompt(found.meta, transcript),
      viralStorySchema,
      { thinking: false },
    )
    story = finishStory(answer, transcript, "ai")
  } catch (error) {
    reason = whyNoAi(error)
    const spoken = words.map((word) => word.text.trim()).filter(Boolean)
    story = finishStory(basicStory(found.meta, spoken), transcript, "basic")
  }
  const meta: ViralMeta = { ...found.meta, story }
  await Bun.write(join(found.dir, "viral.json"), `${JSON.stringify(meta, null, 2)}\n`)
  return { reason, story }
}
