import { readdir, rm } from "node:fs/promises"
import { dirname, join } from "node:path"

import type { VoiceId } from "@packages/clipper"
import type { Edits } from "@packages/clipper/shorts"
import { env } from "@packages/env/api-hono"

import { recorderAvailable } from "@/lib/recorder"
import {
  isActive,
  isBackgroundFile,
  nextShort,
  restoredShort,
  savedShort,
  THUMBNAIL_LAYOUTS,
  type FacecamBox,
  type ShortJob,
} from "@/lib/shorts"
import { onShutdown } from "@/lib/shutdown"
import { errorSummary } from "@/lib/vods"
import type { VoiceoverLines } from "@/lib/voiceover"

export type ShortPlan = {
  background?: string
  edits?: {
    // What the captions are written in, when it is not the Short's language.
    captionLanguage?: string
    captions: boolean
    coldOpen: boolean
    cuts: boolean
    // Written when the render starts when it was left empty, like the voiceover.
    hookText: { text: () => Promise<string> } | null
    // What the Short is written in, from its first clip's streamer; left out, the engine finds it from the speech.
    language?: string
    // The lines are fetched when the render starts, since writing them can take Claude a while.
    voiceover: {
      // What the voice speaks, when it is not the Short's language.
      language?: string
      lines: () => Promise<VoiceoverLines>
      voice: VoiceId
    } | null
  }
  // On the ranked stack, each with its caption and its streamer's camera box, when they have them.
  entries: {
    caption?: string
    endMs?: number
    facecam?: FacecamBox
    file: string
    label: string
    startMs?: number
  }[]
  facecam?: FacecamBox
  // One-clip templates: how long the Short runs, cold open included.
  lengthMs?: number
  // Called once the video is saved, for what is made from a finished Short, such as its thumbnails. The Short stays running until it returns, and the signal says it was canceled meanwhile.
  onDone?: (job: ShortJob, signal: AbortSignal) => Promise<void>
  secondsPerEntry: number
  subtitle?: string
}

declare global {
  var shortAborts: Map<string, AbortController> | undefined
  var shortJobs: Map<string, ShortJob> | undefined
  var shortsRestored: Promise<void> | undefined
}

// Active and failed jobs live only here; a finished Short also has a file beside its video, read back once after a restart.
const jobs = (globalThis.shortJobs ??= new Map<string, ShortJob>())
const aborts = (globalThis.shortAborts ??= new Map<string, AbortController>())

// The same gate as the recorder: rendering needs ffmpeg, a long-lived process, and a disk.
export const shortsAvailable = () => recorderAvailable()

// Both folders sit beside the clips folder, where `bun run short` also saves by default.
const beside = (name: string) => join(dirname(env.CLIPS_DIR ?? "."), name)
export const shortsDir = () => beside("shorts")
export const backgroundsDir = () => beside("backgrounds")
// The voice and caption models, downloaded on the first render that needs them.
export const modelsDir = () => beside("models")

export const shortVideo = (id: string) => join(shortsDir(), `${id}.mp4`)
const shortMeta = (id: string) => join(shortsDir(), `${id}.json`)
// The thumbnails made for a Short, counted from 1.
export const shortThumbnail = (id: string, number: number) =>
  join(shortsDir(), `${id}.thumb-${number}.jpg`)

export const listBackgrounds = async () => {
  if (!shortsAvailable()) return []
  const names = await readdir(backgroundsDir()).catch(() => [] as string[])
  return names.filter(isBackgroundFile).sort((a, b) => a.localeCompare(b))
}

const restore = () =>
  (globalThis.shortsRestored ??= (async () => {
    if (!shortsAvailable()) return
    const names = await readdir(shortsDir()).catch(() => [] as string[])
    for (const name of names.filter((entry) => entry.endsWith(".json"))) {
      const saved = await Bun.file(join(shortsDir(), name))
        .json()
        .catch(() => null)
      const job = restoredShort(saved)
      if (job && !jobs.has(job.id) && (await Bun.file(shortVideo(job.id)).exists())) {
        jobs.set(job.id, job)
      }
    }
  })())

