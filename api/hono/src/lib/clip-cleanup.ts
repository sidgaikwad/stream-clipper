import { rm } from "node:fs/promises"
import { dirname } from "node:path"

import { readLibrary } from "@packages/clipper"
import { clip, db } from "@packages/db"
import { env } from "@packages/env/api-hono"
import { inArray } from "drizzle-orm"

import { clipPath, expiredClips, heldClipIds, retentionCutoff } from "@/lib/clips"
import { postedShorts } from "@/lib/instagram-runner"
import { recorderAvailable } from "@/lib/recorder"
import { shortClips } from "@/lib/short-runner"
import { uploadedShorts } from "@/lib/youtube-runner"

const SWEEP_EVERY_MS = 60 * 60_000

declare global {
  var clipCleanup: ReturnType<typeof setInterval> | undefined
}

// Deletes the clips past CLIPS_RETENTION_DAYS, and those behind a Short once it has been posted that long. Rows go first, so the dashboard never lists a missing file, and a folder a failed delete leaves behind is found again on the next sweep. Answers how many it deleted.
export const cleanUpClips = async (now = Date.now()) => {
  const root = env.CLIPS_DIR
  const cutoff = retentionCutoff(now, env.CLIPS_RETENTION_DAYS)
  if (!root || cutoff === null) return 0
  const old = (await readLibrary(root)).filter((stored) => stored.savedAt < cutoff)
  if (!old.length) return 0
  const rows = await db
    .select({ fileKey: clip.fileKey, id: clip.id })
    .from(clip)
    .where(
      inArray(
        clip.fileKey,
        old.map((stored) => stored.fileKey),
      ),
    )
  const posts = [...(await uploadedShorts()), ...(await postedShorts())]
  const expired = expiredClips(old, rows, heldClipIds(await shortClips(), posts, cutoff), cutoff)
  if (!expired.length) return 0
  await db.delete(clip).where(inArray(clip.fileKey, expired))
  for (const fileKey of expired) {
    const file = clipPath(root, fileKey)
    if (file) await rm(dirname(file), { force: true, recursive: true })
  }
  return expired.length
}

// Only where the recorder runs, since that is what fills the disk. Sweeps at boot and every hour after.
export const startClipCleanup = () => {
  if (!recorderAvailable() || globalThis.clipCleanup) return
  const sweep = () =>
    cleanUpClips()
      .then((count) => {
        if (count)
          console.log(
            `[cleanup] deleted ${count} clips older than ${env.CLIPS_RETENTION_DAYS} days`,
          )
      })
      .catch((error) => console.error(`[cleanup] clips not cleaned up: ${error}`))
  void sweep()
  globalThis.clipCleanup = setInterval(sweep, SWEEP_EVERY_MS)
}
