import { DEFAULT_VOICE, type StoredClip } from "@packages/clipper"
import { env } from "@packages/env/api-hono"

import { clipPath } from "@/lib/clips"
import { writeHookText } from "@/lib/hook-writer"
import { hypedTitle, hypeStrength, MAX_HYPED_PER_DAY, notHyped, sameDay } from "@/lib/hyped"
import { writeVoiceover } from "@/lib/short-copy"
import { enqueueShort, listShorts, shortsAvailable } from "@/lib/short-runner"
import type { ShortJob } from "@/lib/shorts"

// A clip file this small holds no video: the recorder cut it before anything was recorded.
const MIN_CLIP_BYTES = 100_000

// Makes a Short on its own from a clip the recorder just stored, when chat went crazy for it: the full template with every edit on, the voiceover written as it renders. One per owner of the clip; each owner gets at most a few a day per streamer. Answers why not, for the log, or null when it was queued.
export const queueHypedShort = async (
  owner: { clipId: string; userId: string },
  stored: StoredClip,
  recordingSince: number | null,
) => {
  if (!shortsAvailable() || !env.CLIPS_DIR) return "this server does not render Shorts"
  const why = notHyped(stored.meta.spike, recordingSince)
  if (why) return why
  const file = clipPath(env.CLIPS_DIR, stored.fileKey)
  if (!file || Bun.file(file).size < MIN_CLIP_BYTES) return "the clip has no video"

  const channelName = stored.meta.channel
  const now = new Date()
  const today = (await listShorts(owner.userId)).filter(
    (job) => job.hype?.channelName === channelName && sameDay(job.createdAt, now),
  )
  if (today.length >= MAX_HYPED_PER_DAY) return `already ${MAX_HYPED_PER_DAY} today`

  const streamer = channelName.replace(/^@/, "")
  const title = hypedTitle(channelName, stored.meta.review?.title)
  const job: ShortJob = {
    clipIds: [owner.clipId],
    createdAt: now,
    edits: ["captions", "coldOpen", "cuts", "hookText", "voiceover"],
    entryCount: 1,
    error: null,
    finishedAt: null,
    hype: { channelName, strength: hypeStrength(stored.meta.spike) },
    id: crypto.randomUUID(),
    progress: null,
    status: "queued",
    template: "full",
    thumbnails: null,
    title,
    userId: owner.userId,
  }
  enqueueShort(job, {
    edits: {
      captions: true,
      coldOpen: true,
      cuts: true,
      hookText: {
        text: async () => (await writeHookText(owner.userId, [owner.clipId], title, "full")).text,
      },
      voiceover: {
        lines: () => writeVoiceover(owner.userId, [owner.clipId], title, "full"),
        voice: DEFAULT_VOICE,
      },
    },
    entries: [{ file, label: streamer }],
    secondsPerEntry: 8,
    subtitle: streamer,
  })
  return null
}
