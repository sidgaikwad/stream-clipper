import { channel, clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, desc, eq, ne } from "drizzle-orm"

import {
  AUTO_EVERY_MS,
  AUTO_FIRST_RUN_MS,
  AUTO_PER_DAY,
  AUTO_PER_RUN,
  autoRequest,
  madeLastDay,
  MIN_NEW_CLIPS,
  overlaps,
  usedClipIds,
} from "@/lib/auto-plan"
import { MAX_PLAN_CLIPS } from "@/lib/edit-plan"
import { planFrom } from "@/lib/edit-planner"
import { ApiError } from "@/lib/error"
import { writePublishCopy } from "@/lib/short-copy"
import { queueShort } from "@/lib/short-queue"
import { listBackgrounds, listShorts, saveShort, shortsAvailable } from "@/lib/short-runner"
import { makeShortThumbnails } from "@/lib/short-thumbnails"
import type { ShortJob } from "@/lib/shorts"
import { errorSummary } from "@/lib/vods"

declare global {
  var autoShorts: ReturnType<typeof setInterval> | undefined
  var autoShortsRunning: Set<string> | undefined
}

const running = (globalThis.autoShortsRunning ??= new Set<string>())

export type AutoRun = { queued: number; reason: string | null }

// Thumbnails and the copy for posting, made once the video is saved while the Short still shows as rendering, so it is listed as done only once it is ready to post. Stops early when it is deleted meanwhile.
const readyToPost = async (job: ShortJob, signal: AbortSignal) => {
  job.progress = "Making thumbnails"
  await makeShortThumbnails(job).catch((error) =>
    console.error(`[auto] ${job.id}: no thumbnails: ${errorSummary(error)}`),
  )
  if (signal.aborted) return
  job.progress = "Writing the title, description and tags"
  job.copy = await writePublishCopy(job.userId, job)
  if (signal.aborted) return
  await saveShort(job)
}

// Plans Shorts from this person's newest clips that none of the app's own Shorts use yet, and queues the strongest few with every edit on. Viral clips added by hand are left out: those are other people's videos to study, not to post again. Answers how many were queued, or why none were.
export const makeAutoShorts = async (userId: string): Promise<AutoRun> => {
  if (!shortsAvailable() || !env.CLIPS_DIR) {
    return { queued: 0, reason: "This server does not render Shorts." }
  }
  if (running.has(userId)) return { queued: 0, reason: "Already making some." }
  running.add(userId)
  try {
    const shorts = await listShorts(userId)
    const left = Math.min(AUTO_PER_RUN, AUTO_PER_DAY - madeLastDay(shorts, new Date()))
    if (left <= 0) return { queued: 0, reason: `Already made ${AUTO_PER_DAY} in the last day.` }
    const used = usedClipIds(shorts)
    const rows = await db
      .select({ id: clip.id })
      .from(clip)
      .where(and(eq(clip.userId, userId), ne(clip.signal, "viral")))
      .orderBy(desc(clip.createdAt), desc(clip.id))
      .limit(MAX_PLAN_CLIPS)
    const fresh = rows.map((row) => row.id).filter((id) => !used.has(id))
    if (fresh.length < MIN_NEW_CLIPS) {
      return {
        queued: 0,
        reason: `Waiting for ${MIN_NEW_CLIPS} new clips; there ${fresh.length === 1 ? "is" : "are"} ${fresh.length}.`,
      }
    }
    const plan = await planFrom(userId, fresh)
    const background = (await listBackgrounds())[0]
    const taken = new Set(used)
    let queued = 0
    for (const suggestion of plan.suggestions) {
      if (queued >= left) break
      if (overlaps(suggestion, taken)) continue
      try {
        await queueShort(userId, autoRequest(suggestion, { background }), {
          auto: { kind: suggestion.kind, reason: suggestion.reason },
          onDone: readyToPost,
        })
      } catch (error) {
        // One that cannot render, such as a facecam stack for a streamer whose camera is not marked, gives way to the next.
        if (error instanceof ApiError) continue
        throw error
      }
      for (const entry of suggestion.clips) taken.add(entry.clipId)
      queued += 1
    }
    if (!queued) return { queued, reason: "None of the suggestions could be rendered." }
    return { queued, reason: plan.reason ? `Planned without AI. ${plan.reason}` : null }
  } finally {
    running.delete(userId)
  }
}

const runForEveryone = async () => {
  const owners = await db
    .selectDistinct({ userId: channel.userId })
    .from(channel)
    .where(eq(channel.enabled, true))
  for (const { userId } of owners) {
    const run = await makeAutoShorts(userId).catch((error): AutoRun => ({
      queued: 0,
      reason: errorSummary(error),
    }))
    console.log(`[auto] ${userId}: ${run.queued ? `queued ${run.queued} Shorts` : run.reason}`)
  }
}

// Only where the recorder runs. Every few hours, for each person recording a streamer, the first run a few minutes after the server starts.
export const startAutoShorts = () => {
  if (!shortsAvailable() || globalThis.autoShorts) return
  const tick = () =>
    void runForEveryone().catch((error) => console.error(`[auto] ${errorSummary(error)}`))
  setTimeout(tick, AUTO_FIRST_RUN_MS)
  globalThis.autoShorts = setInterval(tick, AUTO_EVERY_MS)
}
