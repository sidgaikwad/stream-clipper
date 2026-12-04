import { readdir, rm } from "node:fs/promises"
import { dirname, join } from "node:path"

import { env } from "@packages/env/api-hono"

import { recorderAvailable } from "@/lib/recorder"
import {
  isActive,
  isBackgroundFile,
  nextShort,
  restoredShort,
  savedShort,
  type ShortJob,
} from "@/lib/shorts"
import { onShutdown } from "@/lib/shutdown"
import { errorSummary } from "@/lib/vods"

export type ShortPlan = {
  background?: string
  entries: { file: string; label: string; startMs?: number }[]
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
export const shortsAvailable = recorderAvailable

// Both folders sit beside the clips folder, where `bun run short` also saves by default.
const beside = (name: string) => join(dirname(env.CLIPS_DIR ?? "."), name)
export const shortsDir = () => beside("shorts")
export const backgroundsDir = () => beside("backgrounds")

export const shortVideo = (id: string) => join(shortsDir(), `${id}.mp4`)
const shortMeta = (id: string) => join(shortsDir(), `${id}.json`)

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

export const findShort = async (userId: string, id: string) => {
  await restore()
  const job = jobs.get(id)
  return job && job.userId === userId ? job : undefined
}

// Loaded by name at run time: the engine needs sharp, a native module, which the bundled API must not try to pull in.
const loadEngine = async () => {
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

const run = async (job: ShortJob, plan: ShortPlan) => {
  const abort = new AbortController()
  aborts.set(job.id, abort)
  job.status = "running"
  job.progress = "Starting"
  const output = shortVideo(job.id)
  const first = plan.entries[0]!
  try {
    const engine = await loadEngine()
    if (job.template === "full") {
      job.progress = "Rendering"
      await engine.renderFull({
        clip: first.file,
        output,
        signal: abort.signal,
        subtitle: plan.subtitle,
        title: job.title,
      })
    } else if (job.template === "split") {
      job.progress = "Rendering"
      await engine.renderSplit({
        background: join(backgroundsDir(), plan.background ?? ""),
        clip: first.file,
        output,
        signal: abort.signal,
        title: job.title ? job.title : undefined,
      })
    } else {
      await engine.renderTop({
        entries: plan.entries,
        log: (message) => {
          job.progress = `Rendering ${message.split(":")[0]}`
        },
        output,
        secondsPerEntry: plan.secondsPerEntry,
        signal: abort.signal,
        style: job.template === "float" ? "floating" : "below",
        title: job.title,
      })
    }
    await Bun.write(shortMeta(job.id), JSON.stringify(savedShort(job), null, 2))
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

// Stops the render if it is still working, then deletes the Short and its record. False when it is not this person's.
export const removeShort = async (userId: string, id: string) => {
  const job = await findShort(userId, id)
  if (!job) return false
  if (isActive(job)) aborts.get(id)?.abort()
  jobs.delete(id)
  plans.delete(id)
  await rm(shortVideo(id), { force: true })
  await rm(shortMeta(id), { force: true })
  return true
}