export const listShorts = async (userId: string) => {
  await restore()
  return [...jobs.values()]
    .filter((job) => job.userId === userId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
}

// Every Short with the clips it was made from, whoever owns it and whatever state it is in.
export const shortClips = async () => {
  await restore()
  return [...jobs.values()].map(({ clipIds, id }) => ({ clipIds, id }))
}

export const findShort = async (userId: string, id: string) => {
  await restore()
  const job = jobs.get(id)
  return job && job.userId === userId ? job : undefined
}

// Writes the record kept beside a finished Short's video, so it survives a restart.
export const saveShort = (job: ShortJob) =>
  Bun.write(shortMeta(job.id), JSON.stringify(savedShort(job), null, 2))

// Loaded by name at run time: the engine needs sharp, a native module, which the bundled API must not try to pull in.
export const loadEngine = async () => {
  const name = "@packages/clipper/shorts"
  return (await import(name)) as typeof import("@packages/clipper/shorts")
}

const finish = (job: ShortJob, status: "canceled" | "done" | "failed", error: string | null) => {
  job.error = error
  job.finishedAt = new Date()
  job.progress = null
  job.status = status
  aborts.delete(job.id)
}

// The edits for the engine, with the hook text and the voiceover's lines written now if they were left to be.
const engineEdits = async (job: ShortJob, plan: ShortPlan): Promise<Edits | undefined> => {
  if (!plan.edits) return undefined
  const { captionLanguage, captions, coldOpen, cuts, hookText, language, voiceover } = plan.edits
  let hook = ""
  if (hookText) {
    job.progress = "Writing the hook"
    hook = await hookText.text()
  }
  let lines = null
  if (voiceover) {
    job.progress = "Writing the voiceover"
    lines = await voiceover.lines()
  }
  return {
    captionLanguage,
    captions,
    coldOpen,
    cuts,
    hookText: hook ? hook : undefined,
    language,
    modelsDir: modelsDir(),
    voiceover:
      voiceover && lines && (lines.intro || lines.outro || lines.places.some(Boolean))
        ? {
            intro: lines.intro,
            language: voiceover.language,
            outro: lines.outro,
            places: lines.places,
            voice: voiceover.voice,
          }
        : undefined,
  }
}

// The engine's steps as the job shows them; a countdown names its places and a story its parts.
const progressOf = (job: ShortJob) => (message: string) => {
  job.progress = /^(part|place) /.test(message) ? `Rendering ${message.split(":")[0]}` : message
}

const run = async (job: ShortJob, plan: ShortPlan) => {
  const abort = new AbortController()
  aborts.set(job.id, abort)
  job.status = "running"
  job.progress = "Starting"
  const output = shortVideo(job.id)
  const first = plan.entries[0]!
  try {
    const engine = await loadEngine()
    const edits = await engineEdits(job, plan)
    const log = progressOf(job)
    if (job.template === "facecam") {
      if (!plan.facecam) throw new Error("no facecam box to cut the camera from")
      job.progress = "Rendering"
      await engine.renderFacecam({
        clip: first.file,
        edits,
        facecam: plan.facecam,
        endMs: first.endMs,
        lengthMs: plan.lengthMs,
        log,
        output,
        signal: abort.signal,
        startMs: first.startMs,
        title: job.title ? job.title : undefined,
      })
    } else if (job.template === "versus") {
      const [top, bottom] = plan.entries
      if (!top || !bottom) throw new Error("a versus needs two clips")
      await engine.renderVersus({
        edits,
        log,
        output,
        secondsLong: plan.secondsPerEntry,
        signal: abort.signal,
        sides: [top, bottom],
        title: job.title ? job.title : undefined,
      })
    } else if (job.template === "smart") {
      job.progress = "Rendering"
      await engine.renderSmart({
        clip: first.file,
        edits,
        endMs: first.endMs,
        lengthMs: plan.lengthMs,
        log,
        modelsDir: modelsDir(),
        output,
        signal: abort.signal,
        startMs: first.startMs,
        title: job.title,
      })
    } else if (job.template === "full") {
      job.progress = "Rendering"
      await engine.renderFull({
        clip: first.file,
        edits,
        endMs: first.endMs,
        lengthMs: plan.lengthMs,
        log,
        output,
        signal: abort.signal,
        startMs: first.startMs,
        subtitle: plan.subtitle,
        title: job.title,
      })
    } else if (job.template === "split") {
      job.progress = "Rendering"
      await engine.renderSplit({
        background: join(backgroundsDir(), plan.background ?? ""),
        clip: first.file,
        edits,
        endMs: first.endMs,
        lengthMs: plan.lengthMs,
        log,
        output,
        signal: abort.signal,
        startMs: first.startMs,
        title: job.title ? job.title : undefined,
      })
    } else if (job.template === "story") {
      await engine.renderStory({
        edits,
        log,
        output,
        parts: plan.entries,
        secondsPerPart: plan.secondsPerEntry,
        signal: abort.signal,
        title: job.title,
      })
    } else {
      await engine.renderTop({
        edits,
        entries: plan.entries,
        log,
        output,
        secondsPerEntry: plan.secondsPerEntry,
        signal: abort.signal,
        style:
          job.template === "float" ? "floating" : job.template === "ranked" ? "stack" : "below",
        title: job.title,
      })
    }
    await saveShort(job)
    if (plan.onDone) {
      await plan
        .onDone(job, abort.signal)
        .catch((error) =>
          console.error(`[shorts] ${job.id}: after the render: ${errorSummary(error)}`),
        )
    }
    // Deleted while what comes after the render was being made, which may have written its files again. Stopped by the server shutting down instead, it keeps its video and record.
    if (abort.signal.aborted && !jobs.has(job.id)) {
      await removeFiles(job.id)
      finish(job, "canceled", null)
      return
    }
    finish(job, "done", null)
  } catch (error) {
    if (abort.signal.aborted) finish(job, "canceled", null)
    else finish(job, "failed", errorSummary(error))
  }
}

const plans = new Map<string, ShortPlan>()

const pump = () => {
  const job = nextShort(jobs.values())
  const plan = job ? plans.get(job.id) : undefined
  if (!job || !plan) return
  plans.delete(job.id)
  void run(job, plan).finally(pump)
}

// A running render owns an ffmpeg child, which would outlive a plain kill of this process.
const abortAll = () => {
  for (const abort of aborts.values()) abort.abort()
}

export const enqueueShort = (job: ShortJob, plan: ShortPlan) => {
  jobs.set(job.id, job)
  plans.set(job.id, plan)
  onShutdown(abortAll)
  pump()
}

const removeFiles = async (id: string) => {
  await rm(shortVideo(id), { force: true })
  await rm(shortMeta(id), { force: true })
  for (let number = 1; number <= THUMBNAIL_LAYOUTS.length; number += 1) {
    await rm(shortThumbnail(id, number), { force: true })
  }
}

// Stops the render if it is still working, then deletes the Short and its record. False when it is not this person's.
export const removeShort = async (userId: string, id: string) => {
  const job = await findShort(userId, id)
  if (!job) return false
  if (isActive(job)) aborts.get(id)?.abort()
  jobs.delete(id)
  plans.delete(id)
  await removeFiles(id)
  return true
}
