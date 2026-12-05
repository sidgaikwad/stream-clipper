import { rmSync } from "node:fs"
import { join } from "node:path"

import { processVod, sourceSlug, type VodSource } from "@packages/clipper"
import { channel, clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { eq } from "drizzle-orm"

import { clipValues } from "@/lib/clips"
import { recorderAvailable } from "@/lib/recorder"
import { streamKey } from "@/lib/recording"
import { onShutdown } from "@/lib/shutdown"
import { queueTranscripts } from "@/lib/transcript-runner"
import { errorSummary, expiredJobs, isActive, nextJob, vodSection, type VodJob } from "@/lib/vods"

declare global {
  var vodAborts: Map<string, AbortController> | undefined
  var vodJobs: Map<string, VodJob> | undefined
}

// In memory on purpose: a job is a few minutes of work for the process that owns the download, and its clips are stored as they are cut, so a restart loses only the progress line. On the global so a hot reload keeps the queue.
const jobs = (globalThis.vodJobs ??= new Map<string, VodJob>())
const aborts = (globalThis.vodAborts ??= new Map<string, AbortController>())

// The same gate as the recorder: both need a long-lived process, ffmpeg, and the clips folder.
export const vodsAvailable = recorderAvailable

export const listJobs = (userId: string) =>
  [...jobs.values()]
    .filter((job) => job.userId === userId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())

const finish = (job: VodJob, status: "canceled" | "done" | "failed", error: string | null) => {
  job.error = error
  job.finishedAt = new Date()
  job.progress = null
  job.status = status
  aborts.delete(job.id)
  for (const expired of expiredJobs(jobs.values(), job.userId)) jobs.delete(expired.id)
}

const sourceOf = (job: VodJob): VodSource => ({
  id: job.vodId,
  kind: "vod",
  platform: job.platform,
  url: job.sourceUrl,
})

const run = async (job: VodJob, out: string) => {
  const abort = new AbortController()
  aborts.set(job.id, abort)
  job.startedAt = new Date()
  job.status = "running"
  try {
    const tracked = await db
      .select({ id: channel.id, name: channel.name, platform: channel.platform })
      .from(channel)
      .where(eq(channel.userId, job.userId))
    const channelIds = new Map(tracked.map((row) => [streamKey(row), row.id]))
    await processVod({
      ai: "claude",
      maxClips: job.maxClips,
      onClip: async (stored) => {
        await db
          .insert(clip)
          .values(clipValues(job.userId, channelIds, stored))
          .onConflictDoNothing({ target: [clip.userId, clip.fileKey] })
        job.clipCount += 1
        queueTranscripts([stored.fileKey])
      },
      onInfo: ({ title }) => {
        job.title = title ? title : null
      },
      onProgress: (message) => {
        job.progress = message
      },
      out,
      section: vodSection(job.sectionStart ?? undefined, job.sectionEnd ?? undefined) ?? undefined,
      signal: abort.signal,
      source: sourceOf(job),
    })
    finish(job, "done", null)
  } catch (error) {
    if (abort.signal.aborted) finish(job, "canceled", null)
    else finish(job, "failed", errorSummary(error))
  }
}

const pump = () => {
  const job = nextJob(jobs.values())
  if (!job || !env.CLIPS_DIR) return
  void run(job, env.CLIPS_DIR).finally(pump)
}

// A running job owns a yt-dlp or ffmpeg child, which would outlive a plain kill of this process. Its downloaded source is removed here as well, synchronously: the job's own cleanup is async and the process exits before it runs.
const abortAll = () => {
  for (const [id, abort] of aborts) {
    abort.abort()
    const job = jobs.get(id)
    if (!job || !env.CLIPS_DIR) continue
    rmSync(join(env.CLIPS_DIR, sourceSlug(sourceOf(job)), ".work"), {
      force: true,
      recursive: true,
    })
  }
}

export const enqueueJob = (job: VodJob) => {
  jobs.set(job.id, job)
  onShutdown(abortAll)
  pump()
}

// Stops the job if it is still working, then drops it from the list. False when it is not this person's job.
export const removeJob = (userId: string, id: string) => {
  const job = jobs.get(id)
  if (!job || job.userId !== userId) return false
  if (isActive(job)) aborts.get(id)?.abort()
  jobs.delete(id)
  return true
}
