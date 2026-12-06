import { rename, rm } from "node:fs/promises"

import { clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { and, eq } from "drizzle-orm"

import { clipPath } from "@/lib/clips"
import { ApiError } from "@/lib/error"
import { shortLanguage } from "@/lib/languages"
import { copyClips, whyNoAi } from "@/lib/short-copy"
import { findShort, loadEngine, saveShort, shortThumbnail } from "@/lib/short-runner"
import { THUMBNAIL_LAYOUTS, type ShortJob, type ShortThumbnails } from "@/lib/shorts"
import { viralStoryOfClip } from "@/lib/viral-files"

declare global {
  var thumbnailsMaking: Set<string> | undefined
}

// The Shorts whose thumbnails are being made right now, so a second click waits for the first.
const making = (globalThis.thumbnailsMaking ??= new Set<string>())

export const makingThumbnails = (id: string) => making.has(id)

// The clip a Short's thumbnails are taken from: its first, which is first place in a countdown. A copy of a viral clip brings that clip's breakdown along, for Claude to write the words from.
const sourceClip = async (job: ShortJob) => {
  const clipId = job.clipIds[0]
  if (!clipId) {
    throw new ApiError(400, "VALIDATION_ERROR", "This Short was made before its clips were kept.")
  }
  const [row] = await db
    .select({ fileKey: clip.fileKey, signal: clip.signal })
    .from(clip)
    .where(and(eq(clip.id, clipId), eq(clip.userId, job.userId)))
  const file = row && env.CLIPS_DIR ? clipPath(env.CLIPS_DIR, row.fileKey) : null
  if (!row || !file || !(await Bun.file(file).exists())) {
    throw new ApiError(400, "VALIDATION_ERROR", "The clip this Short was made from is gone.")
  }
  const story = row.signal === "viral" ? await viralStoryOfClip(row.fileKey) : null
  return { file, story }
}

const draft = (id: string, number: number) => `${shortThumbnail(id, number)}.new`

// Makes a Short's thumbnails from its first clip, Claude picking when it is signed in on this machine, and records them with the first chosen. The new files replace the old only once all of them are drawn.
export const makeShortThumbnails = async (job: ShortJob): Promise<ShortThumbnails> => {
  if (making.has(job.id)) {
    throw new ApiError(409, "CONFLICT", "Thumbnails are already being made for this Short.")
  }
  making.add(job.id)
  try {
    const { file, story } = await sourceClip(job)
    const language = shortLanguage(await copyClips(job.userId, job.clipIds))
    const engine = await loadEngine()
    const outputs = THUMBNAIL_LAYOUTS.map((_, index) => draft(job.id, index + 1))
    const made = await engine
      .makeThumbnails({
        choose: engine.claudeChooser({ clip: file, language, story, title: job.title }),
        clip: file,
        outputs,
        title: job.title,
      })
      .catch(async (error: unknown) => {
        await Promise.all(outputs.map((output) => rm(output, { force: true })))
        throw error
      })
    for (const [index, output] of outputs.entries()) {
      await rename(output, shortThumbnail(job.id, index + 1))
    }
    job.thumbnails = {
      chosen: made.thumbnails.length ? 1 : null,
      items: made.thumbnails.map(({ atMs, layout, text }) => ({ atMs, layout, text })),
      madeAt: new Date(),
      reason: made.error ? whyNoAi(made.error) : null,
      source: made.source,
    }
    await saveShort(job)
    return job.thumbnails
  } finally {
    making.delete(job.id)
  }
}

// Picks which thumbnail goes up with the Short, counted from 1, or none.
export const chooseThumbnail = async (job: ShortJob, number: number | null) => {
  const thumbnails = job.thumbnails
  if (!thumbnails) throw new ApiError(404, "NOT_FOUND", "This Short has no thumbnails yet.")
  if (number !== null && number > thumbnails.items.length) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      `This Short has ${thumbnails.items.length} thumbnails.`,
    )
  }
  thumbnails.chosen = number
  await saveShort(job)
  return thumbnails
}

// The chosen thumbnail's file, for an upload; null when none is chosen or its file is gone.
export const chosenThumbnail = async (job: Pick<ShortJob, "id" | "thumbnails">) => {
  const number = job.thumbnails?.chosen
  if (!number) return null
  const file = shortThumbnail(job.id, number)
  return (await Bun.file(file).exists()) ? file : null
}

// The chosen thumbnail as it is when an upload starts, so making new ones meanwhile does not change what goes up; null when none is chosen.
export const chosenThumbnailBytes = async (userId: string, shortId: string) => {
  const short = await findShort(userId, shortId)
  const file = short ? await chosenThumbnail(short) : null
  return file ? new Uint8Array(await Bun.file(file).arrayBuffer()) : null
}
